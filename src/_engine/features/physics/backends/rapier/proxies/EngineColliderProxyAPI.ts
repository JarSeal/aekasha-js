// The Rapier backend's collider API object.

import type Rapier from '@dimforge/rapier3d-compat';
import type {
  ColliderAPI,
  HeightFieldData,
  InteractionGroupsAPI,
  ShapeType,
} from '../../../types/PhysicsColliderTypes';
import type { PhysRotation, PhysVector } from '../../../types/PhysicsCommonTypes';
import { existsOrThrow } from '../../../../../utils/Assert';
import { fromRapierShapeType } from '../RapierEnums';
import {
  backend,
  getCollider,
  toPlainRotation,
  toPlainVec,
  toRapierCombineRule,
} from '../RapierState';
/**
 * A collider's mass, as last given: a density, a mass, or full mass properties.
 * @internal
 */
export type ColliderMassMode =
  | { density: number }
  | { mass: number }
  | {
      mass: number;
      centerOfMass: PhysVector;
      principalAngularInertia: PhysVector;
      angularInertiaLocalFrame: PhysRotation;
    };

/** The fields Rapier's shape classes carry, each on the shapes that have it: Rapier's JS layer has
 * no common type for them, so the geometry getters read them through this view. */
type RapierShapeFields = {
  radius?: number;
  halfHeight?: number;
  halfExtents?: Rapier.Vector;
  vertices?: Float32Array;
  indices?: Uint32Array;
  normal?: Rapier.Vector;
  borderRadius?: number;
  a?: Rapier.Vector;
  b?: Rapier.Vector;
  c?: Rapier.Vector;
};

/**
 * A collider as a {@link ColliderAPI} on its Rapier collider. Its async forms run their `*Sync`
 * twins.
 * @internal
 */
export class EngineColliderProxyAPI implements ColliderAPI {
  private coll: Rapier.Collider;
  // p352
  /** How its mass was last given, which Rapier can't tell (density() of a collider given a
   * mass is derived): a detached collider (the REMOVED physics tier) comes back with it. */
  massMode: ColliderMassMode = { density: 1 };
  // p352
  /** Its own enabled flag, which Rapier can't tell apart from its body's (isEnabled() is false
   * on a disabled body), for a detached collider to come back with (the REMOVED tier). */
  ownEnabled = true;
  uData: Record<string, unknown> = {};

  isBeingDeleted: boolean = false;
  localPoseVersion = 0;

  /** The proxy of a collider createCollider just made (its Rapier collider found by `id`). */
  constructor(
    /** The collider's running id. */
    public id: number,
    /** The rigid body it's attached to, if any. */
    public parentId?: number,
    userData?: Record<string, unknown>,
    private _visualGroup?: number
  ) {
    if (userData) this.uData = userData;
    // Retrieve the raw Rapier collider using the helper in RapierState.ts
    this.coll = existsOrThrow(
      getCollider(id),
      `Could not find collider in the engineAPI with id: ${id}`
    );
  }

  /** The collider's shape, as the fields its shape class carries. */
  private shapeFields() {
    return this.coll.shape as Rapier.Shape & RapierShapeFields;
  }

  // p500; p352
  /**
   * Points the proxy at its re-created Rapier collider (reattachRigidBody), or at its copy in
   * a restored world.
   * @internal
   */
  _rebind(coll: Rapier.Collider) {
    this.coll = coll;
  }

  // --- Metadata ---
  getUserDataSync() {
    return this.uData;
  }
  async getUserData() {
    return this.getUserDataSync();
  }
  setUserData(userData: Record<string, unknown>, addToExisting?: boolean) {
    this.uData = addToExisting ? { ...this.uData, ...userData } : userData;
  }

  visualGroupSync(): number | undefined {
    return this._visualGroup;
  }

  isValidSync() {
    return this.coll.isValid();
  }
  async isValid() {
    return this.isValidSync();
  }

  // --- Transformation ---
  translationSync(): PhysVector {
    const t = this.coll.translation();
    return { x: t.x, y: t.y, z: t.z };
  }
  async translation() {
    return this.translationSync();
  }

  translationWrtParentSync(): PhysVector | null {
    const t = this.coll.translationWrtParent();
    return t ? { x: t.x, y: t.y, z: t.z } : null;
  }
  async translationWrtParent() {
    return this.translationWrtParentSync();
  }

