// The key shortcuts dialog's rows (_dbg__DebugKeyShortcuts.ts renders them): each view tab's
// debug keys by group with what CONFIG.ts or app code changed, and the App tab's key bindings,
// action maps and input map JSONs (p771 D7) of the current scene, as plain data.
import { getConfig } from '../kernel/config/Config';
import { getCurrentSceneId } from '../kernel/scene/Scene';
import { getActiveViewId, RUNTIME_VIEW_ID } from '../kernel/render/Views';
import { getActionMap, getActionMaps, isActionContextEnabled } from '../kernel/input/Actions';
import type { ActionBinding, ActionKeys, ActionMap, ActionType } from '../kernel/input/ActionTypes';
import type { EnabledInDebugCam } from '../kernel/input/InputSharedTypes';
import {
  doKeyChordsCollide,
  getKeyBindings,
  getKeyChordLabel,
  type KeyBinding,
  type KeyChord,
} from '../kernel/input/KeyboardInput';
import {
  APP_DEBUG_KEYS_ACTION_MAP_ID,
  DEBUG_KEYS_ACTION_MAP_ID_PREFIX,
  getDebugKeysActionMapId,
  PROD_TEST_KEYS_ACTION_MAP_ID,
  getConfiguredProdTestKey,
  getConfiguredProdTestKeyList,
  getConfiguredViewDebugKey,
  getConfiguredViewDebugKeyList,
  getDefaultDebugKeyBindings,
  type DebugKeyEntry,
  type DebugKeyHintEntry,
} from './DefaultDebugKeyBindings';
import { addInputGroups, sortInputGroups } from '../kernel/input/InputGroups';
import { getAppInputMapDefs, getSceneInputMapDefs } from '../kernel/input/InputMapData';
import type { InputMapDef } from '../schemas/InputMapSchema';
import type { InputGroupDef } from '../kernel/input/InputSharedTypes';

export type Tone = 'muted' | 'info' | 'warning';
export type Badge = { text: string; tone: Tone };
/** A row's input: keys (drawn with `createKbd`, a chord or several joined with `' / '`) or another
 * device's input as text ('Left drag', 'Pad A'). */
export type ShortcutInput = { keys: string } | { text: string };
export type ShortcutRow = {
  /** Unique in its section (the list's key) */
  key: string;
  inputs: ShortcutInput[];
  name: string;
  id?: string;
  description?: string;
  badges: Badge[];
  notes: { text: string; tone: Tone }[];
  isInactive?: boolean;
};
export type ShortcutSection = {
  /** Unique in its tab (the accordion's key) */
  key: string;
  title: string;
  description?: string;
  /** A registered icon's name */
  icon?: string;
  /** Starts shut */
  collapsed?: boolean;
  rows: ShortcutRow[];
};

/** The section of a list's keys without a group (or with one the list doesn't define): last. */
const OTHER_GROUP: InputGroupDef = { id: 'aek-other', title: 'Other' };

const KEY_TYPE_LABELS: { [type in KeyBinding['type']]: string } = {
  KEY_DOWN: 'Key down',
  KEY_UP: 'Key up',
  KEY_HELD: 'Held',
};

const ACTION_TYPE_LABELS: { [type in ActionType]: string } = {
  BUTTON: 'Button',
  AXIS_1D: 'Axis',
  AXIS_2D: '2D axis',
  DELTA_2D: 'Movement',
};

const getChordArray = (chord: KeyChord | KeyChord[]) => (Array.isArray(chord) ? chord : [chord]);

const isInScene = (bindingSceneId: string | undefined, sceneId: string | null) =>
  !bindingSceneId || bindingSceneId === sceneId;

const quote = (name: string) => `“${name}”`;

/** The engine's own maps: listed in the Ækasha tab, not as the app's. */
const isEngineMap = (map: ActionMap) =>
  map.id.startsWith(DEBUG_KEYS_ACTION_MAP_ID_PREFIX) || map.id === PROD_TEST_KEYS_ACTION_MAP_ID;

/** Whether a view's debug key map is on: the engine has only the active view's on, so another
 * view's counts as on while the `DEBUG` context is. */
