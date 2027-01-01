// The facade's side of the worker's transport (WORKER_THREAD mode, p614 D5): requests and their
// replies, one-way commands and their capture per sub-step, the worker's pushes, and the plain
// data every message carries.

import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import { lerror } from '../../utils/Logger';
import { createNewResolver, rejectRequest, resolveRequest } from '../../utils/PromiseResolver';
import { PhysicsDebugStateBuffer } from './PhysicsDebugStateBuffer';
import {
  colliders,
  rigidBodies,
  workerCollisionEventFns,
  workerContactForceEventFns,
} from './PhysicsRegistry';
import { facade, isWorkerTarget } from './PhysicsState';
import { recordPushedStepStats } from './PhysicsStepStats';
import { PhysicsTransformBuffer } from './PhysicsTransformBuffer';
import { ValidProtocolTypes } from './PhysicsUtils';
import type { PhysicsDownProtocol, PhysicsResponse } from './protocol/PhysicsDownProtocol';
import { PhysicsProtocolType } from './protocol/PhysicsProtocolType';
import type { EventsPushMessage } from './protocol/PhysicsResponses';
import type { PhysicsUpProtocol } from './protocol/PhysicsUpProtocol';
import type { RigidBodyProxyAPI } from './proxies/RigidBodyProxyAPI';
import type { PhysicsTransport } from './transport/PhysicsTransport';
import { createWorkerTransport } from './transport/WorkerTransport';
import type { RigidBodyParams } from './types/PhysicsBodyTypes';
import type { ColliderParams } from './types/PhysicsColliderTypes';
import type { PhysRotation } from './types/PhysicsCommonTypes';
import { ContactForceEventSnapshot } from './types/PhysicsEventTypes';
import type { JointParams } from './types/PhysicsJointTypes';
import type {
  BodyWorldBounds,
  EntityWorldBounds,
  OutOfBoundsRecord,
  WorldBoundsBox,
} from './types/PhysicsWorldBoundsTypes';

// p614 D5
/** The channel to the worker (WORKER_THREAD mode, from initPhysics): every message to it and from
 * it goes through this. */
let workerTransport: PhysicsTransport<PhysicsUpProtocol, PhysicsDownProtocol> | null = null;
/** Requests sent to the worker (or captured for a sub-step) and not settled yet: what stopPhysics
 * rejects. The resolvers themselves are PromiseResolver's, shared with the assets API. */
const pendingWorkerRequestIds = new Set<number>();

/**
 * initPhysics, WORKER_THREAD: opens the transport around the started worker and listens to it.
 * @internal
 */
export const openWorkerTransport = (worker: Worker) => {
  workerTransport = createWorkerTransport<PhysicsUpProtocol, PhysicsDownProtocol>(worker);
  workerTransport.onMessage(onWorkerMessage);
};

/**
 * Whether the worker's transport is open (WORKER_THREAD mode, from initPhysics until stopPhysics).
 * @internal
 */
export const hasWorkerTransport = () => workerTransport !== null;

/**
 * stopPhysics: closes the transport (which terminates the worker) and rejects every request still
 * waiting for a reply. A no-op without one.
 * @internal
 */
export const closeWorkerTransport = () => {
  if (!workerTransport) return;
  workerTransport.close();
  workerTransport = null;
  const reason = new Error('Physics was stopped (the engine was unmounted): no reply will come.');
  for (const requestId of [...pendingWorkerRequestIds]) rejectRequest(requestId, reason);
};

/** postMessage structured-clones only own fields, and a THREE.Quaternion keeps its values in
 * private `_x/_y/_z/_w` fields behind prototype getters — posted as-is, the worker would receive
 * a rotation with no x/y/z/w at all. Every rotation crossing to the worker goes through this.
 * @internal
 */
export const toPlainRot = (rot: PhysRotation): PhysRotation => ({
  x: rot.x,
  y: rot.y,
  z: rot.z,
  w: rot.w,
});

