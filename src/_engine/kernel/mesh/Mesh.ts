import * as THREE from 'three/webgpu';
import type { GeoProps } from '../assets/Geometry';
import {
  createGeometry,
  incGeometryRef,
  decGeometryRef,
  getGeometryRegistry,
} from '../assets/Geometry';
import type { MatProps, MaterialVariantOverrides } from '../assets/Material';
import {
  createMaterial,
  incMaterialRef,
  decMaterialRef,
  getMaterial,
  getMaterialRegistry,
  getMaterialVariant,
} from '../assets/Material';
import type { ECSWorld } from '../ecs/ECS';
import { getECSWorld, getEntityIdByAppId } from '../ecs/ECS';
import { getRootScene } from '../scene/Scene';
import { getRenderer } from '../render/Renderer';
import { runCompileAsync } from '../render/CompileQueue';
import { getRenderPipelineCompiler } from '../render/RenderHooks';
import { ComponentType } from '../ecs/ECSCoreComponents';
import { setTransformFromProps } from '../ecs/ECSHelpers';
import { lerror, lwarn } from '../../utils/Logger';
import type { CreateEntityOpts } from '../ecs/ECSHelpers';
import { existsOrThrow } from '../../utils/Assert';
import { getGeometry } from '../assets/Geometry';
import { setFrustumCullingEnabled } from '../ecs/ObjectFrustumCullingSystem';
import { IS_DEBUG_ENV } from '../config/Config';
import type { LodAutoDef, LodDef, MeshLodDef } from '../../features/lod/LodTypes';
import type { MeshMergeDef } from '../../features/merging/MergeTypes';
import type { PhysicsObjectData } from '../../features/physics/PhysicsSchema';
import type { FeatureContext } from '../init/Features';

// p607
/**
 * Installs the meshes (part of the kernel): a mesh entity's deletion disposes its mesh.
 * @internal
 */
export const installMeshes = (ctx: FeatureContext) => {
  ctx.registerComponentHooks(ComponentType.TAG_IS_MESH, {
    onDeleteEntity: (entityId, world) => disposeMesh(entityId, world),
  });
};

/**
 * A mesh's props for {@link createMeshEntity}: the runtime type, wider than the mesh JSON schema's
 * (it also takes three's geometries and materials).
 */
export type MeshProps = {
  /** A geometry, the props `createGeometry` creates (or returns, for a registered id) one from, or a registered geometry's id */
  geo: THREE.BufferGeometry | GeoProps | string;
  /** A material, the props `createMaterial` creates (or returns, for a registered id) one from, or a registered material's id */
  mat: THREE.Material | MatProps | string;
  /** Per-mesh material overrides: the mesh gets a cached variant of its (registered) material, see getMaterialVariant */
  matOverrides?: MaterialVariantOverrides;
  /** Default: `false` */
  castShadow?: boolean;
  /** Default: `false` */
  receiveShadow?: boolean;
  /** Compiles its pipelines at creation (and its LOD levels' when it gets a LOD), so its first frame doesn't stall on it */
  preWarm?: boolean;
  position?: { x?: number; y?: number; z?: number };
  /** Euler angles in radians; `quaternion` wins over it */
  rotation?: { x?: number; y?: number; z?: number };
  /** A rotation quaternion (a `THREE.Quaternion`, or its four components, as the JSON gives it) */
  quaternion?: { x: number; y: number; z: number; w: number };
  scale?: { x: number; y: number; z: number };
  /** The entity's app id, over `opts.appId` */
  appId?: string;
  /** Native Object3D.frustumCulled (Three.js's own per-mesh render-list culling). Defaults to Three's own default (true). */
  frustumCullingEnabled?: boolean;
  /**
   * The mesh's `Object3D.renderOrder`: within its pass (opaque, then transparent), meshes draw in
   * ascending order, before three's own sort. Default 0. Kept by its LOD's level swaps and fades.
   * @remarks A `BATCHED` merge group draws at one place in the order: its members must share it.
   */
  renderOrder?: number;
  /** Levels of detail, or `AUTO` from the geometry's LOD chain, see {@link setMeshLod}. */
  lod?: MeshLodDef;
  /** Draws the mesh merged into a merge group (the `merging()` feature): a group's id, `'AUTO'`
   * or the options. It joins at the group's next build. Without `merging()` it warns once and
   * the mesh is drawn on its own. */
  merge?: MeshMergeDef;
  /** A physics body and its colliders as data (the `physics()` feature): the body starts at the
   * mesh, a collider's missing sizes come from its geometry, and its entity is the mesh's. */
  physics?: PhysicsObjectData;
};

