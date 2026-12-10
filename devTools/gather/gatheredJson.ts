/**
 * The gathered asset JSONs: their suffixes, the schema each is validated with, and that
 * validation as the dev file server runs it before a write (`validateGatheredJson`).
 */
import path from 'path';
import type z from 'zod';
import {
  AnimGraphAssetSchema,
  CameraAssetSchema,
  CharacterAssetSchema,
  ClipSetAssetSchema,
  DecalSetAssetSchema,
  FogAssetSchema,
  FontAssetSchema,
  GeoAssetSchema,
  ImportedAssetSchema,
  ImpostorAssetSchema,
  InputMapAssetSchema,
  LightAssetSchema,
  MergeMaterialAssetSchema,
  PostFxAssetSchema,
  RigAssetSchema,
  SkyBoxAssetSchema,
  TextureArrayAssetSchema,
  TextureAssetSchema,
  TextureAtlasAssetSchema,
  ScatterAssetSchema,
  TerrainBlockAssetSchema,
  TextureSetAssetSchema,
} from '../../src/_engine/schemas';
import {
  EngineMaterialAssetSchema,
  EngineMeshAssetSchema,
  EngineSceneAssetSchema,
} from './engineSchemas';

/** Each gathered type's file suffix, in the gather's pass order */
export const GATHERED_SUFFIXES = {
  scene: '.scene.json',
  camera: '.camera.json',
  light: '.light.json',
  geometry: '.geometry.json',
  texture: '.texture.json',
  textureArray: '.textureArray.json',
  textureAtlas: '.textureAtlas.json',
  textureSet: '.textureSet.json',
  impostor: '.impostor.json',
  material: '.material.json',
  mergeMaterial: '.mergeMaterial.json',
  mesh: '.mesh.json',
  importedAsset: '.importedAsset.json',
  skybox: '.skybox.json',
  fog: '.fog.json',
  postFx: '.postFx.json',
  terrainBlock: '.terrainBlock.json',
  scatter: '.scatter.json',
  decalSet: '.decalSet.json',
  font: '.font.json',
  inputMap: '.inputMap.json',
  character: '.character.json',
  animGraph: '.animGraph.json',
  clipSet: '.clipSet.json',
  rig: '.rig.json',
} as const;

/** A gathered JSON's type, by its suffix */
export type GatheredJsonType = keyof typeof GATHERED_SUFFIXES;

const GATHERED_TYPES = Object.keys(GATHERED_SUFFIXES) as GatheredJsonType[];

/** The schema each gathered type is validated with */
const GATHERED_SCHEMAS: Record<GatheredJsonType, z.ZodType> = {
  scene: EngineSceneAssetSchema,
  camera: CameraAssetSchema,
  light: LightAssetSchema,
  geometry: GeoAssetSchema,
  texture: TextureAssetSchema,
  textureArray: TextureArrayAssetSchema,
  textureAtlas: TextureAtlasAssetSchema,
  textureSet: TextureSetAssetSchema,
  impostor: ImpostorAssetSchema,
  material: EngineMaterialAssetSchema,
  mergeMaterial: MergeMaterialAssetSchema,
  mesh: EngineMeshAssetSchema,
  importedAsset: ImportedAssetSchema,
  skybox: SkyBoxAssetSchema,
  fog: FogAssetSchema,
  postFx: PostFxAssetSchema,
  terrainBlock: TerrainBlockAssetSchema,
  scatter: ScatterAssetSchema,
  decalSet: DecalSetAssetSchema,
  font: FontAssetSchema,
  inputMap: InputMapAssetSchema,
  character: CharacterAssetSchema,
  animGraph: AnimGraphAssetSchema,
  clipSet: ClipSetAssetSchema,
  rig: RigAssetSchema,
};

// The gathered types without per-scene `__saveData`
const TYPES_WITHOUT_SAVE_DATA = new Set<GatheredJsonType>([
  'textureArray',
  'textureAtlas',
  'textureSet',
  'impostor',
  'mergeMaterial',
  'terrainBlock',
  'scatter',
  'decalSet',
  'font',
  'inputMap',
  'animGraph',
  'clipSet',
  'rig',
]);

