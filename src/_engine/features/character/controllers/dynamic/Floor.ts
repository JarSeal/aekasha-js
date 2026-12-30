import * as THREE from 'three/webgpu';
import { getPhysicsWorld } from '../../../physics/PhysicsState';
import {
  getPhysicsSnapshotStepIndex,
  getPhysicsSubStepIndex,
} from '../../../physics/PhysicsStepping';
import type { RigidBodyAPI } from '../../../physics/types/PhysicsBodyTypes';
import type { ColliderAPI } from '../../../physics/types/PhysicsColliderTypes';
import {
  QueryFilterFlags,
  type RayColliderIntersectionAPI,
} from '../../../physics/types/PhysicsQueryTypes';
import { LEVEL_GROUND_NORMAL } from '../../../../kernel/render/ThreeMath';
import { hasMoveIntent } from '../../CharacterIntent';
import { pushCharacterStepEvent } from '../../CharacterStepEvents';
import {
  castPos,
  copyVec,
  floorRay,
  isWorkerTarget,
  rayDown,
  recordCastShot,
  resolveCastRecord,
  setVec,
} from './Casts';
import type { DynamicCharacterContext } from './DynamicCharacterData';
import { isRisingInJump } from './Jump';

// The ground: the floor sensor (grounded, stairs, moving platforms, landing, tumbling on a hard
// landing), the floor ray (the ground normal and whether it's walkable) and falling.

const _groundDot = new THREE.Vector3();

/** A floor ray's result, resolved at `step`: its record, the ground normal and whether the ground
 * is walkable. A miss (high in the air, over a drop) keeps the last ground's normal and
 * walkability, so the air control never pushes uphill on a slope the character just left. */
const applyFloorHit = (
  c: DynamicCharacterContext,
  hit: RayColliderIntersectionAPI | null,
  step: number
) => {
  const { record, shot } = c.floor.cast;
  const { state } = c;
  resolveCastRecord(record, shot, hit ? hit.timeOfImpact : -1, step);
  if (!hit) return;
  const { origin, dir, point } = record;
  point.x = origin.x + dir.x * hit.timeOfImpact;
  point.y = origin.y + dir.y * hit.timeOfImpact;
  point.z = origin.z + dir.z * hit.timeOfImpact;
  copyVec(record.normal, hit.normal);
  const groundNormal = state.groundNormal;
  groundNormal.x = hit.normal.x;
  groundNormal.y = hit.normal.y;
  groundNormal.z = hit.normal.z;
  const groundDot = _groundDot
    .set(groundNormal.x, groundNormal.y, groundNormal.z)
    .dot(LEVEL_GROUND_NORMAL);
  state.groundIsWalkable = groundDot > c.internal.maxWalkableAngleCos;
};

/** Casts the floor ray straight down from the body's center and updates the ground normal and
 * whether the ground is walkable (synchronous on MAIN_THREAD, async in WORKER_THREAD mode: see
 * `Wall.ts`' wall cast). Reads the tick's pose scratch. */
export const refreshFloorNormal = (c: DynamicCharacterContext) => {
  const cast = c.floor.cast;
  if (cast.inFlight) return;
  const { state, pose } = c;
  castPos.x = pose[0];
  castPos.y = pose[1];
  castPos.z = pose[2];
  // A leaning crouch (a body plan's crouch pose) keeps the body's center and its support where they
  // are standing; only a crouch collider swapped in shortens the body
  const probes =
    state.isCrouching && !c.bodyPlan.getCrouchPose ? c.dims.crouching : c.dims.standing;
  recordCastShot(cast.shot, castPos, rayDown, probes.floorRayLength, state.isCrouching);
  const world = getPhysicsWorld();
  if (!isWorkerTarget()) {
    applyFloorHit(
      c,
      world.castRayAndGetNormalSync(
        floorRay,
        probes.floorRayLength,
        false,
        QueryFilterFlags.EXCLUDE_SENSORS,
        c.collisionGroups,
        undefined,
        c.body,
        undefined,
        cast.debug
      ),
      getPhysicsSubStepIndex()
    );
    return;
  }
  cast.inFlight = true;
  world
    .castRayAndGetNormal(
      floorRay,
      probes.floorRayLength,
      false,
      QueryFilterFlags.EXCLUDE_SENSORS,
      c.collisionGroups,
      undefined,
      c.body,
      undefined,
      cast.debug
    )
    .then((hit) => {
      cast.inFlight = false;
      applyFloorHit(c, hit, getPhysicsSnapshotStepIndex());
    })
    .catch(() => {
      cast.inFlight = false;
    });
};

/** A landing the floor sensor recorded: with move input, it keeps the horizontal speed and drops
 * the vertical, unless the character is still rising in a jump (the sensor brushing an edge on the
 * way up never cuts the jump). Right after the tick reads the body, before the jump phase ends. */
export const applyPendingLanding = (c: DynamicCharacterContext) => {
  const { internal, vels } = c;
  if (!internal.pendingLanding) return;
  internal.pendingLanding = false;
  if (isRisingInJump(c)) return;
  if (c.config.keepMovingAfterJumpThreshold < vels[1]) {
    vels[1] = 0;
    c.body.setLinvel(setVec(vels[0], 0, vels[2]), true);
  }
};

/** A touch-down the floor sensor recorded, as a `LAND` step event: only from the air states the
 * last tick left (`JUMP`, `FALL`), so not a stair step down shorter than `fallStateDelay` (which
 * keeps the grounded state) nor a character made on the ground (its sensor reports the touch
 * after the first step), and not while it's still rising in a jump (an edge brushed on the way
 * up). Right after `applyPendingLanding`. */
