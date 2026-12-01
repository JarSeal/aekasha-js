// Decal pools (p309 D4, Phase 4; moved into the engine by p396 D3): footprints, impacts and tracks
// stamped while a scene runs. A pool is an explicit `BATCHED` merge group (p375: one render object
// for every decal; one multi-draw on WebGL2, a draw per decal on WebGPU), its decals mesh entities
// joined to it, each with its own geometry: a patch a surface provider wrote (`DecalSurfaces.ts`:
// a mesh's triangles clipped to the decal, a terrain block's own grid) or one the caller wrote
// (`spawnDecalPatch`: the toolkit's ribbons), in world space on an entity at the origin, so a decal
// is placed by its geometry alone (a `TRANSFORM` written outside `MAIN` would reach the batch a
// frame after the slot's rewrite). The pool keeps at most `maxDecals` entities: a spawn takes a
// free place (one never used, or a decal whose lifetime ended), else the oldest decal's, rewrites
// its patch in place (`updateMergeMember`, which also draws it last in a `JOIN` batch: on top) and
// keeps every slot within the group's `geometryReserve`, so the batch's buffers stop growing. Fades
// are the member's colour's opacity (`setMergeMemberColor`), written only on a change: a lifetime's
// last `fadeSec` by time (the pool's system, only the decals fading), and the oldest `fifoFade`
// decals by their place in line for reuse (on a spawn or an expiry), so the decal a full pool takes
// next is already faded out. Visual only: no physics, and the draws a spawn makes come from a
// named random stream. The spawns are `DecalSpawn.ts`. A placed decal (`DecalEntities.ts`, p396
// Phase 3) holds its place: out of the line, no lifetime, its patch rewritten in place when its
// target or placement changes; a spawn never takes a held place.
import * as THREE from 'three/webgpu';
import { saveBufferGeometry } from '../../kernel/assets/Geometry';
import { getMaterial } from '../../kernel/assets/Material';
import { getECSWorld } from '../../kernel/ecs/ECS';
import type { ECSWorld } from '../../kernel/ecs/ECS';
import { ECSSystemStage } from '../../kernel/loop/SystemStages';
import { createMeshEntity } from '../../kernel/mesh/Mesh';
import { getRandomStream } from '../../utils/RandomStreams';
import { lwarn } from '../../utils/Logger';
import {
  addToMergeGroup,
  createMergeGroup,
  dissolveMergeGroup,
  updateMergeMember,
} from '../merging/MergeGroups';
import { setMergeMemberColor } from '../merging/MergeMemberColor';
import type { MergeTransparentOrder } from '../merging/MergeTypes';
import { createDecalPatchArrays, getDecalPatchMaxIndices } from './DecalPatch';
import type { DecalPatchArrays, DecalPatchCounts } from './DecalPatch';
import type { DecalSourceContext, DecalSourceLook } from './DecalSources';
import { assertDecalsInstalled, decalState } from './DecalState';
import type { DecalPatchTarget } from './DecalSurfaces';
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the JSDoc's {@link spawnDecal} resolves through it (a type import: DecalSpawn imports this file)
import type { spawnDecal } from './DecalSpawn';

const DEFAULTS = {
  maxDecals: 128,
  /** A 13 × 13 window: a 3 m decal turned 45° on a 0.5 m grid */
  maxPatchVertices: 169,
  /** Metres along the surface's normals; the material's polygon offset does the coplanar work */
  lift: 0.005,
  // p309's render order bands
  /** After the terrain (0), before other transparents (20 and up) */
  renderOrder: 10,
  transparentOrder: 'JOIN' as MergeTransparentOrder,
  randomStream: 'decals',
  fadeSec: 1,
};
/** A written opacity this close to the new one isn't written again */
const OPACITY_EPSILON = 1e-3;

