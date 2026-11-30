// p084 DD4, DD8; the record: p085 DD1
/**
 * The material editor's LocalStorage:
 * - the editor's UI state, `AEK_debugMatEditorUI`: the selected material, the selector's and the
 *   right drawer's state;
 * - one record per material, `AEK_debugMatEditorMat_<id>`: its overrides (the edited
 *   params and TSL inputs, and material layers' values such as `decals`), its editor settings and
 *   its camera pose here. The editor module owns
 *   the record: every write is a read, merge, write of the fields it changes, so the fields
 *   another part wrote are kept;
 * - the folder open states of the right drawer's tabs, `AEK_debugMatEditorTabsUI`, shared by
 *   every material (a material's clear doesn't reset them).
 */
import {
  lsGetItem,
  lsGetKeysWithPrefix,
  lsRemoveItem,
  lsSetItem,
} from '../../../utils/LocalAndSessionStorage';
import {
  createViewCameraLSStore,
  type ViewCameraPose,
  type ViewCameraStore,
} from '../_dbg__ViewCamera';
import type { EditorDrawerState } from '../_dbg__EditorDrawer';
import type { MaterialSelectorState } from './_dbg__MaterialEditorSelector';
import { SETUP_INPUTS } from './_dbg__MaterialEditorParams';
import {
  DEFAULT_MATERIAL_EDITOR_SETTINGS,
  normalizeMaterialEditorSetting,
  type MaterialEditorSettingKey,
  type MaterialEditorSettings,
} from './_dbg__MaterialEditorSettings';

export const MATERIAL_EDITOR_UI_LS_KEY = 'AEK_debugMatEditorUI';
export const MATERIAL_EDITOR_RECORD_LS_KEY_PREFIX = 'AEK_debugMatEditorMat_';
/** Not `${recordKey}UI` (the tabs' default): that would start with the record prefix. */
export const MATERIAL_EDITOR_TABS_UI_LS_KEY = 'AEK_debugMatEditorTabsUI';

/** The structure of 'AEK_debugMatEditorUI' in LocalStorage (the camera pose without a material is
 * the view camera's own, in 'AEK_debugViewCams'). */
export type MaterialEditorUIState = {
  selectedMaterialId: string | null;
  selector: Partial<MaterialSelectorState>;
  drawer: Partial<EditorDrawerState>;
};

/** A material's edits in the editor, deviation-only (a value the user changed): the shape of
 * `MaterialOverridesSchema`'s `params`, `nodes` and `inputs` (schemas/MaterialSchema.ts), with
 * JSON values only (colours as `#rrggbb`, numbers, booleans, vectors as `{ x, y(, z, w) }`), so it
 * can be written into the material JSON or its `__saveData` as it is. Its other keys are material
 * layers' values (`decals`), each the whole value: the record keeps them as the JSON's own keys,
 * and `layers` here holds them by key. */
export type MaterialEditorOverrides = {
  params?: Record<string, unknown>;
  nodes?: Record<string, Record<string, unknown>>;
  inputs?: Record<string, unknown>;
  /** A material layer's whole value by its key (`decals`): the record's other keys. */
  layers?: Record<string, unknown>;
};

/** The record's `overrides` keys that aren't a layer's */
const OVERRIDE_GROUP_KEYS = new Set(['params', 'nodes', 'inputs']);

/** Where a value of the record's overrides is: a `params` key, a TSL input as
 * `<group>.<input>` (eg. `colorNode.gridScale`; `setup.scale` for the material's `inputs`,
 * {@link SETUP_INPUTS}), or a material layer's key (`layers`: `decals`). */
export type MaterialOverrideSection = 'params' | 'nodes' | 'layers';

/** The structure of a material's 'AEK_debugMatEditorMat_<id>' record in LocalStorage. */
export type MaterialEditorRecord = {
  overrides?: MaterialEditorOverrides;
  /** The editor settings of this material, deviation-only (a value that differs from
   * `DEFAULT_MATERIAL_EDITOR_SETTINGS`). */
  settings?: Partial<MaterialEditorSettings>;
  /** The camera pose of this material (the view camera's pose key is the material id). */
  camera?: ViewCameraPose;
};

