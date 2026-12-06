import * as THREE from 'three/webgpu';

import { APP_RENDER_SYNC_ORDER, ECSSystemStage } from '../../kernel/loop/SystemStages';
import type { CoreEntityOpts } from '../../schemas/_HelperSchemas';
import { existsOrThrow } from '../../utils/Assert';
import { lerror, lwarn } from '../../utils/Logger';
import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import type { DebugModuleRef } from '../../kernel/config/DebugModules';
import { loadDebugModuleAsync, useDebug } from '../../kernel/config/DebugModules';
import { type ECSWorld, getAllECSWorlds, getECSWorld } from '../../kernel/ecs/ECS';
import type { FeatureContext } from '../../kernel/init/Features';
import type { CreateEntityOpts } from '../../kernel/ecs/ECSHelpers';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import {
  type PhysicsCreationScope,
  getPhysicsCreationScope,
} from '../../kernel/ecs/PhysicsTierAccess';
import type { IComponentStorage } from '../../kernel/ecs/ECSComponentStorage';
import {
  createRigidBodyWithColliders,
  createRigidBodyWithCollidersSync,
  deleteRigidBody,
  setPhysicsBodyWorldBounds,
} from './PhysicsBodies';
import type { CreateTier, RigidBodyWithColliders } from './PhysicsBodies';
import { deleteColliders } from './PhysicsColliders';
import {
  onPhysicsTransformReset,
  physicsInterpolationSystem,
  resetPhysicsInterpolationHistory,
} from './PhysicsInterpolation';
import { endPhysicsRayStatsFrame } from './PhysicsQueryStats';
import { copyWorldBounds, toWireBodyWorldBounds } from './PhysicsMessaging';
import { setBodyMovedListener } from './PhysicsRegistry';
import { facade, getPhysicsState } from './PhysicsState';
import { getPhysicsSnapshotStepIndex, getPhysicsWriteVisibleStep } from './PhysicsStepping';
import { flushPhysics } from './PhysicsWorld';
import type { RigidBodyAPI, RigidBodyParams } from './types/PhysicsBodyTypes';
import type { ColliderParams } from './types/PhysicsColliderTypes';
import type { EntityWorldBounds } from './types/PhysicsWorldBoundsTypes';
import type { RestoreSnapshotDelta } from './types/PhysicsWorldTypes';
import { deriveColliderDimensionsFromMesh } from './ColliderDimensions';
import {
  getCurrentSceneId,
  getRootScene,
  registerOnAllSceneEnters,
} from '../../kernel/scene/Scene';
import { readStatsClock } from '../../utils/StatsClock';

let debugPhysicsDraw: DebugModuleRef<typeof import('./debug/_dbg__PhysicsDebugDraw')> | null = null;
/** createPhysicsEntity's `tierPolicy` without physicsTiers() warns once. */
let isTierPolicyWithoutFeatureWarned = false;
/** createPhysicsEntity's `initialTier` without physicsTiers() warns once. */
let isInitialTierWithoutFeatureWarned = false;

/**
 * Installs the physics entities' side (the physics feature's install): the transform reset
 * listener, the moved-body listener, the `TAG_IS_PHYSICS_OBJECT` delete hook, and `world`'s
 * physics → transform sync, interpolation and ray stats systems (that world only: the default
 * one).
 * @internal
 */
export const installPhysicsEntities = (ctx: FeatureContext, world: ECSWorld) => {
  ctx.registerTransformResetListener(onPhysicsTransformReset);
  setBodyMovedListener(onBodyMoved);
  ctx.registerComponentHooks(ComponentType.TAG_IS_PHYSICS_OBJECT, {
    onDeleteEntity: (entityId, w) => {
      const body = getPhysicsEntityBody(w, entityId);
      if (body) {
        const owner = bodyOwners.get(body.id);
        if (owner?.world === w && owner.entityId === entityId) bodyOwners.delete(body.id);
      }
      // onDeleteEntity is synchronous; disposal is fire-and-forget (WORKER_THREAD mode
      // has no synchronous delete path, see disposePhysicsEntity).
      disposePhysicsEntity(entityId, w).catch((err) =>
        lerror(`Failed to dispose physics entity ${entityId}.`, err)
      );
      resetPhysicsInterpolationHistory(w, entityId);
    },
  });
  world.addSystem(
    ECSSystemStage.APP_POST_PHYSICS,
    'physicsToTransformSystem',
    physicsToTransformSystem
  );
  world.addSystem(
    ECSSystemStage.APP_RENDER_SYNC,
    'physicsInterpolationSystem',
    physicsInterpolationSystem,
    APP_RENDER_SYNC_ORDER.POSE_PRODUCERS
  );
  // Next to Raycast.ts's rayCastFrameEndSystem (same order), so both ray stats end the same frame
  world.addSystem(
    ECSSystemStage.LATE_MAIN,
    'physicsRayStatsFrameEndSystem',
    () => endPhysicsRayStatsFrame(readStatsClock()),
    -1000
  );
};

