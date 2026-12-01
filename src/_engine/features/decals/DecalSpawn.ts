// The decal spawns (p396 D1): a decal onto a target entity, its patch written by the target's
// surface provider (`DecalSurfaces.ts`) into a place of the pool (`DecalPools.ts`), or a patch the
// caller writes (`spawnDecalPatch`, the toolkit's ribbons). The source (`DecalSources.ts`) gives
// the UV rect and the default size; a list's choice and a missing rotation are drawn from the
// pool's random stream at the call, before the surface is read, so a replayed scene stamps the
// same decals. A kind with a `shapePatch` (p397) rewrites the surface's patch before it's drawn.
import type { DecalPatchCounts } from './DecalPatch';
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the JSDoc's {@link createDecalPool} resolves through it
import type { createDecalPool } from './DecalPools';
import {
  abandonPatch,
  beginPatch,
  endPatch,
  getLiveState,
  getPoolState,
  getSourceContext,
  hasPlaceFor,
  type DecalPool,
  type DecalSpawnLife,
  type PoolState,
} from './DecalPools';
import { getLoadedDecalSourceKind, loadDecalSourceAsync } from './DecalSources';
import type { DecalSource, DecalSourceKind, DecalSourceLook } from './DecalSources';
import { lwarn } from '../../utils/Logger';
import { findDecalSurfaceProvider } from './DecalSurfaces';
import type { DecalPatchTarget, DecalSurfaceProvider, DecalSurfaceSpec } from './DecalSurfaces';

/** What and where {@link spawnDecal} stamps. */
export type SpawnDecalOpts = DecalSpawnLife & {
  /** The entity it's projected onto: a mesh, or a surface a provider knows (eg. a terrain block's mesh). */
  target: number;
  /** Its centre on the target's surface, in world space (on a terrain block its height is the block's). */
  position: { x: number; y: number; z: number };
  /** The normal of its plane, along which it's projected, in world space (a mesh needs it; a terrain block defaults to its own at the centre). */
  normal?: { x: number; y: number; z: number };
  /** What it shows. */
  source: DecalSource;
  /** Its size in metres along u and v, or its width with the source's aspect (default the source's size). */
  size?: number | readonly [number, number];
  /** Radians around its normal, counter-clockwise seen from its tip (default drawn from the pool's random stream); 0 lays u along +x on flat ground. */
  rotation?: number;
  /** How far a mesh's projection reaches along the normal, metres, half each side of the centre (default the decal's larger side). */
  depth?: number;
};

/** What {@link spawnDecalPatch} draws: a patch the caller writes, and the decal's life. */
export type SpawnDecalPatchOpts = DecalSpawnLife & {
  /**
   * Writes the patch into the place's arrays (`patch.getArrays`) and `out`; returns false for
   * nothing to draw (the place, if taken, given back).
   */
  write: (patch: DecalPatchTarget, out: DecalPatchCounts) => boolean;
};

/**
 * A decal's source look, size and rotation: what a spawn resolves before its patch.
 * @internal
 */
export type DecalLook = {
  source: DecalSourceLook;
  /** The source's kind: its `shapePatch` runs after the surface's patch */
  kind: DecalSourceKind | undefined;
  width: number;
  height: number;
  rotation: number;
};

/**
 * A look to fill.
 * @internal
 */
export const createDecalLook = (): DecalLook => ({
  source: { id: '', rect: [0, 0, 1, 1], size: undefined },
  kind: undefined,
  width: 1,
  height: 1,
  rotation: 0,
});

/** The spec, counts and look a synchronous spawn reuses */
const spec = {
  position: { x: 0, y: 0, z: 0 },
  normal: undefined as DecalSurfaceSpec['normal'],
  rotation: 0,
  width: 1,
  height: 1,
  uvRect: [0, 0, 1, 1] as DecalSurfaceSpec['uvRect'],
  lift: 0,
  depth: undefined as number | undefined,
};
const counts: DecalPatchCounts = { vertexCount: 0, indexCount: 0, stride: 1 };
const look = createDecalLook();

