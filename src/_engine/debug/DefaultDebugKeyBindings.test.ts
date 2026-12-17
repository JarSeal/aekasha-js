import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lwarn } from '../utils/Logger';
import { initEnvironment, type AppConfig } from '../kernel/config/Config';
import { createActionMap, getActionMap, getActionMaps } from '../kernel/input/Actions';
import { createKeyBinding, deleteKeyBinding } from '../kernel/input/KeyboardInput';
import { toggleAppPlay, toggleMainPlay } from '../kernel/loop/MainLoop';
import { toggleActiveViewDrawer, toggleViewPlay } from '../kernel/render/Views';
import { cycleDebugKeyShortcutsDialog, toggleEnvBall } from './DebugTools';
import {
  APP_DEBUG_KEYS_ACTION_MAP_ID,
  createEditorViewDebugKeys,
  getConfiguredViewDebugKeyList,
  getDebugKeyChordLabel,
  getDebugKeysActionMapId,
  getDefaultDebugKeyBindings,
  PROD_TEST_KEYS_ACTION_MAP_ID,
  registerDefaultDebugKeyBindings,
  registerDefaultProdTestKeyBindings,
  type DebugKeyListEntry,
} from './DefaultDebugKeyBindings';
import { MATERIAL_EDITOR_VIEW_ID } from './MaterialEditor';
import { toggleDebugCameraWithToast } from './OnScreenTools';
import { toggleProfilerWindow } from './Profiler';
import { redoLastAction, undoLastAction } from './UndoRedo';
import { saveScene } from './SaveData';
import { isInSnapshotWindow, runSnapshotKey } from './Snapshot';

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
  defs: [] as { id: string; debugKeys?: DebugKeyListEntry[] }[],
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
  cycleDebugKeyShortcutsDialog: vi.fn(),
  toggleAxesGizmo: vi.fn(),
  toggleEnvBall: vi.fn(),
  toggleOnScreenToolsDisabled: vi.fn(),
}));
vi.mock(import('./Profiler'), () => ({ toggleProfilerWindow: vi.fn() }));
vi.mock(import('./UndoRedo'), () => ({ undoLastAction: vi.fn(), redoLastAction: vi.fn() }));
vi.mock(import('./SaveData'), () => ({ saveScene: vi.fn() }));
vi.mock(import('./Snapshot'), () => ({
  runSnapshotKey: vi.fn(),
  isInSnapshotWindow: vi.fn(() => false),
}));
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

  it('open the snapshot window or take one on Ctrl+Enter and ⌘Enter, once per press, in both views', () => {
    registerDefaultDebugKeyBindings();
    down('Control');
    expect(down('Enter', { ctrl: true }).defaultPrevented).toBe(true);
    down('Enter', { ctrl: true, repeat: true });
    up('Enter');
    up('Control');
    expect(runSnapshotKey).toHaveBeenCalledTimes(1);
    down('Meta');
    down('Enter', { meta: true });
    up('Enter');
    up('Meta');
    expect(runSnapshotKey).toHaveBeenCalledTimes(2);
    for (const viewId of ['runtime', MATERIAL_EDITOR_VIEW_ID]) {
      expect(getConfiguredViewDebugKeyList(viewId).keys.map((k) => k.id)).toContain('sc-snapshot');
    }
  });

  it('leave Ctrl+Enter to a text field outside the snapshot window; in it, blur the field first', () => {
    registerDefaultDebugKeyBindings();
    const field = { matches: () => true, blur: vi.fn() };
    vi.stubGlobal('document', { activeElement: field });
    try {
      // The kit's multiline write chord: the field's (its default is left to it by the map's
      // editable target rule, Actions.ts, which this test's window target can't show)
      down('Control');
      down('Enter', { ctrl: true });
      up('Enter');
      expect(field.blur).not.toHaveBeenCalled();
      expect(runSnapshotKey).not.toHaveBeenCalled();
      // In the window: the typed value is written (the blur), then the snapshot
      vi.mocked(isInSnapshotWindow).mockReturnValue(true);
      field.blur.mockImplementation(() => expect(runSnapshotKey).not.toHaveBeenCalled());
      expect(down('Enter', { ctrl: true }).defaultPrevented).toBe(true);
      expect(field.blur).toHaveBeenCalledTimes(1);
      expect(runSnapshotKey).toHaveBeenCalledTimes(1);
    } finally {
      vi.stubGlobal('document', { activeElement: null });
      vi.mocked(isInSnapshotWindow).mockReturnValue(false);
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
      listed: false,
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

  // p770 D11
  it("have one shortcuts dialog key, I, in both views: u's key is gone", () => {
    registerDefaultDebugKeyBindings();
    for (const viewId of ['runtime', MATERIAL_EDITOR_VIEW_ID]) {
      switchView(viewId);
      down('i');
      up('i');
      down('u');
      up('u');
    }
    expect(cycleDebugKeyShortcutsDialog).toHaveBeenCalledTimes(2);
    const map = getActionMap(getDebugKeysActionMapId('runtime'))!;
    expect(map.actions['sc-open-key-shortcuts']).toBeDefined();
    expect(map.actions['sc-open-app-key-shortcuts']).toBeUndefined();
    expect(map.actions['sc-open-engine-key-shortcuts']).toBeUndefined();
  });

  it('apply the old I key id to the new one and skip the removed u key, warning for each', () => {
    dom.config = {
      debugKeys: [{ id: 'sc-open-engine-key-shortcuts', chord: { key: 'k' } }],
      debugKeyBindings: {
        materialEditorView: {
          keys: [
            { id: 'sc-open-engine-key-shortcuts', chord: { key: 'o' } },
            { id: 'sc-open-app-key-shortcuts', chord: { key: 'y' } },
          ],
        },
      },
    };
    registerDefaultDebugKeyBindings();
    const messages = vi.mocked(lwarn).mock.calls.map((c) => c[0]);
    expect(messages).toEqual([
      expect.stringContaining(
        'debugKeyBindings.materialEditorView or views.materialEditor is now "sc-open-key-shortcuts"'
      ),
      expect.stringContaining('"sc-open-app-key-shortcuts" in CONFIG.ts debugKeyBindings.'),
      expect.stringContaining('debugKeys is now "sc-open-key-shortcuts"'),
    ]);
    expect(messages[1]).toContain("cycles the key shortcuts dialog's tabs");
    // Not an app key of its own, and every view's I moved
    expect(getActionMap(APP_DEBUG_KEYS_ACTION_MAP_ID)).toBeUndefined();
    expect(getDebugKeyChordLabel('sc-open-key-shortcuts', 'runtime')).toBe('K');
    expect(getDebugKeyChordLabel('sc-open-key-shortcuts', MATERIAL_EDITOR_VIEW_ID)).toBe('O');
    switchView(MATERIAL_EDITOR_VIEW_ID);
    down('y');
    up('y');
    down('o');
    up('o');
    expect(cycleDebugKeyShortcutsDialog).toHaveBeenCalledTimes(1);
  });

  it("keep the browser's F1 and F5 off in the material editor", () => {
    registerDefaultDebugKeyBindings();
    switchView(MATERIAL_EDITOR_VIEW_ID);
    expect(down('F1').defaultPrevented).toBe(true);
    expect(down('F5').defaultPrevented).toBe(true);
    expect(toggleDebugCameraWithToast).not.toHaveBeenCalled();
  });
});

// p383 V10
describe('createEditorViewDebugKeys', () => {
  it("is the material editor's list, with the view's title as where its camera hints work", () => {
    const { keys, groups, hints } = getDefaultDebugKeyBindings(MATERIAL_EDITOR_VIEW_ID).debug;
    const list = createEditorViewDebugKeys('Other editor');
    expect(list.map(({ id }) => id)).toEqual([...groups, ...keys, ...hints].map(({ id }) => id));
    const getContext = (entries: readonly object[]) =>
      entries.find((e) => 'id' in e && e.id === 'aek-hint-camera-orbit');
    expect(getContext(list)).toMatchObject({ context: 'Other editor' });
    expect(getContext(hints)).toMatchObject({ context: 'Material editor' });
  });

  it("is an editor view's own list, its keys after the shared ones, without a warning", () => {
    const fn = vi.fn();
    registerDefaultDebugKeyBindings();
    views.defs = [
      {
        id: 'otherEditor',
        debugKeys: [
          ...createEditorViewDebugKeys('Other editor'),
          { id: 'tool-a', type: 'KEY_DOWN', chord: { key: 'a' }, fn },
        ],
      },
    ];
    switchView('otherEditor');
    down('h');
    up('h');
    down('a');
    up('a');
    expect(toggleActiveViewDrawer).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(down('F1').defaultPrevented).toBe(true);
    up('F1');
    expect(toggleDebugCameraWithToast).not.toHaveBeenCalled();
    expect(lwarn).not.toHaveBeenCalled();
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

// p770 D10
describe('groups and hints in the lists', () => {
  it("give each view's map its list's groups, and each key's action its group", () => {
    registerDefaultDebugKeyBindings();
    const map = getActionMap(getDebugKeysActionMapId('runtime'))!;
    const groupIds = map.getGroups().map((g) => g.id);
    expect(groupIds).toEqual(expect.arrayContaining(['aek:debugger', 'aek:camera', 'aek:pointer']));
    expect(map.actions['sc-toggle-debug-camera'].groupId).toBe('aek:camera');
    // The hints aren't bindings
    expect(Object.keys(map.actions).some((id) => id.startsWith('aek-hint-'))).toBe(false);
  });

  it('list the pointer hints and keep the internal prevent key in a hidden group', () => {
    const runtime = getDefaultDebugKeyBindings().debug;
    expect(runtime.hints.map((h) => h.id)).toContain('aek-hint-ray-pick');
    expect(runtime.hints.every((h) => h.groupId === 'aek:pointer')).toBe(true);
    const editor = getDefaultDebugKeyBindings(MATERIAL_EDITOR_VIEW_ID).debug;
    const preventKey = editor.keys.find((k) => k.id === 'sc-prevent-runtime-view-f-keys')!;
    expect(editor.groups.find((g) => g.id === preventKey.groupId)?.hidden).toBe(true);
    // No ray tester in the editor
    expect(editor.hints.map((h) => h.id)).not.toContain('aek-hint-ray-pick');
  });

  it('take debugKeyBindings groups by id: a default changed, a new one added, one without a title skipped', () => {
    dom.config = {
      debugKeyBindings: {
        runtimeView: {
          groups: [
            { id: 'aek:camera', collapsed: true },
            { id: 'mine', title: 'Mine', orderNr: 5 },
            { id: 'untitled' },
          ],
          keys: [{ id: 'sc-toggle-env-ball', groupId: 'mine' }],
        },
      },
    };
    registerDefaultDebugKeyBindings();
    const list = getConfiguredViewDebugKeyList('runtime');
    const camera = list.groups.find((g) => g.id === 'aek:camera')!;
    expect([camera.title, camera.collapsed]).toEqual(['Camera', true]);
    expect(list.groups.find((g) => g.id === 'mine')?.title).toBe('Mine');
    expect(list.groups.some((g) => g.id === 'untitled')).toBe(false);
    expect(list.keys.find((k) => k.id === 'sc-toggle-env-ball')?.groupId).toBe('mine');
    expect(vi.mocked(lwarn).mock.calls[0][0]).toContain('group "untitled"');
    const map = getActionMap(getDebugKeysActionMapId('runtime'))!;
    expect(map.actions['sc-toggle-env-ball'].groupId).toBe('mine');
    expect(map.getGroups().map((g) => g.id)).toContain('mine');
    // replaceDefaults drops keys, never the groups and hints
    dom.config = { debugKeyBindings: { runtimeView: { replaceDefaults: true } } };
    const replaced = getConfiguredViewDebugKeyList('runtime');
    expect(replaced.keys).toEqual([]);
    expect(replaced.groups.length).toBeGreaterThan(0);
    expect(replaced.hints.length).toBeGreaterThan(0);
  });

  it("take a view's own groups and hints, warning for a group defined twice differently", () => {
    const fn = vi.fn();
    registerDefaultDebugKeyBindings();
    views.defs = [
      {
        id: 'terrainEditor',
        debugKeys: [
          { type: 'GROUP', id: 'brush', title: 'Brush' },
          { id: 'grow', groupId: 'brush', type: 'KEY_DOWN', chord: { key: ']' }, fn },
          { type: 'HINT', id: 'paint', groupId: 'brush', input: { text: 'Drag' }, name: 'Paint' },
          { type: 'GROUP', id: 'brush', title: 'Brushes' },
        ],
      },
    ];
    switchView('terrainEditor');
    const map = getActionMap(getDebugKeysActionMapId('terrainEditor'))!;
    expect(Object.keys(map.actions)).toEqual(['grow']);
    expect(map.getGroups()).toEqual([{ id: 'brush', title: 'Brush' }]);
    expect(vi.mocked(lwarn).mock.calls[0][0]).toContain('"brush" in view "terrainEditor"');
    expect(getConfiguredViewDebugKeyList('terrainEditor').hints.map((h) => h.id)).toEqual([
      'paint',
    ]);
    down(']');
    expect(fn).toHaveBeenCalledTimes(1);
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
