import * as THREE from 'three/webgpu';
import { getPhysicsWorld } from '../../../physics/PhysicsState';
import {
  getPhysicsSnapshotStepIndex,
  getPhysicsSubStepIndex,
} from '../../../physics/PhysicsStepping';
import { RigidBodyTypeAPI } from '../../../physics/types/PhysicsBodyTypes';
import type { ColliderAPI } from '../../../physics/types/PhysicsColliderTypes';
import { QueryFilterFlags, type ShapeCastHitAPI } from '../../../physics/types/PhysicsQueryTypes';
import { WALL_CAST_STEP_CLEARANCE } from '../../CharacterBodyPlans';
import type { CharacterCrouchPose } from '../../CharacterTypes';
import {
  castDir,
  castPos,
  castRot,
  copyVec,
  getCastBottomY,
  isWorkerTarget,
  recordCastShape,
  recordCastShot,
  resolveCastRecord,
} from './Casts';
import type { DynamicCharacterContext } from './DynamicCharacterData';

// Walls: the wall sensor (isNearWall, tumbling on a hard hit), the wall shape-cast along the move,
// and the slide along the wall it finds.

/** A wall cast hit this close (m) above the cast's bottom is the top edge of a ledge or a step under
 * the cast, not a wall. */
const LEDGE_EDGE_TOLERANCE = 0.01;

const _moveDir = new THREE.Vector3();
const _flatNormal = new THREE.Vector3();
const _wallCastShape: { type: 'CYLINDER' | 'CAPSULE'; halfHeight: number; radius: number } = {
  type: 'CYLINDER',
  halfHeight: 0,
  radius: 0,
};
const _crouchPose: CharacterCrouchPose = {
  pivot: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  translation: { x: 0, y: 0, z: 0 },
};
const _poseQuat = new THREE.Quaternion();
const _castQuat = new THREE.Quaternion();
const _axisBottom = new THREE.Vector3();
const _axisTop = new THREE.Vector3();
const _castCenter = new THREE.Vector3();
/** The posed cast's world rotation (a plain object: see `Casts.ts`' `setRot`). */
const _castRotation = { x: 0, y: 0, z: 0, w: 1 };

/** A wall cast's result, resolved at `step`: its record and the context's wall hit. */
const applyWallHit = (c: DynamicCharacterContext, hit: ShapeCastHitAPI | null, step: number) => {
  const { record, shot } = c.wall.cast;
  const wallHit = c.wall.hit;
  resolveCastRecord(record, shot, hit ? hit.timeOfImpact : -1, step);
  if (hit) {
    // Both on the hit collider, in world space
    copyVec(record.point, hit.witness1);
    copyVec(record.normal, hit.normal1);
  }
  // The cast starts a step clearance above the capsule's bottom: a hit at its bottom edge is a
  // ledge to step or land on. A slope too steep to walk is a wall whatever `wallNormalMaxY` is.
  const castBottomY = getCastBottomY(record);
  const wallMaxY = Math.max(c.config.wallNormalMaxY, c.internal.maxWalkableAngleCos);
  if (
    !hit ||
    Math.abs(hit.normal1.y) > wallMaxY ||
    hit.witness1.y < castBottomY + LEDGE_EDGE_TOLERANCE
  ) {
    wallHit.isValid = false;
    return;
  }
  wallHit.isValid = true;
  wallHit.normal.set(hit.normal1.x, hit.normal1.y, hit.normal1.z);
  wallHit.distance = hit.timeOfImpact;
};

/** Poses a body-space point at rest by the crouch pose `_crouchPose` (`_poseQuat` set), in place. */
const posePoint = (v: THREE.Vector3) => {
  const { pivot, translation: m } = _crouchPose;
  v.set(v.x - pivot.x, v.y - pivot.y, v.z - pivot.z).applyQuaternion(_poseQuat);
  return v.set(v.x + pivot.x + m.x, v.y + pivot.y + m.y, v.z + pivot.z + m.z);
};

/**
 * The wall cast leaning with the crouch pose: `MAIN`'s capsule axis (at rest along Y) posed,
 * trimmed from below so the cast's lowest point stays the step clearance above the standing
 * capsule's bottom (at full lean only the top's end is left), as wide as `radius`. Sets `castPos`,
 * the shape and `_castRotation` from the body's pose scratch. False without a pose to follow (no
 * crouch pose, not a capsule, or upright): the upright cylinder then.
 */