/** Debug only: warns about a geometry or material that isn't the registered one under its id (it
 * has no id, or it's eg. a `.clone()` carrying its source's id). Mesh refs only release registered
 * assets, so nothing ever disposes these, and they leak GPU memory on every scene visit. */
const warnIfUnregistered = (
  appId: string,
  geo?: THREE.BufferGeometry,
  material?: THREE.Material | THREE.Material[]
) => {
  if (!IS_DEBUG_ENV) return;
  const describe = (id?: string) => (id ? `a copy carrying the id "${id}"` : 'no id');
  const geoId = geo?.userData.id as string | undefined;
  if (geo && getGeometryRegistry()[geoId || '']?.resource !== geo) {
    lwarn(
      `Mesh "${appId}" uses an unregistered geometry (${describe(geoId)}), which is never disposed. Create it with createGeometry or register it with saveBufferGeometry.`
    );
  }
  for (const m of Array.isArray(material) ? material : material ? [material] : []) {
    const matId = m.userData.id as string | undefined;
    if (getMaterialRegistry()[matId || '']?.resource === m) continue;
    lwarn(
      `Mesh "${appId}" uses an unregistered material (${describe(matId)}), which is never disposed. Create it with createMaterial or register it with saveMaterial.`
    );
  }
};

// The camera compileAsync takes for the direct render: the shaders and pipelines it compiles are
// cached by their key, not per camera, so one camera serves every call
let preWarmCamera: THREE.PerspectiveCamera | null = null;
const getPreWarmCamera = () => (preWarmCamera ??= new THREE.PerspectiveCamera());

/** Whether a shadow-casting light in the scene has its map: a shadow-receiving node material
 * needs the map's texture to compile */
const hasInitializedShadows = (rootScene: THREE.Scene) =>
  rootScene.children.some(
    (child) =>
      child instanceof THREE.Light &&
      child.castShadow &&
      'shadow' in child &&
      (child as { shadow: { map?: unknown } }).shadow?.map
  );

/** `compileAsync` culls against its camera (a mesh outside it compiles nothing), in the call's
 * synchronous part once the renderer has initialized: culling is off for that part only */
const compileUnculledAsync = (
  renderer: THREE.Renderer,
  mesh: THREE.Mesh,
  camera: THREE.Camera,
  rootScene: THREE.Scene
) => {
  const wasCulled = mesh.frustumCulled;
  mesh.frustumCulled = false;
  try {
    return renderer.compileAsync(mesh, camera, rootScene);
  } finally {
    mesh.frustumCulled = wasCulled;
  }
};

/**
 * Compiles a mesh's pipelines ahead of its first draw (`renderer.compileAsync`), so the frame it
 * first shows in doesn't stall on it: for the render pipeline's scene renders while one is on
 * (PostFX's scene pass and pre-pass: `RenderPipelineCompiler`), else for the direct render.
 * Used by `createMeshEntity`'s `preWarm` and for every level of a pre-warmed mesh's LOD.
 * @internal
 * @param mesh the mesh, or a stand-in with the geometry and material to compile
 * @param label names the mesh in the warning
 * @remarks Runs in the engine's compile queue (`runCompileAsync`, one compile at a time), so it
 * may start frames later; a draw before it ends compiles as without it. The shadow pass isn't
 * compiled (its depth-only pipeline is cheap). A pipeline switched on or off after it compiles
 * on its first frame.
 */
