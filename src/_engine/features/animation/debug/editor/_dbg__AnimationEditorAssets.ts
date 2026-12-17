// p383 V11, V12, V13
/**
 * The animation editor's project data, pure over the development data: the models it shows, the
 * clips each plays (its own, and those of the clip libraries made for its rig) with the clip sets
 * that describe them, and the material each is drawn with.
 */
import type { EditorSelectorEntry } from '../../../../debug/editors/_dbg__EditorSelector';
import type { MaterialAsset } from '../../../../schemas/MaterialSchema';
import type { ImportAssetParams } from '../../../../kernel/assets/import/ImportTypes';
import type { AnimationManifest } from '../../../../schemas/AnimationManifestSchema';
import type { SceneAnimGraphDef, SceneRigDef } from '../../AnimationSchema';
import type { ClipDef, ClipSetDef } from '../../graph/AnimGraphTypes';
import type { AnimationMount } from '../../AnimationTypes';
import type { BodyConfig } from './_dbg__BodyMotion';

/** An imported asset as the development data has it: its params, its animation manifest (an import
 * with skins or clips) and what it draws, in bytes. */
export type ImportedAssetData = ImportAssetParams & {
  id: string;
  debugData?: { name?: string; description?: string };
  __sourcePath?: string;
  __animation?: AnimationManifest;
  __vramBytes?: { in: number; out: number };
};

type CharacterData = {
  visual?: { mesh?: string; material?: string };
  animation?: { graph: string; clipSets?: readonly string[]; mount?: AnimationMount };
  controller?: { kind: string; params?: { config?: Partial<BodyConfig> } };
  brain?: { kind: string; params?: { turnToMoveDirection?: boolean } } | null;
};

/** The sections of the development data the editor reads (a production-gathered build has none). */
export type AnimationEditorData = {
  importedAssets?: Record<string, ImportedAssetData>;
  materials?: Record<string, MaterialAsset>;
  characters?: Record<string, CharacterData>;
  clipSets?: Record<string, ClipSetDef>;
  rigs?: Record<string, SceneRigDef>;
  /** The graphs: the sandbox's, and their sync groups, which a clip's markers make a map for */
  animGraphs?: Record<string, SceneAnimGraphDef>;
};

/** A clip by the import it's in: a model's own or a library's. */
export type EditorClipRef = { importId: string; name: string };

/** A clip a model can play, as the Clips tab lists it. */
export type EditorClip = EditorClipRef & {
  /** Unique over every import */
  key: string;
  /** In seconds */
  duration: number;
  /** Its keys a second, null for one of single keys */
  frameRate: number | null;
  /** Its root's speed on the ground in metres a second, 0 for a clip in place */
  speed: number;
  /** The clip sets that hold metadata of it (markers, notifies, a speed, contacts) */
  clipSets: string[];
  /** The clip sets naming it, with metadata or not: those the editor edits its metadata in */
  namingSets: string[];
};

/** The clips of one import: the model's own, or a library's. */
export type EditorClipGroup = { importId: string; title: string; clips: EditorClip[] };

/** A model's material in the Stage tab: a project material's id, a neutral one, or the one the
 * model's character has. */
export const CHARACTER_MATERIAL = '';
export const NEUTRAL_MATERIAL = '__neutral';

/** The share of a library's bones a model has to have for its clips to be the model's */
const MIN_LIBRARY_FIT = 0.8;

const getName = ({ id, debugData }: ImportedAssetData) => debugData?.name || id;

/** Whether an import draws something: a clip library (a skeleton and its clips) has no vertices.
 * An import whose sizes aren't known counts as a model. */
const hasMeshes = (asset: ImportedAssetData) => asset.__vramBytes?.in !== 0;

const getAnimated = (data: AnimationEditorData) =>
  Object.values(data.importedAssets ?? {}).filter((asset) => asset.__animation);

/**
 * The models: every import with a skin or a node animation that draws something, in the data's
 * order.
 */
export const getAnimationModels = (data: AnimationEditorData): ImportedAssetData[] =>
  getAnimated(data).filter(hasMeshes);

/** The clip libraries: imports with clips and nothing to draw. */
export const getClipLibraries = (data: AnimationEditorData): ImportedAssetData[] =>
  getAnimated(data).filter((asset) => !hasMeshes(asset) && asset.__animation!.clips.length > 0);

/** Whether an import is a skeleton alone (a clip library), so nothing but its bones shows. */
export const isSkeletonOnly = (asset: ImportedAssetData) => !hasMeshes(asset);

