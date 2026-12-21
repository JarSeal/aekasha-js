// p387 N9
/**
 * What the animation data's create forms list, read from the development data when a dialog opens
 * (and on every open of a list): the animated imports with their folders, bones, clips and rigs,
 * the clip sets and the graphs, which "Copy of" copies. Pure over the data, so the forms' test
 * gives its own.
 */
import type { AnimationEditorData } from './editor/_dbg__AnimationEditorAssets';
import { getManifestBones, type GuessBone } from './_dbg__GuessBoneRoles';

/** An import with skins or clips, as the forms list it. */
export type AnimationCreateImport = {
  id: string;
  /** Its display name, else its id */
  name: string;
  /** Its JSON's folder (repo-relative, `/`-terminated), `''` without one */
  folder: string;
  /** Its skins' joints with their depths, none without a skin */
  bones: readonly GuessBone[];
  /** Its clips' names */
  clips: readonly string[];
  /** The id of the rig naming it, null without one */
  rigId: string | null;
};

/** An asset JSON as the development data has it (a set's or a graph's, with its id) */
export type AnimationCreateJson = Readonly<Record<string, unknown>>;

/** What the rig, clip set and graph create forms list and copy: getters, read when a dialog
 * opens and on every open of a list. */
export type AnimationCreateFormSources = {
  getImports: () => readonly AnimationCreateImport[];
  getClipSets: () => Readonly<Record<string, AnimationCreateJson>>;
  getGraphs: () => Readonly<Record<string, AnimationCreateJson>>;
};

/** A file's folder, `/`-terminated */
const getFolder = (sourcePath: string | undefined) =>
  sourcePath?.includes('/') ? sourcePath.slice(0, sourcePath.lastIndexOf('/') + 1) : '';

/**
 * The imports with skins or clips in the data's order: each one's folder, bones, clips and rig.
 * @param data the development data's sections the editor reads
 */
export const getAnimationCreateImports = (data: AnimationEditorData): AnimationCreateImport[] => {
  const rigs = Object.entries(data.rigs ?? {});
  return Object.values(data.importedAssets ?? {}).flatMap((asset) => {
    const manifest = asset.__animation;
    if (!manifest) return [];
    const rig = rigs.find(([, def]) => def.importedAsset === asset.id);
    return [
      {
        id: asset.id,
        name: asset.debugData?.name || asset.id,
        folder: getFolder(asset.__sourcePath),
        bones: manifest.skins.length ? getManifestBones(manifest) : [],
        clips: manifest.clips.map(({ name }) => name),
        rigId: rig?.[0] ?? null,
      },
    ];
  });
};

/**
 * The forms' sources over the development data, read anew at each call.
 * @param getData the development data's sections the editor reads
 */
export const createAnimationCreateSources = (
  getData: () => AnimationEditorData
): AnimationCreateFormSources => ({
  getImports: () => getAnimationCreateImports(getData()),
  getClipSets: () => (getData().clipSets ?? {}) as Record<string, AnimationCreateJson>,
  getGraphs: () => (getData().animGraphs ?? {}) as Record<string, AnimationCreateJson>,
});

/** The keys a copy doesn't take from its source: its id, names, schema and the gather's own */
const NOT_COPIED = new Set(['$schema', 'id', 'name', 'description', '__sourcePath']);

/**
 * A copy of a set's or a graph's JSON for a new file: every key but its id, name, description,
 * `$schema` and the gather's (`__sourcePath`), deep-copied; `{}` for none.
 */
export const copyAnimationJson = (json: AnimationCreateJson | undefined): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(json ?? {})
      .filter(([key]) => !NOT_COPIED.has(key))
      .map(([key, value]) => [key, structuredClone(value)])
  );
