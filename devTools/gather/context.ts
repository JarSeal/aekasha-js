import fs from 'fs';
import path from 'path';
import type z from 'zod';
import type {
  CameraAsset,
  CharacterDef,
  DecalSetDef,
  FogAsset,
  FogDef,
  GeoAsset,
  ImportedAsset,
  ImpostorAsset,
  InputMapDef,
  LightAsset,
  MergeMaterialAsset,
  MergeMaterialSlotTexture,
  PostFxAsset,
  SkyBoxAsset,
  ScatterDef,
  TerrainBlockDef,
  TextureArrayAsset,
  TextureAsset,
  TextureAtlasSlotTexture,
  TextureSetDef,
  SceneAnimGraphDef,
  SceneClipSetDef,
  SceneRigDef,
} from '../../src/_engine/schemas';
import type { PipelineRun } from '../assetPipeline/run';
import { listSourceFiles } from '../files';
import type { createSettingsResolver } from '../assetPipeline/settings';
import type { RegisteredFont } from './fonts';
import type { GeneratedLoaders } from './output';
import type { EngineMaterialAsset, EngineMeshAsset, EngineSceneAsset } from './engineSchemas';
import { GATHERED_SUFFIXES, hasGatheredSaveData, type GatheredJsonType } from './gatheredJson';
import type { GatherLog } from './log';
import { warnOnStaleSaveData, type SaveDataHolder } from './saveEntries';

/** What every step of one gather reads */
export type GatherContext = {
  /** A production build's data: debug scenes and debug data left out, the outputs checked */
  isProduction: boolean;
  /** The folder the asset JSONs are gathered from (`src/`) */
  srcDir: string;
  /** The folder `__sourcePath`s are relative to: `srcDir`'s parent (the repo root) */
  rootDir: string;
  /** The asset pipeline's run the textures and imports get their `__url`s from */
  pipeline?: PipelineRun;
  log: GatherLog;
  /** Resolves an asset's `optimize` settings (`assets.config.json`) */
  resolveSettings: ReturnType<typeof createSettingsResolver>;
  /** The asset JSONs by type, as paths from `srcDir`, in the walk's order */
  files: Record<GatheredJsonType, string[]>;
  /** The procedural texture set generators' modules (`*.generator.ts`, p304 D3), as paths from
   * `srcDir`, in the walk's order */
  generatorFiles: string[];
};

/** An asset JSON's file */
export type AssetFile = {
  /** From `srcDir`, as the log names it */
  file: string;
  fullPath: string;
  /** From `rootDir`: the gathered `__sourcePath` */
  sourcePath: string;
};

/** A scene JSON pass 1 registered: the scene pass resolves it */
export type GatheredScene = { id: string; data: EngineSceneAsset; file: AssetFile };