export const preWarmMesh = (mesh: THREE.Mesh, label: string) => {
  if (!getRenderer() || !getRootScene()) return;
  // A failed compile leaves the work to the first draw, like a skipped one
  runCompileAsync(async () => {
    const renderer = getRenderer();
    const rootScene = getRootScene();
    if (!renderer || !rootScene) return;
    // The compile runs the projection synchronously only once the renderer has initialized
    await renderer.init();
    if (mesh.receiveShadow && !hasInitializedShadows(rootScene)) {
      // The first draw compiles it (standard behaviour)
      lwarn(`Skipping preWarm for ${label} - ShadowMap not ready.`);
      return;
    }
    const compile = (camera: THREE.Camera) =>
      compileUnculledAsync(renderer, mesh, camera, rootScene);
    await (getRenderPipelineCompiler()?.(compile) ?? compile(getPreWarmCamera()));
  }).catch((err) => {
    lwarn(`Pre-warming ${label} failed: it compiles on its first draw.`, err);
  });
};

// p353 Phase 0 finding 4: three's parallel pipeline builds
/**
 * Compiles a set of objects already in the root scene in one `renderer.compileAsync` of the root
 * scene, ahead of their first draw, as {@link preWarmMesh} does one mesh (the render pipeline's
 * compiler while one is on, the engine's compile queue). The objects are drawn unculled and
 * visible for the call's synchronous part only, so held objects (`TAG_DRAW_HELD`) compile without
 * a frame showing them; everything else in view compiles too (what's compiled already costs a
 * lookup). One call, not one per object: three r187 builds up to 16 pipelines at once only
 * within a call. Resolves when done; a failed compile is logged and
 * resolves too (the first draw compiles instead). Compiles the real objects, never stand-ins:
 * three releases a pipeline with its last render object.
 * @internal
 * @param objects the objects, each with its descendants
 * @param label names them in the warning
 */
export const preWarmObjectsAsync = (objects: readonly THREE.Object3D[], label: string) => {
  const renderer = getRenderer();
  const rootScene = getRootScene();
  if (!renderer || !rootScene || !objects.length) return Promise.resolve();
  return runCompileAsync(async () => {
    // The compile runs the projection synchronously only once the renderer has initialized
    await renderer.init();
    const compile = (camera: THREE.Camera) => {
      const visible = objects.map((object) => object.visible);
      const culled = objects.map((object) => object.frustumCulled);
      for (const object of objects) {
        object.visible = true;
        object.frustumCulled = false;
      }
      try {
        return renderer.compileAsync(rootScene, camera, rootScene);
      } finally {
        for (let i = 0; i < objects.length; i++) {
          objects[i].visible = visible[i];
          objects[i].frustumCulled = culled[i];
        }
      }
    };
    await (getRenderPipelineCompiler()?.(compile) ?? compile(getPreWarmCamera()));
  }).catch((err) => {
    lwarn(`Pre-warming ${label} failed: it compiles on its first draw.`, err);
  });
};

/**
 * Creates a mesh entity: a `THREE.Mesh` (in the root scene unless `opts.doNotAddToScene`)
 * with an `OBJECT3D` and a transform. It takes a ref on its registered geometry and material,
 * released when the entity is deleted (an unregistered one warns in the debug env: nothing ever
 * disposes it). It joins the spatial index unless `opts.spatialIndex` is `false`. Its `physics`
 * (the `physics()` feature) starts making a body on the entity before this returns.
 * @param opts the entity's options and its world (default: the default world)
 * @returns the mesh's entity id
 * @throws for a geometry or material id that isn't registered
 * @example
 * ```ts
 * import { createMeshEntity } from 'aekasha';
 *
 * createMeshEntity(
 *   {
 *     geo: { type: 'BOX', params: { width: 1, height: 1, depth: 1 } },
 *     mat: 'crateMaterial',
 *     castShadow: true,
 *     position: { y: 0.5 },
 *   },
 *   { appId: 'crate' }
 * );
 * ```
 */
export const createMeshEntity = (props: MeshProps, opts?: CreateEntityOpts): number => {
  const world =
    opts?.world || existsOrThrow(getECSWorld(), 'Could not get ECS world in createMeshEntity.');
  const { geo, mat } = resolveMeshAssets(props, opts?.appId, 'createMeshEntity');
  const entityId = addMeshEntity(new THREE.Mesh(geo, mat), props, { ...opts, world });
  // At once: a scene load's body is then in its pending creates, a streaming cell's in its scope
  if (props.physics) createMeshPhysics(entityId, props.physics, world);
  if (props.merge !== undefined) queueMeshMerge(entityId, props.merge, world);
  return entityId;
};

