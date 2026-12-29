import v8 from 'node:v8';
import vm from 'node:vm';
import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import type { CharacterObject } from '../../character/CharacterTypes';
import { facade } from '../../physics/PhysicsState';
import { RAY_BATCH_IN_STRIDE, RAY_BATCH_OUT_STRIDE } from '../../physics/types/PhysicsQueryTypes';
import type { WorldAPI } from '../../physics/types/PhysicsWorldTypes';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import { PRESENTATION, type AnimationData } from '../AnimationTypes';
import {
  defineAnimGraph,
  defineClipSet,
  setAnimationFact,
  setAnimationGraphAsync,
} from './AnimGraphApi';
import { MODIFIER_VALUE } from './AnimGraphSeam';
import type { AnimFootIkDef, AnimLimbClampDef, BoneRoleMap } from './AnimGraphTypes';
import {
  createGraphTestInstance,
  graphTestRuntime,
  HUMANOID,
  HUMANOID_FULL as BONE,
  HUMANOID_FULL_ROLES,
  HUMANOID_ROLES,
} from './AnimGraphTestRig';
import { createArrayWriteTarget, LineWriter } from '../../lines/LineWriter';
import type { ModifierDebugLineId, ModifierDebugWriters } from '../debug/_dbg__ModifierDebugDraw';
import { clearClipSetMetadata } from './ClipSets';
import { getFootCastStats, resetFootCasts } from './FootCasts';
import { LIMB } from './PoseModifierCompile';

// p402 Phase 3: `LIMB_CLAMP` on the full test humanoid (its arms hanging from the chest, the wrists
// 0.92 m up on the visual's ground; `bow` puts the spine level 0.4 m up), through the animation
// system as a game runs it, on a stub character whose floor ray the tests set (raised over the
// visual's ground, so the pose's ends are through it); with `floor: 'CASTS'` on a stub physics world
// whose rays answer from a scripted ground.

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;

/** The stub character's floor ray and state: the root at 0.8 m, its visual's ground at 0 */
const floorRay = {
  resolvedAtStep: 0,
  isHit: true,
  distance: 0.8,
  maxDistance: 2,
  point: { x: 0, y: 0, z: 0 },
};
const state = {
  isGrounded: true,
  groundNormal: { x: 0, y: 1, z: 0 },
  relVelocity: { x: 0, y: 0, z: 0 },
  charRotation: 0,
};
/** The floor: through (0, `height`, 0), rising `degrees` along +x */
const setFloor = (height: number, degrees = 0) => {
  const angle = (degrees * Math.PI) / 180;
  floorRay.point = { x: 0, y: height, z: 0 };
  floorRay.distance = 0.8 - height;
  state.groundNormal = { x: -Math.sin(angle), y: Math.cos(angle), z: 0 };
};

const createInstance = (importId: 'humanoid' | 'humanoidFull') => {
  ({ id: entityId, instance: data, root } = createGraphTestInstance(world, undefined, importId));
  root.position.set(0, 0.8, 0);
};

const deleteInstance = () => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
};

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  clearClipSetMetadata();
  createInstance('humanoidFull');
  floorRay.isHit = true;
  setFloor(0);
  warn.mockClear();
});

afterEach(deleteInstance);

/** A bone's matrix in the root's space */
const matrixOf = (bone: number) => new THREE.Matrix4().fromArray(data.worldMatrices, bone * 16);
const positionOf = (bone: number) => new THREE.Vector3().setFromMatrixPosition(matrixOf(bone));
const rotationOf = (bone: number) => new THREE.Quaternion().setFromRotationMatrix(matrixOf(bone));
/** The rig's space in the world: the root's world matrix × the presentation */
const rigToWorld = () => {
  root.updateMatrixWorld();
  const p = data.presentation?.values;
  const presentation = p
    ? new THREE.Matrix4().compose(
        new THREE.Vector3(
          p[PRESENTATION.X] + p[PRESENTATION.DRIFT_X],
          p[PRESENTATION.Y] + p[PRESENTATION.DRIFT_Y],
          p[PRESENTATION.Z] + p[PRESENTATION.DRIFT_Z]
        ),
        new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 1, 0),
          p[PRESENTATION.YAW] + p[PRESENTATION.DRIFT_YAW]
        ),
        new THREE.Vector3().setScalar(p[PRESENTATION.SCALE])
      )
    : new THREE.Matrix4();
  return root.matrixWorld.clone().multiply(presentation);
};

