import v8 from 'node:v8';
import vm from 'node:vm';
import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { PLAYBACK } from '../AnimationPlayer';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationData, BoneSocketOffset, RigSocketDef } from '../AnimationTypes';
import { attachToBone } from '../BoneSockets';
import type { ModifierDebugLineId, ModifierDebugWriters } from '../debug/_dbg__ModifierDebugDraw';
import { createArrayWriteTarget, LineWriter } from '../../lines/LineWriter';
import { defineAnimGraph, setAnimationFact, setAnimationGraphAsync } from './AnimGraphApi';
import { MODIFIER_VALUE, MODIFIER_VALUE_COUNT } from './AnimGraphSeam';
import type { AnimHandIkDef, ClipIkCurve, ClipSetDef } from './AnimGraphTypes';
import {
  createGraphTestInstance,
  graphTestRuntime,
  HUMANOID_FULL as BONE,
  HUMANOID_FULL_ROLES,
} from './AnimGraphTestRig';
import { setAnimationTarget } from './AnimTargetApi';
import { clearClipSetMetadata } from './ClipSets';
import { HAND_STATE } from './HandIk';

// p404 Phase 1: `HAND_IK` on the full test humanoid (standing on its `sink` clip, which holds
// still: the root 0.2 m down, the arms hanging straight from the chest), through the animation
// system as a game runs it, no character (the rig's space the root's: the world here).

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
/** The entities a test made beside the instance, deleted after it */
const extras: number[] = [];
const DEGREES = Math.PI / 180;

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  clearClipSetMetadata();
  ({ id: entityId, instance: data } = createGraphTestInstance(world, undefined, 'humanoidFull'));
  warn.mockClear();
});