/**
 * A mesh's geometry and material as {@link createMeshEntity} resolves them: an object as it is, a
 * registered id looked up, props created (or returned, for a registered id), and `matOverrides`
 * applied to a registered material.
 * @internal
 * @param entityAppId the entity options' app id, naming the mesh in the errors
 * @param caller names the function in the errors
 * @throws for a geometry or material id that isn't registered
 */
export const resolveMeshAssets = (
  props: Pick<MeshProps, 'geo' | 'mat' | 'matOverrides' | 'appId'>,
  entityAppId: string | undefined,
  caller: string
) => {
  let geo;
  if (props.geo instanceof THREE.BufferGeometry) {
    geo = props.geo;
  } else if (typeof props.geo === 'string') {
    geo = existsOrThrow(
      getGeometry(props.geo),
      `Could not find geometry with id "${props.geo}" in ${caller} (mesh appId "${props.appId || entityAppId}").`
    );
  } else {
    geo = createGeometry(props.geo);
  }

  let mat;
  if (props.mat instanceof THREE.Material) {
    mat = props.mat;
  } else if (typeof props.mat === 'string') {
    mat = existsOrThrow(
      getMaterial(props.mat),
      `Could not find material with id "${props.mat}" in ${caller} (mesh appId "${props.appId || entityAppId}").`
    );
  } else {
    mat = createMaterial(props.mat);
  }

  if (props.matOverrides) {
    const baseMatId = mat.userData.id as string | undefined;
    if (baseMatId && getMaterialRegistry()[baseMatId]?.resource === mat) {
      mat = getMaterialVariant(baseMatId, props.matOverrides);
    } else {
      lwarn(
        `Mesh "${props.appId || entityAppId}" has matOverrides but its material is not registered, ignoring the overrides.`
      );
    }
  }
  return { geo, mat };
};

/**
 * The props {@link addMeshEntity} reads: a mesh's, without its assets, `merge` and `physics`.
 * @internal
 */
export type MeshEntityProps = Omit<MeshProps, 'geo' | 'mat' | 'matOverrides' | 'merge' | 'physics'>;

/**
 * Makes an entity of a mesh whose geometry and material are set, as {@link createMeshEntity} does
 * (it and `createInstancedMeshEntity` share it, so their steps can't drift apart): the shadow and
 * culling flags, the refs on its registered geometry and material, the entity with `OBJECT3D` and
 * `TAG_IS_MESH` (whose delete hook gives the refs back), the root scene, the transform, the spatial
 * index and ECS frustum culling as `opts` say, the pre-warm, and the LOD last (an `InstancedMesh`'s
 * matrices are written by then).
 * @internal
 * @param opts the entity's options and its world (default: the default world)
 * @returns the mesh's entity id
 */
