// The Rapier backend's world API object (both targets: on WORKER_THREAD, the worker's).

import type Rapier from '@dimforge/rapier3d-compat';
import type { Collider } from '@dimforge/rapier3d-compat';
import type { RigidBodyAPI, RigidBodyParams } from '../../../types/PhysicsBodyTypes';
import type {
  ColliderAPI,
  ColliderParams,
  InteractionGroupsAPI,
  ShapeParams,
} from '../../../types/PhysicsColliderTypes';
import type { PhysRotation, PhysVector } from '../../../types/PhysicsCommonTypes';
import type {
  JointAPI,
  JointParams,
  MultibodyJointAPI,
  MultibodyJointParams,
} from '../../../types/PhysicsJointTypes';
import {
  RAY_BATCH_IN_STRIDE,
  RAY_BATCH_OUT_STRIDE,
  type PhysRay,
  type QueryFilterFlags,
  type RayBatchFilter,
  type RayColliderHitAPI,
  type RayColliderIntersectionAPI,
  type ShapeCastHitAPI,
} from '../../../types/PhysicsQueryTypes';
import type {
  PhysicsSnapshot,
  RestoreSnapshotOpts,
  RestoreSnapshotResult,
  WorldAPI,
} from '../../../types/PhysicsWorldTypes';
import type { RayDebugOpts } from '../../../../../kernel/render/RayDebugTypes';
import { createRigidBody, deleteRigidBody } from '../RapierBodies';
import { createCollider, deleteCollider } from '../RapierColliders';
import { drainAndDispatchEvents } from '../RapierEvents';
import { createJoint, deleteJoint } from '../RapierJoints';
import { createMultibodyJoint, deleteMultibodyJoint } from '../RapierMultibodyJoints';
import { paramsToShape } from '../RapierShapes';
// A cycle (RapierWorld.ts makes this class): calls inside methods only
import { restoreSnapshot, takeSnapshot } from '../RapierWorld';
import {
  backend,
  getCollider,
  getColliderAPI,
  getColliderAPIWithId,
  getJointAPIWithId,
  getMultibodyJointAPIWithId,
  getRigidBody,
  getRigidBodyAPIWithId,
} from '../RapierState';
import { getStepHooks } from '../RapierVisualGroups';

// p614 R4
/** The one Rapier ray every ray query reuses, made on the first query (Rapier is loaded
 * by then). Rapier reads its origin and dir into raw vectors before a query runs, so a query
 * started from an intersectionsWithRay callback can set it again. */
let scratchRay: Rapier.Ray | undefined;

/** `ray` as the scratch Rapier ray. */
const toRapierRay = (ray: PhysRay) => {
  scratchRay ??= new backend.RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
  const { origin, dir } = scratchRay;
  origin.x = ray.origin.x;
  origin.y = ray.origin.y;
  origin.z = ray.origin.z;
  dir.x = ray.dir.x;
  dir.y = ray.dir.y;
  dir.z = ray.dir.z;
  return scratchRay;
};

/**
 * The world as a {@link WorldAPI} on Rapier's world (`backend.world`). Its async forms run their
 * `*Sync` twins.
 * @internal
 */
export class EngineWorldProxyAPI implements WorldAPI {
  restoringWorld: boolean = false;

  /** The world's API object; createWorld makes one per world, and a restore keeps it. */
  constructor() {}

  // --- Gravity ---
  getGravitySync(): PhysVector {
    return { x: backend.world.gravity.x, y: backend.world.gravity.y, z: backend.world.gravity.z };
  }
  async getGravity(): Promise<PhysVector> {
    return this.getGravitySync();
  }
  setGravity(gravity: PhysVector): void {
    backend.world.gravity = new backend.RAPIER.Vector3(gravity.x, gravity.y, gravity.z);
  }

  // --- Lifecycle ---
  free(): void {
    backend.world.free();
  }

