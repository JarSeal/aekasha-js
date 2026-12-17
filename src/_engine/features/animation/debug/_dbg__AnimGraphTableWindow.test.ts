import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { stubKitDomAsync } from '../../../ui/testing/KitDom';
import type { CMPHandle } from '../../../ui/core/CMPTypes';
import { initEnvironment } from '../../../kernel/config/Config';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationData } from '../AnimationTypes';
import { defineAnimGraph, setAnimationFact, setAnimationGraphAsync } from '../graph/AnimGraphApi';
import {
  createGraphTestInstance,
  GRAPH_TEST_CLIPS,
  graphTestRuntime,
} from '../graph/AnimGraphTestRig';
import {
  _createAnimGraphTableWindowContent,
  getTransitionTableRows,
  readTransitionTableState,
  type TransitionTableState,
} from './_dbg__AnimGraphTableWindow';

// p384 G8: the graph view, a layer's Transition table as the kit's table: its rows (the table's,
// then a Phrase's generated ones, an any-state row once), what the current AnimState tries and
// whether each row would fire now, and the row that fired last

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
let entityId = -1;
let data: AnimationData;
const built: CMPHandle[] = [];

beforeAll(async () => {
  await stubKitDomAsync();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
});

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data } = createGraphTestInstance(world));
});

afterEach(() => {
  for (const cmp of built.splice(0)) cmp.remove();
  vi.useRealTimers();
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

const run = (frames: number, dt = 0.1) => {
  for (let i = 0; i < frames; i++) animationSystem(world, dt);
};

/** idle, and a walk Phrase (a start, the loop, a stop); a row into the walk held 0.15 s, and an
 * any-state row back to idle */
const GRAPH = defineAnimGraph({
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
              duration: 0,
            },
          },
        },
      ],
      transitions: [
        { from: 'idle', to: 'walk', when: 'moving', duration: 0, minTimeInState: 0.15 },
        { from: '*', to: 'idle', when: 'hit', duration: 0 },
      ],
    },
  ],
});

const attach = async () => {
  expect(await setAnimationGraphAsync(entityId, GRAPH, { clips: GRAPH_TEST_CLIPS })).toBe(true);
  run(1);
};

