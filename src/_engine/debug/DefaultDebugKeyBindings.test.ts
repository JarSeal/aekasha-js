import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lwarn } from '../utils/Logger';
import { initEnvironment, type AppConfig } from '../kernel/config/Config';
import { createActionMap, getActionMap, getActionMaps } from '../kernel/input/Actions';
import {
  createKeyBinding,
  deleteKeyBinding,
  type KeyUpDownBinding,
} from '../kernel/input/KeyboardInput';
import { toggleAppPlay, toggleMainPlay } from '../kernel/loop/MainLoop';
import { toggleActiveViewDrawer, toggleViewPlay } from '../kernel/render/Views';
import { toggleEnvBall } from './DebugTools';
import {
  APP_DEBUG_KEYS_ACTION_MAP_ID,
  getDebugKeyChordLabel,
  getDebugKeysActionMapId,
  PROD_TEST_KEYS_ACTION_MAP_ID,
  registerDefaultDebugKeyBindings,
  registerDefaultProdTestKeyBindings,
} from './DefaultDebugKeyBindings';
import { MATERIAL_EDITOR_VIEW_ID } from './MaterialEditor';
import { toggleDebugCameraWithToast } from './OnScreenTools';
import { toggleProfilerWindow } from './Profiler';
import { redoLastAction, undoLastAction } from './UndoRedo';
import { saveScene } from './SaveData';

// The keyboard's DOM: window is an event target, nothing has focus
const dom = vi.hoisted(() => {
  const win = new EventTarget();
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', { activeElement: null });
  return { win, config: { debugKeys: [] } as AppConfig };
});

vi.mock(import('../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: vi.fn(),
}));
// A spread copies the flags' values at mock time: getters keep them live bindings, which
// initEnvironment (below) sets
vi.mock(import('../kernel/config/Config'), async (importOriginal) => {
  const original = await importOriginal();
  return Object.defineProperties(
    { ...original, getConfig: () => dom.config },
    {
      IS_DEBUG_ENV: { get: () => original.IS_DEBUG_ENV, enumerable: true },
      IS_PROD_TEST_MODE: { get: () => original.IS_PROD_TEST_MODE, enumerable: true },
    }
  );
});
vi.mock(import('../kernel/loop/MainLoop'), async (importOriginal) => ({
  ...(await importOriginal()),
  toggleMainPlay: vi.fn(),
  toggleAppPlay: vi.fn(),
  getReadOnlyLoopState: () => ({ masterPlay: true }) as never,
}));
// The active view and its change listeners, switched by switchView
const views = vi.hoisted(() => ({
  activeViewId: 'runtime',
  listeners: new Set<(viewId: string, prevViewId: string) => void>(),
  /** The registered editor views (only what the debug keys read) */
  defs: [] as { id: string; debugKeys?: KeyUpDownBinding[] }[],
}));
vi.mock(import('../kernel/render/Views'), () => ({
  RUNTIME_VIEW_ID: 'runtime' as const,
  addViewChangeListener: (fn: (viewId: string, prevViewId: string) => void) => {
    views.listeners.add(fn);
    return () => {
      views.listeners.delete(fn);
    };
  },
  getActiveViewId: () => views.activeViewId,
  getViews: () => views.defs as never,
  isViewPlaying: () => true,
  toggleActiveViewDrawer: vi.fn(),
  toggleViewPlay: vi.fn(),
}));
const switchView = (viewId: string) => {
  const prevViewId = views.activeViewId;
  views.activeViewId = viewId;
  for (const fn of views.listeners) fn(viewId, prevViewId);
};
vi.mock(import('./DebuggerGUI'), () => ({ addDebugToast: vi.fn() }));
vi.mock(import('./OnScreenTools'), () => ({
  playInProdTestMode: vi.fn(),
  stopProdTestMode: vi.fn(),
  toggleDebugCameraWithToast: vi.fn(),
  toggleOnScreenDropDown: vi.fn(),
  updateOnScreenTools: vi.fn(),
}));
vi.mock(import('./DebugTools'), () => ({
  openDebugKeyShortcutsDialog: vi.fn(),
  toggleAxesGizmo: vi.fn(),
  toggleEnvBall: vi.fn(),
  toggleOnScreenToolsDisabled: vi.fn(),
}));
vi.mock(import('./Profiler'), () => ({ toggleProfilerWindow: vi.fn() }));
vi.mock(import('./UndoRedo'), () => ({ undoLastAction: vi.fn(), redoLastAction: vi.fn() }));
vi.mock(import('./SaveData'), () => ({ saveScene: vi.fn() }));
vi.mock(import('../ui/core/icons/SvgIcon'), () => ({ getSvgIcon: () => '' }));

