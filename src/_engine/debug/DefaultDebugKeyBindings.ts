// The engine's debug keys (p610 Phase 5): action maps in the DEBUG context, so they run while the
// loop is paused (event callbacks) and stop during a scene load. A map per view's key list (p770
// D8), only the active view's enabled. Their definitions stay key-binding data (KeyUpDownBinding),
// so AppConfig.debugKeys keeps its shape: a KEY_DOWN key runs at its action's press, a KEY_UP key
// at its release, each only for its own key's event (see runDebugKey). A list also holds the
// groups its keys are listed under and hints, rows that aren't bindings (p770 D10).
import { addDebugToast } from './DebuggerGUI';
import {
  playInProdTestMode,
  stopProdTestMode,
  toggleDebugCameraWithToast,
  toggleOnScreenDropDown,
  updateOnScreenTools,
} from './OnScreenTools';
import {
  cycleDebugKeyShortcutsDialog,
  toggleAxesGizmo,
  toggleEnvBall,
  toggleOnScreenToolsDisabled,
} from './DebugTools';
import { toggleProfilerWindow } from './Profiler';
import { redoLastAction, undoLastAction } from './UndoRedo';
import { saveScene, saveSpecific } from './SaveData';
import { isInSnapshotWindow, runSnapshotKey } from './Snapshot';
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
  RUNTIME_VIEW_BUTTON,
  RUNTIME_VIEW_ID,
  toggleActiveViewDrawer,
  toggleViewPlay,
  type ViewDef,
} from '../kernel/render/Views';
import { MATERIAL_EDITOR_VIEW_ID } from './MaterialEditor';
import { createActionMap, getActionMap, isKeyEventInActiveMaps } from '../kernel/input/Actions';
import { isDebugCamRuleMet } from '../kernel/input/InputRules';
import type { ActionDef, KeyActionBinding } from '../kernel/input/ActionTypes';
import { addInputGroups } from '../kernel/input/InputGroups';
import type { InputGroupDef } from '../kernel/input/InputSharedTypes';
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
 * active. An action per key, by the key's id. The debug keys' and the key shortcuts dialog's.
 * @internal
 */
export const getDebugKeysActionMapId = (viewId: string) =>
  `${DEBUG_KEYS_ACTION_MAP_ID_PREFIX}${viewId}`;
/**
 * The action map of the CONFIG.ts `debugKeys` that add a key (debug env, made only when there
 * are some). The debug keys' and the key shortcuts dialog's.
 * @internal
 */
export const APP_DEBUG_KEYS_ACTION_MAP_ID = 'aek:appDebugKeys';
/**
 * The action map of the production test mode keys (prod test mode). The prod test keys' and the
 * key shortcuts dialog's.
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

// p770 D10
/**
 * A key of a debug key list ({@link DebugKeyListEntry}): a key binding listed under the list's
 * group `groupId` (none: an "Other" group, last).
 */
export type DebugKeyEntry = KeyUpDownBinding & {
  /** The id of a `GROUP` entry of the list. */
  groupId?: string;
};

/** A group of a debug key list ({@link DebugKeyListEntry}): its keys and hints name its `id`. */
export type DebugKeyGroupEntry = InputGroupDef & { type: 'GROUP' };

/**
 * A row of a debug key list that's never bound ({@link DebugKeyListEntry}): an input the view
 * handles itself, listed with the keys (a camera's drags, a tool's click).
 */
export type DebugKeyHintEntry = {
  type: 'HINT';
  /** Unique in the list. */
  id: string;
  /** Keys (listed as their chords' labels) or another input as text ('Left drag'). */
  input: { keys: KeyChord | KeyChord[] } | { text: string };
  /** What it does. */
  name: string;
  /** The id of a `GROUP` entry of the list. */
  groupId?: string;
  /** Where or when it works ('Debug camera'). */
  context?: string;
};