/** Pass 1's registries, each by id, in the walk's order */
export type Registries = {
  scenes: GatheredScene[];
  cameras: Record<string, CameraAsset>;
  lights: Record<string, LightAsset>;
  geometries: Record<string, GeoAsset>;
  textures: Record<string, TextureAsset>;
  textureArrays: Record<string, TextureArrayAsset>;
  atlasSlots: Record<string, TextureAtlasSlotTexture>;
  /** An atlas's slot ids in the JSON's order: what a scene listing the atlas id gets */
  atlasSlotIds: Record<string, string[]>;
  /** Texture sets (p303 D1), in their own id space: their defaults filled in, as scenes get them */
  textureSets: Record<string, TextureSetDef & { __sourcePath?: string }>;
  impostors: Record<string, ImpostorAsset>;
  materials: Record<string, EngineMaterialAsset>;
  /** Merge material palettes (p374), in the materials' id space */
  mergeMaterials: Record<string, MergeMaterialAsset>;
  /** Each palette slot's array, by its texture id (`<paletteId>.<slot>`), in the textures' id
   * space */
  mergeMaterialSlots: Record<string, MergeMaterialSlotTexture>;
  meshes: Record<string, EngineMeshAsset>;
  importedAssets: Record<string, ImportedAsset>;
  skyboxes: Record<string, SkyBoxAsset>;
  /** Fogs (p106 D2): their defaults filled in, their save data kept for the scenes */
  fogs: Record<string, FogDef & Pick<FogAsset, '__sourcePath' | '__saveData'>>;
  postFx: Record<string, PostFxAsset>;
  /** Terrain blocks (p306 D2): their defaults filled in, as scenes get them */
  terrainBlocks: Record<string, TerrainBlockDef & { __sourcePath?: string }>;
  /** Scatters (p308 D2): their defaults filled in, as scenes get them */
  scatters: Record<string, ScatterDef & { __sourcePath?: string }>;
  /** Decal sets (p309 D3): their defaults filled in, as scenes get them */
  decalSets: Record<string, DecalSetDef & { __sourcePath?: string }>;
  /** Fonts (p391 D6), in their own id space: their defaults filled in */
  fonts: Record<string, RegisteredFont>;
  /** Input maps (p771 D1), in their own id space: their ids resolved, `__sourcePath` set */
  inputMaps: Record<string, InputMapDef>;
  /** Character assets (p846 D1), in their own id space: their ids resolved, `__sourcePath` set */
  characters: Record<string, CharacterDef>;
  /** Animation graphs (p384 G18), in their own id space: their ids resolved, `__sourcePath` set */
  animGraphs: Record<string, SceneAnimGraphDef>;
  /** Clip sets (p384 G18), in their own id space */
  clipSets: Record<string, SceneClipSetDef>;
  /** Rigs (p384 G18), in their own id space */
  rigs: Record<string, SceneRigDef>;
  /** Each rig's id by its imported asset's (one rig per import) */
  rigsByImport: Record<string, string>;
  /** The procedural texture set generators (p304 D3), each module by its id (`<id>.generator.ts`),
   * as paths from `srcDir` */
  generators: Record<string, string>;
  /** The files the generated code loads on demand, by id, as paths from `srcDir` */
  loaders: GeneratedLoaders;
};

/**
 * Why a scene can't load the texture id: it's a source-only texture asset (`sourceOnly`, p309
 * D1), which nothing encodes on its own. Undefined for any other id.
 */
export const getSourceOnlyTextureError = (reg: Registries, id: string) =>
  reg.textures[id]?.sourceOnly
    ? `"${id}" is a source-only texture (sourceOnly: an atlas cell's or a texture array layer's source, never loaded on its own): name the atlas's or the array's texture instead`
    : undefined;

/** The id spaces: textures, arrays, atlases and their slots (and palette slots) share one */
export type IdSpace =
  | 'scenes'
  | 'cameras'
  | 'lights'
  | 'geometries'
  | 'textures'
  | 'textureSets'
  | 'impostors'
  | 'materials'
  | 'meshes'
  | 'importedAssets'
  | 'skyboxes'
  | 'fogs'
  | 'postFx'
  | 'terrainBlocks'
  | 'scatters'
  | 'decalSets'
  | 'fonts'
  | 'inputMaps'
  | 'characters'
  | 'animGraphs'
  | 'clipSets'
  | 'rigs';

/** The ids taken in each space */
export type TakenIds = Record<IdSpace, Set<string>>;

/** Empty registries and id spaces for a gather */
export const createRegistries = (): { registries: Registries; taken: TakenIds } => ({
  registries: {
    scenes: [],
    cameras: {},
    lights: {},
    geometries: {},
    textures: {},
    textureArrays: {},
    atlasSlots: {},
    atlasSlotIds: {},
    textureSets: {},
    impostors: {},
    materials: {},
    mergeMaterials: {},
    mergeMaterialSlots: {},
    meshes: {},
    importedAssets: {},
    skyboxes: {},
    fogs: {},
    postFx: {},
    terrainBlocks: {},
    scatters: {},
    decalSets: {},
    fonts: {},
    inputMaps: {},
    characters: {},
    animGraphs: {},
    clipSets: {},
    rigs: {},
    rigsByImport: {},
    generators: {},
    loaders: { scenes: {}, tslMaterials: {}, postFx: {}, textureSetGenerators: {} },
  },
  taken: {
    scenes: new Set(),
    cameras: new Set(),
    lights: new Set(),
    geometries: new Set(),
    textures: new Set(),
    textureSets: new Set(),
    impostors: new Set(),
    materials: new Set(),
    meshes: new Set(),
    importedAssets: new Set(),
    skyboxes: new Set(),
    fogs: new Set(),
    postFx: new Set(),
    terrainBlocks: new Set(),
    scatters: new Set(),
    decalSets: new Set(),
    fonts: new Set(),
    inputMaps: new Set(),
    characters: new Set(),
    animGraphs: new Set(),
    clipSets: new Set(),
    rigs: new Set(),
  },
});

