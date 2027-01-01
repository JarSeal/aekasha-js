// The Rapier backend's colliders: create and delete.

import type Rapier from '@dimforge/rapier3d-compat';
import type { ColliderParams } from '../../types/PhysicsColliderTypes';
import { lwarn } from '../../../../utils/Logger';
import { EngineColliderProxyAPI } from './proxies/EngineColliderProxyAPI';
import { cleanupColliderEventRegistrations, registerColliderEventFns } from './RapierEvents';
import { paramsToShape } from './RapierShapes';
import {
  backend,
  colliderAPIs,
  colliders,
  getRigidBody,
  handleToColliderId,
  toRapierCombineRule,
} from './RapierState';
import { registerVisualGroupCollider } from './RapierVisualGroups';

// The running id (see RapierState.ts' maps)
let nextColliderId = 0;

/**
 * The collider's rotation on its body: `rotation` after the shape's own `orientation` (an imported
 * capsule, cone or cylinder turned from Rapier's Y onto its spine), so neither replaces the other.
 */
const getColliderRotation = ({ rotation: r, orientation: o }: ColliderParams) => {
  if (!o || !r) return r ?? o;
  // r * o (Hamilton product)
  return new backend.RAPIER.Quaternion(
    r.w * o.x + r.x * o.w + r.y * o.z - r.z * o.y,
    r.w * o.y - r.x * o.z + r.y * o.w + r.z * o.x,
    r.w * o.z + r.x * o.y - r.y * o.x + r.z * o.w,
    r.w * o.w - r.x * o.x - r.y * o.y - r.z * o.z
  );
};

/**
 * Creates a collider, on the body `parentIdArg` (or `params.parentId`) when given, and returns its
 * API object. `params` is only read, so a caller may reuse it.
 * @internal
 */
export const createCollider = (params: ColliderParams, parentIdArg?: number) => {
  // Read, never written back: a caller may reuse its params for another collider
  const parentId = parentIdArg ?? params.parentId;

  const shape = paramsToShape(params);

  const colliderDesc = new backend.RAPIER.ColliderDesc(shape);

  if (params.density !== undefined) colliderDesc.setDensity(params.density);
  if (params.translation)
    colliderDesc.setTranslation(params.translation.x, params.translation.y, params.translation.z);
  const rotation = getColliderRotation(params);
  if (rotation) colliderDesc.setRotation(rotation);
  // `!== undefined`: 0 is a friction (Rapier's default is 0.5)
  if (params.friction !== undefined) colliderDesc.setFriction(params.friction);
  if (params.restitution) colliderDesc.setRestitution(params.restitution);
  if (params.frictionCombineRule)
    colliderDesc.setFrictionCombineRule(toRapierCombineRule(params.frictionCombineRule));
  if (params.restitutionCombineRule)
    colliderDesc.setRestitutionCombineRule(toRapierCombineRule(params.restitutionCombineRule));
  if (params.isSensor !== undefined) colliderDesc.setSensor(params.isSensor);
  // `!== undefined`: 0 is groups (in none, so it interacts with nothing)
  if (params.collisionGroups !== undefined) colliderDesc.setCollisionGroups(params.collisionGroups);
  if (params.solverGroups !== undefined) colliderDesc.setSolverGroups(params.solverGroups);
  // A collider created disabled must never have been enabled at all: an enabled one would
  // collide and, more subtly, count towards its rigid body's mass until switched off.
  if (params.enabled !== undefined) colliderDesc.setEnabled(params.enabled);
  // A visual group's collider asks the step's contact-pair hook (RapierVisualGroups.ts)
  if (params.visualGroup !== undefined) {
    colliderDesc.setActiveHooks(backend.RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS);
  }

  // In MAIN_THREAD mode the real callback is available directly on params (no serialization
  // boundary); in WORKER_THREAD mode the facade (toWireColliderParams) strips it and sends hasCollisionEventFn/
  // hasContactForceEventFn instead. Either one enables the corresponding active events.
  const hasCollisionFn = Boolean(params.collisionEventFn) || Boolean(params.hasCollisionEventFn);
  const hasContactForceFn =
    Boolean(params.contactForceEventFn) || Boolean(params.hasContactForceEventFn);

  let activeEvents: Rapier.ActiveEvents = backend.RAPIER.ActiveEvents.NONE;
  if (
    (params.enableCollisionActiveEvents || hasCollisionFn) &&
    (params.enableContactForceActiveEvents || hasContactForceFn)
  ) {
    activeEvents =
      backend.RAPIER.ActiveEvents.COLLISION_EVENTS |
      backend.RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS;
  } else if (params.enableCollisionActiveEvents || hasCollisionFn) {
    activeEvents = backend.RAPIER.ActiveEvents.COLLISION_EVENTS;
  } else if (params.enableContactForceActiveEvents || hasContactForceFn) {
    activeEvents = backend.RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS;
  }

  if (activeEvents !== backend.RAPIER.ActiveEvents.NONE) {
    colliderDesc.setActiveEvents(activeEvents);
    if (!backend.eventQueue) backend.eventQueue = new backend.RAPIER.EventQueue(true);
  }

  const collider = backend.world.createCollider(colliderDesc, getRigidBody(parentId));
  const id = nextColliderId;
  nextColliderId += 1;
  colliders.set(id, collider.handle);
  handleToColliderId.set(collider.handle, id);
  const colliderAPI = new EngineColliderProxyAPI(id, parentId, params.userData, params.visualGroup);
  // ColliderDesc's default density is 1
  colliderAPI.massMode = { density: params.density ?? 1 };
  colliderAPI.ownEnabled = params.enabled ?? true;

  registerColliderEventFns(id, params, hasCollisionFn, hasContactForceFn);
  if (params.visualGroup !== undefined) registerVisualGroupCollider(id, params.visualGroup);
  colliderAPIs.set(id, colliderAPI);

  return colliderAPI;
};