const setPosedWallCast = (c: DynamicCharacterContext, radius: number): boolean => {
  const { bodyPlan, mainCapsule, state, pose } = c;
  if (!bodyPlan.getCrouchPose || !mainCapsule || state.crouchBlend <= 0) return false;
  const { rotation } = bodyPlan.getCrouchPose(c.dims, state.crouchBlend, _crouchPose);
  _poseQuat.set(rotation.x, rotation.y, rotation.z, rotation.w);
  const rest = c.restTranslations.main;
  const halfHeight = mainCapsule.halfHeight;
  posePoint(_axisBottom.set(rest.x, rest.y - halfHeight, rest.z));
  posePoint(_axisTop.set(rest.x, rest.y + halfHeight, rest.z));
  // The cast's lowest point (its bottom cap's) the clearance above the standing capsule's bottom
  const minAxisY = rest.y - halfHeight - mainCapsule.radius + WALL_CAST_STEP_CLEARANCE + radius;
  if (_axisTop.y <= minAxisY) _axisBottom.copy(_axisTop);
  else if (_axisBottom.y < minAxisY) {
    _axisBottom.lerp(_axisTop, (minAxisY - _axisBottom.y) / (_axisTop.y - _axisBottom.y));
  }
  _wallCastShape.type = 'CAPSULE';
  _wallCastShape.halfHeight = Math.max(0.01, _axisBottom.distanceTo(_axisTop) / 2);
  _wallCastShape.radius = radius;
  // Into the world: the body's rotation (its yaw), then its position
  _castQuat.set(pose[3], pose[4], pose[5], pose[6]);
  _castCenter.addVectors(_axisBottom, _axisTop).multiplyScalar(0.5).applyQuaternion(_castQuat);
  castPos.x = pose[0] + _castCenter.x;
  castPos.y = pose[1] + _castCenter.y;
  castPos.z = pose[2] + _castCenter.z;
  _castQuat.multiply(_poseQuat);
  _castRotation.x = _castQuat.x;
  _castRotation.y = _castQuat.y;
  _castRotation.z = _castQuat.z;
  _castRotation.w = _castQuat.w;
  return true;
};

// p428
/**
 * Casts the wall probe along `vel`'s horizontal part (the move the tick is about to write: a
 * character a wall has stopped has about no body velocity, but its move still points into the
 * wall) and updates the wall hit. On MAIN_THREAD the cast is synchronous, so the tick uses the
 * result of its own step: the same on every run, whatever the frame timing. The sync casts throw
 * in WORKER_THREAD mode (spatial queries need the live physics world, which lives off-thread
 * there), so there an async cast is fired again once the previous one resolved, and the latest
 * resolved result is used meanwhile: a frame or so late, depending on the frame timing, so the
 * worker targets aren't deterministic. Reads the tick's pose scratch.
 */
const refreshWallHit = (c: DynamicCharacterContext, vel: THREE.Vector3) => {
  const cast = c.wall.cast;
  if (cast.inFlight) return;
  const { state, config, pose } = c;
  _moveDir.set(vel.x, 0, vel.z);
  // No horizontal move, no wall to slide along (nor a direction to cast in)
  if (_moveDir.lengthSq() < 0.001) {
    c.wall.hit.isValid = false;
    return;
  }
  _moveDir.normalize();
  castDir.x = _moveDir.x;
  castDir.y = 0;
  castDir.z = _moveDir.z;

  // The body plan's creation-time sizes (geometry can't be queried off the active collider
  // synchronously in WORKER_THREAD mode): the posed capsule leaning with the crouch, else the
  // stance's upright cylinder (a body plan without a crouch pose has a crouch stance)
  const isPosed = setPosedWallCast(c, c.dims.standing.wallCastRadius);
  const rot = isPosed ? _castRotation : castRot;
  if (!isPosed) {
    const probes = state.isCrouching ? c.dims.crouching : c.dims.standing;
    castPos.x = pose[0];
    castPos.y = pose[1] + probes.wallCastOffsetY;
    castPos.z = pose[2];
    _wallCastShape.type = 'CYLINDER';
    _wallCastShape.halfHeight = probes.wallCastHalfHeight;
    _wallCastShape.radius = probes.wallCastRadius;
  }

  recordCastShot(cast.shot, castPos, castDir, config.wallCastDistance, state.isCrouching);
  recordCastShape(
    cast.shot,
    _wallCastShape.type,
    _wallCastShape.halfHeight,
    _wallCastShape.radius,
    rot
  );
  const world = getPhysicsWorld();
  if (!isWorkerTarget()) {
    applyWallHit(
      c,
      world.castShapeSync(
        castPos,
        rot,
        castDir,
        _wallCastShape,
        0.0,
        config.wallCastDistance,
        true, // Stop at penetration
        QueryFilterFlags.EXCLUDE_SENSORS,
        c.collisionGroups, // What the body touches
        undefined,
        c.body, // Not the character itself
        undefined,
        cast.debug
      ),
      getPhysicsSubStepIndex()
    );
    return;
  }
  cast.inFlight = true;
  world
    .castShape(
      castPos,
      rot,
      castDir,
      _wallCastShape,
      0.0,
      config.wallCastDistance,
      true, // Stop at penetration
      QueryFilterFlags.EXCLUDE_SENSORS,
      c.collisionGroups, // What the body touches
      undefined,
      c.body, // Not the character itself
      undefined,
      cast.debug
    )
    .then((hit) => {
      cast.inFlight = false;
      applyWallHit(c, hit, getPhysicsSnapshotStepIndex());
    })
    .catch(() => {
      cast.inFlight = false;
    });
};