/**
 * Debug only: loads and installs the per-entity collider wireframes (_dbg__PhysicsDebugDraw.ts:
 * its ECS hooks and system; nothing runs until an entity gets a DEBUG_PHYSICS_WIREFRAME
 * component) and syncs their master visibility on every scene enter.
 * @internal
 */
export const registerPhysicsWireframeDebugAsync = async () => {
  debugPhysicsDraw = await loadDebugModuleAsync(() => import('./debug/_dbg__PhysicsDebugDraw'));
  const draw = useDebug(debugPhysicsDraw);
  // Only with the module (the loader returns null outside the debug env)
  if (!draw) return;
  draw._installPhysicsWireframes();
  registerOnAllSceneEnters('physicsWireframeMasterVisibilitySync', () => {
    const sceneId = getCurrentSceneId();
    if (sceneId) useDebug(debugPhysicsDraw)?.syncWireframeMasterVisibilityFromLS(sceneId);
  });
};

/**
 * Debug only: loads the physics determinism probe (_dbg__PhysicsDeterminism.ts). Must run
 * before the first scene load, so `?physicsProbe=N` also catches the first scene enter.
 * @internal
 */
export const registerPhysicsDeterminismProbe = async () => {
  const probe = await loadDebugModuleAsync(() => import('./debug/_dbg__PhysicsDeterminism'));
  useDebug(probe)?._initPhysicsDeterminismProbe();
};

/** createPhysicsEntity() calls still in flight, so a scene load can wait for them even when the
 * scene code didn't await them (see settlePendingPhysicsEntities). */
const pendingPhysicsEntityCreates = new Set<Promise<number>>();
/** Work beside the creates that the settle waits for too (addPhysicsSettleWait). */
const pendingPhysicsSettleWaits = new Set<Promise<unknown>>();

// p846 Phase 1: a scene hook's work that isn't a body's create alone (a JSON character: its body,
// then its controller, after awaits) must finish before stepping is released, and `objectsCreated`
// isn't awaited by the load
/**
 * Makes the next settle (settlePendingPhysicsEntities, physics' `entered`) wait for `work` too,
 * rejected or not: what a scene load's synchronous hook starts that must be complete before the
 * first step (a JSON character's controller, set after its body's create). Its rejection is the
 * caller's to handle.
 * @internal
 */
export const addPhysicsSettleWait = (work: Promise<unknown>) => {
  pendingPhysicsSettleWaits.add(work);
  const untrack = () => pendingPhysicsSettleWaits.delete(work);
  work.then(untrack, untrack);
};

/**
 * Resolves once every createPhysicsEntity() call made so far has finished, including ones
 * started while waiting (e.g. a character created after its mesh loads), and every settle wait
 * (addPhysicsSettleWait) with them, and the physics side has handled everything sent before that
 * (flushPhysics). Physics' scene hooks (`entered`) await this before they release the scene-load
 * stepping hold, so fire-and-forget creates still start on step 0.
 * @internal
 */
export const settlePendingPhysicsEntities = async () => {
  while (pendingPhysicsEntityCreates.size || pendingPhysicsSettleWaits.size) {
    await Promise.allSettled([...pendingPhysicsEntityCreates, ...pendingPhysicsSettleWaits]);
  }
  await flushPhysics();
};

/** What createPhysicsEntity makes: the colliders, the body they attach to, and its entity. */
export type PhysicsEntityProps = {
  /** The colliders, attached to the body when there is one */
  colliders: ColliderParams | ColliderParams[];
  /** The body; none makes the colliders alone (static, in no bucket) */
  body?: RigidBodyParams;
  /** An `Object3D` (a new entity gets it as its OBJECT3D and adds it to the root scene unless
   * `doNotAddToScene`), or the id of an existing entity (eg. from `createMeshEntity`) to add the
   * physics components to: its OBJECT3D, if any, picks the visual bucket, and a body without a
   * `translation` starts at its TRANSFORM. None makes a new entity without a visual. */
  target?: THREE.Object3D | number;
};

/** createPhysicsEntity's entity options: CoreEntityOpts plus the physics ones, which apply to a
 * `target` entity too. */
export type PhysicsEntityOpts = CoreEntityOpts & {
  // p352
  /** Code only: the entity's simulation tier follows its world's distance policy
   * (PhysicsTierPolicy.ts's setPhysicsTierPolicy). DYNAMIC bodies only, and only with the
   * `physicsTiers()` feature installed (without it, ignored with one warning). */
  tierPolicy?: boolean;
  // p353 Phase 4
  /** Code only: the tier a `DYNAMIC` body starts in, as if `requestPhysicsTier`
   * had applied before its first step: `STATIC` (made `FIXED`) or `DISABLED` (`STATIC` once a
   * joint is created on it). Default `FULL`, or inside a
   * streaming cell's content load the cell's tier. Only with the `physicsTiers()` feature
   * installed (without it, ignored with one warning). */
  initialTier?: 'FULL' | 'STATIC' | 'DISABLED';
  // p102
  /** Code only: the entity's own world bounds (`setEntityWorldBounds`), sent with its
   * body's create so they apply from its first check on: they replace the scene's bounds for it,
   * or exempt it (`ignore: true`). Only dynamic bodies are checked. */
  worldBounds?: EntityWorldBounds;
};