export const addMeshEntity = (
  mesh: THREE.Mesh,
  props: MeshEntityProps,
  opts?: CreateEntityOpts
): number => {
  const { world: ecsWorld, ...entityOpts } = opts ?? {};
  const world =
    ecsWorld || existsOrThrow(getECSWorld(), 'Could not get ECS world in createMeshEntity.');
  const geo = mesh.geometry;
  const mat = mesh.material;
  const appId = props.appId || entityOpts?.appId || mesh.uuid;
  mesh.castShadow = props.castShadow ?? false;
  mesh.receiveShadow = props.receiveShadow ?? false;
  mesh.frustumCulled = props.frustumCullingEnabled ?? true;
  mesh.renderOrder = props.renderOrder ?? 0;
  mesh.userData.id = appId;

  warnIfUnregistered(appId, geo, mat);
  if (geo.userData.id) incGeometryRef(geo.userData.id);
  forEachMaterialId(mat, incMaterialRef);

  const rootScene = existsOrThrow(getRootScene(), 'Could not find root scene in createMeshEntity.');

  if (props.preWarm) {
    // Remembered so a LOD added later pre-warms its levels too (Lod/LodSystem.ts)
    mesh.userData.preWarm = true;
    preWarmMesh(mesh, entityOpts?.appId || 'mesh');
  }

  // The appId resolved above is the entity's real (fixed) appId too, whichever of props/entityOpts
  // it came from — otherwise a props-only appId (JSON-authored and imported meshes) would leave
  // the entity with a random per-load id: unfindable via getMeshByAppId, and without the stable
  // id per-entity persisted settings (e.g. physics debug wireframes) are keyed by.
  const explicitAppId = props.appId || entityOpts?.appId;
  const entityId = world.createEntity(
    explicitAppId ? { ...entityOpts, appId: explicitAppId } : entityOpts
  );
  mesh.userData.entityId = entityId;

  world.addComponent(entityId, ComponentType.OBJECT3D, {
    value: mesh,
    _lastVersion: -1,
  });
  world.addComponent(entityId, ComponentType.TAG_IS_MESH, true);

  if (!entityOpts?.doNotAddToScene) rootScene.add(mesh);

  setTransformFromProps(entityId, mesh, props, world);
  if (props.scale) {
    const transform = world.getComponent(entityId, ComponentType.TRANSFORM);
    if (transform) {
      transform.scale.set(props.scale.x, props.scale.y, props.scale.z);
      transform.setDirty();
      world.commitTransform(entityId, transform);
    }
    // At once, like the pose (setTransformFromProps)
    mesh.scale.set(props.scale.x, props.scale.y, props.scale.z);
  }

  // After the transform is finalized so the spatial index's initial insert
  // (docs/plans/_DONE_p050_spatial-index.md §3) uses this mesh's real position,
  // not createEntity()'s default (0,0,0).
  if (entityOpts?.spatialIndex !== false) {
    world.addComponent(entityId, ComponentType.SPATIAL_INDEXED, true);
  }

  // ECS-queryable frustum culling (ObjectFrustumCullingSystem.ts) — opt-in, off by default, distinct from `props.frustumCullingEnabled` above (Three's native
  // render-time culling, on by default).
  if (entityOpts?.ecsFrustumCullingEnabled) {
    setFrustumCullingEnabled(entityId, true, world);
  }

  // Last: the LOD's level 0 is the mesh as created, and its add hook pre-warms the other levels
  // when the mesh has preWarm
  if (props.lod) setMeshLod(entityId, props.lod, world);

  return entityId;
};

/**
 * Queues a mesh's `merge` for its group's next build: the `merging()` feature's, set by its
 * install (`setMeshMergeHandler`).
 * @internal
 */
export type MeshMergeHandler = (entityId: number, def: MeshMergeDef, world: ECSWorld) => void;

let meshMergeHandler: MeshMergeHandler | null = null;
let hasWarnedNoMerge = false;

/**
 * Sets what takes a mesh's `merge` (the `merging()` feature's install, MergeGroups.ts). Without
 * it, a mesh's `merge` warns once and the mesh is drawn on its own.
 * @internal
 */
export const setMeshMergeHandler = (handler: MeshMergeHandler | null) => {
  meshMergeHandler = handler;
};

const queueMeshMerge = (entityId: number, def: MeshMergeDef, world: ECSWorld) => {
  if (meshMergeHandler) {
    meshMergeHandler(entityId, def, world);
    return;
  }
  if (hasWarnedNoMerge) return;
  hasWarnedNoMerge = true;
  lwarn(
    "[Merging] A mesh's merge needs the merging feature, which isn't installed: add `merging()` (from 'aekasha/merging') to InitEngine's `features`. The mesh is drawn on its own (warned once)."
  );
};

// p845 D2
/**
 * Makes a mesh's `physics` body on its entity, starting the create before it returns: the
 * `physics()` feature's, set by its install (`setMeshPhysicsHandler`).
 * @internal
 */
export type MeshPhysicsHandler = (
  entityId: number,
  physics: PhysicsObjectData,
  world: ECSWorld
) => void;

let meshPhysicsHandler: MeshPhysicsHandler | null = null;
let hasWarnedNoPhysics = false;

/**
 * Sets what takes a mesh's `physics` (the `physics()` feature's install, PhysicsFeature.ts).
 * Without it, a mesh's `physics` warns once and the mesh gets no body.
 * @internal
 */
