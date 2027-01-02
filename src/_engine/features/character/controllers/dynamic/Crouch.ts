import * as THREE from 'three/webgpu';
import { WALL_CAST_STEP_CLEARANCE } from '../../CharacterBodyPlans';
import type { CharacterCrouchPose } from '../../CharacterTypes';
import { getPhysicsWorld } from '../../../physics/PhysicsState';
import type { ColliderAPI } from '../../../physics/types/PhysicsColliderTypes';
import type { PhysVector } from '../../../physics/types/PhysicsCommonTypes';
import { QueryFilterFlags } from '../../../physics/types/PhysicsQueryTypes';
import { castPos, isWorkerTarget, setRot, setVec } from './Casts';
import type { DynamicCharacterContext } from './DynamicCharacterData';

// Crouching: `crouchBlend` moves toward the intent's `crouch` over `crouchTransitionTime`, and the
// body plan's crouch pose turns the solid collider (MAIN) about its pivot (the humanoid capsule
// leans forward), the wall sensor with it, keeping its rest offset from MAIN upright (its lift off
// the floor). A body plan without a crouch pose swaps MAIN for its CROUCH collider at once.
// Standing up waits until the standing capsule fits (`isCrouchBlocked`).

/** A blend this close to its target is at it (the per-step amounts don't add up exactly). */
const BLEND_EPSILON = 1e-6;
/** How much (m) narrower and lower than the standing capsule the stand-up check is: a wall or a
 * ceiling the body only touches doesn't keep it crouched. */
const STAND_UP_MARGIN = 0.02;
/** How far (m) up the stand-up check is cast: Rapier (0.21.0) reports no hit for a shape cast
 * whose max time of impact is 0, even when it starts overlapping something, while any length
 * reports that overlap at time of impact 0. */
const STAND_UP_CAST_DISTANCE = 1e-4;

const _standUpShape = { type: 'CAPSULE' as const, halfHeight: 0, radius: 0 };
const _bodyRotation = { x: 0, y: 0, z: 0, w: 1 };
const _up = { x: 0, y: 1, z: 0 };

const _pose: CharacterCrouchPose = {
  pivot: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  translation: { x: 0, y: 0, z: 0 },
};
const _rotation = new THREE.Quaternion();
const _offset = new THREE.Vector3();

/** Swaps the standing (MAIN) and crouching (CROUCH) colliders. */
const setCrouching = (c: DynamicCharacterContext, crouch: ColliderAPI, isCrouching: boolean) => {
  c.state.isCrouching = isCrouching;
  c.state.crouchBlend = isCrouching ? 1 : 0;
  (isCrouching ? c.mainCollider : crouch).setEnabled(false);
  (isCrouching ? crouch : c.mainCollider).setEnabled(true);
};

/** Places a collider at rest at `rest` (body space) by the crouch pose `_pose`: the point `anchor`
 * turns about the pivot, and the collider keeps its rest offset from it unturned (`rest` itself
 * for MAIN; MAIN's rest for the wall sensor, so its lift stays vertical: turned with the lean, it
 * would point sideways and the sensor would touch the floor). */
const poseCollider = (collider: ColliderAPI, rest: PhysVector, anchor: PhysVector) => {
  const { pivot, rotation, translation: m } = _pose;
  _rotation.set(rotation.x, rotation.y, rotation.z, rotation.w);
  _offset
    .set(anchor.x - pivot.x, anchor.y - pivot.y, anchor.z - pivot.z)
    .applyQuaternion(_rotation);
  collider.setTranslationWrtParent(
    setVec(
      pivot.x + _offset.x + m.x + rest.x - anchor.x,
      pivot.y + _offset.y + m.y + rest.y - anchor.y,
      pivot.z + _offset.z + m.z + rest.z - anchor.z
    )
  );
  collider.setRotationWrtParent(setRot(rotation.x, rotation.y, rotation.z, rotation.w));
};

/**
 * Whether the standing capsule (`MAIN` at rest, from the step clearance above its bottom to its
 * top, `STAND_UP_MARGIN` narrower and lower) overlaps anything but the character: a shape cast
 * a hair upward that stops at a penetration, from the tick's pose scratch. Synchronous on MAIN_THREAD; in the worker targets
 * an async cast is fired again once the last one resolved, and its latest result is used (a step
 * or more late, as the wall cast's). Fits when `MAIN` isn't a capsule (nothing to check).
 */