export const pushPendingLandEvent = (c: DynamicCharacterContext, step: number) => {
  const { state, internal } = c;
  if (!internal.pendingLandEvent) return;
  internal.pendingLandEvent = false;
  const fromAir = state.locomotionState === 'JUMP' || state.locomotionState === 'FALL';
  if (!fromAir || isRisingInJump(c)) return;
  pushCharacterStepEvent(
    state.events,
    'LAND',
    step,
    internal.pendingLandSpeed,
    state.locomotionState
  );
};

/** `isFalling`: off the ground for longer than `isFallingThreshold`, counted from the step the
 * character left it. Leaving ground too steep to walk (the floor ray's last hit, from before it
 * left) uses up the grace jump. */
export const updateFalling = (c: DynamicCharacterContext, step: number, stepMs: number) => {
  const { state, internal } = c;
  if (state.isGrounded) {
    internal.isFallingStartStep = -1;
    internal.graceJumpUsed = false;
    state.isFalling = false;
  } else if (internal.isFallingStartStep < 0) {
    internal.isFallingStartStep = step;
    if (!state.groundIsWalkable && !state.isOnStairs) internal.graceJumpUsed = true;
  } else if ((step - internal.isFallingStartStep) * stepMs > c.config.isFallingThreshold) {
    state.isFalling = true;
  }
};

/** What the controller reads from a floor body's user data: the flags a scene or the toolkit sets
 * on a body for the character standing on it. */
export type FloorUserData = {
  /** Stairs (eg. a ramp collider over the steps): `isOnStairs`, no sliding on them. */
  isStairs?: boolean;
  /** A moving platform (the toolkit's `createMovingPlatform`): the character rides it, and the body
   * keeps the platform's motion next to the flag (`Platform.ts`). */
  isMovingPlatform?: boolean;
  /** A trampoline: a jump off it is `jumpMultiplier` times as fast (> 1 jumps higher; the largest of
   * the floors under the character counts). Landing on it without jumping bounces by its
   * collider's restitution alone. */
  jumpMultiplier?: number;
};

/** The user data of `body` (a floor body: under the floor sensor or touching it), or undefined
 * without a body. Synchronous on every target (the worker's proxy keeps its own copy). */
export const readFloorUserData = (body: RigidBodyAPI | undefined): FloorUserData | undefined =>
  body?.getUserDataSync() as FloorUserData | undefined;

/** The floor sensor started touching `otherColliderId`: grounded, and a hard landing starts
 * tumbling (which leaves the stairs and platform flags as they were); else a landing with move
 * input is recorded, and the body's stairs and platform flags apply. */
const onFloorTouchStart = (
  c: DynamicCharacterContext,
  otherColliderId: number,
  userData: FloorUserData | undefined
) => {
  const { state, config, internal } = c;
  internal.touchingGroundColliders.push(otherColliderId);
  internal.touchingGroundJumpMultipliers.push(userData?.jumpMultiplier ?? 1);
  state.isGrounded = true;

  // A touch-down, whatever follows (a tumble, keeping the move): its speed is the last tick's,
  // before the contact took it
  if (!internal.lastIsGroundedState) {
    internal.pendingLandEvent = true;
    internal.pendingLandSpeed = state.velocity.y;
  }

  // In PHYSICS_ONLY mode physics alone moves the body: no tumble or landing of the controller's
  const isControlled = c.appliedControlMode === 'CONTROLLED';
  if (
    isControlled &&
    state.relVelocity.length > config.tumblingGroundSpeedThreshold &&
    !internal.lastIsGroundedState
  ) {
    internal.pendingTumble = true;
    return;
  }

  // Collision events run before the tick, so this sub-step's move input is still only in the
  // intent
  if (
    isControlled &&
    !state.isFalling &&
    !internal.lastIsGroundedState &&
    (state.hasMoveInput || hasMoveIntent(c.intent))
  ) {
    internal.pendingLanding = true;
  }
  internal.lastIsGroundedState = state.isGrounded;
  if (userData?.isStairs) state.isOnStairs = true;
  if (userData?.isMovingPlatform) state.isOnMovingPlatform = true;
};

/** The floor sensor stopped touching `otherColliderId`: not grounded once it touches nothing, and
 * off the stairs or the platform when that body was one. */
const onFloorTouchEnd = (
  c: DynamicCharacterContext,
  otherColliderId: number,
  userData: FloorUserData | undefined
) => {
  const { state, internal } = c;
  const index = internal.touchingGroundColliders.indexOf(otherColliderId);
  if (index !== -1) {
    internal.touchingGroundColliders.splice(index, 1);
    internal.touchingGroundJumpMultipliers.splice(index, 1);
  }
  if (internal.touchingGroundColliders.length === 0) state.isGrounded = false;
  internal.lastIsGroundedState = state.isGrounded;
  if (userData?.isStairs) state.isOnStairs = false;
  if (userData?.isMovingPlatform) state.isOnMovingPlatform = false;
};

/** The floor sensor's collision handler: grounded, stairs and moving platform state, landing, and
 * tumbling on a hard landing. Runs at the sub-step's start (the events' flush): the landing and
 * the tumbling are recorded for the tick, which applies them first. */
export const createFloorSensorHandler =
  (c: DynamicCharacterContext) =>
  (collider1: ColliderAPI, collider2: ColliderAPI, started: boolean) => {
    // The sensor's own collisionEventFn only fires for pairs that include it
    const otherCollider = collider1.parentId === c.bodyId ? collider2 : collider1;
    const userData = readFloorUserData(
      getPhysicsWorld().getRigidBodySync(otherCollider.parentId ?? -1)
    );
    if (started) onFloorTouchStart(c, otherCollider.id, userData);
    else onFloorTouchEnd(c, otherCollider.id, userData);
  };