  // --- Snapshots ---
  // RapierWorld.ts' takeSnapshot / restoreSnapshot are the one implementation (p500 D8)
  takeSnapshotSync(): PhysicsSnapshot | undefined {
    return takeSnapshot();
  }
  async takeSnapshot(): Promise<PhysicsSnapshot | undefined> {
    return this.takeSnapshotSync();
  }

  restoreSnapshotSync(snapshot: PhysicsSnapshot, opts?: RestoreSnapshotOpts) {
    return restoreSnapshot(snapshot, opts);
  }
  async restoreSnapshot(
    snapshot: PhysicsSnapshot,
    opts?: RestoreSnapshotOpts
  ): Promise<RestoreSnapshotResult> {
    return this.restoreSnapshotSync(snapshot, opts);
  }

  // --- Stepping & Propagation ---
  // The backend steps on its own event queue: the contract's `eventQueue` isn't read. With the
  // visual groups' hooks, as every step of the world (RapierVisualGroups.ts)
  step(): void {
    const hooks = getStepHooks();
    backend.world.step(backend.eventQueue, hooks);
    drainAndDispatchEvents();
  }

  debugRender(
    filterFlags?: QueryFilterFlags,
    filterPredicate?: (collider: ColliderAPI) => boolean
  ): { vertices: Float32Array; colors: Float32Array } {
    const rapierFilterPredicate = filterPredicate
      ? (collider: Collider) => {
          const colliderAPI = getColliderAPI(collider.handle);
          return colliderAPI ? filterPredicate(colliderAPI) : false;
        }
      : undefined;
    return backend.world.debugRender(filterFlags, rapierFilterPredicate);
  }

  propagateModifiedBodyPositionsToColliders(): void {
    backend.world.propagateModifiedBodyPositionsToColliders();
  }

  // --- Parameters ---
  getTimestepSync(): number {
    return backend.world.timestep;
  }
  async getTimestep(): Promise<number> {
    return this.getTimestepSync();
  }
  setTimestep(dt: number): void {
    backend.world.timestep = dt;
  }

  getLengthUnitSync(): number {
    return backend.world.lengthUnit;
  }
  async getLengthUnit(): Promise<number> {
    return this.getLengthUnitSync();
  }
  setLengthUnit(unitsPerMeter: number): void {
    backend.world.lengthUnit = unitsPerMeter;
  }

  getNumSolverIterationsSync(): number {
    return backend.world.numSolverIterations;
  }
  async getNumSolverIterations(): Promise<number> {
    return this.getNumSolverIterationsSync();
  }
  setNumSolverIterations(niter: number): void {
    backend.world.numSolverIterations = niter;
  }

  getNumInternalPgsIterationsSync(): number {
    return backend.world.numInternalPgsIterations;
  }
  async getNumInternalPgsIterations(): Promise<number> {
    return this.getNumInternalPgsIterationsSync();
  }
  setNumInternalPgsIterations(niter: number): void {
    backend.world.numInternalPgsIterations = niter;
  }

  getMaxCcdSubstepsSync(): number {
    return backend.world.maxCcdSubsteps;
  }
  async getMaxCcdSubsteps(): Promise<number> {
    return this.getMaxCcdSubstepsSync();
  }
  setMaxCcdSubsteps(substeps: number): void {
    backend.world.maxCcdSubsteps = substeps;
  }

  // --- Factories (the create functions of RapierBodies, RapierColliders, RapierJoints and
  // RapierMultibodyJoints) ---
  createRigidBodySync(params: RigidBodyParams): RigidBodyAPI {
    return createRigidBody(params);
  }
  async createRigidBody(params: RigidBodyParams): Promise<RigidBodyAPI> {
    return this.createRigidBodySync(params);
  }

  createColliderSync(params: ColliderParams, parentId?: number): ColliderAPI {
    return createCollider(params, parentId);
  }
  async createCollider(params: ColliderParams, parentId?: number): Promise<ColliderAPI> {
    return this.createColliderSync(params, parentId);
  }