export const setMeshPhysicsHandler = (handler: MeshPhysicsHandler | null) => {
  meshPhysicsHandler = handler;
};

const createMeshPhysics = (entityId: number, physics: PhysicsObjectData, world: ECSWorld) => {
  if (meshPhysicsHandler) {
    meshPhysicsHandler(entityId, physics, world);
    return;
  }
  if (hasWarnedNoPhysics) return;
  hasWarnedNoPhysics = true;
  lwarn(
    "[Physics] A mesh's physics needs the physics feature, which isn't installed: add `physics()` (from 'aekasha/physics') to InitEngine's `features`. The mesh gets no body (warned once)."
  );
};

/**
 * Resolves an `AUTO` LOD's levels from its geometry's LOD chain (null when it has none). The
 * `lod()` feature's, loaded on the first `AUTO` (`setAutoLodResolverLoader`).
 * @internal
 */
export type AutoLodResolver = (
  geometry: THREE.BufferGeometry,
  auto: LodAutoDef | 'AUTO',
  label: string,
  mesh?: THREE.Mesh
) => Promise<LodDef | null>;

let loadAutoLodResolver: (() => Promise<AutoLodResolver>) | null = null;
let hasWarnedNoAutoLod = false;

/**
 * Sets what loads the `AUTO` LOD resolver (the `lod()` feature's install, LodFeature.ts). Without
 * it, `setMeshLod(…, 'AUTO')` warns once and resolves to false.
 * @internal
 */
export const setAutoLodResolverLoader = (loader: () => Promise<AutoLodResolver>) => {
  loadAutoLodResolver = loader;
};

/** Per world: the `AUTO` LODs waiting for their chain, by entity. A later setMeshLod or
 * removeMeshLod replaces or drops the entry, which cancels the wait. */
const pendingAutoLods = new WeakMap<ECSWorld, Map<number, object>>();

const getPendingAutoLods = (world: ECSWorld) => {
  let pending = pendingAutoLods.get(world);
  if (!pending) {
    pending = new Map();
    pendingAutoLods.set(world, pending);
  }
  return pending;
};

const addLodComponent = (entityId: number, def: LodDef, world: ECSWorld) => {
  world.addComponent(entityId, ComponentType.LOD, {
    def,
    level: -1,
    applied: -1,
    radius: 0,
    _levels: [],
  });
};

// p348; the cross-fade: p351 §2.4; AUTO: p347
/**
 * Gives a mesh entity levels of detail: from the next frame,
 * lodSelectionSystem picks a level by the mesh's screen size and lodApplySystem swaps its
 * geometry, material(s) and `castShadow`. Level 0 is the mesh's own unless it names others. Every
 * level's assets are held (ref counted) until the LOD is removed or the entity deleted, and
 * pre-warmed when the mesh was created with `preWarm`. Replaces a LOD the mesh already has (back
 * to level 0 first). The definition is read, not copied: after changing its levels, set it again.
 *
 * Level changes and hiding / showing cross-fade with a dither over `fadeSeconds` (default
 * `AppConfig.lod.fadeSeconds`): the previous level
 * is drawn by a temporary copy of the mesh meanwhile. Unless `fadeSeconds` is 0, the levels'
 * materials get `enableLodDither` (shared with other meshes, those get it too).
 *
 * `'AUTO'` (or `{ auto: true, ... }`) reads the levels from the geometry's LOD chain: each
 * is used while its simplification error stays within `maxPixelError` pixels at a viewport height
 * of 1080. The mesh stays on level 0 until the chain is ready (it waits for one the geometry's
 * import requested or one being generated), and warns when the geometry has none.
 *
 * An `InstancedMesh` entity (eg. a static instance cell) switches all its instances at once, by
 * level 0's bounds over every instance: write its instance matrices first, and call
 * `refreshLodBounds` after they change. Its mesh needs `userData.entityId` when it holds registry
 * refs, like a pool's mesh, so the level swaps move them.
 *
 * An animated instance's root (`spawnImportedAsset`'s `animationEntityId`, the `animation()`
 * feature) takes levels too: level `n` shows each skinned mesh's `<mesh>__lod<n>` from its file in
 * its place, at once (no fade), measured by its skinned meshes' bounds; a level's `geo` and `mat`
 * are ignored, its `castShadow` applies (the spawn's `lod` sets one at the spawn).
 * @param entityId a mesh entity: one created with createMeshEntity, or an `InstancedMesh` entity,
 *   or an animated instance's root
 * @param def the levels, `screenSize` descending, or `AUTO`
 * @param ecsWorld the entity's world (default: the default world)
 * @returns resolves to whether the LOD was set: at once for levels, when the chain is ready for
 *   `AUTO` (false when it has none, or the LOD was replaced, removed or the entity deleted first)
 * @example
 * ```ts
 * import { getEntityIdByAppId, setMeshLod } from 'aekasha';
 *
 * const rockId = getEntityIdByAppId('rock');
 * if (rockId !== undefined) void setMeshLod(rockId, 'AUTO');
 * ```
 */