/** A bone's place in the world */
const worldOf = (bone: number) => positionOf(bone).applyMatrix4(rigToWorld());

/** The clamp's values: its applied weight, and each end's lift (`LIMB`'s order) */
const clampValues = () => {
  const values = data.graph!.modifiers.at(-1)!.values;
  return {
    weight: values[MODIFIER_VALUE.WEIGHT],
    lifts: Array.from({ length: 5 }, (_, limb) => values[MODIFIER_VALUE.LIMB_LIFT + limb]),
  };
};

/**
 * `walk` (the arms hanging) or `bow` by the Fact `bow` (a crossfade of `fade` seconds), or `sink`
 * (the feet 0.2 m down) by the Fact `sink`, the clamp at the Fact `clamp`'s weight
 */
const attachClamp = (
  clamp: Partial<AnimLimbClampDef> = {},
  opts: {
    fade?: number;
    roles?: BoneRoleMap;
    hasCharacter?: boolean;
    /** The character a physics object (its casts cast) */
    hasBody?: boolean;
    /** A `FOOT_IK` before the clamp */
    footIk?: Partial<AnimFootIkDef>;
  } = {}
) => {
  if (opts.hasBody) world.addComponent(entityId, ComponentType.TAG_IS_PHYSICS_OBJECT, true);
  const character = {
    id: 'hero',
    entityId,
    controller: {
      kind: 'DYNAMIC_CHARACTER',
      tick: () => {},
      state,
      probes: { floorRay },
      config: { values: { height: 1.6, radius: 0.5 } },
    },
  } as unknown as CharacterObject;
  const fade = opts.fade ?? 0;
  return setAnimationGraphAsync(
    entityId,
    defineAnimGraph({
      facts: {
        clamp: { type: 'NUMBER', default: 1 },
        bow: { type: 'BOOL' },
        sink: { type: 'BOOL' },
      },
      layers: [
        {
          name: 'base',
          entry: 'walk',
          states: [
            { name: 'walk', motion: { slot: 'walk' } },
            { name: 'bow', motion: { slot: 'bow' } },
            { name: 'sink', motion: { slot: 'sink' } },
          ],
          transitions: [
            { from: 'walk', to: 'bow', when: 'bow', duration: fade },
            { from: 'bow', to: 'walk', when: '!bow', duration: fade },
            { from: 'walk', to: 'sink', when: 'sink', duration: 0 },
            { from: 'sink', to: 'walk', when: '!sink', duration: 0 },
          ],
        },
      ],
      modifiers: [
        ...(opts.footIk ? [{ type: 'FOOT_IK' as const, ...opts.footIk }] : []),
        { type: 'LIMB_CLAMP', weight: 'clamp', ...clamp },
      ],
    }),
    {
      clipSets: {
        // The humanoid has no `bow`: its slot plays `walk`
        base: defineClipSet({
          clips: {
            walk: 'walk',
            bow: opts.roles === HUMANOID_ROLES ? 'walk' : 'bow',
            sink: 'sink',
          },
        }),
      },
      roles: opts.roles ?? HUMANOID_FULL_ROLES,
      ...(opts.hasCharacter !== false && { character }),
    }
  );
};

/** A settled frame */
const settle = () => {
  data.graph!.needsSettle = true;
  animationSystem(world, 0.05);
};

/** The pose's places (in the world) and rotations (in the root's space) of every bone */
const snapshot = () =>
  Object.values(BONE).map((bone) => ({
    position: worldOf(bone),
    rotation: rotationOf(bone),
  }));