  rotationSync(): PhysRotation {
    const r = this.coll.rotation();
    return { x: r.x, y: r.y, z: r.z, w: r.w };
  }
  async rotation() {
    return this.rotationSync();
  }

  rotationWrtParentSync(): PhysRotation | null {
    const r = this.coll.rotationWrtParent();
    return r ? { x: r.x, y: r.y, z: r.z, w: r.w } : null;
  }
  async rotationWrtParent() {
    return this.rotationWrtParentSync();
  }

  setTranslation(tra: PhysVector) {
    this.coll.setTranslation(new backend.RAPIER.Vector3(tra.x, tra.y, tra.z));
  }
  setTranslationWrtParent(tra: PhysVector) {
    this.localPoseVersion++;
    this.coll.setTranslationWrtParent(new backend.RAPIER.Vector3(tra.x, tra.y, tra.z));
  }
  setRotation(rot: PhysRotation) {
    this.coll.setRotation(new backend.RAPIER.Quaternion(rot.x, rot.y, rot.z, rot.w));
  }
  setRotationWrtParent(rot: PhysRotation) {
    this.localPoseVersion++;
    this.coll.setRotationWrtParent(new backend.RAPIER.Quaternion(rot.x, rot.y, rot.z, rot.w));
  }

  // --- Physical Properties ---
  isSensorSync() {
    return this.coll.isSensor();
  }
  async isSensor() {
    return this.isSensorSync();
  }
  setSensor(isSensor: boolean) {
    this.coll.setSensor(isSensor);
  }

  isEnabledSync() {
    return this.coll.isEnabled();
  }
  async isEnabled() {
    return this.isEnabledSync();
  }
  setEnabled(enabled: boolean) {
    this.coll.setEnabled(enabled);
    this.ownEnabled = enabled;
  }

  frictionSync() {
    return this.coll.friction();
  }
  async friction() {
    return this.frictionSync();
  }
  setFriction(friction: number) {
    this.coll.setFriction(friction);
  }
  setFrictionCombineRule(rule: 'MAX' | 'MULTIPLY' | 'MIN' | 'AVERAGE') {
    this.coll.setFrictionCombineRule(toRapierCombineRule(rule));
  }

  restitutionSync() {
    return this.coll.restitution();
  }
  async restitution() {
    return this.restitutionSync();
  }
  setRestitution(restitution: number) {
    this.coll.setRestitution(restitution);
  }

  massSync() {
    return this.coll.mass();
  }
  async mass() {
    return this.massSync();
  }

  setMassProperties(
    mass: number,
    centerOfMass: PhysVector,
    principalAngularInertia: PhysVector,
    angularInertiaLocalFrame: PhysRotation
  ): void {
    this.coll.setMassProperties(
      mass,
      new backend.RAPIER.Vector3(centerOfMass.x, centerOfMass.y, centerOfMass.z),
      new backend.RAPIER.Vector3(
        principalAngularInertia.x,
        principalAngularInertia.y,
        principalAngularInertia.z
      ),
      new backend.RAPIER.Quaternion(
        angularInertiaLocalFrame.x,
        angularInertiaLocalFrame.y,
        angularInertiaLocalFrame.z,
        angularInertiaLocalFrame.w
      )
    );
    this.massMode = {
      mass,
      centerOfMass: toPlainVec(centerOfMass),
      principalAngularInertia: toPlainVec(principalAngularInertia),
      angularInertiaLocalFrame: toPlainRotation(angularInertiaLocalFrame),
    };
  }

  densitySync() {
    return this.coll.density();
  }
  async density() {
    return this.densitySync();
  }
  setDensity(density: number) {
    this.coll.setDensity(density);
    this.massMode = { density };
  }
  setMass(mass: number) {
    this.coll.setMass(mass);
    this.massMode = { mass };
  }

  // --- Geometry Details ---
  shapeTypeSync(): ShapeType {
    return fromRapierShapeType(this.coll.shapeType());
  }
  async shapeType() {
    return this.shapeTypeSync();
  }

  radiusSync(): number {
    return this.shapeFields().radius || 0;
  }
  async radius() {
    return this.radiusSync();
  }

  halfHeightSync(): number {
    return this.shapeFields().halfHeight || 0;
  }
  async halfHeight() {
    return this.halfHeightSync();
  }

