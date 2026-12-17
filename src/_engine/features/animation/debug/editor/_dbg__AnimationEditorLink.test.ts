import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { stubKitDomAsync } from '../../../../ui/testing/KitDom';
import type { CMPHandle } from '../../../../ui/core/CMPTypes';
import { initEnvironment } from '../../../../kernel/config/Config';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../../kernel/ecs/ECS';
import { createDebugWindowGrid } from '../../../../debug/_dbg__DebugWindowGrid';
import { createEntityWindowSections } from '../../../../debug/_dbg__EntityWindowSections';
import { registerEntityWindowSection } from '../../../../debug/EntityWindowSections';
import { playClip, stopClip } from '../../AnimationPlayer';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../../AnimationSystem';
import type { AnimationData } from '../../AnimationTypes';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import {
  defineAnimGraph,
  setAnimationFact,
  setAnimationGraphAsync,
} from '../../graph/AnimGraphApi';
import {
  createGraphTestInstance,
  GRAPH_TEST_CLIPS,
  graphTestRuntime,
} from '../../graph/AnimGraphTestRig';
import type { AnimationEditorData } from './_dbg__AnimationEditorAssets';
import type { InstanceGraph } from './_dbg__InstanceMoment';

// p383 V4: the entity windows' link into the animation editor

const open = vi.hoisted(() => vi.fn<(opts: unknown) => Promise<string | null>>(async () => null));
vi.mock('./_dbg__AnimationEditor', () => ({ _openInstanceInAnimationEditorAsync: open }));
const project = vi.hoisted(() => ({}) as Pick<AnimationEditorData, 'animGraphs' | 'clipSets'>);
vi.mock(import('../../../../kernel/scene/Scene'), async (importOriginal) => ({
  ...(await importOriginal()),
  getGeneratedAppData: () => project as never,
}));
const models = vi.hoisted(() => new Set<string>(['character']));
vi.mock('./_dbg__AnimationEditorAssets', () => ({
  findEditorModel: (_data: AnimationEditorData, id: string | null) =>
    id !== null && models.has(id) ? { id } : undefined,
}));

const { animationEditorLinkSection, formatLinkTarget, getInstanceClip, getLinkOffReason } =
  await import('./_dbg__AnimationEditorLink');

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
let entityId = -1;
let data: AnimationData;
const removers: (() => void)[] = [];
const built: CMPHandle[] = [];

beforeAll(async () => {
  await stubKitDomAsync();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
});

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data } = createGraphTestInstance(world));
  removers.push(registerEntityWindowSection(animationEditorLinkSection));
  open.mockClear();
});

afterEach(() => {
  for (const remove of removers.splice(0)) remove();
  for (const cmp of built.splice(0)) cmp.remove();
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

const run = (frames: number, dt = 0.1) => {
  for (let i = 0; i < frames; i++) animationSystem(world, dt);
};

const GRAPH = defineAnimGraph({
  facts: { speed: { type: 'NUMBER', default: 0 } },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        { name: 'walk', motion: { slot: 'walk' } },
      ],
      transitions: [
        { from: 'idle', to: 'walk', when: 'speed > 0.5', duration: 0.4 },
        { from: 'walk', to: 'idle', when: 'speed <= 0.5', duration: 0.4 },
      ],
    },
  ],
});

describe('getInstanceClip', () => {
  test("the player's heaviest clip at its time, none fading out, null at rest", () => {
    expect(getInstanceClip(data)).toBeNull();
    playClip(entityId, 'idle', { weight: 0.3 });
    playClip(entityId, 'walk', { weight: 0.7 });
    run(2);
    const clip = getInstanceClip(data);
    expect(clip).toMatchObject({ importId: 'character', name: 'walk' });
    expect(clip?.time).toBeCloseTo(0.2, 6);
    stopClip(entityId, 'walk', { fadeOut: 1 });
    run(1);
    expect(getInstanceClip(data)?.name).toBe('idle');
  });

  test("a graph's base layer: its clip with the largest share, the one coming in of equals", async () => {
    expect(await setAnimationGraphAsync(entityId, GRAPH, { clips: GRAPH_TEST_CLIPS })).toBe(true);
    run(1);
    expect(getInstanceClip(data)?.name).toBe('idle');
    setAnimationFact(entityId, 'speed', 1);
    // 0.1 s into the 0.4 s fade: idle has 0.75
    run(2);
    expect(getInstanceClip(data)?.name).toBe('idle');
    // Half way
    run(1);
    expect(getInstanceClip(data)?.name).toBe('walk');
    run(4);
    expect(getInstanceClip(data)?.name).toBe('walk');
  });
});