describe('LIMB_CLAMP', () => {
  test('a hand through the floor lifted onto its margin, its x, z and rotation kept, the elbow bent; an end over its margin, or not in bones, untouched', async () => {
    expect(await attachClamp({ bones: ['LEFT_HAND', 'RIGHT_HAND'] })).toBe(true);
    settle();
    // On the visual's ground, both wrists 0.92 m up: over their margin
    expect(clampValues().lifts).toEqual([NaN, 0, 0, NaN, NaN]);
    const before = snapshot();
    expect(before[BONE.handL].position.y).toBeCloseTo(0.92, 5);

    // The floor 1 m up: each wrist lifted to 1.04 m (0.04 over it), straight up
    setFloor(1);
    settle();
    const { lifts } = clampValues();
    expect(lifts[LIMB.LEFT_HAND]).toBeCloseTo(0.12, 5);
    expect(lifts[LIMB.RIGHT_HAND]).toBeCloseTo(0.12, 5);
    for (const hand of [BONE.handL, BONE.handR]) {
      const after = worldOf(hand);
      expect(after.y).toBeCloseTo(1.04, 4);
      expect(after.x).toBeCloseTo(before[hand].position.x, 4);
      expect(after.z).toBeCloseTo(before[hand].position.z, 4);
      // The hand keeps its rotation in the root's space
      expect(rotationOf(hand).angleTo(before[hand].rotation)).toBeCloseTo(0, 4);
    }
    // The elbow bent: it left the line from the shoulder to the hand
    const elbow = worldOf(BONE.lowerArmL);
    expect(elbow.distanceTo(before[BONE.lowerArmL].position)).toBeGreaterThan(0.05);
    // The shoulders, the head and the legs where the pose has them (the feet aren't in `bones`)
    for (const bone of [BONE.upperArmL, BONE.head, BONE.footL, BONE.footR, BONE.hips]) {
      expect(worldOf(bone).distanceTo(before[bone].position)).toBeCloseTo(0, 5);
    }
  });

  test('the margin: one number for every end, or per end', async () => {
    expect(await attachClamp({ bones: ['LEFT_HAND'], margin: 0.1 })).toBe(true);
    setFloor(1);
    settle();
    expect(worldOf(BONE.handL).y).toBeCloseTo(1.1, 4);
    expect(clampValues().lifts[LIMB.LEFT_HAND]).toBeCloseTo(0.18, 5);

    deleteInstance();
    createInstance('humanoidFull');
    expect(await attachClamp({ bones: ['LEFT_HAND'], margin: { hands: 0, head: 0.5 } })).toBe(true);
    settle();
    expect(worldOf(BONE.handL).y).toBeCloseTo(1, 4);
  });

  test('the weight: half the lift at half the weight; with states, × their share of the crossfade; 0 skips it', async () => {
    expect(await attachClamp({ bones: ['LEFT_HAND'] })).toBe(true);
    setFloor(1);
    setAnimationFact(entityId, 'clamp', 0.5);
    settle();
    expect(clampValues().weight).toBe(0.5);
    expect(clampValues().lifts[LIMB.LEFT_HAND]).toBeCloseTo(0.06, 5);
    expect(worldOf(BONE.handL).y).toBeCloseTo(0.98, 4);
    // Weight 0: skipped, the pose's hand
    setAnimationFact(entityId, 'clamp', 0);
    settle();
    expect(clampValues().weight).toBe(0);
    expect(worldOf(BONE.handL).y).toBeCloseTo(0.92, 5);

    // Only in `bow`: nothing in `walk`, half way through the crossfade half of it
    deleteInstance();
    createInstance('humanoidFull');
    expect(await attachClamp({ bones: ['HEAD'], states: ['bow'] }, { fade: 0.2 })).toBe(true);
    setFloor(0.3);
    settle();
    expect(clampValues().weight).toBe(0);
    expect(clampValues().lifts[LIMB.HEAD]).toBeNaN();
    setAnimationFact(entityId, 'bow', true);
    // The crossfade's first frame starts `bow` at 0; a frame on, part of the way
    animationSystem(world, 0.05);
    expect(clampValues().weight).toBe(0);
    animationSystem(world, 0.1);
    // `bow`'s share of the layer's blend
    const layer = data.graph!.layers[0];
    const bow = Array.from(layer.activeStates.subarray(0, layer.activeCount)).indexOf(1);
    expect(layer.activeWeights[bow]).toBeGreaterThan(0);
    expect(layer.activeWeights[bow]).toBeLessThan(1);
    expect(clampValues().weight).toBeCloseTo(layer.activeWeights[bow], 6);
    animationSystem(world, 0.15);
    expect(clampValues().weight).toBe(1);
  });

  test('past the limb’s reach the hand is pulled in toward the shoulder, at the height wanted', async () => {
    // `bow`: the left arm straight back along the level spine, the wrist 0.4 m up
    expect(await attachClamp({ bones: ['LEFT_HAND'], margin: 0 })).toBe(true);
    setAnimationFact(entityId, 'bow', true);
    setAnimationFact(entityId, 'clamp', 0);
    settle();
    const shoulder = worldOf(BONE.upperArmL);
    const hand = worldOf(BONE.handL);
    expect(hand.y).toBeCloseTo(0.4, 4);
    expect(shoulder.distanceTo(hand)).toBeCloseTo(0.53, 4);
    // The floor 0.2 m over the wrist: straight up is out of the arm's reach
    setAnimationFact(entityId, 'clamp', 1);
    setFloor(0.6);
    settle();
    const after = worldOf(BONE.handL);
    expect(after.y).toBeCloseTo(0.6, 3);
    // On the arm's reach, in the direction it pointed on the ground
    expect(shoulder.distanceTo(after)).toBeCloseTo(0.53 * 0.999, 3);
    const flat = (v: THREE.Vector3) => new THREE.Vector2(v.x - shoulder.x, v.z - shoulder.z);
    expect(flat(after).normalize().dot(flat(hand).normalize())).toBeCloseTo(1, 4);
  });

  test('the head lifted onto its margin by turning the neck, at most 60°; the chest and the arms kept', async () => {
    expect(await attachClamp({ bones: ['HEAD'] })).toBe(true);
    setAnimationFact(entityId, 'bow', true);
    setAnimationFact(entityId, 'clamp', 0);
    settle();
    const before = snapshot();
    // The neck 30° under the level: the head 5 cm under it
    expect(before[BONE.head].position.y).toBeCloseTo(0.35, 4);
    setAnimationFact(entityId, 'clamp', 1);
    // The floor 0.3 m up: the head wanted at 0.4, the neck turned level
    setFloor(0.3);
    settle();
    expect(worldOf(BONE.head).y).toBeCloseTo(0.4, 4);
    expect(clampValues().lifts[LIMB.HEAD]).toBeCloseTo(0.05, 4);
    expect(worldOf(BONE.neck).distanceTo(before[BONE.neck].position)).toBeCloseTo(0, 5);
    expect(rotationOf(BONE.neck).angleTo(before[BONE.neck].rotation)).toBeCloseTo(Math.PI / 6, 4);
    for (const bone of [BONE.chest, BONE.handL, BONE.handR]) {
      expect(worldOf(bone).distanceTo(before[bone].position)).toBeCloseTo(0, 5);
    }
    // Far through the floor: the neck turns its most, 60°
    setFloor(0.6);
    settle();
    expect(rotationOf(BONE.neck).angleTo(before[BONE.neck].rotation)).toBeCloseTo(Math.PI / 3, 4);
    expect(worldOf(BONE.head).y).toBeCloseTo(0.4 + 0.1 * Math.sin(Math.PI / 6), 4);
  });

  test("the feet over their rest heights, their toes over theirs, on the floor's plane under each", async () => {
    expect(await attachClamp({ bones: ['LEFT_FOOT', 'RIGHT_FOOT'] })).toBe(true);
    settle();
    // In `walk` both feet over the ground (the knees bent)
    const walk = clampValues().lifts;
    expect(walk[LIMB.LEFT_FOOT]).toBe(0);
    expect(walk[LIMB.RIGHT_FOOT]).toBe(0);
    // `sink`: the feet 0.2 m under the visual's ground, lifted back
    setAnimationFact(entityId, 'sink', true);
    setAnimationFact(entityId, 'clamp', 0);
    settle();
    const sunk = snapshot();
    setAnimationFact(entityId, 'clamp', 1);
    settle();
    const { lifts } = clampValues();
    // The left foot pitched 10° (its ankle the higher need), the right 40° (its toes')
    expect(lifts[LIMB.LEFT_FOOT]).toBeGreaterThan(0.1);
    expect(lifts[LIMB.RIGHT_FOOT]).toBeGreaterThan(0.1);
    for (const [foot, toes, limb] of [
      [BONE.footL, BONE.toesL, LIMB.LEFT_FOOT],
      [BONE.footR, BONE.toesR, LIMB.RIGHT_FOOT],
    ]) {
      const after = worldOf(foot);
      expect(after.y - sunk[foot].position.y).toBeCloseTo(lifts[limb], 4);
      // The ankle 0.05 m over the floor (its rest height) or the toes on it, whichever is higher
      const ankleGap = after.y - 0.05;
      const toesGap = worldOf(toes).y;
      expect(Math.min(ankleGap, toesGap)).toBeGreaterThan(-1e-4);
      expect(Math.min(ankleGap, toesGap)).toBeCloseTo(0, 4);
    }
    // On a 20° slope rising along the facing, each end over the plane under it
    setFloor(0.1, 20);
    settle();
    const tan = Math.tan((20 * Math.PI) / 180);
    for (const toes of [BONE.toesL, BONE.toesR]) {
      const point = worldOf(toes);
      expect(point.y - (0.1 + point.x * tan)).toBeGreaterThan(-1e-4);
    }
  });

  test('without a floor hit or a character nothing; a rig without arms or a head clamps its feet', async () => {
    expect(await attachClamp({}, { hasCharacter: false })).toBe(true);
    settle();
    expect(clampValues().lifts.every(Number.isNaN)).toBe(true);

    deleteInstance();
    createInstance('humanoidFull');
    expect(await attachClamp()).toBe(true);
    floorRay.isHit = false;
    settle();
    expect(clampValues().lifts.every(Number.isNaN)).toBe(true);
    expect(clampValues().weight).toBe(1);

    // The humanoid: legs only, no toes
    floorRay.isHit = true;
    deleteInstance();
    createInstance('humanoid');
    expect(await attachClamp({}, { roles: HUMANOID_ROLES })).toBe(true);
    setAnimationFact(entityId, 'sink', true);
    settle();
    const { lifts } = clampValues();
    expect(lifts.slice(0, 3).every(Number.isNaN)).toBe(true);
    expect(lifts[LIMB.LEFT_FOOT]).toBeGreaterThan(0.1);
    // Without toes, the ankle on its rest height
    expect(worldOf(HUMANOID.footL).y).toBeCloseTo(0.05, 4);
    expect(worldOf(HUMANOID.footR).y).toBeCloseTo(0.05, 4);
    expect(warn).not.toHaveBeenCalled();
  });

  test('the draw: the clamped limb, the floor under its end, the gap to it and the lift', async () => {
    expect(await attachClamp({ bones: ['LEFT_HAND'] })).toBe(true);
    setFloor(1);
    settle();
    // A debug module: loaded as the debugger loads it
    const { drawModifierDebug, MODIFIER_DEBUG_COLORS } = await import(
      '../debug/_dbg__ModifierDebugDraw'
    );
    const ids = Object.keys(MODIFIER_DEBUG_COLORS) as ModifierDebugLineId[];
    const targets = Object.fromEntries(ids.map((id) => [id, createArrayWriteTarget(256)]));
    const writers = Object.fromEntries(
      ids.map((id) => [id, new LineWriter(targets[id])])
    ) as ModifierDebugWriters;
    const space = { rigToWorld: rigToWorld().elements, worldToSpace: new THREE.Matrix4().elements };
    drawModifierDebug(data, 0, space, writers);
    const segments = (id: ModifierDebugLineId) =>
      Array.from({ length: writers[id].segmentCount }, (_, i) => [
        new THREE.Vector3().fromArray(targets[id].positions, i * 6),
        new THREE.Vector3().fromArray(targets[id].positions, i * 6 + 3),
      ]);
    const hand = worldOf(BONE.handL);
    // The arm: the shoulder to the elbow to the wrist
    const chain = segments('chain');
    expect(chain).toHaveLength(2);
    expect(chain[0][0].distanceTo(worldOf(BONE.upperArmL))).toBeLessThan(1e-5);
    expect(chain[1][1].distanceTo(hand)).toBeLessThan(1e-5);
    // The gap down onto the floor 1 m up, a square on it
    const [gap] = segments('foot');
    expect(gap[0].distanceTo(hand)).toBeLessThan(1e-5);
    expect(gap[1].y).toBeCloseTo(1, 5);
    const square = segments('floor');
    expect(square).toHaveLength(4);
    expect(square.every(([a, b]) => Math.abs(a.y - 1) < 1e-5 && Math.abs(b.y - 1) < 1e-5)).toBe(
      true
    );
    // The lift: from the wrist down to where the pose had it
    const [lift] = segments('turn');
    expect(lift[0].distanceTo(hand)).toBeLessThan(1e-5);
    expect(lift[1].y).toBeCloseTo(0.92, 4);
    // An end not clamped draws nothing of its own
    expect(segments('target')).toHaveLength(0);
  });

  test('bones out of order refuse the graph', async () => {
    expect(
      await attachClamp(
        {},
        { roles: { ...HUMANOID_FULL_ROLES, LEFT_HAND: 'upperArmL', LEFT_UPPER_ARM: 'handL' } }
      )
    ).toBe(false);
    expect(warn.mock.calls.flat().join(' ')).toContain(
      "the left arm's bones aren't each below the one before"
    );
  });

  test('nothing allocated a frame', async () => {
    const FRAMES = 10_000;
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as () => void;
    /** The heap's growth over `FRAMES` frames after as many to warm up */
    const measure = () => {
      for (let i = 0; i < FRAMES; i++) animationSystem(world, 1 / 60);
      gc();
      const before = process.memoryUsage().heapUsed;
      for (let i = 0; i < FRAMES; i++) animationSystem(world, 1 / 60);
      return process.memoryUsage().heapUsed - before;
    };
    // At weight 0, then lifting every end out of `bow` on a slope, crossfading in and out
    expect(await attachClamp({ states: ['bow'] }, { fade: 0.2 })).toBe(true);
    setAnimationFact(entityId, 'clamp', 0);
    const skipped = measure();
    setAnimationFact(entityId, 'clamp', 1);
    setAnimationFact(entityId, 'bow', true);
    setFloor(0.6, 10);
    const clamped = measure();
    expect(clampValues().lifts.every((lift) => lift > 0)).toBe(true);
    // A boxed double a frame would be 10 000 × 16 B: 160 KB
    expect(clamped - skipped).toBeLessThan(64 * 1024);
  });
});

