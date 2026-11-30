/**
 * A scene's placed decals (p396 Phase 3, `decalsSchemaPart`'s `decals`): the scene pass, after the
 * decal sets and before the materials, appends each decal's material to the scene's `materials`
 * (unless listed, so the texture closure brings its atlas), checks its source's atlas and cells
 * against pass 1's atlases (an atlas no JSON has, or a cell it lacks, fails the gather) and drops
 * its `entityOpts.debugData` in a production build. The decals stay in the scene's data as written,
 * where the `decals()` feature makes them; the part's `decals` field puts `decals` in the manifest.
 */
import type { SceneRun } from './sceneAssets';
import { appendSceneListId } from './terrainBlocks';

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
 * The scene pass's decals: each decal's material appended to the scene's `materials`, its source
 * checked, its debug data dropped in a production build. Before the materials (the appended ids
 * resolve as listed ones).
 */
export const resolveSceneDecals = (run: SceneRun) => {
  const { ctx, scene, sceneId } = run;
  if (!scene.decals?.length) return;
  for (const decal of scene.decals) {
    appendSceneListId(scene, 'materials', decal.material);
    if (ctx.isProduction && decal.entityOpts) delete decal.entityOpts.debugData;
    const { atlas, cell } = decal.source;
    const error = getSourceError(run, atlas, typeof cell === 'string' ? [cell] : cell);
    if (error) ctx.log.error(`Scene "${sceneId}"'s decal "${decal.id}": ${error}.`);
  }
};