/**
 * Creates a physics entity: an optional rigid body and its colliders, in the bucket its body
 * type and visual call for (BODY_STATIC / BODY_DYNAMIC_VISUAL / BODY_DYNAMIC_HEADLESS), and
 * resolves with its entity id. A collider without its dimensions takes them from the target
 * mesh's `createGeometry` params (a `BOX` from the box's width, height and depth).
 * Rejects with a `PhysicsCapacityError` (PhysicsBodies.ts) when a `WORKER_THREAD` world's
 * transform buffer is full (`AppConfig.physics.maxBodies`; `FIXED` bodies take no slot), and
 * with the backend's error when a body or collider can't be made (eg. a `TRIMESH` without
 * indices). Then nothing of it exists: a new entity is deleted, an existing `target` entity is
 * left as it was.
 * @param props the colliders, the body and the target
 * @param opts the new entity's options (for a `target` id only the physics ones apply:
 * `tierPolicy`, `initialTier`, `worldBounds`) and its world (the default one when left out)
 * @remarks An entity deleted while its `WORKER_THREAD` create is in flight (a scene exit) gets
 * nothing: what the create made is deleted again, and the promise resolves with the deleted
 * entity's id. Check `world.isAlive(id)` after the await before using it.
 * @example
 * ```ts
 * import { createGeometry, createMaterial, createMeshEntity } from 'aekasha';
 * import { createPhysicsEntity } from 'aekasha/physics';
 *
 * const position = { x: 0, y: 5, z: 0 };
 * const geo = createGeometry({ id: 'ball', type: 'SPHERE', params: { radius: 0.4 } });
 * const mat = createMaterial({ id: 'ball', type: 'STANDARD', params: { color: 0xff5533 } });
 * const ballId = createMeshEntity({ geo, mat, position });
 *
 * await createPhysicsEntity({
 *   colliders: { type: 'BALL', restitution: 0.6 }, // the radius comes from the sphere
 *   body: { rigidType: 'DYNAMIC', translation: position },
 *   target: ballId,
 * });
 * ```
 */
export const createPhysicsEntity = (
  props: PhysicsEntityProps,
  opts?: PhysicsEntityOpts & CreateEntityOpts
): Promise<number> => {
  const { world, ...entityOpts } = opts ?? {};
  const creation = createPhysicsEntityNow(
    props.colliders,
    props.body,
    props.target,
    entityOpts,
    world,
    // Read at the call: a streaming cell's load runs its creates in its scope up to its first await
    getPhysicsCreationScope()
  );
  pendingPhysicsEntityCreates.add(creation);
  const untrack = () => pendingPhysicsEntityCreates.delete(creation);
  creation.then(untrack, untrack);
  return creation;
};

