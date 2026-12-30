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
import type { AnimationData, RigSocketDef } from '../AnimationTypes';
import type { ModifierDebugLineId, ModifierDebugWriters } from '../debug/_dbg__ModifierDebugDraw';
import { createArrayWriteTarget, LineWriter } from '../../lines/LineWriter';
import { defineAnimGraph, setAnimationFact, setAnimationGraphAsync } from './AnimGraphApi';
import { MODIFIER_VALUE } from './AnimGraphSeam';
import type { AnimHandIkDef } from './AnimGraphTypes';
import {
  createGraphTestInstance,
  graphTestRuntime,
  HUMANOID_FULL as BONE,
  HUMANOID_FULL_ROLES,
} from './AnimGraphTestRig';
import { setAnimationTarget } from './AnimTargetApi';
import { clearClipSetMetadata } from './ClipSets';
import { getFootCastStats, resetFootCasts } from './FootCasts';
import { visualFrame } from './FootModifiers';
import { HAND_WALL, HAND_WALL_STATE } from './HandIk';

// p404 Phase 4: a `HAND_IK` with a `wall` on the full test humanoid (its `sink` clip: standing still,
// the arms hanging from the chest) on a stub character (a physics object) and a stub physics world
// whose rays answer from scripted wall planes, through the animation system as a game runs it.

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Object3D;
const DEGREES = Math.PI / 180;

/** The palm sockets: 6 cm down the hand, 2 cm ahead, the palm (+z) facing back (180° about y),
 * its fingers (+y) down the hand (180° about z after it) */
const SOCKETS: Record<string, RigSocketDef> = {
  palmL: {
    role: 'LEFT_HAND',
    position: { x: 0, y: -0.06, z: 0.02 },
    rotation: { x: 0, y: 180, z: 180 },
  },
  palmR: {
    role: 'RIGHT_HAND',
    position: { x: 0, y: -0.06, z: 0.02 },
    rotation: { x: 0, y: 180, z: 180 },
  },
};

/** A wall: a plane through `point` facing `normal`, and where it has a hole */
type Wall = { point: THREE.Vector3; normal: THREE.Vector3; hole?: (at: THREE.Vector3) => boolean };
let walls: Wall[] = [];
/** Each batch's ray count, as the stub world got them */
let batches: number[] = [];
let isRecording = true;
const at = new THREE.Vector3();
const toWall = new THREE.Vector3();
/** The rays' hits: each ray's nearest wall it meets from its front, within its reach */
const answer = (rays: Float32Array, count: number, out: Float32Array) => {
  for (let i = 0; i < count; i++) {
    const r = i * RAY_BATCH_IN_STRIDE;
    const o = i * RAY_BATCH_OUT_STRIDE;
    out[o] = -1;
    out[o + 4] = -1;
    let best = Infinity;
    for (let w = 0; w < walls.length; w++) {
      const { point, normal, hole } = walls[w];
      const facing = rays[r + 3] * normal.x + rays[r + 4] * normal.y + rays[r + 5] * normal.z;
      if (!(facing < 0)) continue;
      toWall.set(point.x - rays[r], point.y - rays[r + 1], point.z - rays[r + 2]);
      const toi = toWall.dot(normal) / facing;
      if (toi < 0 || toi > rays[r + 6] || toi >= best) continue;
      at.set(
        rays[r] + rays[r + 3] * toi,
        rays[r + 1] + rays[r + 4] * toi,
        rays[r + 2] + rays[r + 5] * toi
      );
      if (hole?.(at)) continue;
      best = toi;
      out[o] = toi;
      out[o + 1] = normal.x;
      out[o + 2] = normal.y;
      out[o + 3] = normal.z;
      out[o + 4] = w + 1;
    }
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

/** The stub character's floor ray (flat at 0 under the root at 0.8 m) and state */
const floorRay = {
  resolvedAtStep: 0,
  isHit: true,
  distance: 0.8,
  maxDistance: 2,
  point: { x: 0, y: 0, z: 0 },
};
const characterState = {
  isGrounded: true,
  groundNormal: { x: 0, y: 1, z: 0 },
  relVelocity: { x: 0, y: 0, z: 0 },
  charRotation: 0,
};

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  clearClipSetMetadata();
  ({
    id: entityId,
    instance: data,
    root,
  } = createGraphTestInstance(world, undefined, 'humanoidFull'));
  root.position.set(0, 0.8, 0);
  walls = [];
  batches = [];
  isRecording = true;
  facade.world = stubWorld;
  facade.worldEnabled = true;
  facade.state = { ...saved.state, workerTarget: 'MAIN_THREAD' };
  resetFootCasts();
  warn.mockClear();
});