/** How {@link createDecalPool} makes a pool. */
export type CreateDecalPoolOpts = {
  /** The pool's id, also its merge group's (unique in its world). */
  id: string;
  /** The material's id every decal of the pool draws with (a decal material the scene lists, eg. the toolkit's `decalsGround_blend`). */
  material: string;
  /** The `DECAL` atlas the material samples (eg. `decalsGround`): an `ATLAS` source's, when it names none. */
  atlas?: string;
  /** The most decals at once (default 128); a spawn past it takes the oldest's place. */
  maxDecals?: number;
  /** The most vertices a decal's patch has (default 169), every slot's reserve in the batch: a grid surface's decal whose window has more takes every n-th grid line (warned once), a mesh decal with more takes a larger slot. */
  maxPatchVertices?: number;
  /** How far a patch is lifted along the surface's normals, metres (default 0.005). */
  lift?: number;
  /** How many of the oldest decals fade out by their place in line for reuse (default `maxDecals / 8`, rounded; 0: none, a full pool's oldest decal goes at once). */
  fifoFade?: number;
  /** The decals' `renderOrder` (default 10: after the terrain). */
  renderOrder?: number;
  /** Whether the decals receive shadows (default true; they never cast). */
  receiveShadow?: boolean;
  /** A `BLEND` material's draw order (default `'JOIN'`: the newest on top; `'DEPTH'`: back to front). */
  transparentOrder?: MergeTransparentOrder;
  /** The random stream a spawn draws a source's choice (a cell from a list) and a missing rotation from (default `'decals'`). */
  randomStream?: string;
  /** Extra float vertex attributes every patch of the pool carries, by name, their floats per vertex (1 to 4): a source's `shapePatch` writes them (`arrays.attributes`; a surface doesn't). Not `position`, `normal`, `uv` or `uv1`. */
  attributes?: Readonly<Record<string, number>>;
  /** The pool's world (default: the default world). */
  world?: ECSWorld;
};

/** A pool of decals ({@link createDecalPool}). */
export type DecalPool = {
  /** The pool's id, and its merge group's. */
  readonly id: string;
  /** The material its decals draw with. */
  readonly material: string;
  /** The atlas of its `ATLAS` sources that name none. */
  readonly atlas: string | undefined;
  /** The most decals at once. */
  readonly maxDecals: number;
  /** The most vertices a place holds without growing the batch. */
  readonly maxPatchVertices: number;
  /** The random stream its spawns draw from. */
  readonly randomStream: string;
  /** Its world: its decals' and its group's, where a surface's target entity is read. */
  readonly world: ECSWorld;
  /** The decals drawn now: spawned, and their lifetime not over. */
  getDecalCount: () => number;
  /** Whether the pool is gone: disposed, or its scene left. */
  isDisposed: () => boolean;
  /** Deletes the pool's decals and its merge group now (its scene's exit deletes them anyway). Safe to call twice. */
  dispose: () => void;
};

/**
 * A place in the pool: its decal's entity, geometry and patch arrays.
 * @internal
 */
export type DecalPlace = {
  entityId: number;
  geometry: THREE.BufferGeometry;
  arrays: DecalPatchArrays;
};

/**
 * The patch target a spawn hands a writer: its `where` set per spawn, its place taken by the
 * first `getArrays`.
 * @internal
 */
export type PoolPatchTarget = DecalPatchTarget & {
  where: string;
  index: number;
};

/**
 * A pool's state: its settings, places, line and fades.
 * @internal
 */
