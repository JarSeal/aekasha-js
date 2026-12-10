import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { getClipTime, pauseAnimation, playClip, PLAYBACK } from '../AnimationPlayer';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationData } from '../AnimationTypes';
import {
  defineAnimGraph,
  getAnimState,
  setAnimationFact,
  setAnimationGraphAsync,
} from './AnimGraphApi';
import { compileAnimGraph } from './AnimGraphCompile';
import { getAnimGraphRuntime, LAYER_VALUE } from './AnimGraphSeam';
import { createGraphTestInstance, GRAPH_TEST_CLIPS, graphTestRuntime } from './AnimGraphTestRig';

// p384 G21: the hooks the debugger's Animation section drives (the instance's slow motion and
// step, the force and hold of a layer's AnimState) and the compiled rows' `from` and conditions'
// sources its Transition table shows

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
});

const run = (frames: number, dt = 0.1) => {
  for (let i = 0; i < frames; i++) animationSystem(world, dt);
};

const GRAPH = defineAnimGraph({
  facts: { speed: { type: 'NUMBER', default: 0 } },
  vars: { walked: { type: 'NUMBER', initial: 0 } },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        { name: 'walk', motion: { slot: 'walk' }, onEnter: { walked: 1 } },
      ],
      transitions: [
        { from: 'idle', to: 'walk', when: 'speed > 0.5', duration: 0 },
        { from: 'walk', to: 'idle', when: 'speed <= 0.5', duration: 0 },
      ],
    },
  ],
});

const attach = async () => {
  expect(await setAnimationGraphAsync(entityId, GRAPH, { clips: GRAPH_TEST_CLIPS })).toBe(true);
  run(1);
};

const layer = () => data.graph!.layers[0];
/** The current AnimState's first clip's time */
const clipTime = () => {
  const base = layer();
  return base.playbacks[base.activeStates[base.activeCount - 1]][0].values[PLAYBACK.TIME];
};

describe("the debugger's slow motion and step", () => {
  test("a graph's clips advance at the instance's time scale", async () => {
    await attach();
    const before = clipTime();
    data.player.timeScale = 0.25;
    run(2);
    expect(clipTime() - before).toBeCloseTo(0.05);
  });

  test("a paused graph advances one step's seconds once, then stands", async () => {
    await attach();
    pauseAnimation(entityId);
    const before = clipTime();
    run(3);
    expect(clipTime()).toBe(before);
    data.player.stepSeconds = 0.04;
    run(1);
    expect(clipTime() - before).toBeCloseTo(0.04);
    expect(data.player.stepSeconds).toBe(0);
    run(2);
    expect(clipTime() - before).toBeCloseTo(0.04);
  });

  test("the clip player's clips follow the time scale and the step too", () => {
    expect(playClip(entityId, 'walk')).toBe(true);
    run(1);
    const start = getClipTime(entityId, 'walk')!;
    data.player.timeScale = 0.5;
    run(2);
    expect(getClipTime(entityId, 'walk')! - start).toBeCloseTo(0.1);
    pauseAnimation(entityId);
    data.player.stepSeconds = 0.02;
    run(2);
    expect(getClipTime(entityId, 'walk')! - start).toBeCloseTo(0.12);
  });
});

describe("the debugger's force", () => {
  test('enters an AnimState at once, its onEnter run; held, the rows wait for the release', async () => {
    await attach();
    const runtime = getAnimGraphRuntime()!;
    const walked = data.graph!.graph.valueSlots.get('walked')!;
    expect(runtime.forceState(data, 0, 1, true)).toBeNull();
    expect(getAnimState(entityId, 'base')).toBe('walk');
    expect(layer().activeCount).toBe(1);
    expect(data.graph!.values[walked]).toBe(1);
    expect(layer().values[LAYER_VALUE.HELD]).toBe(1);
    // The speed says idle: held, the walk stays, through a settle (hidden, then shown) too
    run(3);
    expect(getAnimState(entityId, 'base')).toBe('walk');
    data.root.visible = false;
    run(1);
    data.root.visible = true;
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('walk');

    expect(runtime.forceState(data, 0, -1, false)).toBeNull();
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('idle');
  });

  test("not held, the layer's rows run from the forced AnimState at the next frame", async () => {
    await attach();
    setAnimationFact(entityId, 'speed', 1);
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('walk');
    expect(getAnimGraphRuntime()!.forceState(data, 0, 0, false)).toBeNull();
    expect(getAnimState(entityId, 'base')).toBe('idle');
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('walk');
  });

  test('refuses a layer or an AnimState the graph lacks', async () => {
    await attach();
    const runtime = getAnimGraphRuntime()!;
    expect(runtime.forceState(data, 3, 0, false)).toBe('no layer 3');
    expect(runtime.forceState(data, 0, 9, false)).toBe('no AnimState 9');
  });
});

describe("the compiled rows' from and their conditions' sources", () => {
  test("a table row's, an any-state row's and a Phrase's generated rows'", () => {
    const graph = compileAnimGraph(
      defineAnimGraph({
        facts: { moving: { type: 'BOOL' }, hit: { type: 'TRIGGER' } },
        layers: [
          {
            name: 'base',
            entry: 'idle',
            states: [
              { name: 'idle', motion: { slot: 'idle' } },
              {
                name: 'walk',
                motion: {
                  phrase: {
                    start: [{ slot: 'jump' }],
                    loop: { slot: 'walk' },
                    stop: [{ slot: 'wave' }],
                    stopWhen: '!moving',
                    then: 'idle',
                  },
                },
              },
            ],
            transitions: [
              { from: 'idle', to: 'walk', when: 'moving', duration: 0.2 },
              { from: '*', to: 'idle', when: 'hit', duration: 0 },
              { from: 'walk', to: 'idle', duration: 0, exitPhase: 1 },
            ],
          },
        ],
      })
    );
    const [base] = graph.layers;
    const byIndex = new Map(base.rows.flat().map((row) => [row.index, row]));
    expect(byIndex.get(0)).toMatchObject({ from: 0, condition: { source: 'moving' } });
    expect(byIndex.get(1)).toMatchObject({ from: -1, isAny: true, condition: { source: 'hit' } });
    // From the Phrase: its first part (every part has the row), no condition
    expect(byIndex.get(2)).toMatchObject({ from: 1, condition: null });
    // The Phrase's parts are 1 (start), 2 (loop) and 3 (stop); its rows after the table's
    const generated = [...byIndex.values()]
      .filter((row) => row.index >= 3)
      .sort((a, b) => a.index - b.index)
      .map((row) => [row.from, row.condition?.source ?? null]);
    expect(generated).toEqual([
      [1, '!moving'],
      [2, '!moving'],
      [1, null],
      [3, '!(!moving)'],
      [3, null],
    ]);
  });
});
