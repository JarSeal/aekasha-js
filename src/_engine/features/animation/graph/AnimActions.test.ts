import type * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { getEventChannel, onEvent } from '../../../kernel/events/EventChannel';
import { pauseAnimation, resumeAnimation } from '../AnimationPlayer';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationData } from '../AnimationTypes';
import {
  defineAnimGraph,
  getAnimState,
  requestAnimationAction,
  setAnimationFact,
  setAnimationGraphAsync,
} from './AnimGraphApi';
import { getAnimGraphRuntime } from './AnimGraphSeam';
import type { AnimGraphDef } from './AnimGraphTypes';
import { createGraphTestInstance, GRAPH_TEST_CLIPS, graphTestRuntime } from './AnimGraphTestRig';

// p386 U17-U19: an AnimState's action, `requestAnimationAction` and the `animation.action` channel

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;
/** The action events told, as "TYPE action layer/state" */
let told: string[] = [];
let removeListener: (() => void) | null = null;

const listen = () => {
  removeListener = onEvent(getEventChannel('animation.action'), (event) => {
    expect(event.entityId).toBe(entityId);
    told.push(`${event.type} ${event.action} ${event.layer}/${event.state}`);
  });
};

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data, root } = createGraphTestInstance(world));
  warn.mockClear();
  told = [];
  listen();
});

afterEach(() => {
  removeListener?.();
  removeListener = null;
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

/** Runs the animation system for `frames` frames of `dt` seconds */
const run = (frames: number, dt = 0.25) => {
  for (let i = 0; i < frames; i++) animationSystem(world, dt);
};

const attach = async (graph: AnimGraphDef) => {
  expect(await setAnimationGraphAsync(entityId, graph, { clips: GRAPH_TEST_CLIPS })).toBe(true);
  // Settled in idle
  run(1);
};

/** A shot (`ONCE`, 1 s, again on a shot) unless busy, and a dance (a loop) until `stop` */
const ACTIONS = defineAnimGraph({
  facts: {
    shoot: { type: 'TRIGGER' },
    dance: { type: 'TRIGGER' },
    stop: { type: 'TRIGGER' },
    busy: { type: 'BOOL' },
  },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        { name: 'shot', action: 'shoot', loop: 'ONCE', motion: { slot: 'jump' } },
        { name: 'dance', action: 'dance', motion: { slot: 'walk' } },
      ],
      transitions: [
        { from: 'idle', to: 'shot', when: 'shoot && !busy', duration: 0 },
        { from: 'shot', to: 'shot', when: 'shoot', duration: 0 },
        { from: 'shot', to: 'idle', exitPhase: 1, duration: 0 },
        { from: 'idle', to: 'dance', when: 'dance', duration: 0 },
        { from: 'dance', to: 'idle', when: 'stop', duration: 0 },
      ],
    },
  ],
});