/** While stepPhysics() runs a sub-step's APP_PHYSICS_STEP callback in WORKER_THREAD mode, the
 * one-way commands it issues are collected here instead of posted, and then travel inside that
 * frame's single STEP message to be replayed right before their own sub-step. (Request/response
 * calls via messageWorkerAsync are still posted immediately — they reach the worker ahead of
 * the STEP message, i.e. before this frame's first sub-step.) */
let substepCommandCapture: PhysicsUpProtocol[] | null = null;
/** Whether a sub-step's callback runs (beginSubStepCapture): its capture is made on its first
 * command, so a sub-step that issues none allocates nothing. */
let isCapturingSubStep = false;

/**
 * stepPhysics, WORKER_THREAD: starts capturing the one-way commands of a sub-step's
 * APP_PHYSICS_STEP callback (see substepCommandCapture).
 * @internal
 */
export const beginSubStepCapture = () => {
  isCapturingSubStep = true;
  substepCommandCapture = null;
};

/**
 * Ends the capture {@link beginSubStepCapture} started, and returns its commands: null when the
 * sub-step issued none.
 * @internal
 */
export const endSubStepCapture = () => {
  const captured = substepCommandCapture;
  isCapturingSubStep = false;
  substepCommandCapture = null;
  return captured;
};

/**
 * A one-way command to the worker (no reply). Inside a sub-step's APP_PHYSICS_STEP callback it's
 * captured instead, and replayed right before that sub-step.
 * @internal
 */
export const messageWorker = (message: PhysicsUpProtocol) => {
  if (!workerTransport) return;
  if (isCapturingSubStep) {
    // Cloned now, as postMessage would: callers reuse scratch vectors (e.g. a platform's
    // kinematic target), and the STEP message is only cloned after every sub-step's systems
    // ran, so a captured reference would carry the last sub-step's value into all of them.
    (substepCommandCapture ??= []).push(structuredClone(message));
    return;
  }
  workerTransport.send(message);
};

/** A worker request's resolver id, kept in pendingWorkerRequestIds until the request settles. */
const createWorkerRequest = <T>(resolve: (value: T) => void, reject: (reason: unknown) => void) => {
  const requestId: number = createNewResolver(
    (value: T) => {
      pendingWorkerRequestIds.delete(requestId);
      resolve(value);
    },
    {
      reject: (reason) => {
        pendingWorkerRequestIds.delete(requestId);
        reject(reason);
      },
    }
  );
  pendingWorkerRequestIds.add(requestId);
  return requestId;
};

/** A request to the worker: settled by its reply, or rejected by the worker's ERROR for it (a throw
 * while handling it, see onWorkerMessage), or by stopPhysics. `transfer` moves the buffers it
 * lists instead of copying them (the caller gives them up).
 * @internal
 */
export const messageWorkerAsync = async <T>(
  message: PhysicsUpProtocol,
  transfer?: Transferable[]
) =>
  new Promise<T>((resolve, reject) => {
    if (!workerTransport) {
      return reject(
        new Error(
          'Worker not found in messageWorkerAsync. Make sure you have initialized the worker before using messageWorkerAsync.'
        )
      );
    }
    const requestId = createWorkerRequest(resolve, reject);
    workerTransport.send({ ...message, requestId }, transfer);
  });

/**
 * Each member of `M` that is only its type and an object's id (`Id`): its type (a query for one
 * of the object's fields).
 * @template M the messages
 * @template Id the id field
 * @internal
 */
export type QueryTypeOf<M, Id extends string> = M extends { type: infer T } & Record<Id, number>
  ? Exclude<keyof M, 'type' | Id | 'requestId' | 'isOneWay'> extends never
    ? T
    : never
  : never;

/**
 * The queries for one object named by its id field (`'rigidBodyId'`, `'colliderId'`,
 * `'jointId'`): the up messages that carry nothing else.
 * @template Id the id field
 * @internal
 */
export type PhysicsQueryType<Id extends string> = QueryTypeOf<PhysicsUpProtocol, Id>;