const held = new Set<string>();

const key = (
  type: 'keydown' | 'keyup',
  k: string,
  opts: { meta?: boolean; ctrl?: boolean; repeat?: boolean } = {}
) => {
  if (type === 'keydown') held.add(k);
  else held.delete(k);
  const e = Object.assign(new Event(type, { cancelable: true }), {
    key: k,
    repeat: !!opts.repeat,
    shiftKey: held.has('Shift'),
    ctrlKey: !!opts.ctrl || held.has('Control'),
    altKey: false,
    metaKey: !!opts.meta || held.has('Meta'),
  });
  dom.win.dispatchEvent(e);
  return e;
};
const down = (k: string, opts?: { meta?: boolean; ctrl?: boolean; repeat?: boolean }) =>
  key('keydown', k, opts);
const up = (k: string) => key('keyup', k);

beforeEach(() => {
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  vi.clearAllMocks();
});

afterEach(() => {
  for (const k of [...held]) up(k);
  for (const map of getActionMaps()) map.delete();
  dom.config = { debugKeys: [] };
  views.activeViewId = 'runtime';
  views.listeners.clear();
  views.defs = [];
});

describe('the debug keys', () => {
  it('are a DEBUG action map: a KEY_DOWN key runs at its press, a KEY_UP key at its release', () => {
    registerDefaultDebugKeyBindings();
    expect(getActionMap(getDebugKeysActionMapId('runtime'))?.context).toBe('DEBUG');
    down('Shift');
    down('F7');
    down('F7', { repeat: true });
    up('F7');
    up('Shift');
    expect(toggleMainPlay).toHaveBeenCalledTimes(1);
    // Shift+F7 is the main loop's (F6 is the UI kit's window cycle key, p803 D8), F7 alone the pause
    expect(toggleViewPlay).not.toHaveBeenCalled();
    down('F6');
    up('F6');
    expect(toggleMainPlay).toHaveBeenCalledTimes(1);
    down('h');
    expect(toggleActiveViewDrawer).not.toHaveBeenCalled();
    up('h');
    expect(toggleActiveViewDrawer).toHaveBeenCalledTimes(1);
  });

  it('do not run for an edge a modifier made', () => {
    registerDefaultDebugKeyBindings();
    down('h');
    down('Shift'); // releases h's action (an exact chord), on Shift's keydown
    up('h');
    up('Shift');
    expect(toggleActiveViewDrawer).not.toHaveBeenCalled();
  });

  it('undo on every ⌘Z while ⌘ is held (macOS sends no keyup for Z), and redo with Shift', () => {
    registerDefaultDebugKeyBindings();
    down('Meta');
    down('z', { meta: true });
    down('z', { meta: true });
    expect(undoLastAction).toHaveBeenCalledTimes(2);
    expect(redoLastAction).not.toHaveBeenCalled();
    up('Meta');
    down('Control');
    down('Shift');
    down('Z', { ctrl: true });
    expect(redoLastAction).toHaveBeenCalledTimes(1);
    expect(undoLastAction).toHaveBeenCalledTimes(2);
  });

  it('save on Ctrl+S and ⌘S, once per press; never the browser’s save, in a text field neither', () => {
    registerDefaultDebugKeyBindings();
    down('Control');
    expect(down('s', { ctrl: true }).defaultPrevented).toBe(true);
    expect(down('s', { ctrl: true, repeat: true }).defaultPrevented).toBe(true);
    up('s');
    up('Control');
    expect(saveScene).toHaveBeenCalledTimes(1);
    down('Meta');
    down('s', { meta: true });
    up('s');
    up('Meta');
    expect(saveScene).toHaveBeenCalledTimes(2);
    // In a text field: it loses the focus first (its typed value is written), then the save
    const field = {
      matches: () => true,
      blur: vi.fn(() => expect(saveScene).toHaveBeenCalledTimes(2)),
    };
    vi.stubGlobal('document', { activeElement: field });
    try {
      down('Control');
      expect(down('s', { ctrl: true }).defaultPrevented).toBe(true);
      expect(field.blur).toHaveBeenCalledTimes(1);
      expect(saveScene).toHaveBeenCalledTimes(3);
    } finally {
      vi.stubGlobal('document', { activeElement: null });
    }
  });

  it('prevent the default of their keys outside a text field, key-repeats included', () => {
    registerDefaultDebugKeyBindings();
    expect(down('F5').defaultPrevented).toBe(true);
    expect(down('F5', { repeat: true }).defaultPrevented).toBe(true);
    expect(down('x').defaultPrevented).toBe(false);
  });

  it('apply the CONFIG.ts overrides: a new chord, turned off, a replaced fn', () => {
    const fn = vi.fn();
    dom.config = {
      debugKeys: [
        { id: 'sc-toggle-debug-drawer', chord: { key: 'j' } },
        { id: 'sc-toggle-profiler', enabled: false },
        { id: 'sc-toggle-env-ball', fn },
      ],
    };
    registerDefaultDebugKeyBindings();
    const map = getActionMap(getDebugKeysActionMapId('runtime'))!;
    expect(map.actions['sc-toggle-profiler']).toBeUndefined();
    down('h');
    up('h');
    down('j');
    up('j');
    expect(toggleActiveViewDrawer).toHaveBeenCalledTimes(1);
    down('F8');
    expect(toggleProfilerWindow).not.toHaveBeenCalled();
    down('F9');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(toggleEnvBall).not.toHaveBeenCalled();
  });

  it("add the app's own debugKeys as a map of their own, warning on a reserved chord", () => {
    const fn = vi.fn();
    dom.config = { debugKeys: [{ id: 'app-key', chord: { key: 'h' }, fn }] };
    registerDefaultDebugKeyBindings();
    expect(getActionMap(APP_DEBUG_KEYS_ACTION_MAP_ID)?.actions['app-key']).toBeDefined();
    expect(vi.mocked(lwarn).mock.calls[0][0]).toContain('"sc-toggle-debug-drawer"');
    down('h');
    up('h');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(toggleActiveViewDrawer).toHaveBeenCalledTimes(1); // both run
  });

  it("are a map per view's list, only the active view's enabled", () => {
    registerDefaultDebugKeyBindings();
    const runtimeMap = getActionMap(getDebugKeysActionMapId('runtime'))!;
    const editorMap = getActionMap(getDebugKeysActionMapId(MATERIAL_EDITOR_VIEW_ID))!;
    expect(runtimeMap.isActive()).toBe(true);
    expect(editorMap.isActive()).toBe(false);
    // The material editor has no debug camera, prod test, camera or scene list keys
    expect(Object.keys(editorMap.actions)).not.toContain('sc-toggle-debug-camera');
    expect(Object.keys(editorMap.actions)).not.toContain('sc-play-prod-test');
    expect(Object.keys(editorMap.actions)).not.toContain('sc-open-scene-selector');

    switchView(MATERIAL_EDITOR_VIEW_ID);
    expect(runtimeMap.isActive()).toBe(false);
    expect(editorMap.isActive()).toBe(true);
    // F1 is the Runtime view's only (the editor keeps the browser's F1 off, see below)
    down('F1');
    up('F1');
    expect(toggleDebugCameraWithToast).not.toHaveBeenCalled();
    // A key both lists have runs once, from the editor's map
    down('h');
    up('h');
    expect(toggleActiveViewDrawer).toHaveBeenCalledTimes(1);

    switchView('runtime');
    expect(runtimeMap.isActive()).toBe(true);
    expect(editorMap.isActive()).toBe(false);
    expect(down('F1').defaultPrevented).toBe(true);
    expect(toggleDebugCameraWithToast).toHaveBeenCalledTimes(1);
  });

  it("run neither view's KEY_UP key when the view switches between its keydown and keyup", () => {
    registerDefaultDebugKeyBindings();
    down('h');
    switchView(MATERIAL_EDITOR_VIEW_ID);
    up('h'); // the editor's map sees a release of a press it never saw
    expect(toggleActiveViewDrawer).not.toHaveBeenCalled();
    down('h');
    switchView('runtime');
    up('h');
    expect(toggleActiveViewDrawer).not.toHaveBeenCalled();
    // The next press and release runs
    down('h');
    up('h');
    expect(toggleActiveViewDrawer).toHaveBeenCalledTimes(1);
  });

  it('warn when an app key binding or action map binds a debug key', () => {
    registerDefaultDebugKeyBindings();
    createKeyBinding({ id: 'app-o', type: 'KEY_DOWN', chord: { key: 'o' }, fn: () => {} });
    deleteKeyBinding('app-o');
    createActionMap({
      id: 'game',
      actions: { inventory: { type: 'BUTTON' } },
      // A gameplay map ignores modifiers: 'i' with any of them
      bindings: { inventory: [{ device: 'KEYBOARD', keys: ['i'] }] },
    });
    const messages = vi.mocked(lwarn).mock.calls.map((c) => c[0]);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toContain('the key binding "app-o"');
    expect(messages[1]).toContain('the action "inventory" of the action map "game"');
  });
});

