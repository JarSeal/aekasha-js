// "Add to scene"'s logic without a page (p844 D3): the scene JSON's lists of ids with their dev
// index types and groups, a list's ids and inline items as the JSON has them, which lists a dialog
// shows, an id the scene already has inline, and the JSON with the lists changed. Imports types
// only, so the forms' test (`devTools/`) checks the lists against the scene schema.
import type { CreateFormDef } from '../CreateForms';
import type { DevIndexRow } from '../DevFilesProtocol';

/** The dialog's groups, as the Plus menu's: the scene's entities, its look, its assets, the world */
export type SceneIdListGroup = 'SCENE' | 'RENDERING' | 'ASSETS' | 'WORLD';

/** A scene JSON list that takes ids */
export type SceneIdList = {
  /** The scene JSON's key (`'cameras'`) */
  list: string;
  /** Its field's label */
  label: string;
  /** The dev index types its ids are of (a texture's `texture`, `textureArray`, `textureAtlas`) */
  ref: readonly string[];
  group: SceneIdListGroup;
};

/** The groups in the dialog's order, with their legends */
export const SCENE_ID_LIST_GROUPS: readonly { group: SceneIdListGroup; label: string }[] = [
  { group: 'SCENE', label: 'Scene' },
  { group: 'RENDERING', label: 'Rendering' },
  { group: 'ASSETS', label: 'Assets' },
  { group: 'WORLD', label: 'World' },
];

/** Every scene JSON list that takes ids (the forms' test checks them against the scene schema);
 * `textureSetArrays`, `texts` and `decals` take entries, not ids */
export const SCENE_ID_LISTS: readonly SceneIdList[] = [
  { list: 'cameras', label: 'Cameras', ref: ['camera'], group: 'SCENE' },
  { list: 'lights', label: 'Lights', ref: ['light'], group: 'SCENE' },
  { list: 'inputMaps', label: 'Input maps', ref: ['inputMap'], group: 'SCENE' },
  { list: 'skyboxes', label: 'Sky boxes', ref: ['skybox'], group: 'RENDERING' },
  { list: 'fogs', label: 'Fogs', ref: ['fog'], group: 'RENDERING' },
  { list: 'postFx', label: 'PostFX passes', ref: ['postFx'], group: 'RENDERING' },
  {
    list: 'textures',
    label: 'Textures',
    ref: ['texture', 'textureArray', 'textureAtlas'],
    group: 'ASSETS',
  },
  { list: 'textureSets', label: 'Texture sets', ref: ['textureSet'], group: 'ASSETS' },
  { list: 'materials', label: 'Materials', ref: ['material'], group: 'ASSETS' },
  { list: 'mergeMaterials', label: 'Merge materials', ref: ['mergeMaterial'], group: 'ASSETS' },
  { list: 'geometries', label: 'Geometries', ref: ['geometry'], group: 'ASSETS' },
  { list: 'importedAssets', label: 'Imported assets', ref: ['importedAsset'], group: 'ASSETS' },
  { list: 'meshes', label: 'Meshes', ref: ['mesh'], group: 'ASSETS' },
  { list: 'impostors', label: 'Impostors', ref: ['impostor'], group: 'ASSETS' },
  { list: 'fonts', label: 'Fonts', ref: ['font'], group: 'ASSETS' },
  { list: 'animGraphs', label: 'Animation graphs', ref: ['animGraph'], group: 'ASSETS' },
  { list: 'clipSets', label: 'Clip sets', ref: ['clipSet'], group: 'ASSETS' },
  { list: 'terrainBlocks', label: 'Terrain blocks', ref: ['terrainBlock'], group: 'WORLD' },
  { list: 'scatters', label: 'Scatters', ref: ['scatter'], group: 'WORLD' },
  { list: 'decalSets', label: 'Decal sets', ref: ['decalSet'], group: 'WORLD' },
];