/**
 * A query for one field of one object (a proxy's async getter): resolves with the worker's
 * reply, typed by the query's type.
 * @template Id the id field
 * @template T the query's type
 * @internal
 */
export const queryWorker = <Id extends string, T extends PhysicsQueryType<Id>>(
  type: T,
  idField: Id,
  id: number
) =>
  messageWorkerAsync<PhysicsResponse<T>>({ type, [idField]: id } as unknown as PhysicsUpProtocol);

/**
 * Omit over each member of a union.
 * @template T the union
 * @template K the keys left out
 * @internal
 */
export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/**
 * The up messages about one object named by its id field, without the id: what a proxy's
 * one-way commands take ({@link commandWorker}).
 * @template Id the id field
 * @internal
 */
export type PhysicsCommandFor<Id extends string> = DistributiveOmit<
  Extract<PhysicsUpProtocol, Record<Id, number>>,
  Id
>;

/**
 * A one-way command about one object (a proxy's setter): `message` with its id field set, written
 * into the literal itself, so a command made every step allocates nothing more.
 * @template Id the id field
 * @internal
 */
export const commandWorker = <Id extends string>(
  message: PhysicsCommandFor<Id>,
  idField: Id,
  id: number
) => {
  (message as Record<string, unknown>)[idField] = id;
  messageWorker(message as unknown as PhysicsUpProtocol);
};

/**
 * What a proxy's `*Sync` getter does when the value lives in the worker: throws, naming the async
 * form to use (`api` and `getter` name it, eg. `'RigidBodyAPI'` and `'mass'`).
 * @internal
 */
export const throwWorkerSync = (api: string, getter: string): never => {
  throw new Error(
    `${api}.${getter}Sync() can't answer in WORKER_THREAD mode, where the value is the worker's: use ${getter}().`
  );
};

// p352
/** A request that runs where a one-way command would (messageWorker): inside an APP_PHYSICS_STEP
 * sub-step it's captured and replayed right before that sub-step, and the worker replies from
 * the replay. So what it does lands on a fixed step, not on the frame's first one.
 * @internal
 */
export const messageWorkerAtStep = async <T>(message: PhysicsUpProtocol) => {
  if (!isCapturingSubStep) return messageWorkerAsync<T>(message);
  const capture = (substepCommandCapture ??= []);
  return new Promise<T>((resolve, reject) => {
    const requestId = createWorkerRequest(resolve, reject);
    capture.push(structuredClone({ ...message, requestId }));
  });
};

const onWorkerMessage = (data: PhysicsDownProtocol) => {
  const type = data.type;
  const requestId = data.requestId;

  if (type === PhysicsProtocolType.ERROR) {
    // A request's error rejects it (its caller handles it); a one-way command's has no one to
    // reach, so it's logged
    if (requestId !== undefined) {
      if (rejectRequest(requestId, new Error(`Physics worker: ${data.message}`))) return;
    }
    lerror(`Error in physics worker, message: ${data.message}`);
    return;
  } else if (type === PhysicsProtocolType.TRANSFORMS_PUSH) {
    // Unsolicited push (MESSAGE_BATCH fallback) — no requestId, not a response to resolve.
    // The wrapper is built once per world, over a buffer of its own that each push is copied into.
    facade.transformBuffer ??= new PhysicsTransformBuffer(facade.state.maxBodies);
    facade.transformBuffer.receiveUsedBank(data.buffer);
    // Step stats (p027) ride along on this message in MESSAGE_BATCH mode, so the receipt
    // time here is the return leg's real arrival time. Only present while measuring.
    recordPushedStepStats(data);
    return;
  } else if (type === PhysicsProtocolType.EVENTS_PUSH) {
    // Unsolicited push, only ever sent when at least one event occurred that step — no
    // requestId, not a response to resolve.
    // Delivered by flushPhysicsEvents() at the start of the next sub-step, not right away. The
    // world bounds' exits are noted now: the determinism probe reads them before any flush.
    noteOutOfBoundsExits(data.outOfBounds);
    pendingEventPushes.push(data);
    return;
  } else if (type === PhysicsProtocolType.DEBUG_STATE_PUSH) {
    // Unsolicited push (MESSAGE_BATCH fallback) — only ever sent while debug-state
    // tracking is on. No requestId, not a response to resolve.
    facade.debugStateBuffer = new PhysicsDebugStateBuffer(facade.state.maxBodies, data.buffer);
    return;
  } else if (!ValidProtocolTypes.has(type)) {
    lerror(`Error in physics onWorkerMessage, unknown protocol type: ${type}`);
    return;
  }

  if (requestId === undefined) return;
  if (!resolveRequest(requestId, data) && IS_DEBUG_ENV) {
    lerror(
      `Error in physics onWorkerMessage, no pending request ${requestId} (protocol type: ${type}).`
    );
  }
};