  createJointSync(params: JointParams): JointAPI {
    return createJoint(params);
  }
  async createJoint(params: JointParams): Promise<JointAPI> {
    return this.createJointSync(params);
  }

  createMultibodyJointSync(params: MultibodyJointParams): MultibodyJointAPI {
    return createMultibodyJoint(params);
  }
  async createMultibodyJoint(params: MultibodyJointParams): Promise<MultibodyJointAPI> {
    return this.createMultibodyJointSync(params);
  }

  // --- Retrieval ---
  getRigidBodySync(id: number): RigidBodyAPI | undefined {
    return getRigidBodyAPIWithId(id);
  }
  async getRigidBody(id: number): Promise<RigidBodyAPI | undefined> {
    return this.getRigidBodySync(id);
  }

  getColliderSync(id: number): ColliderAPI | undefined {
    return getColliderAPIWithId(id);
  }
  async getCollider(id: number): Promise<ColliderAPI | undefined> {
    return this.getColliderSync(id);
  }

  getJointSync(id: number): JointAPI | undefined {
    return getJointAPIWithId(id);
  }
  async getJoint(id: number): Promise<JointAPI | undefined> {
    return this.getJointSync(id);
  }

  getMultibodyJointSync(id: number): MultibodyJointAPI | undefined {
    return getMultibodyJointAPIWithId(id);
  }
  async getMultibodyJoint(id: number): Promise<MultibodyJointAPI | undefined> {
    return this.getMultibodyJointSync(id);
  }

  // --- Removal ---
  removeRigidBody(bodyOrId: RigidBodyAPI | number): void {
    const id = typeof bodyOrId === 'number' ? bodyOrId : bodyOrId.id;
    deleteRigidBody(id);
  }

  removeCollider(colliderOrId: ColliderAPI | number, wakeUp: boolean): void {
    const id = typeof colliderOrId === 'number' ? colliderOrId : colliderOrId.id;
    deleteCollider(id, wakeUp);
  }

  removeJoint(jointOrId: JointAPI | number, wakeUp: boolean): void {
    const id = typeof jointOrId === 'number' ? jointOrId : jointOrId.id;
    deleteJoint(id, wakeUp);
  }

  removeMultibodyJoint(jointOrId: MultibodyJointAPI | number, wakeUp: boolean): void {
    const id = typeof jointOrId === 'number' ? jointOrId : jointOrId.id;
    deleteMultibodyJoint(id, wakeUp);
  }

  // --- Queries ---
  // Only the *Sync forms report to the query observer: the async forms delegate to them, so
  // they are counted once. The worker's engine never has an observer (see setQueryObserver).
  castRaySync(
    ray: PhysRay,
    maxToi: number,
    solid: boolean,
    filterFlags?: QueryFilterFlags,
    filterGroups?: InteractionGroupsAPI,
    filterExcludeCollider?: ColliderAPI | number,
    filterExcludeRigidBody?: RigidBodyAPI | number,
    _filterPredicate?: (collider: ColliderAPI) => boolean,
    debug?: RayDebugOpts
  ): RayColliderHitAPI | null {
    const observer = backend.queryObserver;
    const token = observer ? observer.onQuery('CAST_RAY', ray.origin, ray.dir, maxToi, debug) : 0;
    const rapierRay = toRapierRay(ray);
    const hit = backend.world.castRay(
      rapierRay,
      maxToi,
      solid,
      filterFlags,
      filterGroups,
      getCollider(filterExcludeCollider),
      getRigidBody(filterExcludeRigidBody)
    );

    const colliderAPI = hit ? getColliderAPI(hit.collider.handle) : undefined;
    const result =
      hit && colliderAPI ? { collider: colliderAPI, timeOfImpact: hit.timeOfImpact } : null;
    if (observer) observer.onResult(token, result ? result.timeOfImpact : null, result ? 1 : 0);
    return result;
  }
  async castRay(
    ray: PhysRay,
    maxToi: number,
    solid: boolean,
    filterFlags?: QueryFilterFlags,
    filterGroups?: InteractionGroupsAPI,
    filterExcludeCollider?: ColliderAPI | number,
    filterExcludeRigidBody?: RigidBodyAPI | number,
    filterPredicate?: (collider: ColliderAPI) => boolean,
    debug?: RayDebugOpts
  ): Promise<RayColliderHitAPI | null> {
    return this.castRaySync(
      ray,
      maxToi,
      solid,
      filterFlags,
      filterGroups,
      filterExcludeCollider,
      filterExcludeRigidBody,
      filterPredicate,
      debug
    );
  }

