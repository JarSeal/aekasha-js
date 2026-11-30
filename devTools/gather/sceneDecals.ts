/**
 * A scene's placed decals (p396 Phase 3, `decalsSchemaPart`'s `decals`): the scene pass, after the
 * decal sets and before the materials, appends each `ATLAS` decal's material to the scene's
 * `materials` (unless listed, so the texture closure brings its atlas) and checks its source's
 * atlas and cells against pass 1's atlases (an atlas no JSON has, or a cell it lacks, fails the
 * gather), appends each `TEXT` decal's font to the scene's `fonts` (p397 D5: before the fonts, so
 * it resolves as a listed one and puts `text` in the manifest), and drops each decal's
 * `entityOpts.debugData` in a production build. The decals stay in the scene's data as written,
 * where the `decals()` feature makes them; the part's `decals` field puts `decals` in the manifest.
 */
import type { MaterialDecalDef } from '../../src/_engine/schemas';
import type { EngineSceneAsset } from './engineSchemas';
import type { SceneRun } from './sceneAssets';
import { appendSceneListId } from './terrainBlocks';

/** A material decal's `TEXT` source (p397 Phase 4) */
export type MaterialTextDecalDef = Extract<MaterialDecalDef['source'], { kind: 'TEXT' }>;

/** Why a decal's atlas source doesn't fit pass 1's atlases, or undefined */
const getSourceError = (run: SceneRun, atlas: string, cells: readonly string[]) => {
  const slotIds = run.reg.atlasSlotIds[atlas];
  if (!slotIds?.length) return `no texture atlas (a *.textureAtlas.json) has the id "${atlas}"`;
  const atlasCells = Object.keys(run.reg.atlasSlots[slotIds[0]].__atlas.cells);
  const missing = cells.find((cell) => !atlasCells.includes(cell));
  return missing === undefined
    ? undefined
    : `the texture atlas "${atlas}" has no cell "${missing}" (cells: ${atlasCells.join(', ')})`;
};

/**
 * The scene pass's decals: an `ATLAS` decal's material appended to the scene's `materials` and
 * its source checked, a `TEXT` decal's font appended to its `fonts`, their debug data dropped in a
 * production build. Before the materials and the fonts (the appended ids resolve as listed ones).
 */
export const resolveSceneDecals = (run: SceneRun) => {
  const { ctx, scene, sceneId } = run;
  if (!scene.decals?.length) return;
  for (const decal of scene.decals) {
    if (ctx.isProduction && decal.entityOpts) delete decal.entityOpts.debugData;
    const { source } = decal;
    if (source.kind === 'TEXT') {
      const fonts = (scene.fonts ??= []);
      if (!fonts.includes(source.font)) fonts.push(source.font);
      continue;
    }
    // The schema requires an ATLAS decal's material
    if (decal.material) appendSceneListId(scene, 'materials', decal.material);
    const { atlas, cell } = source;
    const error = getSourceError(run, atlas, typeof cell === 'string' ? [cell] : cell);
    if (error) ctx.log.error(`Scene "${sceneId}"'s decal "${decal.id}": ${error}.`);
  }
};

/** A material's `TEXT` decals' sources (none for anything that isn't a material with decals) */
const getMaterialTextDecals = (mat: unknown, out: MaterialTextDecalDef[]) => {
  const decals = (mat as { decals?: unknown } | null | undefined)?.decals;
  if (!Array.isArray(decals)) return;
  for (const decal of decals as Partial<MaterialDecalDef>[]) {
    if (decal?.source?.kind === 'TEXT') out.push(decal.source);
  }
};

/**
 * The `TEXT` decals' sources of the materials a scene uses (p397 Phase 4), in order: its
 * `materials` (an id through `materials`, pass 1's registry, an object as it is) and its meshes'
 * inline `mat` and `matOverrides` (a listed mesh's through `meshes`). A mesh's material id is one
 * the scene lists. Without the registries (the scene pass, its lists resolved) only the objects.
 */
export const listSceneMaterialTextDecals = (
  scene: Pick<EngineSceneAsset, 'materials' | 'meshes'>,
  registries: { materials?: Record<string, unknown>; meshes?: Record<string, unknown> } = {}
): MaterialTextDecalDef[] => {
  const sources: MaterialTextDecalDef[] = [];
  for (const mat of scene.materials ?? []) {
    getMaterialTextDecals(typeof mat === 'string' ? registries.materials?.[mat] : mat, sources);
  }
  for (const entry of scene.meshes ?? []) {
    const mesh = typeof entry === 'string' ? registries.meshes?.[entry] : entry;
    const props = (mesh as { props?: { mat?: unknown; matOverrides?: unknown } } | undefined)
      ?.props;
    if (!props) continue;
    if (typeof props.mat === 'object') getMaterialTextDecals(props.mat, sources);
    getMaterialTextDecals(props.matOverrides, sources);
  }
  return sources;
};

/**
 * The scene pass, after the materials and meshes and before the fonts: each font the scene's
 * materials' `TEXT` decals name appended to its `fonts` unless listed (p397 Phase 4), so the scene
 * loads it and `text` is in its manifest. A font no JSON has fails the fonts' step.
 */
export const resolveMaterialDecalFonts = ({ scene }: SceneRun) => {
  for (const { font } of listSceneMaterialTextDecals(scene)) {
    const fonts = (scene.fonts ??= []);
    if (!fonts.includes(font)) fonts.push(font);
  }
};