/** A procedural texture set generator's module (p304 D3): `<id>.generator.ts` */
export const GENERATOR_SUFFIX = '.generator.ts';

/** The walk's files bucketed by gathered type, and the generator modules, once (paths from
 * `srcDir`, the outputs' folders skipped) */
export const listGatheredFiles = (
  srcDir: string
): Pick<GatherContext, 'files' | 'generatorFiles'> => {
  const types = Object.keys(GATHERED_SUFFIXES) as GatheredJsonType[];
  const files = Object.fromEntries(types.map((type) => [type, [] as string[]])) as Record<
    GatheredJsonType,
    string[]
  >;
  const generatorFiles: string[] = [];
  for (const file of listSourceFiles(srcDir)) {
    const type = types.find((key) => file.endsWith(GATHERED_SUFFIXES[key]));
    if (type) files[type].push(file);
    else if (file.endsWith(GENERATOR_SUFFIX)) generatorFiles.push(file);
  }
  return { files, generatorFiles };
};

/**
 * Takes ids in a space for a file, or logs the first one already taken (the first file keeps it)
 * and fails the gather.
 * @returns whether they were all free
 */
export const claimIds = (
  ctx: GatherContext,
  space: Set<string>,
  label: string,
  file: string,
  ...ids: string[]
) => {
  const takenId = ids.find((id) => space.has(id));
  if (takenId !== undefined) {
    ctx.log.error(`Duplicate ${label} ID found: ${takenId} in file: ${file}`);
    return false;
  }
  for (const id of ids) space.add(id);
  return true;
};

// The validation messages' names of the types
const TYPE_LABELS: Record<GatheredJsonType, string> = {
  scene: 'scene',
  camera: 'camera',
  light: 'light',
  geometry: 'geometry',
  texture: 'texture',
  textureArray: 'texture array',
  textureAtlas: 'texture atlas',
  textureSet: 'texture set',
  impostor: 'impostor',
  material: 'material',
  mergeMaterial: 'merge material',
  mesh: 'mesh',
  importedAsset: 'imported asset',
  skybox: 'skybox',
  fog: 'fog',
  postFx: 'PostFX',
  terrainBlock: 'terrain block',
  scatter: 'scatter',
  decalSet: 'decal set',
  font: 'font',
  inputMap: 'input map',
  character: 'character',
  animGraph: 'animation graph',
  clipSet: 'clip set',
  rig: 'rig',
};

/**
 * Pass 1's reader, one for every type: reads each of the type's files, parses and validates it
 * (after `prepare`), warns about its stale save entries, and hands it to `onValid`. A file that
 * isn't JSON (an editor's half-written save), fails its schema, or throws in `onValid` fails the
 * gather, so the dev server keeps the page as it was (p619 §1.4 G2).
 * @param opts.prepare changes the parsed JSON before it's validated (a sky box's default id)
 */
export const readAssetJsons = <S extends z.ZodType>(
  ctx: GatherContext,
  type: GatheredJsonType,
  schema: S,
  onValid: (data: z.output<S>, file: AssetFile) => void,
  opts: { prepare?: (parsed: unknown, file: string) => unknown } = {}
) => {
  for (const file of ctx.files[type]) {
    const fullPath = path.resolve(ctx.srcDir, file);
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(fullPath, 'utf-8'));
      const validation = schema.safeParse(opts.prepare ? opts.prepare(parsed, file) : parsed);
      if (!validation.success) {
        ctx.log.validationError(
          `Validation error inside ${TYPE_LABELS[type]} file ${file}`,
          validation.error.issues
        );
        continue;
      }
      if (hasGatheredSaveData(file)) {
        warnOnStaleSaveData(ctx.log, file, validation.data as SaveDataHolder);
      }
      onValid(validation.data, {
        file,
        fullPath,
        sourcePath: path.relative(ctx.rootDir, fullPath),
      });
    } catch (e) {
      ctx.log.error(`${file} is invalid or empty: ${(e as Error).message}`);
    }
  }
};
