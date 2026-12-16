import type * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import type { CharacterObject } from '../../character/CharacterTypes';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import { PRESENTATION, type AnimationData } from '../AnimationTypes';
import { defineAnimGraph, setAnimationFact, setAnimationGraphAsync } from './AnimGraphApi';
import { DRIFT } from './AnimGraphSeam';
import { createGraphTestInstance, GRAPH_TEST_CLIPS, graphTestRuntime } from './AnimGraphTestRig';

// p385 L35: the drift's height through the animation system, the root group standing in for a
// character's body (a stub character: its config's height 1.6, its floor ray's last result set by
// the tests). The body's bottom is 0.8 m under the root.

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;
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

/** `ground` (GROUND) or, on the Fact `air`, `air` (BODY), each switch at once */
const GRAPH = defineAnimGraph({
  facts: { air: { type: 'BOOL' } },
  layers: [
    {
      name: 'base',
      entry: 'ground',
      states: [
        { name: 'ground', motion: { slot: 'idle' }, height: 'GROUND' },
        { name: 'air', motion: { slot: 'idle' } },
      ],
      transitions: [
        { from: 'ground', to: 'air', when: 'air', duration: 0 },
        { from: 'air', to: 'ground', when: '!air', duration: 0 },
      ],
    },
  ],
});

/** The floor under the root: a hit at `y` (at `x`, the root's x 0), rising `degrees` along +x */
const setFloor = (y: number, { x = 0, degrees = 0 } = {}) => {
  const angle = (degrees * Math.PI) / 180;
  floorRay.point = { x, y, z: 0 };
  floorRay.distance = root.position.y - y;
  state.groundNormal = { x: -Math.sin(angle), y: Math.cos(angle), z: 0 };
};
const height = () => data.graph!.drift[DRIFT.HEIGHT];
const driftY = () => data.presentation!.values[PRESENTATION.DRIFT_Y];
const settle = () => {
  data.graph!.needsSettle = true;
  animationSystem(world, 0.05);
};

beforeEach(async () => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data, root } = createGraphTestInstance(world));
  root.position.set(0, 0.8, 0);
  root.updateMatrixWorld();
  floorRay.isHit = true;
  setFloor(0);
  const character = {
    id: 'hero',
    controller: {
      kind: 'DYNAMIC_CHARACTER',
      tick: () => {},
      state,
      probes: { floorRay },
      config: { values: { height: 1.6, radius: 0.5 } },
    },
  } as unknown as CharacterObject;
  expect(
    await setAnimationGraphAsync(entityId, GRAPH, { clips: GRAPH_TEST_CLIPS, character })
  ).toBe(true);
  settle();
});

afterEach(() => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

describe("the drift's height", () => {
  test("GROUND stands the visual on the floor under the body: a hop's body 0.4 m up, the visual down", () => {
    expect(height()).toBe(0);
    root.position.y = 1.2;
    setFloor(0);
    settle();
    expect(height()).toBeCloseTo(-0.4, 6);
    expect(driftY()).toBeCloseTo(-0.4, 6);
    // In the root's space: a root at twice the scale moves half as far
    root.scale.setScalar(2);
    root.rotation.y = Math.PI / 2;
    settle();
    expect(driftY()).toBeCloseTo(-0.2, 6);
    expect(data.presentation!.values[PRESENTATION.DRIFT_X]).toBeCloseTo(0, 6);
  });

  test("a step's edge eases (half the way in a half-life); on a slope, the plane under the root's centre", () => {
    setFloor(0.2);
    animationSystem(world, 0.05);
    expect(height()).toBeCloseTo(0.1, 6);
    animationSystem(world, 0.05);
    expect(height()).toBeCloseTo(0.15, 6);
    // The ray's hit 0.3 m ahead on a 25° slope: the floor under the centre is below it
    setFloor(0, { x: 0.3, degrees: 25 });
    settle();
    expect(height()).toBeCloseTo(-0.3 * Math.tan((25 * Math.PI) / 180), 6);
  });

  test("past groundReach, or with no hit, it's the body's; BODY eases back, then costs nothing", () => {
    root.position.y = 1.2;
    setFloor(0);
    settle();
    expect(height()).toBeCloseTo(-0.4, 6);
    // A fall: the floor 1 m under the capsule (past 0.8)
    root.position.y = 1.8;
    setFloor(0);
    animationSystem(world, 0.05);
    expect(height()).toBeCloseTo(-0.2, 6);
    // The ray misses
    root.position.y = 1.2;
    setFloor(0);
    settle();
    floorRay.isHit = false;
    animationSystem(world, 0.05);
    expect(height()).toBeCloseTo(-0.2, 6);
    // BODY, back on its root
    floorRay.isHit = true;
    setAnimationFact(entityId, 'air', true);
    for (let i = 0; i < 20; i++) animationSystem(world, 0.05);
    expect(height()).toBe(0);
    expect(driftY()).toBe(0);
    data.presentation!.dirty = false;
    animationSystem(world, 0.05);
    expect(data.presentation!.dirty).toBe(false);
  });
});