  castShapeSync(
    shapePos: PhysVector,
    shapeRot: PhysRotation,
    shapeVel: PhysVector,
    shape: ShapeParams,
    targetDistance: number,
    maxToi: number,
    stopAtPenetration: boolean,
    filterFlags?: QueryFilterFlags,
    filterGroups?: InteractionGroupsAPI,
    filterExcludeCollider?: ColliderAPI | number,
    filterExcludeRigidBody?: RigidBodyAPI | number,
    _filterPredicate?: (collider: ColliderAPI) => boolean,
    debug?: RayDebugOpts
  ): ShapeCastHitAPI | null {
    const observer = backend.queryObserver;
    const token = observer ? observer.onQuery('CAST_SHAPE', shapePos, shapeVel, maxToi, debug) : 0;
    const rapierShape = paramsToShape(shape);
    const hit = backend.world.castShape(
      shapePos,
      shapeRot,
      shapeVel,
      rapierShape,
      targetDistance,
      maxToi,
      stopAtPenetration,
      filterFlags,
      filterGroups,
      getCollider(filterExcludeCollider),
      getRigidBody(filterExcludeRigidBody)
    );

    const colliderAPI = hit ? getColliderAPI(hit.collider.handle) : undefined;
    const result =
      hit && colliderAPI
        ? {
            collider: colliderAPI,
            timeOfImpact: hit.time_of_impact,
            witness1: hit.witness1,
            witness2: hit.witness2,
            normal1: hit.normal1,
            normal2: hit.normal2,
          }
        : null;
    if (observer) observer.onResult(token, result ? result.timeOfImpact : null, result ? 1 : 0);
    return result;
  }
  async castShape(
    shapePos: PhysVector,
    shapeRot: PhysRotation,
    shapeVel: PhysVector,
    shape: ShapeParams,
    targetDistance: number,
    maxToi: number,
    stopAtPenetration: boolean,
    filterFlags?: QueryFilterFlags,
    filterGroups?: InteractionGroupsAPI,
    filterExcludeCollider?: ColliderAPI | number,
    filterExcludeRigidBody?: RigidBodyAPI | number,
    filterPredicate?: (collider: ColliderAPI) => boolean,
    debug?: RayDebugOpts
  ): Promise<ShapeCastHitAPI | null> {
    return this.castShapeSync(
      shapePos,
      shapeRot,
      shapeVel,
      shape,
      targetDistance,
      maxToi,
      stopAtPenetration,
      filterFlags,
      filterGroups,
      filterExcludeCollider,
      filterExcludeRigidBody,
      filterPredicate,
      debug
    );
  }