/**
 * Stamps a decal on an entity's surface, drawn by the pool's batch: its patch is made by the
 * entity's surface provider (a terrain block's own grid with the toolkit's, so it follows the
 * block exactly; any other mesh's triangles clipped to the decal), its UVs projected along
 * `normal`. A full pool takes its oldest decal's place (faded out first by `fifoFade`).
 * @param pool the pool ({@link createDecalPool})
 * @param opts the target, the place, the source and the decal's look and lifetime
 * @returns the decal's mesh entity, or `null` when it misses the target's surface, no provider
 * matches the target (gone, or not a mesh) or the pool is gone
 * @throws for a target whose surface's code or a source whose kind's code isn't loaded yet (a
 * mesh's, before the first {@link spawnDecalAsync}), a mesh without `normal` or that isn't a plain
 * mesh, a source it can't resolve (an atlas cell the atlas doesn't have, or isn't loaded) or a
 * size it can't take
 * @remarks A decal is cut at its surface's edge (stamp one on each terrain block for a decal across
 * two). A list's choice and a missing rotation are drawn from the pool's random stream, before the
 * surface is read, so a replayed scene stamps the same decals.
 * @example
 * ```ts
 * import { spawnDecal } from 'aekasha/decals';
 *
 * // A step's print on the block under the walker, gone after 20 s
 * spawnDecal(prints, {
 *   target: block.meshEntityId,
 *   position: foot,
 *   rotation: heading,
 *   source: { kind: 'ATLAS', cell: 'footprintBoot' },
 *   lifetimeSec: 20,
 *   fadeSec: 4,
 * });
 * ```
 */
export const spawnDecal = (pool: DecalPool, opts: SpawnDecalOpts): number | null => {
  const where = 'spawnDecal';
  const state = getLiveState(pool, where);
  if (!state || !hasPlaceForSpawn(state, where)) return null;
  const provider = findDecalSurfaceProvider(opts.target, state.world);
  if (!provider) return null;
  if (provider.isLoaded && !provider.isLoaded()) {
    throw new Error(
      `${where}: the decal surface "${provider.id}" of the entity ${opts.target} loads its code on first use: spawn with spawnDecalAsync (once is enough).`
    );
  }
  resolveLook(state, opts, look, where);
  return writeDecal(state, provider, opts, look, where);
};

/**
 * {@link spawnDecal} for any target and source: loads the source kind's code and the target's
 * surface code first when they're loaded on first use (a mesh's, three's `DecalGeometry`), then
 * stamps. The source's choice and a missing rotation are drawn at the call, before the surface's
 * load.
 * @param pool the pool ({@link createDecalPool})
 * @param opts the target, the place, the source and the decal's look and lifetime
 * @returns the decal's mesh entity, or `null` as {@link spawnDecal}'s (also when the target or the
 * pool went during the load)
 * @throws as {@link spawnDecal}, the load aside
 * @remarks Overlapping calls stamp in call order. A mesh decal with more vertices than the pool's
 * `maxPatchVertices` takes a larger slot in the batch, whose buffers then grow once (its place
 * keeps it). The box projects through the whole mesh along the normal over `depth`: a thin mesh's
 * back faces inside it get the decal too.
 * @example
 * ```ts
 * import { spawnDecalAsync } from 'aekasha/decals';
 *
 * // A scorch where a shot hit a crate (the raycast's point and face normal, in world space)
 * await spawnDecalAsync(scorches, {
 *   target: crateId,
 *   position: hit.point,
 *   normal: hit.normal,
 *   source: { kind: 'ATLAS', cell: 'scorch' },
 *   size: 0.6,
 * });
 * ```
 */
export const spawnDecalAsync = async (
  pool: DecalPool,
  opts: SpawnDecalOpts
): Promise<number | null> => {
  const where = 'spawnDecalAsync';
  await loadDecalSourceAsync(opts.source.kind, where);
  const before = getLiveState(pool, where);
  if (!before || !hasPlaceForSpawn(before, where)) return null;
  const first = findDecalSurfaceProvider(opts.target, before.world);
  if (!first) return null;
  if (!first.loadAsync || !first.isLoaded || first.isLoaded()) {
    resolveLook(before, opts, look, where);
    return writeDecal(before, first, opts, look, where);
  }
  const ownLook = resolveLook(before, opts, createDecalLook(), where);
  await first.loadAsync();
  const state = getLiveState(pool, where);
  if (!state || !hasPlaceForSpawn(state, where)) return null;
  const provider = findDecalSurfaceProvider(opts.target, state.world);
  if (!provider) return null;
  if (provider !== first && provider.isLoaded && !provider.isLoaded()) await provider.loadAsync?.();
  return writeDecal(state, provider, opts, ownLook, where);
};

