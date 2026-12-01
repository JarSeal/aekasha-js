// The runtime decals' toolkit names (p309 D4), kept as wrappers over `aekasha/decals` (p396 D3)
// until toolkit 4.0: the pools moved into the engine, a terrain block's patch is its surface
// provider (`BlockDecalSurface.ts`), which these register on their first call so code written for
// them works as it did.
import type * as THREE from 'three/webgpu';
import {
  createDecalPool as createEngineDecalPool,
  spawnDecal as spawnEngineDecal,
  spawnDecalAsync,
} from 'aekasha/decals';
import type {
  AtlasDecalSource,
  CreateDecalPoolOpts as EngineCreateDecalPoolOpts,
  DecalPool as EngineDecalPool,
  SpawnDecalOpts as EngineSpawnDecalOpts,
} from 'aekasha/decals';
import type { TerrainBlock } from 'aekasha/terrain';
import { registerTerrainDecalSurface } from './BlockDecalSurface';

/**
 * How {@link createDecalPool} makes a pool: `aekasha/decals`' options with the atlas required.
 * @deprecated Use `aekasha/decals`' `CreateDecalPoolOpts`. Removed in toolkit 4.0.0.
 */
export type CreateDecalPoolOpts = EngineCreateDecalPoolOpts & {
  /** The `DECAL` atlas the material samples (eg. `decalsGround`), whose cells the decals name. */
  atlas: string;
};

/**
 * A pool of runtime decals: `aekasha/decals`' pool.
 * @deprecated Use `aekasha/decals`' `DecalPool`. Removed in toolkit 4.0.0.
 */
export type DecalPool = EngineDecalPool;

/**
 * What and where {@link spawnDecal} stamps: a cell on a terrain block.
 * @deprecated Use `aekasha/decals`' `SpawnDecalOpts` (the block's `meshEntityId` as the target,
 * `source: { kind: 'ATLAS', cell }`). Removed in toolkit 4.0.0.
 */
export type SpawnDecalOpts = {
  /** The terrain block it lies on (`spawnTerrainBlock`'s result). */
  target: TerrainBlock;
  /** Its centre, in world space (its height is the block's). */
  position: { x: number; z: number };
  /** The normal of its plane, along which it's projected (default the block's at its centre). */
  normal?: { x: number; y: number; z: number };
  /** The atlas cell it shows, or a list to draw one from (the pool's random stream). */
  cell: string | readonly string[];
  /** Its size in metres along u and v, or its width with the cell's aspect (default the cell's `physicalSize`). */
  size?: number | readonly [number, number];
  /** Radians around its normal, counter-clockwise seen from above (default drawn from the pool's random stream); 0 lays u along +x on flat ground. */
  rotation?: number;
  /** Multiplied into the material's colour (default white). */
  color?: THREE.ColorRepresentation;
  /** Its opacity, 0..1 (default 1), before the fades. */
  opacity?: number;
  /** Seconds it's drawn for (default: until the pool takes its place). */
  lifetimeSec?: number;
  /** Seconds its lifetime's end fades over (default 1). */
  fadeSec?: number;
};

/**
 * What and where {@link spawnMeshDecalAsync} projects: {@link SpawnDecalOpts}' cell, look and
 * lifetime, on a mesh.
 * @deprecated Use `aekasha/decals`' `SpawnDecalOpts` (the entity as the target,
 * `source: { kind: 'ATLAS', cell }`). Removed in toolkit 4.0.0.
 */
export type SpawnMeshDecalOpts = Omit<SpawnDecalOpts, 'target' | 'position' | 'normal'> & {
  /** The mesh entity it's projected onto (a plain mesh: not instanced, batched or skinned). */
  target: { entityId: number };
  /** Its centre on the mesh's surface, in world space. */
  position: { x: number; y: number; z: number };
  /** The surface's normal there, in world space: the decal is projected along it. */
  normal: { x: number; y: number; z: number };
  /** How far the projection reaches along the normal, metres, half each side of the centre (default the decal's larger side). */
  depth?: number;
};

