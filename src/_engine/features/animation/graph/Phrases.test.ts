import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationData } from '../AnimationTypes';
import {
  defineAnimGraph,
  defineClipSet,
  getAnimState,
  getAnimStatePart,
  setAnimationFact,
  setAnimationGraphAsync,
} from './AnimGraphApi';
import { createGraphTestInstance, graphTestRuntime } from './AnimGraphTestRig';
import { clearClipSetMetadata } from './ClipSets';

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
let entityId = -1;
let data: AnimationData;

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data } = createGraphTestInstance(world));
});

afterEach(() => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
  clearClipSetMetadata();
});

const run = (frames: number, dt = 0.25) => {
  for (let i = 0; i < frames; i++) animationSystem(world, dt);
};

const base = () => data.graph!.layers[0];
const top = () => base().activeCount - 1;
/** The current AnimState's Phrase part (null outside a Phrase) */
const part = () => base().layer.states[base().activeStates[top()]].part;
const phase = () => base().activePhases[top()];

/** The test clips as a Phrase's (1 s each): a start, the walk loop, a stop for each foot */
const CLIPS = defineClipSet({
  clips: {
    idle: 'idle',
    start: {
      clip: 'jump',
      markers: [
        { name: 'footR', time: 0.5 },
        { name: 'footL', time: 1 },
      ],
    },
    walk: {
      clip: 'walk',
      markers: [
        { name: 'footL', time: 0 },
        { name: 'footR', time: 0.5 },
      ],
    },
    stopL: {
      clip: 'wave',
      markers: [
        { name: 'footL', time: 0 },
        { name: 'footR', time: 0.5 },
      ],
    },
    stopR: {
      clip: 'lean',
      markers: [
        { name: 'footR', time: 0 },
        { name: 'footL', time: 0.5 },
      ],
    },
  },
});

/** idle, and a walk Phrase: a start when `fast` (into the loop at 0.75), stops by the planted
 * foot when not `moving`, then idle; `abort` leaves it from any part */
const GRAPH = defineAnimGraph({
  facts: {
    moving: { type: 'BOOL' },
    fast: { type: 'BOOL' },
    abort: { type: 'TRIGGER' },
  },
  syncGroups: { feet: { markers: ['footL', 'footR'] } },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        {
          name: 'walk',
          sync: 'feet',
          motion: {
            phrase: {
              start: [{ slot: 'start', when: 'fast', exitPhase: 0.75 }],
              loop: { slot: 'walk' },
              stop: [
                { slot: 'stopL', after: 'footL' },
                { slot: 'stopR', after: 'footR' },
              ],
              stopWhen: '!moving',
              then: 'idle',
              duration: 0,
            },
          },
        },
      ],
      transitions: [
        { from: 'idle', to: 'walk', when: 'moving', duration: 0 },
        { from: 'walk', to: 'idle', when: 'abort', duration: 0, priority: 1 },
      ],
    },
  ],
});

const attach = async () => {
  expect(await setAnimationGraphAsync(entityId, GRAPH, { clipSets: { base: CLIPS } })).toBe(true);
  run(1);
};

describe('a Phrase', () => {
  test('a start chosen by a Fact, into the loop at its exitPhase on the same foot', async () => {
    await attach();
    setAnimationFact(entityId, 'fast', true);
    setAnimationFact(entityId, 'moving', true);
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('walk');
    expect(part()).toBe('start:0');
    // The public reader names the start by its slot
    expect(getAnimStatePart(entityId, 'base')).toBe('start:start');
    run(3);
    // The start at 0.75 s: half way from its right foot (0.5 s) to its left (1 s), a quarter
    // cycle before the left: the loop lands there
    expect(part()).toBe('loop');
    expect(getAnimStatePart(entityId, 'base')).toBe('loop');
    expect(phase()).toBeCloseTo(0.75);
    expect(getAnimState(entityId, 'base')).toBe('walk');
  });

  test('no start holding: straight into the loop', async () => {
    await attach();
    setAnimationFact(entityId, 'moving', true);
    run(1);
    expect(part()).toBe('loop');
    // From idle (no group): at its first marker
    expect(phase()).toBe(0);
  });

  test('a stop by the foot planted last, then `then` at its end', async () => {
    await attach();
    setAnimationFact(entityId, 'moving', true);
    run(3);
    // The loop at 0.5: the right foot down
    expect(phase()).toBeCloseTo(0.5);
    setAnimationFact(entityId, 'moving', false);
    run(1);
    expect(part()).toBe('stop:1');
    expect(getAnimStatePart(entityId, 'base')).toBe('stop:stopR');
    expect(getAnimState(entityId, 'base')).toBe('walk');
    // Landed at the loop's 0.75: a quarter cycle on from the stop's right foot (0 s)
    expect(phase()).toBeCloseTo(0.25);
    run(3);
    expect(getAnimState(entityId, 'base')).toBe('idle');
    expect(part()).toBeNull();
    expect(getAnimStatePart(entityId, 'base')).toBeNull();
    expect(getAnimStatePart(entityId, 'upper')).toBeUndefined();
  });

  test("the left foot's stop, and a stop from the start (a tap)", async () => {
    await attach();
    setAnimationFact(entityId, 'moving', true);
    run(1);
    expect(phase()).toBe(0);
    // The rows run after the frame's advance: at 0.25, the left foot planted last
    setAnimationFact(entityId, 'moving', false);
    run(1);
    expect(part()).toBe('stop:0');

    run(4);
    expect(getAnimState(entityId, 'base')).toBe('idle');
    setAnimationFact(entityId, 'fast', true);
    setAnimationFact(entityId, 'moving', true);
    run(1);
    expect(part()).toBe('start:0');
    setAnimationFact(entityId, 'moving', false);
    run(1);
    expect(part()?.startsWith('stop:')).toBe(true);
  });

  test('a stop interrupted: the Phrase entered again, its start chosen anew', async () => {
    await attach();
    setAnimationFact(entityId, 'moving', true);
    run(1);
    setAnimationFact(entityId, 'moving', false);
    run(1);
    expect(part()).toBe('stop:0');
    setAnimationFact(entityId, 'fast', true);
    setAnimationFact(entityId, 'moving', true);
    run(1);
    expect(part()).toBe('start:0');
  });

  test('a row from the Phrase leaves it from any part', async () => {
    await attach();
    setAnimationFact(entityId, 'fast', true);
    setAnimationFact(entityId, 'moving', true);
    run(1);
    expect(part()).toBe('start:0');
    setAnimationFact(entityId, 'abort', true);
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('idle');
  });
});
