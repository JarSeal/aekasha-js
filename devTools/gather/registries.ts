/**
 * Pass 1: every asset JSON read, validated and registered by id (textures, arrays, atlases and
 * impostors in `textures.ts`). The scene pass resolves the scenes' lists against the registries.
 */
import {
  CameraAssetSchema,
  FogAssetSchema,
  GeoAssetSchema,
  ImportedAssetSchema,
  LightAssetSchema,
  PostFxAssetSchema,
  resolveFogDef,
  SkyBoxAssetSchema,
  type SkyBoxAsset,
} from '../../src/_engine/schemas';
import { mergeSkyBoxPreset } from '../../src/_engine/features/skybox/Presets';
import {
  claimIds,
  createRegistries,
  readAssetJsons,
  type GatherContext,
  type Registries,
  type TakenIds,
} from './context';
import {
  EngineMaterialAssetSchema,
  EngineMeshAssetSchema,
  EngineSceneAssetSchema,
} from './engineSchemas';
import { getIdFromFileName, withIdDefault } from './gatheredJson';
import { applySceneSaveEntry } from './saveEntries';
import {
  checkAssetSources,
  getSourceFileSize,
  getTopFolder,
  resolveCodeFile,
  setGeneratedFields,
} from './sources';
import { readTextureAssets } from './textures';
import { readGenerators, readTextureSets } from './textureSets';
import { checkMergedGeometryJsons } from './mergedGeometries';
import { readMergeMaterials } from './mergeMaterials';
import { readDecalSets } from './decalSets';
import { readScatters } from './scatters';
import { readTerrainBlocks } from './terrainBlocks';
import { readFonts } from './fonts';
import { checkInputMapGroups, readInputMaps } from './inputMaps';
import { readCharacters } from './characters';
import { readAnimationAssets } from './animation';

/** The material and PostFX ids the shipped scenes list: their TSL files get loaders (a
 * production build leaves the debug scenes out, and their files with them, p619 G6) */
type ShippedLists = { materials: Set<string>; postFx: Set<string> };

const readScenes = (ctx: GatherContext, reg: Registries, taken: TakenIds): ShippedLists => {
  const shipped: ShippedLists = { materials: new Set(), postFx: new Set() };
  readAssetJsons(ctx, 'scene', EngineSceneAssetSchema, (data, file) => {
    const id = data.id || getIdFromFileName(file.file, 'scene');
    if (!claimIds(ctx, taken.scenes, 'scene', file.file, id)) return;
    reg.scenes.push({ id, data, file });
    const scene = applySceneSaveEntry(data, id);
    if (!scene.sceneFile || (ctx.isProduction && scene.isDebugScene)) return;
    for (const matId of scene.materials ?? []) {
      if (typeof matId === 'string') shipped.materials.add(matId);
    }
    for (const postFxId of scene.postFx ?? []) {
      if (typeof postFxId === 'string') shipped.postFx.add(postFxId);
    }
  });
  return shipped;
};

const readCameras = (ctx: GatherContext, reg: Registries, taken: TakenIds) =>
  readAssetJsons(ctx, 'camera', CameraAssetSchema, (cameraJSON, { file, sourcePath }) => {
    const cameraId =
      cameraJSON.camProps?.appId ||
      cameraJSON.entityOpts?.appId ||
      getIdFromFileName(file, 'camera');
    if (!claimIds(ctx, taken.cameras, 'camera', file, cameraId)) return;
    cameraJSON.camProps.appId = cameraId;
    cameraJSON.__sourcePath = sourcePath;
    delete cameraJSON.$schema;
    reg.cameras[cameraId] = cameraJSON;
  });

const readLights = (ctx: GatherContext, reg: Registries, taken: TakenIds) =>
  readAssetJsons(ctx, 'light', LightAssetSchema, (lightJSON, { file, sourcePath }) => {
    const lightId =
      lightJSON.lightProps?.appId ||
      lightJSON.entityOpts?.appId ||
      getIdFromFileName(file, 'light');
    if (!claimIds(ctx, taken.lights, 'light', file, lightId)) return;
    lightJSON.lightProps.appId = lightId;
    lightJSON.__sourcePath = sourcePath;
    delete lightJSON.$schema;
    reg.lights[lightId] = lightJSON;
  });