const isViewKeyMapOn = (map: ActionMap, viewId: string) =>
  getActiveViewId() === viewId ? map.isActive() : isActionContextEnabled('DEBUG');

const toChords = (keys: ActionKeys): KeyChord[] =>
  keys.map((k) => (typeof k === 'string' ? { key: k } : k));

/** An action binding's keyboard chords (none for another device). */
const getBindingChords = (binding: ActionBinding): KeyChord[] => {
  if (binding.device !== 'KEYBOARD') return [];
  if ('keys' in binding) return toChords(binding.keys);
  if ('positive' in binding) return [...toChords(binding.negative), ...toChords(binding.positive)];
  return [
    ...toChords(binding.up),
    ...toChords(binding.down),
    ...toChords(binding.left),
    ...toChords(binding.right),
  ];
};

/** An action binding as keys, or another device's input as text. */
const getBindingInput = (binding: ActionBinding): ShortcutInput => {
  if (binding.device !== 'KEYBOARD') return { text: getBindingText(binding) };
  const keys = getKeyChordLabel(getBindingChords(binding));
  return keys ? { keys } : { text: '–' };
};

/** A mouse, touch or gamepad binding as readable text. */
const getBindingText = (binding: ActionBinding): string => {
  switch (binding.device) {
    case 'MOUSE':
      if ('button' in binding) return `Mouse ${binding.button.toLowerCase()}`;
      return binding.delta === 'MOVE' ? 'Mouse move' : 'Wheel';
    case 'TOUCH':
      return binding.gesture === 'TAP' ? 'Tap' : 'Drag';
    case 'GAMEPAD':
      if ('button' in binding) return `Pad ${binding.button}`;
      return `Pad ${'axis' in binding ? binding.axis : binding.stick}`;
    default:
      return '?';
  }
};

/** A key the app binds (a key binding, or a keyboard binding of an action map), to find the engine
 * keys it shares. */
type AppKeyUser = {
  label: string;
  chords: KeyChord[];
  ignoreModifiers: boolean;
  /** A CONFIG.ts debug key: not there in production test mode. */
  isDebugOnly: boolean;
};

/** Whether the app's key fires for a chord (ignoring modifiers: the key alone). */
const doesUserTakeChord = (user: AppKeyUser, chord: KeyChord | KeyChord[]) =>
  user.ignoreModifiers
    ? getChordArray(chord).some((c) =>
        user.chords.some((u) => u.key.toLowerCase() === c.key.toLowerCase())
      )
    : doKeyChordsCollide(user.chords, chord);

/** Every key the app binds in the current scene: its key bindings and its action maps'. */
const getAppKeyUsers = (sceneId: string | null): AppKeyUser[] => {
  const users: AppKeyUser[] = [];
  for (const binding of getKeyBindings()) {
    if (!isInScene(binding.sceneId, sceneId) || binding.enabled === false) continue;
    users.push({
      label: quote(binding.name || binding.id),
      chords: getChordArray(binding.chord),
      ignoreModifiers: !!binding.ignoreModifiers,
      isDebugOnly: false,
    });
  }
  for (const map of getActionMaps()) {
    if (isEngineMap(map) || !isInScene(map.sceneId, sceneId)) continue;
    for (const [actionId, def] of Object.entries(map.actions)) {
      for (const binding of map.getBindings(actionId)) {
        const chords = getBindingChords(binding);
        if (!chords.length) continue;
        users.push({
          label: quote(def.name || actionId),
          chords,
          // The map's own default isn't on its handle: a map outside DEBUG ignores them by default
          ignoreModifiers:
            binding.device === 'KEYBOARD' && (binding.ignoreModifiers ?? map.context !== 'DEBUG'),
          isDebugOnly: map.id === APP_DEBUG_KEYS_ACTION_MAP_ID,
        });
      }
    }
  }
  return users;
};

/** An engine debug key's chords as its action map binds them now (none: unbound or removed). */
const getLiveEngineChords = (map: ActionMap | undefined, id: string): KeyChord[] =>
  map?.actions[id] ? map.getBindings(id).flatMap(getBindingChords) : [];