  halfExtentsSync(): PhysVector {
    const he = this.shapeFields().halfExtents;
    return he ? { x: he.x, y: he.y, z: he.z } : { x: 0, y: 0, z: 0 };
  }
  async halfExtents() {
    return this.halfExtentsSync();
  }

  // --- Geometry (mesh-type shapes) ---
  // Same read-the-live-shape pattern as radiusSync/halfExtentsSync above. Rapier's
  // compat layer caches the JS-side Shape on first access (Collider.shape), so these
  // are plain property reads, not WASM round trips. The typed arrays are the ones the
  // shape itself owns: returned by reference (MAIN_THREAD is zero-copy by design) and
  // documented read-only on ColliderAPI. The worker's COLL_VERTICES/COLL_INDICES/
  // COLL_HEIGHTS handlers copy before transferring, precisely so transferring can't
  // neuter the live shape's buffers.

  verticesSync(): Float32Array | null {
    // The collider's own accessor first: for a ConvexPolyhedron built as a hull of loose points,
    // shape.vertices is the raw input point cloud, while this is the computed hull that
    // indicesSync()'s index buffer actually refers to.
    const colliderVertices = this.coll.vertices();
    if (colliderVertices instanceof Float32Array && colliderVertices.length)
      return colliderVertices;
    const shape = this.shapeFields();
    if (shape?.vertices instanceof Float32Array) return shape.vertices;
    // Segment (a, b) and Triangle/RoundTriangle (a, b, c) are the odd ones out: Rapier's
    // JS layer rebuilds them as separate Vector fields rather than a vertex buffer, even
    // though the WASM side stores them as one. Flatten them so every vertex-based shape
    // answers through this one accessor.
    const points = [shape.a, shape.b, shape.c].filter((p): p is Rapier.Vector => p !== undefined);
    if (!points.length) return null;
    const out = new Float32Array(points.length * 3);
    for (let i = 0; i < points.length; i++) {
      out[i * 3] = points[i].x;
      out[i * 3 + 1] = points[i].y;
      out[i * 3 + 2] = points[i].z;
    }
    return out;
  }
  async vertices() {
    return this.verticesSync();
  }

  indicesSync(): Uint32Array | null {
    // The collider's own accessor first: shape.indices is null for a ConvexPolyhedron built as a
    // hull of loose points (Rapier only computes that index buffer on the collider side).
    const colliderIndices = this.coll.indices();
    if (colliderIndices instanceof Uint32Array) return colliderIndices;
    const i = this.shapeFields().indices;
    return i instanceof Uint32Array ? i : null;
  }
  async indices() {
    return this.indicesSync();
  }

  heightsSync(): HeightFieldData | null {
    const shape = this.coll.shape;
    if (!(shape instanceof backend.RAPIER.Heightfield)) return null;
    const scale = shape.scale;
    return {
      nrows: shape.nrows,
      ncols: shape.ncols,
      heights: shape.heights,
      scale: scale ? { x: scale.x, y: scale.y, z: scale.z } : { x: 1, y: 1, z: 1 },
    };
  }
  async heights() {
    return this.heightsSync();
  }

  normalSync(): PhysVector | null {
    const n = this.shapeFields().normal;
    return n ? { x: n.x, y: n.y, z: n.z } : null;
  }
  async normal() {
    return this.normalSync();
  }

  borderRadiusSync(): number {
    return this.shapeFields().borderRadius || 0;
  }
  async borderRadius() {
    return this.borderRadiusSync();
  }

  // --- Groups ---
  collisionGroupsSync(): InteractionGroupsAPI {
    return this.coll.collisionGroups();
  }
  async collisionGroups() {
    return this.collisionGroupsSync();
  }
  setCollisionGroups(groups: InteractionGroupsAPI) {
    this.coll.setCollisionGroups(groups);
  }

  solverGroupsSync(): InteractionGroupsAPI {
    return this.coll.solverGroups();
  }
  async solverGroups() {
    return this.solverGroupsSync();
  }
  setSolverGroups(groups: InteractionGroupsAPI) {
    this.coll.setSolverGroups(groups);
  }

  // --- Queries ---
  containsPointSync(point: PhysVector): boolean {
    return this.coll.containsPoint(new backend.RAPIER.Vector3(point.x, point.y, point.z));
  }
  async containsPoint(point: PhysVector) {
    return this.containsPointSync(point);
  }
}
