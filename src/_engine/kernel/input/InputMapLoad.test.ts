import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { InputMapDef } from '../../schemas/InputMapSchema';
import { initEnvironment } from '../config/Config';
import { lwarn } from '../../utils/Logger';
import { setAppData } from '../scene/AppData';
import type { SceneData } from '../scene/Scene';
import { runSceneAssetsLoadedHooksAsync, runSceneExitHooks } from '../scene/SceneHooks';
import { getActionMap, getActionMaps } from './Actions';
import { startInputMaps } from './InputMapLoad';

// The devices' DOM: the maps' key source listens on window
vi.hoisted(() => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', { getElementById: () => null, documentElement: new EventTarget() });
  vi.stubGlobal('navigator', { getGamepads: () => [] });
});

vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: vi.fn(),
}));

const walk: InputMapDef = {
  id: 'walk',
  groups: [{ id: 'move', title: 'Movement' }],
  actions: {
    move: { type: 'AXIS_2D', name: 'Move', groupId: 'move' },
    jump: { type: 'BUTTON', name: 'Jump' },
  },
  bindings: { jump: [{ device: 'KEYBOARD', keys: [' '] }] },
};
const cheats: InputMapDef = {
  id: 'cheats',
  context: 'CHEATS',
  listed: false,
  actions: { god: { type: 'BUTTON', name: 'God mode' } },
};
const menu: InputMapDef = {
  id: 'menu',
  context: 'MENU',
  actions: { open: { type: 'BUTTON', name: 'Open the menu' } },
  bindings: { open: [{ device: 'KEYBOARD', keys: ['Escape'] }] },
};

const town: SceneData = { id: 'town', sceneFile: '', inputMaps: [walk, cheats] };
const road: SceneData = { id: 'road', sceneFile: '', inputMaps: [walk] };
const empty: SceneData = { id: 'empty', sceneFile: '' };

beforeAll(() => {
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  setAppData({
    json: { scenes: { town, road, empty }, appInputMaps: [menu] },
    sceneFiles: {},
    tslMaterialFiles: {},
    postFxFiles: {},
  });
  startInputMaps();
});
afterAll(() => initEnvironment({ search: '', env: {} }));

describe('the input maps from the data', () => {
  it('creates the app-wide maps at the start, active in every scene', () => {
    const map = getActionMap('menu');
    expect(map?.sceneId).toBeUndefined();
    expect(map?.context).toBe('MENU');
    expect(map?.getBindings('open')).toEqual([{ device: 'KEYBOARD', keys: ['Escape'] }]);
  });

  it('creates a scene’s maps before its code, active only in it, without the code map warning', async () => {
    await runSceneAssetsLoadedHooksAsync(town);
    const map = getActionMap('walk');
    expect(map?.sceneId).toBe('town');
    expect(map?.listed).toBe(true);
    expect(map?.actions.jump.name).toBe('Jump');
    expect(map?.getGroups().map((group) => group.id)).toEqual(['move']);
    expect(getActionMap('cheats')?.listed).toBe(false);
    expect(lwarn).not.toHaveBeenCalled();
  });

  it('deletes a scene’s maps at its exit', async () => {
    await runSceneAssetsLoadedHooksAsync(town);
    runSceneExitHooks('town');
    expect(getActionMap('walk')).toBeUndefined();
    expect(getActionMap('cheats')).toBeUndefined();
    expect(getActionMap('menu')).toBeDefined();
  });

  it('creates them again on the scene’s next load', async () => {
    await runSceneAssetsLoadedHooksAsync(town);
    const first = getActionMap('walk');
    await runSceneAssetsLoadedHooksAsync(town);
    const second = getActionMap('walk');
    expect(second).not.toBe(first);
    expect(getActionMaps().filter((map) => map.id === 'walk')).toHaveLength(1);
    runSceneExitHooks('town');
  });

  it('keeps a map another scene took over when the first one exits', async () => {
    await runSceneAssetsLoadedHooksAsync(town);
    // road's load replaces town's walk (the loader runs town's exit first; a failed load too)
    await runSceneAssetsLoadedHooksAsync(road);
    runSceneExitHooks('town');
    expect(getActionMap('walk')?.sceneId).toBe('road');
    runSceneExitHooks('road');
    expect(getActionMap('walk')).toBeUndefined();
  });

  it('creates nothing for a scene without input maps', async () => {
    const count = getActionMaps().length;
    await runSceneAssetsLoadedHooksAsync(empty);
    runSceneExitHooks('empty');
    runSceneExitHooks(undefined);
    expect(getActionMaps()).toHaveLength(count);
  });
});