/** The names of a library's bones: its skins' joints, without a skin its animated nodes (the
 * manifest doesn't say which of them each clip moves) */
const getBoneNames = ({ nodes, skins }: AnimationManifest) => {
  const joints = new Set(skins.flatMap((skin) => skin.joints));
  return nodes.filter((_, index) => !joints.size || joints.has(index)).map(({ name }) => name);
};

/** The share of a library's bones a model has by name, 0-1. */
export const getLibraryFit = (library: ImportedAssetData, model: ImportedAssetData) => {
  if (!library.__animation || !model.__animation) return 0;
  const bones = getBoneNames(library.__animation);
  const modelNodes = new Set(model.__animation.nodes.map(({ name }) => name));
  return bones.length ? bones.filter((name) => modelNodes.has(name)).length / bones.length : 0;
};

const isFitting = (library: ImportedAssetData, model: ImportedAssetData) =>
  getLibraryFit(library, model) >= MIN_LIBRARY_FIT;

// p383 V12
/** The clip libraries no model fits: each is shown as its skeleton. */
export const getSkeletonModels = (data: AnimationEditorData): ImportedAssetData[] => {
  const models = getAnimationModels(data);
  return getClipLibraries(data).filter(
    (library) => !models.some((model) => isFitting(library, model))
  );
};

/** An import the editor can show, by its id: a model, or a library no model fits. */
export const findEditorModel = (data: AnimationEditorData, id: string | null) =>
  [...getAnimationModels(data), ...getSkeletonModels(data)].find((asset) => asset.id === id);

/** A model's rig JSON (its roles and sockets), undefined without one. */
export const getModelRig = (data: AnimationEditorData, importId: string) =>
  Object.values(data.rigs ?? {}).find(({ importedAsset }) => importedAsset === importId);

export const getClipKey = ({ importId, name }: EditorClipRef) => `${importId}/${name}`;

/** The clip sets naming each clip, and those holding metadata of it, by the clip's key. A set's
 * bare clip names are its `importId`'s, without one the model's own. */
const getClipSetsByClip = (data: AnimationEditorData, modelId: string) => {
  const naming = new Map<string, Set<string>>();
  const holding = new Map<string, Set<string>>();
  const addTo = (map: Map<string, Set<string>>, key: string, setId: string) =>
    map.set(key, (map.get(key) ?? new Set()).add(setId));
  for (const [setId, set] of Object.entries(data.clipSets ?? {})) {
    const add = (def: ClipDef) => {
      const clip = typeof def === 'object' && 'clip' in def ? def.clip : def;
      const key = getClipKey(
        typeof clip === 'string' ? { importId: set.importId ?? modelId, name: clip } : clip
      );
      addTo(naming, key, setId);
      if (typeof def === 'string' || !('clip' in def)) return;
      if (!def.markers && !def.notifies && def.speed === undefined && !def.contacts) return;
      addTo(holding, key, setId);
    };
    for (const slot of Object.values(set.clips)) {
      if (typeof slot === 'object' && 'variants' in slot) slot.variants.forEach((v) => add(v.clip));
      else add(slot);
    }
  }
  return { naming, holding };
};

/** A model's clips by import: its own first, then each library's that fits its rig. An import
 * without clips isn't listed. */
export const getClipGroups = (data: AnimationEditorData, modelId: string): EditorClipGroup[] => {
  const model = data.importedAssets?.[modelId];
  if (!model?.__animation) return [];
  const { naming, holding } = getClipSetsByClip(data, modelId);
  const libraries = getClipLibraries(data).filter(
    (library) => library !== model && isFitting(library, model)
  );
  return [model, ...libraries]
    .filter((asset) => asset.__animation!.clips.length > 0)
    .map((asset) => ({
      importId: asset.id,
      title: asset === model ? 'Own clips' : getName(asset),
      clips: asset.__animation!.clips.map(({ name, duration, frameRate, rootMotion }) => {
        const key = getClipKey({ importId: asset.id, name });
        return {
          importId: asset.id,
          name,
          key,
          duration,
          frameRate,
          speed: rootMotion?.speed ?? 0,
          clipSets: [...(holding.get(key) ?? [])],
          namingSets: [...(naming.get(key) ?? [])],
        };
      }),
    }));
};

/** The clip a model plays after another model's: the same one when the model has it (a library
 * both fit), else the first of its name, null without one. */