export type PoolState = {
  pool: DecalPool;
  world: ECSWorld;
  lift: number;
  /** Its patches' extra vertex attributes */
  attributes: Readonly<Record<string, number>> | undefined;
  fifoFade: number;
  renderOrder: number;
  receiveShadow: boolean;
  places: DecalPlace[];
  /** The places drawn now, oldest first (`orderCount` of them) */
  order: Int32Array;
  orderCount: number;
  /** The places made and not drawn (their lifetime over) */
  free: number[];
  /** Per place: seconds drawn, lifetime (Infinity: none), fade, opacity, the FIFO's factor and
   * the opacity last written */
  age: Float32Array;
  lifetime: Float32Array;
  fadeSec: Float32Array;
  opacity: Float32Array;
  fifoFactor: Float32Array;
  written: Float32Array;
  /** The places drawn with a finite lifetime */
  timedCount: number;
  /** Per place: 1 while a placed decal holds it (out of the line, never taken by a spawn) */
  held: Uint8Array;
  heldCount: number;
  /** Whether a spawn into a pool whose places are all held was warned of */
  isFullWarned: boolean;
  /** The spawns that took the oldest drawn decal's place (the FIFO's line): the debugger's
   * pressure figure */
  evictions: number;
  /** Each source kind's context, its looks cached in it */
  sourceContexts: Map<string, DecalSourceContext & { where: string }>;
  patch: PoolPatchTarget;
  isStrideWarned: boolean;
  isDisposed: boolean;
  end: () => void;
};

const states = new WeakMap<DecalPool, PoolState>();
/** The pools not ended yet, in creation order (the debugger's Decals tab) */
const liveStates = new Set<PoolState>();
const colorOpts: { color?: THREE.ColorRepresentation; opacity?: number } = {};

const getSystemId = (id: string) => `decalPool:${id}`;

/**
 * A pool place's entity's app id.
 * @internal
 */
export const getDecalPlaceAppId = (poolId: string, index: number) => `decalPool/${poolId}/${index}`;

/**
 * Whether an app id is a pool place's own (a spawned decal's, or a placed decal's without an app
 * id of its own): the debugger's.
 * @internal
 */
export const isDecalPlaceAppId = (appId: string) => appId.startsWith('decalPool/');

const checkInteger = (name: string, value: number, min: number, max: number) => {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`createDecalPool: ${name} is ${value}: use an integer from ${min} to ${max}.`);
  }
};

/** The patch's own attributes, which an extra one can't be */
const PATCH_ATTRIBUTES = new Set(['position', 'normal', 'uv', 'uv1']);

const checkAttributes = (attributes: CreateDecalPoolOpts['attributes']) => {
  for (const name in attributes) {
    if (PATCH_ATTRIBUTES.has(name)) {
      throw new Error(`createDecalPool: the attribute "${name}" is the patch's own: name it else.`);
    }
    checkInteger(`the attribute "${name}"'s size`, attributes[name], 1, 4);
  }
};

/**
 * Makes a pool of decals: an explicit `BATCHED` merge group (`aekasha/merging`) whose members are
 * the decals {@link spawnDecal} stamps, drawn as one render object with one material. It belongs
 * to the scene it's made in: that scene's exit deletes its decals and group, and the pool is gone.
 * @param opts the pool's id and material, its atlas, its size and the decals' settings
 * @returns the pool: its id, settings, decal count and `dispose`
 * @throws without the `decals()` feature, for a material the scene doesn't list, a `maxDecals`,
 * `maxPatchVertices` or `fifoFade` out of range, an attribute named as the patch's own or of a size
 * out of range, or a merge group id taken
 * @remarks The material's mode decides the batch's: a transparent material's decals are sorted by
 * `transparentOrder`, an opaque one's drawn in the opaque pass. Make the pool in the scene's code,
 * after its load: an `ATLAS` decal's cell is read from the atlas's loaded slots.
 * @example
 * ```ts
 * import { createDecalPool, spawnDecal } from 'aekasha/decals';
 *
 * // A scene file's scene function: its scene JSON lists the decalsGround_cutout material
 * export const scene = async () => {
 *   const prints = createDecalPool({ id: 'prints', material: 'decalsGround_cutout', atlas: 'decalsGround' });
 *   spawnDecal(prints, {
 *     target: groundId,
 *     position: { x: 2, y: 0, z: -1 },
 *     normal: { x: 0, y: 1, z: 0 },
 *     source: { kind: 'ATLAS', cell: 'footprintBoot' },
 *     lifetimeSec: 30,
 *   });
 * };
 * ```
 */
