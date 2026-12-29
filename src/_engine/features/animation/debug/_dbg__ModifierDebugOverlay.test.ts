import { beforeAll, describe, expect, test, vi } from 'vitest';
import type { AppConfig } from '../../../kernel/config/Config';
import { initEnvironment } from '../../../kernel/config/Config';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { createFeatureHost } from '../../../kernel/init/Features';
import { createRootScene } from '../../../kernel/scene/Scene';
import * as Logger from '../../../utils/Logger';
import { installLines } from '../../lines/Lines';
import { animationSystem, setAnimationRuntime } from '../AnimationSystem';
import {
  clearAnimationGraph,
  defineAnimGraph,
  setAnimationGraphAsync,
} from '../graph/AnimGraphApi';
import { createGraphTestInstance, graphTestRuntime } from '../graph/AnimGraphTestRig';
import {
  _setPoseModifierDebugDraw,
  isModifierDrawn,
  setModifierDrawn,
} from './_dbg__ModifierDebugOverlay';

// p401 Phase 5: the overlay's switches from `setPoseModifierDebugDraw` (the thin entry's test is
// `debug/PoseModifierDebugDraw.test.ts`)

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 16 });

const GRAPH = defineAnimGraph({
  facts: {},
  targets: { reach: { type: 'POINT' }, held: { type: 'POINT' } },
  layers: [{ name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot: 'still' } }] }],
  modifiers: [
    { type: 'CHAIN_IK', from: 'link1', to: 'link4', solver: 'CCD', target: 'reach' },
    { type: 'TWO_BONE_IK', root: 'link1', mid: 'link2', end: 'link3', target: 'held' },
  ],
});

beforeAll(() => {
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  installLines(createFeatureHost({} as AppConfig).ctx);
  createRootScene();
  setAnimationRuntime(graphTestRuntime);
});

describe('_setPoseModifierDebugDraw', () => {
  test("turns every modifier of the instance's graph on or off, or one by index", async () => {
    const { id } = createGraphTestInstance(world, undefined, 'chain');
    expect(await setAnimationGraphAsync(id, GRAPH, { clips: { still: 'still' } })).toBe(true);
    animationSystem(world, 0.1);
    const drawn = () => [0, 1].map((m) => isModifierDrawn(id, m));

    _setPoseModifierDebugDraw(id, true, undefined);
    expect(drawn()).toEqual([true, true]);
    _setPoseModifierDebugDraw(id, false, 1);
    expect(drawn()).toEqual([true, false]);
    // The section's toggles are the same switches
    setModifierDrawn(id, 1, true);
    _setPoseModifierDebugDraw(id, false, undefined);
    expect(drawn()).toEqual([false, false]);
    _setPoseModifierDebugDraw(id, true, 1);
    expect(drawn()).toEqual([false, true]);
    // Gone with the graph
    clearAnimationGraph(id);
    expect(drawn()).toEqual([false, false]);
    world.deleteEntity(id);
  });

  test('warns and changes nothing for an index the graph lacks or an entity without a graph', async () => {
    const warn = vi.spyOn(Logger, 'lwarn').mockImplementation(() => undefined);
    const { id } = createGraphTestInstance(world, undefined, 'chain');
    expect(await setAnimationGraphAsync(id, GRAPH, { clips: { still: 'still' } })).toBe(true);
    _setPoseModifierDebugDraw(id, true, 2);
    _setPoseModifierDebugDraw(id, true, 0.5);
    expect([isModifierDrawn(id, 0), isModifierDrawn(id, 1)]).toEqual([false, false]);
    const plain = world.createEntity();
    _setPoseModifierDebugDraw(plain, true, undefined);
    expect(warn.mock.calls.map(([text]) => text)).toEqual([
      `setPoseModifierDebugDraw: entity ${id}'s graph has no modifier 2 (it has 2)`,
      `setPoseModifierDebugDraw: entity ${id}'s graph has no modifier 0.5 (it has 2)`,
      `setPoseModifierDebugDraw: entity ${plain} is no animated instance on a graph`,
    ]);
    warn.mockRestore();
    world.deleteEntity(plain);
    world.deleteEntity(id);
  });
});