const createPhysicsEntityNow = async (
  colliderParams: ColliderParams | ColliderParams[],
  rigidBodyParams?: RigidBodyParams,
  target?: THREE.Object3D | number,
  entityOpts?: PhysicsEntityOpts,
  ecsWorld?: ECSWorld,
  scope?: PhysicsCreationScope | null
): Promise<number> => {
  const world =
    ecsWorld || existsOrThrow(getECSWorld(), 'Could not get ECS world in createPhysicsEntity.');
  const createTier = resolveCreateTier(entityOpts, rigidBodyParams, scope);

  const object3D = target instanceof THREE.Object3D ? target : undefined;
  const entityId = typeof target === 'number' ? target : world.createEntity(entityOpts);

  world.addComponent(entityId, ComponentType.TAG_IS_PHYSICS_OBJECT, true);

  // The entity's own world bounds (the option's, else a target's WORLD_BOUNDS) ride in a DYNAMIC
  // body's create, so they apply from its first check on. Its hooks send nothing yet: no body
  const boundsBefore = world.getComponent(entityId, ComponentType.WORLD_BOUNDS);
  if (entityOpts?.worldBounds) {
    world.addComponent(
      entityId,
      ComponentType.WORLD_BOUNDS,
      copyWorldBounds(entityOpts.worldBounds)
    );
  }
  const isDynamic = rigidBodyParams?.rigidType === 'DYNAMIC';
  const boundsSent = isDynamic
    ? world.getComponent(entityId, ComponentType.WORLD_BOUNDS)
    : undefined;

  const isWorkerThread = getPhysicsState().workerTarget === 'WORKER_THREAD';

  // Attaching to an existing entity (e.g. one already positioned by createMeshEntity) whose
  // rigidBodyParams don't specify their own translation/rotation: the new rigid body must
  // spawn at the entity's CURRENT transform, not Rapier's bare origin default — otherwise the
  // transform-from-rigid-body sync below silently teleports the mesh to (0,0,0) instead of
  // the body inheriting where the mesh already is.
  if (rigidBodyParams && typeof target === 'number' && !rigidBodyParams.translation) {
    const existingTransform = world.getComponent(entityId, ComponentType.TRANSFORM);
    if (existingTransform) {
      rigidBodyParams = {
        ...rigidBodyParams,
        translation: {
          x: existingTransform.position.x,
          y: existingTransform.position.y,
          z: existingTransform.position.z,
        },
        rotation: rigidBodyParams.rotation ?? {
          x: existingTransform.quaternion.x,
          y: existingTransform.quaternion.y,
          z: existingTransform.quaternion.z,
          w: existingTransform.quaternion.w,
        },
      };
    }
  }

  // The legacy system auto-derived a primitive collider's dimensions from its target mesh's
  // geometry whenever the caller didn't specify them explicitly (a ground box created as
  // { type: 'BOX' } against a 200x0.2x200 mesh got a 200x0.2x200 collider "for free"). The new
  // Physics API never grew that fallback — a collider created without explicit hx/hy/hz/radius/
  // halfHeight silently defaults to Rapier's own bare 0.5-ish shape default regardless of the
  // mesh's actual size, which is how a huge visual floor/platform ends up with a tiny invisible
  // collider (or none reachable) and characters fall straight through. This can only run here,
  // main-thread-side, before the params cross the WORKER_THREAD postMessage boundary — a
  // THREE.Mesh/BufferGeometry can't be structured-cloned to derive this worker-side.
  const targetMeshForDerivation =
    object3D ?? world.getComponent(entityId, ComponentType.OBJECT3D)?.value;
  const paramsArray = (Array.isArray(colliderParams) ? colliderParams : [colliderParams]).map(
    (params) => deriveColliderDimensionsFromMesh(params, targetMeshForDerivation)
  );

  // Body and colliders together, requested before this function's first await: in
  // WORKER_THREAD mode the worker then creates entities in call order (as MAIN_THREAD does),
  // and no step can land between a body and its colliders.
  const createOpts = {
    tier: createTier,
    worldBounds: (boundsSent && toWireBodyWorldBounds(boundsSent)) ?? undefined,
  };
  let created: RigidBodyWithColliders;
  try {
    created = isWorkerThread
      ? await createRigidBodyWithColliders(rigidBodyParams, paramsArray, createOpts)
      : createRigidBodyWithCollidersSync(rigidBodyParams, paramsArray, createOpts);
  } catch (err) {
    // Refused (PhysicsCapacityError) or failed: nothing physics-side exists, so the entity
    // goes back to how it was handed in (a new one is deleted, an existing one loses the tag and
    // gets its own world bounds back).
    world.removeComponent(entityId, ComponentType.TAG_IS_PHYSICS_OBJECT);
    if (typeof target !== 'number') world.deleteEntity(entityId);
    else if (entityOpts?.worldBounds && world.isAlive(entityId)) {
      if (boundsBefore) world.addComponent(entityId, ComponentType.WORLD_BOUNDS, boundsBefore);
      else world.removeComponent(entityId, ComponentType.WORLD_BOUNDS);
    }
    throw err;
  }
  // The create's await: the entity may have been deleted meanwhile (a scene exit's
  // deleteAllPhysicsEntities). What the create made goes again, and nothing lands on the entity
  if (isWorkerThread && !world.isAlive(entityId)) {
    await deleteCreatedBodyAndColliders(created);
    return entityId;
  }
  const { rigidBody: rb, colliders: colls } = created;

  // Primes the worker proxy's cached mass (only known once the colliders exist), so even the
  // very first applyImpulse on this body can be reflected in its read-your-writes linvel.
  if (isWorkerThread && rb && rigidBodyParams?.rigidType === 'DYNAMIC') {
    void rb.mass().catch(() => {});
  }

  const transform = world.getComponent(entityId, ComponentType.TRANSFORM);
  if (rb) {
    transform?.position.set(rb.pos.x, rb.pos.y, rb.pos.z);
    transform?.quaternion.set(rb.rot.x, rb.rot.y, rb.rot.z, rb.rot.w);
  } else if (object3D) {
    transform?.position.copy(object3D.position);
    transform?.quaternion.copy(object3D.quaternion);
    transform?.scale.copy(object3D.scale);
  }
  // Persists the in-place mutation above for TYPED_ARRAY storage mode too
  // (ECS.ts's commitTransform doc comment: MAP mode returns a live reference
  // and doesn't strictly need this, TYPED_ARRAY mode does).
  if (transform) world.commitTransform(entityId, transform);

  if (object3D) {
    if (transform) {
      object3D.position.copy(transform.position);
      object3D.quaternion.copy(transform.quaternion);
      object3D.scale.copy(transform.scale);
      object3D.userData._lastVersion = transform.version;
    }
    world.addComponent(entityId, ComponentType.OBJECT3D, { value: object3D, _lastVersion: -1 });
    // A raw Object3D handed in as `target` (eg. a mesh taken straight off a loaded glTF's
    // children, never through createMeshEntity) may have no parent yet — createMeshEntity's own callers get this
    // for free, but this path doesn't, so without it the object becomes this entity's OBJECT3D
    // component and gets correctly positioned, yet never actually renders (no parent = not part
    // of any scene graph). Mirrors createMeshEntity's own default (rootScene.add unless opted out).
    // Always reparent onto the root scene (THREE.Object3D.add() removes from any existing
    // parent first, so this is a safe no-op for an object already correctly parented there —
    // e.g. one already created via createMeshEntity). This has to be unconditional, not just
    // "if it has no parent yet": a mesh taken off a loaded glTF's temporary root group DOES
    // have a parent (that throwaway group), just not one connected to the real scene graph —
    // checking parent-ness alone would wrongly treat it as already placed.
    if (!entityOpts?.doNotAddToScene) {
      existsOrThrow(getRootScene(), 'Could not find root scene in createPhysicsEntity.').add(
        object3D
      );
    }
  }

  world.addComponent(entityId, ComponentType.COLLIDER, colls);

  const hasVisual = world.hasComponent(entityId, ComponentType.OBJECT3D);
  const isStatic = !rb || rigidBodyParams?.rigidType === 'FIXED';
  if (rb) bodyOwners.set(rb.id, { world, entityId, rigidType: rigidBodyParams!.rigidType });
  if (isStatic) {
    if (rb) world.addComponent(entityId, ComponentType.BODY_STATIC, rb);
  } else if (createTier) {
    // Where a requested STATIC or DISABLED tier leaves a body (PhysicsTiers.ts' applyTier): in
    // BODY_STATIC, with its tier data, synced once
    world.addComponent(entityId, ComponentType.PHYSICS_SIM_TIER, {
      tier: createTier,
      target: createTier,
      bucket: hasVisual ? 'BODY_DYNAMIC_VISUAL' : 'BODY_DYNAMIC_HEADLESS',
      body: rb!,
      colliders: null,
      inFlight: false,
      removalSeq: 0,
    });
    world.addComponent(entityId, ComponentType.BODY_STATIC, rb!);
    queueStaticBodySync(world, entityId);
  } else {
    const bucket = hasVisual
      ? ComponentType.BODY_DYNAMIC_VISUAL
      : ComponentType.BODY_DYNAMIC_HEADLESS;
    world.addComponent(entityId, bucket, rb!);
  }
  // Own world bounds set or removed while a WORKER_THREAD create was in flight: the hooks found no
  // body then. Only a DYNAMIC body's are read
  const boundsNow = world.getComponent(entityId, ComponentType.WORLD_BOUNDS);
  if (isDynamic && rb && boundsNow !== boundsSent) {
    setPhysicsBodyWorldBounds(rb.id, boundsNow ? toWireBodyWorldBounds(boundsNow) : null);
  } else if (!isDynamic && boundsNow) {
    warnWorldBoundsNotChecked(entityId, rigidBodyParams?.rigidType);
  }

  // Data only: the policy's systems come with physicsTiers() (PhysicsTiersFeature.ts), so an app
  // without it doesn't download them. A scope holding its entities out of the policy (a streaming
  // cell that isn't RESIDENT) gets the member reported instead.
  if (entityOpts?.tierPolicy && scope?.holdPolicyMember && facade.tiersInstalled && !isStatic) {
    scope.holdPolicyMember(world, entityId);
  } else if (entityOpts?.tierPolicy) {
    if (!facade.tiersInstalled) {
      if (!isTierPolicyWithoutFeatureWarned) {
        isTierPolicyWithoutFeatureWarned = true;
        lwarn(
          "createPhysicsEntity: `tierPolicy` needs the physics tiers feature: add `physicsTiers()` (from 'aekasha/physics') to InitEngine's `features`, right after `physics()`. Ignored."
        );
      }
    } else if (rigidBodyParams?.rigidType === 'DYNAMIC') {
      world.addComponent(entityId, ComponentType.PHYSICS_TIER_POLICY, {
        refusedTier: null,
        placed: false,
      });
    } else if (IS_DEBUG_ENV) {
      lwarn(
        `createPhysicsEntity: tierPolicy ignored for entity ${entityId}: only DYNAMIC bodies have physics tiers.`
      );
    }
  }

  return entityId;
};

