// The engine's debug keys (p610 Phase 5): action maps in the DEBUG context, so they run while the
// loop is paused (event callbacks) and stop during a scene load. A map per view's key list (p770
// D8), only the active view's enabled. Their definitions stay key-binding data (KeyUpDownBinding),
// so AppConfig.debugKeys keeps its shape: a KEY_DOWN key runs at its action's press, a KEY_UP key
// at its release, each only for its own key's event (see runDebugKey).
import { addDebugToast } from './DebuggerGUI';
import {
  playInProdTestMode,
  stopProdTestMode,
  toggleDebugCameraWithToast,
  toggleOnScreenDropDown,
  updateOnScreenTools,
} from './OnScreenTools';
import {
  openDebugKeyShortcutsDialog,
  toggleAxesGizmo,
  toggleEnvBall,
  toggleOnScreenToolsDisabled,
} from './DebugTools';
import { toggleProfilerWindow } from './Profiler';
import { redoLastAction, undoLastAction } from './UndoRedo';
import { saveScene, saveSpecific } from './SaveData';
import { lwarn } from '../utils/Logger';
import { getConfig } from '../kernel/config/Config';
import { getReadOnlyLoopState, toggleAppPlay, toggleMainPlay } from '../kernel/loop/MainLoop';
import { getCurrentSceneId } from '../kernel/scene/Scene';
import { getSvgIcon } from '../ui/core/icons/SvgIcon';
import {
  addViewChangeListener,
  getActiveViewId,
  getViews,
  isViewPlaying,
  RUNTIME_VIEW_ID,
  toggleActiveViewDrawer,
  toggleViewPlay,
} from '../kernel/render/Views';
import { MATERIAL_EDITOR_VIEW_ID } from './MaterialEditor';
import { createActionMap, getActionMap, isKeyEventInActiveMaps } from '../kernel/input/Actions';
import { isDebugCamRuleMet } from '../kernel/input/InputRules';
import type { ActionDef, KeyActionBinding } from '../kernel/input/ActionTypes';
import {
  compileKeyChord,
  doesKeyEventMatchChord,
  getKeyChordLabel,
  isKeyEventTakenByBindings,
  markChordReserved,
  type KeyChord,
  type KeyUpDownBinding,
} from '../kernel/input/KeyboardInput';

/**
 * What every view's debug key map id starts with (`getDebugKeysActionMapId`). The Debug key
 * shortcuts dialog's.
 * @internal
 */
export const DEBUG_KEYS_ACTION_MAP_ID_PREFIX = 'aek:debugKeys:';
/**
 * The id of a view's debug key map (`aek:debugKeys:<viewId>`): the engine's key list of that view,
 * with the CONFIG.ts `debugKeys` overrides applied (debug env), enabled only while the view is
 * active. An action per key, by the key's id. The debug keys' and the Debug key shortcuts dialog's.
 * @internal
 */
export const getDebugKeysActionMapId = (viewId: string) =>
  `${DEBUG_KEYS_ACTION_MAP_ID_PREFIX}${viewId}`;
/**
 * The action map of the CONFIG.ts `debugKeys` that add a key (debug env, made only when there
 * are some). The debug keys' and the Debug key shortcuts dialog's.
 * @internal
 */
export const APP_DEBUG_KEYS_ACTION_MAP_ID = 'aek:appDebugKeys';
/**
 * The action map of the production test mode keys (prod test mode). The prod test keys' and the
 * Debug key shortcuts dialog's.
 * @internal
 */
export const PROD_TEST_KEYS_ACTION_MAP_ID = 'aek:prodTestKeys';

/**
 * An `AppConfig.debugKeys` entry (CONFIG.ts). Reusing a default debug key's id overrides that
 * default in every view's list that has it — only the given fields change (e.g. just `chord`), and
 * `enabled: false` removes it. Any other id adds a debug-only key to every view, which needs
 * `chord` and `fn` (`type` defaults to 'KEY_UP'). `fn` runs at the key's own keydown (`KEY_DOWN`)
 * or keyup (`KEY_UP`), not for a key-repeat.
 * @deprecated Use {@link DebugKeyListEntryConfig} in `AppConfig.debugKeyBindings`, a list per
 * view. Removed in engine 7.0.0.
 */
export type DebugKeyBindingConfig = Partial<Omit<KeyUpDownBinding, 'id'>> & { id: string };

// p770 D9
/**
 * A key of a debug key list ({@link DebugKeyListConfig}). A default key's id changes only the
 * fields it gives (eg. just `chord`), and `enabled: false` removes the key. Any other id adds a
 * key to the list, which needs `chord` and `fn` (`type` defaults to 'KEY_UP'). `fn` runs at the
 * key's own keydown (`KEY_DOWN`) or keyup (`KEY_UP`), not for a key-repeat, and only while the
 * list's view is active.
 */
