import type * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import {
  onAnimationNotify,
  registerClipNotifies,
  unregisterClipNotifies,
} from '../AnimationNotifies';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationData } from '../AnimationTypes';
import { defineAnimGraph, setAnimationFact, setAnimationGraphAsync } from './AnimGraphApi';
import { createGraphTestInstance, GRAPH_TEST_CLIPS, graphTestRuntime } from './AnimGraphTestRig';

// p385 L19: distance matching through the animation system, the root group standing in for a
// character's body (its x on the ground its path). The test character's clips, each 1 s: `stride`
// 2 m (the start), `halt` 1 m in 0.5 s then still (the stop), `pivot` 1 m out and back (the turn
// at 0.5 s).

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;

/** `mode` 1-3 enters start, stop or pivot; `left` the distance left */
const GRAPH = defineAnimGraph({
  facts: { mode: { type: 'NUMBER' }, left: { type: 'NUMBER' } },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        { name: 'start', motion: { slot: 'stride' }, loop: 'ONCE', match: { distance: 'START' } },
        {
          name: 'stop',
          motion: { slot: 'halt' },
          loop: 'ONCE',
          match: { distance: 'STOP', remaining: 'left' },
        },
        {
          name: 'pivot',
          motion: { slot: 'pivot' },
          loop: 'ONCE',
          match: { distance: 'PIVOT', remaining: 'left' },
        },
      ],
      transitions: [
        { from: '*', to: 'start', when: 'mode == 1', duration: 0 },
        { from: '*', to: 'stop', when: 'mode == 2', duration: 0 },
        { from: '*', to: 'pivot', when: 'mode == 3', duration: 0 },
      ],
    },
  ],
});

beforeEach(async () => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data, root } = createGraphTestInstance(world));
  expect(await setAnimationGraphAsync(entityId, GRAPH, { clips: GRAPH_TEST_CLIPS })).toBe(true);
  // The settle
  animationSystem(world, 0.1);
});

afterEach(() => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

/** The root moved `dx` along x and `left` set, then a frame of 0.1 s */
const frame = (dx: number, left?: number) => {
  root.position.x += dx;
  if (left !== undefined) setAnimationFact(entityId, 'left', left);
  animationSystem(world, 0.1);
};

/** The current AnimState's clip time, seconds (its clips are 1 s, ONCE: its phase) */
const timeOf = () => {
  const base = data.graph!.layers[0];
  return base.activePhases[base.activeCount - 1];
};

/** Enters an AnimState by its mode (its first advance is the next frame) */
const enter = (mode: number, left?: number) => {
  setAnimationFact(entityId, 'mode', mode);
  frame(0, left);
};

describe('distance matching', () => {
  test("START: the path since its entry, a jump first, then within its rate's clamp", () => {
    enter(1);
    // 0.5 m: a quarter of its 2 m path
    frame(0.5);
    expect(timeOf()).toBeCloseTo(0.25);
    // 0.2 m in 0.1 s: a rate of 1
    frame(0.2);
    expect(timeOf()).toBeCloseTo(0.35);
    // 1 m in 0.1 s wants 0.5 s of clip: 3 × 0.1 at most
    frame(1);
    expect(timeOf()).toBeCloseTo(0.65);
    // Still: on toward its distance, then at the clamp's least (a blocked body's start)
    frame(0);
    expect(timeOf()).toBeCloseTo(0.85);
    frame(0);
    expect(timeOf()).toBeCloseTo(0.9);
  });

  test('STOP: the path left to its travel end, then its settle by its time', () => {
    enter(2, 0.6);
    // 0.6 m left of its 1 m: at 0.4 m, 0.2 s
    frame(0.1, 0.6);
    expect(timeOf()).toBeCloseTo(0.2);
    frame(0.3, 0.3);
    expect(timeOf()).toBeCloseTo(0.35);
    // Stopped: its travel end (0.5 s), not its end
    frame(0.3, 0);
    expect(timeOf()).toBeCloseTo(0.5);
    // Past its travel: by its time
    frame(0, 0);
    expect(timeOf()).toBeCloseTo(0.6);
  });

  test('PIVOT: a stop to its turning point, then a start from it once the root turns back', () => {
    enter(3, 0.5);
    frame(0.1, 0.5);
    expect(timeOf()).toBeCloseTo(0.25);
    frame(0.3, 0.2);
    expect(timeOf()).toBeCloseTo(0.4);
    // Turned (under 2 cm left): from its turning point
    frame(0.2, 0.01);
    expect(timeOf()).toBeCloseTo(0.5);
    // 0.3 m back: 0.15 s past its turn
    frame(-0.3, 0.4);
    expect(timeOf()).toBeCloseTo(0.65);
  });

  test("PIVOT: the distance left growing again is the turn too, not a clip's going back", () => {
    enter(3, 0.5);
    frame(0.1, 0.5);
    frame(0.2, 0.2);
    expect(timeOf()).toBeCloseTo(0.4);
    // Grown 0.1 m past its least: turned; the path since then from its turning point
    frame(-0.1, 0.3);
    expect(timeOf()).toBeCloseTo(0.5);
    frame(-0.2, 0.5);
    expect(timeOf()).toBeCloseTo(0.6);
  });

  test("the entry's jump is a seek: the notifies it skips aren't told", () => {
    const told: number[] = [];
    registerClipNotifies({ importId: 'character', name: 'stride' }, [
      { name: 'skipped', time: 0.1 },
      { name: 'passed', time: 0.3 },
    ]);
    const off = onAnimationNotify((event) => told.push(event.time));
    enter(1);
    frame(0.5);
    expect(told).toEqual([]);
    frame(0.2);
    expect(told).toEqual([0.3]);
    off();
    unregisterClipNotifies({ importId: 'character', name: 'stride' });
  });
});