// VIEW TABS

/**
 * An engine key's row: `viewId`'s list's key, or (null) a production test mode key. `isAdded`: a
 * key CONFIG.ts adds to the list (`def` is its configured entry).
 */
const getEngineRow = (
  def: Readonly<DebugKeyEntry>,
  appUsers: AppKeyUser[],
  viewId: string | null,
  isAdded = false
): ShortcutRow => {
  const isProdTestKey = viewId === null;
  // As CONFIG.ts configures it (debugKeyBindings, the deprecated debugKeys); undefined: removed
  const configured = isProdTestKey
    ? getConfiguredProdTestKey(def.id)
    : getConfiguredViewDebugKey(viewId, def.id);
  const configuredChord = configured?.chord ?? def.chord;
  let chord: KeyChord | KeyChord[] = configuredChord;
  const notes: ShortcutRow['notes'] = [];
  let status: Badge = { text: 'Default', tone: 'muted' };
  const setStatus = (text: string, tone: Tone) => {
    if (status.tone !== 'warning') status = { text, tone };
  };

  if (isAdded) setStatus('Added', 'info');
  if (!configured) {
    notes.push({ text: 'Turned off in CONFIG.ts (debugKeyBindings).', tone: 'warning' });
    setStatus('Off', 'warning');
  } else if (!isProdTestKey) {
    const mapId = getDebugKeysActionMapId(viewId);
    const map = getActionMap(mapId);
    const live = getLiveEngineChords(map, def.id);
    if (!map) {
      // A view's map is made on its first switch: until then its list is as configured
    } else if (!map.actions[def.id]) {
      notes.push({
        text: `Removed by app code (the action map “${mapId}” was replaced or deleted).`,
        tone: 'warning',
      });
      setStatus('Removed by app', 'warning');
    } else if (!live.length) {
      notes.push({
        text: `Unbound by app code (setBindings on the action map “${mapId}”).`,
        tone: 'warning',
      });
      setStatus('Unbound by app', 'warning');
    } else {
      if (getKeyChordLabel(live) !== getKeyChordLabel(configuredChord)) {
        chord = live;
        notes.push({
          text: `Rebound by app code (setBindings; configured: ${getKeyChordLabel(configuredChord)}).`,
          tone: 'info',
        });
        setStatus('Rebound by app', 'info');
      }
      if (!isViewKeyMapOn(map, viewId)) {
        notes.push({
          text: 'Disabled by app code (setEnabled, or setActionContextEnabled for DEBUG).',
          tone: 'warning',
        });
        setStatus('Disabled by app', 'warning');
      }
    }
  }

  if (isAdded) {
    notes.push({ text: 'Added in CONFIG.ts (debugKeyBindings).', tone: 'info' });
  } else if (configured) {
    const defaultLabel = getKeyChordLabel(def.chord);
    if (getKeyChordLabel(configured.chord) !== defaultLabel) {
      notes.push({ text: `Rebound in CONFIG.ts (default: ${defaultLabel}).`, tone: 'info' });
      setStatus('Rebound', 'info');
    }
    if (configured.fn !== def.fn) {
      notes.push({ text: 'Action replaced in CONFIG.ts.', tone: 'info' });
      setStatus('Custom action', 'info');
    }
  }

  if (configured) {
    for (const user of appUsers) {
      if (!doesUserTakeChord(user, chord)) continue;
      if (isProdTestKey) {
        notes.push({ text: `The app's ${user.label} takes this key.`, tone: 'warning' });
        setStatus('App takes over', 'warning');
      } else {
        notes.push({
          text: `Also bound by the app: ${user.label} (both run).`,
          tone: 'warning',
        });
        setStatus('Shared with app', 'warning');
      }
    }
  }

  return {
    key: def.id,
    inputs: [{ keys: getKeyChordLabel(chord) }],
    name: def.name || def.id,
    id: def.id,
    badges: [status],
    notes,
    isInactive: status.tone === 'warning' && status.text !== 'Shared with app',
  };
};