export const setMeshLod = (
  entityId: number,
  def: MeshLodDef,
  ecsWorld?: ECSWorld
): Promise<boolean> => {
  const world = ecsWorld || getECSWorld();
  // addComponent overwrites without the remove hook: it would keep the old levels' refs and take
  // the current (maybe coarser) level as level 0
  removeMeshLod(entityId, world);
  if (def !== 'AUTO' && !('auto' in def)) {
    addLodComponent(entityId, def, world);
    return Promise.resolve(true);
  }

  const mesh = world.getComponent(entityId, ComponentType.OBJECT3D)?.value;
  if (!(mesh instanceof THREE.Mesh)) {
    lwarn(`[LOD] Entity ${entityId} has no mesh: its LOD does nothing.`);
    return Promise.resolve(false);
  }
  const loadResolver = loadAutoLodResolver;
  if (!loadResolver) {
    if (!hasWarnedNoAutoLod) {
      hasWarnedNoAutoLod = true;
      lwarn(
        "[LOD] lod AUTO needs the lod feature, which isn't installed: add `lod()` (from 'aekasha/lod') to InitEngine's `features`. Ignored (warned once)."
      );
    }
    return Promise.resolve(false);
  }
  const geometry = mesh.geometry;
  const request = {};
  const pending = getPendingAutoLods(world);
  pending.set(entityId, request);
  const isCurrent = () => pending.get(entityId) === request;
  return loadResolver()
    .then((resolveAutoLod) =>
      isCurrent() ? resolveAutoLod(geometry, def, mesh.userData.id || mesh.uuid, mesh) : null
    )
    .catch((err) => {
      lerror(`[LOD] Mesh "${mesh.userData.id || mesh.uuid}": lod AUTO failed.`, err);
      return null;
    })
    .then((resolved) => {
      if (!isCurrent()) return false;
      pending.delete(entityId);
      // Deleted meanwhile, or its geometry changed: the chain isn't its level 0's any more
      if (!resolved || !world.isAlive(entityId) || mesh.geometry !== geometry) return false;
      addLodComponent(entityId, resolved, world);
      return true;
    });
};

/**
 * Removes a mesh entity's levels of detail: it goes back to level 0, shows again if the LOD hid
 * it, and the other levels' assets are released. Cancels an `AUTO` LOD still waiting for its
 * chain. A no-op without a LOD.
 * @param entityId a mesh entity
 * @param ecsWorld the entity's world (default: the default world)
 * @example
 * ```ts
 * import { getEntityIdByAppId, removeMeshLod } from 'aekasha';
 *
 * const rockId = getEntityIdByAppId('rock');
 * if (rockId !== undefined) removeMeshLod(rockId);
 * ```
 */
export const removeMeshLod = (entityId: number, ecsWorld?: ECSWorld) => {
  const world = ecsWorld || getECSWorld();
  pendingAutoLods.get(world)?.delete(entityId);
  if (world.hasComponent(entityId, ComponentType.LOD)) {
    world.removeComponent(entityId, ComponentType.LOD);
  }
};

/**
 * A mesh entity's deletion hook: detaches its mesh, disposes it (its `dispose` event: three (r186,
 * r187) keeps an object's render objects, its uniform buffers and bindings, until then, or until
 * its geometry or material is disposed, which a shared one never is) and releases its geometry's
 * and materials' refs (the registries dispose what no one holds any more).
 * @internal
 */