const isStandUpBlocked = (c: DynamicCharacterContext) => {
  const capsule = c.mainCapsule;
  if (!capsule) return false;
  const { pose, standUp } = c;
  if (isWorkerTarget() && standUp.inFlight) return standUp.isBlocked;
  const rest = c.restTranslations.main;
  const radius = Math.max(0.01, capsule.radius - STAND_UP_MARGIN);
  const bottomY = rest.y - capsule.halfHeight - capsule.radius + WALL_CAST_STEP_CLEARANCE;
  const topY = rest.y + capsule.halfHeight + capsule.radius - STAND_UP_MARGIN;
  _standUpShape.radius = radius;
  _standUpShape.halfHeight = Math.max(0.01, (topY - bottomY) / 2 - radius);
  // Body space to the world: the body's rotation (its yaw), then its position
  _rotation.set(pose[3], pose[4], pose[5], pose[6]);
  _offset.set(rest.x, (bottomY + topY) / 2, rest.z).applyQuaternion(_rotation);
  castPos.x = pose[0] + _offset.x;
  castPos.y = pose[1] + _offset.y;
  castPos.z = pose[2] + _offset.z;
  _bodyRotation.x = pose[3];
  _bodyRotation.y = pose[4];
  _bodyRotation.z = pose[5];
  _bodyRotation.w = pose[6];
  const world = getPhysicsWorld();
  if (!isWorkerTarget()) {
    const hit = world.castShapeSync(
      castPos,
      _bodyRotation,
      _up,
      _standUpShape,
      0,
      STAND_UP_CAST_DISTANCE, // About only what overlaps it where it is
      true, // Stop at penetration
      QueryFilterFlags.EXCLUDE_SENSORS,
      c.collisionGroups, // What the body touches
      undefined,
      c.body // Not the character itself
    );
    standUp.isBlocked = hit !== null;
    return standUp.isBlocked;
  }
  standUp.inFlight = true;
  world
    .castShape(
      castPos,
      _bodyRotation,
      _up,
      _standUpShape,
      0,
      STAND_UP_CAST_DISTANCE,
      true,
      QueryFilterFlags.EXCLUDE_SENSORS,
      c.collisionGroups,
      undefined,
      c.body
    )
    .then((hit) => {
      standUp.inFlight = false;
      standUp.isBlocked = hit !== null;
    })
    .catch(() => {
      standUp.inFlight = false;
    });
  return standUp.isBlocked;
};

/**
 * Moves `crouchBlend` one step toward the intent's `crouch` and poses the colliders when it
 * changed. Letting go of crouch stands up only while the standing capsule fits: blocked
 * (`isCrouchBlocked`), the character crouches back down and waits. Only while the controller moves
 * the body and takes its input: in the other control modes (`HELD` too) the pose holds.
 */
export const updateCrouch = (
  c: DynamicCharacterContext,
  wantsCrouch: boolean,
  isControlled: boolean,
  stepMs: number
) => {
  if (!isControlled) return;
  const { state, config, bodyPlan } = c;
  const isStandingUp = !wantsCrouch && (state.isCrouching || state.crouchBlend > 0);
  state.isCrouchBlocked = isStandingUp && isStandUpBlocked(c);
  const keepsCrouch = wantsCrouch || state.isCrouchBlocked;
  if (!bodyPlan.getCrouchPose) {
    if (c.crouchCollider && keepsCrouch !== state.isCrouching) {
      setCrouching(c, c.crouchCollider, keepsCrouch);
    }
    return;
  }
  const target = keepsCrouch ? 1 : 0;
  const prevBlend = state.crouchBlend;
  if (prevBlend !== target) {
    const delta =
      config.crouchTransitionTime > 0
        ? stepMs / config.crouchTransitionTime
        : Number.POSITIVE_INFINITY;
    let blend =
      target > prevBlend
        ? Math.min(target, prevBlend + delta)
        : Math.max(target, prevBlend - delta);
    if (Math.abs(target - blend) < BLEND_EPSILON) blend = target;
    state.crouchBlend = blend;
    bodyPlan.getCrouchPose(c.dims, blend, _pose);
    const { main, wallSensor } = c.restTranslations;
    poseCollider(c.mainCollider, main, main);
    poseCollider(c.wallSensorCollider, wallSensor, main);
  }
  state.isCrouching = keepsCrouch || state.crouchBlend > 0;
};
