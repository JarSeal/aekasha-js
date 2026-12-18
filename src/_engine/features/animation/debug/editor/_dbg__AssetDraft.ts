// p387 Phase 2 (section 1), N1, N2
/**
 * The animation editor's document drafts, pure: a rig's, a clip set's or a graph's JSON as the
 * editor changed it, per type and id `{ base, json }` (`AEK_debugAnimEditor`'s `assetDrafts`):
 * `base` the file's JSON when the first edit was made (the development data's, which is the file's
 * without its `$schema`, its `id` always written), `json` the edited document. An edit replaces one
 * value at a JSON path (`setDraftValue`); a draft that comes back to its base is dropped. The save
 * writes `json` only while the file is still `base` (`isFileUnchanged`), in the file's key order
 * (`toWrittenJson`). The editor reads the project's data with the drafts over it
 * (`createDraftOverlay`), so what's edited is what it shows and runs.
 * Arrays: an edit replaces an item at its index, never adds or removes one; an item added, removed
 * or moved is an edit of the whole array (a path's indices are positions, which such an edit
 * moves, so its undo couldn't find its item).
 */
import { isPlainObject } from '../../../../debug/editors/_dbg__EditorUIState';

/** The document types the editor drafts, by their tables' names in the data. */
export const ASSET_DRAFT_TYPES = ['rigs', 'clipSets', 'animGraphs'] as const;

export type AssetDraftType = (typeof ASSET_DRAFT_TYPES)[number];

/** A JSON object: a document, or one of its parts. */
export type Json = Record<string, unknown>;

/** A value's place in a document: keys and array indices from its root (`[]` the document). */
export type JsonPath = readonly (string | number)[];

/** One asset's draft: the file's JSON when it began, and the document as edited. */
export type AssetDraft = { base: Json; json: Json };

/** The drafts by type, then by id. */
export type AssetDrafts = { [T in AssetDraftType]: Record<string, AssetDraft> };

/** What each type is called in a text */
export const ASSET_DRAFT_LABELS: Record<AssetDraftType, string> = {
  rigs: 'Rig',
  clipSets: 'Clip set',
  animGraphs: 'Animation graph',
};

/** No drafts. */
export const createAssetDrafts = (): AssetDrafts => ({ rigs: {}, clipSets: {}, animGraphs: {} });

/**
 * Whether two JSON values are the same: objects with the same keys in any order (a key holding
 * undefined as one left out), arrays item by item.
 */
export const isSameJson = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => isSameJson(item, b[i]));
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const keysA = Object.keys(a).filter((key) => a[key] !== undefined);
  const keysB = Object.keys(b).filter((key) => b[key] !== undefined);
  return keysA.length === keysB.length && keysA.every((key) => isSameJson(a[key], b[key]));
};

/** The value at a path, undefined when the path leads nowhere. */
export const readJsonPath = (json: unknown, path: JsonPath): unknown => {
  let value = json;
  for (const key of path) {
    if (Array.isArray(value) && typeof key === 'number') value = value[key];
    else if (isPlainObject(value) && typeof key === 'string') value = value[key];
    else return undefined;
  }
  return value;
};

/** The path as a text: `layers.0.states.walk` */
export const formatJsonPath = (path: JsonPath) => (path.length ? path.join('.') : '(the file)');

/**
 * A copy of a document with the value at a path replaced (`undefined` takes an object's key out),
 * the parts off the path shared. Throws for a path whose parent isn't there, or an array index
 * that isn't an item (see the module's Arrays).
 */
export const writeJsonPath = (json: unknown, path: JsonPath, value: unknown): unknown => {
  if (!path.length) return value;
  const [key, ...rest] = path;
  if (Array.isArray(json) && typeof key === 'number') {
    // An item is only replaced: undefined is a key taken out of it, never the item
    if (key < 0 || key >= json.length || (!rest.length && value === undefined)) {
      throw new Error(
        `${key} isn't an item to replace (an array is edited whole to add or remove)`
      );
    }
    const copy = [...json];
    copy[key] = writeJsonPath(json[key], rest, value);
    return copy;
  }
  if (isPlainObject(json) && typeof key === 'string') {
    const copy: Json = { ...json };
    const next = rest.length ? writeJsonPath(json[key], rest, value) : value;
    if (next === undefined) delete copy[key];
    else copy[key] = next;
    return copy;
  }
  throw new Error(`there's no ${typeof key === 'number' ? 'array' : 'object'} to hold ${key}`);
};

