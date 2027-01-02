import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import { PRESENTATION, type AnimationData } from '../AnimationTypes';
import {
  defineAnimGraph,
  getAnimYawDrift,
  setAnimationFact,
  setAnimationGraphAsync,
} from './AnimGraphApi';
import { createGraphTestInstance, GRAPH_TEST_CLIPS, graphTestRuntime } from './AnimGraphTestRig';

// p385 L18: the drift's yaw through the animation system, the root group standing in for a
// character's body (its rotation about y the body's shown yaw). The test character's `stride`
// turns its root 90° left over 1 s: the turn clip.

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let meshId = -1;
let data: AnimationData;
let root: THREE.Group;
let mesh: THREE.Object3D;

/** idle holds the visual's yaw and turns past 1 rad of drift; turn plays `stride` once as a CLIP
 * turn; free eases the drift back (BODY); strideBody plays `stride` without taking its yaw */
const GRAPH = defineAnimGraph({
  facts: { free: { type: 'BOOL' }, body: { type: 'BOOL' } },
  drift: { yawRate: 90, maxYaw: 90 },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' }, yaw: 'HOLD' },
        { name: 'turn', motion: { slot: 'stride' }, loop: 'ONCE', yaw: 'CLIP' },
        { name: 'free', motion: { slot: 'idle' } },
        { name: 'strideBody', motion: { slot: 'stride' }, loop: 'ONCE' },
      ],
      transitions: [
        { from: 'idle', to: 'turn', when: 'yawDrift < -1 || yawDrift > 1', duration: 0 },
        { from: 'turn', to: 'idle', exitPhase: 1, duration: 0 },
        { from: '*', to: 'free', when: 'free', duration: 0 },
        { from: '*', to: 'strideBody', when: 'body', duration: 0 },
      ],
    },
  ],
});

beforeEach(async () => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data, root } = createGraphTestInstance(world));
  // A skinned mesh's stand-in: the presentation is written into it
  meshId = world.createEntity();
  mesh = new THREE.Object3D();
  world.addComponent(meshId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
  (data.meshEntityIds as number[]).push(meshId);
  expect(await setAnimationGraphAsync(entityId, GRAPH, { clips: GRAPH_TEST_CLIPS })).toBe(true);
  // The settle
  animationSystem(world, 0.25);
});