/**
 * An entry of a debug key list (`ViewDef.debugKeys`): a key, a group (`type: 'GROUP'`) or a hint
 * (`type: 'HINT'`), so the list alone says what the key shortcuts dialog lists for it.
 * @example
 * ```ts
 * import type { DebugKeyListEntry } from 'aekasha/debug';
 *
 * // An editor view's keys: its ViewDef's debugKeys
 * const debugKeys: DebugKeyListEntry[] = [
 *   { type: 'GROUP', id: 'brush', title: 'Brush', orderNr: 10 },
 *   { id: 'brush-grow', groupId: 'brush', type: 'KEY_DOWN', chord: { key: ']' }, fn: growBrush },
 *   { type: 'HINT', id: 'paint', groupId: 'brush', input: { text: 'Left drag' }, name: 'Paint' },
 * ];
 * ```
 */
export type DebugKeyListEntry = DebugKeyEntry | DebugKeyGroupEntry | DebugKeyHintEntry;

// p770 D9
/**
 * A key of a debug key list ({@link DebugKeyListConfig}). A default key's id changes only the
 * fields it gives (eg. just `chord` or `groupId`), and `enabled: false` removes the key. Any other
 * id adds a key to the list, which needs `chord` and `fn` (`type` defaults to 'KEY_UP'). `fn` runs
 * at the key's own keydown (`KEY_DOWN`) or keyup (`KEY_UP`), not for a key-repeat, and only while
 * the list's view is active.
 */
export type DebugKeyListEntryConfig = Partial<Omit<DebugKeyEntry, 'id'>> & { id: string };

/**
 * A group of a debug key list ({@link DebugKeyListConfig}). A default group's id changes only the
 * fields it gives (eg. just `collapsed`); any other id adds a group, which needs `title`.
 */
export type DebugKeyGroupConfig = Partial<Omit<InputGroupDef, 'id'>> & { id: string };

/**
 * One debug key list's configuration in `AppConfig.debugKeyBindings`: the engine's default keys
 * of a view (or of production test mode) changed by id, or replaced, and its groups.
 */