export type DebugKeyListEntryConfig = Partial<Omit<KeyUpDownBinding, 'id'>> & { id: string };

/**
 * One debug key list's configuration in `AppConfig.debugKeyBindings`: the engine's default keys
 * of a view (or of production test mode) changed by id, or replaced.
 */
export type DebugKeyListConfig = {
  /** Drops the list's default keys, so only `keys` exist: an entry with a default key's id
   * brings that key (with the fields it gives changed), any other id adds a key. Default false. */
  replaceDefaults?: boolean;
  /** The list's keys changed, removed (`enabled: false`) or added, by id. */
  keys?: DebugKeyListEntryConfig[];
};

/**
 * `AppConfig.debugKeyBindings`: the engine's debug key lists, one per view (only the active
 * view's keys run) and one for production test mode, each changed by id or replaced. Applied
 * after the deprecated `AppConfig.debugKeys`.
 * @example
 * ```ts
 * import type { AppConfig } from 'aekasha';
 *
 * const config: AppConfig = {
 *   debugKeyBindings: {
 *     // The debug drawer on j in the Runtime view
 *     runtimeView: { keys: [{ id: 'sc-toggle-debug-drawer', chord: { key: 'j' } }] },
 *     // No profiler key in the material editor
 *     materialEditorView: { keys: [{ id: 'sc-toggle-profiler', enabled: false }] },
 *     // Production test mode stops on Shift+F5
 *     prodTest: { keys: [{ id: 'sc-prod-test-stop', chord: { key: 'F5', shift: true } }] },
 *   },
 * };
 * ```
 */
export type DebugKeyBindingsConfig = {
  /** The Runtime view's keys (debug env). */
  runtimeView?: DebugKeyListConfig;
  /** The material editor view's keys (debug env). */
  materialEditorView?: DebugKeyListConfig;
  /** The production test mode keys. */
  prodTest?: DebugKeyListConfig;
  /** Any view's keys by its view id, applied after `runtimeView` and `materialEditorView` for
   * those views. */
  views?: { [viewId: string]: DebugKeyListConfig };
};

/** Whether keyboard focus is in a text field, where a letter key is typing, not a shortcut. */
const isTypingInField = () =>
  document.activeElement?.matches(
    'input, textarea, select, [contenteditable=""], [contenteditable="true"]'
  ) ?? false;

/** A loop shortcut's toast: the pause icon when the loop stopped, the play icon when it plays. */
const showLoopToast = (title: string, isPlaying: boolean) =>
  addDebugToast({ title, icon: getSvgIcon(isPlaying ? 'playFill' : 'pause') });

/** The pressed chord as readable text (eg. 'Shift+§'), or undefined for keys with no readable
 * name (dead keys etc.). Read from the event, so it's right for a rebound key and for layouts
 * where the key is shifted. */
const getPressedChordHint = (e: KeyboardEvent) => {
  if (e.key === 'Dead' || e.key === 'Unidentified') return undefined;
  const key = e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  const modifiers = [
    e.ctrlKey && 'Ctrl',
    e.altKey && 'Alt',
    e.shiftKey && 'Shift',
    e.metaKey && 'Meta',
  ].filter(Boolean);
  return [...modifiers, key].join('+');
};

/**
 * The sub category a default debug key is listed under (the Debug key shortcuts dialog). The Debug
 * key shortcuts dialog's.
 * @internal
 */
export type DebugKeyCategory = 'DEBUGGER' | 'CAMERA' | 'LOOPS_AND_MODES' | 'VIEWPORT' | 'PROD_TEST';

/**
 * An engine default key binding with its listing category. The Debug key shortcuts dialog's.
 * @internal
 */
export type DefaultDebugKeyBinding = KeyUpDownBinding & { category: DebugKeyCategory };

// p770 D8: a key list per view. The keys two lists share are one definition each, and each list
// names every key it has, so a list alone says what its view's keys are.
const TOGGLE_DRAWER_KEY: DefaultDebugKeyBinding = {
  id: 'sc-toggle-debug-drawer',
  category: 'DEBUGGER',
  type: 'KEY_UP',
  chord: { key: 'h' },
  name: 'Toggle debug drawer (an editor view: its own drawer)',
  fn: () => {
    if (!isTypingInField()) toggleActiveViewDrawer();
  },
};

const OPEN_APP_SHORTCUTS_KEY: DefaultDebugKeyBinding = {
  id: 'sc-open-app-key-shortcuts',
  category: 'DEBUGGER',
  type: 'KEY_UP',
  chord: { key: 'u' },
  name: 'Open app key shortcuts (current scene)',
  fn: () => {
    if (!isTypingInField()) openDebugKeyShortcutsDialog('APP');
  },
};