  castRayAndGetNormalSync(
    ray: PhysRay,
    maxToi: number,
    solid: boolean,
    filterFlags?: QueryFilterFlags,
    filterGroups?: InteractionGroupsAPI,
    filterExcludeCollider?: ColliderAPI | number,
    filterExcludeRigidBody?: RigidBodyAPI | number,
    _filterPredicate?: (collider: ColliderAPI) => boolean,
    debug?: RayDebugOpts
  ): RayColliderIntersectionAPI | null {
    const observer = backend.queryObserver;
    const token = observer
      ? observer.onQuery('CAST_RAY_AND_GET_NORMAL', ray.origin, ray.dir, maxToi, debug)
      : 0;
    const rapierRay = toRapierRay(ray);
    const inter = backend.world.castRayAndGetNormal(
      rapierRay,
      maxToi,
      solid,
      filterFlags,
      filterGroups,
      getCollider(filterExcludeCollider),
      getRigidBody(filterExcludeRigidBody)
    );

    const colliderAPI = inter ? getColliderAPI(inter.collider.handle) : undefined;
    const result =
      inter && colliderAPI
        ? {
            collider: colliderAPI,
            timeOfImpact: inter.timeOfImpact,
            normal: inter.normal,
            featureType: inter.featureType,
            featureId: inter.featureId,
          }
        : null;
    if (observer) observer.onResult(token, result ? result.timeOfImpact : null, result ? 1 : 0);
    return result;
  }
  async castRayAndGetNormal(
    ray: PhysRay,
    maxToi: number,
    solid: boolean,
    filterFlags?: QueryFilterFlags,
    filterGroups?: InteractionGroupsAPI,
    filterExcludeCollider?: ColliderAPI | number,
    filterExcludeRigidBody?: RigidBodyAPI | number,
    filterPredicate?: (collider: ColliderAPI) => boolean,
    debug?: RayDebugOpts
  ): Promise<RayColliderIntersectionAPI | null> {
    return this.castRayAndGetNormalSync(
      ray,
      maxToi,
      solid,
      filterFlags,
      filterGroups,
      filterExcludeCollider,
      filterExcludeRigidBody,
      filterPredicate,
      debug
    );
  }