afterEach(() => {
  world.deleteEntity(entityId);
  for (const id of extras.splice(0)) if (world.isAlive(id)) world.deleteEntity(id);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

/** A grip socket on each hand: 8 cm down the hand and 2 cm ahead, turned 90° about its x */
const SOCKETS: Record<string, RigSocketDef> = {
  gripL: {
    role: 'LEFT_HAND',
    position: { x: 0, y: -0.08, z: 0.02 },
    rotation: { x: 90, y: 0, z: 0 },
  },
  gripR: {
    role: 'RIGHT_HAND',
    position: { x: 0, y: -0.08, z: 0.02 },
    rotation: { x: 90, y: 0, z: 0 },
  },
};

/** A grip's rotation for the targets: turned 20°, -30° and 70° (Euler XYZ) */
const TURN = new THREE.Quaternion().setFromEuler(
  new THREE.Euler(20 * DEGREES, -30 * DEGREES, 70 * DEGREES)
);

/** The base layer's two AnimStates (`still` and `reach`, both `sink`), crossed over 0.5 s by the
 * Fact `reach` (or switched by `INERTIALIZE`: the target at weight 1 at once), and the `HAND_IK`s
 * given (each at the Fact `w`'s weight by default) */
const attachHands = (
  hands: readonly Partial<AnimHandIkDef>[],
  clipSets?: Record<string, ClipSetDef>,
  kind?: 'INERTIALIZE'
) =>
  setAnimationGraphAsync(
    entityId,
    defineAnimGraph({
      facts: { w: { type: 'NUMBER', default: 1 }, reach: { type: 'BOOL' } },
      targets: {
        grip: { type: 'TRANSFORM' },
        gripR: { type: 'TRANSFORM' },
        spot: { type: 'POINT' },
        elbow: { type: 'POINT' },
      },
      layers: [
        {
          name: 'base',
          entry: 'still',
          states: [
            { name: 'still', motion: { slot: 'still' } },
            { name: 'reach', motion: { slot: 'reach' } },
          ],
          transitions: [
            { from: 'still', to: 'reach', when: 'reach', duration: 0.5, ...(kind && { kind }) },
            { from: 'reach', to: 'still', when: '!reach', duration: 0.5, ...(kind && { kind }) },
          ],
        },
      ],
      modifiers: hands.map(
        (hand): AnimHandIkDef => ({
          type: 'HAND_IK',
          side: 'LEFT',
          target: 'grip',
          weight: 'w',
          ...hand,
        })
      ),
    }),
    {
      ...(clipSets ? { clipSets } : { clips: { still: 'sink', reach: 'sink' } }),
      roles: HUMANOID_FULL_ROLES,
      sockets: SOCKETS,
    }
  );

const frame = () => animationSystem(world, 1 / 60);

/** A bone's matrix in the root's space (the world here) */
const matrixOf = (bone: number) => new THREE.Matrix4().fromArray(data.worldMatrices, bone * 16);
/** A bone's place and rotation in the root's space, or a socket's on it */
const placeOf = (bone: number, socket?: RigSocketDef) => {
  const matrix = matrixOf(bone);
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
  const quaternion = new THREE.Quaternion();
  matrix.decompose(position, quaternion, new THREE.Vector3());
  return { position, quaternion };
};
/** The angle between two rotations, degrees */
const turnBetween = (a: THREE.Quaternion, b: THREE.Quaternion) => a.angleTo(b) / DEGREES;

/** The `HAND_IK`'s values (the modifier's at `m`, by default the first) */
const handValues = (m = 0) => {
  const values = data.graph!.modifiers[m].values;
  return {
    weight: values[MODIFIER_VALUE.WEIGHT],
    miss: values[MODIFIER_VALUE.IK_MISS],
    gap: values[MODIFIER_VALUE.HAND_GAP],
    share: values[MODIFIER_VALUE.HAND_SHARE],
  };
};

/** A place the left hand reaches: 0.3 m ahead of its shoulder, 0.25 m down, 5 cm out */
const reachable = () => placeOf(BONE.upperArmL).position.add(new THREE.Vector3(0.05, -0.25, 0.3));

/** An entity with an Object3D, attached to the instance's bone by role with an offset */
const createItem = (role: 'RIGHT_HAND' | 'LEFT_HAND', offset?: BoneSocketOffset) => {
  const id = world.createEntity();
  extras.push(id);
  world.addComponent(id, ComponentType.OBJECT3D, { value: new THREE.Group(), _lastVersion: 0 });
  expect(attachToBone(id, { instance: entityId, role, offset })).toBe(true);
  return id;
};

describe('HAND_IK', () => {
  test('puts the hand on a TRANSFORM target with its rotation; the gap and the miss', async () => {
    expect(await attachHands([{}])).toBe(true);
    frame();
    // Unset: nothing, at weight 0
    expect(handValues()).toMatchObject({ weight: 0, share: 1 });
    expect(handValues().gap).toBeNaN();
    const before = placeOf(BONE.handL).position;
    const point = reachable();
    expect(setAnimationTarget(entityId, 'grip', { position: point, rotation: TURN })).toBe(true);
    frame();
    const hand = placeOf(BONE.handL);
    expect(hand.position.distanceTo(point)).toBeLessThan(1e-5);
    expect(turnBetween(hand.quaternion, TURN)).toBeLessThan(0.01);
    const values = handValues();
    expect(values.weight).toBe(1);
    expect(values.gap).toBeCloseTo(before.distanceTo(point), 5);
    expect(values.miss).toBeLessThan(1e-6);
    // The tip's target and its place before, the draw's
    const state = data.graph!.modifiers[0].state!;
    expect(state[HAND_STATE.HAS_RUN]).toBe(1);
    expect(state[HAND_STATE.TARGET_Z]).toBeCloseTo(point.z, 6);
    expect(state[HAND_STATE.BEFORE_Y]).toBeCloseTo(before.y, 6);
    // The other arm and the chest as they were
    expect(placeOf(BONE.handR).position.x).toBeCloseTo(-0.2, 6);
    expect(placeOf(BONE.chest).quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0, 6);
  });

  test("a tip: the hand's socket lands on the target, turned to its rotation", async () => {
    expect(await attachHands([{ tip: 'gripL' }])).toBe(true);
    frame();
    const point = reachable();
    expect(setAnimationTarget(entityId, 'grip', { position: point, rotation: TURN })).toBe(true);
    frame();
    const grip = placeOf(BONE.handL, SOCKETS.gripL);
    expect(grip.position.distanceTo(point)).toBeLessThan(1e-5);
    expect(turnBetween(grip.quaternion, TURN)).toBeLessThan(0.01);
    // The hand itself isn't on it: the socket's offset away
    expect(placeOf(BONE.handL).position.distanceTo(point)).toBeCloseTo(Math.hypot(0.08, 0.02), 5);
  });

  test('the off hand on an item the other hand holds, both moving: on its grip each frame', async () => {
    // The right hand (its tip) to a moving world target, then the left to the item it holds
    expect(
      await attachHands([
        { side: 'RIGHT', target: 'gripR', tip: 'gripR' },
        { target: 'grip', tip: 'gripL' },
      ])
    ).toBe(true);
    frame();
    const handguard: BoneSocketOffset = { position: { x: 0.1, y: -0.08, z: 0.3 } };
    const item = createItem('RIGHT_HAND', handguard);
    // The off hand's grip at the item, turned as the item is
    expect(setAnimationTarget(entityId, 'grip', { entity: item })).toBe(true);
    const shoulder = placeOf(BONE.upperArmR).position;
    for (let i = 0; i < 30; i++) {
      const point = shoulder
        .clone()
        .add(new THREE.Vector3(0.05 + i * 0.004, -0.3 + i * 0.006, 0.25));
      const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, i * 2 * DEGREES, 0));
      expect(setAnimationTarget(entityId, 'gripR', { position: point, rotation: turn })).toBe(true);
      frame();
      expect(placeOf(BONE.handR, SOCKETS.gripR).position.distanceTo(point)).toBeLessThan(1e-5);
      // The item where its socket holds it this frame, the left grip on it
      const held = placeOf(BONE.handR);
      const itemPlace = held.position
        .clone()
        .add(new THREE.Vector3(0.1, -0.08, 0.3).applyQuaternion(held.quaternion));
      const left = placeOf(BONE.handL, SOCKETS.gripL);
      expect(left.position.distanceTo(itemPlace)).toBeLessThan(1e-5);
      expect(turnBetween(left.quaternion, held.quaternion)).toBeLessThan(0.05);
    }
  });

  // p404 Phase 2: the toolkit graph's hands name sockets a rig of an app's own may lack
  test('a tip the rig lacks: that HAND_IK off, warned at the attach, the graph and the others on', async () => {
    expect(await attachHands([{ tip: 'gone' }, {}])).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      "animation graph: modifiers[0] (HAND_IK) its tip names the socket \"gone\", which the rig's sockets haven't (its *.rig.json, or the sockets option): it's off."
    );
    frame();
    const point = reachable();
    expect(setAnimationTarget(entityId, 'grip', { position: point, rotation: TURN })).toBe(true);
    frame();
    // Off: its values 0, its state never written
    expect([...data.graph!.modifiers[0].values]).toEqual(
      Array.from({ length: MODIFIER_VALUE_COUNT }, () => 0)
    );
    expect(data.graph!.modifiers[0].state![HAND_STATE.HAS_RUN]).toBe(0);
    // The second, without a tip, puts the hand on the target as ever
    expect(handValues(1).weight).toBe(1);
    expect(placeOf(BONE.handL).position.distanceTo(point)).toBeLessThan(1e-5);
  });

  test('a target on its own hand: the gap 0, nothing moves', async () => {
    expect(await attachHands([{}])).toBe(true);
    frame();
    const before = placeOf(BONE.handL);
    expect(setAnimationTarget(entityId, 'grip', { entity: createItem('LEFT_HAND') })).toBe(true);
    frame();
    expect(handValues().weight).toBe(1);
    expect(handValues().gap).toBeLessThan(1e-6);
    const after = placeOf(BONE.handL);
    // The arm hangs straight: the solve holds a limb at 99.99 % of its length (0.53 m)
    expect(after.position.distanceTo(before.position)).toBeLessThan(0.53e-4 * 1.01);
    expect(turnBetween(after.quaternion, before.quaternion)).toBeLessThan(0.01);
  });

  test("matchRotation off: the hand keeps its rotation in the visual's frame, a POINT target", async () => {
    expect(await attachHands([{ target: 'spot', matchRotation: false }])).toBe(true);
    frame();
    const before = placeOf(BONE.handL).quaternion;
    const point = reachable();
    expect(setAnimationTarget(entityId, 'spot', { position: point })).toBe(true);
    frame();
    const hand = placeOf(BONE.handL);
    expect(hand.position.distanceTo(point)).toBeLessThan(1e-5);
    expect(turnBetween(hand.quaternion, before)).toBeLessThan(0.01);
  });

  test('the pole: the elbow toward its target; without one, the side the pose bends it to', async () => {
    /** The elbow's offset from the line from the shoulder to the hand, unit */
    const elbowSide = () => {
      const shoulder = placeOf(BONE.upperArmL).position;
      const elbow = placeOf(BONE.lowerArmL).position;
      const hand = placeOf(BONE.handL).position;
      const line = hand.clone().sub(shoulder).normalize();
      const off = elbow.clone().sub(shoulder);
      return off.sub(line.multiplyScalar(off.dot(line))).normalize();
    };
    expect(await attachHands([{ pole: { target: 'elbow' } }])).toBe(true);
    frame();
    const point = reachable();
    const shoulder = placeOf(BONE.upperArmL).position;
    expect(setAnimationTarget(entityId, 'grip', { position: point, rotation: TURN })).toBe(true);
    // The elbow out to the left (+x), then down
    expect(
      setAnimationTarget(entityId, 'elbow', {
        position: shoulder.clone().add(new THREE.Vector3(1, 0, 0)),
      })
    ).toBe(true);
    frame();
    expect(placeOf(BONE.handL).position.distanceTo(point)).toBeLessThan(1e-5);
    expect(elbowSide().x).toBeGreaterThan(0.9);
    expect(
      setAnimationTarget(entityId, 'elbow', {
        position: shoulder.clone().add(new THREE.Vector3(0, -1, 0)),
      })
    ).toBe(true);
    frame();
    expect(placeOf(BONE.handL).position.distanceTo(point)).toBeLessThan(1e-5);
    expect(elbowSide().y).toBeLessThan(-0.6);
    // The pole unset: the limb's own plane (a straight arm bends toward +z, forward)
    expect(setAnimationTarget(entityId, 'elbow', null)).toBe(true);
    frame();
    expect(placeOf(BONE.handL).position.distanceTo(point)).toBeLessThan(1e-5);
    expect(elbowSide().x).toBeLessThan(0.9);
  });

  test('half the weight: half the way, by each bone’s rotation', async () => {
    expect(await attachHands([{}])).toBe(true);
    frame();
    const before = placeOf(BONE.handL).position;
    const point = reachable();
    expect(setAnimationTarget(entityId, 'grip', { position: point, rotation: TURN })).toBe(true);
    setAnimationFact(entityId, 'w', 0.5);
    frame();
    expect(handValues().weight).toBe(0.5);
    const gap = before.distanceTo(point);
    const left = placeOf(BONE.handL).position.distanceTo(point);
    expect(left).toBeGreaterThan(gap * 0.2);
    expect(left).toBeLessThan(gap * 0.8);
  });

  test("states: the weight × their share of the layer's blend, through a crossfade", async () => {
    expect(await attachHands([{ states: ['reach'] }])).toBe(true);
    frame();
    const point = reachable();
    expect(setAnimationTarget(entityId, 'grip', { position: point, rotation: TURN })).toBe(true);
    frame();
    // Only `still` plays: nothing
    expect(handValues()).toMatchObject({ weight: 0, share: 0 });
    setAnimationFact(entityId, 'reach', true);
    const layer = data.graph!.layers[0];
    const shares: number[] = [];
    for (let i = 0; i < 40; i++) {
      frame();
      const k = [...layer.activeStates.subarray(0, layer.activeCount)].indexOf(1);
      const reachWeight = k < 0 ? 0 : layer.activeWeights[k];
      expect(handValues().share).toBeCloseTo(reachWeight, 9);
      expect(handValues().weight).toBeCloseTo(reachWeight, 9);
      shares.push(handValues().share);
    }
    // Rising over the 0.5 s crossfade to 1, the hand then on the target
    expect(shares[5]).toBeGreaterThan(0.1);
    expect(shares[5]).toBeLessThan(0.5);
    expect(shares.at(-1)).toBe(1);
    expect(placeOf(BONE.handL).position.distanceTo(point)).toBeLessThan(1e-5);
  });

  test('weightBlendTime eases the share too: an INERTIALIZE switch in and out of its states', async () => {
    expect(
      await attachHands(
        [{ states: ['reach'], weightBlendTime: 0.25 }, { states: ['reach'] }],
        undefined,
        'INERTIALIZE'
      )
    ).toBe(true);
    frame();
    expect(setAnimationTarget(entityId, 'grip', { position: reachable(), rotation: TURN })).toBe(
      true
    );
    frame();
    // Out of its AnimStates: skipped, its share kept and its gap NaN (the section's reason)
    expect(handValues()).toMatchObject({ weight: 0, share: 0 });
    expect(handValues().gap).toBeNaN();
    setAnimationFact(entityId, 'reach', true);
    const rises: number[] = [];
    for (let i = 0; i < 20; i++) {
      frame();
      // The switch puts `reach` at 1 at once: the unblended one jumps, the eased one rises
      expect(handValues(1)).toMatchObject({ weight: 1, share: 1 });
      expect(handValues().share).toBe(1);
      rises.push(handValues().weight);
    }
    // At 1 / 0.25 s, a 60th of a second each frame
    expect(rises[0]).toBeCloseTo(4 / 60, 9);
    expect(rises[5]).toBeCloseTo(24 / 60, 9);
    expect(rises.at(-1)).toBe(1);
    setAnimationFact(entityId, 'reach', false);
    frame();
    expect(handValues(1).weight).toBe(0);
    expect(handValues().share).toBe(0);
    expect(handValues().weight).toBeCloseTo(1 - 4 / 60, 9);
  });

  test("a curve: the weight follows the clip's time, up to its peak and back", async () => {
    const curves: ClipIkCurve[] = [
      { name: 'reach', from: 0.2, peak: 0.5, to: 0.8 },
      // Another name's: not this modifier's
      { name: 'other', from: 0, peak: 0.1, to: 1 },
    ];
    const set: ClipSetDef = {
      clips: { still: { clip: 'sink', ik: curves }, reach: 'sink' },
    };
    expect(await attachHands([{ curve: 'reach' }], { base: set })).toBe(true);
    frame();
    const point = reachable();
    expect(setAnimationTarget(entityId, 'grip', { position: point, rotation: TURN })).toBe(true);
    const playback = data.graph!.layers[0].playbacks[0][0];
    const expected = (time: number) => {
      if (time < 0.2 || time > 0.8) return 0;
      const x = time <= 0.5 ? (time - 0.2) / 0.3 : (0.8 - time) / 0.3;
      return x * x * (3 - 2 * x);
    };
    let wasOn = false;
    for (let i = 0; i < 70; i++) {
      frame();
      const time = playback.values[PLAYBACK.TIME];
      expect(handValues().share).toBeCloseTo(expected(time), 9);
      if (time < 0.2) expect(handValues().gap).toBeNaN();
      if (Math.abs(time - 0.5) < 0.01) {
        // At its peak, the hand on the target
        expect(placeOf(BONE.handL).position.distanceTo(point)).toBeLessThan(0.002);
        wasOn = true;
      }
    }
    expect(wasOn).toBe(true);
  });

  test('two curves sharing an edge hold 1 between their peaks; a clip without one counts 0', async () => {
    const set: ClipSetDef = {
      clips: {
        still: {
          clip: 'sink',
          ik: [
            { name: 'reach', from: 0.1, peak: 0.3, to: 0.6 },
            { name: 'reach', from: 0.3, peak: 0.6, to: 0.9 },
          ],
        },
        reach: 'sink',
      },
    };
    expect(await attachHands([{ curve: 'reach' }], { base: set })).toBe(true);
    expect(setAnimationTarget(entityId, 'grip', { position: reachable(), rotation: TURN })).toBe(
      true
    );
    const playback = data.graph!.layers[0].playbacks[0][0];
    for (let i = 0; i < 60; i++) {
      frame();
      const time = playback.values[PLAYBACK.TIME];
      if (time >= 0.3 && time <= 0.6) expect(handValues().share).toBeCloseTo(1, 9);
    }
    // A clip's curves are the clip's, the first set's that names them: on clips with none, 0
    clearClipSetMetadata();
    expect(await attachHands([{ curve: 'reach' }])).toBe(true);
    expect(setAnimationTarget(entityId, 'grip', { position: reachable(), rotation: TURN })).toBe(
      true
    );
    for (let i = 0; i < 60; i++) {
      frame();
      expect(handValues()).toMatchObject({ weight: 0, share: 0 });
    }
  });

  test('the draw: the arm, the pole, the target and its frame, the tip before and now, the miss', async () => {
    expect(await attachHands([{ tip: 'gripL', pole: { target: 'elbow' } }])).toBe(true);
    frame();
    const shoulder = placeOf(BONE.upperArmL).position;
    // Out of reach, so there's a miss to draw
    const point = shoulder.clone().add(new THREE.Vector3(0, -0.3, 0.8));
    const elbow = shoulder.clone().add(new THREE.Vector3(1, 0, 0));
    expect(setAnimationTarget(entityId, 'elbow', { position: elbow })).toBe(true);
    // A debug module: loaded as the debugger loads it
    const { drawModifierDebug, MODIFIER_DEBUG_COLORS } = await import(
      '../debug/_dbg__ModifierDebugDraw'
    );
    const ids = Object.keys(MODIFIER_DEBUG_COLORS) as ModifierDebugLineId[];
    const targets = Object.fromEntries(ids.map((id) => [id, createArrayWriteTarget(64)]));
    const writers = Object.fromEntries(
      ids.map((id) => [id, new LineWriter(targets[id])])
    ) as ModifierDebugWriters;
    const draw = () => {
      for (const id of ids) writers[id].reset();
      // The root at the world's origin: the rig's space is the world's
      const identity = new THREE.Matrix4().elements;
      drawModifierDebug(data, 0, { rigToWorld: identity, worldToSpace: identity }, writers);
    };
    const segments = (id: ModifierDebugLineId) =>
      Array.from({ length: writers[id].segmentCount }, (_, i) => [
        new THREE.Vector3().fromArray(targets[id].positions, i * 6),
        new THREE.Vector3().fromArray(targets[id].positions, i * 6 + 3),
      ]);
    // The target unset: the arm and the pole
    draw();
    expect(segments('chain')).toHaveLength(2);
    expect(segments('pole')).toHaveLength(4);
    expect(segments('pole')[3][1].distanceTo(elbow)).toBeLessThan(1e-5);
    expect(segments('target')).toHaveLength(0);
    const before = placeOf(BONE.handL, SOCKETS.gripL).position;
    expect(setAnimationTarget(entityId, 'grip', { position: point, rotation: TURN })).toBe(true);
    frame();
    draw();
    // The arm and the tip's cross at the grip
    const chain = segments('chain');
    expect(chain).toHaveLength(5);
    const tip = placeOf(BONE.handL, SOCKETS.gripL);
    expect(
      chain[2][0].clone().add(chain[2][1]).multiplyScalar(0.5).distanceTo(tip.position)
    ).toBeLessThan(1e-5);
    // The target's cross and the frame the tip takes there: its x axis turned by the target's
    const target = segments('target');
    expect(target).toHaveLength(6);
    expect(target[3][0].distanceTo(point)).toBeLessThan(1e-5);
    const axis = target[3][1].clone().sub(target[3][0]).normalize();
    expect(axis.angleTo(new THREE.Vector3(1, 0, 0).applyQuaternion(TURN)) / DEGREES).toBeLessThan(
      0.01
    );
    // Where the pose had the tip, a line from the tip now to it
    const turn = segments('turn');
    expect(turn).toHaveLength(4);
    expect(turn[3][0].distanceTo(tip.position)).toBeLessThan(1e-5);
    expect(turn[3][1].distanceTo(before)).toBeLessThan(1e-5);
    // The miss, from the tip to the target
    const [miss] = segments('miss');
    expect(miss[0].distanceTo(tip.position)).toBeLessThan(1e-5);
    expect(miss[1].distanceTo(point)).toBeLessThan(1e-5);
    expect(miss[0].distanceTo(miss[1])).toBeGreaterThan(0.1);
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
    const set: ClipSetDef = {
      clips: {
        still: { clip: 'sink', ik: [{ name: 'reach', from: 0.1, peak: 0.5, to: 0.9 }] },
        reach: 'sink',
      },
    };
    expect(
      await attachHands(
        [
          { tip: 'gripL', curve: 'reach', pole: { target: 'elbow' } },
          { side: 'RIGHT', target: 'gripR', weight: 0.6, states: ['still'] },
        ],
        { base: set }
      )
    ).toBe(true);
    frame();
    const unset = measure();
    const point = reachable();
    expect(setAnimationTarget(entityId, 'grip', { position: point, rotation: TURN })).toBe(true);
    expect(setAnimationTarget(entityId, 'elbow', { position: point.clone().setX(2) })).toBe(true);
    const shoulderR = placeOf(BONE.upperArmR).position;
    expect(
      setAnimationTarget(entityId, 'gripR', {
        position: shoulderR.add(new THREE.Vector3(0, -0.2, 0.3)),
        rotation: TURN,
      })
    ).toBe(true);
    const reaching = measure();
    expect(handValues(1).weight).toBeCloseTo(0.6, 9);
    // A boxed double a frame would be 10 000 × 16 B: 160 KB
    expect(reaching - unset).toBeLessThan(64 * 1024);
  });
});