/** An asset's draft, if it has one. */
export const getAssetDraft = (drafts: AssetDrafts, type: AssetDraftType, id: string) =>
  drafts[type][id] as AssetDraft | undefined;

/** An asset's document as the editor has it: its draft's, else the file's (null without either). */
export const getAssetDocument = (
  drafts: AssetDrafts,
  type: AssetDraftType,
  id: string,
  file: Json | null
): Json | null => getAssetDraft(drafts, type, id)?.json ?? file;

/**
 * Writes a value at a path into an asset's draft, which begins at the file's JSON when there's
 * none, and is dropped when its document comes back to its base. Throws as `writeJsonPath`.
 * @param file the file's JSON (the development data's), the draft's base when it begins
 */
export const setDraftValue = (
  drafts: AssetDrafts,
  type: AssetDraftType,
  id: string,
  file: Json,
  path: JsonPath,
  value: unknown
) => {
  const draft = getAssetDraft(drafts, type, id) ?? { base: file, json: file };
  const json = writeJsonPath(draft.json, path, value);
  if (!isPlainObject(json)) throw new Error('a document is a JSON object');
  if (isSameJson(json, draft.base)) delete drafts[type][id];
  else drafts[type][id] = { base: draft.base, json };
};

/** A draft taken out by {@link pruneAssetDrafts}, and why. */
export type PrunedAssetDraft = {
  type: AssetDraftType;
  id: string;
  /** `SAVED`: the file holds the draft's document; `GONE`: no file has the id */
  reason: 'SAVED' | 'GONE';
};

/**
 * Takes out of the drafts those the files hold now (a save, the file edited by hand to it) and
 * those of an asset no file has any more. A draft whose file changed otherwise stays: its save is
 * refused, and the editor offers to discard it.
 * @param getFile an asset's file JSON (the development data's), null when there's none
 * @returns the drafts taken out
 */
export const pruneAssetDrafts = (
  drafts: AssetDrafts,
  getFile: (type: AssetDraftType, id: string) => Json | null
): PrunedAssetDraft[] => {
  const pruned: PrunedAssetDraft[] = [];
  for (const type of ASSET_DRAFT_TYPES) {
    for (const [id, draft] of Object.entries(drafts[type])) {
      const file = getFile(type, id);
      if (file && !isSameJson(file, draft.json)) continue;
      delete drafts[type][id];
      pruned.push({ type, id, reason: file ? 'SAVED' : 'GONE' });
    }
  }
  return pruned;
};

/** The drafts as read back from localStorage: what isn't a draft of a known type is left out. */
export const parseAssetDrafts = (value: unknown): AssetDrafts => {
  const drafts = createAssetDrafts();
  if (!isPlainObject(value)) return drafts;
  for (const type of ASSET_DRAFT_TYPES) {
    const byId = value[type];
    if (!isPlainObject(byId)) continue;
    for (const [id, draft] of Object.entries(byId)) {
      if (isPlainObject(draft) && isPlainObject(draft.base) && isPlainObject(draft.json)) {
        drafts[type][id] = { base: draft.base, json: draft.json };
      }
    }
  }
  return drafts;
};

/** An asset's JSON as its file has it, from the development data's entry (without its path). */
export const toFileJson = (entry: object): Json => {
  const { __sourcePath: _, ...json } = entry as Json;
  return json;
};

/**
 * Whether a file as read now (its JSON) is still the draft's base: its `$schema` aside, and a file
 * without an `id` as one with the asset's (the development data writes it).
 */
export const isFileUnchanged = (base: Json, file: Json, id: string) => {
  const { $schema: _, ...json } = file;
  return isSameJson(base, { ...json, id: json.id ?? id });
};