// p614 A10
/**
 * Creates the colliders in order, all or nothing: when one throws, the ones made before it are
 * deleted and the throw goes on.
 * @internal
 */
export const createColliders = (paramsArray: ColliderParams[]) => {
  const created: EngineColliderProxyAPI[] = [];
  try {
    for (let i = 0; i < paramsArray.length; i++) created.push(createCollider(paramsArray[i]));
  } catch (err) {
    if (created.length) deleteColliders(created.map((coll) => coll.id));
    throw err;
  }
  return created;
};

/**
 * Deletes a collider, waking its body only when `wakeUp`. An unknown id is a no-op (a debug-env
 * warning).
 * @internal
 */
export const deleteCollider = (id: number, wakeUp?: boolean) => {
  const collHandle = colliders.get(id);
  if (collHandle === undefined) {
    if (backend.isDebugEnvironment) {
      lwarn(`Trying to remove a non existing collider (no handle found), handle: ${collHandle}`);
    }
    return { id };
  }
  const coll = backend.world.getCollider(collHandle);
  if (!coll) {
    if (backend.isDebugEnvironment) {
      lwarn(`Trying to remove a non existing collider (no collider found), handle: ${collHandle}`);
    }
    colliders.delete(id);
    handleToColliderId.delete(collHandle);
    cleanupColliderEventRegistrations(id);
    return { id };
  }
  backend.world.removeCollider(coll, Boolean(wakeUp));
  colliderAPIs.delete(id);
  colliders.delete(id);
  handleToColliderId.delete(collHandle);
  cleanupColliderEventRegistrations(id);
  return { id };
};

/**
 * Deletes colliders as deleteCollider does, each waking its body when its `wakeUps` entry is true.
 * @internal
 */
export const deleteColliders = (ids: number[], wakeUps?: boolean[]) => {
  const deletedIds = [];
  for (let i = 0; i < ids.length; i++) {
    const { id } = deleteCollider(ids[i], Boolean(wakeUps && wakeUps[i]));
    if (id !== undefined) deletedIds.push(id);
  }
  return { ids: deletedIds };
};