  // p402 Phase 1
  castRayBatchSync(
    rays: Float32Array,
    count: number,
    out: Float32Array,
    filter?: RayBatchFilter
  ): Float32Array {
    const observer = backend.queryObserver;
    const solid = filter?.solid ?? false;
    const flags = filter?.filterFlags;
    const groups = filter?.filterGroups;
    const rapierRay = (scratchRay ??= new backend.RAPIER.Ray(
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 }
    ));
    const { origin, dir } = rapierRay;
    for (let i = 0; i < count; i++) {
      const r = i * RAY_BATCH_IN_STRIDE;
      origin.x = rays[r];
      origin.y = rays[r + 1];
      origin.z = rays[r + 2];
      dir.x = rays[r + 3];
      dir.y = rays[r + 4];
      dir.z = rays[r + 5];
      const maxToi = rays[r + 6];
      // The observer (debug stats and helpers) sees each ray as a cast of its own
      const token = observer
        ? observer.onQuery('CAST_RAY_AND_GET_NORMAL', origin, dir, maxToi, undefined)
        : 0;
      const inter = backend.world.castRayAndGetNormal(rapierRay, maxToi, solid, flags, groups);
      const colliderAPI = inter ? getColliderAPI(inter.collider.handle) : undefined;
      const o = i * RAY_BATCH_OUT_STRIDE;
      if (inter && colliderAPI) {
        out[o] = inter.timeOfImpact;
        out[o + 1] = inter.normal.x;
        out[o + 2] = inter.normal.y;
        out[o + 3] = inter.normal.z;
        out[o + 4] = colliderAPI.id;
      } else {
        out[o] = -1;
        out[o + 1] = 0;
        out[o + 2] = 0;
        out[o + 3] = 0;
        out[o + 4] = -1;
      }
      if (observer) observer.onResult(token, out[o] >= 0 ? out[o] : null, out[o] >= 0 ? 1 : 0);
    }
    return out;
  }
  async castRayBatch(
    rays: Float32Array,
    count: number,
    filter?: RayBatchFilter
  ): Promise<Float32Array> {
    return this.castRayBatchSync(
      rays,
      count,
      new Float32Array(count * RAY_BATCH_OUT_STRIDE),
      filter
    );
  }

  intersectionsWithRaySync(
    ray: PhysRay,
    maxToi: number,
    solid: boolean,
    callback: (intersect: RayColliderIntersectionAPI) => boolean,
    filterFlags?: QueryFilterFlags,
    filterGroups?: InteractionGroupsAPI,
    filterExcludeCollider?: ColliderAPI | number,
    filterExcludeRigidBody?: RigidBodyAPI | number,
    _filterPredicate?: (collider: ColliderAPI) => boolean,
    debug?: RayDebugOpts
  ): void {
    const observer = backend.queryObserver;
    const token = observer
      ? observer.onQuery('INTERSECTIONS_WITH_RAY', ray.origin, ray.dir, maxToi, debug)
      : 0;
    let hitCount = 0;
    let firstHitToi = Infinity;
    backend.world.intersectionsWithRay(
      toRapierRay(ray),
      maxToi,
      solid,
      (inter) => {
        const colliderAPI = getColliderAPI(inter.collider.handle);
        if (!colliderAPI) return true;
        hitCount++;
        if (inter.timeOfImpact < firstHitToi) firstHitToi = inter.timeOfImpact;
        return callback({
          collider: colliderAPI,
          timeOfImpact: inter.timeOfImpact,
          normal: inter.normal,
          featureType: inter.featureType,
          featureId: inter.featureId,
        });
      },
      filterFlags,
      filterGroups,
      getCollider(filterExcludeCollider),
      getRigidBody(filterExcludeRigidBody)
    );
    if (observer) observer.onResult(token, hitCount ? firstHitToi : null, hitCount);
  }
  async intersectionsWithRay(
    ray: PhysRay,
    maxToi: number,
    solid: boolean,
    callback: (intersect: RayColliderIntersectionAPI) => boolean,
    filterFlags?: QueryFilterFlags,
    filterGroups?: InteractionGroupsAPI,
    filterExcludeCollider?: ColliderAPI | number,
    filterExcludeRigidBody?: RigidBodyAPI | number,
    filterPredicate?: (collider: ColliderAPI) => boolean,
    debug?: RayDebugOpts
  ): Promise<void> {
    this.intersectionsWithRaySync(
      ray,
      maxToi,
      solid,
      callback,
      filterFlags,
      filterGroups,
      filterExcludeCollider,
      filterExcludeRigidBody,
      filterPredicate,
      debug
    );
  }
  // --- Interaction Pairs ---
  contactPairsWithSync(collider1: ColliderAPI | number, f: (collider2: ColliderAPI) => void): void {
    const coll = getCollider(collider1);
    if (!coll) return;
    backend.world.contactPairsWith(coll, (otherColl) => {
      const api = getColliderAPI(otherColl.handle);
      if (api) f(api);
    });
  }
  async contactPairsWith(
    collider1: ColliderAPI | number,
    f: (collider2: ColliderAPI) => void
  ): Promise<void> {
    this.contactPairsWithSync(collider1, f);
  }

  intersectionPairsWithSync(
    collider1: ColliderAPI | number,
    f: (collider2: ColliderAPI) => void
  ): void {
    const coll = getCollider(collider1);
    if (!coll) return;
    backend.world.intersectionPairsWith(coll, (otherColl) => {
      const api = getColliderAPI(otherColl.handle);
      if (api) f(api);
    });
  }
  async intersectionPairsWith(
    collider1: ColliderAPI | number,
    f: (collider2: ColliderAPI) => void
  ): Promise<void> {
    this.intersectionPairsWithSync(collider1, f);
  }

  intersectionPairSync(collider1: ColliderAPI | number, collider2: ColliderAPI | number): boolean {
    const c1 = getCollider(collider1);
    const c2 = getCollider(collider2);
    return c1 && c2 ? backend.world.intersectionPair(c1, c2) : false;
  }
  async intersectionPair(
    collider1: ColliderAPI | number,
    collider2: ColliderAPI | number
  ): Promise<boolean> {
    return this.intersectionPairSync(collider1, collider2);
  }
}