/** A value with its objects' keys in the order `like`'s have them (theirs first, new ones after) */
const orderLike = (value: unknown, like: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map((item, i) => orderLike(item, Array.isArray(like) ? like[i] : undefined));
  }
  if (!isPlainObject(value)) return value;
  const ordered: Json = {};
  const known = isPlainObject(like) ? Object.keys(like).filter((key) => key in value) : [];
  for (const key of [...known, ...Object.keys(value).filter((key) => !known.includes(key))]) {
    ordered[key] = orderLike(value[key], isPlainObject(like) ? like[key] : undefined);
  }
  return ordered;
};

/**
 * A draft's document as its file is written: its keys in the file's order where the file has them
 * (a hand-ordered file changes only where the document did), the file's `$schema` first, and the
 * `id` left out when the file has none and it's still the asset's.
 */
export const toWrittenJson = (json: Json, file: Json, id: string): Json => {
  const { $schema, ...rest } = orderLike(json, file) as Json;
  if (file.id === undefined && rest.id === id) delete rest.id;
  return file.$schema === undefined && $schema === undefined
    ? rest
    : { $schema: file.$schema ?? $schema, ...rest };
};

/** Where a path is too deep to list: its first parts name the change */
const CHANGED_PATH_DEPTH = 4;

/**
 * The paths where a document differs from its base, as texts (`sockets.weaponR.position`), each
 * the shallowest that names one change, no deeper than four parts: a save's summary.
 */
export const listChangedPaths = (base: unknown, json: unknown, path: JsonPath = []): string[] => {
  if (isSameJson(base, json)) return [];
  if (path.length < CHANGED_PATH_DEPTH) {
    if (isPlainObject(base) && isPlainObject(json)) {
      const keys = [...new Set([...Object.keys(base), ...Object.keys(json)])];
      return keys.flatMap((key) => listChangedPaths(base[key], json[key], [...path, key]));
    }
    if (Array.isArray(base) && Array.isArray(json) && base.length === json.length) {
      return base.flatMap((item, i) => listChangedPaths(item, json[i], [...path, i]));
    }
  }
  return [formatJsonPath(path)];
};

/** The tables of the data the drafts go over. */
export type DraftedTables = { [T in AssetDraftType]?: Readonly<Record<string, object>> };

/**
 * Makes the overlay of the drafts on the project's data: the data with each drafted asset's entry
 * its draft's document (with the file's path), the rest the data's own objects. Memoized: the same
 * object back while the data and every draft's document are the same objects, and each drafted
 * entry the same object while its document is (a graph's compile is cached per definition object).
 * A draft of an id the data doesn't have is left out.
 */
export const createDraftOverlay = () => {
  const entries = new WeakMap<Json, object>();
  let lastData: unknown = null;
  let lastDocs: Json[] = [];
  let lastResult: unknown = null;
  return <D extends DraftedTables>(data: D, drafts: AssetDrafts): D => {
    const docs = ASSET_DRAFT_TYPES.flatMap((type) =>
      Object.entries(drafts[type])
        .filter(([id]) => data[type]?.[id])
        .map(([, draft]) => draft.json)
    );
    if (
      data === lastData &&
      docs.length === lastDocs.length &&
      docs.every((d, i) => d === lastDocs[i])
    ) {
      return lastResult as D;
    }
    let result = data;
    for (const type of ASSET_DRAFT_TYPES) {
      const table = data[type];
      const drafted = Object.entries(drafts[type]).filter(([id]) => table?.[id]);
      if (!table || !drafted.length) continue;
      const next: Record<string, object> = { ...table };
      for (const [id, { json }] of drafted) {
        let entry = entries.get(json);
        if (!entry) {
          const { __sourcePath } = table[id] as { __sourcePath?: string };
          entry = { ...json, ...(__sourcePath !== undefined && { __sourcePath }) };
          entries.set(json, entry);
        }
        next[id] = entry;
      }
      result = { ...result, [type]: next };
    }
    lastData = data;
    lastDocs = docs;
    lastResult = result;
    return result;
  };
};