export const createDecalPool = (opts: CreateDecalPoolOpts): DecalPool => {
  assertDecalsInstalled('createDecalPool');
  const maxDecals = opts.maxDecals ?? DEFAULTS.maxDecals;
  const maxPatchVertices = opts.maxPatchVertices ?? DEFAULTS.maxPatchVertices;
  checkInteger('maxDecals', maxDecals, 1, 65536);
  checkInteger('maxPatchVertices', maxPatchVertices, 4, 65536);
  const fifoFade = opts.fifoFade ?? Math.round(maxDecals / 8);
  checkInteger('fifoFade', fifoFade, 0, maxDecals);
  checkAttributes(opts.attributes);
  const material = getMaterial(opts.material);
  if (!material) {
    throw new Error(
      `createDecalPool: the material "${opts.material}" isn't loaded (list it in the scene JSON's materials).`
    );
  }
  const world = opts.world ?? getECSWorld();
  const receiveShadow = opts.receiveShadow ?? true;
  createMergeGroup(
    {
      id: opts.id,
      mode: 'BATCHED',
      castShadow: false,
      receiveShadow,
      geometryReserve: {
        vertices: maxPatchVertices,
        indices: getDecalPatchMaxIndices(maxPatchVertices),
      },
      ...(material.transparent
        ? { transparentOrder: opts.transparentOrder ?? DEFAULTS.transparentOrder }
        : {}),
    },
    world
  );

  const pool: DecalPool = {
    id: opts.id,
    material: opts.material,
    atlas: opts.atlas,
    maxDecals,
    maxPatchVertices,
    randomStream: opts.randomStream ?? DEFAULTS.randomStream,
    world,
    getDecalCount: () => state.orderCount + state.heldCount,
    isDisposed: () => state.isDisposed,
    dispose: () => {
      if (state.isDisposed) return;
      for (const place of state.places) world.deleteEntity(place.entityId);
      dissolveMergeGroup(opts.id, world);
      state.end();
    },
  };
  const state: PoolState = {
    pool,
    world,
    lift: opts.lift ?? DEFAULTS.lift,
    attributes: opts.attributes && { ...opts.attributes },
    fifoFade,
    renderOrder: opts.renderOrder ?? DEFAULTS.renderOrder,
    receiveShadow,
    places: [],
    order: new Int32Array(maxDecals),
    orderCount: 0,
    free: [],
    age: new Float32Array(maxDecals),
    lifetime: new Float32Array(maxDecals),
    fadeSec: new Float32Array(maxDecals),
    opacity: new Float32Array(maxDecals),
    fifoFactor: new Float32Array(maxDecals),
    written: new Float32Array(maxDecals),
    timedCount: 0,
    held: new Uint8Array(maxDecals),
    heldCount: 0,
    isFullWarned: false,
    evictions: 0,
    sourceContexts: new Map(),
    patch: {
      world,
      poolId: opts.id,
      maxPatchVertices,
      where: '',
      index: -1,
      getArrays: (minVertices) => takePatchArrays(state, minVertices),
    },
    isStrideWarned: false,
    isDisposed: false,
    end: () => endPool(state),
  };
  states.set(pool, state);
  liveStates.add(state);
  world.addSystem(ECSSystemStage.APP_LOGIC, getSystemId(opts.id), (_world, dt) =>
    ageDecals(state, dt)
  );
  // The pool's scene's exit deletes its entities and group: the first exit after it's made
  decalState.exitListeners.add(state.end);
  return pool;
};

/** The pool's system and exit listener gone, the pool marked disposed */
const endPool = (state: PoolState) => {
  if (state.isDisposed) return;
  state.isDisposed = true;
  liveStates.delete(state);
  state.world.removeSystem(getSystemId(state.pool.id));
  decalState.exitListeners.delete(state.end);
};

/**
 * A pool's state, gone or not.
 * @internal
 */
export const getPoolState = (pool: DecalPool) => states.get(pool);

/**
 * The pools not ended yet (disposed, or their scene left), in creation order: the debugger's.
 * @internal
 */