export const findMatchingClip = (
  groups: readonly EditorClipGroup[],
  clip: EditorClipRef
): EditorClip | null => {
  const named = groups.flatMap(({ clips }) => clips).filter(({ name }) => name === clip.name);
  return named.find(({ importId }) => importId === clip.importId) ?? named[0] ?? null;
};

/** The clip a model starts with: its own first one. A library's isn't taken: it would be loaded
 * before anyone picked it. */
export const getFirstOwnClip = (
  groups: readonly EditorClipGroup[],
  modelId: string
): EditorClip | null => groups.find(({ importId }) => importId === modelId)?.clips[0] ?? null;

/** A clip's figures: "1.33 s · 1.01 m/s", the speed for a clip whose root travels. */
export const formatClipFigures = ({ duration, speed }: EditorClip) =>
  `${duration.toFixed(2)} s${speed >= 0.005 ? ` · ${speed.toFixed(2)} m/s` : ''}`;

/** A name's initials: of its first two words, else its first two letters */
const getInitials = (name: string) => {
  const words = name.split(/[\s_-]+/).filter(Boolean);
  const initials = words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2);
  return initials.toUpperCase();
};

// p383 V12
/**
 * The selector's cards: the models, and each library no model fits, which shows as its skeleton.
 */
export const getModelEntries = (data: AnimationEditorData): EditorSelectorEntry[] => {
  const toEntry = (asset: ImportedAssetData): EditorSelectorEntry => {
    const clipCount = getClipGroups(data, asset.id).reduce((n, { clips }) => n + clips.length, 0);
    const name = getName(asset);
    return {
      id: asset.id,
      name,
      initials: getInitials(name),
      badges: [{ label: `${clipCount} ${clipCount === 1 ? 'clip' : 'clips'}` }],
      sourcePath: asset.__sourcePath,
      description: asset.debugData?.description,
    };
  };
  return [
    ...getAnimationModels(data).map(toEntry),
    ...getSkeletonModels(data).map((library) => {
      const entry = toEntry(library);
      return { ...entry, badges: [...entry.badges!, { label: 'skeleton' }] };
    }),
  ];
};

/** The id of the material the first character asset with this import as its visual names, null
 * without one. */
export const getCharacterMaterialId = (
  data: AnimationEditorData,
  importId: string
): string | null => {
  for (const { visual } of Object.values(data.characters ?? {})) {
    const id = visual?.mesh === importId ? visual.material : undefined;
    if (id && data.materials?.[id]) return id;
  }
  return null;
};

/**
 * A model's material: the chosen one, by default its character's, null for a neutral one (also the
 * default of a model no character has). The gather's own fields are left out.
 */
export const getModelMaterial = (
  data: AnimationEditorData,
  importId: string,
  choice: string = CHARACTER_MATERIAL
): MaterialAsset | null => {
  if (choice === NEUTRAL_MATERIAL) return null;
  // A choice that's gone from the project falls back to the default
  const asset =
    data.materials?.[choice] ?? data.materials?.[getCharacterMaterialId(data, importId) ?? ''];
  if (!asset) return null;
  const props: Record<string, unknown> = { ...asset };
  for (const key of ['$schema', '__sourcePath', '__saveData']) delete props[key];
  return props as MaterialAsset;
};

/** Types a mesh isn't drawn with */
const NOT_MESH_MATERIAL = /^(LINE|POINTS|SPRITE|SHADOW|DEPTH|DISTANCE)/;

/** Whether a model can be drawn with a material: a mesh's, and no terrain one (its set array is
 * built by the scene that has the terrain) */
const isModelMaterial = (material: MaterialAsset) =>
  !NOT_MESH_MATERIAL.test(material.type) &&
  !('inputs' in material && JSON.stringify(material.inputs ?? null).includes('"textureSetArray"'));

/** The Stage tab's material choices: the default, a neutral one, then the project's mesh
 * materials by name. */
export const getMaterialOptions = (data: AnimationEditorData, importId: string) => {
  const characterId = getCharacterMaterialId(data, importId);
  return [
    {
      label: characterId ? `The character’s (${characterId})` : 'Default (neutral)',
      value: CHARACTER_MATERIAL,
    },
    { label: 'Neutral', value: NEUTRAL_MATERIAL },
    ...Object.values(data.materials ?? {})
      .filter(isModelMaterial)
      .map(({ id, debugData }) => ({ label: debugData?.name || id, value: id }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];
};

/** The model shown first: the first with clips of its own (so something moves), else the first. */
export const getDefaultModel = (models: ImportedAssetData[]): ImportedAssetData | undefined =>
  models.find(({ __animation }) => __animation?.clips.length) ?? models[0];