const readGeometries = (ctx: GatherContext, reg: Registries, taken: TakenIds) =>
  readAssetJsons(ctx, 'geometry', GeoAssetSchema, (geoJSON, { file, sourcePath }) => {
    const geoId = geoJSON.geoProps.id || getIdFromFileName(file, 'geometry');
    if (!claimIds(ctx, taken.geometries, 'geometry', file, geoId)) return;
    geoJSON.geoProps.id = geoId;
    geoJSON.__sourcePath = sourcePath;
    delete geoJSON.$schema;
    reg.geometries[geoId] = geoJSON;
  });

/**
 * A TSL file's loader (p607 D11), as a path from `srcDir`: resolved from the JSON's first folder
 * under it. Logs a missing file.
 * @returns the path, or null when the file is missing
 */
const getTslLoader = (ctx: GatherContext, kind: string, fullPath: string, tslFile: string) => {
  const folder = getTopFolder(ctx.srcDir, fullPath);
  const resolved = resolveCodeFile(`${ctx.srcDir}/${folder}`, tslFile);
  if (typeof resolved !== 'string') {
    ctx.log.error(
      `Error gathering ${kind} data: specified tslFile "${tslFile}" does not exist on disk.\n  └─ Expected path: ${resolved.missing}`
    );
    return null;
  }
  return `${folder}/${tslFile}`;
};

const readMaterials = (
  ctx: GatherContext,
  reg: Registries,
  taken: TakenIds,
  shipped: ShippedLists
) =>
  readAssetJsons(
    ctx,
    'material',
    EngineMaterialAssetSchema,
    (matJSON, { file, fullPath, sourcePath }) => {
      const matId = matJSON.id || getIdFromFileName(file, 'material');
      if (!claimIds(ctx, taken.materials, 'material', file, matId)) return;
      matJSON.id = matId;
      matJSON.__sourcePath = sourcePath;
      delete matJSON.$schema;
      reg.materials[matId] = matJSON;
      if (!('tslFile' in matJSON) || !matJSON.tslFile) return;
      if (ctx.isProduction && !shipped.materials.has(matId)) return;
      // Loaded on demand: the scene loader loads its materials' files, and createMaterial reads the
      // node functions (the JSON's `nodes` keys) from the module
      const loader = getTslLoader(ctx, 'material', fullPath, matJSON.tslFile);
      if (loader) reg.loaders.tslMaterials[matId] = loader;
    }
  );

const readMeshes = (ctx: GatherContext, reg: Registries, taken: TakenIds) =>
  readAssetJsons(ctx, 'mesh', EngineMeshAssetSchema, (meshJSON, { file, sourcePath }) => {
    const meshId =
      meshJSON.props.appId || meshJSON.entityOpts?.appId || getIdFromFileName(file, 'mesh');
    if (!claimIds(ctx, taken.meshes, 'mesh', file, meshId)) return;
    meshJSON.props.appId = meshId;
    meshJSON.__sourcePath = sourcePath;
    delete meshJSON.$schema;
    reg.meshes[meshId] = meshJSON;
  });

const readImportedAssets = (ctx: GatherContext, reg: Registries, taken: TakenIds) =>
  readAssetJsons(
    ctx,
    'importedAsset',
    ImportedAssetSchema,
    (importedAssetJSON, { file, fullPath, sourcePath }) => {
      if (!checkAssetSources(ctx, file, fullPath, importedAssetJSON)) return;
      const id = importedAssetJSON.id || getIdFromFileName(file, 'importedAsset');
      if (!claimIds(ctx, taken.importedAssets, 'imported asset', file, id)) return;
      importedAssetJSON.id = id;
      importedAssetJSON.__sourcePath = sourcePath;
      importedAssetJSON.__fileSize = getSourceFileSize(fullPath, importedAssetJSON.fileName);
      setGeneratedFields(ctx, importedAssetJSON, 'importedAsset', fullPath);
      delete importedAssetJSON.$schema;
      reg.importedAssets[id] = importedAssetJSON;
    }
  );