const OPEN_ENGINE_SHORTCUTS_KEY: DefaultDebugKeyBinding = {
  id: 'sc-open-engine-key-shortcuts',
  category: 'DEBUGGER',
  type: 'KEY_UP',
  chord: { key: 'i' },
  name: 'Open Aekasha key shortcuts',
  fn: () => {
    if (!isTypingInField()) openDebugKeyShortcutsDialog('AEKASHA');
  },
};

const TOGGLE_DEBUG_CAMERA_KEY: DefaultDebugKeyBinding = {
  id: 'sc-toggle-debug-camera',
  category: 'CAMERA',
  type: 'KEY_DOWN', // keydown, so preventDefault can stop the browser's own F1 (help) action
  chord: { key: 'F1' },
  name: 'Toggle debug camera',
  fn: (e) => {
    e.preventDefault();
    if (e.repeat || isTypingInField()) return;
    toggleDebugCameraWithToast();
  },
};

// The F keys are keydown, so preventDefault can stop the browser's own action (F5 reload,
// F7 caret browsing, F10 menu bar). A chord's modifiers match exactly, so eg. Ctrl+F5 and
// Shift+F5 still reload. F6 / Shift+F6 are the UI kit's window cycle keys (p803 D8), so the main
// loop is Shift+F7.
const PLAY_PROD_TEST_KEY: DefaultDebugKeyBinding = {
  id: 'sc-play-prod-test',
  category: 'LOOPS_AND_MODES',
  type: 'KEY_DOWN',
  chord: { key: 'F5' },
  name: 'Play in production test mode',
  fn: (e) => {
    e.preventDefault();
    if (e.repeat || isTypingInField()) return;
    playInProdTestMode();
  },
};

const TOGGLE_MAIN_LOOP_KEY: DefaultDebugKeyBinding = {
  id: 'sc-toggle-main-loop',
  category: 'LOOPS_AND_MODES',
  type: 'KEY_DOWN',
  chord: { key: 'F7', shift: true },
  name: 'Toggle main loop',
  fn: (e) => {
    e.preventDefault();
    if (e.repeat || isTypingInField()) return;
    toggleMainPlay();
    updateOnScreenTools('PLAY');
    const isPlaying = getReadOnlyLoopState().masterPlay;
    showLoopToast(isPlaying ? 'Main loop playing' : 'Main loop stopped', isPlaying);
  },
};

/** The on-screen pause button's key: it pauses the active view (`toggleViewPlay`), the app loop
 * in the Runtime view. `target` names it in the toast. */
const createViewPauseKey = (name: string, target: string): DefaultDebugKeyBinding => ({
  id: 'sc-toggle-app-pause',
  category: 'LOOPS_AND_MODES',
  type: 'KEY_DOWN',
  chord: { key: 'F7' },
  name,
  fn: (e) => {
    e.preventDefault();
    if (e.repeat || isTypingInField()) return;
    toggleViewPlay();
    updateOnScreenTools('PLAY');
    const isPlaying = isViewPlaying();
    showLoopToast(`${target} ${isPlaying ? 'playing' : 'paused'}`, isPlaying);
  },
});

const TOGGLE_PROFILER_KEY: DefaultDebugKeyBinding = {
  id: 'sc-toggle-profiler',
  category: 'DEBUGGER',
  type: 'KEY_DOWN',
  chord: { key: 'F8' },
  name: 'Open / close the profiler window',
  fn: (e) => {
    e.preventDefault();
    if (e.repeat || isTypingInField()) return;
    toggleProfilerWindow();
  },
};

const TOGGLE_ENV_BALL_KEY: DefaultDebugKeyBinding = {
  id: 'sc-toggle-env-ball',
  category: 'VIEWPORT',
  type: 'KEY_DOWN',
  chord: { key: 'F9' },
  name: 'Toggle environment ball',
  fn: (e) => {
    e.preventDefault();
    if (e.repeat || isTypingInField()) return;
    toggleEnvBall();
  },
};

const TOGGLE_AXES_GIZMO_KEY: DefaultDebugKeyBinding = {
  id: 'sc-toggle-axes-gizmo',
  category: 'VIEWPORT',
  type: 'KEY_DOWN',
  chord: { key: 'F10' },
  name: 'Toggle axes gizmo',
  fn: (e) => {
    e.preventDefault();
    if (e.repeat || isTypingInField()) return;
    toggleAxesGizmo();
  },
};