/** The engine's options and source, reused: a spawn allocates nothing here */
const source: AtlasDecalSource = { kind: 'ATLAS', cell: '' };
const engineOpts: EngineSpawnDecalOpts = {
  target: -1,
  position: { x: 0, y: 0, z: 0 },
  source,
};

/** The engine's options from a toolkit spawn's (into `out`) */
const toEngineOpts = (
  opts: Omit<SpawnDecalOpts, 'target' | 'position'>,
  target: number,
  x: number,
  y: number,
  z: number,
  out: EngineSpawnDecalOpts,
  outSource: AtlasDecalSource
) => {
  outSource.cell = opts.cell;
  out.target = target;
  out.position.x = x;
  out.position.y = y;
  out.position.z = z;
  out.normal = opts.normal;
  out.source = outSource;
  out.size = opts.size;
  out.rotation = opts.rotation;
  out.color = opts.color;
  out.opacity = opts.opacity;
  out.lifetimeSec = opts.lifetimeSec;
  out.fadeSec = opts.fadeSec;
  return out;
};

/**
 * Makes a pool of runtime decals: `aekasha/decals`' `createDecalPool`, which needs the `decals()`
 * feature.
 * @param opts the pool's id, decal material and atlas, its size and the decals' settings
 * @throws as `aekasha/decals`' `createDecalPool`
 * @deprecated Use `aekasha/decals`' `createDecalPool`. Removed in toolkit 4.0.0.
 */
export const createDecalPool = (opts: CreateDecalPoolOpts): DecalPool =>
  createEngineDecalPool(opts);

/**
 * Stamps a decal on a terrain block: `aekasha/decals`' `spawnDecal` onto the block's mesh entity,
 * whose patch is the block's own grid (the toolkit's terrain decal surface, registered here).
 * @param opts the block, the place, the cell and the decal's look and lifetime
 * @returns the decal's mesh entity, or `null` when its centre is off the block or the pool is gone
 * @throws as `aekasha/decals`' `spawnDecal`
 * @deprecated Use `aekasha/decals`' `spawnDecal` with `target: block.meshEntityId` and
 * `source: { kind: 'ATLAS', cell }`, and call `registerTerrainDecalSurface()` from the app's
 * install. Removed in toolkit 4.0.0.
 */
export const spawnDecal = (pool: DecalPool, opts: SpawnDecalOpts): number | null => {
  registerTerrainDecalSurface();
  const { target, position } = opts;
  return spawnEngineDecal(
    pool,
    toEngineOpts(opts, target.meshEntityId, position.x, 0, position.z, engineOpts, source)
  );
};

/**
 * Projects a decal onto a mesh: `aekasha/decals`' `spawnDecalAsync`.
 * @param opts the mesh entity, the place and its normal, the cell and the decal's look and lifetime
 * @returns the decal's mesh entity, or `null` as `aekasha/decals`' `spawnDecalAsync`
 * @throws as `aekasha/decals`' `spawnDecalAsync`
 * @deprecated Use `aekasha/decals`' `spawnDecalAsync` with `target: entityId` and
 * `source: { kind: 'ATLAS', cell }`. Removed in toolkit 4.0.0.
 */
export const spawnMeshDecalAsync = (
  pool: DecalPool,
  opts: SpawnMeshDecalOpts
): Promise<number | null> => {
  const { target, position } = opts;
  // Its own options: they're read after the load
  const ownSource: AtlasDecalSource = { kind: 'ATLAS', cell: '' };
  const own = toEngineOpts(
    opts,
    target.entityId,
    position.x,
    position.y,
    position.z,
    { target: -1, position: { x: 0, y: 0, z: 0 }, source: ownSource },
    ownSource
  );
  own.depth = opts.depth;
  return spawnDecalAsync(pool, own);
};