/** A view's debug key map's action ids */
const getMapKeyIds = (viewId: string) =>
  Object.keys(getActionMap(getDebugKeysActionMapId(viewId))!.actions);

describe('debugKeyBindings', () => {
  it("change a view's list by key id, the other views' lists not", () => {
    dom.config = {
      debugKeyBindings: {
        runtimeView: { keys: [{ id: 'sc-toggle-debug-drawer', chord: { key: 'j' } }] },
        materialEditorView: { keys: [{ id: 'sc-toggle-profiler', enabled: false }] },
      },
    };
    registerDefaultDebugKeyBindings();
    expect(getMapKeyIds('runtime')).toContain('sc-toggle-profiler');
    expect(getMapKeyIds(MATERIAL_EDITOR_VIEW_ID)).not.toContain('sc-toggle-profiler');
    down('j');
    up('j');
    expect(toggleActiveViewDrawer).toHaveBeenCalledTimes(1);
    switchView(MATERIAL_EDITOR_VIEW_ID);
    down('j');
    up('j');
    down('h');
    up('h');
    expect(toggleActiveViewDrawer).toHaveBeenCalledTimes(2); // h in the editor
    expect(getDebugKeyChordLabel('sc-toggle-debug-drawer')).toBe('H'); // the editor's
    expect(getDebugKeyChordLabel('sc-toggle-debug-drawer', 'runtime')).toBe('J');
  });

  it('apply views[viewId] after the named key, and add a key that has a chord and fn', () => {
    const fn = vi.fn();
    dom.config = {
      debugKeyBindings: {
        runtimeView: { keys: [{ id: 'sc-toggle-env-ball', chord: { key: 'F2' } }] },
        views: {
          runtime: {
            keys: [
              { id: 'sc-toggle-env-ball', chord: { key: 'F3' } },
              { id: 'app-key', type: 'KEY_DOWN', chord: { key: 'k' }, fn },
              { id: 'no-fn', chord: { key: 'n' } },
            ],
          },
        },
      },
    };
    registerDefaultDebugKeyBindings();
    down('F3');
    expect(toggleEnvBall).toHaveBeenCalledTimes(1);
    down('k');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(getMapKeyIds('runtime')).not.toContain('no-fn');
    expect(vi.mocked(lwarn).mock.calls[0][0]).toContain(
      '"no-fn" in CONFIG.ts debugKeyBindings.runtimeView or views.runtime'
    );
    // Only the Runtime view's list has the new key
    expect(getMapKeyIds(MATERIAL_EDITOR_VIEW_ID)).not.toContain('app-key');
  });

  it('with replaceDefaults keep only the listed keys, a default id bringing its default', () => {
    const fn = vi.fn();
    dom.config = {
      debugKeyBindings: {
        runtimeView: {
          replaceDefaults: true,
          keys: [
            { id: 'sc-toggle-debug-drawer' },
            { id: 'app-key', type: 'KEY_DOWN', chord: { key: 'k' }, fn },
          ],
        },
      },
    };
    registerDefaultDebugKeyBindings();
    expect(getMapKeyIds('runtime')).toEqual(['sc-toggle-debug-drawer', 'app-key']);
    expect(down('F5').defaultPrevented).toBe(false); // the browser's again
    down('h');
    up('h');
    expect(toggleActiveViewDrawer).toHaveBeenCalledTimes(1);
    // The material editor's list keeps its defaults
    expect(getMapKeyIds(MATERIAL_EDITOR_VIEW_ID)).toContain('sc-toggle-profiler');
  });

  it('apply after the deprecated debugKeys, which change every view list that has the id', () => {
    dom.config = {
      debugKeys: [
        { id: 'sc-toggle-profiler', chord: { key: 'F2' } },
        { id: 'sc-toggle-env-ball', chord: { key: 'F3' } },
      ],
      debugKeyBindings: {
        materialEditorView: { keys: [{ id: 'sc-toggle-env-ball', chord: { key: 'F4' } }] },
      },
    };
    registerDefaultDebugKeyBindings();
    down('F2');
    down('F3');
    expect(toggleProfilerWindow).toHaveBeenCalledTimes(1);
    expect(toggleEnvBall).toHaveBeenCalledTimes(1);
    switchView(MATERIAL_EDITOR_VIEW_ID);
    down('F2');
    down('F3');
    down('F4');
    expect(toggleProfilerWindow).toHaveBeenCalledTimes(2);
    expect(toggleEnvBall).toHaveBeenCalledTimes(2); // F4 only
    // No key of its own: debugKeys' overrides of a default id aren't app keys
    expect(getActionMap(APP_DEBUG_KEYS_ACTION_MAP_ID)).toBeUndefined();
  });

  it("keep the browser's F1 and F5 off in the material editor", () => {
    registerDefaultDebugKeyBindings();
    switchView(MATERIAL_EDITOR_VIEW_ID);
    expect(down('F1').defaultPrevented).toBe(true);
    expect(down('F5').defaultPrevented).toBe(true);
    expect(toggleDebugCameraWithToast).not.toHaveBeenCalled();
  });
});