/**
 * Draws a patch the caller writes as a decal of the pool: `write` gets the place's arrays
 * (`patch.getArrays`, whose first call takes the pool's place) and fills them and `out`, as a
 * surface provider's `writePatch` does. For a decal that isn't one placement on a surface (the
 * toolkit's ribbons along a path).
 * @param pool the pool ({@link createDecalPool})
 * @param opts the writer and the decal's life
 * @returns the decal's mesh entity, or `null` when `write` returns false or the pool is gone
 * @throws what `write` throws (a place it took is given back first)
 * @example
 * ```ts
 * import { spawnDecalPatch } from 'aekasha/decals';
 *
 * // A one-triangle decal (the source's rect over it), drawn for 10 s
 * spawnDecalPatch(pool, {
 *   lifetimeSec: 10,
 *   write: (patch, out) => {
 *     const { positions, normals, uvs, decalUvs, indices } = patch.getArrays(3);
 *     positions.set([0, 0.01, 0, 1, 0.01, 0, 0, 0.01, -1]);
 *     normals.set([0, 1, 0, 0, 1, 0, 0, 1, 0]);
 *     decalUvs.set([0, 0, 1, 0, 0, 1]);
 *     uvs.set(decalUvs.subarray(0, 6));
 *     indices.set([0, 1, 2]);
 *     out.vertexCount = 3;
 *     out.indexCount = 3;
 *     out.stride = 1;
 *     return true;
 *   },
 * });
 * ```
 */
export const spawnDecalPatch = (pool: DecalPool, opts: SpawnDecalPatchOpts): number | null => {
  const where = 'spawnDecalPatch';
  const state = getLiveState(pool, where);
  if (!state || !hasPlaceForSpawn(state, where)) return null;
  const patch = beginPatch(state, where);
  let isWritten: boolean;
  try {
    isWritten = opts.write(patch, counts);
  } catch (error) {
    abandonPatch(state);
    throw error;
  }
  return endPatch(state, isWritten, counts, opts);
};

/**
 * A source's look for a pool's decal: its UV rect and size, a list's choice drawn from the pool's
 * random stream. An `ATLAS` look is cached with the pool: the same object for the same source.
 * @param pool the pool ({@link createDecalPool})
 * @param source what the decal shows
 * @param where the calling function's name, for messages (default `'resolveDecalSource'`)
 * @throws for a source it can't resolve (an atlas cell the atlas doesn't have, or isn't loaded; a
 * kind nothing registered, or whose code isn't loaded yet)
 * @example
 * ```ts
 * import { resolveDecalSource } from 'aekasha/decals';
 *
 * // The tracks' cell's metres, to space a strip's tiles
 * const { size } = resolveDecalSource(tracks, { kind: 'ATLAS', cell: 'tireTracks' });
 * ```
 */
export const resolveDecalSource = (
  pool: DecalPool,
  source: DecalSource,
  where = 'resolveDecalSource'
): DecalSourceLook => {
  const state = getPoolState(pool);
  if (!state) throw new Error(`${where}: "${pool.id}" isn't a decal pool (createDecalPool).`);
  return resolveSource(state, source, where);
};

/**
 * A source's look for the pool's decal (an `ATLAS` one cached with the pool).
 * @internal
 */
export const resolveSource = (state: PoolState, source: DecalSource, where: string) =>
  getLoadedDecalSourceKind(source.kind, where).resolve(
    source,
    getSourceContext(state, source.kind, where)
  );

/**
 * A source's look and kind into a decal's look.
 * @internal
 */
export const setLookSource = (
  state: PoolState,
  source: DecalSource,
  out: DecalLook,
  where: string
) => {
  const kind = getLoadedDecalSourceKind(source.kind, where);
  out.source = kind.resolve(source, getSourceContext(state, source.kind, where));
  out.kind = kind;
  return out;
};

/** Resolves the source (a list's choice drawn from the pool's random stream), then the size and
 * the rotation (a missing one drawn) into `out` */