const isObj = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** An inline item's id: its own `id`, else its props' or its entity's app id (a camera's, a
 * light's, a mesh's) */
export const getInlineItemId = (item: unknown): string | null => {
  if (!isObj(item)) return null;
  const nested = [item, item.camProps, item.lightProps, item.props, item.entityOpts];
  for (const part of nested) {
    if (!isObj(part)) continue;
    const id = part.id ?? part.appId;
    if (typeof id === 'string' && id) return id;
  }
  return null;
};

/** A scene JSON list's ids and its inline items' ids (`null` for one without), in order */
export const readSceneIdList = (json: unknown, list: string) => {
  const items = isObj(json) && Array.isArray(json[list]) ? (json[list] as unknown[]) : [];
  return {
    ids: items.filter((item): item is string => typeof item === 'string'),
    inline: items.filter((item) => typeof item !== 'string').map(getInlineItemId),
  };
};

/** The lists the dialog's types go in: each file form's file type's (`.texture.json`: `texture`;
 * a scene entry form has none) */
export const getFormSceneLists = (defs: readonly CreateFormDef[]): string[] => {
  const types = new Set(
    defs.flatMap((def) =>
      def.kind === 'SCENE_ENTRY' ? [] : [def.suffix.replace(/^\./, '').replace(/\.json$/, '')]
    )
  );
  return SCENE_ID_LISTS.filter(({ ref }) => ref.some((type) => types.has(type))).map(
    ({ list }) => list
  );
};

/**
 * The lists a dialog shows: the asked ones (every one without), each only when the dev index has
 * an id of its types or the scene has items in it (a feature's list the app has no asset of isn't
 * shown).
 */
export const getShownSceneIdLists = (
  json: unknown,
  index: readonly DevIndexRow[],
  only?: readonly string[]
): SceneIdList[] => {
  const types = new Set(index.filter((row) => !row.sourceOnly).map((row) => row.type));
  return SCENE_ID_LISTS.filter(({ list, ref }) => {
    if (only && !only.includes(list)) return false;
    const { ids, inline } = readSceneIdList(json, list);
    return ids.length > 0 || inline.length > 0 || ref.some((type) => types.has(type));
  });
};

/** Why a list's ids can't be written: one the scene has inline in that list, or null */
export const validateSceneIdList = (
  ids: readonly string[],
  inline: readonly (string | null)[]
): string | null => {
  const clash = ids.find((id) => inline.includes(id));
  return clash ? `“${clash}” is inline in the scene already` : null;
};

/**
 * The scene JSON with each list's ids replaced by `values[list]`: an inline item and an id still
 * chosen kept where they were, the new ids appended in their order, a list emptied removed; the
 * rest as it was read (its `__saveData` too). A list `values` doesn't name is left
 * alone.
 */
export const applySceneIdLists = (
  json: Record<string, unknown>,
  values: Readonly<Record<string, readonly string[]>>
): Record<string, unknown> => {
  let next: Record<string, unknown> = { ...json };
  for (const [list, chosen] of Object.entries(values)) {
    const items = Array.isArray(json[list]) ? (json[list] as unknown[]) : [];
    const kept = items.filter((item) => typeof item !== 'string' || chosen.includes(item));
    const added = chosen.filter((id, index) => !items.includes(id) && chosen.indexOf(id) === index);
    const result = [...kept, ...added];
    if (result.length)
      next = list in next ? { ...next, [list]: result } : addKey(next, list, result);
    // A list emptied here goes; one that was empty (or missing) stays as it was
    else if (items.length) delete next[list];
  }
  return next;
};

/** An object with a new key before its gatherer's keys (`__saveData`), else last */
const addKey = (json: Record<string, unknown>, key: string, value: unknown) => {
  const entries = Object.entries(json);
  const at = entries.findIndex(([one]) => one.startsWith('__'));
  entries.splice(at < 0 ? entries.length : at, 0, [key, value]);
  return Object.fromEntries(entries);
};
