import type { TerrainBlock } from './TerrainBlocks';

/**
 * The terrain feature's install state, which its API reads (a leaf: imports types only).
 * @internal
 */
export const terrainState = {
  /** `terrain()` was installed */
  isInstalled: false,
  /** `physics()` was installed before it: a block's collider can be made */
  hasPhysics: false,
  /** `instancing()` was installed before it: a block's scatters can be spawned */
  hasInstancing: false,
  /** Counts the scene exits: a spawn whose count changed while it awaited was left behind */
  sceneVisit: 0,
  /** The spawned blocks by their mesh entity (`getTerrainBlockOfEntity`): set when a spawn ends,
   * deleted by its `dispose`, cleared by the scene's exit */
  blocksByEntity: new Map<number, TerrainBlock>(),
};

/**
 * Throws naming `terrain()` when it isn't installed (its API without its feature says so).
 * @internal
 */
export const assertTerrainInstalled = (caller: string) => {
  if (terrainState.isInstalled) return;
  throw new Error(
    `${caller}: the terrain feature isn't installed. List terrain() from 'aekasha/terrain' in InitEngine's features.`
  );
};
