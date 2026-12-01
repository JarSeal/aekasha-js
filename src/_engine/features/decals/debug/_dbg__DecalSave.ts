// p398 D2: the placed decals' save source. A scene JSON decal's edits (`AEK_debugDecals`) go into
// its scene JSON's own save entry, as an item of its `decals`, which the gather merges by id over
// the scene's list, field by field (as the texts', `features/text/debug/_dbg__TextSave.ts`). An
// item repeats the schema's required fields (its id, target, position, normal and source, and an
// atlas decal's material) and holds the fields that differ from the file's decal; a field the
// file writes that an edit set back to its default is null (the schema's way to undo it), and a
// text decal over the file's atlas one has a null material. `disabled` goes into the item's
// `entityOpts`, the file's other options kept (the merge replaces the whole object). A decal the
// scene JSON doesn't list has nowhere to go.
import { registerSaveSource, type SaveChange } from '../../../debug/SaveData';
import {
  findSceneFile,
  getLatestSaveEntry,
  toSaveEntryWrite,
} from '../../../debug/_dbg__SaveEntries';
import type { DecalEntityDef } from '../DecalSchema';
import {
  DECAL_EDIT_KEYS,
  readDecalDebugData,
  type DecalDebugEdits,
  type DecalEditKey,
} from './DecalDebugStorage';
import {
  clearDecalEdits,
  getSceneDecalValue,
  getSceneJsonDecal,
  refreshDecalDebugViews,
} from './_dbg__DecalEntityEdits';

/** The save source's id */
export const DECAL_SAVE_SOURCE_ID = 'decals';

type DecalItem = { id: string } & Record<string, unknown>;

/** Each collected change's scene, decal and saved keys, for `onSaved` */
const changeKeys = new WeakMap<SaveChange, { sceneId: string; decalId: string; keys: string[] }>();

const isEqual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A scene's `decals` list (a scene JSON's or an entry's), [] without one */
const getDecals = (holder: unknown): DecalItem[] => {
  const list = (holder as { decals?: unknown } | undefined)?.decals;
  return Array.isArray(list) ? (list as DecalItem[]) : [];
};

/** The edited keys whose values differ from the scene's decal (its latest entry applied) */
const getChangedKeys = (edits: DecalDebugEdits, scene: DecalEntityDef) =>
  (Object.keys(edits) as DecalEditKey[]).filter(
    (key) => !isEqual(edits[key], getSceneDecalValue(scene, key))
  );

/** Whether an item's field is the file's, both in the edits' form (the defaults filled in, a
 * colour by its value, a unit normal): an item's value set over the file's decal, then read */
const isFileValue = (key: string, value: unknown, fileItem: DecalItem) => {
  const file = fileItem as unknown as DecalEntityDef;
  const read = (def: DecalEntityDef) =>
    (DECAL_EDIT_KEYS as readonly string[]).includes(key)
      ? getSceneDecalValue(def, key as DecalEditKey)
      : def[key as keyof DecalEntityDef];
  return isEqual(read({ ...file, [key]: value }), read(file));
};

/** The item's entity options: the file's and the entry's, with `disabled` over them; undefined
 * when they're the file's */
const buildEntityOpts = (item: DecalItem, edits: DecalDebugEdits, fileItem: DecalItem) => {
  const fileOpts = (fileItem.entityOpts ?? {}) as Record<string, unknown>;
  const opts = { ...fileOpts, ...(item.entityOpts as Record<string, unknown> | undefined) };
  if (edits.disabled !== undefined) opts.disabled = edits.disabled;
  if (!opts.disabled && !fileOpts.disabled) delete opts.disabled;
  if (!fileOpts.disabled) delete fileOpts.disabled;
  return isEqual(opts, fileOpts) ? undefined : opts;
};

/** The fields an item always repeats (the schema's required ones), in the file's key order */
const REQUIRED_KEYS = ['id', 'target', 'position', 'normal', 'source'] as const;

/**
 * The decal's entry item: the latest entry's item with the edits over it, without the values the
 * file's decal has (its required fields kept); null when every value is the file's.
 */