const OPEN_CAMERA_SELECTOR_KEY: DefaultDebugKeyBinding = {
  id: 'sc-open-camera-selector',
  category: 'VIEWPORT',
  type: 'KEY_DOWN',
  chord: { key: 'o' },
  name: 'Open / close the on-screen camera list',
  fn: (e) => {
    if (e.repeat || isTypingInField()) return;
    toggleOnScreenDropDown('CAMERA');
  },
};

const OPEN_SCENE_SELECTOR_KEY: DefaultDebugKeyBinding = {
  id: 'sc-open-scene-selector',
  category: 'VIEWPORT',
  type: 'KEY_DOWN',
  chord: { key: 'p' },
  name: 'Open / close the on-screen scene list',
  fn: (e) => {
    if (e.repeat || isTypingInField()) return;
    toggleOnScreenDropDown('SCENE');
  },
};

const TOGGLE_ON_SCREEN_TOOLS_KEY: DefaultDebugKeyBinding = {
  id: 'sc-toggle-on-screen-tools',
  category: 'VIEWPORT',
  // keydown: where § is a shifted key (eg. German layout: Shift+3), releasing Shift first
  // would make the keyup's key '3'. ignoreModifiers, so the shifted § matches too. No § key on
  // US ANSI keyboards: rebind it with AppConfig.debugKeys.
  type: 'KEY_DOWN',
  chord: { key: '§' },
  ignoreModifiers: true,
  name: 'Toggle on-screen tools click-through',
  fn: (e) => {
    if (e.repeat || isTypingInField()) return;
    toggleOnScreenToolsDisabled(getPressedChordHint(e));
  },
};

// Undo/redo are keydown: macOS browsers fire no keyup for other keys while ⌘ is held, and
// preventDefault stops the browser's own undo. In a text field they do nothing (no
// preventDefault either), so the field's native undo still works.
const UNDO_KEY: DefaultDebugKeyBinding = {
  id: 'sc-undo',
  category: 'DEBUGGER',
  type: 'KEY_DOWN',
  chord: [
    { key: 'z', ctrl: true },
    { key: 'z', meta: true },
  ],
  name: 'Undo debugger action',
  fn: (e) => {
    if (isTypingInField()) return;
    e.preventDefault();
    if (!e.repeat) undoLastAction();
  },
};

const REDO_KEY: DefaultDebugKeyBinding = {
  id: 'sc-redo',
  category: 'DEBUGGER',
  type: 'KEY_DOWN',
  chord: [
    { key: 'z', ctrl: true, shift: true },
    { key: 'z', meta: true, shift: true },
  ],
  name: 'Redo debugger action',
  fn: (e) => {
    if (isTypingInField()) return;
    e.preventDefault();
    if (!e.repeat) redoLastAction();
  },
};

// Keydown, as undo / redo, and always prevented: the browser's "Save page as" is never wanted,
// in a text field neither. A field loses the focus first, so a typed value is written (the
// kit's fields write on a blur) before the save collects the changes (p355 §2.2).
const SAVE_SCENE_KEY: DefaultDebugKeyBinding = {
  id: 'sc-save-scene',
  category: 'DEBUGGER',
  type: 'KEY_DOWN',
  chord: [
    { key: 's', ctrl: true },
    { key: 's', meta: true },
  ],
  name: 'Save scene (the Æ menu)',
  fn: (e) => {
    e.preventDefault();
    if (e.repeat) return;
    if (isTypingInField()) (document.activeElement as HTMLElement).blur();
    saveScene();
  },
};

// As Save scene: the dialog lists the changes as they are once a typed value is written
const SAVE_SPECIFIC_KEY: DefaultDebugKeyBinding = {
  id: 'sc-save-specific',
  category: 'DEBUGGER',
  type: 'KEY_DOWN',
  chord: [
    { key: 's', ctrl: true, shift: true },
    { key: 's', meta: true, shift: true },
  ],
  name: 'Save specific data… (the Æ menu)',
  fn: (e) => {
    e.preventDefault();
    if (e.repeat) return;
    if (isTypingInField()) (document.activeElement as HTMLElement).blur();
    saveSpecific();
  },
};

// F1 and F5 are the Runtime view's keys (the debug camera, prod test mode). In an editor view
// their browser actions (help, reload) stay off, as before the lists per view: a key of its own
const PREVENT_RUNTIME_F_KEYS_KEY: DefaultDebugKeyBinding = {
  id: 'sc-prevent-runtime-view-f-keys',
  category: 'DEBUGGER',
  type: 'KEY_DOWN',
  chord: [{ key: 'F1' }, { key: 'F5' }],
  name: "The browser's F1 (help) and F5 (reload) kept off: the Runtime view's keys",
  fn: (e) => e.preventDefault(),
};

