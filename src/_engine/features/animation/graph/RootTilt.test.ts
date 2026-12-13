import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import type { CharacterObject } from '../../character/CharacterTypes';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import { PRESENTATION, type AnimationData } from '../AnimationTypes';
import {
  defineAnimGraph,
  getAnimTilt,
  setAnimationFact,
  setAnimationGraphAsync,
} from './AnimGraphApi';
import { createGraphTestInstance, GRAPH_TEST_CLIPS, graphTestRuntime } from './AnimGraphTestRig';
import { DRIFT } from './AnimGraphSeam';

// p385 L25, L26: the drift's tilt and travel through the animation system, the root group standing
// in for a character's body (a stub character: its config's height 1.6 and radius 0.5, its state's
// ground normal and velocity). The test character's `halt` moves its root 1 m along +x (rig space)
// in 0.5 s, then holds: the get-up's root path, and the slide's travel.

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let meshId = -1;
let data: AnimationData;
let root: THREE.Group;
let mesh: THREE.Object3D;
let state: {
  relVelocity: { x: number; y: number; z: number };
  groundNormal: { x: number; y: number; z: number };
  charRotation: number;
};

/** On a Fact each: getUp (UPRIGHT, `halt` once), slide (GROUND), travel (TRAVEL, `halt` held),
 * soft (UPRIGHT entered over 0.5 s); stand (BODY) back over 0.5 s */
const GRAPH = defineAnimGraph({
  facts: {
    getUp: { type: 'BOOL' },
    slide: { type: 'BOOL' },
    travel: { type: 'BOOL' },
    soft: { type: 'BOOL' },
    stand: { type: 'BOOL' },
  },
  drift: { yawRate: 90 },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        { name: 'getUp', motion: { slot: 'halt' }, loop: 'ONCE', tilt: 'UPRIGHT' },
        { name: 'slide', motion: { slot: 'idle' }, tilt: 'GROUND' },
        { name: 'travel', motion: { slot: 'halt' }, loop: 'ONCE', yaw: 'TRAVEL' },
        { name: 'soft', motion: { slot: 'idle' }, tilt: 'UPRIGHT' },
        { name: 'stand', motion: { slot: 'idle' } },
      ],
      transitions: [
        { from: '*', to: 'getUp', when: 'getUp', duration: 0 },
        { from: '*', to: 'slide', when: 'slide', duration: 0 },
        { from: '*', to: 'travel', when: 'travel', duration: 0 },
        { from: '*', to: 'soft', when: 'soft', duration: 0.5 },
        { from: '*', to: 'stand', when: 'stand', duration: 0.5 },
      ],
    },
  ],
});

beforeEach(async () => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data, root } = createGraphTestInstance(world));
  meshId = world.createEntity();
  mesh = new THREE.Object3D();
  root.add(mesh);
  world.addComponent(meshId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
  (data.meshEntityIds as number[]).push(meshId);
  state = {
    relVelocity: { x: 0, y: 0, z: 0 },
    groundNormal: { x: 0, y: 1, z: 0 },
    charRotation: 0,
  };
  const character = {
    id: 'hero',
    controller: {
      kind: 'DYNAMIC_CHARACTER',
      tick: () => {},
      state,
      config: { values: { height: 1.6, radius: 0.5 } },
    },
  } as unknown as CharacterObject;
  expect(
    await setAnimationGraphAsync(entityId, GRAPH, { clips: GRAPH_TEST_CLIPS, character })
  ).toBe(true);
  root.position.set(0, 0.8, 0);
  // The settle
  frame();
});