afterEach(() => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
  facade.world = saved.world;
  facade.worldEnabled = saved.isEnabled;
  facade.state = saved.state;
  resetFootCasts();
});

/** Both hands on walls (each at the Fact `w`'s weight), the wall's keys and the hands' options
 * given; a `ledge` hand with a target instead with `isLedge` */
const attach = (
  opts: {
    wall?: AnimHandIkDef['wall'];
    hand?: Partial<AnimHandIkDef>;
    hasBody?: boolean;
    isLedge?: boolean;
  } = {}
) => {
  if (opts.hasBody !== false)
    world.addComponent(entityId, ComponentType.TAG_IS_PHYSICS_OBJECT, true);
  const character = {
    id: 'hero',
    entityId,
    controller: {
      kind: 'DYNAMIC_CHARACTER',
      tick: () => {},
      state: characterState,
      probes: { floorRay },
      config: { values: { height: 1.6, radius: 0.3 } },
    },
  } as unknown as CharacterObject;
  const hand = (side: 'LEFT' | 'RIGHT'): AnimHandIkDef => ({
    type: 'HAND_IK',
    side,
    tip: side === 'LEFT' ? 'palmL' : 'palmR',
    weight: 'w',
    ...(opts.isLedge ? { target: 'ledge' } : { wall: opts.wall ?? {} }),
    ...opts.hand,
  });
  return setAnimationGraphAsync(
    entityId,
    defineAnimGraph({
      facts: { w: { type: 'NUMBER', default: 1 } },
      targets: { ledge: { type: 'TRANSFORM' } },
      layers: [
        { name: 'base', entry: 'still', states: [{ name: 'still', motion: { slot: 'still' } }] },
      ],
      modifiers: opts.isLedge ? [hand('LEFT')] : [hand('LEFT'), hand('RIGHT')],
    }),
    { clips: { still: 'sink' }, roles: HUMANOID_FULL_ROLES, sockets: SOCKETS, character }
  );
};

const frame = () => animationSystem(world, 1 / 60);
const frames = (count: number) => {
  for (let i = 0; i < count; i++) frame();
};

/** The visual's transform in the world, as the modifiers last wrote it */
const visualMatrix = () => {
  const f = visualFrame;
  return new THREE.Matrix4().set(
    f[0],
    f[3],
    f[6],
    f[9],
    f[1],
    f[4],
    f[7],
    f[10],
    f[2],
    f[5],
    f[8],
    f[11],
    0,
    0,
    0,
    1
  );
};
/** A bone's place and rotation in the world, or a socket's on it */
const placeOf = (bone: number, socket?: RigSocketDef) => {
  const matrix = visualMatrix().multiply(
    new THREE.Matrix4().fromArray(data.worldMatrices, bone * 16)
  );
  if (socket) {
    const { x, y, z } = socket.rotation!;
    matrix.multiply(
      new THREE.Matrix4().compose(
        new THREE.Vector3(socket.position!.x, socket.position!.y, socket.position!.z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(x * DEGREES, y * DEGREES, z * DEGREES)),
        new THREE.Vector3(1, 1, 1)
      )
    );
  }
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  matrix.decompose(position, rotation, new THREE.Vector3());
  return { position, rotation };
};
/** A hand's (0 the left, 1 the right) palm socket in the world */
const palmOf = (side: number) =>
  side === 0 ? placeOf(BONE.handL, SOCKETS.palmL) : placeOf(BONE.handR, SOCKETS.palmR);