const readSkyBoxes = (ctx: GatherContext, reg: Registries, taken: TakenIds) => {
  // The id defaults to the file name (set before validating: the schema requires one)
  const prepare = (parsed: unknown, file: string) => withIdDefault(file, parsed);
  readAssetJsons(
    ctx,
    'skybox',
    SkyBoxAssetSchema,
    (data, { file, sourcePath }) => {
      // The runtime only sees plain definitions: the preset is merged in here
      const skyJSON: SkyBoxAsset = mergeSkyBoxPreset(data);
      if (!claimIds(ctx, taken.skyboxes, 'skybox', file, skyJSON.id)) return;
      skyJSON.__sourcePath = sourcePath;
      delete skyJSON.$schema;
      reg.skyboxes[skyJSON.id] = skyJSON;
    },
    { prepare }
  );
};

// Each fog with its defaults filled in (p106 D2), its sun glow's from the file's mode, so a save
// entry that changes the mode keeps the glow; the scene pass merges a scene's entry over it
const readFogs = (ctx: GatherContext, reg: Registries, taken: TakenIds) =>
  readAssetJsons(
    ctx,
    'fog',
    FogAssetSchema,
    (fogJSON, { file, sourcePath }) => {
      if (!claimIds(ctx, taken.fogs, 'fog', file, fogJSON.id)) return;
      const { $schema, __sourcePath, __saveData, ...input } = fogJSON;
      reg.fogs[fogJSON.id] = { ...resolveFogDef(input), __sourcePath: sourcePath, __saveData };
    },
    // The id defaults to the file name, as a sky box's
    { prepare: (parsed, file) => withIdDefault(file, parsed) }
  );

const readPostFx = (ctx: GatherContext, reg: Registries, taken: TakenIds, shipped: ShippedLists) =>
  readAssetJsons(ctx, 'postFx', PostFxAssetSchema, (postFxJSON, { file, fullPath, sourcePath }) => {
    const postFxId = postFxJSON.id || getIdFromFileName(file, 'postFx');
    if (!claimIds(ctx, taken.postFx, 'PostFX pass', file, postFxId)) return;
    postFxJSON.id = postFxId;
    postFxJSON.__sourcePath = sourcePath;
    delete postFxJSON.$schema;
    reg.postFx[postFxId] = postFxJSON;
    if (ctx.isProduction && !shipped.postFx.has(postFxId)) return;
    // Loaded on demand: the PostFX feature loads a scene's chain's files before it builds it
    const loader = getTslLoader(ctx, 'PostFX', fullPath, postFxJSON.tslFile);
    if (loader) reg.loaders.postFx[postFxId] = loader;
  });

/** Pass 1: every asset JSON registered, in the order each type reads the ones before it */
export const readRegistries = (ctx: GatherContext): Registries => {
  const { registries: reg, taken } = createRegistries();
  const shipped = readScenes(ctx, reg, taken);
  readCameras(ctx, reg, taken);
  readLights(ctx, reg, taken);
  readGeometries(ctx, reg, taken);
  readTextureAssets(ctx, reg, taken);
  readGenerators(ctx, reg);
  readTextureSets(ctx, reg, taken);
  readMaterials(ctx, reg, taken, shipped);
  readMergeMaterials(ctx, reg, taken);
  readMeshes(ctx, reg, taken);
  readImportedAssets(ctx, reg, taken);
  readSkyBoxes(ctx, reg, taken);
  readFogs(ctx, reg, taken);
  readPostFx(ctx, reg, taken, shipped);
  readFonts(ctx, reg, taken);
  readInputMaps(ctx, reg, taken);
  checkInputMapGroups(ctx, reg);
  // After the imports: a rig and a clip set name them
  readAnimationAssets(ctx, reg, taken);
  // After the meshes, the imports, the input maps and the animation assets: a character names
  // them
  readCharacters(ctx, reg, taken);
  readScatters(ctx, reg, taken);
  // After the materials and the imports: a decal set names them
  readDecalSets(ctx, reg, taken);
  // After the materials, the imports, the scatters and the decal sets: a block names them
  readTerrainBlocks(ctx, reg, taken);
  // After the imports: a MERGED geometry's parts can be their pieces
  checkMergedGeometryJsons(ctx, reg);
  return reg;
};