describe('the Transition table', () => {
  test("a layer's rows: the table's in order, then the Phrase's generated ones, each once", async () => {
    await attach();
    const rows = getTransitionTableRows(data.graph!.layers[0].layer, 2);
    expect(
      rows.map(({ key, from, to, when, kind, isGenerated }) => ({
        key,
        from,
        to,
        when,
        kind,
        isGenerated,
      }))
    ).toEqual([
      {
        key: '0',
        from: 'idle',
        to: 'walk (choice)',
        when: 'moving',
        kind: 'CROSSFADE',
        isGenerated: false,
      },
      { key: '1', from: '*', to: 'idle', when: 'hit', kind: 'CROSSFADE', isGenerated: false },
      {
        key: '2',
        from: 'walk · start:0',
        to: 'walk (choice)',
        when: '!moving',
        kind: 'INERTIALIZE',
        isGenerated: true,
      },
      {
        key: '3',
        from: 'walk · loop',
        to: 'walk (choice)',
        when: '!moving',
        kind: 'INERTIALIZE',
        isGenerated: true,
      },
      {
        key: '4',
        from: 'walk · start:0',
        to: 'walk · loop',
        when: '—',
        kind: 'INERTIALIZE',
        isGenerated: true,
      },
      {
        key: '5',
        from: 'walk · stop:0',
        to: 'walk (choice)',
        when: '!(!moving)',
        kind: 'INERTIALIZE',
        isGenerated: true,
      },
      {
        key: '6',
        from: 'walk · stop:0',
        to: 'idle',
        when: '—',
        kind: 'INERTIALIZE',
        isGenerated: true,
      },
    ]);
  });

  test('the rows the current AnimState tries, whether each would fire now, the last fired', async () => {
    await attach();
    const graph = data.graph!;
    const state: TransitionTableState = { tried: new Set(), lastRow: -1, holds: new Map() };
    const values = new Float64Array(graph.values.length);
    const stack = new Float64Array(graph.graph.stackSize);
    // Settled into idle (no time yet): its own row waits for its min time; the any-state row
    // isn't idle's
    readTransitionTableState(graph, 0, state, values, stack);
    expect([...state.tried]).toEqual([0]);
    expect(state.holds.get(0)).toBe('waits: min time');
    run(2);
    readTransitionTableState(graph, 0, state, values, stack);
    expect(state.holds.get(0)).toBe('no');
    setAnimationFact(entityId, 'moving', true);
    readTransitionTableState(graph, 0, state, values, stack);
    expect(state.holds.get(0)).toBe('yes');

    run(1);
    readTransitionTableState(graph, 0, state, values, stack);
    expect(state.lastRow).toBe(0);
    // The start tries its stop, its loop and the any-state row (by priority, then the order)
    expect([...state.tried].sort()).toEqual([1, 2, 4]);
    expect(state.holds.get(2)).toBe('no');
  });

  test('the window: muted rows the current AnimState skips, the fired row highlighted', async () => {
    await attach();
    vi.useFakeTimers();
    const root = _createAnimGraphTableWindowContent({ entityId });
    built.push(root);
    document.body.append(root.elem);
    const toneOf = (key: string) =>
      root.elem.querySelector(`tr[data-key="${key}"] td`)?.getAttribute('data-tone') ?? null;
    expect(root.elem.querySelectorAll('tbody tr')).toHaveLength(7);
    expect(toneOf('0')).toBeNull();
    expect(toneOf('1')).toBe('muted');

    run(1);
    setAnimationFact(entityId, 'moving', true);
    run(1);
    vi.advanceTimersByTime(100);
    // The fired row's index cell, its others as a row the current AnimState doesn't try
    expect(toneOf('0')).toBe('info');
    const fromCell = root.elem.querySelector('tr[data-key="0"] :nth-child(2)');
    expect(fromCell?.getAttribute('data-tone')).toBe('muted');
    expect(root.elem.querySelector('tr[data-key="0"]')?.hasAttribute('data-flash')).toBe(true);
    expect(toneOf('2')).toBeNull();
    expect(toneOf('3')).toBe('muted');
  });

  test("follows its instance's graph: another one's layers and rows, the layer kept by its name", async () => {
    const other = defineAnimGraph({
      facts: { a: { type: 'NUMBER' }, b: { type: 'NUMBER' }, c: { type: 'NUMBER' } },
      layers: [
        { name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'idle' } }] },
        {
          name: 'upper',
          entry: 'off',
          mask: 'all',
          states: [
            { name: 'off', motion: { slot: 'idle' } },
            { name: 'wave', motion: { slot: 'wave' } },
          ],
          transitions: [{ from: 'off', to: 'wave', when: 'a + b * c > 1', duration: 0 }],
        },
      ],
      masks: { all: [{ bone: data.rig.names[0], weight: 1 }] },
    });
    await attach();
    vi.useFakeTimers();
    const root = _createAnimGraphTableWindowContent({ entityId });
    built.push(root);
    document.body.append(root.elem);
    expect(root.elem.querySelectorAll('input[type="radio"]')).toHaveLength(0);

    const set = () => setAnimationGraphAsync(entityId, other, { clips: GRAPH_TEST_CLIPS });
    expect(await set()).toBe(true);
    vi.advanceTimersByTime(200);
    const radios = [...root.elem.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios).toHaveLength(2);
    radios[1].click();
    expect(root.elem.querySelectorAll('tbody tr')).toHaveLength(1);
    // Started again
    expect(await set()).toBe(true);
    vi.advanceTimersByTime(200);
    expect(root.elem.querySelector('caption')?.textContent).toContain('upper');
    expect(root.elem.querySelector('tr[data-key="0"]')?.textContent).toContain('a + b * c > 1');
  });
});