// p402 Phase 3 section 2
describe("LIMB_CLAMP with floor: 'CASTS'", () => {
  /** The ground under a point: its height and normal, null for a hole */
  type Ground = { y: number; n?: [number, number, number] } | null;
  const FLAT: Ground = { y: 0 };
  let ground: (x: number, z: number) => Ground = () => FLAT;
  /** The ground by a ray's place in the batch, in place of `ground` (the no-allocation test's: a
   * double argument to a call V8 doesn't inline is boxed) */
  let groundOf: ((rays: Float32Array, r: number) => Ground) | null = null;
  /** Each batch's ray count, as the stub world got them (while recording) */
  let batches: number[] = [];
  let isRecording = true;
  const UP = [0, 1, 0] as const;
  /** The rays' hits from `ground`: a ray straight down hits it within its reach */
  const answer = (rays: Float32Array, count: number, out: Float32Array) => {
    for (let i = 0; i < count; i++) {
      const r = i * RAY_BATCH_IN_STRIDE;
      const o = i * RAY_BATCH_OUT_STRIDE;
      const hit = groundOf ? groundOf(rays, r) : ground(rays[r], rays[r + 2]);
      const toi = hit ? rays[r + 1] - hit.y : -1;
      if (!hit || toi < 0 || toi > rays[r + 6]) {
        out[o] = -1;
        out[o + 4] = -1;
        continue;
      }
      const n = hit.n ?? UP;
      out[o] = toi;
      out[o + 1] = n[0];
      out[o + 2] = n[1];
      out[o + 3] = n[2];
      out[o + 4] = 1;
    }
  };
  const stubWorld = {
    castRayBatchSync: (rays: Float32Array, count: number, out: Float32Array) => {
      if (isRecording) batches.push(count);
      answer(rays, count, out);
    },
    castRayBatch: (rays: Float32Array, count: number) => {
      batches.push(count);
      const out = new Float32Array(count * RAY_BATCH_OUT_STRIDE);
      answer(rays, count, out);
      return Promise.resolve(out);
    },
  } as unknown as WorldAPI;
  const saved = { world: facade.world, isEnabled: facade.worldEnabled, state: facade.state };
  const HANDS = { bones: ['LEFT_HAND', 'RIGHT_HAND'], floor: 'CASTS' } as const;
  /** The visual faces the character's facing, +x: its left is -z */
  const stepUnderLeft = (height: number) => {
    ground = (_, z) => (z < 0 ? { y: height } : FLAT);
  };

  beforeEach(() => {
    ground = () => FLAT;
    groundOf = null;
    batches = [];
    isRecording = true;
    facade.world = stubWorld;
    facade.worldEnabled = true;
    facade.state = { ...saved.state, workerTarget: 'MAIN_THREAD' };
    resetFootCasts();
  });

  afterEach(() => {
    facade.world = saved.world;
    facade.worldEnabled = saved.isEnabled;
    facade.state = saved.state;
    resetFootCasts();
  });

  test("each hand on the floor its own ray finds: a step under the left lifts it alone, the floor ray's plane not read", async () => {
    expect(await attachClamp(HANDS, { hasBody: true })).toBe(true);
    settle();
    // One ray each, at the wrist, in one batch
    expect(batches).toEqual([2]);
    expect(clampValues().lifts).toEqual([NaN, 0, 0, NaN, NaN]);
    const before = worldOf(BONE.handR);
    // A step 1 m up under the left hand only; the floor ray still on the visual's ground
    stepUnderLeft(1);
    settle();
    expect(clampValues().lifts[LIMB.LEFT_HAND]).toBeCloseTo(0.12, 5);
    expect(worldOf(BONE.handL).y).toBeCloseTo(1.04, 4);
    expect(clampValues().lifts[LIMB.RIGHT_HAND]).toBe(0);
    expect(worldOf(BONE.handR).distanceTo(before)).toBeCloseTo(0, 5);
  });

  test("a miss: no floor within castDown, no lift, though the floor ray's plane is over the hand; no body: the plane", async () => {
    expect(await attachClamp({ ...HANDS, castDown: 0.5 }, { hasBody: true })).toBe(true);
    setFloor(1);
    // A floor 0.6 m under the wrists: past castDown
    ground = () => ({ y: 0.32 });
    settle();
    expect(clampValues().lifts).toEqual([NaN, 0, 0, NaN, NaN]);
    expect(worldOf(BONE.handL).y).toBeCloseTo(0.92, 5);
    // Within it: on that floor (the wrists over their margin)
    ground = () => ({ y: 0.9 });
    settle();
    expect(clampValues().lifts[LIMB.LEFT_HAND]).toBeCloseTo(0.02, 5);

    // A character without a physics body (the animation editor's stub): nothing cast
    deleteInstance();
    createInstance('humanoidFull');
    batches = [];
    expect(await attachClamp(HANDS)).toBe(true);
    settle();
    expect(batches).toEqual([]);
    expect(clampValues().lifts[LIMB.LEFT_HAND]).toBeCloseTo(0.12, 5);
  });

  test("a foot takes a casting FOOT_IK's floor and isn't cast; the head and hands cast in the same frame", async () => {
    const clamp = {
      bones: ['LEFT_FOOT', 'LEFT_HAND'],
      floor: 'CASTS',
      margin: { feet: 0.1 },
    } as const;
    expect(await attachClamp(clamp, { hasBody: true, footIk: { floor: 'CASTS' } })).toBe(true);
    // A 15 cm step under the left foot (and its hand)
    stepUnderLeft(0.15);
    settle();
    // The FOOT_IK's six rays (heel, ball, tip a foot), then the clamp's hand alone
    expect(batches).toEqual([6, 1]);
    // The FOOT_IK put the foot on the step at its pose's height (0.099 m over its ground); the
    // clamp keeps it 0.1 over its rest height on the step's floor, not the floor ray's
    const { lifts } = clampValues();
    expect(lifts[LIMB.LEFT_FOOT]).toBeGreaterThan(0.04);
    expect(worldOf(BONE.footL).y).toBeCloseTo(0.15 + 0.05 + 0.1, 4);

    // On the floor ray's plane too: the FOOT_IK's floor still wins for the feet
    deleteInstance();
    createInstance('humanoidFull');
    expect(
      await attachClamp({ ...clamp, floor: 'RAY' }, { hasBody: true, footIk: { floor: 'CASTS' } })
    ).toBe(true);
    settle();
    expect(worldOf(BONE.footL).y).toBeCloseTo(0.3, 4);
  });

  test('WORKER_THREAD: the ends in the feet’s one batch a frame, read a frame late', async () => {
    facade.state = { ...saved.state, workerTarget: 'WORKER_THREAD' };
    expect(await attachClamp(HANDS, { hasBody: true, footIk: { floor: 'CASTS' } })).toBe(true);
    stepUnderLeft(1);
    settle();
    // Sent at the frame's end, the feet's and the hands' rays in one request; nothing back yet:
    // the floor ray's plane, under the wrists
    expect(batches).toEqual([8]);
    expect(getFootCastStats().inFlight).toBe(1);
    expect(clampValues().lifts[LIMB.LEFT_HAND]).toBe(0);
    await Promise.resolve();
    settle();
    expect(batches).toEqual([8, 8]);
    expect(clampValues().lifts[LIMB.LEFT_HAND]).toBeCloseTo(0.12, 5);
  });

  test('MAIN_THREAD: the casts add nothing to a frame against the floor ray', async () => {
    const FRAMES = 10_000;
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as () => void;
    const measure = () => {
      for (let i = 0; i < FRAMES; i++) animationSystem(world, 1 / 60);
      gc();
      const before = process.memoryUsage().heapUsed;
      for (let i = 0; i < FRAMES; i++) animationSystem(world, 1 / 60);
      return process.memoryUsage().heapUsed - before;
    };
    isRecording = false;
    const STEP = { y: 0.5 };
    const SLOPE = { y: 0.45, n: [-0.3, 0.95, 0] as [number, number, number] };
    groundOf = (rays, r) => (rays[r + 2] < 0 ? STEP : SLOPE);
    setFloor(0.45);
    expect(await attachClamp({ floor: 'RAY' }, { hasBody: true })).toBe(true);
    setAnimationFact(entityId, 'bow', true);
    const ray = measure();
    deleteInstance();
    createInstance('humanoidFull');
    expect(await attachClamp({ floor: 'CASTS' }, { hasBody: true })).toBe(true);
    setAnimationFact(entityId, 'bow', true);
    const casts = measure();
    expect(clampValues().lifts.every((lift) => lift > 0)).toBe(true);
    // A boxed double a frame would be 10 000 × 16 B: 160 KB
    expect(casts - ray).toBeLessThan(64 * 1024);
  });
});