export const disposeMesh = (entityId: number, ecsWorld?: ECSWorld) => {
  const world = ecsWorld || getECSWorld();

  const meshComp = world.getComponent(entityId, ComponentType.OBJECT3D);
  if (!meshComp) return;

  const mesh = meshComp.value as THREE.Mesh;

  mesh.removeFromParent();
  mesh.dispose();

  const geoId = mesh.geometry?.userData.id;
  if (geoId) decGeometryRef(geoId);

  if (Array.isArray(mesh.material)) {
    mesh.material.forEach((m) => {
      if (m.userData.id) decMaterialRef(m.userData.id);
    });
  } else if (mesh.material.userData.id) {
    decMaterialRef(mesh.material.userData.id);
  }
};

const forEachMaterialId = (
  material: THREE.Material | THREE.Material[],
  fn: (id: string) => void
) => {
  for (const m of Array.isArray(material) ? material : [material]) {
    if (m.userData.id) fn(m.userData.id);
  }
};

/**
 * Swaps a mesh entity's material and moves its material ref count to the new material. Assigning
 * `mesh.material` directly would leave the old material's ref taken (never freed) and release a
 * ref the new one never got (freed while still in use) when the mesh is disposed.
 * @param mesh a mesh created with createMeshEntity (other meshes take no refs: only assigned)
 * @param material the new material(s)
 * @example
 * ```ts
 * import { getMaterial, getMeshByAppId, setMeshMaterial } from 'aekasha';
 *
 * const crate = getMeshByAppId('crate');
 * const highlight = getMaterial('highlightMaterial');
 * if (crate && highlight) setMeshMaterial(crate, highlight);
 * ```
 */
export const setMeshMaterial = (mesh: THREE.Mesh, material: THREE.Material | THREE.Material[]) => {
  const prev = mesh.material;
  mesh.material = material;
  if (mesh.userData.entityId === undefined || prev === material) return;
  warnIfUnregistered(mesh.userData.id, undefined, material);
  // New refs first: the old and new material can share ids (eg. the same one in an array)
  forEachMaterialId(material, incMaterialRef);
  forEachMaterialId(prev, decMaterialRef);
};

/**
 * Swaps a mesh entity's geometry and moves its geometry ref count to the new one, like
 * {@link setMeshMaterial} does for materials.
 * @internal
 * @param mesh a mesh created with createMeshEntity (other meshes take no refs: only assigned)
 * @param geometry the new geometry
 */
export const setMeshGeometry = (mesh: THREE.Mesh, geometry: THREE.BufferGeometry) => {
  const prev = mesh.geometry;
  mesh.geometry = geometry;
  if (mesh.userData.entityId === undefined || prev === geometry) return;
  warnIfUnregistered(mesh.userData.id, geometry);
  if (geometry.userData.id) incGeometryRef(geometry.userData.id);
  if (prev.userData.id) decGeometryRef(prev.userData.id);
};

/**
 * Returns the mesh of the entity with this app id.
 * @param ecsWorld default: the default world
 * @returns the mesh, or `undefined` when no entity has the id (or it has no object)
 * @throws when the entity's object isn't a mesh
 * @example
 * ```ts
 * import { getMeshByAppId } from 'aekasha';
 *
 * const crate = getMeshByAppId('crate');
 * if (crate) crate.visible = false;
 * ```
 */
export const getMeshByAppId = (appId: string, ecsWorld?: ECSWorld) => {
  const world = ecsWorld || getECSWorld();
  const entityId = getEntityIdByAppId(appId, world);
  let mesh: THREE.Mesh | undefined = undefined;
  if (entityId !== undefined) {
    const obj = world.getComponent(entityId, ComponentType.OBJECT3D)?.value;
    if (obj && !(obj as THREE.Mesh).isMesh) {
      const msg = `Found Object3D is not a mesh (type: ${obj.type}).`;
      lerror(msg);
      throw new Error(msg);
    }
    mesh = obj as THREE.Mesh | undefined;
  }
  return mesh;
};