export const getLiveDecalPoolStates = (): ReadonlySet<PoolState> => liveStates;

/**
 * The pool's state while it lives; a warning and undefined once it's gone.
 * @internal
 */
export const getLiveState = (pool: DecalPool, where: string) => {
  const state = states.get(pool);
  if (state && !state.isDisposed) return state;
  lwarn(`${where}: the decal pool "${pool.id}" is gone (disposed, or its scene left).`);
  return undefined;
};

/**
 * A source kind's context for the pool, made once per kind (its looks cached in it), its `where`
 * set.
 * @internal
 */
export const getSourceContext = (state: PoolState, kind: string, where: string) => {
  let ctx = state.sourceContexts.get(kind);
  if (!ctx) {
    const stream = state.pool.randomStream;
    ctx = {
      pool: state.pool,
      random: () => getRandomStream(stream)(),
      cache: new Map<string, DecalSourceLook>(),
      where,
    };
    state.sourceContexts.set(kind, ctx);
  }
  ctx.where = where;
  return ctx;
};

/** `getArrays`: the first call takes the pool's place (made, free or the oldest's), every call
 * grows its arrays to `minVertices` */
const takePatchArrays = (state: PoolState, minVertices?: number) => {
  const { patch } = state;
  if (patch.index < 0) {
    patch.index = takePlace(state);
    if (patch.index >= state.places.length) placeDraft.arrays = undefined;
  }
  const place = state.places[patch.index];
  let arrays = place ? place.arrays : placeDraft.arrays;
  const needed = Math.max(minVertices ?? 0, 4);
  if (!arrays || needed * 3 > arrays.positions.length) {
    arrays = createDecalPatchArrays(
      Math.max(needed, arrays ? 4 : state.pool.maxPatchVertices),
      state.attributes
    );
    if (place) place.arrays = arrays;
    else placeDraft.arrays = arrays;
  }
  return arrays;
};

/** A new place's arrays before its spawn ends (its geometry and entity made by `finishSpawn`) */
const placeDraft: { arrays: DecalPatchArrays | undefined } = { arrays: undefined };

/**
 * Whether the pool has a place for a new decal: a free one, one not made yet, or a spawned
 * decal's (not when placed decals hold every place).
 * @internal
 */
export const hasPlaceFor = (state: PoolState) =>
  state.free.length > 0 || state.places.length < state.pool.maxDecals || state.orderCount > 0;

/**
 * Starts a spawn's write: the patch target's place not taken yet (or `heldIndex`, the place a
 * placed decal holds, to rewrite it), its `where` set.
 * @internal
 */
export const beginPatch = (state: PoolState, where: string, heldIndex = -1) => {
  state.patch.index = heldIndex;
  state.patch.where = where;
  placeDraft.arrays = undefined;
  return state.patch;
};

/**
 * Ends a spawn's write: a patch written (`isWritten`) is drawn in the place `getArrays` took
 * ({@link finishSpawn}), held by a placed decal with `hold`; a miss gives a taken place back.
 * Returns the decal's entity, or null.
 * @internal
 */
export const endPatch = (
  state: PoolState,
  isWritten: boolean,
  counts: DecalPatchCounts,
  opts: Pick<DecalSpawnLife, 'color' | 'opacity' | 'lifetimeSec' | 'fadeSec'>,
  hold = false
) => {
  const index = state.patch.index;
  state.patch.index = -1;
  if (index < 0) return null;
  if (!isWritten) {
    releasePlace(state, index);
    placeDraft.arrays = undefined;
    return null;
  }
  const place = state.places[index] ?? createPlace(placeDraft.arrays!);
  placeDraft.arrays = undefined;
  return finishSpawn(state, index, place, counts, opts, hold);
};

/**
 * Ends the rewrite of a held place's patch (begun with its index): a patch written is drawn
 * there, shown again when a miss hid it; a miss hides the place, still held. Returns whether it's
 * drawn.
 * @internal
 */
