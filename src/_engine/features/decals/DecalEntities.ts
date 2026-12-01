// Placed decals (p396 Phase 3): a decal entity placed on a target entity, its placement kept in
// the target's space (the `DECAL` component, `DecalTypes.ts`). Its entity is a place of its pool
// (`DecalPools.ts`) that it holds: out of the pool's line, never taken by a spawn. Its patch is
// written at its creation, then rewritten in place by `decalSyncSystem` (APP_RENDER_SYNC at
// DECAL_SYNC: after the pose producers, before culling) when its target moved (its `OBJECT3D`'s
// version, or its world matrix for a dynamic body's mesh), its target's object or geometry was
// replaced (a LOD level), or `updateDecalEntity` changed it: at most DECAL_REBUILDS_PER_FRAME a
// frame, round robin, the rest waiting. The system also lets the place go when the decal entity
// was deleted or its `DECAL` removed, and deletes the decal when its target is gone. Without a
// pool a decal goes into its scene's pool for its material (`decals:<material>`, made on first
// use), or without either the pool its source kind gives (p397: a text's, by its font). Visual
// only, like the pools: nothing here is simulation.
import * as THREE from 'three/webgpu';
import { getECSWorld } from '../../kernel/ecs/ECS';
import type { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { CreateEntityOpts } from '../../kernel/ecs/ECSHelpers';
import { IS_DEBUG_ENV, IS_PROD_TEST_MODE } from '../../kernel/config/Config';
import { APP_RENDER_SYNC_ORDER, ECSSystemStage } from '../../kernel/loop/SystemStages';
import { lwarn } from '../../utils/Logger';
import { getDecalFrame } from './DecalPatch';
import type { DecalFrame } from './DecalPatch';
import {
  createDecalPool,
  endHeldPatch,
  endPatch,
  getDecalPlaceAppId,
  getLiveState,
  getPoolState,
  hasPlaceFor,
  releaseHeldPlace,
  setHeldPlaceColor,
  type DecalPool,
  type PoolState,
} from './DecalPools';
import { getLoadedDecalSourceKind, loadDecalSourceAsync } from './DecalSources';
import type { DecalSource } from './DecalSources';
import {
  createDecalLook,
  getDecalPatchCounts,
  setDecalSize,
  setLookSource,
  writeDecalPatch,
  type DecalLook,
} from './DecalSpawn';
import { assertDecalsInstalled } from './DecalState';
import { findDecalSurfaceProvider } from './DecalSurfaces';
import type { DecalSurfaceProvider } from './DecalSurfaces';
import type { DecalData, DecalVector } from './DecalTypes';

/** Patches rewritten a frame, at most: the rest wait for the next frames */
const DECAL_REBUILDS_PER_FRAME = 8;
/** The scene pools' size: places are made as decals take them */
const SCENE_POOL_MAX_DECALS = 1024;
const SYSTEM_ID = 'decalSync';

/** In which space a placement is given. */
export type DecalSpace = 'TARGET' | 'WORLD';

/** Where {@link createDecalEntityAsync} places a decal, on what, and its look. */
export type CreateDecalEntityProps = {
  /** The entity it's placed on: a mesh, or a surface a provider knows (eg. a terrain block's mesh). */
  target: number;
  /** Its centre on the target's surface, in `space`. */
  position: DecalVector;
  /** The normal of its plane (the surface's at `position`), in `space`. */
  normal: DecalVector;
  /** The direction its v (the source's top) points along, projected onto its plane, in `space` (default the target's own +y; along the normal: the plane's own frame, as `spawnDecal`'s rotation 0). */
  up?: DecalVector;
  /** Radians around the normal after `up`, counter-clockwise seen from its tip (default 0). */
  rotation?: number;
  /** In which space `position`, `normal` and `up` are: `TARGET` (the default) the target's own, `WORLD` world space (a raycast's hit), turned into the target's at the call. */
  space?: DecalSpace;
  /** What it shows (a list's cell is drawn once, from the pool's random stream). */
  source: DecalSource;
  /** Its size in metres along u and v, or its width with the source's aspect (default the source's size). */
  size?: number | readonly [number, number];
  /** How far a mesh's projection reaches along the normal, metres, half each side of the centre (default the decal's larger side). */
  depth?: number;
  /** The material it's drawn with: its scene's pool for this material draws it (when no `pool` is given). A source whose material follows from it (a `TEXT` one) needs neither. */
  material?: string;
  /** The pool drawing it (default its scene's pool for `material`, or the source's own scene pool). */
  pool?: DecalPool;
  /** Multiplied into the material's colour (default white). */
  color?: THREE.ColorRepresentation;
  /** Its opacity, 0..1 (default 1). */
  opacity?: number;
};

/** What {@link updateDecalEntity} changes: any of a placed decal's placement and look. */
export type UpdateDecalEntityProps = Partial<
  Pick<
    CreateDecalEntityProps,
    | 'target'
    | 'position'
    | 'normal'
    | 'up'
    | 'rotation'
    | 'space'
    | 'source'
    | 'size'
    | 'depth'
    | 'color'
    | 'opacity'
  >
>;

/** The entity options a placed decal takes: its app id, data and state, and the world of its scene pool. */
export type CreateDecalEntityOpts = Pick<
  CreateEntityOpts,
  'appId' | 'disabled' | 'userData' | 'debugData' | 'world'
>;

type MutableDecalData = { -readonly [K in keyof DecalData]: DecalData[K] };

/** A placed decal's bookkeeping beside its component */
type DecalRecord = {
  entityId: number;
  /** The component's data (another object there: the component was removed or replaced) */
  data: MutableDecalData;
  state: PoolState;
  place: number;
  look: DecalLook;
  /** The target as the patch was last written for it */
  targetObject: THREE.Object3D | undefined;
  targetGeometry: THREE.BufferGeometry | undefined;
  targetVersion: number;
  /** A dynamic body's mesh's world matrix (it moves without a version) */
  targetMatrix: Float32Array | undefined;
  isDirty: boolean;
  /** Hidden because its patch missed the surface (shown again when it hits) */
  isMissHidden: boolean;
  /** Whether a rebuild that threw was warned of */
  isErrorWarned: boolean;
};

/** A world's placed decals and the round robin's place */
type WorldDecals = { records: DecalRecord[]; cursor: number };

const worlds = new WeakMap<ECSWorld, WorldDecals>();
/** The scene pools per world, by material */
const scenePools = new WeakMap<ECSWorld, Map<string, DecalPool>>();

const frame: DecalFrame = { ux: 1, uy: 0, uz: 0, vx: 0, vy: 0, vz: -1 };
const worldPosition = new THREE.Vector3();
const worldNormal = new THREE.Vector3();
const worldUp = new THREE.Vector3();
const scratch = new THREE.Vector3();
const normalMatrix = new THREE.Matrix3();
const inverse = new THREE.Matrix4();

const toVector = (v: DecalVector) => ({ x: v.x, y: v.y, z: v.z });

/** A target's Object3D: a mesh has a geometry */
type TargetObject = THREE.Object3D & { geometry?: THREE.BufferGeometry };

const getTargetObject = (target: number, world: ECSWorld) =>
  world.getComponent(target, ComponentType.OBJECT3D)?.value as TargetObject | undefined;

/** A unit vector from `v`, or undefined for one without a finite length */
const normalize = (v: DecalVector | undefined) => {
  if (!v) return undefined;
  const length = Math.hypot(v.x, v.y, v.z);
  if (!(length > 1e-9) || !Number.isFinite(length)) return undefined;
  return { x: v.x / length, y: v.y / length, z: v.z / length };
};

/** The target's world matrix now (a merge member is out of the scene graph: nothing else updates
 * it) */
const getTargetMatrix = (object: THREE.Object3D) => {
  object.updateWorldMatrix(true, false);
  return object.matrixWorld;
};

/** A placement given in world space, in the target's space */
const toTargetSpace = (
  object: THREE.Object3D,
  position: DecalVector,
  normal: DecalVector,
  up: DecalVector | undefined
) => {
  const matrix = getTargetMatrix(object);
  inverse.copy(matrix).invert();
  const local = scratch.set(position.x, position.y, position.z).applyMatrix4(inverse);
  const outPosition = toVector(local);
  // A normal goes back by the transpose of the matrix's linear part
  normalMatrix.setFromMatrix4(matrix).transpose();
  const outNormal = normalize(
    toVector(scratch.set(normal.x, normal.y, normal.z).applyMatrix3(normalMatrix))
  );
  const outUp = up && toVector(scratch.set(up.x, up.y, up.z).transformDirection(inverse));
  return { position: outPosition, normal: outNormal, up: outUp };
};

/** The decal's world position, normal and rotation (its frame's turn from the plane's own to
 * `up`'s, then its own `rotation`) from its placement and the target's world matrix */
const writeWorldPlacement = (data: DecalData, object: THREE.Object3D, look: DecalLook) => {
  const matrix = getTargetMatrix(object);
  const { position, normal, up } = data;
  worldPosition.set(position.x, position.y, position.z).applyMatrix4(matrix);
  normalMatrix.getNormalMatrix(matrix);
  worldNormal.set(normal.x, normal.y, normal.z).applyMatrix3(normalMatrix).normalize();
  worldUp.set(up.x, up.y, up.z).transformDirection(matrix);
  // up on the plane, measured in the plane's own frame (rotation 0): v = b0 cos θ − t0 sin θ
  getDecalFrame(worldNormal.x, worldNormal.y, worldNormal.z, 0, frame);
  const along = worldUp.dot(worldNormal);
  worldUp.addScaledVector(worldNormal, -along);
  const toU = worldUp.x * frame.ux + worldUp.y * frame.uy + worldUp.z * frame.uz;
  const toV = worldUp.x * frame.vx + worldUp.y * frame.vy + worldUp.z * frame.vz;
  const turn = worldUp.lengthSq() > 1e-6 ? Math.atan2(-toU, toV) : 0;
  look.rotation = turn + data.rotation;
};

/** The source a decal keeps: an `ATLAS` list's cell drawn once, so a rebuild draws the same */
const keepSource = (source: DecalSource, look: DecalLook): DecalSource =>
  source.kind === 'ATLAS' && typeof source.cell !== 'string'
    ? { ...source, cell: look.source.id }
    : source;

/** Its scene's pool for a material in the world, made on first use (gone with its scene) */
const getScenePool = (material: string, world: ECSWorld) => {
  let pools = scenePools.get(world);
  if (!pools) scenePools.set(world, (pools = new Map()));
  let pool = pools.get(material);
  if (!pool || pool.isDisposed()) {
    pool = createDecalPool({
      id: `decals:${material}`,
      material,
      maxDecals: SCENE_POOL_MAX_DECALS,
      fifoFade: 0,
      world,
    });
    pools.set(material, pool);
  }
  return pool;
};

/** The decal's pool: the given one (its material checked), else its scene's for `material`, else
 * the one its source kind gives */
const resolvePool = (props: CreateDecalEntityProps, world: ECSWorld, where: string) => {
  if (props.pool) {
    if (props.material !== undefined && props.material !== props.pool.material) {
      throw new Error(
        `${where}: the material "${props.material}" isn't the pool "${props.pool.id}"'s ("${props.pool.material}"): give one of them.`
      );
    }
    return props.pool;
  }
  if (props.material) return getScenePool(props.material, world);
  const kind = getLoadedDecalSourceKind(props.source.kind, where);
  if (!kind.getPool) throw new Error(`${where}: give the decal a material or a pool.`);
  return kind.getPool(props.source, world);
};

const getWorldDecals = (world: ECSWorld) => {
  let decals = worlds.get(world);
  if (!decals) {
    decals = { records: [], cursor: 0 };
    worlds.set(world, decals);
    world.addSystem(
      ECSSystemStage.APP_RENDER_SYNC,
      SYSTEM_ID,
      decalSyncSystem,
      APP_RENDER_SYNC_ORDER.DECAL_SYNC
    );
  }
  return decals;
};

/** The target as the patch is written for it now */
const noteTarget = (record: DecalRecord, object: TargetObject | undefined, world: ECSWorld) => {
  const target = record.data.target;
  record.targetObject = object;
  record.targetGeometry = object?.geometry;
  record.targetVersion = world.getComponent(target, ComponentType.OBJECT3D)?._lastVersion ?? -1;
  if (object && world.hasComponent(target, ComponentType.BODY_DYNAMIC_VISUAL)) {
    record.targetMatrix ??= new Float32Array(16);
    record.targetMatrix.set(object.matrixWorld.elements);
  } else {
    record.targetMatrix = undefined;
  }
};

/**
 * Places a decal on an entity's surface as an entity of its own (with a `DECAL` component), drawn
 * by a pool: its placement is kept in the target's space, so its patch follows the target when it
 * moves or its geometry changes (rebuilt by the decals' system, at most a few a frame), and
 * {@link updateDecalEntity} changes it. Its entity is one of the pool's places, held: a spawn never
 * takes it. Loads the target's surface code first when it's loaded on first use (a mesh's, three's
 * `DecalGeometry`).
 * @param props the target, the placement, the source, the material or pool and the look
 * @param opts the entity's app id, data and state, and the world of its scene pool (a pool's
 * world is the pool's)
 * @returns the decal's mesh entity, or `null` when it misses the target's surface
 * @throws without the `decals()` feature, for a target that's gone or that no surface provider
 * matches, a normal without length, a pool that's gone or whose places are all held, a material
 * that isn't the pool's, neither for a source that doesn't give its own pool, a source it can't
 * resolve or a size it can't take, as `spawnDecal`
 * @remarks Overlapping calls each place their decal, in the order their source's and surface's
 * code loads (at once when it's loaded). The pool's material draws it: list it in the scene JSON (a scene's
 * `decals` list it themselves). Its size is in metres: the target's scale doesn't stretch it.
 * Deleting the decal entity, or its target, removes it; removing its `DECAL` gives its place back
 * to the pool. A target moved without its `TRANSFORM` (its Object3D written directly) isn't seen:
 * call {@link updateDecalEntity}.
 * @example
 * ```ts
 * import { createDecalEntityAsync } from 'aekasha/decals';
 *
 * // A crack on the crate's front face, upright, in its scene's pool of the material
 * const crackId = await createDecalEntityAsync({
 *   target: crateId,
 *   position: { x: 0, y: 0.1, z: 0.5 },
 *   normal: { x: 0, y: 0, z: 1 },
 *   source: { kind: 'ATLAS', atlas: 'decalsStructure', cell: 'crack01' },
 *   size: 0.6,
 *   material: 'decalsStructure_cutout',
 * });
 * ```
 */
export const createDecalEntityAsync = async (
  props: CreateDecalEntityProps,
  opts?: CreateDecalEntityOpts
): Promise<number | null> => {
  const where = 'createDecalEntityAsync';
  await loadDecalSourceAsync(props.source.kind, where);
  const { world, pool, look, provider: first } = prepareDecal(props, opts, where);
  if (first.isLoaded && !first.isLoaded()) await first.loadAsync?.();
  const state = getLiveState(pool, where);
  if (!state) throw new Error(`${where}: the decal pool "${pool.id}" went during the load.`);
  const { target } = props;
  const object = world.isAlive(target) ? getTargetObject(target, world) : undefined;
  const provider = object && findDecalSurfaceProvider(target, world);
  if (!object || !provider) throw new Error(`${where}: the target ${target} went during the load.`);
  if (provider.isLoaded && !provider.isLoaded()) await provider.loadAsync?.();
  return placeDecal(props, opts, { world, state, look, provider, object }, where);
};

/**
 * {@link createDecalEntityAsync} at once, for a target whose surface's code and a source whose
 * kind's code is loaded (the scene load's decals: their load step loads them).
 * @internal
 * @throws as {@link createDecalEntityAsync}, and for a target whose surface's code or a source
 * whose kind's code isn't loaded
 */
export const createDecalEntity = (
  props: CreateDecalEntityProps,
  opts?: CreateDecalEntityOpts,
  where = 'createDecalEntity'
): number | null => {
  const { world, pool, look, provider } = prepareDecal(props, opts, where);
  if (provider.isLoaded && !provider.isLoaded()) {
    throw new Error(
      `${where}: the decal surface "${provider.id}" of the entity ${props.target} loads its code on first use: place it with createDecalEntityAsync.`
    );
  }
  const object = getTargetObject(props.target, world)!;
  return placeDecal(
    props,
    opts,
    { world, state: getPoolState(pool)!, look, provider, object },
    where
  );
};

/**
 * Whether a target's surface's code is loaded: false for a target no surface matches.
 * @internal
 */
export const isDecalSurfaceLoaded = (target: number, world: ECSWorld) => {
  const provider = world.isAlive(target) ? findDecalSurfaceProvider(target, world) : undefined;
  return !!provider && (!provider.isLoaded || provider.isLoaded());
};

/** A placement's checks before its surface's load: the pool, the target's provider, the look
 * (a list's choice drawn at the call, so a load doesn't move it) */
const prepareDecal = (
  props: CreateDecalEntityProps,
  opts: CreateDecalEntityOpts | undefined,
  where: string
) => {
  assertDecalsInstalled(where);
  const world = props.pool?.world ?? opts?.world ?? getECSWorld();
  const pool = resolvePool(props, world, where);
  const state = getLiveState(pool, where);
  if (!state) throw new Error(`${where}: the decal pool "${pool.id}" is gone.`);
  const { target } = props;
  const provider = world.isAlive(target) ? findDecalSurfaceProvider(target, world) : undefined;
  if (!provider) {
    throw new Error(
      `${where}: the target ${target} is gone or no decal surface matches it (a mesh, or a surface a provider knows).`
    );
  }
  const look = setLookSource(state, props.source, createDecalLook(), where);
  setDecalSize(look.source, props.size, look, where);
  return { world, pool, look, provider };
};

/** The decal placed: its patch written into a place it holds, its entity's options and `DECAL`,
 * its record */
const placeDecal = (
  props: CreateDecalEntityProps,
  opts: CreateDecalEntityOpts | undefined,
  {
    world,
    state,
    look,
    provider,
    object,
  }: {
    world: ECSWorld;
    state: PoolState;
    look: DecalLook;
    provider: DecalSurfaceProvider;
    object: TargetObject;
  },
  where: string
) => {
  const { pool } = state;
  if (!hasPlaceFor(state)) {
    throw new Error(
      `${where}: every place of the decal pool "${pool.id}" is held by a placed decal (its maxDecals is ${pool.maxDecals}).`
    );
  }
  const { target } = props;
  const placement = readPlacement(props, object, where);
  const data: MutableDecalData = {
    pool,
    target,
    ...placement,
    rotation: props.rotation ?? 0,
    size: props.size,
    depth: props.depth,
    source: keepSource(props.source, look),
    color: props.color ?? 0xffffff,
    opacity: props.opacity ?? 1,
    isDrawn: true,
  };
  writeWorldPlacement(data, object, look);
  const isWritten = writeDecalPatch(
    state,
    provider,
    target,
    worldPosition,
    worldNormal,
    data.depth,
    look,
    where,
    -1
  );
  const place = state.patch.index;
  const entityId = endPatch(state, isWritten, getDecalPatchCounts(), data, true);
  if (entityId === null) return null;

  applyEntityOpts(entityId, world, opts);
  world.addComponent(entityId, ComponentType.DECAL, data);
  const record: DecalRecord = {
    entityId,
    data,
    state,
    place,
    look,
    targetObject: undefined,
    targetGeometry: undefined,
    targetVersion: -1,
    targetMatrix: undefined,
    isDirty: false,
    isMissHidden: false,
    isErrorWarned: false,
  };
  noteTarget(record, object, world);
  getWorldDecals(world).records.push(record);
  return entityId;
};

/** The placement in the target's space: its position, unit normal and unit up */
const readPlacement = (
  props: Pick<CreateDecalEntityProps, 'position' | 'normal' | 'up' | 'space'>,
  object: THREE.Object3D,
  where: string
) => {
  const isWorld = props.space === 'WORLD';
  const local = isWorld
    ? toTargetSpace(object, props.position, props.normal, props.up)
    : { position: toVector(props.position), normal: normalize(props.normal), up: props.up };
  if (!local.normal) {
    throw new Error(`${where}: the decal's normal has no length: give the surface's normal.`);
  }
  const { x, y, z } = local.position;
  if (!Number.isFinite(x + y + z)) {
    throw new Error(`${where}: the decal's position (${x}, ${y}, ${z}) isn't finite.`);
  }
  return {
    position: local.position,
    normal: local.normal,
    up: normalize(local.up) ?? { x: 0, y: 1, z: 0 },
  };
};

/** The entity options on the pool's place: its app id, data, debug data and state */
const applyEntityOpts = (entityId: number, world: ECSWorld, opts?: CreateDecalEntityOpts) => {
  if (opts?.appId)
    world.addComponent(entityId, ComponentType.APP_ID, { id: opts.appId, isFixed: true });
  if (opts?.userData) world.addComponent(entityId, ComponentType.USER_DATA, opts.userData);
  if ((IS_DEBUG_ENV || IS_PROD_TEST_MODE) && opts?.debugData) {
    const debugData = world.getComponent(entityId, ComponentType.DEBUG_DATA);
    if (debugData) Object.assign(debugData, opts.debugData);
  }
  if (opts?.disabled) world.setDisabled(entityId, true);
};

/**
 * Changes a placed decal: its colour and opacity at once, anything else (its target, placement,
 * source, size or depth) by a rebuild of its patch in the decals' system (from the next frame, a
 * few a frame). A placement given in `WORLD` space is turned into the target's (the new one's)
 * now, and a new source is resolved now.
 * @param entityId the decal's entity ({@link createDecalEntityAsync})
 * @param changes what changes; a placement's left-out parts stay
 * @param world the decal's world (default: the default world)
 * @throws for an entity that isn't a placed decal, a target that's gone, a normal without length,
 * a source it can't resolve or a size it can't take
 * @example
 * ```ts
 * import { updateDecalEntity } from 'aekasha/decals';
 *
 * // Slide the crack up the crate's face, half faded
 * updateDecalEntity(crackId, { position: { x: 0, y: 0.3, z: 0.5 }, opacity: 0.5 });
 * ```
 */
export const updateDecalEntity = (
  entityId: number,
  changes: UpdateDecalEntityProps,
  world: ECSWorld = getECSWorld()
) => {
  const where = 'updateDecalEntity';
  const data = world.getComponent(entityId, ComponentType.DECAL) as MutableDecalData | undefined;
  const record = data && worlds.get(world)?.records.find((r) => r.data === data);
  if (!data || !record || record.state.isDisposed) {
    throw new Error(
      `${where}: the entity ${entityId} isn't a placed decal (createDecalEntityAsync).`
    );
  }
  const target = changes.target ?? data.target;
  const object = world.isAlive(target) ? getTargetObject(target, world) : undefined;
  if (!object) throw new Error(`${where}: the target ${target} is gone, or has no Object3D.`);
  let isPlaced = changes.target !== undefined && changes.target !== data.target;
  if (changes.position || changes.normal || changes.up) {
    // In WORLD space the parts left out are the decal's world placement now (on its old target)
    const space = changes.space ?? 'TARGET';
    const was = space === 'WORLD' ? getTargetObject(data.target, world) : undefined;
    const placement = readPlacement(
      {
        space,
        position: changes.position ?? (was ? getWorldPoint(data, was) : data.position),
        normal: changes.normal ?? (was ? getWorldDirection(data.normal, was, true) : data.normal),
        up: changes.up ?? (was ? getWorldDirection(data.up, was, false) : data.up),
      },
      object,
      where
    );
    Object.assign(data, placement);
    isPlaced = true;
  }
  if (changes.source || changes.size !== undefined) {
    const source = changes.source ?? data.source;
    const look = setLookSource(record.state, source, createDecalLook(), where);
    setDecalSize(look.source, changes.size ?? data.size, look, where);
    record.look = look;
    data.source = keepSource(source, look);
    if (changes.size !== undefined) data.size = changes.size;
    isPlaced = true;
  }
  if (changes.rotation !== undefined) data.rotation = changes.rotation;
  if (changes.depth !== undefined) data.depth = changes.depth;
  data.target = target;
  if (isPlaced || changes.rotation !== undefined || changes.depth !== undefined) {
    record.isDirty = true;
  }
  if (changes.color !== undefined || changes.opacity !== undefined) {
    data.color = changes.color ?? data.color;
    data.opacity = changes.opacity ?? data.opacity;
    setHeldPlaceColor(record.state, record.place, changes.color, data.opacity);
  }
};

/** A point of the decal's placement in world space */
const getWorldPoint = (data: DecalData, object: THREE.Object3D) =>
  toVector(
    scratch
      .set(data.position.x, data.position.y, data.position.z)
      .applyMatrix4(getTargetMatrix(object))
  );

/** A direction of the decal's placement in world space (a normal by the normal matrix) */
const getWorldDirection = (v: DecalVector, object: THREE.Object3D, isNormal: boolean) => {
  const matrix = getTargetMatrix(object);
  scratch.set(v.x, v.y, v.z);
  if (isNormal) scratch.applyMatrix3(normalMatrix.getNormalMatrix(matrix)).normalize();
  else scratch.transformDirection(matrix);
  return toVector(scratch);
};

/** A record's place given back and the record dropped (swap-remove at `i`) */
const dropRecord = (decals: WorldDecals, i: number) => {
  const { records } = decals;
  records[i] = records[records.length - 1];
  records.pop();
};

/** A decal whose `DECAL` was removed: its place the pool's again, its entity the place's */
const releaseRemoved = (record: DecalRecord, world: ECSWorld) => {
  const { entityId, state, place } = record;
  if (world.isAlive(entityId)) {
    world.addComponent(entityId, ComponentType.APP_ID, {
      id: getDecalPlaceAppId(state.pool.id, place),
      isFixed: true,
    });
    world.addComponent(entityId, ComponentType.USER_DATA, {});
    if (record.isMissHidden) world.setDisabled(entityId, false);
  }
  releaseHeldPlace(state, place);
};

/** Whether the target moved or changed since the patch was written */
const hasTargetChanged = (record: DecalRecord, object: TargetObject, version: number) => {
  if (
    object !== record.targetObject ||
    object.geometry !== record.targetGeometry ||
    version !== record.targetVersion
  ) {
    return true;
  }
  const matrix = record.targetMatrix;
  if (!matrix) return false;
  const elements = getTargetMatrix(object).elements;
  for (let i = 0; i < 16; i++) if (elements[i] !== matrix[i]) return true;
  return false;
};

/** A decal's patch written again for its target and placement now, into its held place: hidden
 * while it misses, shown again when it hits. Warns once (and keeps the patch) for a throw */
const rebuildDecal = (record: DecalRecord, world: ECSWorld) => {
  const { data, state, entityId } = record;
  const object = getTargetObject(data.target, world);
  const provider = object && findDecalSurfaceProvider(data.target, world);
  // A provider registered since, its code not loaded yet: the next frames try again
  if (provider?.isLoaded && !provider.isLoaded()) {
    void provider.loadAsync?.();
    return false;
  }
  record.isDirty = false;
  const wasDisabled = world.isDisabled(entityId);
  let isDrawn = false;
  if (object && provider) {
    writeWorldPlacement(data, object, record.look);
    let isWritten: boolean;
    try {
      isWritten = writeDecalPatch(
        state,
        provider,
        data.target,
        worldPosition,
        worldNormal,
        data.depth,
        record.look,
        'updateDecalEntity',
        record.place
      );
    } catch (error) {
      if (!record.isErrorWarned) {
        record.isErrorWarned = true;
        lwarn(`The placed decal ${entityId}'s patch wasn't rebuilt: ${String(error)}`);
      }
      noteTarget(record, object, world);
      return true;
    }
    isDrawn = endHeldPatch(state, record.place, isWritten, getDecalPatchCounts());
  } else {
    endHeldPatch(state, record.place, false, getDecalPatchCounts());
  }
  if (isDrawn && record.isMissHidden) {
    record.isMissHidden = false;
    world.setDisabled(entityId, false);
  } else if (!isDrawn && !wasDisabled) {
    record.isMissHidden = true;
  }
  data.isDrawn = isDrawn;
  noteTarget(record, object, world);
  return true;
};

/**
 * The placed decals' system (APP_RENDER_SYNC at `DECAL_SYNC`, added to a world with its first
 * placed decal): drops the decals deleted, whose `DECAL` was removed (their places the pool's
 * again) or whose pool went, deletes those whose target is gone, marks those whose target moved
 * or changed, then rewrites up to `DECAL_REBUILDS_PER_FRAME` marked ones, round robin. Storages
 * read once, no allocation.
 * @internal
 */
export const decalSyncSystem = (world: ECSWorld) => {
  const decals = worlds.get(world);
  if (!decals?.records.length) return;
  const { records } = decals;
  const objects = world.getStorage(ComponentType.OBJECT3D);
  const decalData = world.getStorage(ComponentType.DECAL);
  for (let i = records.length - 1; i >= 0; i--) {
    const record = records[i];
    const { entityId, state, data } = record;
    if (state.isDisposed) {
      dropRecord(decals, i);
    } else if (!world.isAlive(entityId)) {
      releaseHeldPlace(state, record.place);
      dropRecord(decals, i);
    } else if (decalData.get(entityId) !== data) {
      releaseRemoved(record, world);
      dropRecord(decals, i);
    } else if (!world.isAlive(data.target)) {
      world.deleteEntity(entityId);
      releaseHeldPlace(state, record.place);
      dropRecord(decals, i);
    } else if (!record.isDirty) {
      const target = objects.get(data.target);
      if (!target) record.isDirty = record.targetObject !== undefined;
      else if (hasTargetChanged(record, target.value, target._lastVersion)) record.isDirty = true;
    }
  }
  const count = records.length;
  if (decals.cursor >= count) decals.cursor = 0;
  let rebuilt = 0;
  for (let n = 0; n < count && rebuilt < DECAL_REBUILDS_PER_FRAME; n++) {
    const record = records[decals.cursor];
    decals.cursor = (decals.cursor + 1) % count;
    if (record.isDirty && rebuildDecal(record, world)) rebuilt++;
  }
};

/**
 * A placed decal's pool state, place and size as drawn (tests and the debugger), undefined for an
 * entity that isn't one.
 * @internal
 */
export const getDecalEntityPlace = (entityId: number, world: ECSWorld = getECSWorld()) => {
  const data = world.getComponent(entityId, ComponentType.DECAL);
  const record = data && worlds.get(world)?.records.find((r) => r.data === data);
  return (
    record && {
      state: getPoolState(record.data.pool),
      place: record.place,
      isDirty: record.isDirty,
      /** Its size in metres as drawn (its own, or its source's) */
      width: record.look.width,
      height: record.look.height,
    }
  );
};