const buildItem = (
  edits: DecalDebugEdits,
  entryItem: DecalItem | undefined,
  fileItem: DecalItem
) => {
  const { disabled: _disabled, ...fields } = edits;
  const item: DecalItem = { ...entryItem, ...fields, id: fileItem.id };
  const entityOpts = buildEntityOpts(item, edits, fileItem);
  const source = (item.source ?? fileItem.source) as DecalEntityDef['source'];
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(item)) {
    if (key === 'entityOpts' || (REQUIRED_KEYS as readonly string[]).includes(key)) continue;
    if (key === 'material' && source.kind === 'TEXT') continue;
    if (!isFileValue(key, value, fileItem)) kept[key] = value;
  }
  const isChanged =
    Object.keys(kept).length > 0 ||
    entityOpts !== undefined ||
    REQUIRED_KEYS.some((key) => !isEqual(item[key] ?? fileItem[key], fileItem[key]));
  if (!isChanged) return null;
  const result: Record<string, unknown> = {};
  for (const key of REQUIRED_KEYS) result[key] = item[key] ?? fileItem[key];
  if (source.kind === 'ATLAS') {
    result.material = item.material ?? fileItem.material;
    delete kept.material;
  } else if (fileItem.material != null) {
    result.material = null;
  }
  Object.assign(result, kept);
  if (entityOpts) result.entityOpts = entityOpts;
  return result as DecalItem;
};

/**
 * The scene's latest entry with the decal's item in its `decals`, in the list's place; the
 * list's other items as they are, an emptied list dropped.
 */
const buildEntry = (json: unknown, sceneId: string, decalId: string, edits: DecalDebugEdits) => {
  const fileItem = getDecals(json).find((decal) => decal.id === decalId);
  if (!fileItem) return null;
  const entry = getLatestSaveEntry(json, sceneId) ?? {};
  const decals = getDecals(entry);
  const index = decals.findIndex((decal) => decal.id === decalId);
  const item = buildItem(edits, decals[index], fileItem);
  const list = decals.filter((_, i) => i !== index);
  if (item) list.splice(index === -1 ? list.length : index, 0, item);
  if (list.length) entry.decals = list;
  else delete entry.decals;
  return toSaveEntryWrite(json, sceneId, entry);
};

/** Every kept edit that changes its scene's decal. */
export const collectDecalChanges = (): SaveChange[] => {
  const changes: SaveChange[] = [];
  for (const [sceneId, decals] of Object.entries(readDecalDebugData())) {
    for (const [decalId, edits] of Object.entries(decals)) {
      const scene = getSceneJsonDecal(sceneId, decalId);
      const summary = scene ? getChangedKeys(edits, scene) : Object.keys(edits);
      if (!summary.length) continue;
      const file = findSceneFile(sceneId);
      const unsaveable =
        'unsaveable' in file
          ? file.unsaveable
          : !scene
            ? "not in the scene JSON's decals"
            : undefined;
      const change: SaveChange = {
        id: `${sceneId}:${decalId}`,
        label: `Decal "${decalId}"`,
        scope: 'SCENE',
        sceneId,
        path: 'path' in file && !unsaveable ? file.path : null,
        ...(unsaveable ? { unsaveable } : {}),
        summary: summary.map((key) => `decals.${decalId}.${key}`),
        build: ({ json }) => buildEntry(json, sceneId, decalId, edits),
      };
      changeKeys.set(change, { sceneId, decalId, keys: Object.keys(edits) });
      changes.push(change);
    }
  }
  return changes;
};

/** Registers the placed decals' save source (the Decals tab's creation). */
export const registerDecalSaveSource = () =>
  registerSaveSource({
    id: DECAL_SAVE_SOURCE_ID,
    label: 'Decals',
    collect: collectDecalChanges,
    onSaved: (changes) => {
      for (const change of changes) {
        const keys = changeKeys.get(change);
        if (keys) clearDecalEdits(keys.sceneId, keys.decalId, keys.keys);
      }
      refreshDecalDebugViews();
    },
  });