/** The Runtime view's keys. */
const RUNTIME_VIEW_DEBUG_KEY_BINDINGS: DefaultDebugKeyBinding[] = [
  TOGGLE_DRAWER_KEY,
  OPEN_APP_SHORTCUTS_KEY,
  OPEN_ENGINE_SHORTCUTS_KEY,
  TOGGLE_DEBUG_CAMERA_KEY,
  PLAY_PROD_TEST_KEY,
  TOGGLE_MAIN_LOOP_KEY,
  createViewPauseKey('Pause / play app loop', 'App loop'),
  TOGGLE_PROFILER_KEY,
  TOGGLE_ENV_BALL_KEY,
  TOGGLE_AXES_GIZMO_KEY,
  OPEN_CAMERA_SELECTOR_KEY,
  OPEN_SCENE_SELECTOR_KEY,
  TOGGLE_ON_SCREEN_TOOLS_KEY,
  UNDO_KEY,
  REDO_KEY,
  SAVE_SCENE_KEY,
  SAVE_SPECIFIC_KEY,
];

/** The material editor view's keys: no debug camera, prod test button or scene and camera lists
 * there (the view has its own camera, and the switch tools are the Runtime view's). */
const MATERIAL_EDITOR_VIEW_DEBUG_KEY_BINDINGS: DefaultDebugKeyBinding[] = [
  TOGGLE_DRAWER_KEY,
  OPEN_ENGINE_SHORTCUTS_KEY,
  TOGGLE_MAIN_LOOP_KEY,
  createViewPauseKey('Pause / play the view', 'View'),
  TOGGLE_PROFILER_KEY,
  TOGGLE_ENV_BALL_KEY,
  TOGGLE_AXES_GIZMO_KEY,
  TOGGLE_ON_SCREEN_TOOLS_KEY,
  UNDO_KEY,
  REDO_KEY,
  SAVE_SCENE_KEY,
  SAVE_SPECIFIC_KEY,
  PREVENT_RUNTIME_F_KEYS_KEY,
];

/** The engine's key list per view id. */
const VIEW_DEBUG_KEY_BINDINGS: { readonly [viewId: string]: readonly DefaultDebugKeyBinding[] } = {
  [RUNTIME_VIEW_ID]: RUNTIME_VIEW_DEBUG_KEY_BINDINGS,
  [MATERIAL_EDITOR_VIEW_ID]: MATERIAL_EDITOR_VIEW_DEBUG_KEY_BINDINGS,
};

const getChordArray = (chord: KeyChord | KeyChord[]) => (Array.isArray(chord) ? chord : [chord]);

/** Runs a debug key for its action's press or release: only for its own key's event of its type
 * (not an edge a modifier made, a blur's release or a replay), then by the binding's own rules. */
const runDebugKey = (mapId: string, key: KeyUpDownBinding, e: Event | null) => {
  if (e?.type !== (key.type === 'KEY_DOWN' ? 'keydown' : 'keyup')) return;
  const keyEvent = e as KeyboardEvent;
  const caseInsensitive = key.caseInsensitive ?? true;
  const ignoreModifiers = !!key.ignoreModifiers;
  // Compiled here: a debug key runs only at its own action's press or release
  const chords = getChordArray(key.chord).map(compileKeyChord);
  if (!chords.some((c) => doesKeyEventMatchChord(keyEvent, c, caseInsensitive, ignoreModifiers))) {
    return;
  }
  if (key.sceneId && key.sceneId !== getCurrentSceneId()) return;
  if (!isDebugCamRuleMet(key.enabledInDebugCam)) return;
  if (
    key.yieldToOtherBindings &&
    (isKeyEventTakenByBindings(keyEvent, key.type) || isKeyEventInActiveMaps(keyEvent, mapId))
  ) {
    return;
  }
  key.fn(keyEvent, performance.now());
};

/** Counts the finished view switches: a KEY_UP key runs only when its map saw the press since the
 * last one (a map enabled mid-key sees the release of a press it never saw, as a release). */
let viewSwitchCount = 0;

/** A `DEBUG` action map of keys: an action per key (its id, name and chords), its fn called by
 * runDebugKey. preventDefault: a bound key's keydown outside a text field, repeats included (F5
 * doesn't reload); the KEY_DOWN fns also prevent their own press in a field. A KEY_UP key runs
 * only for a press its map saw, since the last view switch. */