/** A record patch: a field set to undefined is removed. */
export type MaterialEditorRecordPatch = {
  [K in keyof MaterialEditorRecord]?: MaterialEditorRecord[K] | undefined;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** An object from LocalStorage, or an empty one (a missing or broken value). */
const readObject = (key: string) => {
  try {
    const value: unknown = lsGetItem(key, {});
    return isPlainObject(value) ? value : {};
  } catch {
    return {};
  }
};

/**
 * The LocalStorage key of a material's record.
 * @param materialId (string) a `*.material.json` id
 * @returns (string)
 */
export const getMaterialRecordKey = (materialId: string) =>
  MATERIAL_EDITOR_RECORD_LS_KEY_PREFIX + materialId;

/**
 * Reads a material's record (an empty one when it has none).
 * @param materialId (string) a `*.material.json` id
 * @returns ({@link MaterialEditorRecord})
 */
export const readMaterialRecord = (materialId: string) =>
  readObject(getMaterialRecordKey(materialId)) as MaterialEditorRecord;

/**
 * Merges a patch into a material's record and writes it; a record left empty is removed.
 * @param materialId (string) a `*.material.json` id
 * @param patch ({@link MaterialEditorRecordPatch}) the fields to set (undefined removes one)
 */
export const patchMaterialRecord = (materialId: string, patch: MaterialEditorRecordPatch) => {
  const record: Record<string, unknown> = { ...readMaterialRecord(materialId) };
  for (const [field, value] of Object.entries(patch)) {
    if (value === undefined) delete record[field];
    else record[field] = value;
  }
  const key = getMaterialRecordKey(materialId);
  if (Object.keys(record).length) lsSetItem(key, record);
  else lsRemoveItem(key);
};

/**
 * A material's overrides from its record: only the plain objects of the expected shape (a
 * hand-edited or older value is left out). The values themselves are checked where they are
 * applied, against the copy and the asset.
 * @param materialId (string) a `*.material.json` id
 * @returns ({@link MaterialEditorOverrides}) new objects, empty when it has none
 */
export const readMaterialOverrides = (materialId: string) => {
  const saved = readMaterialRecord(materialId).overrides as unknown;
  const params: Record<string, unknown> = {};
  const nodes: Record<string, Record<string, unknown>> = {};
  const inputs: Record<string, unknown> = {};
  const layers: Record<string, unknown> = {};
  if (isPlainObject(saved)) {
    if (isPlainObject(saved.params)) Object.assign(params, saved.params);
    if (isPlainObject(saved.nodes)) {
      for (const [socket, socketInputs] of Object.entries(saved.nodes)) {
        if (isPlainObject(socketInputs)) nodes[socket] = { ...socketInputs };
      }
    }
    if (isPlainObject(saved.inputs)) Object.assign(inputs, saved.inputs);
    for (const [key, value] of Object.entries(saved)) {
      if (!OVERRIDE_GROUP_KEYS.has(key) && value !== undefined) layers[key] = value;
    }
  }
  return { params, nodes, inputs, layers };
};

/** Writes the overrides back as the record keeps them (the layers as their own keys), emptied
 * groups left out, and an emptied `overrides` removed */
const writeMaterialOverrides = (
  materialId: string,
  { params, nodes, inputs, layers }: Required<MaterialEditorOverrides>
) => {
  const overrides: Record<string, unknown> = {};
  if (Object.keys(params).length) overrides.params = params;
  if (Object.keys(nodes).length) overrides.nodes = nodes;
  if (Object.keys(inputs).length) overrides.inputs = inputs;
  for (const [key, value] of Object.entries(layers)) {
    if (value !== undefined) overrides[key] = value;
  }
  patchMaterialRecord(materialId, {
    overrides: Object.keys(overrides).length ? overrides : undefined,
  });
};

/**
 * Sets or removes one value of a material's overrides (read, merge, write); emptied objects are
 * removed, and so is an emptied record.
 * @param materialId (string) a `*.material.json` id
 * @param section ({@link MaterialOverrideSection})
 * @param path (string) a `params` key, `<group>.<input>` for `nodes` (`setup.<input>` for the
 * material's `inputs`), or a layer's key for `layers` (`decals`: its whole value)
 * @param value (unknown) a JSON value, or undefined to remove it (the asset's value applies again)
 */
export const setMaterialOverride = (
  materialId: string,
  section: MaterialOverrideSection,
  path: string,
  value: unknown
) => {
  const overrides = readMaterialOverrides(materialId);
  const { params, nodes, inputs, layers } = overrides;
  if (section === 'params') {
    if (value === undefined) delete params[path];
    else params[path] = value;
  } else if (section === 'layers') {
    // A group's key isn't a layer's: it would be read back as that group
    if (OVERRIDE_GROUP_KEYS.has(path)) return;
    if (value === undefined) delete layers[path];
    else layers[path] = value;
  } else {
    const dotIndex = path.indexOf('.');
    if (dotIndex <= 0) return;
    const socket = path.slice(0, dotIndex);
    const input = path.slice(dotIndex + 1);
    const groupInputs = socket === SETUP_INPUTS ? inputs : (nodes[socket] ??= {});
    if (value === undefined) delete groupInputs[input];
    else groupInputs[input] = value;
    if (socket !== SETUP_INPUTS && !Object.keys(groupInputs).length) delete nodes[socket];
  }
  writeMaterialOverrides(materialId, overrides);
};

/**
 * A material's settings: its record's valid ones over the defaults (a value of the wrong kind, a
 * hand-edited or older one, is left out, so its default applies).
 * @param materialId (string | null) a `*.material.json` id, null for the defaults
 * @returns ({@link MaterialEditorSettings}) a new object
 */
export const readMaterialSettings = (materialId: string | null): MaterialEditorSettings => {
  const settings = { ...DEFAULT_MATERIAL_EDITOR_SETTINGS };
  const saved = materialId ? (readMaterialRecord(materialId).settings as unknown) : undefined;
  if (!isPlainObject(saved)) return settings;
  for (const [key, value] of Object.entries(saved)) {
    const valid = normalizeMaterialEditorSetting(key, value);
    if (valid !== undefined) (settings as Record<string, unknown>)[key] = valid;
  }
  return settings;
};

/**
 * Saves one setting of a material (read, merge, write), deviation-only: a value equal to the
 * default is removed, and so is an emptied `settings` (and an emptied record).
 * @param materialId (string) a `*.material.json` id
 * @param key ({@link MaterialEditorSettingKey})
 * @param value (unknown) a valid setting value
 */
export const setMaterialSetting = (
  materialId: string,
  key: MaterialEditorSettingKey,
  value: unknown
) => {
  const saved = readMaterialRecord(materialId).settings as unknown;
  const settings: Record<string, unknown> = isPlainObject(saved) ? { ...saved } : {};
  if (value === DEFAULT_MATERIAL_EDITOR_SETTINGS[key]) delete settings[key];
  else settings[key] = value;
  patchMaterialRecord(materialId, {
    settings: Object.keys(settings).length ? settings : undefined,
  });
};

/**
 * The ids of the materials that have a record.
 * @returns (string[])
 */
export const getMaterialRecordIds = () =>
  lsGetKeysWithPrefix(MATERIAL_EDITOR_RECORD_LS_KEY_PREFIX).map((key) =>
    key.slice(MATERIAL_EDITOR_RECORD_LS_KEY_PREFIX.length)
  );

/**
 * Removes the record of every material (the editor's UI state and the tabs' folder states stay).
 */
export const clearAllMaterialRecords = () => {
  for (const id of getMaterialRecordIds()) lsRemoveItem(getMaterialRecordKey(id));
};

/**
 * The editor camera's store: a material's pose in its record (`camera`), the view's own pose
 * (`null`, no material selected) in the view camera's default store ('AEK_debugViewCams').
 * @param viewId (string) the material editor's view id
 * @returns ({@link ViewCameraStore})
 */
export const createMaterialCameraStore = (viewId: string): ViewCameraStore => {
  const viewStore = createViewCameraLSStore(viewId);
  return {
    // The view camera validates what it loads
    load: (key) => (key === null ? viewStore.load(null) : readMaterialRecord(key).camera),
    save: (key, pose) => {
      if (key === null) viewStore.save(null, pose);
      else patchMaterialRecord(key, { camera: pose });
    },
    clear: (key) => {
      if (key === null) {
        viewStore.clear(null);
      } else if (key !== undefined) {
        patchMaterialRecord(key, { camera: undefined });
      } else {
        viewStore.clear();
        for (const id of getMaterialRecordIds()) patchMaterialRecord(id, { camera: undefined });
      }
    },
  };
};

const pickBoolean = (value: unknown) => (typeof value === 'boolean' ? value : undefined);
const pickString = (value: unknown) => (typeof value === 'string' ? value : undefined);
const pickNumber = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** Drops the undefined values, so a state's own defaults apply to them. */
const withoutUndefined = <T extends Record<string, unknown>>(obj: T) =>
  Object.fromEntries(Object.entries(obj).filter(([, value]) => value !== undefined)) as Partial<T>;

/**
 * Reads the editor's UI state; values of the wrong type (a hand-edited or older value) are left
 * out, so their defaults apply.
 * @returns ({@link MaterialEditorUIState})
 */
export const readMaterialEditorUIState = (): MaterialEditorUIState => {
  const saved = readObject(MATERIAL_EDITOR_UI_LS_KEY);
  const selector = isPlainObject(saved.selector) ? saved.selector : {};
  const drawer = isPlainObject(saved.drawer) ? saved.drawer : {};
  const scrollPos: Record<string, number> = {};
  if (isPlainObject(drawer.scrollPos)) {
    for (const [tabId, value] of Object.entries(drawer.scrollPos)) {
      const pos = pickNumber(value);
      if (pos !== undefined) scrollPos[tabId] = pos;
    }
  }
  return {
    selectedMaterialId: pickString(saved.selectedMaterialId) ?? null,
    selector: withoutUndefined({
      isOpen: pickBoolean(selector.isOpen),
      filterText: pickString(selector.filterText),
      scrollTop: pickNumber(selector.scrollTop),
      height: pickNumber(selector.height),
    }),
    drawer: withoutUndefined({
      isOpen: pickBoolean(drawer.isOpen),
      currentTabId: pickString(drawer.currentTabId),
      scrollPos,
      width: pickNumber(drawer.width),
    }),
  };
};

/**
 * Writes the editor's UI state.
 * @param state ({@link MaterialEditorUIState})
 */
export const writeMaterialEditorUIState = (state: MaterialEditorUIState) => {
  lsSetItem(MATERIAL_EDITOR_UI_LS_KEY, state);
};