// p102 §1.1
/**
 * Debug env: warns that an entity's own world bounds are never read, its body being fixed,
 * kinematic or missing (colliders only): only dynamic bodies are checked.
 * @internal
 * @param rigidType the type the body was created with, none for colliders only
 */
export const warnWorldBoundsNotChecked = (
  entityId: number,
  rigidType: RigidBodyParams['rigidType'] | undefined
) => {
  if (!IS_DEBUG_ENV) return;
  const body = rigidType ? `its body is ${rigidType}` : 'it has no body (colliders only)';
  lwarn(
    `World bounds: entity ${entityId}'s own world bounds are ignored: ${body}, and only DYNAMIC bodies are checked.`
  );
};

// p353 Phase 4 D3
/** The create-time tier of a `DYNAMIC` body: the option's, else the creation
 * scope's (a streaming cell's); none for `FULL`, another body type or without physicsTiers()
 * (the option then warns once, the scope is quietly ignored). */
const resolveCreateTier = (
  entityOpts: PhysicsEntityOpts | undefined,
  rigidBodyParams: RigidBodyParams | undefined,
  scope: PhysicsCreationScope | null | undefined
): CreateTier | undefined => {
  const explicit = entityOpts?.initialTier;
  const tier = explicit ?? scope?.tier;
  if (!tier || tier === 'FULL') return undefined;
  if (!facade.tiersInstalled) {
    if (explicit && !isInitialTierWithoutFeatureWarned) {
      isInitialTierWithoutFeatureWarned = true;
      lwarn(
        "createPhysicsEntity: `initialTier` needs the physics tiers feature: add `physicsTiers()` (from 'aekasha/physics') to InitEngine's `features`, right after `physics()`. Ignored."
      );
    }
    return undefined;
  }
  if (rigidBodyParams?.rigidType !== 'DYNAMIC') {
    if (explicit && IS_DEBUG_ENV) {
      lwarn(`createPhysicsEntity: initialTier ignored: only DYNAMIC bodies have physics tiers.`);
    }
    return undefined;
  }
  return tier;
};