export const endHeldPatch = (
  state: PoolState,
  index: number,
  isWritten: boolean,
  counts: DecalPatchCounts
) => {
  state.patch.index = -1;
  const { world } = state;
  const { entityId, geometry, arrays } = state.places[index];
  if (!isWritten) {
    if (!world.isDisabled(entityId)) world.setDisabled(entityId, true);
    return false;
  }
  setPatchAttributes(geometry, arrays, counts);
  updateMergeMember(entityId, world);
  return true;
};

/**
 * Gives a held place back to the pool: free, hidden (its entity, if alive, a spawn's again; one
 * deleted is made again by the spawn that takes the place).
 * @internal
 */
export const releaseHeldPlace = (state: PoolState, index: number) => {
  if (!state.held[index]) return;
  state.held[index] = 0;
  state.heldCount--;
  releasePlace(state, index);
  writeFifoFades(state);
};

/**
 * Gives back the place a write took and didn't use: hidden and free (a place never made is just
 * not made).
 * @internal
 */
export const abandonPatch = (state: PoolState) => {
  const index = state.patch.index;
  state.patch.index = -1;
  placeDraft.arrays = undefined;
  // A held place's rewrite that threw keeps its place (and the patch it had)
  if (index >= 0 && !state.held[index]) releasePlace(state, index);
};

/** What a decal's life and colour are: the spawns' shared options. */
export type DecalSpawnLife = {
  /** Multiplied into the material's colour (default white). */
  color?: THREE.ColorRepresentation;
  /** Its opacity, 0..1 (default 1), before the fades. */
  opacity?: number;
  /** Seconds it's drawn for (default: until the pool takes its place). */
  lifetimeSec?: number;
  /** Seconds its lifetime's end fades over (default 1). */
  fadeSec?: number;
};

/** A place taken back unused: hidden and free */
const releasePlace = (state: PoolState, index: number) => {
  if (index >= state.places.length) return;
  const { entityId } = state.places[index];
  const { world } = state;
  if (world.isAlive(entityId) && !world.isDisabled(entityId)) world.setDisabled(entityId, true);
  state.free.push(index);
};

/** A spawn's end: the place's geometry from its arrays, its entity made and joined (a new place,
 * or one whose entity was deleted: a placed decal's) or shown and its slot rewritten, its
 * lifetime, colour and the FIFO's fades; with `hold`, held by a placed decal instead of in line */
const finishSpawn = (
  state: PoolState,
  index: number,
  place: DecalPlace,
  patchCounts: DecalPatchCounts,
  opts: DecalSpawnLife,
  hold: boolean
) => {
  const { world, pool } = state;
  const isMade = index < state.places.length && world.isAlive(place.entityId);
  // A deleted entity's geometry went with it (released): the place's arrays get a new one
  if (index < state.places.length && !isMade) place.geometry = new THREE.BufferGeometry();
  setPatchAttributes(place.geometry, place.arrays, patchCounts);
  if (isMade) {
    if (world.isDisabled(place.entityId)) world.setDisabled(place.entityId, false);
    updateMergeMember(place.entityId, world);
  } else {
    place.entityId = createMeshEntity(
      {
        geo: saveBufferGeometry(place.geometry),
        mat: pool.material,
        castShadow: false,
        receiveShadow: state.receiveShadow,
        renderOrder: state.renderOrder,
      },
      { world, appId: getDecalPlaceAppId(pool.id, index) }
    );
    if (index >= state.places.length) state.places.push(place);
    addToMergeGroup(pool.id, [place.entityId], world);
  }

  const lifetime = hold ? Infinity : opts.lifetimeSec ?? Infinity;
  if (lifetime !== Infinity) state.timedCount++;
  state.age[index] = 0;
  state.lifetime[index] = lifetime;
  state.fadeSec[index] = opts.fadeSec ?? DEFAULTS.fadeSec;
  state.opacity[index] = opts.opacity ?? 1;
  state.fifoFactor[index] = 1;
  if (hold) {
    state.held[index] = 1;
    state.heldCount++;
  } else {
    state.order[state.orderCount++] = index;
  }
  colorOpts.color = opts.color ?? 0xffffff;
  writeOpacity(state, index, true);
  colorOpts.color = undefined;
  writeFifoFades(state);
  return place.entityId;
};