afterEach(() => {
  world.deleteEntity(entityId);
  world.deleteEntity(meshId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

/** The body turned to `yaw` (radians, left), then a frame of 0.25 s */
const frame = (yaw = root.rotation.y) => {
  root.rotation.y = yaw;
  animationSystem(world, 0.25);
};

const driftOf = () => data.graph!.values[data.graph!.graph.yawDriftSlot];
const stateOf = () => {
  const base = data.graph!.layers[0];
  return base.layer.states[base.activeStates[base.activeCount - 1]].name;
};
/** The mesh's yaw in the root, radians, left */
const meshYaw = () => new THREE.Euler().setFromQuaternion(mesh.quaternion, 'YXZ').y;
/** The pose's root bone's yaw, degrees */
const rootBoneYaw = () => {
  const q = new THREE.Quaternion().fromArray(data.pose, 3);
  return (new THREE.Euler().setFromQuaternion(q, 'YXZ').y * 180) / Math.PI;
};

describe("the drift's yaw", () => {
  test('HOLD keeps the visual in the world as the body turns, up to maxYaw, shown that frame', () => {
    frame(0.6);
    expect(stateOf()).toBe('idle');
    expect(driftOf()).toBeCloseTo(-0.6);
    expect(getAnimYawDrift(entityId)).toBeCloseTo(-0.6);
    expect(data.presentation!.values[PRESENTATION.DRIFT_YAW]).toBeCloseTo(-0.6);
    expect(meshYaw()).toBeCloseTo(-0.6);
    // Past 90°: clamped (and over 1 rad, so the turn starts in the same frame)
    frame(2.6);
    expect(driftOf()).toBeCloseTo(-Math.PI / 2);
    expect(stateOf()).toBe('turn');
  });

  test('HOLD with maxYaw 180° clamps nothing: the drift wraps at ±180° and the visual holds', async () => {
    const holdAny = defineAnimGraph({
      facts: {},
      drift: { maxYaw: 180 },
      layers: [
        {
          name: 'base',
          entry: 'lie',
          states: [{ name: 'lie', motion: { slot: 'idle' }, yaw: 'HOLD' }],
          transitions: [],
        },
      ],
    });
    expect(await setAnimationGraphAsync(entityId, holdAny, { clips: GRAPH_TEST_CLIPS })).toBe(true);
    animationSystem(world, 0.25);
    // The body turns left in steps under half a turn, past 180° and on: the visual stays put in the
    // world (its yaw in the root the body's turn back), the drift the short way round
    let yaw = 0;
    for (const step of [1.2, 1.2, 1.2, 1.2]) {
      yaw += step;
      frame(yaw);
      const wrapped = Math.atan2(Math.sin(-yaw), Math.cos(-yaw));
      expect(driftOf(), `body at ${yaw}`).toBeCloseTo(wrapped, 9);
      expect(Math.cos(meshYaw() + yaw), `body at ${yaw}`).toBeCloseTo(1, 9);
    }
  });

  test("CLIP turns the visual onto the body by its clip's turn, chasing a body that turns on", () => {
    frame(1.2);
    // The row read this frame's yawDrift
    expect(stateOf()).toBe('turn');
    expect(driftOf()).toBeCloseTo(-1.2);
    // A quarter of the clip: a quarter of the gap closed; its root bone's turn out of the pose
    frame();
    expect(driftOf()).toBeCloseTo(-0.9);
    expect(rootBoneYaw()).toBeCloseTo(0, 3);
    // The body turns 0.3 more: the gap left closed by the clip's share of what it had left
    frame(1.5);
    expect(driftOf()).toBeCloseTo(((-0.9 - 0.3) * 0.5) / 0.75);
    frame();
    expect(driftOf()).toBeCloseTo((-0.8 * 0.25) / 0.5);
    // Its end: on the body, back in idle in the same frame
    frame();
    expect(driftOf()).toBeCloseTo(0, 6);
    expect(stateOf()).toBe('idle');
    expect(meshYaw()).toBeCloseTo(0, 6);
  });

  test('BODY eases the drift back at yawRate; a clip played there keeps its root turn', () => {
    frame(0.8);
    setAnimationFact(entityId, 'free', true);
    // The row fires after this frame's drift (HOLD): the ease starts next frame
    frame();
    expect(stateOf()).toBe('free');
    expect(driftOf()).toBeCloseTo(-0.8);
    frame();
    expect(driftOf()).toBeCloseTo(-0.8 + Math.PI / 8);
    frame();
    frame();
    expect(driftOf()).toBe(0);
    setAnimationFact(entityId, 'free', false);
    setAnimationFact(entityId, 'body', true);
    frame();
    frame();
    // stride at 0.25 s: its root a quarter of 90° left, not taken out
    expect(rootBoneYaw()).toBeCloseTo(22.5, 1);
  });

  test('a settle puts the visual back on the body', () => {
    frame(0.6);
    expect(driftOf()).toBeCloseTo(-0.6);
    data.graph!.needsSettle = true;
    frame();
    expect(driftOf()).toBe(0);
    expect(meshYaw()).toBeCloseTo(0, 6);
    // The body's yaw read again from there
    frame(0.9);
    expect(driftOf()).toBeCloseTo(-0.3);
  });

  test('a graph without yaw modes leaves the presentation alone', async () => {
    data.presentation = null;
    const plain = defineAnimGraph({
      facts: {},
      layers: [
        { name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'idle' } }] },
      ],
    });
    expect(await setAnimationGraphAsync(entityId, plain, { clips: GRAPH_TEST_CLIPS })).toBe(true);
    frame(1);
    expect(data.presentation).toBeNull();
    expect(getAnimYawDrift(entityId)).toBe(0);
    data.graph = null;
    expect(getAnimYawDrift(entityId)).toBeUndefined();
  });
});