/** Deletes what a create made for an entity deleted before it finished (createPhysicsEntityNow).
 * Both deletes are quiet no-ops once the world is gone. */
const deleteCreatedBodyAndColliders = async ({ rigidBody, colliders }: RigidBodyWithColliders) => {
  if (rigidBody) await deleteRigidBody(rigidBody.id);
  else if (colliders.length) await deleteColliders(colliders.map((c) => c.id));
};

// p352
/**
 * The entity's body, also while a REMOVED physics tier has taken its bucket component
 * away (or one in flight back has none yet): the body keeps its id, and deleting it frees what
 * the engine kept of it. Undefined for an entity without a body.
 * @internal
 */
export const getPhysicsEntityBody = (world: ECSWorld, entityId: number): RigidBodyAPI | undefined =>
  world.getRigidBody(entityId) ??
  world.getComponent(entityId, ComponentType.PHYSICS_SIM_TIER)?.body;

/** Deletes the entity's body (with its colliders), or its colliders when it has no body: the
 * TAG_IS_PHYSICS_OBJECT delete hook's, which can't await it. */
const disposePhysicsEntity = async (entityId: number, world: ECSWorld) => {
  const rb = getPhysicsEntityBody(world, entityId);
  // One call either way, so in WORKER_THREAD mode every delete is posted synchronously, in
  // deletion order, ahead of whatever the next scene creates. Deleting a body also deletes
  // its colliders (they're all attached to it, see createPhysicsEntity).
  if (rb) {
    await deleteRigidBody(rb.id);
    return;
  }
  const colls = world.getComponent(entityId, ComponentType.COLLIDER);
  if (colls?.length) await deleteColliders(colls.map((c) => c.id));
};

/**
 * The physics entity of the default world that has `appId` (its `APP_ID.id`), or undefined: also
 * when the entity with the id is no physics entity (`createPhysicsEntity` didn't make it or add to
 * it). An entity counts from the createPhysicsEntity call on, before its body exists.
 * @example
 * ```ts
 * import { getECSWorld } from 'aekasha';
 * import { getPhysicsEntityByAppId } from 'aekasha/physics';
 *
 * const ballId = getPhysicsEntityByAppId('ball');
 * const ball = ballId === undefined ? undefined : getECSWorld().getRigidBody(ballId);
 * ball?.applyImpulse({ x: 0, y: 5, z: 0 }, true);
 * ```
 */
export const getPhysicsEntityByAppId = (appId: string): number | undefined => {
  const world = getECSWorld();
  const entityId = world.getEntityIdByAppId(appId);
  return entityId !== undefined && world.hasComponent(entityId, ComponentType.TAG_IS_PHYSICS_OBJECT)
    ? entityId
    : undefined;
};

/**
 * Deletes every physics-tagged entity in the given world (or the default one): physics' scene
 * hooks (`exit`) run it before the next scene loads. Most physics entities already go with their
 * mesh or group entity's deletion (TAG_IS_PHYSICS_OBJECT's onDeleteEntity hook), but a meshless
 * physics-only entity has no mesh or group for that deletion to reach, so it needs this sweep.
 * @internal
 */
export const deleteAllPhysicsEntities = (ecsWorld?: ECSWorld) => {
  const world = ecsWorld || existsOrThrow(getECSWorld(), 'Could not get ECS world.');
  const ids = [...world.getEntitiesWith(ComponentType.TAG_IS_PHYSICS_OBJECT)];
  for (const id of ids) world.deleteEntity(id);
};