const createDebugKeyMap = (mapId: string, keys: readonly Readonly<KeyUpDownBinding>[]) => {
  const actions: { [id: string]: ActionDef } = {};
  const bindings: { [id: string]: KeyActionBinding[] } = {};
  for (const key of keys) {
    actions[key.id] = {
      type: 'BUTTON',
      name: key.name,
      description: key.description,
      icons: key.icons,
    };
    bindings[key.id] = [
      {
        device: 'KEYBOARD',
        keys: getChordArray(key.chord),
        ignoreModifiers: !!key.ignoreModifiers,
      },
    ];
  }
  const map = createActionMap({
    id: mapId,
    context: 'DEBUG',
    actions,
    bindings,
    preventDefault: true,
  });
  for (const key of keys) {
    if (key.type === 'KEY_DOWN') {
      map.onPressed(key.id, (e) => runDebugKey(mapId, key, e));
      continue;
    }
    // The view switch count at the press this map saw, -1 for none
    let pressedAtSwitch = -1;
    map.onPressed(key.id, () => {
      pressedAtSwitch = viewSwitchCount;
    });
    map.onReleased(key.id, (e) => {
      const isPressSeen = pressedAtSwitch === viewSwitchCount;
      pressedAtSwitch = -1;
      if (isPressSeen) runDebugKey(mapId, key, e);
    });
  }
};

/** A view's default keys: the engine's list of its view, else its `ViewDef.debugKeys` (none for
 * a view without a list). */
const getViewDefaultKeys = (viewId: string): readonly KeyUpDownBinding[] | undefined =>
  VIEW_DEBUG_KEY_BINDINGS[viewId] ?? getViews().find((view) => view.id === viewId)?.debugKeys;

/** The default keys each view's map was made from, by view id: a view registered anew with
 * another list gets its map made again. */
const viewMapDefaults = new Map<string, readonly KeyUpDownBinding[]>();
/** The Runtime view's keys as bound, whose chords are reserved for every view's map. */
let runtimeKeys: readonly KeyUpDownBinding[] = [];

/** Reserves the Runtime view's chords (app input runs only there): a key binding or action map
 * binding one warns, but no view's own debug key map, since the views share keys. */
const reserveRuntimeChords = () => {
  const viewMapIds = [...viewMapDefaults.keys()].map(getDebugKeysActionMapId);
  for (const key of runtimeKeys) markChordReserved(key.id, key.chord, viewMapIds);
};

/** Makes a view's debug key map from its list as configured, unless it was made from that list
 * already (once per list, so an app's own change of the map stays). */
const ensureViewDebugKeyMap = (viewId: string) => {
  const defaults = getViewDefaultKeys(viewId);
  if (!defaults || viewMapDefaults.get(viewId) === defaults) return;
  viewMapDefaults.set(viewId, defaults);
  const keys = getConfiguredViewKeys(viewId, warnSkippedKey(getViewListName(viewId)));
  if (viewId === RUNTIME_VIEW_ID) runtimeKeys = keys;
  // Before the map: its own chords don't warn against the Runtime view's
  reserveRuntimeChords();
  createDebugKeyMap(getDebugKeysActionMapId(viewId), keys);
};

/** Enables only the active view's debug key map, made first when the view has a list and no map
 * of it yet (a view without a list has none). */
const enableViewDebugKeyMaps = (activeViewId: string) => {
  ensureViewDebugKeyMap(activeViewId);
  for (const viewId of viewMapDefaults.keys()) {
    getActionMap(getDebugKeysActionMapId(viewId))?.setEnabled(viewId === activeViewId);
  }
};

// p770 D9
/** CONFIG.ts' `debugKeyBindings` for a view's list, in the order they apply: the view's named key
 * (`runtimeView`, `materialEditorView`), then `views[viewId]`. */
const getViewListConfigs = (viewId: string): DebugKeyListConfig[] => {
  const config = getConfig().debugKeyBindings;
  if (!config) return [];
  const named =
    viewId === RUNTIME_VIEW_ID
      ? config.runtimeView
      : viewId === MATERIAL_EDITOR_VIEW_ID
        ? config.materialEditorView
        : undefined;
  return [named, config.views?.[viewId]].filter((c): c is DebugKeyListConfig => !!c);
};

/**
 * A key list as configured: its defaults (none with `replaceDefaults`, but those an entry names),
 * each changed by the deprecated `debugKeys`' entry of its id, then by the configs' entries (the
 * later's fields win), a key `enabled: false` removed; then the configs' new keys, in their order.
 * `onSkip` gets the id of a new key without `chord` or `fn`, which is left out.
 */