afterEach(() => {
  world.deleteEntity(entityId);
  world.deleteEntity(meshId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

/** A frame of `dt` seconds, then the scene's world matrices */
const frame = (dt = 0.25) => {
  animationSystem(world, dt);
  root.updateMatrixWorld(true);
};

/** The visual's origin, up and forward (the rig's +z) in the world */
const visual = () => {
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  mesh.matrixWorld.decompose(position, quaternion, new THREE.Vector3());
  return {
    position,
    up: new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion),
    forward: new THREE.Vector3(0, 0, 1).applyQuaternion(quaternion),
  };
};

const expectVector = (actual: THREE.Vector3, x: number, y: number, z: number, digits = 6) => {
  expect(actual.x).toBeCloseTo(x, digits);
  expect(actual.y).toBeCloseTo(y, digits);
  expect(actual.z).toBeCloseTo(z, digits);
};

describe("the drift's tilt", () => {
  test('BODY: the visual tilts with the body, on its mount', () => {
    root.rotation.set(0, 0, Math.PI / 2);
    frame();
    const { position, up, forward } = visual();
    // Down half the height along the body's up (now -x), facing the body's +x (now up)
    expectVector(position, 0.8, 0.8, 0);
    expectVector(up, -1, 0, 0);
    expectVector(forward, 0, 1, 0);
  });

  test("UPRIGHT: upright on the ground under the body, facing its righted yaw, its clip's path landing on it", () => {
    // On its back, its head towards -x, its centre a radius up: righted the shortest way it faces
    // +x, towards its feet
    root.position.set(0, 0.5, 0);
    root.rotation.set(0, 0, Math.PI / 2);
    setAnimationFact(entityId, 'getUp', true);
    frame();
    let { position, up, forward } = visual();
    expectVector(up, 0, 1, 0);
    expectVector(forward, 1, 0, 0);
    // The clip at 0: its root 1 m back from its end (rig -x: the visual's +z in the world, the
    // rig's +x being the facing's right), on the ground
    expectVector(position, 0, 0, 1);
    // Half way through its path, the body turning upright meanwhile
    root.rotation.set(0, 0, Math.PI / 4);
    root.position.set(0, 0.7, 0);
    frame();
    ({ position, up, forward } = visual());
    expectVector(up, 0, 1, 0);
    expectVector(forward, 1, 0, 0);
    // The capsule's lowest point: (0.8 - 0.5) cos 45° + 0.5 under its centre
    expectVector(position, 0, 0.7 - (0.3 * Math.SQRT1_2 + 0.5), 0.5);
    // Its path's end: on the body's ground, the body upright
    root.rotation.set(0, 0, 0);
    root.position.set(0, 0.8, 0);
    frame();
    ({ position, up, forward } = visual());
    expectVector(position, 0, 0, 0);
    expectVector(up, 0, 1, 0);
    expectVector(forward, 1, 0, 0);
    expect(data.graph!.drift[DRIFT.TILT_WEIGHT]).toBe(1);
  });

  test("UPRIGHT: face down, righted to face its head's way", () => {
    // Face down, its head towards +x
    root.position.set(0, 0.5, 0);
    root.rotation.set(0, 0, -Math.PI / 2);
    setAnimationFact(entityId, 'getUp', true);
    frame();
    const { position, up, forward } = visual();
    expectVector(up, 0, 1, 0);
    expectVector(forward, 1, 0, 0);
    // Its clip at 0, as on its back
    expectVector(position, 0, 0, 1);
  });

  test("GROUND: the visual's up along the ground's normal, standing where the capsule touches it", () => {
    const slope = Math.PI / 6;
    state.groundNormal = { x: Math.sin(slope), y: Math.cos(slope), z: 0 };
    setAnimationFact(entityId, 'slide', true);
    frame();
    const { position, up } = visual();
    expectVector(up, Math.sin(slope), Math.cos(slope), 0);
    // The bottom sphere's centre (0.3 under the body's) less the radius along the normal
    expectVector(position, -0.5 * Math.sin(slope), 0.8 - 0.3 - 0.5 * Math.cos(slope), 0);
  });

  test('blends in over the switch into it and out over the switch out of it', () => {
    root.position.set(0, 0.5, 0);
    root.rotation.set(0, 0, Math.PI / 2);
    setAnimationFact(entityId, 'soft', true);
    frame();
    expect(data.graph!.drift[DRIFT.TILT_WEIGHT]).toBe(0.5);
    let { up } = visual();
    // Half way from the body's up (-x) to the world's
    expectVector(up, -Math.SQRT1_2, Math.SQRT1_2, 0);
    expect(getAnimTilt(entityId)).toBeCloseTo(Math.PI / 4, 9);
    frame();
    ({ up } = visual());
    expectVector(up, 0, 1, 0);
    expect(getAnimTilt(entityId)).toBeCloseTo(Math.PI / 2, 9);
    setAnimationFact(entityId, 'soft', false);
    setAnimationFact(entityId, 'stand', true);
    frame();
    expect(data.graph!.drift[DRIFT.TILT_WEIGHT]).toBe(0.5);
    frame();
    expect(data.graph!.drift[DRIFT.TILT_WEIGHT]).toBe(0);
    ({ up } = visual());
    expectVector(up, -1, 0, 0);
    expect(getAnimTilt(entityId)).toBeCloseTo(0, 9);
    const { values } = data.presentation!;
    expect(values[PRESENTATION.TILT_W]).toBeCloseTo(1, 9);
    expect(values[PRESENTATION.DRIFT_X]).toBeCloseTo(0, 9);
    expect(values[PRESENTATION.DRIFT_Y]).toBeCloseTo(0, 9);
  });
});

describe("the drift's travel", () => {
  test("TRAVEL turns the visual so its clip's travel goes along the velocity, at yawRate", () => {
    // `halt` travels the rig's +x: the visual's left (the mount turns the rig's +z to the body's
    // +x, so its +x to the body's -z). The body faces +x and moves along it, so the visual turns
    // 90° right
    state.relVelocity = { x: 3, y: 0, z: 0 };
    setAnimationFact(entityId, 'travel', true);
    const rigLeft = () =>
      new THREE.Vector3(1, 0, 0).applyQuaternion(mesh.getWorldQuaternion(new THREE.Quaternion()));
    const drift = () => data.graph!.values[data.graph!.graph.yawDriftSlot];
    // Entered after this frame's drift: it turns from the next
    frame();
    expect(drift()).toBe(0);
    expectVector(rigLeft(), 0, 0, -1);
    // 90°/s: a quarter of it a frame
    frame();
    expect(drift()).toBeCloseTo((-90 * 0.25 * Math.PI) / 180, 9);
    for (let i = 0; i < 3; i++) frame();
    expect(drift()).toBeCloseTo(-Math.PI / 2, 9);
    expectVector(rigLeft(), 1, 0, 0);
    // Under 0.5 m/s it holds
    state.relVelocity = { x: 0, y: 0, z: 0.3 };
    frame();
    expectVector(rigLeft(), 1, 0, 0);
  });
});