/** A hint's row: an input the view handles itself, never bound (not rebindable). */
const getHintRow = (hint: Readonly<DebugKeyHintEntry>): ShortcutRow => ({
  key: `hint:${hint.id}`,
  inputs: ['keys' in hint.input ? { keys: getKeyChordLabel(hint.input.keys) } : hint.input],
  name: hint.name,
  badges: hint.context ? [{ text: hint.context, tone: 'muted' }] : [],
  notes: [],
});

/** Rows into their groups' sections, in the groups' order: a hidden group's left out, a row
 * whose group isn't one of `groups` (or has none) in "Other", last. Sections without rows are
 * left out. */
const createGroupSections = (
  groups: Map<string, InputGroupDef>,
  rows: { groupId: string | undefined; row: ShortcutRow }[]
): ShortcutSection[] => {
  const rowsByGroup = new Map<string, ShortcutRow[]>();
  for (const { groupId, row } of rows) {
    const id = groupId !== undefined && groups.has(groupId) ? groupId : OTHER_GROUP.id;
    const groupRows = rowsByGroup.get(id);
    if (groupRows) groupRows.push(row);
    else rowsByGroup.set(id, [row]);
  }
  return [...sortInputGroups(groups.values()), OTHER_GROUP].flatMap((group) => {
    const groupRows = rowsByGroup.get(group.id);
    if (!groupRows || group.hidden) return [];
    const { id, title, description, icon, collapsed } = group;
    return [{ key: id, title, description, icon, collapsed, rows: groupRows }];
  });
};

/** A view's tab: its list as defined, each row with CONFIG.ts' changes, then the keys CONFIG.ts
 * adds, and its hints, a section per group. The Runtime view's has the production test mode keys
 * too (prod test plays from it). */
export const getViewSections = (viewId: string): ShortcutSection[] => {
  const isRuntime = viewId === RUNTIME_VIEW_ID;
  const appUsers = getAppKeyUsers(getCurrentSceneId());
  // App input runs only in the Runtime view; the deprecated CONFIG.ts debugKeys in every view
  const viewAppUsers = isRuntime ? appUsers : appUsers.filter((u) => u.isDebugOnly);
  const { debug, prodTest } = getDefaultDebugKeyBindings(viewId);
  const list = getConfiguredViewDebugKeyList(viewId);
  const groups = addInputGroups(new Map(), list.groups);
  const rows: { groupId: string | undefined; row: ShortcutRow }[] = [];
  // CONFIG.ts can move a key to another group
  const getGroupId = (keys: DebugKeyEntry[], def: Readonly<DebugKeyEntry>) =>
    keys.find((k) => k.id === def.id)?.groupId ?? def.groupId;

  const defaultIds = new Set(debug.keys.map((def) => def.id));
  for (const def of debug.keys) {
    rows.push({
      groupId: getGroupId(list.keys, def),
      row: getEngineRow(def, viewAppUsers, viewId),
    });
  }
  for (const key of list.keys) {
    if (defaultIds.has(key.id)) continue;
    rows.push({ groupId: key.groupId, row: getEngineRow(key, viewAppUsers, viewId, true) });
  }
  const hints = [...list.hints];
  if (isRuntime) {
    // In production test mode the app's CONFIG.ts debugKeys are not there
    const prodTestAppUsers = appUsers.filter((u) => !u.isDebugOnly);
    const prodTestList = getConfiguredProdTestKeyList();
    addInputGroups(groups, prodTestList.groups);
    const prodTestIds = new Set(prodTest.keys.map((def) => def.id));
    for (const def of prodTest.keys) {
      const row = getEngineRow(def, prodTestAppUsers, null);
      rows.push({ groupId: getGroupId(prodTestList.keys, def), row });
    }
    for (const key of prodTestList.keys) {
      if (prodTestIds.has(key.id)) continue;
      rows.push({ groupId: key.groupId, row: getEngineRow(key, prodTestAppUsers, null, true) });
    }
    hints.push(...prodTestList.hints);
  }
  for (const hint of hints) rows.push({ groupId: hint.groupId, row: getHintRow(hint) });
  return createGroupSections(groups, rows);
};

// APP TAB