const resolveDebugKeyList = (
  defaults: readonly KeyUpDownBinding[],
  legacyKeys: readonly DebugKeyListEntryConfig[],
  configs: readonly DebugKeyListConfig[],
  onSkip?: (id: string) => void
): KeyUpDownBinding[] => {
  const isReplaced = configs.some((config) => config.replaceDefaults);
  const entries = new Map<string, DebugKeyListEntryConfig>();
  for (const config of configs) {
    for (const entry of config.keys ?? []) {
      entries.set(entry.id, { ...entries.get(entry.id), ...entry });
    }
  }
  const keys: KeyUpDownBinding[] = [];
  const defaultIds = new Set<string>();
  for (const def of defaults) {
    defaultIds.add(def.id);
    if (isReplaced && !entries.has(def.id)) continue;
    // The first debugKeys entry of the id, as before the lists
    const legacy = legacyKeys.find((k) => k.id === def.id);
    const key: KeyUpDownBinding = { ...def, ...legacy, ...entries.get(def.id) };
    if (key.enabled !== false) keys.push(key);
  }
  for (const entry of entries.values()) {
    if (defaultIds.has(entry.id) || entry.enabled === false) continue;
    const { chord, fn } = entry;
    if (!chord || !fn) {
      onSkip?.(entry.id);
      continue;
    }
    keys.push({ ...entry, type: entry.type ?? 'KEY_UP', chord, fn });
  }
  return keys;
};

/** A view's key list as configured (none for a view without one). */
const getConfiguredViewKeys = (viewId: string, onSkip?: (id: string) => void) => {
  const defaults = getViewDefaultKeys(viewId);
  if (!defaults) return [];
  const legacyKeys = getConfig().debugKeys ?? [];
  return resolveDebugKeyList(defaults, legacyKeys, getViewListConfigs(viewId), onSkip);
};

/** The production test mode keys as configured (`debugKeys` never reached them). */
const getConfiguredProdTestKeys = (onSkip?: (id: string) => void) => {
  const config = getConfig().debugKeyBindings?.prodTest;
  return resolveDebugKeyList(DEFAULT_PROD_TEST_KEY_BINDINGS, [], config ? [config] : [], onSkip);
};

/**
 * A view's debug key as CONFIG.ts configures it (`debugKeyBindings`, the deprecated
 * `debugKeys`), undefined when it removed it or the view's list has no such key. The Debug key
 * shortcuts dialog's.
 * @internal
 */
export const getConfiguredViewDebugKey = (viewId: string, id: string) =>
  getConfiguredViewKeys(viewId).find((key) => key.id === id);

/**
 * A production test mode key as CONFIG.ts configures it (`debugKeyBindings.prodTest`), undefined
 * when it removed it or there's no such key. The Debug key shortcuts dialog's.
 * @internal
 */
export const getConfiguredProdTestKey = (id: string) =>
  getConfiguredProdTestKeys().find((key) => key.id === id);

/** The console warning for a new key without `chord` or `fn`, in the list `listName`. */
const warnSkippedKey = (listName: string) => (id: string) =>
  lwarn(
    `Debug key "${id}" in CONFIG.ts debugKeyBindings.${listName} needs both "chord" and "fn" ` +
      `(only a default key's id can leave them out). Skipped.`
  );

/** A view's list's name in CONFIG.ts' `debugKeyBindings`, for a warning. */
const getViewListName = (viewId: string) =>
  viewId === RUNTIME_VIEW_ID
    ? `runtimeView or views.${viewId}`
    : viewId === MATERIAL_EDITOR_VIEW_ID
      ? `materialEditorView or views.${viewId}`
      : `views.${viewId}`;

/**
 * Creates the engine's debug key maps, one per view's key list (`getDebugKeysActionMapId`), each
 * list as CONFIG.ts configures it (`debugKeyBindings`, after the deprecated `debugKeys`), and the
 * `debugKeys` that add a key as a map of their own (`APP_DEBUG_KEYS_ACTION_MAP_ID`, every view).
 * A view with `ViewDef.debugKeys` gets its map when it's first switched to (again after it was
 * registered anew with another list). Only the active view's map is enabled, switched by a view
 * change listener. Reserves the Runtime view's chords (app input runs only there), so a key
 * binding or an action map binding one of them gets a console warning. Debug environment only.
 * The boot's.
 * @internal
 */
export const registerDefaultDebugKeyBindings = (): void => {
  const { debugKeys = [] } = getConfig();
  const defaultIds = new Set(
    Object.values(VIEW_DEBUG_KEY_BINDINGS).flatMap((list) => list.map((d) => d.id))
  );

  // Made afresh (the boot calls it once; a test again)
  viewMapDefaults.clear();
  for (const viewId of Object.keys(VIEW_DEBUG_KEY_BINDINGS)) ensureViewDebugKeyMap(viewId);
  enableViewDebugKeyMaps(getActiveViewId());
  // For the page's life, as the maps
  addViewChangeListener((viewId) => {
    viewSwitchCount++;
    enableViewDebugKeyMaps(viewId);
  });

  // App debugKeys that don't override a default: their own map, so a reserved chord warns
  const appKeys: KeyUpDownBinding[] = [];
  for (const appKey of debugKeys) {
    if (defaultIds.has(appKey.id) || appKey.enabled === false) continue;
    const { chord, fn } = appKey;
    if (!chord || !fn) {
      lwarn(
        `Debug key "${appKey.id}" in CONFIG.ts debugKeys needs both "chord" and "fn" (only ` +
          `overrides of a default debug key id can leave them out). Skipped.`
      );
      continue;
    }
    appKeys.push({ ...appKey, type: appKey.type ?? 'KEY_UP', chord, fn });
  }
  if (appKeys.length) createDebugKeyMap(APP_DEBUG_KEYS_ACTION_MAP_ID, appKeys);
};