const modifier = (side: number) => data.graph!.modifiers[side];
const wallOf = (side: number) => modifier(side).values[MODIFIER_VALUE.HAND_WALL];
const reachOf = (side: number) => modifier(side).values[MODIFIER_VALUE.HAND_REACH];
const weightOf = (side: number) => modifier(side).values[MODIFIER_VALUE.WEIGHT];
/** The shoulder, and the visual's level forward and a hand's side, in the world: its rays' */
const raysOf = (side: number) => {
  const casts = modifier(side).casts!;
  const point = casts[0].points;
  return {
    shoulder: new THREE.Vector3(point[0], point[1], point[2]),
    forward: new THREE.Vector3(casts[0].direction.x, casts[0].direction.y, casts[0].direction.z),
    out: new THREE.Vector3(casts[2].direction.x, casts[2].direction.y, casts[2].direction.z),
  };
};
/** The arm's length in the world (the test rig's 0.53 m × the visual's scale) */
const armLength = () =>
  0.53 * new THREE.Vector3(visualFrame[0], visualFrame[1], visualFrame[2]).length();
/** A wall `distance` m from the shoulder along `direction`, facing back at it */
const wallAt = (from: THREE.Vector3, direction: THREE.Vector3, distance: number): Wall => ({
  point: from.clone().addScaledVector(direction, distance),
  normal: direction.clone().negate(),
});