const DEBUG_CAM_BADGES: { [key: string]: Badge } = {
  NOT_ENABLED_IN_DEBUG: { text: 'Not with debug camera', tone: 'warning' },
  ENABLED_ONLY_IN_DEBUG: { text: 'Debug camera only', tone: 'info' },
};

const getDebugCamBadge = (rule: EnabledInDebugCam | undefined): Badge =>
  (rule && DEBUG_CAM_BADGES[rule]) || { text: 'Works with debug camera', tone: 'muted' };

/** An engine key as bound now, to note an app key that shares it. */
type EngineKey = {
  def: Readonly<DebugKeyEntry>;
  chord: KeyChord | KeyChord[];
  isProdTest: boolean;
};

/** The engine keys as they are bound now (CONFIG.ts and app rebinding included), with the prod
 * test keys as defined (they are not there in debug mode). */
const getEngineKeys = (): EngineKey[] => {
  // App input runs only in the Runtime view: its keys are the ones an app key shares
  const map = getActionMap(getDebugKeysActionMapId(RUNTIME_VIEW_ID));
  const { debug, prodTest } = getDefaultDebugKeyBindings();
  const isMapActive = !!map && isViewKeyMapOn(map, RUNTIME_VIEW_ID);
  return [
    ...debug.keys.flatMap((def) => {
      const chord = getLiveEngineChords(map, def.id);
      return isMapActive && chord.length ? [{ def, chord, isProdTest: false }] : [];
    }),
    ...prodTest.keys.map((def) => ({ def, chord: def.chord, isProdTest: true })),
  ];
};

/** The notes on an app key that shares an engine key. */
const getEngineKeyNotes = (user: AppKeyUser, engineKeys: EngineKey[]): ShortcutRow['notes'] => {
  const notes: ShortcutRow['notes'] = [];
  for (const { def, chord, isProdTest } of engineKeys) {
    // CONFIG.ts debugKeys are not there in production test mode
    if (user.isDebugOnly && isProdTest) continue;
    if (!doesUserTakeChord(user, chord)) continue;
    notes.push(
      isProdTest
        ? {
            text: `Takes Aekasha's ${quote(def.name || def.id)} key in production test mode.`,
            tone: 'info',
          }
        : {
            text: `Also runs Aekasha's ${quote(def.name || def.id)} in debug mode.`,
            tone: 'warning',
          }
    );
  }
  return notes;
};

const getKeyBindingRow = (binding: Readonly<KeyBinding>, engineKeys: EngineKey[]): ShortcutRow => {
  const isDisabled = binding.enabled === false;
  const badges: Badge[] = [
    { text: KEY_TYPE_LABELS[binding.type], tone: 'muted' },
    getDebugCamBadge(binding.enabledInDebugCam),
  ];
  if (isDisabled) badges.push({ text: 'Disabled', tone: 'warning' });
  const user: AppKeyUser = {
    label: '',
    chords: getChordArray(binding.chord),
    ignoreModifiers: !!binding.ignoreModifiers,
    isDebugOnly: false,
  };
  return {
    key: `binding:${binding.id}`,
    inputs: [{ keys: getKeyChordLabel(binding.chord) }],
    name: binding.name || binding.id,
    id: binding.name ? binding.id : undefined,
    description: binding.description,
    badges,
    notes: isDisabled ? [] : getEngineKeyNotes(user, engineKeys),
    isInactive: isDisabled,
  };
};

/** An action map's action. A CONFIG.ts debug key (the app's debug keys' map) shows its key type
 * and debug camera rule from its config entry. */