/** The place a spawn takes: a free one, a new one (its index past the places made), else the
 * oldest drawn (out of the line) */
const takePlace = (state: PoolState) => {
  if (state.free.length) return state.free.pop()!;
  if (state.places.length < state.pool.maxDecals) return state.places.length;
  // The callers check `hasPlaceFor` first
  if (!state.orderCount) throw new Error(`The decal pool "${state.pool.id}" has no place left.`);
  const index = state.order[0];
  removeFromOrder(state, 0);
  state.evictions++;
  if (state.lifetime[index] !== Infinity) state.timedCount--;
  return index;
};

/** A new place: its arrays, a geometry (its entity made by the spawn) */
const createPlace = (arrays: DecalPatchArrays): DecalPlace => ({
  entityId: -1,
  geometry: new THREE.BufferGeometry(),
  arrays,
});

const removeFromOrder = (state: PoolState, rank: number) => {
  state.order.copyWithin(rank, rank + 1, state.orderCount);
  state.orderCount--;
};

/** An attribute over its place's whole array, made once per array (a mesh decal past the arrays
 * gets new ones): the batch copies a vertex attribute's whole array into its slot anyway (three
 * r187's `setGeometryAt`, the rest of the slot zeroed), and only the index's range is drawn; but
 * three bounds a slot by all its vertices, so the tail's positions are the patch's first (see
 * `fillPositionTail`) */
const setAttribute = (
  geometry: THREE.BufferGeometry,
  name: string,
  array: Float32Array,
  itemSize: number
) => {
  const attribute = geometry.getAttribute(name) as THREE.BufferAttribute | undefined;
  if (attribute?.array === array) attribute.needsUpdate = true;
  else geometry.setAttribute(name, new THREE.BufferAttribute(array, itemSize));
};

/** The positions past the patch's set to its first vertex: three bounds a batch's slot (and so
 * culls its instance, and places it in a shadow camera's view) by every vertex of the source's
 * position attribute, so a tail left at the origin, or at an older patch's place, would stretch
 * it there; never indexed, so never drawn */
const fillPositionTail = (positions: Float32Array, vertexCount: number) => {
  if (vertexCount === 0) return;
  const x = positions[0];
  const y = positions[1];
  const z = positions[2];
  for (let i = vertexCount * 3; i < positions.length; i += 3) {
    positions[i] = x;
    positions[i + 1] = y;
    positions[i + 2] = z;
  }
};

/** The patch's bounds from its vertices, into the geometry's own box and sphere */
const setPatchBounds = (
  geometry: THREE.BufferGeometry,
  positions: Float32Array,
  vertexCount: number
) => {
  const box = (geometry.boundingBox ??= new THREE.Box3());
  const sphere = (geometry.boundingSphere ??= new THREE.Sphere());
  box.makeEmpty();
  if (vertexCount === 0) {
    sphere.makeEmpty();
    return;
  }
  const { min, max } = box;
  for (let i = 0; i < vertexCount * 3; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (x < min.x) min.x = x;
    if (y < min.y) min.y = y;
    if (z < min.z) min.z = z;
    if (x > max.x) max.x = x;
    if (y > max.y) max.y = y;
    if (z > max.z) max.z = z;
  }
  box.getCenter(sphere.center);
  const { x: cx, y: cy, z: cz } = sphere.center;
  let radiusSq = 0;
  for (let i = 0; i < vertexCount * 3; i += 3) {
    const dx = positions[i] - cx;
    const dy = positions[i + 1] - cy;
    const dz = positions[i + 2] - cz;
    radiusSq = Math.max(radiusSq, dx * dx + dy * dy + dz * dz);
  }
  sphere.radius = Math.sqrt(radiusSq);
};