/**
 * The entity of a createPhysicsEntity body and the type it was created as.
 * @internal
 */
export type PhysicsBodyOwner = {
  world: ECSWorld;
  entityId: number;
  rigidType: RigidBodyParams['rigidType'];
};

// p352
/** The entity of every createPhysicsEntity body, by body id (body ids are unique across ECS
 * worlds): a moved BODY_STATIC body is synced alone through it, and physics tiers resolve joint
 * groups with it. */
const bodyOwners = new Map<number, PhysicsBodyOwner>();

/**
 * The entity a rigid body was created for by createPhysicsEntity, and its created type;
 * undefined for a body made through the bare Physics API.
 * @internal
 */
export const getPhysicsBodyOwner = (rigidBodyId: number): Readonly<PhysicsBodyOwner> | undefined =>
  bodyOwners.get(rigidBodyId);

/** An entity and its world. */
type EntityRef = { world: ECSWorld; entityId: number };

/** The entity's colliders, also while a REMOVED physics tier keeps them off its COLLIDER. */
const getPhysicsEntityColliders = (world: ECSWorld, entityId: number) =>
  world.getComponent(entityId, ComponentType.COLLIDER) ??
  world.getComponent(entityId, ComponentType.PHYSICS_SIM_TIER)?.colliders;

// p500 Phase 3
/**
 * Physics' restore hook (`onPhysicsRestore`): brings the physics entities of every
 * ECS world in line with a snapshot restore.
 * - An entity whose body the restore reaped (made after the snapshot) is deleted, as the
 *   debugger's delete does, its visual with it; a reaped collider leaves its entity's colliders,
 *   and an entity without a body left with none is deleted. The facade forgot the reaped ids
 *   before its hooks ran, so the entities' delete hook deletes nothing physics side.
 * - Every BODY_STATIC entity is synced once: a body moved since the snapshot (a FIXED one, or one
 *   a STATIC or DISABLED tier holds) is put back with no move to report.
 * @internal
 */
export const reconcilePhysicsEntitiesAfterRestore = (delta: RestoreSnapshotDelta) => {
  deleteReapedPhysicsEntities(delta);
  queueRestoredStaticBodies();
};

/** The reaped part of reconcilePhysicsEntitiesAfterRestore: nothing to do when nothing was reaped. */
const deleteReapedPhysicsEntities = (delta: RestoreSnapshotDelta) => {
  const { reapedRigidBodyIds, reapedColliderIds } = delta;
  if (!reapedRigidBodyIds.length && !reapedColliderIds.length) return;
  const reapedColliders = new Set(reapedColliderIds);
  // Collected first and deleted last: a delete runs the entity's hooks
  const doomed: EntityRef[] = [];
  for (const bodyId of reapedRigidBodyIds) {
    const owner = bodyOwners.get(bodyId);
    if (!owner) continue; // made through the bare Physics API: no entity
    bodyOwners.delete(bodyId);
    const { world, entityId } = owner;
    // An entity given another body since keeps it
    if (!world.isAlive(entityId) || getPhysicsEntityBody(world, entityId)?.id !== bodyId) continue;
    // Its colliders went with its body
    const colls = getPhysicsEntityColliders(world, entityId);
    if (colls) for (const coll of colls) reapedColliders.delete(coll.id);
    doomed.push(owner);
  }
  if (reapedColliders.size) dropReapedColliders(reapedColliders, doomed);
  for (const { world, entityId } of doomed) world.deleteEntity(entityId);
};

/** Queues every BODY_STATIC entity of every ECS world for the transform sync (queueStaticBodySync),
 * until the first step after the restore: BODY_STATIC isn't synced per frame. */
const queueRestoredStaticBodies = () => {
  for (const world of getAllECSWorlds()) {
    const bodies: IComponentStorage<RigidBodyAPI> = world.getStorage(ComponentType.BODY_STATIC);
    for (const entityId of bodies.keys()) {
      // A deleted world's body (an entity of another ECS world left from an earlier scene)
      if (!bodies.get(entityId)!.isBeingDeleted) queueStaticBodySync(world, entityId);
    }
  }
};

/** Takes the `reaped` colliders out of every physics entity's colliders (in place: a REMOVED
 * tier's copy is the same array), adding an entity without a body left with none to `doomed`.
 * Walks every ECS world's physics entities: there's no collider → entity map. */
const dropReapedColliders = (reaped: ReadonlySet<number>, doomed: EntityRef[]) => {
  for (const world of getAllECSWorlds()) {
    for (const entityId of world.getEntitiesWith(ComponentType.TAG_IS_PHYSICS_OBJECT)) {
      const colls = getPhysicsEntityColliders(world, entityId);
      if (!colls?.length) continue;
      let kept = 0;
      for (let i = 0; i < colls.length; i++) if (!reaped.has(colls[i].id)) colls[kept++] = colls[i];
      if (kept === colls.length) continue;
      colls.length = kept;
      if (!kept && !getPhysicsEntityBody(world, entityId)) doomed.push({ world, entityId });
    }
  }
};