const getActionRow = (map: ActionMap, actionId: string, engineKeys: EngineKey[]): ShortcutRow => {
  const def = map.actions[actionId];
  const bindings = map.getBindings(actionId);
  const isDebugKey = map.id === APP_DEBUG_KEYS_ACTION_MAP_ID;
  const debugKey = isDebugKey ? getConfig().debugKeys?.find((k) => k.id === actionId) : undefined;
  const isActive = map.isActive();
  const badges: Badge[] = [
    {
      text: isDebugKey ? KEY_TYPE_LABELS[debugKey?.type ?? 'KEY_UP'] : ACTION_TYPE_LABELS[def.type],
      tone: 'muted',
    },
  ];
  if (isDebugKey) {
    badges.push({ text: 'Debug mode only', tone: 'info' });
    badges.push(getDebugCamBadge(debugKey?.enabledInDebugCam));
  } else {
    badges.push({ text: `Action map ${map.id}`, tone: 'muted' });
    badges.push(getDebugCamBadge(map.enabledInDebugCam));
  }
  if (!isActive) badges.push({ text: 'Inactive now', tone: 'warning' });

  const notes: ShortcutRow['notes'] = [];
  for (const binding of bindings) {
    const chords = getBindingChords(binding);
    if (!chords.length) continue;
    const user: AppKeyUser = {
      label: '',
      chords,
      ignoreModifiers:
        binding.device === 'KEYBOARD' && (binding.ignoreModifiers ?? map.context !== 'DEBUG'),
      isDebugOnly: isDebugKey,
    };
    notes.push(...getEngineKeyNotes(user, engineKeys));
  }

  return {
    key: `action:${map.id}:${actionId}`,
    inputs: bindings.map(getBindingInput),
    name: def.name || actionId,
    id: actionId,
    description: def.description,
    badges,
    notes,
    isInactive: !isActive,
  };
};

/** An action of an input map JSON whose map isn't there (deleted by app code, or not created
 * yet): its JSON's bindings, inactive. */
const getDeclaredActionRow = (def: InputMapDef, actionId: string): ShortcutRow => {
  const action = def.actions[actionId];
  const bindings = (def.bindings?.[actionId] ?? []) as readonly ActionBinding[];
  return {
    key: `declared:${def.id}:${actionId}`,
    inputs: bindings.map(getBindingInput),
    name: action.name || actionId,
    id: actionId,
    description: action.description,
    badges: [
      { text: ACTION_TYPE_LABELS[action.type], tone: 'muted' },
      { text: `Action map ${def.id}`, tone: 'muted' },
      { text: 'Declared, not created', tone: 'warning' },
    ],
    notes: [
      {
        text: `Its input map JSON declares it, but there's no action map “${def.id}” now (app code deleted it, or it isn't created yet).`,
        tone: 'info',
      },
    ],
    isInactive: true,
  };
};

/** The input map JSONs of the current scene (its `inputMaps`) and the app-wide ones whose maps
 * aren't there, each with whether it's the scene's. */
const getDeclaredOnlyMaps = (sceneId: string | null) => {
  const liveIds = new Set(getActionMaps().map((map) => map.id));
  const sceneDefs = sceneId === null ? [] : getSceneInputMapDefs(sceneId);
  return [
    ...sceneDefs.map((def) => ({ def, isSceneMap: true })),
    ...getAppInputMapDefs().map((def) => ({ def, isSceneMap: false })),
  ].filter(({ def }) => !liveIds.has(def.id));
};

/** The id of the group a key binding names (`BindingMeta.group`: a definition or an id). */
const getBindingGroupId = (group: InputGroupDef | string | undefined) =>
  typeof group === 'string' ? group : group?.id;

/** The groups of the app's maps and key bindings in the current scene, merged by id (the first
 * definition wins: the maps' and the bindings' own warnings are given where they're made). */
const getAppGroups = (sceneId: string | null) => {
  const groups = new Map<string, InputGroupDef>();
  for (const binding of getKeyBindings()) {
    if (isInScene(binding.sceneId, sceneId) && binding.group && typeof binding.group !== 'string') {
      addInputGroups(groups, [binding.group]);
    }
  }
  for (const map of getActionMaps()) {
    if (!isEngineMap(map) && isInScene(map.sceneId, sceneId))
      addInputGroups(groups, map.getGroups());
  }
  for (const { def } of getDeclaredOnlyMaps(sceneId)) addInputGroups(groups, def.groups ?? []);
  return groups;
};

/** The App tab: the app's key bindings and action maps' actions in the current scene, and the
 * actions of the input map JSONs (the scene's and the app-wide ones) whose maps aren't there,
 * marked as declared. One in a group (an action's `groupId`, a binding's `group`) is listed in
 * its group's section, merged by id across maps, with its scope as a badge; the rest by scope, as
 * without groups. */