export type DebugKeyListConfig = {
  /** Drops the list's default keys, so only `keys` exist: an entry with a default key's id
   * brings that key (with the fields it gives changed), any other id adds a key. The default
   * groups and hints stay. Default false. */
  replaceDefaults?: boolean;
  /** The list's keys changed, removed (`enabled: false`) or added, by id. */
  keys?: DebugKeyListEntryConfig[];
  /** The list's groups changed or added, by id (the engine's: `aek:debugger`, `aek:camera`,
   * `aek:loopsAndModes`, `aek:viewport`, `aek:prodTest`, `aek:pointer`). */
  groups?: DebugKeyGroupConfig[];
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

// p770 D10
/**
 * The engine's debug key groups, which each of its lists includes (a group without a key or hint
 * isn't listed). The engine's key lists' and an engine editor view's.
 * @internal
 */
export const ENGINE_DEBUG_KEY_GROUPS: readonly DebugKeyGroupEntry[] = [
  { type: 'GROUP', id: 'aek:debugger', title: 'Debugger', description: 'Debug mode.', orderNr: 0 },
  { type: 'GROUP', id: 'aek:camera', title: 'Camera', description: 'Debug mode.', orderNr: 10 },
  {
    type: 'GROUP',
    id: 'aek:loopsAndModes',
    title: 'Loops and modes',
    description: 'Debug mode.',
    orderNr: 20,
  },
  {
    type: 'GROUP',
    id: 'aek:viewport',
    title: 'Viewport helpers and tools',
    description: 'Debug mode.',
    orderNr: 30,
  },
  {
    type: 'GROUP',
    id: 'aek:prodTest',
    title: 'Production test mode',
    description:
      'Production test mode only (?isProdTest=true). Each key gives way to an app binding of the same key.',
    orderNr: 40,
  },
  {
    type: 'GROUP',
    id: 'aek:pointer',
    title: 'Pointer and context',
    description: 'Debug mode. Mouse and context keys, not rebindable.',
    orderNr: 50,
  },
  // Keys that only keep a browser action off
  { type: 'GROUP', id: 'aek:internal', title: 'Internal', orderNr: 100, hidden: true },
];

// p770 D8: a key list per view. The keys two lists share are one definition each, and each list
// names every key it has, so a list alone says what its view's keys are.
const TOGGLE_DRAWER_KEY: DebugKeyEntry = {
  id: 'sc-toggle-debug-drawer',
  groupId: 'aek:debugger',
  type: 'KEY_UP',
  chord: { key: 'h' },
  name: 'Toggle debug drawer (an editor view: its own drawer)',
  fn: () => {
    if (!isTypingInField()) toggleActiveViewDrawer();
  },
};

// p770 D11: one key for the dialog, its tabs cycled
const OPEN_SHORTCUTS_KEY: DebugKeyEntry = {
  id: 'sc-open-key-shortcuts',
  groupId: 'aek:debugger',
  type: 'KEY_UP',
  chord: { key: 'i' },
  name: "Open the key shortcuts on this view's tab (open: the next tab)",
  fn: () => {
    if (!isTypingInField()) cycleDebugKeyShortcutsDialog();
  },
};

/** Default debug key ids that were renamed: an override of the old id changes the new one, with a
 * warning. */
const RENAMED_DEBUG_KEY_IDS: { readonly [oldId: string]: string } = {
  'sc-open-engine-key-shortcuts': 'sc-open-key-shortcuts',
};

/** Default debug key ids that were removed, with what replaces each, for an override's warning. */
const REMOVED_DEBUG_KEY_IDS: { readonly [id: string]: string } = {
  'sc-open-app-key-shortcuts':
    "sc-open-key-shortcuts (I) cycles the key shortcuts dialog's tabs, App last",
};

const TOGGLE_DEBUG_CAMERA_KEY: DebugKeyEntry = {
  id: 'sc-toggle-debug-camera',
  groupId: 'aek:camera',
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
const PLAY_PROD_TEST_KEY: DebugKeyEntry = {
  id: 'sc-play-prod-test',
  groupId: 'aek:loopsAndModes',
  type: 'KEY_DOWN',
  chord: { key: 'F5' },
  name: 'Play in production test mode',
  fn: (e) => {
    e.preventDefault();
    if (e.repeat || isTypingInField()) return;
    playInProdTestMode();
  },
};

const TOGGLE_MAIN_LOOP_KEY: DebugKeyEntry = {
  id: 'sc-toggle-main-loop',
  groupId: 'aek:loopsAndModes',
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
const createViewPauseKey = (name: string, target: string): DebugKeyEntry => ({
  id: 'sc-toggle-app-pause',
  groupId: 'aek:loopsAndModes',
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

const TOGGLE_PROFILER_KEY: DebugKeyEntry = {
  id: 'sc-toggle-profiler',
  groupId: 'aek:debugger',
  type: 'KEY_DOWN',
  chord: { key: 'F8' },
  name: 'Open / close the profiler window',
  fn: (e) => {
    e.preventDefault();
    if (e.repeat || isTypingInField()) return;
    toggleProfilerWindow();
  },
};

const TOGGLE_ENV_BALL_KEY: DebugKeyEntry = {
  id: 'sc-toggle-env-ball',
  groupId: 'aek:viewport',
  type: 'KEY_DOWN',
  chord: { key: 'F9' },
  name: 'Toggle environment ball',
  fn: (e) => {
    e.preventDefault();
    if (e.repeat || isTypingInField()) return;
    toggleEnvBall();
  },
};

const TOGGLE_AXES_GIZMO_KEY: DebugKeyEntry = {
  id: 'sc-toggle-axes-gizmo',
  groupId: 'aek:viewport',
  type: 'KEY_DOWN',
  chord: { key: 'F10' },
  name: 'Toggle axes gizmo',
  fn: (e) => {
    e.preventDefault();
    if (e.repeat || isTypingInField()) return;
    toggleAxesGizmo();
  },
};

const OPEN_CAMERA_SELECTOR_KEY: DebugKeyEntry = {
  id: 'sc-open-camera-selector',
  groupId: 'aek:viewport',
  type: 'KEY_DOWN',
  chord: { key: 'o' },
  name: 'Open / close the on-screen camera list',
  fn: (e) => {
    if (e.repeat || isTypingInField()) return;
    toggleOnScreenDropDown('CAMERA');
  },
};

const OPEN_SCENE_SELECTOR_KEY: DebugKeyEntry = {
  id: 'sc-open-scene-selector',
  groupId: 'aek:viewport',
  type: 'KEY_DOWN',
  chord: { key: 'p' },
  name: 'Open / close the on-screen scene list',
  fn: (e) => {
    if (e.repeat || isTypingInField()) return;
    toggleOnScreenDropDown('SCENE');
  },
};

const TOGGLE_ON_SCREEN_TOOLS_KEY: DebugKeyEntry = {
  id: 'sc-toggle-on-screen-tools',
  groupId: 'aek:viewport',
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
const UNDO_KEY: DebugKeyEntry = {
  id: 'sc-undo',
  groupId: 'aek:debugger',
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

const REDO_KEY: DebugKeyEntry = {
  id: 'sc-redo',
  groupId: 'aek:debugger',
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
const SAVE_SCENE_KEY: DebugKeyEntry = {
  id: 'sc-save-scene',
  groupId: 'aek:debugger',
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
const SAVE_SPECIFIC_KEY: DebugKeyEntry = {
  id: 'sc-save-specific',
  groupId: 'aek:debugger',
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

// p105 D2
// Keydown: opens the snapshot window, and while it's open takes the snapshot. Ctrl/⌘+Enter is the
// kit's multiline write chord, so in a text field outside the window it's the field's; in the
// window the field loses the focus first, so a typed value (a width) is written, as the save keys
// do. The take runs in the keydown: its user activation is what a folder's permission asks for.
const SNAPSHOT_KEY: DebugKeyEntry = {
  id: 'sc-snapshot',
  groupId: 'aek:debugger',
  type: 'KEY_DOWN',
  chord: [
    { key: 'Enter', ctrl: true },
    { key: 'Enter', meta: true },
  ],
  name: 'Snapshot window, then take a snapshot (the Æ menu)',
  fn: (e) => {
    if (e.repeat) return;
    if (isTypingInField()) {
      if (!isInSnapshotWindow(document.activeElement)) return;
      (document.activeElement as HTMLElement).blur();
    }
    e.preventDefault();
    runSnapshotKey();
  },
};

// F1 and F5 are the Runtime view's keys (the debug camera, prod test mode). In an editor view
// their browser actions (help, reload) stay off, as before the lists per view: a key of its own
const PREVENT_RUNTIME_F_KEYS_KEY: DebugKeyEntry = {
  id: 'sc-prevent-runtime-view-f-keys',
  groupId: 'aek:internal',
  type: 'KEY_DOWN',
  chord: [{ key: 'F1' }, { key: 'F5' }],
  name: "The browser's F1 (help) and F5 (reload) kept off: the Runtime view's keys",
  fn: (e) => e.preventDefault(),
};

// p770 D10: the pointer and context inputs, listed as hints (not bindings: not rebindable)
/** An orbit camera's drags and wheel (three's OrbitControls), `context` naming where they work. */
const createOrbitCameraHints = (cameraName: string, context: string): DebugKeyHintEntry[] => [
  {
    type: 'HINT',
    id: 'aek-hint-camera-orbit',
    groupId: 'aek:pointer',
    input: { text: 'Left drag' },
    name: `Orbit the ${cameraName}`,
    context,
  },
  {
    type: 'HINT',
    id: 'aek-hint-camera-pan',
    groupId: 'aek:pointer',
    input: { text: 'Right drag' },
    name: `Pan the ${cameraName}`,
    context,
  },
  {
    type: 'HINT',
    id: 'aek-hint-camera-zoom',
    groupId: 'aek:pointer',
    input: { text: 'Wheel' },
    name: `Zoom the ${cameraName}`,
    context,
  },
];

/** The axes gizmo's click and drag on the view's camera, `context` naming where it works. */
const createAxesGizmoHints = (cameraName: string, context: string): DebugKeyHintEntry[] => [
  {
    type: 'HINT',
    id: 'aek-hint-gizmo-align',
    groupId: 'aek:pointer',
    input: { text: 'Click' },
    name: `Align the ${cameraName} to an axis (again: the opposite axis)`,
    context,
  },
  {
    type: 'HINT',
    id: 'aek-hint-gizmo-orbit',
    groupId: 'aek:pointer',
    input: { text: 'Drag' },
    name: `Orbit the ${cameraName}`,
    context,
  },
];

const RAY_TESTER_HINTS: DebugKeyHintEntry[] = [
  {
    type: 'HINT',
    id: 'aek-hint-ray-pick',
    groupId: 'aek:pointer',
    input: { text: 'Click' },
    name: 'Pick a point',
    context: 'Ray tester, pick armed',
  },
  {
    type: 'HINT',
    id: 'aek-hint-ray-pick-cancel',
    groupId: 'aek:pointer',
    input: { keys: { key: 'Escape' } },
    name: 'Cancel the pick',
    context: 'Ray tester, pick armed',
  },
];

/** The Runtime view's keys. */
const RUNTIME_VIEW_DEBUG_KEY_BINDINGS: DebugKeyListEntry[] = [
  ...ENGINE_DEBUG_KEY_GROUPS,
  TOGGLE_DRAWER_KEY,
  OPEN_SHORTCUTS_KEY,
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
  SNAPSHOT_KEY,
  ...createOrbitCameraHints('debug camera', 'Debug camera'),
  ...createAxesGizmoHints('debug camera', 'Axes gizmo, debug camera'),
  ...RAY_TESTER_HINTS,
];

// p383 V10
/**
 * The keys every editor view shares, an engine editor view's list (`ViewDef.debugKeys`) with its
 * own after them: no debug camera, prod test button or scene and camera lists (the view has its
 * own camera, and the switch tools are the Runtime view's). Make the list once: a view registered
 * with another list gets its key map made again.
 * @internal
 * @param viewTitle names the view as where the orbit camera's hints work
 */
export const createEditorViewDebugKeys = (viewTitle: string): DebugKeyListEntry[] => [
  ...ENGINE_DEBUG_KEY_GROUPS,
  TOGGLE_DRAWER_KEY,
  OPEN_SHORTCUTS_KEY,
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
  SNAPSHOT_KEY,
  PREVENT_RUNTIME_F_KEYS_KEY,
  ...createOrbitCameraHints('view camera', viewTitle),
  ...createAxesGizmoHints('view camera', 'Axes gizmo'),
];

/** The engine's key list per view id. */
const VIEW_DEBUG_KEY_BINDINGS: { readonly [viewId: string]: readonly DebugKeyListEntry[] } = {
  [RUNTIME_VIEW_ID]: RUNTIME_VIEW_DEBUG_KEY_BINDINGS,
  [MATERIAL_EDITOR_VIEW_ID]: createEditorViewDebugKeys('Material editor'),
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

/** A `DEBUG` action map of keys: an action per key (its id, name, group and chords), its fn
 * called by runDebugKey, and the list's `groups`. preventDefault: a bound key's keydown outside a
 * text field, repeats included (F5 doesn't reload); the KEY_DOWN fns also prevent their own press
 * in a field. A KEY_UP key runs only for a press its map saw, since the last view switch. */
const createDebugKeyMap = (
  mapId: string,
  keys: readonly Readonly<DebugKeyEntry>[],
  groups: readonly InputGroupDef[] = []
) => {
  const actions: { [id: string]: ActionDef } = {};
  const bindings: { [id: string]: KeyActionBinding[] } = {};
  for (const key of keys) {
    actions[key.id] = {
      type: 'BUTTON',
      name: key.name,
      description: key.description,
      icons: key.icons,
      groupId: key.groupId,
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
    groups,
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

/** A view's default list: the engine's list of its view, else its `ViewDef.debugKeys` (none for
 * a view without a list). */
const getViewDefaultList = (viewId: string): readonly DebugKeyListEntry[] | undefined =>
  VIEW_DEBUG_KEY_BINDINGS[viewId] ?? getViews().find((view) => view.id === viewId)?.debugKeys;

/** The default list each view's map was made from, by view id: a view registered anew with
 * another list gets its map made again. */
const viewMapDefaults = new Map<string, readonly DebugKeyListEntry[]>();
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
  const defaults = getViewDefaultList(viewId);
  if (!defaults || viewMapDefaults.get(viewId) === defaults) return;
  viewMapDefaults.set(viewId, defaults);
  const { keys, groups } = getConfiguredViewList(viewId, warnSkipped(getViewListName(viewId)));
  if (viewId === RUNTIME_VIEW_ID) runtimeKeys = keys;
  // Before the map: its own chords don't warn against the Runtime view's
  reserveRuntimeChords();
  createDebugKeyMap(getDebugKeysActionMapId(viewId), keys, groups);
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

// p770 D10
/**
 * A debug key list by kind, each in its order: its keys, its groups (the first definition of an
 * id) and its hints. The key shortcuts dialog's.
 * @internal
 */
export type DebugKeyList = {
  keys: DebugKeyEntry[];
  groups: InputGroupDef[];
  hints: DebugKeyHintEntry[];
};

/**
 * Whether a debug key list's entry is a key (not a group or a hint). The key shortcuts
 * dialog's.
 * @internal
 */
export const isDebugKeyEntry = (entry: DebugKeyListEntry): entry is DebugKeyEntry =>
  entry.type !== 'GROUP' && entry.type !== 'HINT';

/** What a resolve skips or changes: a new key without `chord` or `fn`, a new group without
 * `title`, a removed key's override (`REMOVED`) and a renamed key's (`RENAMED`, applied to the new
 * id). */
type OnSkip = (kind: 'KEY' | 'GROUP' | 'REMOVED' | 'RENAMED', id: string) => void;

/** Key overrides with a renamed default's old id given the new one and a removed default's left
 * out, each passed to `onSkip`. */
const renameKeyConfigs = <T extends { id: string }>(entries: readonly T[], onSkip?: OnSkip): T[] =>
  entries.flatMap((entry) => {
    if (REMOVED_DEBUG_KEY_IDS[entry.id]) {
      onSkip?.('REMOVED', entry.id);
      return [];
    }
    const newId = RENAMED_DEBUG_KEY_IDS[entry.id];
    if (!newId) return [entry];
    onSkip?.('RENAMED', entry.id);
    return [{ ...entry, id: newId }];
  });

/** A list's entries by kind, as defined; `where` names the list in a group's warning (none: no
 * warning). */
const splitDebugKeyList = (entries: readonly DebugKeyListEntry[], where?: string): DebugKeyList => {
  const keys: DebugKeyEntry[] = [];
  const groups: InputGroupDef[] = [];
  const hints: DebugKeyHintEntry[] = [];
  for (const entry of entries) {
    if (entry.type === 'HINT') hints.push(entry);
    else if (entry.type !== 'GROUP') keys.push(entry);
    else {
      const { type: _type, ...group } = entry;
      groups.push(group);
    }
  }
  return { keys, groups: [...addInputGroups(new Map(), groups, where).values()], hints };
};

/**
 * A key list as configured: its default keys (none with `replaceDefaults`, but those an entry
 * names), each changed by the deprecated `debugKeys`' entry of its id, then by the configs'
 * entries (the later's fields win), a key `enabled: false` removed; then the configs' new keys, in
 * their order. Its groups the same way (no `replaceDefaults`, no removal), its hints as defined.
 * `onSkip` gets a new key without `chord` or `fn` and a new group without `title`, left out.
 */
const resolveDebugKeyList = (
  defaultList: DebugKeyList,
  legacyKeys: readonly DebugKeyListEntryConfig[],
  configs: readonly DebugKeyListConfig[],
  onSkip?: OnSkip
): DebugKeyList => {
  const isReplaced = configs.some((config) => config.replaceDefaults);
  const entries = new Map<string, DebugKeyListEntryConfig>();
  const groupEntries = new Map<string, DebugKeyGroupConfig>();
  for (const config of configs) {
    for (const entry of renameKeyConfigs(config.keys ?? [], onSkip)) {
      entries.set(entry.id, { ...entries.get(entry.id), ...entry });
    }
    for (const entry of config.groups ?? []) {
      groupEntries.set(entry.id, { ...groupEntries.get(entry.id), ...entry });
    }
  }
  const keys: DebugKeyEntry[] = [];
  const defaultIds = new Set<string>();
  for (const def of defaultList.keys) {
    defaultIds.add(def.id);
    if (isReplaced && !entries.has(def.id)) continue;
    // The first debugKeys entry of the id, as before the lists
    const legacy = legacyKeys.find((k) => k.id === def.id);
    const key: DebugKeyEntry = { ...def, ...legacy, ...entries.get(def.id) };
    if (key.enabled !== false) keys.push(key);
  }
  for (const entry of entries.values()) {
    if (defaultIds.has(entry.id) || entry.enabled === false) continue;
    const { chord, fn } = entry;
    if (!chord || !fn) {
      onSkip?.('KEY', entry.id);
      continue;
    }
    keys.push({ ...entry, type: entry.type ?? 'KEY_UP', chord, fn });
  }

  const groups = defaultList.groups.map((group) => ({ ...group, ...groupEntries.get(group.id) }));
  for (const entry of groupEntries.values()) {
    if (defaultList.groups.some((group) => group.id === entry.id)) continue;
    const { title } = entry;
    if (title === undefined) onSkip?.('GROUP', entry.id);
    else groups.push({ ...entry, title });
  }
  return { keys, groups, hints: defaultList.hints };
};

/** A view's default list by kind (none for a view without one), its group conflicts warned with
 * `isWarning` (where its map is made). */
const getViewDefaultDebugKeyList = (viewId: string, isWarning = false) => {
  const entries = getViewDefaultList(viewId);
  return (
    entries && splitDebugKeyList(entries, isWarning ? `view "${viewId}"'s debug keys` : undefined)
  );
};

const EMPTY_LIST: DebugKeyList = { keys: [], groups: [], hints: [] };

/** A view's key list as configured (an empty one for a view without a list). */
const getConfiguredViewList = (viewId: string, onSkip?: OnSkip): DebugKeyList => {
  const defaultList = getViewDefaultDebugKeyList(viewId, !!onSkip);
  if (!defaultList) return EMPTY_LIST;
  // The deprecated key's renames are warned once, where its own keys are made
  const legacyKeys = renameKeyConfigs(getConfig().debugKeys ?? []);
  return resolveDebugKeyList(defaultList, legacyKeys, getViewListConfigs(viewId), onSkip);
};

/** The production test mode keys as defined, by kind. */
const getDefaultProdTestList = () =>
  splitDebugKeyList(DEFAULT_PROD_TEST_KEY_BINDINGS, 'the production test mode keys');

/** The production test mode keys as configured (`debugKeys` never reached them). */
const getConfiguredProdTestList = (onSkip?: OnSkip) => {
  const config = getConfig().debugKeyBindings?.prodTest;
  return resolveDebugKeyList(getDefaultProdTestList(), [], config ? [config] : [], onSkip);
};

/**
 * A view's debug key list as CONFIG.ts configures it (`debugKeyBindings`, the deprecated
 * `debugKeys`): its keys, groups and hints (all empty for a view without a list). The Debug key
 * shortcuts dialog's.
 * @internal
 */
export const getConfiguredViewDebugKeyList = (viewId: string): DebugKeyList =>
  getConfiguredViewList(viewId);

/**
 * The production test mode key list as CONFIG.ts configures it (`debugKeyBindings.prodTest`). The
 * key shortcuts dialog's.
 * @internal
 */
export const getConfiguredProdTestKeyList = (): DebugKeyList => getConfiguredProdTestList();

/**
 * A view's debug key as CONFIG.ts configures it (`debugKeyBindings`, the deprecated
 * `debugKeys`), undefined when it removed it or the view's list has no such key. The Debug key
 * shortcuts dialog's.
 * @internal
 */
export const getConfiguredViewDebugKey = (viewId: string, id: string) =>
  getConfiguredViewList(viewId).keys.find((key) => key.id === id);

/**
 * A production test mode key as CONFIG.ts configures it (`debugKeyBindings.prodTest`), undefined
 * when it removed it or there's no such key. The key shortcuts dialog's.
 * @internal
 */
export const getConfiguredProdTestKey = (id: string) =>
  getConfiguredProdTestList().keys.find((key) => key.id === id);

/** The console warning for a new key without `chord` or `fn`, or a new group without `title`, in
 * the list `listName`. */
const warnSkipped =
  (listName: string): OnSkip =>
  (kind, id) =>
    lwarn(
      kind === 'GROUP'
        ? `Debug key group "${id}" in CONFIG.ts debugKeyBindings.${listName} needs "title" ` +
            `(only a default group's id can leave it out). Skipped.`
        : getKeyWarning(kind, id, `debugKeyBindings.${listName}`)
    );

/** The warning for a debug key override that's skipped or renamed, in CONFIG.ts' `where`. */
const getKeyWarning = (kind: 'KEY' | 'REMOVED' | 'RENAMED', id: string, where: string) => {
  if (kind === 'REMOVED') {
    return `Debug key "${id}" in CONFIG.ts ${where} was removed: ${REMOVED_DEBUG_KEY_IDS[id]}. Skipped.`;
  }
  if (kind === 'RENAMED') {
    return `Debug key "${id}" in CONFIG.ts ${where} is now "${RENAMED_DEBUG_KEY_IDS[id]}": applied to it; rename it.`;
  }
  return (
    `Debug key "${id}" in CONFIG.ts ${where} needs both "chord" and "fn" (only a default ` +
    `key's id can leave them out). Skipped.`
  );
};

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
    Object.values(VIEW_DEBUG_KEY_BINDINGS).flatMap((list) =>
      list.filter(isDebugKeyEntry).map((d) => d.id)
    )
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
  const warnLegacy: OnSkip = (kind, id) => {
    if (kind !== 'GROUP') lwarn(getKeyWarning(kind, id, 'debugKeys'));
  };
  for (const appKey of renameKeyConfigs(debugKeys, warnLegacy)) {
    if (defaultIds.has(appKey.id) || appKey.enabled === false) continue;
    const { chord, fn } = appKey;
    if (!chord || !fn) {
      warnLegacy('KEY', appKey.id);
      continue;
    }
    appKeys.push({ ...appKey, type: appKey.type ?? 'KEY_UP', chord, fn });
  }
  if (appKeys.length) createDebugKeyMap(APP_DEBUG_KEYS_ACTION_MAP_ID, appKeys);
};

/** Production test mode keys: the on-screen play tools' stop, main loop, app loop pause and
 * profiler buttons. Each gives way to an app key binding or action map of the same key
 * (yieldToOtherBindings). */
const DEFAULT_PROD_TEST_KEY_BINDINGS: DebugKeyListEntry[] = [
  ...ENGINE_DEBUG_KEY_GROUPS,
  {
    id: 'sc-prod-test-stop',
    groupId: 'aek:prodTest',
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
    groupId: 'aek:prodTest',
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
    groupId: 'aek:prodTest',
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
    groupId: 'aek:prodTest',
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
  const { keys, groups } = getConfiguredProdTestList(warnSkipped('prodTest'));
  createDebugKeyMap(PROD_TEST_KEYS_ACTION_MAP_ID, keys, groups);
};

/**
 * The engine's default key lists as defined (before any CONFIG.ts override), for listing them:
 * `debug` the view's list in the debug environment (empty for a view without one), `prodTest`
 * for production test mode. The key shortcuts dialog's.
 * @internal
 * @param viewId the view, the Runtime view by default
 */
export const getDefaultDebugKeyBindings = (
  viewId: string = RUNTIME_VIEW_ID
): { debug: DebugKeyList; prodTest: DebugKeyList } => ({
  debug: getViewDefaultDebugKeyList(viewId) ?? EMPTY_LIST,
  prodTest: getDefaultProdTestList(),
});

// p770 D11
/**
 * The views that have a debug key list, in the view tools' order: the Runtime view first, then
 * each registered editor view with one (the engine's, or its `ViewDef.debugKeys`). The Debug key
 * shortcuts dialog's tabs.
 * @internal
 */
export const getDebugKeyListViews = (): Pick<ViewDef, 'id' | 'title' | 'icon'>[] => [
  RUNTIME_VIEW_BUTTON,
  ...getViews().filter((view) => getViewDefaultList(view.id)),
];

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