/** Per world: BODY_STATIC entities to sync, each until the snapshot step that shows its change
 * (getPhysicsWriteVisibleStep at the change). */
const movedStaticEntities = new WeakMap<ECSWorld, Map<number, number>>();

/**
 * Syncs `entityId`'s BODY_STATIC body into its TRANSFORM in every physicsToTransformSystem until
 * the visible snapshot includes what changed it now (a move, or a physics tier freezing it): in
 * WORKER_THREAD mode the snapshot a frame reads can predate that change.
 * @internal
 */
export const queueStaticBodySync = (world: ECSWorld, entityId: number) => {
  let moved = movedStaticEntities.get(world);
  if (!moved) {
    moved = new Map();
    movedStaticEntities.set(world, moved);
  }
  moved.set(entityId, getPhysicsWriteVisibleStep());
};

/** setBodyMovedListener's listener, called for every moved body: only a BODY_STATIC one (not
 * synced per frame) is queued for its world's next sync. */
const onBodyMoved = (rigidBodyId: number) => {
  const owner = bodyOwners.get(rigidBodyId);
  if (!owner || !owner.world.hasComponent(owner.entityId, ComponentType.BODY_STATIC)) return;
  queueStaticBodySync(owner.world, owner.entityId);
};

// [pos xyz, quat xyzw] scratch every body's pose is read into — Float64 so TRANSFORM gets the
// exact values, and one readPoseInto() per body instead of 7 object-allocating pos/rot reads.
const transformSyncPose = new Float64Array(7);

/** Copies one body's pose into its entity's TRANSFORM, and marks it dirty only when it changed:
 * a sleeping body costs a read and a compare, no object3DSyncSystem copy or spatial churn. */
const syncBodyPose = (world: ECSWorld, entityId: number, rb: RigidBodyAPI) => {
  const p = transformSyncPose;
  const transformStore = world.getTypedTransformStore();
  if (transformStore) {
    const slot = transformStore.getSlot(entityId);
    if (slot === -1) return;
    rb.readPoseInto(p);
    // Exact compares: both sides hold the same float32 values the last sync wrote
    if (
      transformStore.posX[slot] === p[0] &&
      transformStore.posY[slot] === p[1] &&
      transformStore.posZ[slot] === p[2] &&
      transformStore.quatX[slot] === p[3] &&
      transformStore.quatY[slot] === p[4] &&
      transformStore.quatZ[slot] === p[5] &&
      transformStore.quatW[slot] === p[6]
    ) {
      return;
    }
    transformStore.setPosition(slot, p[0], p[1], p[2]);
    transformStore.setQuaternion(slot, p[3], p[4], p[5], p[6]);
    return;
  }

  const transform = world.getComponent(entityId, ComponentType.TRANSFORM);
  if (!transform) return;
  rb.readPoseInto(p);
  const { position: pos, quaternion: q } = transform;
  if (
    pos.x === p[0] &&
    pos.y === p[1] &&
    pos.z === p[2] &&
    q.x === p[3] &&
    q.y === p[4] &&
    q.z === p[5] &&
    q.w === p[6]
  ) {
    return;
  }
  pos.set(p[0], p[1], p[2]);
  q.set(p[3], p[4], p[5], p[6]);
  // Mark as changed so the Render System knows to update the Mesh
  transform.setDirty();
};

/**
 * The physics → TRANSFORM sync (APP_POST_PHYSICS): every BODY_DYNAMIC_VISUAL body's pose into its
 * entity's TRANSFORM, and the queued BODY_STATIC ones (queueStaticBodySync).
 * @internal
 */
export const physicsToTransformSystem = (world: ECSWorld) => {
  // Dynamic/kinematic bodies move every step. BODY_STATIC bodies (created FIXED, or frozen by a
  // STATIC/DISABLED physics tier) don't move under simulation, so they aren't walked (p352): an
  // explicit move (setTranslation/setRotation, eg. an imported level piece snapped into place
  // once) queues its entity through onBodyMoved, and only those are synced here.
  // keys() + get(): destructuring the storage's own iterator allocates a [key, value] array
  // per entry, per frame.
  const dynamicVisuals: IComponentStorage<RigidBodyAPI> = world.getStorage(
    ComponentType.BODY_DYNAMIC_VISUAL
  );
  for (const entityId of dynamicVisuals.keys()) {
    syncBodyPose(world, entityId, dynamicVisuals.get(entityId)!);
  }

  const moved = movedStaticEntities.get(world);
  if (!moved?.size) return;
  const snapshotStep = getPhysicsSnapshotStepIndex();
  for (const [entityId, untilStep] of moved) {
    const rb = world.getComponent(entityId, ComponentType.BODY_STATIC);
    if (rb) syncBodyPose(world, entityId, rb);
    if (!rb || snapshotStep >= untilStep) moved.delete(entityId);
  }
};