let pendingEventPushes: EventsPushMessage[] = [];

// p102
/**
 * What handles the bodies the backend found outside the world bounds: told each push's or
 * sub-step's records, in order.
 * @internal
 */
export type OutOfBoundsHandler = (records: readonly OutOfBoundsRecord[]) => void;

/** The world bounds' handler (PhysicsWorldBounds.ts', set at physics' install); without one, an
 * exited body stays out of the simulation and nothing else happens. */
let outOfBoundsHandler: OutOfBoundsHandler | null = null;

/**
 * Sets (or clears, with null) the one handler of the world bounds' exits, which
 * flushPhysicsEvents calls after the collision and contact-force callbacks. The facade knows no
 * entities: physics entities set it (PhysicsWorldBounds.ts).
 * @internal
 */
export const setOutOfBoundsHandler = (handler: OutOfBoundsHandler | null) => {
  outOfBoundsHandler = handler;
};

/**
 * Drops the event pushes not delivered yet, and the world bounds' exits noted and not delivered:
 * a new world's, or a deleted one's.
 * @internal
 */
export const clearPendingEventPushes = () => {
  pendingEventPushes = [];
  mainThreadExits = [];
  exitStepByBodyId.clear();
};

// p500
/**
 * A snapshot restore: drops the event pushes and the world bounds' exits not delivered yet,
 * which belong to the steps the restore took back (on `MAIN_THREAD` the backend drops its own
 * records), and the exits noted after the restored `step`.
 * @internal
 */
export const dropEventPushesAfterRestore = (step: number) => {
  pendingEventPushes = [];
  mainThreadExits = [];
  for (const [bodyId, exitStep] of exitStepByBodyId) {
    if (exitStep > step) exitStepByBodyId.delete(bodyId);
  }
};

// p102
/** The current world's exited bodies, each body's exit step by its id: noted when the exit
 * reaches the main thread, before its delivery. */
const exitStepByBodyId = new Map<number, number>();
/** MAIN_THREAD: the exits taken from the backend and not delivered yet. */
let mainThreadExits: OutOfBoundsRecord[] = [];

const noteOutOfBoundsExits = (records: readonly OutOfBoundsRecord[]) => {
  for (let i = 0; i < records.length; i++) exitStepByBodyId.set(records[i].bodyId, records[i].step);
};

/** MAIN_THREAD: takes the backend's exits into mainThreadExits, noting them. */
const takeMainThreadExits = () => {
  const records = facade.engAPI?.drainPendingOutOfBoundsRecords();
  if (!records?.length) return;
  noteOutOfBoundsExits(records);
  for (let i = 0; i < records.length; i++) mainThreadExits.push(records[i]);
};

/**
 * The step each body of the current world left the world bounds on, by body id: every exit that
 * has reached the main thread, delivered to the out-of-bounds handler or not (the determinism
 * probe leaves them out of its hash, since their deletes land at different steps in the two
 * worker targets).
 * @internal
 */
export const getOutOfBoundsExitSteps = (): ReadonlyMap<number, number> => {
  if (!isWorkerTarget()) takeMainThreadExits();
  return exitStepByBodyId;
};

