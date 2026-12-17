import { llog } from '../../utils/Logger';
import { IS_DEBUG_ENV } from '../config/Config';
import { deleteGeometry, getGeometryRegistry } from './Geometry';
import {
  deleteMaterial,
  deleteTexturesFromMaterial,
  getKeptTextures,
  getMaterialRegistry,
  isTextureUsedByAnyMaterial,
} from './Material';
import { deleteTexture, getTextureRegistry } from './Texture';
import { getCellOwnerKey, isSceneOwnerKey, releaseAssetOwners } from './AssetOwners';

/** Which owner keys a release drops (see AssetOwners) */
type OwnerMatcher = (owner: string) => boolean;

/** The import registry's release of the imports some owners hold, once anything was imported */
let releaseOwnedImports: ((isReleased: OwnerMatcher) => string[]) | null = null;

/**
 * Sets the release of the import manifests some owners hold: the import registry sets its own
 * on its first import, so this module doesn't name it and the glTF import path loads only with an
 * import.
 * @internal
 */
export const setSceneImportRelease = (release: (isReleased: OwnerMatcher) => string[]) => {
  releaseOwnedImports = release;
};

/**
 * The ids an asset release freed, by kind.
 * @internal
 */
export type ReleasedAssets = {
  /** Import manifests dropped. */
  imports: string[];
  /** Materials deleted. */
  materials: string[];
  /** Geometries deleted. */
  geometries: string[];
  /** Registered textures deleted. */
  textures: string[];
};

/** Drops the matched owners from every non-persistent asset, and frees the ones they alone held
 * that nothing uses. */
const releaseOwnedAssets = (isReleased: OwnerMatcher): ReleasedAssets => {
  const released: ReleasedAssets = {
    imports: releaseOwnedImports?.(isReleased) ?? [],
    materials: [],
    geometries: [],
    textures: [],
  };

  // Materials before textures: releasing a material can leave its textures unused
  for (const [id, entry] of Object.entries(getMaterialRegistry())) {
    if (entry.persistent || !releaseAssetOwners(entry.resource, isReleased)) continue;
    if (entry.count > 0) continue;
    deleteTexturesFromMaterial(entry.resource, { keepRegistered: true });
    deleteMaterial(id);
    released.materials.push(id);
  }

  for (const [id, entry] of Object.entries(getGeometryRegistry())) {
    // Gone already: released with an earlier one (a base geometry's LOD levels)
    if (!getGeometryRegistry()[id]) continue;
    if (entry.persistent || !releaseAssetOwners(entry.resource, isReleased)) continue;
    if (entry.count > 0) continue;
    deleteGeometry(id);
    released.geometries.push(id);
  }

  // A sky box texture's baked PMREM is disposed with it (SkyBox/SkyEnvironment.ts)
  const kept = getKeptTextures();
  for (const [id, entry] of Object.entries(getTextureRegistry())) {
    // Gone already: released with an earlier one (a bake's other outputs, disposed with its first)
    if (!getTextureRegistry()[id]) continue;
    if (entry.persistent || !releaseAssetOwners(entry.resource, isReleased)) continue;
    if (kept.has(entry.resource) || isTextureUsedByAnyMaterial(entry.resource)) continue;
    deleteTexture(id);
    released.textures.push(id);
  }
  return released;
};

/**
 * How many assets a release freed.
 * @internal
 */
export const countReleasedAssets = (released: ReleasedAssets) =>
  released.imports.length +
  released.materials.length +
  released.geometries.length +
  released.textures.length;

// i110
/**
 * Releases the non-persistent assets a scene still holds (see AssetOwners), its streaming cells'
 * included, that nothing uses: its import manifests, its materials and geometries with ref count
 * 0, and its textures that no registered material uses and nothing keeps (`getKeptTextures`: a
 * `retainedTextures` scene hook's, such as the current sky box's, and the root scene's background
 * and environment). An asset another owner holds too only loses the scene's keys; one still in use
 * keeps them, for the scene's next release. SceneLoader runs this for the previous scene once the
 * next one has loaded, so whatever the next scene shares has been re-tagged to it (or has taken
 * refs) and stays, and for a failed load's scene once what it built is deleted, so what it
 * shares with the current scene stays the current scene's.
 *
 * A released material disposes the texture clones it holds alone; registered textures are only
 * released here by owner, never through a material.
 * @internal
 * @param sceneId owner scene id
 * @returns the released ids by kind
 */
export const releaseSceneOwnedAssets = (sceneId: string) => {
  const released = releaseOwnedAssets((owner) => isSceneOwnerKey(owner, sceneId));
  if (IS_DEBUG_ENV) {
    const count = countReleasedAssets(released);
    if (count) llog(`[Assets] Released ${count} assets of scene "${sceneId}":`, released);
  }
  return released;
};

// p383 V14
/**
 * Releases what one owner key holds (an editor view's, `getViewOwnerKey`) as
 * {@link releaseSceneOwnedAssets} does a scene's: an asset another owner holds too stays theirs,
 * and one still in use stays the key's until its next release. Not logged.
 * @internal
 * @returns the released ids by kind
 */
export const releaseOwnerKeyAssets = (ownerKey: string) =>
  releaseOwnedAssets((owner) => owner === ownerKey);

/**
 * Releases what a streaming cell's content holds (its owner key, `getCellOwnerKey`; with `layer`,
 * one of its other layers' key) as {@link releaseSceneOwnedAssets} does a scene's: an asset
 * another cell, another layer or the scene holds too stays theirs, and one still in use stays the
 * cell's until its next release (or its scene's). Not logged (a cell unload is routine): the
 * Streaming debug tab counts it.
 * @internal
 * @returns the released ids by kind
 */
export const releaseCellOwnedAssets = (sceneId: string, cellKey: number, layer?: string) =>
  releaseOwnerKeyAssets(getCellOwnerKey(sceneId, cellKey, layer));