/** Production test mode keys: the on-screen play tools' stop, main loop, app loop pause and
 * profiler buttons. Each gives way to an app key binding or action map of the same key
 * (yieldToOtherBindings). */
const DEFAULT_PROD_TEST_KEY_BINDINGS: DefaultDebugKeyBinding[] = [
  {
    id: 'sc-prod-test-stop',
    category: 'PROD_TEST',
    type: 'KEY_DOWN', // keydown, so preventDefault can stop the browser's reload
    chord: { key: 'F5' },
    name: 'Stop production test mode',
    yieldToOtherBindings: true,
    fn: (e) => {
      e.preventDefault();
      if (e.repeat || isTypingInField()) return;
      stopProdTestMode();
    },
  },
  {
    id: 'sc-prod-test-toggle-main-loop',
    category: 'PROD_TEST',
    type: 'KEY_DOWN',
    chord: { key: 'F7', shift: true },
    name: 'Toggle main loop',
    yieldToOtherBindings: true,
    fn: (e) => {
      e.preventDefault();
      if (e.repeat || isTypingInField()) return;
      toggleMainPlay();
      updateOnScreenTools('PLAY');
    },
  },
  {
    id: 'sc-prod-test-toggle-app-pause',
    category: 'PROD_TEST',
    type: 'KEY_DOWN',
    chord: { key: 'F7' },
    name: 'Pause / play app loop',
    yieldToOtherBindings: true,
    fn: (e) => {
      e.preventDefault();
      if (e.repeat || isTypingInField()) return;
      toggleAppPlay();
      updateOnScreenTools('PLAY');
    },
  },
  {
    id: 'sc-prod-test-toggle-profiler',
    category: 'PROD_TEST',
    type: 'KEY_DOWN',
    chord: { key: 'F8' },
    name: 'Open / close the profiler window (when enabled in production test mode)',
    yieldToOtherBindings: true,
    fn: (e) => {
      e.preventDefault();
      if (e.repeat || isTypingInField()) return;
      toggleProfilerWindow(); // a no-op while the profiler isn't loaded
    },
  },
];

/**
 * Creates the production test mode keys' action map (`PROD_TEST_KEYS_ACTION_MAP_ID`: F5 stop,
 * Shift+F7 main loop, F7 app loop pause, F8 profiler window, no toasts), as CONFIG.ts'
 * `debugKeyBindings.prodTest` configures them. An app key binding or action map of the same key
 * takes over. Production test mode only. The boot's.
 * @internal
 */
export const registerDefaultProdTestKeyBindings = (): void => {
  createDebugKeyMap(
    PROD_TEST_KEYS_ACTION_MAP_ID,
    getConfiguredProdTestKeys(warnSkippedKey('prodTest'))
  );
};

/**
 * The engine's default key bindings as defined (before any CONFIG.ts override), for
 * listing them: `debug` the view's list in the debug environment (none for a view without one),
 * `prodTest` for production test mode. The Debug key shortcuts dialog's.
 * @internal
 * @param viewId the view, the Runtime view by default
 */
export const getDefaultDebugKeyBindings = (
  viewId: string = RUNTIME_VIEW_ID
): {
  debug: readonly Readonly<DefaultDebugKeyBinding>[];
  prodTest: readonly Readonly<DefaultDebugKeyBinding>[];
} => ({ debug: VIEW_DEBUG_KEY_BINDINGS[viewId] ?? [], prodTest: DEFAULT_PROD_TEST_KEY_BINDINGS });

// p806 D6; the tooltips: p806 D7
/**
 * A view's debug key's (or a prod test key's) chord as `getKeyChordLabel` writes it, as CONFIG.ts
 * configures it ('' when the view's list has no such key, or CONFIG.ts removed it). The drawer
 * toggler's key hint and the on-screen tools' tooltips.
 * @internal
 * @param viewId the view whose list is read, the active view by default
 */
export const getDebugKeyChordLabel = (id: string, viewId: string = getActiveViewId()) => {
  const chord = getConfiguredViewDebugKey(viewId, id)?.chord ?? getConfiguredProdTestKey(id)?.chord;
  return chord ? getKeyChordLabel(chord) : '';
};