test("the row's text and why the link is off", () => {
  expect(formatLinkTarget(null, null)).toBe('–');
  expect(formatLinkTarget('hero', null)).toBe('hero at rest');
  expect(formatLinkTarget('hero', { importId: 'hero', name: 'Wave', time: 1.234 })).toBe(
    'hero · Wave at 1.23 s'
  );
  expect(formatLinkTarget('hero', { importId: 'moves', name: 'Run', time: 0 })).toBe(
    'hero · Run (moves) at 0.00 s'
  );
  const graph = {
    setup: { graph: 'locomotion', clipSets: [] },
    missingSets: [],
    moment: {
      graph: {
        layers: [
          {
            states: [
              { name: 'idle', part: null },
              { name: 'move', part: 'loop' },
            ],
          },
        ],
      },
      layers: [{ states: Int16Array.of(0, 1), count: 2 }],
    },
  } as unknown as InstanceGraph;
  expect(formatLinkTarget('hero', null, graph)).toBe('hero · locomotion at move · loop');
  const empty = {} as AnimationEditorData;
  expect(getLinkOffReason(empty, 'character')).toBeNull();
  expect(getLinkOffReason(empty, 'madeInCode')).toMatch(/isn't a model of the project's data/);
  expect(getLinkOffReason(empty, null)).toMatch(/no animated instance/);
});

describe('the section in an entity window', () => {
  const openSections = () => {
    const host = createEntityWindowSections({ world, entityId, windowId: 'test' });
    const grid = createDebugWindowGrid({ items: host.items, onRemove: host.dispose });
    built.push(grid.cmp);
    document.body.append(grid.cmp.elem);
    const update = () => {
      host.update();
      grid.grid.refresh();
    };
    const root = grid.cmp.elem;
    const button = () =>
      [...root.querySelectorAll<HTMLButtonElement>('button')].find(
        (b) => b.textContent === 'Open in animation editor'
      )!;
    const text = () =>
      [...root.querySelectorAll<HTMLElement>('.aekField')]
        .find((elem) => elem.querySelector('.aekField__label')?.textContent === 'Opens')
        ?.querySelector('.aekMonitor__value')?.textContent;
    return { host, update, button, text };
  };

  test('after the Animation section, opening the model with the clip at its time', async () => {
    expect(animationEditorLinkSection.order).toBe(11);
    playClip(entityId, 'walk');
    run(3);
    const { update, button, text } = openSections();
    update();
    expect(text()).toBe('character · walk at 0.30 s');
    expect(button().getAttribute('aria-disabled')).not.toBe('true');
    button().click();
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    const [opts] = open.mock.calls[0] as [{ model: string; clip: { name: string }; time: number }];
    expect(opts.model).toBe('character');
    expect(opts.clip).toMatchObject({ importId: 'character', name: 'walk' });
    expect(opts.time).toBeCloseTo(0.3, 6);
  });

  test("a project's graph comes over with its sets and Facts; one made in code as its clip", async () => {
    project.animGraphs = { walker: GRAPH } as never;
    project.clipSets = { base: { clips: GRAPH_TEST_CLIPS } };
    const start = (graph: AnimGraphDef) =>
      setAnimationGraphAsync(entityId, graph, { clipSets: { base: project.clipSets!.base } });
    expect(await start(GRAPH)).toBe(true);
    setAnimationFact(entityId, 'speed', 1);
    run(8);
    const { update, button, text } = openSections();
    update();
    expect(text()).toBe('character · walker at walk');
    button().click();
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(open.mock.calls[0][0]).toMatchObject({
      model: 'character',
      clip: { name: 'walk' },
      graph: { setup: { graph: 'walker', clipSets: ['base'] }, missingSets: [] },
    });
    // A copy of it isn't the project's
    expect(await start({ ...GRAPH })).toBe(true);
    run(8);
    update();
    expect(text()).toMatch(/^character · idle at/);
    button().click();
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2));
    expect(open.mock.calls[1][0]).toMatchObject({ clip: { name: 'idle' }, graph: null });
  });

  test("a frozen window opens its moment; an import the editor doesn't show is off", async () => {
    playClip(entityId, 'walk');
    run(2);
    const { host, update, button, text } = openSections();
    update();
    host.setFrozen(true);
    run(3);
    update();
    expect(text()).toBe('character · walk at 0.20 s');
    button().click();
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect((open.mock.calls[0][0] as { time: number }).time).toBeCloseTo(0.2, 6);

    models.delete('character');
    try {
      host.setFrozen(false);
      update();
      expect(button().getAttribute('aria-disabled')).toBe('true');
    } finally {
      models.add('character');
    }
  });
});