describe('HAND_IK with a wall', () => {
  test('a wall ahead: both hands on it (a brace), each palm into it, its fingers up and out', async () => {
    expect(await attach()).toBe(true);
    frame();
    // No wall: three rays a hand
    // On MAIN_THREAD each hand's at once, before its solve
    expect(batches).toEqual([3, 3]);
    expect(wallOf(0)).toBe(HAND_WALL.CLEAR);
    expect(weightOf(0)).toBe(0);
    const left = raysOf(0);
    const right = raysOf(1);
    // Level, and the left hand's side is the visual's left: the other's the opposite
    expect(left.forward.y).toBeCloseTo(0, 9);
    expect(left.out.dot(right.out)).toBeCloseTo(-1, 9);
    expect(left.forward.dot(left.out)).toBeCloseTo(0, 9);
    walls = [wallAt(left.shoulder, left.forward, 0.3)];
    frame();
    const up = new THREE.Vector3(0, 1, 0);
    for (const side of [0, 1]) {
      const { shoulder, forward, out } = raysOf(side);
      expect(wallOf(side)).toBe(HAND_WALL.ON);
      expect(weightOf(side)).toBe(1);
      expect(modifier(side).state![HAND_WALL_STATE.RAY]).toBe(0);
      // The shoulder's foot on the wall, 0.1 m out to the hand's side and 0.1 m down
      const place = shoulder
        .clone()
        .addScaledVector(forward, 0.3)
        .addScaledVector(out, 0.1)
        .addScaledVector(up, -0.1);
      expect(reachOf(side)).toBeCloseTo(place.distanceTo(shoulder) / armLength(), 6);
      const palm = palmOf(side);
      expect(palm.position.distanceTo(place)).toBeLessThan(1e-4);
      // +z into the wall; +y the wall's up turned 30° out
      const z = new THREE.Vector3(0, 0, 1).applyQuaternion(palm.rotation);
      const y = new THREE.Vector3(0, 1, 0).applyQuaternion(palm.rotation);
      expect(z.angleTo(forward) / DEGREES).toBeLessThan(0.01);
      const fingers = up
        .clone()
        .multiplyScalar(Math.cos(30 * DEGREES))
        .addScaledVector(out, Math.sin(30 * DEGREES));
      expect(y.angleTo(fingers) / DEGREES).toBeLessThan(0.01);
    }
  });

  test('a wall beside: the near hand on it, its fingers up and forward; the other clear', async () => {
    expect(await attach()).toBe(true);
    frame();
    const { shoulder, forward, out } = raysOf(0);
    walls = [wallAt(shoulder, out, 0.25)];
    frame();
    expect(wallOf(0)).toBe(HAND_WALL.ON);
    expect(wallOf(1)).toBe(HAND_WALL.CLEAR);
    expect(weightOf(1)).toBe(0);
    // Found by the 45° ray first (the side's ray meets the same plane as near)
    expect(modifier(0).state![HAND_WALL_STATE.RAY]).toBe(1);
    const up = new THREE.Vector3(0, 1, 0);
    const place = shoulder
      .clone()
      .addScaledVector(out, 0.25)
      .addScaledVector(forward, 0.1)
      .addScaledVector(up, -0.1);
    const palm = palmOf(0);
    expect(palm.position.distanceTo(place)).toBeLessThan(1e-4);
    const y = new THREE.Vector3(0, 1, 0).applyQuaternion(palm.rotation);
    const fingers = up
      .clone()
      .multiplyScalar(Math.cos(30 * DEGREES))
      .addScaledVector(forward, Math.sin(30 * DEGREES));
    expect(y.angleTo(fingers) / DEGREES).toBeLessThan(0.01);
    expect(
      new THREE.Vector3(0, 0, 1).applyQuaternion(palm.rotation).angleTo(out) / DEGREES
    ).toBeLessThan(0.01);
  });

  test('out of reach, too near and past the rays: no contact, its reason', async () => {
    expect(await attach({ wall: { halfLife: 0 } })).toBe(true);
    frame();
    const { shoulder, forward } = raysOf(0);
    const arm = armLength();
    // The ray meets it within its reach, but the place (0.1 m along and down) is past 0.9 of the arm
    walls = [wallAt(shoulder, forward, 0.88 * arm)];
    frame();
    expect(wallOf(0)).toBe(HAND_WALL.FAR);
    expect(reachOf(0)).toBeGreaterThan(0.9);
    expect(weightOf(0)).toBe(0);
    // Past the rays' reach: none meets it
    walls = [wallAt(shoulder, forward, 0.95 * arm)];
    frame();
    expect(wallOf(0)).toBe(HAND_WALL.CLEAR);
    expect(reachOf(0)).toBeNaN();
    // The body against it: under 0.35 of the arm
    walls = [wallAt(shoulder, forward, 0.08)];
    frame();
    expect(wallOf(0)).toBe(HAND_WALL.NEAR);
    expect(reachOf(0)).toBeLessThan(0.35);
    expect(weightOf(0)).toBe(0);
    // Back within reach
    walls = [wallAt(shoulder, forward, 0.3)];
    frame();
    expect(wallOf(0)).toBe(HAND_WALL.ON);
    expect(weightOf(0)).toBe(1);
  });

  test("on the wall, it holds 0.05 of the arm past its bounds: a body standing at one doesn't flicker", async () => {
    expect(await attach({ wall: { halfLife: 0 } })).toBe(true);
    frame();
    const { shoulder, forward } = raysOf(0);
    const arm = armLength();
    /** The wall's distance putting the place at `share` of the arm from the shoulder */
    const at = (share: number) => Math.sqrt((share * arm) ** 2 - 0.02);
    // Just under the least reach: not on from off
    walls = [wallAt(shoulder, forward, at(0.33))];
    frame();
    expect(wallOf(0)).toBe(HAND_WALL.NEAR);
    // On, then back to 0.33 and 0.31: held; at 0.29, past the hold: off
    walls = [wallAt(shoulder, forward, at(0.5))];
    frame();
    expect(wallOf(0)).toBe(HAND_WALL.ON);
    for (const [share, status] of [
      [0.33, HAND_WALL.ON],
      [0.31, HAND_WALL.ON],
      [0.29, HAND_WALL.NEAR],
      [0.33, HAND_WALL.NEAR],
    ] as const) {
      walls = [wallAt(shoulder, forward, at(share))];
      frame();
      expect(wallOf(0), `${share}`).toBe(status);
      expect(reachOf(0)).toBeCloseTo(share, 5);
    }
    // The same past the reach: 0.92 held, 0.96 off (the rays reach 0.9 of the arm, so the wall's
    // farther along the ray than the place's share: the ray meets it while 0.1 m along and down
    // carry the place past)
    walls = [wallAt(shoulder, forward, at(0.85))];
    frame();
    expect(wallOf(0)).toBe(HAND_WALL.ON);
    walls = [wallAt(shoulder, forward, at(0.92))];
    frame();
    expect(wallOf(0)).toBe(HAND_WALL.ON);
    walls = [wallAt(shoulder, forward, at(0.96))];
    frame();
    expect(wallOf(0)).not.toBe(HAND_WALL.ON);
  });

  test('a wall grazed: past maxAngle from every ray back, not leaned on', async () => {
    expect(await attach({ wall: { maxAngle: 30 } })).toBe(true);
    frame();
    const { shoulder, forward, out } = raysOf(0);
    // Ahead and across to the other side, facing back toward the hand's side: 45° from the
    // forward ray back, 90° from the 45° ray's, behind the side ray's
    const normal = forward.clone().negate().add(out).normalize();
    walls = [{ point: shoulder.clone().addScaledVector(forward, 0.3), normal }];
    frame();
    expect(wallOf(0)).toBe(HAND_WALL.CLEAR);
    expect(modifier(0).state![HAND_WALL_STATE.RAY]).toBe(-1);
    // The default 60°: the forward ray takes it
    expect(await attach()).toBe(true);
    frame();
    frame();
    expect(wallOf(0)).toBe(HAND_WALL.ON);
    expect(modifier(0).state![HAND_WALL_STATE.RAY]).toBe(0);
    // The palm into the wall, along its normal
    const z = new THREE.Vector3(0, 0, 1).applyQuaternion(palmOf(0).rotation);
    expect(z.angleTo(normal.clone().negate()) / DEGREES).toBeLessThan(0.01);
  });

  test('a hole in the wall: the hand eases off, on the plane it had; the next wall taken at once', async () => {
    expect(await attach({ hand: { weightBlendTime: 0.3 }, wall: { halfLife: 0 } })).toBe(true);
    frame();
    const { shoulder, forward } = raysOf(0);
    const wall = wallAt(shoulder, forward, 0.3);
    walls = [wall];
    // Eased on over 0.3 s: 18 frames
    frame();
    expect(weightOf(0)).toBeCloseTo(1 / 18, 9);
    frames(17);
    expect(weightOf(0)).toBeCloseTo(1, 9);
    const state = modifier(0).state!;
    const target = () => Array.from({ length: 7 }, (_, c) => state[HAND_WALL_STATE.TARGET_X + c]);
    const onWall = target();
    // A hole round the shoulder's height: every ray misses
    wall.hole = (point) => Math.abs(point.y - shoulder.y) < 0.2;
    frame();
    expect(wallOf(0)).toBe(HAND_WALL.CLEAR);
    expect(weightOf(0)).toBeCloseTo(17 / 18, 9);
    // Its target still on the plane it had (the pose under it hasn't moved)
    expect(state[HAND_WALL_STATE.HAS]).toBe(1);
    for (const [c, value] of target().entries()) expect(value).toBeCloseTo(onWall[c], 9);
    frames(17);
    expect(weightOf(0)).toBe(0);
    // At 0, nothing left to ease: the plane dropped, the hand still casting
    frame();
    expect(modifier(0).state![HAND_WALL_STATE.HAS]).toBe(0);
    expect(wallOf(0)).toBe(HAND_WALL.CLEAR);
    expect(batches.at(-1)).toBe(3);
    // A wall farther: its plane at once, not eased from the old one
    walls = [wallAt(shoulder, forward, 0.4)];
    frame();
    const foot = new THREE.Vector3(
      state[HAND_WALL_STATE.X],
      state[HAND_WALL_STATE.Y],
      state[HAND_WALL_STATE.Z]
    );
    expect(foot.distanceTo(shoulder.clone().addScaledVector(forward, 0.4))).toBeLessThan(1e-6);
  });

  test("the wall's plane eases with its half-life; its weight's Fact at 0 eases it off", async () => {
    expect(await attach({ hand: { weightBlendTime: 0.3 }, wall: { halfLife: 0.1 } })).toBe(true);
    frame();
    const { shoulder, forward } = raysOf(0);
    walls = [wallAt(shoulder, forward, 0.3)];
    frames(18);
    const state = modifier(0).state!;
    const distance = () =>
      new THREE.Vector3(
        state[HAND_WALL_STATE.X],
        state[HAND_WALL_STATE.Y],
        state[HAND_WALL_STATE.Z]
      )
        .sub(shoulder)
        .dot(forward);
    expect(distance()).toBeCloseTo(0.3, 6);
    // 10 cm nearer: half the way in 0.1 s
    walls = [wallAt(shoulder, forward, 0.2)];
    frames(6);
    expect(distance()).toBeCloseTo(0.25, 4);
    // The weight off: eased out on the wall over 0.3 s, then the plane dropped
    expect(setAnimationFact(entityId, 'w', 0)).toBe(true);
    frame();
    expect(weightOf(0)).toBeCloseTo(17 / 18, 9);
    expect(wallOf(0)).toBe(HAND_WALL.ON);
    frames(17);
    expect(weightOf(0)).toBe(0);
    frame();
    expect(wallOf(0)).toBe(HAND_WALL.NONE);
    expect(state[HAND_WALL_STATE.HAS]).toBe(0);
  });

  test('no physics body: nothing cast, the hand off', async () => {
    expect(await attach({ hasBody: false })).toBe(true);
    walls = [{ point: new THREE.Vector3(0, 0, 0.2), normal: new THREE.Vector3(0, 0, -1) }];
    frames(2);
    expect(batches).toEqual([]);
    expect(wallOf(0)).toBe(HAND_WALL.NONE);
    expect(weightOf(0)).toBe(0);
  });

  test('WORKER_THREAD: the rays in the frame-end batch, the wall read a frame late', async () => {
    facade.state = { ...saved.state, workerTarget: 'WORKER_THREAD' };
    expect(await attach()).toBe(true);
    frame();
    await Promise.resolve();
    const { shoulder, forward } = raysOf(0);
    walls = [wallAt(shoulder, forward, 0.3)];
    frame();
    // The last frame's reply (no wall): not yet
    expect(batches).toEqual([6, 6]);
    expect(wallOf(0)).toBe(HAND_WALL.CLEAR);
    await Promise.resolve();
    expect(getFootCastStats().applied).toBe(2);
    frame();
    expect(wallOf(0)).toBe(HAND_WALL.ON);
    expect(wallOf(1)).toBe(HAND_WALL.ON);
  });

  test("a ledge: a target's hand with the palm's tip puts the palm on the edge", async () => {
    expect(await attach({ isLedge: true })).toBe(true);
    frame();
    const shoulder = placeOf(BONE.upperArmL).position;
    const forward = new THREE.Vector3(visualFrame[6], 0, visualFrame[8]).normalize();
    // On the edge ahead and over the shoulder, the palm down onto the ledge's top
    const position = shoulder
      .clone()
      .addScaledVector(forward, 0.25)
      .add(new THREE.Vector3(0.05, 0.15, 0));
    const rotation = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, -1, 0)
    );
    expect(setAnimationTarget(entityId, 'ledge', { position, rotation })).toBe(true);
    frame();
    const palm = palmOf(0);
    expect(palm.position.distanceTo(position)).toBeLessThan(1e-4);
    expect(palm.rotation.angleTo(rotation) / DEGREES).toBeLessThan(0.01);
    // Not a wall hand: no rays
    expect(modifier(0).casts).toBeNull();
  });

  test('the draw: the rays to their hits, the wall, the palm on it', async () => {
    expect(await attach()).toBe(true);
    frame();
    const { shoulder, forward, out } = raysOf(0);
    walls = [wallAt(shoulder, forward, 0.3)];
    frame();
    // A debug module: loaded as the debugger loads it
    const { drawModifierDebug, MODIFIER_DEBUG_COLORS } = await import(
      '../debug/_dbg__ModifierDebugDraw'
    );
    const ids = Object.keys(MODIFIER_DEBUG_COLORS) as ModifierDebugLineId[];
    const targets = Object.fromEntries(ids.map((id) => [id, createArrayWriteTarget(64)]));
    const writers = Object.fromEntries(
      ids.map((id) => [id, new LineWriter(targets[id])])
    ) as ModifierDebugWriters;
    const segments = (id: ModifierDebugLineId) =>
      Array.from({ length: writers[id].segmentCount }, (_, i) => [
        new THREE.Vector3().fromArray(targets[id].positions, i * 6),
        new THREE.Vector3().fromArray(targets[id].positions, i * 6 + 3),
      ]);
    drawModifierDebug(
      data,
      0,
      { rigToWorld: visualMatrix().elements, worldToSpace: new THREE.Matrix4().elements },
      writers
    );
    // Three rays from 0.1 m behind the shoulder, each meeting the wall (a cross at each hit)
    const floor = segments('floor');
    const rays = floor.filter(
      (s) => s[0].distanceTo(shoulder.clone().addScaledVector(forward, -0.1)) < 1e-5
    );
    expect(rays).toHaveLength(1);
    const hits = floor.filter(
      (s) => Math.abs(s[1].clone().sub(shoulder).dot(forward) - 0.3) < 1e-5
    );
    expect(hits.length).toBeGreaterThanOrEqual(3);
    // The wall's square, on it, in the foot's colour while the hand's on it
    const square = segments('foot');
    expect(square).toHaveLength(4);
    for (const [a] of square) expect(a.clone().sub(shoulder).dot(forward)).toBeCloseTo(0.3, 5);
    // The target's cross at the palm's place
    const place = shoulder
      .clone()
      .addScaledVector(forward, 0.3)
      .addScaledVector(out, 0.1)
      .add(new THREE.Vector3(0, -0.1, 0));
    const cross = segments('target')[0];
    expect(cross[0].clone().add(cross[1]).multiplyScalar(0.5).distanceTo(place)).toBeLessThan(1e-4);
  });

  test('MAIN_THREAD: a hand on a wall adds nothing to a frame against one off', async () => {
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
    isRecording = false;
    expect(await attach()).toBe(true);
    frame();
    const { shoulder, forward } = raysOf(0);
    walls = [wallAt(shoulder, forward, 0.3)];
    // Off (its weight 0: nothing cast), then both hands on the wall
    expect(setAnimationFact(entityId, 'w', 0)).toBe(true);
    const off = measure();
    expect(wallOf(0)).toBe(HAND_WALL.NONE);
    expect(setAnimationFact(entityId, 'w', 1)).toBe(true);
    const on = measure();
    expect(wallOf(0)).toBe(HAND_WALL.ON);
    expect(wallOf(1)).toBe(HAND_WALL.ON);
    // A boxed double a frame would be 10 000 × 16 B: 160 KB (the stub world's answer allocates
    // nothing: a Rapier world's does, `docs/issues/i125_main-thread-foot-casts-allocate-in-rapier.md`)
    expect(on - off).toBeLessThan(64 * 1024);
  });
});
