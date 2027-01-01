// p406 Phase 1 P4: visual groups. A collider with a `visualGroup` meets fixed and kinematic bodies
// and its own group's colliders only, never another dynamic body, so it leaves the rest of the
// simulation as it was (a visual ragdoll). Collision groups can't say that (a group knows groups,
// not body types), so Rapier's contact-pair hook refuses the other pairs: Rapier asks it only for
// a pair with a collider whose active hooks have FILTER_CONTACT_PAIRS. Sensors aren't filtered
// (FILTER_INTERSECTION_PAIR isn't set): a sensor sees a visual collider and tells it apart by its
// `visualGroupSync()`.
//
// The hook may not call into Rapier (inside its step a call throws, "recursive use of an object",
// and a hook that throws refuses the pair), so it reads only this module's state: the visual
// colliders' groups and the handles of the world's dynamic bodies, kept where a body's type
// changes (the create, setBodyType, the world bounds' freeze, a detach, a reattach, a delete)
// and rebuilt from the world on a restore. Every step of a world with a visual collider passes the
// hooks: Rapier JS passes them only to its step with an event queue, and a step without them, once
// a hooked collider exists, crashes in its wasm.

import type Rapier from '@dimforge/rapier3d-compat';
import { backend, handleToColliderId } from './RapierState';

// { "collider id": its visual group }
const visualGroups = new Map<number, number>();

// The dynamic bodies' handles, read by the hook
const dynamicBodyHandles = new Set<number>();

const getVisualGroup = (colliderHandle: number) => {
  const id = handleToColliderId.get(colliderHandle);
  return id === undefined ? undefined : visualGroups.get(id);
};

const visualGroupHooks: Rapier.PhysicsHooks = {
  filterContactPair: (collider1, collider2, body1, body2) => {
    const pass = backend.RAPIER.SolverFlags.COMPUTE_IMPULSE;
    const group1 = getVisualGroup(collider1);
    const group2 = getVisualGroup(collider2);
    if (group1 !== undefined && group2 !== undefined) return group1 === group2 ? pass : null;
    const other = group1 !== undefined ? body2 : body1;
    // A collider without a body is fixed
    if (typeof other !== 'number') return pass;
    return dynamicBodyHandles.has(other) ? null : pass;
  },
  filterIntersectionPair: () => true,
};

/**
 * Keeps a new collider's visual group for the step's contact-pair hook.
 * @internal
 */
export const registerVisualGroupCollider = (id: number, group: number) => {
  visualGroups.set(id, group);
};

/**
 * Forgets a deleted collider's visual group.
 * @internal
 */
export const forgetVisualGroupCollider = (id: number) => {
  visualGroups.delete(id);
};

/**
 * Notes a body's type for the hook, after its create or a change of its type (a dynamic body is
 * in the set, any other not).
 * @internal
 */
export const noteBodyType = (rb: Rapier.RigidBody) => {
  if (rb.isDynamic()) dynamicBodyHandles.add(rb.handle);
  else dynamicBodyHandles.delete(rb.handle);
};

/**
 * Forgets a body's handle (its delete or its detach).
 * @internal
 */
export const forgetBodyHandle = (handle: number) => {
  dynamicBodyHandles.delete(handle);
};

/**
 * Rebuilds the dynamic bodies' set from the world (a snapshot restore's new world).
 * @internal
 */
export const rebuildDynamicBodyHandles = (world: Rapier.World) => {
  dynamicBodyHandles.clear();
  world.forEachRigidBody((rb) => {
    if (rb.isDynamic()) dynamicBodyHandles.add(rb.handle);
  });
};

/**
 * Forgets every visual collider and body (a world's delete).
 * @internal
 */
export const clearVisualGroups = () => {
  visualGroups.clear();
  dynamicBodyHandles.clear();
};

/**
 * The step's physics hooks, only while a visual collider exists; then also the backend's event
 * queue, which Rapier JS needs to pass the hooks. Call it right before every step of the world.
 * @internal
 */
export const getStepHooks = () => {
  if (!visualGroups.size) return undefined;
  if (!backend.eventQueue) backend.eventQueue = new backend.RAPIER.EventQueue(true);
  return visualGroupHooks;
};

/**
 * The dynamic bodies' handles as the hook sees them, for the tests' check against the world.
 * @internal
 */
export const getDynamicBodyHandlesForTests = (): ReadonlySet<number> => dynamicBodyHandles;