describe("a view's own debug keys (ViewDef.debugKeys)", () => {
  it('are a map made on its first switch, enabled only while it is active', () => {
    const fn = vi.fn();
    registerDefaultDebugKeyBindings();
    // Registered after the boot's maps, as a feature's view would be
    views.defs = [
      {
        id: 'terrainEditor',
        debugKeys: [{ id: 'tool-a', type: 'KEY_DOWN', chord: { key: 'h' }, fn }],
      },
    ];
    expect(getActionMap(getDebugKeysActionMapId('terrainEditor'))).toBeUndefined();
    switchView('terrainEditor');
    const map = getActionMap(getDebugKeysActionMapId('terrainEditor'))!;
    expect(map.isActive()).toBe(true);
    expect(getActionMap(getDebugKeysActionMapId('runtime'))!.isActive()).toBe(false);
    down('h');
    up('h');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(toggleActiveViewDrawer).not.toHaveBeenCalled(); // h is the view's own here
    // Its map shares the Runtime view's chords without a warning
    expect(lwarn).not.toHaveBeenCalled();
    switchView('runtime');
    expect(map.isActive()).toBe(false);
    down('h');
    up('h');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(toggleActiveViewDrawer).toHaveBeenCalledTimes(1);
  });

  it('take debugKeyBindings.views[id], and are made again for a view registered anew', () => {
    const fnA = vi.fn();
    const fnB = vi.fn();
    dom.config = {
      debugKeyBindings: {
        views: { terrainEditor: { keys: [{ id: 'tool', chord: { key: 'k' } }] } },
      },
    };
    registerDefaultDebugKeyBindings();
    views.defs = [
      {
        id: 'terrainEditor',
        debugKeys: [{ id: 'tool', type: 'KEY_DOWN', chord: { key: 'j' }, fn: fnA }],
      },
    ];
    switchView('terrainEditor');
    down('j');
    down('k');
    expect(fnA).toHaveBeenCalledTimes(1);
    expect(getDebugKeyChordLabel('tool')).toBe('K');
    expect(getDebugKeyChordLabel('tool', 'runtime')).toBe('');
    switchView('runtime');
    views.defs = [
      {
        id: 'terrainEditor',
        debugKeys: [{ id: 'tool', type: 'KEY_DOWN', chord: { key: 'j' }, fn: fnB }],
      },
    ];
    switchView('terrainEditor');
    down('k');
    expect(fnA).toHaveBeenCalledTimes(1);
    expect(fnB).toHaveBeenCalledTimes(1);
  });

  it("read the chord labels of a view's own list", () => {
    dom.config = {
      debugKeyBindings: {
        materialEditorView: { keys: [{ id: 'sc-toggle-profiler', chord: { key: 'F2' } }] },
      },
    };
    registerDefaultDebugKeyBindings();
    expect(getDebugKeyChordLabel('sc-toggle-profiler')).toBe('F8');
    expect(getDebugKeyChordLabel('sc-toggle-profiler', MATERIAL_EDITOR_VIEW_ID)).toBe('F2');
    switchView(MATERIAL_EDITOR_VIEW_ID);
    expect(getDebugKeyChordLabel('sc-toggle-profiler')).toBe('F2');
    // A key of the Runtime view's only: none in the editor
    expect(getDebugKeyChordLabel('sc-toggle-debug-camera')).toBe('');
    // A prod test key from the prod test list
    expect(getDebugKeyChordLabel('sc-prod-test-stop')).toBe('F5');
  });
});