export const getAppSections = (): ShortcutSection[] => {
  const sceneId = getCurrentSceneId();
  const engineKeys = getEngineKeys();
  const debugKeySceneIds = new Map(
    (getConfig().debugKeys || []).map((k) => [k.id, k.sceneId] as const)
  );
  const groups = getAppGroups(sceneId);

  const sceneRows: ShortcutRow[] = [];
  const globalRows: ShortcutRow[] = [];
  const debugOnlyRows: ShortcutRow[] = [];
  const groupedRows: { groupId: string; row: ShortcutRow }[] = [];
  /** Into its group's section (a hidden group's row nowhere): false for a row in no group */
  const addGrouped = (groupId: string | undefined, row: ShortcutRow, rowSceneId?: string) => {
    if (groupId === undefined || !groups.has(groupId)) return false;
    row.badges.push({ text: rowSceneId ? 'This scene' : 'All scenes', tone: 'muted' });
    groupedRows.push({ groupId, row });
    return true;
  };
  let otherSceneCount = 0;
  for (const binding of getKeyBindings()) {
    if (!isInScene(binding.sceneId, sceneId)) {
      otherSceneCount++;
      continue;
    }
    const row = getKeyBindingRow(binding, engineKeys);
    if (addGrouped(getBindingGroupId(binding.group), row, binding.sceneId)) continue;
    if (binding.sceneId) sceneRows.push(row);
    else globalRows.push(row);
  }
  for (const map of getActionMaps()) {
    if (isEngineMap(map)) continue;
    const isDebugKeys = map.id === APP_DEBUG_KEYS_ACTION_MAP_ID;
    for (const actionId of Object.keys(map.actions)) {
      const actionSceneId = isDebugKeys ? debugKeySceneIds.get(actionId) : map.sceneId;
      if (!isInScene(actionSceneId, sceneId)) {
        otherSceneCount++;
        continue;
      }
      const row = getActionRow(map, actionId, engineKeys);
      if (addGrouped(map.actions[actionId].groupId, row, actionSceneId)) continue;
      if (isDebugKeys) debugOnlyRows.push(row);
      else if (map.sceneId) sceneRows.push(row);
      else globalRows.push(row);
    }
  }
  for (const { def, isSceneMap } of getDeclaredOnlyMaps(sceneId)) {
    const rowSceneId = isSceneMap ? sceneId ?? undefined : undefined;
    for (const actionId of Object.keys(def.actions)) {
      const row = getDeclaredActionRow(def, actionId);
      if (addGrouped(def.actions[actionId].groupId, row, rowSceneId)) continue;
      if (isSceneMap) sceneRows.push(row);
      else globalRows.push(row);
    }
  }

  const otherScenesText = otherSceneCount
    ? ` ${otherSceneCount} key${otherSceneCount === 1 ? '' : 's'} of other scenes not listed.`
    : '';
  const scopeSections: ShortcutSection[] = [
    {
      key: 'aek-scene',
      title: `This scene${sceneId ? ` (${sceneId})` : ''}`,
      description: `Key bindings and action maps with this scene's sceneId: every mode, this scene only.${otherScenesText}`,
      rows: sceneRows,
    },
    {
      key: 'aek-global',
      title: 'All scenes',
      description:
        "Key bindings and action maps without a sceneId: every mode, every scene while they exist (a character's map lives as long as its character). Notice that if the scene that defines these keys has not been loaded yet, they are not listed here.",
      rows: globalRows,
    },
    {
      key: 'aek-debug-keys',
      title: 'Debug keys (CONFIG.ts)',
      description: 'Added with CONFIG.ts debugKeys: debug mode only, every scene.',
      rows: debugOnlyRows,
    },
  ];
  // Without groups every scope section shows, empty or not, as before groups
  if (!groupedRows.length) return scopeSections;
  if (!otherSceneCount && !sceneRows.length) scopeSections.shift();
  return [
    ...createGroupSections(groups, groupedRows),
    ...scopeSections.filter((section) => section.rows.length || section.key === 'aek-scene'),
  ];
};