/** Casts the wall probe along the move `vel` and, when the move pushes into a wall this step
 * reaches (`dt` long), slides along it instead (with a micro-push away from it). Not gated on the
 * wall sensor, which is lifted off the floor and so misses steep faces the capsule's rounded bottom
 * touches. Leaves `vel.y` alone, so gravity and jumping work. */
export const slideAlongWall = (c: DynamicCharacterContext, vel: THREE.Vector3, dt: number) => {
  refreshWallHit(c, vel);
  const wallHit = c.wall.hit;
  // A wall further than this step's move reaches is left for a later step
  if (!wallHit.isValid || wallHit.distance > Math.hypot(vel.x, vel.z) * dt) return;

  // The wall's normal flattened: a leaning wall never pushes the character up or holds it in the
  // air
  const rawNormal = wallHit.normal;
  const flatNormal = _flatNormal.set(rawNormal.x, 0, rawNormal.z).normalize();

  // The move about to be written (not the body's velocity before it), horizontally; only a move
  // into the wall slides
  const dot = vel.x * flatNormal.x + vel.z * flatNormal.z;
  if (dot >= 0) return;

  // The part into the wall goes, plus a push of `wallMicroPush` away from it: the contact breaks
  // for the next step, so its friction can't fight gravity and hold the character up
  vel.x = vel.x - dot * flatNormal.x + flatNormal.x * c.config.wallMicroPush;
  vel.z = vel.z - dot * flatNormal.z + flatNormal.z * c.config.wallMicroPush;
};

/** The wall sensor's collision handler: counts the touching non-dynamic bodies (isNearWall), and a
 * fast enough hit starts tumbling on the next tick. Runs at the sub-step's start (the events'
 * flush), so it records and never writes the body. */
export const createWallSensorHandler =
  (c: DynamicCharacterContext) =>
  (collider1: ColliderAPI, collider2: ColliderAPI, started: boolean) => {
    const { state, config, internal } = c;
    // The sensor's own collisionEventFn only fires for pairs that include it
    const otherCollider = collider1.parentId === c.bodyId ? collider2 : collider1;

    if (started) {
      const otherBody = getPhysicsWorld().getRigidBodySync(otherCollider.parentId ?? -1);
      if (!otherBody) return;
      // Synchronous on every target (the worker's proxy keeps its body's type)
      if (otherBody.bodyTypeSync() !== RigidBodyTypeAPI.Dynamic) {
        internal.touchingWallColliders.push(otherCollider.id);
        state.isNearWall = true;
      }
      // The horizontal speed only: a landing is vertical, and Rapier (0.21.0) reports the sensor
      // touching the floor on a hard one, a few cm before it does
      if (
        c.appliedControlMode === 'CONTROLLED' &&
        Math.hypot(state.relVelocity.x, state.relVelocity.z) > config.tumblingWallSpeedThreshold
      ) {
        internal.pendingTumble = true;
      }
      return;
    }
    const indexToRemove = internal.touchingWallColliders.indexOf(otherCollider.id);
    if (indexToRemove !== -1) {
      internal.touchingWallColliders.splice(indexToRemove, 1);
    }
    if (!internal.touchingWallColliders.length) state.isNearWall = false;
  };