describe('an action requested', () => {
  test('is taken by its row: START, then END when it leaves at its end', async () => {
    await attach(ACTIONS);
    expect(requestAnimationAction(entityId, 'shoot')).toBe(true);
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('shot');
    expect(told).toEqual(['START shoot base/shot']);
    expect(data.graph!.actionsWaiting).toBe(0);
    // 1 s at 0.25 s frames: its row out at phase 1
    run(3);
    expect(told).toEqual(['START shoot base/shot']);
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('idle');
    expect(told).toEqual(['START shoot base/shot', 'END shoot base/shot']);
  });

  test('entered again it is cut and starts again in the same frame', async () => {
    await attach(ACTIONS);
    requestAnimationAction(entityId, 'shoot');
    run(2);
    requestAnimationAction(entityId, 'shoot');
    run(1);
    expect(told).toEqual(['START shoot base/shot', 'CUT shoot base/shot', 'START shoot base/shot']);
  });

  test('a looping one is cut when a row leaves it, whatever its cycles', async () => {
    await attach(ACTIONS);
    requestAnimationAction(entityId, 'dance');
    run(9);
    setAnimationFact(entityId, 'stop', true);
    run(1);
    expect(told).toEqual(['START dance base/dance', 'CUT dance base/dance']);
  });

  test('is cut when its layer settles after being hidden', async () => {
    await attach(ACTIONS);
    requestAnimationAction(entityId, 'shoot');
    run(1);
    root.visible = false;
    run(2);
    root.visible = true;
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('idle');
    expect(told).toEqual(['START shoot base/shot', 'CUT shoot base/shot']);
  });

  test('waits for its row up to its wait, then is refused', async () => {
    await attach(ACTIONS);
    setAnimationFact(entityId, 'busy', true);
    requestAnimationAction(entityId, 'shoot', { wait: 0.6 });
    run(2);
    expect(told).toEqual([]);
    expect(data.graph!.actionWaits[0]).toBeCloseTo(0.1, 9);
    setAnimationFact(entityId, 'busy', false);
    run(1);
    expect(told).toEqual(['START shoot base/shot']);

    run(4);
    told = [];
    setAnimationFact(entityId, 'busy', true);
    requestAnimationAction(entityId, 'shoot', { wait: 0.6 });
    run(2);
    expect(told).toEqual([]);
    run(1);
    expect(told).toEqual(['REFUSED shoot /']);
    expect(data.graph!.actionsWaiting).toBe(0);
  });

  test('without a wait, the next evaluation takes it or refuses it', async () => {
    await attach(ACTIONS);
    setAnimationFact(entityId, 'busy', true);
    requestAnimationAction(entityId, 'shoot');
    run(1);
    expect(told).toEqual(['REFUSED shoot /']);
    expect(getAnimState(entityId, 'base')).toBe('idle');
  });

  test('a second request of a waiting action replaces its wait', async () => {
    await attach(ACTIONS);
    setAnimationFact(entityId, 'busy', true);
    requestAnimationAction(entityId, 'shoot', { wait: 0.3 });
    run(1);
    requestAnimationAction(entityId, 'shoot', { wait: 1 });
    expect(data.graph!.actionsWaiting).toBe(1);
    run(4);
    expect(told).toEqual([]);
    run(1);
    expect(told).toEqual(['REFUSED shoot /']);
  });

  test('paused, its wait waits', async () => {
    await attach(ACTIONS);
    setAnimationFact(entityId, 'busy', true);
    pauseAnimation(entityId);
    requestAnimationAction(entityId, 'shoot');
    run(3);
    expect(told).toEqual([]);
    expect(data.graph!.actionWaits[0]).toBe(0);
    resumeAnimation(entityId);
    run(1);
    expect(told).toEqual(['REFUSED shoot /']);
  });

  test('unheard, the request is taken and nothing is queued; heard again, its end is told', async () => {
    await attach(ACTIONS);
    removeListener!();
    requestAnimationAction(entityId, 'shoot');
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('shot');
    expect(data.graph!.actionsWaiting).toBe(0);
    listen();
    run(4);
    expect(told).toEqual(['END shoot base/shot']);
  });

  test("the debugger's force into an action's AnimState starts it", async () => {
    await attach(ACTIONS);
    expect(getAnimGraphRuntime()!.forceState(data, 0, 1, false)).toBeNull();
    run(1);
    expect(told).toEqual(['START shoot base/shot']);
  });

  test('two AnimStates naming one action: one action, each told', async () => {
    const graph = defineAnimGraph({
      facts: { shoot: { type: 'TRIGGER' } },
      layers: [
        {
          name: 'base',
          entry: 'idle',
          states: [
            { name: 'idle', motion: { slot: 'idle' } },
            { name: 'shot', action: 'shoot', loop: 'ONCE', motion: { slot: 'jump' } },
          ],
          transitions: [{ from: 'idle', to: 'shot', when: 'shoot', duration: 0 }],
        },
        {
          name: 'upper',
          entry: 'rest',
          states: [
            { name: 'rest', motion: { slot: 'idle' } },
            { name: 'wave', action: 'shoot', loop: 'ONCE', motion: { slot: 'wave' } },
          ],
          transitions: [{ from: 'rest', to: 'wave', when: 'shoot', duration: 0 }],
        },
      ],
    });
    await attach(graph);
    expect(data.graph!.graph.actions).toEqual(['shoot']);
    requestAnimationAction(entityId, 'shoot');
    run(1);
    expect(told).toEqual(['START shoot base/shot', 'START shoot upper/wave']);
  });
});

describe('requestAnimationAction refuses', () => {
  test('an entity without a graph, an action no AnimState plays, a negative wait', async () => {
    expect(requestAnimationAction(entityId, 'shoot')).toBe(false);
    expect(warn).toHaveBeenLastCalledWith(
      `requestAnimationAction: entity ${entityId}, action "shoot": no animation graph drives the entity.`
    );
    await attach(ACTIONS);
    expect(requestAnimationAction(entityId, 'stop')).toBe(false);
    expect(warn.mock.lastCall![0]).toContain('no AnimState of its graph plays it');
    expect(requestAnimationAction(entityId, 'shoot', { wait: -1 })).toBe(false);
    expect(warn.mock.lastCall![0]).toContain('a wait is 0 or more seconds');
    expect(data.graph!.actionsWaiting).toBe(0);
  });
});