/**
 * Delivers every collision/contact-force event that has become available since the last call to
 * its registered callbacks. The main loop calls this once per fixed sub-step, after held-key
 * polling and before the APP_PHYSICS_STEP systems. Gameplay code depends on that order: e.g. on the
 * sub-step a character leaves a moving platform, its held-key move() still runs with the
 * pre-event "on platform" state (keeping the platform's velocity), and only the character tick
 * after it sees the ground sensor's "stopped touching". Dispatching straight after each step
 * would flip that state before move() and drop the platform's velocity from the jump.
 * @internal
 */
export const flushPhysicsEvents = () => {
  if (!isWorkerTarget()) {
    const engAPI = facade.engAPI;
    if (!engAPI) return;
    engAPI.dispatchPendingEventRecords();
    // Taken without a handler too: the records are of this world only
    takeMainThreadExits();
    if (!mainThreadExits.length) return;
    const exits = mainThreadExits;
    mainThreadExits = [];
    outOfBoundsHandler?.(exits);
    return;
  }
  if (!pendingEventPushes.length) return;
  const pushes = pendingEventPushes;
  pendingEventPushes = [];
  for (let i = 0; i < pushes.length; i++) {
    dispatchPushedEvents(pushes[i]);
    const exits = pushes[i].outOfBounds;
    if (!exits.length) continue;
    noteProxyExits(exits);
    outOfBoundsHandler?.(exits);
  }
};

/** WORKER_THREAD: the exited bodies' proxies cache what the backend made of them (disabled, or
 * FIXED), as their own setEnabled / setBodyType would have. */
const noteProxyExits = (records: readonly OutOfBoundsRecord[]) => {
  for (let i = 0; i < records.length; i++) {
    const proxy = rigidBodies.get(records[i].bodyId) as RigidBodyProxyAPI | undefined;
    proxy?._noteWorldBoundsExit(records[i].frozen);
  }
};

/** Resolves an EVENTS_PUSH message's plain-data records back to ColliderAPIs (via the
 * locally-registered colliders map) and invokes each side's registered WORKER_THREAD
 * callbacks with the *other* collider as the second argument — mirrors RapierEvents.ts'
 * MAIN_THREAD dispatchPendingEventRecords(). Silently skips any record naming a
 * collider id this thread doesn't (or no longer) know about. */
const dispatchPushedEvents = (data: EventsPushMessage) => {
  for (let i = 0; i < data.collisions.length; i++) {
    const rec = data.collisions[i];
    const collider1 = colliders.get(rec.collider1Id);
    const collider2 = colliders.get(rec.collider2Id);
    if (!collider1 || !collider2) continue;
    const fns1 = workerCollisionEventFns.get(rec.collider1Id);
    if (fns1) for (let j = 0; j < fns1.length; j++) fns1[j](collider1, collider2, rec.started);
    const fns2 = workerCollisionEventFns.get(rec.collider2Id);
    if (fns2) for (let j = 0; j < fns2.length; j++) fns2[j](collider2, collider1, rec.started);
  }

  for (let i = 0; i < data.contactForces.length; i++) {
    const rec = data.contactForces[i];
    const collider1 = colliders.get(rec.collider1Id);
    const collider2 = colliders.get(rec.collider2Id);
    if (!collider1 || !collider2) continue;
    const snapshot = new ContactForceEventSnapshot(rec);
    const fns1 = workerContactForceEventFns.get(rec.collider1Id);
    if (fns1) for (let j = 0; j < fns1.length; j++) fns1[j](snapshot);
    const fns2 = workerContactForceEventFns.get(rec.collider2Id);
    if (fns2) for (let j = 0; j < fns2.length; j++) fns2[j](snapshot);
  }
};

/** A RigidBodyParams for the postMessage boundary: its rotation as a plain object (a
 * THREE.Quaternion would arrive without x/y/z/w, see toPlainRot). Returns the original object
 * when it has no rotation.
 * @internal
 */
export const toWireRigidBodyParams = <T extends RigidBodyParams | undefined>(params: T): T =>
  params?.rotation ? { ...params, rotation: toPlainRot(params.rotation) } : params;