/** The place's geometry from its arrays, allocating nothing unless the arrays are new: the vertex
 * attributes over the whole arrays, the index's `count` the patch's (three documents it read-only,
 * but both the batch's copy and a draw read it, and a new view per spawn is what this avoids) */
const setPatchAttributes = (
  geometry: THREE.BufferGeometry,
  arrays: DecalPatchArrays,
  { vertexCount, indexCount }: DecalPatchCounts
) => {
  fillPositionTail(arrays.positions, vertexCount);
  setAttribute(geometry, 'position', arrays.positions, 3);
  setAttribute(geometry, 'normal', arrays.normals, 3);
  setAttribute(geometry, 'uv', arrays.uvs, 2);
  setAttribute(geometry, 'uv1', arrays.decalUvs, 2);
  const { attributes } = arrays;
  for (const name in attributes) {
    const array = attributes[name];
    setAttribute(geometry, name, array, array.length / (arrays.positions.length / 3));
  }
  let index = geometry.index;
  if (index?.array !== arrays.indices) {
    index = new THREE.BufferAttribute(arrays.indices, 1);
    geometry.setIndex(index);
  }
  // A plain field in three r187, typed read-only: re-check on a three upgrade
  (index as { count: number }).count = indexCount;
  index.needsUpdate = true;
  setPatchBounds(geometry, arrays.positions, vertexCount);
};

/**
 * A held place's colour (undefined keeps it) and own opacity, written now.
 * @internal
 */
export const setHeldPlaceColor = (
  state: PoolState,
  index: number,
  color: THREE.ColorRepresentation | undefined,
  opacity: number
) => {
  state.opacity[index] = opacity;
  colorOpts.color = color;
  writeOpacity(state, index, true);
  colorOpts.color = undefined;
};

/** A decal's opacity: its own × its FIFO factor × its lifetime's fade; written on a change (or
 * `force`, with `colorOpts.color`) */
const writeOpacity = (state: PoolState, index: number, force = false) => {
  const remaining = state.lifetime[index] - state.age[index];
  const fade = state.fadeSec[index];
  const timeFactor = remaining >= fade ? 1 : fade > 0 ? Math.max(0, remaining / fade) : 0;
  const opacity = state.opacity[index] * state.fifoFactor[index] * timeFactor;
  if (!force && Math.abs(opacity - state.written[index]) < OPACITY_EPSILON) return;
  state.written[index] = opacity;
  colorOpts.opacity = opacity;
  setMergeMemberColor(state.places[index].entityId, colorOpts, state.world);
};

/** The oldest `fifoFade` decals' opacity by how many spawns are left before their place is taken */
const writeFifoFades = (state: PoolState) => {
  const { fifoFade, order } = state;
  const available = state.free.length + state.pool.maxDecals - state.places.length;
  const band = Math.min(fifoFade, state.orderCount);
  for (let rank = 0; rank < band; rank++) {
    const index = order[rank];
    const factor = Math.min(1, (available + rank + 1) / (fifoFade + 1));
    if (factor === state.fifoFactor[index]) continue;
    state.fifoFactor[index] = factor;
    writeOpacity(state, index);
  }
};

/** The pool's system: the lifetimes' ages, their fades, and the decals whose lifetime ended
 * hidden (`DISABLED`) and their places freed. Allocates nothing. */
const ageDecals = (state: PoolState, dt: number) => {
  if (!state.timedCount) return;
  let hasExpired = false;
  for (let rank = 0; rank < state.orderCount; rank++) {
    const index = state.order[rank];
    const lifetime = state.lifetime[index];
    if (lifetime === Infinity) continue;
    const age = (state.age[index] += dt);
    if (age < lifetime) {
      if (lifetime - age < state.fadeSec[index]) writeOpacity(state, index);
      continue;
    }
    state.world.setDisabled(state.places[index].entityId, true);
    state.free.push(index);
    state.timedCount--;
    removeFromOrder(state, rank);
    rank--;
    hasExpired = true;
  }
  if (hasExpired) writeFifoFades(state);
};