/** A file's gathered type by its name, or undefined when it isn't one */
const getGatheredJsonType = (filePath: string) =>
  GATHERED_TYPES.find((type) => filePath.endsWith(GATHERED_SUFFIXES[type]));

/** Whether the file name is a gathered asset JSON's */
export const isGatheredJsonFile = (filePath: string) => !!getGatheredJsonType(filePath);

/** Whether the file name is a gathered type whose schema has `__saveData` (the dev file server's
 * save entry writes) */
export const hasGatheredSaveData = (filePath: string) => {
  const type = getGatheredJsonType(filePath);
  return !!type && !TYPES_WITHOUT_SAVE_DATA.has(type);
};

/** A gathered JSON's id when it gives none: its file name without the suffix */
export const getIdFromFileName = (filePath: string, type: GatheredJsonType) =>
  path.basename(filePath, GATHERED_SUFFIXES[type]);

type ZodIssue = z.ZodError['issues'][number];

/** A union's "Invalid input" says nothing: when exactly one branch got past its type check (eg.
 * `optimize`'s object, not its `false`), its own issues are the ones to show. Among strict
 * objects told apart by their keys (a clip set's slot: `{ importId, name }`, `{ clip }`,
 * `{ variants }`), the branches with a key they don't know at their root are mismatches too, when
 * another has none. Nor does a record's "Invalid key in record": the key's own issues are shown
 * instead. */
export const expandUnionIssues = (issues: ZodIssue[]): ZodIssue[] =>
  issues.flatMap((issue) => {
    if (issue.code === 'invalid_key') {
      return expandUnionIssues(
        issue.issues.map((keyIssue) => ({ ...keyIssue, path: [...issue.path, ...keyIssue.path] }))
      );
    }
    if (issue.code !== 'invalid_union') return [issue];
    // A discriminated union's unknown discriminator is a mismatch wherever its path is
    const isTypeMismatch = (branchIssue: ZodIssue) =>
      (!branchIssue.path.length &&
        (branchIssue.code === 'invalid_type' || branchIssue.code === 'invalid_value')) ||
      (branchIssue.code === 'invalid_union' && 'discriminator' in branchIssue);
    const typed = issue.errors.filter((branch) => !branch.every(isTypeMismatch));
    const hasUnknownKey = (branch: ZodIssue[]) =>
      branch.some(({ code, path: p }) => code === 'unrecognized_keys' && !p.length);
    const keyed = typed.filter((branch) => !hasUnknownKey(branch));
    const branches = keyed.length ? keyed : typed;
    // Branches that fail the same way (an unknown key of a field they share) are one
    const toKey = (branch: ZodIssue[]) =>
      JSON.stringify(branch.map(({ path: p, message }) => [p, message]));
    const matching = branches.filter(
      (branch, i) => branches.findIndex((other) => toKey(other) === toKey(branch)) === i
    );
    if (matching.length !== 1) return [issue];
    return expandUnionIssues(
      matching[0].map((branchIssue) => ({
        ...branchIssue,
        path: [...issue.path, ...branchIssue.path],
      }))
    );
  });

/** The types whose schema requires an `id`, which a file's name gives when it has none (an
 * inline one in a scene must give its own) */
const TYPES_WITH_ID_DEFAULT = new Set<GatheredJsonType>(['skybox', 'fog']);

/** A sky box's or a fog's JSON with its id defaulted to the file name, as the gather validates it
 * (the schema requires one); any other type's, or any other value, as it is */
export const withIdDefault = (filePath: string, value: unknown) => {
  const type = getGatheredJsonType(filePath);
  return type &&
    TYPES_WITH_ID_DEFAULT.has(type) &&
    value &&
    typeof value === 'object' &&
    !('id' in value && value.id)
    ? { ...value, id: getIdFromFileName(filePath, type) }
    : value;
};

/**
 * Validates a JSON value against the schema of the gathered type its file name says (the dev
 * file server's writes), as the gather would.
 * @returns null when it passes or the file isn't a gathered type, else the issues the gather would
 * log
 */
export const validateGatheredJson = (filePath: string, data: unknown) => {
  const type = getGatheredJsonType(filePath);
  if (!type) return null;
  const validation = GATHERED_SCHEMAS[type].safeParse(withIdDefault(filePath, data));
  if (validation.success) return null;
  return expandUnionIssues(validation.error.issues).map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
};