/**
 * A box as plain data with only its given sides: what crosses the worker boundary (a
 * `THREE.Vector3` corner would arrive as a plain object with every field, its methods gone).
 * @internal
 */
export const toWireWorldBounds = (box: WorldBoundsBox): WorldBoundsBox => {
  const side = (v: WorldBoundsBox['min']) =>
    v && {
      ...(v.x !== undefined ? { x: v.x } : {}),
      ...(v.y !== undefined ? { y: v.y } : {}),
      ...(v.z !== undefined ? { z: v.z } : {}),
    };
  return {
    ...(box.min ? { min: side(box.min) } : {}),
    ...(box.max ? { max: side(box.max) } : {}),
  };
};

/**
 * A copy of a world bounds definition (a scene's, an entity's), its corners plain objects with
 * only their given sides, its other fields as they are: what's stored, so a caller's later change
 * to its own object reaches nothing.
 * @template T the definition's type
 * @internal
 */
export const copyWorldBounds = <T extends WorldBoundsBox>(bounds: T): T => ({
  ...bounds,
  ...toWireWorldBounds(bounds),
});

/** Whether a corner gives any side. */
const hasSide = (v: WorldBoundsBox['min']) =>
  v !== undefined && (v.x !== undefined || v.y !== undefined || v.z !== undefined);

/**
 * An entity's own world bounds as the backend takes them (plain data, its callback and action
 * left out): `'IGNORE'`, the box, or null for a box without any side (the world's box applies;
 * only the action is the entity's).
 * @internal
 */
export const toWireBodyWorldBounds = (bounds: EntityWorldBounds): BodyWorldBounds | null => {
  if (bounds.ignore) return 'IGNORE';
  return hasSide(bounds.min) || hasSide(bounds.max) ? toWireWorldBounds(bounds) : null;
};

/** A JointParams (or MultibodyJointParams) for the postMessage boundary: a FIXED, REVOLUTE or
 * SPHERICAL joint's frames as plain objects (toPlainRot). Returns the original object for every other type.
 * @template T the joint params' type
 * @internal
 */
export const toWireJointParams = <T extends JointParams>(params: T): T => {
  if (params.type === 'FIXED') {
    return { ...params, frame1: toPlainRot(params.frame1), frame2: toPlainRot(params.frame2) };
  }
  // p406 Phase 1: a revolute's or spherical's optional frames
  if (
    (params.type === 'SPHERICAL' || params.type === 'REVOLUTE') &&
    (params.frame1 || params.frame2)
  ) {
    return {
      ...params,
      ...(params.frame1 ? { frame1: toPlainRot(params.frame1) } : {}),
      ...(params.frame2 ? { frame2: toPlainRot(params.frame2) } : {}),
    };
  }
  return params;
};

/** Strips collisionEventFn/contactForceEventFn from a ColliderParams before it crosses
 * the postMessage boundary (functions can't be structured-cloned — this is what would
 * otherwise throw DataCloneError), replacing them with the boolean flags RapierColliders.ts
 * uses to still set up the right Rapier ActiveEvents on the worker side, and makes its
 * rotation and orientation plain objects (toPlainRot). Returns the original object unchanged when there's
 * nothing to change.
 * @internal
 */
export const toWireColliderParams = (colliderParams: ColliderParams): ColliderParams => {
  const { rotation, orientation } = colliderParams;
  const params =
    rotation || orientation
      ? {
          ...colliderParams,
          ...(rotation ? { rotation: toPlainRot(rotation) } : {}),
          ...(orientation ? { orientation: toPlainRot(orientation) } : {}),
        }
      : colliderParams;
  if (!params.collisionEventFn && !params.contactForceEventFn) return params;
  const { collisionEventFn, contactForceEventFn, ...rest } = params;
  return {
    ...rest,
    hasCollisionEventFn: Boolean(collisionEventFn) || rest.hasCollisionEventFn,
    hasContactForceEventFn: Boolean(contactForceEventFn) || rest.hasContactForceEventFn,
  } as ColliderParams;
};
