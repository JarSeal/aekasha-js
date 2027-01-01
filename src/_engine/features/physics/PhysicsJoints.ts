// Impulse joints: their creates and deletes, and the joint walks of the physics tiers (p352).
// Each operation branches on the worker target once: on MAIN_THREAD its async form runs its *Sync
// one.

import { existsOrThrow } from '../../utils/Assert';
import { lerror } from '../../utils/Logger';
import { messageWorkerAsync, toWireJointParams } from './PhysicsMessaging';
import { checkDeletedId, forgetJoint, joints } from './PhysicsRegistry';
import { assertMainThread, assertWorldCreated, facade, isWorkerTarget } from './PhysicsState';
import { PhysicsProtocolType } from './protocol/PhysicsProtocolType';
import type { CreateJointResponse, DeleteJointResponse } from './protocol/PhysicsResponses';
import { JointProxyAPI } from './proxies/JointProxyAPI';
import type { JointAPI, JointParams } from './types/PhysicsJointTypes';

// p353 Phase 4
/** Told the two body ids of every joint `createJoint` makes, at its call (the physics tiers: a
 * jointed body leaves the `DISABLED` tier). */
let jointCreatedListener: ((body1Id: number, body2Id: number) => void) | null = null;

/**
 * Sets (or clears, with null) the one listener told the two body ids of every joint
 * {@link createJoint} makes, at its call (before a `WORKER_THREAD` reply): `physicsTiers()`'s.
 * @internal
 */
export const setJointCreatedListener = (
  listener: ((body1Id: number, body2Id: number) => void) | null
) => {
  jointCreatedListener = listener;
};

const notifyJointCreated = (params: JointParams) => {
  try {
    jointCreatedListener?.(params.body1Id, params.body2Id);
  } catch (err) {
    lerror('Physics: the joint-created listener threw.', err);
  }
};

/** WORKER_THREAD: the bodies of joints requested and not replied yet, by body id (a count), so
 * {@link isBodyJointed} sees them before the joint is in the registry. */
const bodiesOfJointsInFlight = new Map<number, number>();

const countJointInFlight = (params: JointParams, delta: 1 | -1) => {
  for (const bodyId of [params.body1Id, params.body2Id]) {
    const count = (bodiesOfJointsInFlight.get(bodyId) ?? 0) + delta;
    if (count > 0) bodiesOfJointsInFlight.set(bodyId, count);
    else bodiesOfJointsInFlight.delete(bodyId);
  }
};

/**
 * Creates an impulse joint connecting two rigid bodies (by id). Rejects without a world, and when
 * either body doesn't exist.
 */
export const createJoint = async (params: JointParams): Promise<JointAPI> => {
  if (!isWorkerTarget()) return createJointSync(params);
  assertWorldCreated('a joint');
  countJointInFlight(params, 1);
  notifyJointCreated(params);
  let res: CreateJointResponse;
  try {
    res = await messageWorkerAsync<CreateJointResponse>({
      type: PhysicsProtocolType.CREATE_JOINT,
      params: toWireJointParams(params),
    });
  } finally {
    countJointInFlight(params, -1);
  }
  const jointProxy = new JointProxyAPI(
    res.id,
    params.type,
    params.body1Id,
    params.body2Id,
    params.userData
  );
  joints.set(res.id, jointProxy);
  return jointProxy;
};

/**
 * {@link createJoint}, synchronous: MAIN_THREAD only (it throws in WORKER_THREAD mode).
 * @internal
 */
export const createJointSync = (params: JointParams): JointAPI => {
  assertWorldCreated('a joint');
  assertMainThread('createJointSync', 'createJoint');
  const joint = existsOrThrow(
    facade.engAPI?.createJoint(params),
    `Could not create a joint ("MAIN_THREAD"). Params: ${JSON.stringify(params)}`
  );
  joints.set(joint.id, joint);
  notifyJointCreated(params);
  return joint;
};

/**
 * Deletes a joint. Resolves with its id, or undefined without a world (a quiet no-op, see
 * {@link _engine/features/physics/PhysicsBodies!deleteRigidBody}).
 */
export const deleteJoint = async (id: number, wakeUp?: boolean) => {
  if (!facade.worldEnabled) return undefined;
  if (!isWorkerTarget()) return deleteJointSync(id, wakeUp);
  forgetJoint(id);
  const res = await messageWorkerAsync<DeleteJointResponse>({
    type: PhysicsProtocolType.DELETE_JOINT,
    id,
    wakeUp,
  });
  return checkDeletedId('a joint', id, res?.id);
};

/**
 * {@link deleteJoint}, synchronous: MAIN_THREAD only (it throws in WORKER_THREAD mode).
 * @internal
 */
export const deleteJointSync = (id: number, wakeUp?: boolean) => {
  if (!facade.worldEnabled) return undefined;
  assertMainThread('deleteJointSync', 'deleteJoint');
  forgetJoint(id);
  return checkDeletedId('a joint', id, facade.engAPI?.deleteJoint(id, wakeUp)?.id);
};

// p352
/**
 * Calls `fn` with the two body ids of every live impulse joint, synchronously in both worker
 * targets (the physics tiers' joint groups).
 * @internal
 */
export const forEachJointBodyPair = (fn: (body1Id: number, body2Id: number) => void) => {
  for (const joint of joints.values()) fn(joint.body1IdSync(), joint.body2IdSync());
};

/**
 * Whether a live impulse joint is attached to the body, or one requested from the worker and not
 * replied yet: the walk stops at the first one.
 * @internal
 */
export const isBodyJointed = (bodyId: number) => {
  if (bodiesOfJointsInFlight.has(bodyId)) return true;
  for (const joint of joints.values()) {
    if (joint.body1IdSync() === bodyId || joint.body2IdSync() === bodyId) return true;
  }
  return false;
};

/**
 * Whether any impulse joint exists, so a joint walk can be skipped.
 * @internal
 */
export const hasJoints = () => joints.size > 0;