const resolveLook = (state: PoolState, opts: SpawnDecalOpts, out: DecalLook, where: string) => {
  setLookSource(state, opts.source, out, where);
  setDecalSize(out.source, opts.size, out, where);
  out.rotation =
    opts.rotation ?? state.sourceContexts.get(opts.source.kind)!.random() * Math.PI * 2;
  return out;
};

/**
 * A decal's width and height into `out`: the option's, else the source's size.
 * @internal
 */
export const setDecalSize = (
  source: DecalSourceLook,
  size: SpawnDecalOpts['size'],
  out: DecalLook,
  where: string
) => {
  if (Array.isArray(size)) {
    out.width = size[0];
    out.height = size[1];
  } else if (typeof size === 'number') {
    out.width = size;
    out.height = source.size ? (size * source.size[1]) / source.size[0] : size;
  } else if (source.size) {
    out.width = source.size[0];
    out.height = source.size[1];
  } else {
    throw new Error(
      `${where}: the decal "${source.id}" has no size of its own (an atlas cell's physicalSize): give the decal a size.`
    );
  }
  if (!(out.width > 0) || !(out.height > 0)) {
    throw new Error(
      `${where}: the decal "${source.id}" is ${out.width} × ${out.height} m: give it a size over 0.`
    );
  }
};

/** Whether a spawn has a place: none when placed decals hold every place (warned once a pool) */
const hasPlaceForSpawn = (state: PoolState, where: string) => {
  if (hasPlaceFor(state)) return true;
  if (!state.isFullWarned) {
    state.isFullWarned = true;
    lwarn(
      `${where}: every place of the decal pool "${state.pool.id}" is held by a placed decal (createDecalEntityAsync): nothing is spawned (raise its maxDecals).`
    );
  }
  return false;
};

/** The spawn's patch by the provider, into the pool's place; a miss takes none */
const writeDecal = (
  state: PoolState,
  provider: DecalSurfaceProvider,
  opts: SpawnDecalOpts,
  decalLook: DecalLook,
  where: string
) => {
  const isWritten = writeDecalPatch(
    state,
    provider,
    opts.target,
    opts.position,
    opts.normal,
    opts.depth,
    decalLook,
    where,
    -1
  );
  return endPatch(state, isWritten, counts, opts);
};

/**
 * Writes a decal's patch by the provider into the pool's place (`heldIndex`, a held place's, else
 * the place its `getArrays` takes) and the shared counts, then its source kind's `shapePatch` over
 * it; the place is given back for a throw (a held one kept). Returns whether it's written: the caller ends the patch (`endPatch`,
 * `endHeldPatch`) with {@link getDecalPatchCounts}.
 * @internal
 */
export const writeDecalPatch = (
  state: PoolState,
  provider: DecalSurfaceProvider,
  target: number,
  position: DecalSurfaceSpec['position'],
  normal: DecalSurfaceSpec['normal'],
  depth: number | undefined,
  decalLook: DecalLook,
  where: string,
  heldIndex: number
) => {
  spec.position.x = position.x;
  spec.position.y = position.y;
  spec.position.z = position.z;
  spec.normal = normal;
  spec.rotation = decalLook.rotation;
  spec.width = decalLook.width;
  spec.height = decalLook.height;
  spec.uvRect = decalLook.source.rect;
  spec.lift = state.lift;
  spec.depth = depth;
  const patch = beginPatch(state, where, heldIndex);
  let isWritten: boolean;
  try {
    isWritten = provider.writePatch(target, spec, patch, counts);
    const shapePatch = decalLook.kind?.shapePatch;
    if (isWritten && shapePatch) isWritten = shapePatch(decalLook.source, spec, patch, counts);
  } catch (error) {
    abandonPatch(state);
    throw error;
  }
  if (isWritten && counts.stride > 1 && !state.isStrideWarned) {
    state.isStrideWarned = true;
    lwarn(
      `${where}: a decal of the pool "${state.pool.id}" covers more of its surface's grid than its maxPatchVertices (${state.pool.maxPatchVertices}) holds: it takes every ${counts.stride}th grid line, no longer on the surface's triangles (raise maxPatchVertices or the lift).`
    );
  }
  return isWritten;
};

/**
 * The counts {@link writeDecalPatch} wrote.
 * @internal
 */
export const getDecalPatchCounts = () => counts;