describe('the production test mode keys', () => {
  it('take debugKeyBindings.prodTest, not the deprecated debugKeys', () => {
    dom.config = {
      debugKeys: [{ id: 'sc-prod-test-toggle-main-loop', enabled: false }],
      debugKeyBindings: {
        prodTest: { keys: [{ id: 'sc-prod-test-toggle-profiler', chord: { key: 'F9' } }] },
      },
    };
    registerDefaultProdTestKeyBindings();
    const ids = Object.keys(getActionMap(PROD_TEST_KEYS_ACTION_MAP_ID)!.actions);
    expect(ids).toContain('sc-prod-test-toggle-main-loop');
    down('F8');
    expect(toggleProfilerWindow).not.toHaveBeenCalled();
    down('F9');
    expect(toggleProfilerWindow).toHaveBeenCalledTimes(1);
  });

  it('give way to an app key binding or action map of the same key', () => {
    registerDefaultProdTestKeyBindings();
    down('Shift');
    down('F7');
    up('F7');
    expect(toggleMainPlay).toHaveBeenCalledTimes(1);

    const appFn = vi.fn();
    createKeyBinding({
      id: 'app-shift-f7',
      type: 'KEY_DOWN',
      chord: { key: 'F7', shift: true },
      fn: appFn,
    });
    down('F7');
    up('F7');
    up('Shift');
    expect(appFn).toHaveBeenCalledTimes(1);
    expect(toggleMainPlay).toHaveBeenCalledTimes(1);
    deleteKeyBinding('app-shift-f7');

    createActionMap({
      id: 'game',
      actions: { pause: { type: 'BUTTON' } },
      bindings: { pause: [{ device: 'KEYBOARD', keys: ['F7'] }] },
    });
    down('F7');
    expect(toggleAppPlay).not.toHaveBeenCalled();
  });
});
