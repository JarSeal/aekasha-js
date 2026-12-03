import * as THREE from 'three/webgpu';
import { getPhysicsWorld } from '../../../physics/PhysicsState';
import type { RigidBodyAPI } from '../../../physics/types/PhysicsBodyTypes';
import type { PhysVector } from '../../../physics/types/PhysicsCommonTypes';
import { LEVEL_GROUND_NORMAL } from '../../../../kernel/render/ThreeMath';
import { setVec } from './Casts';
import type { DynamicCharacterContext } from './DynamicCharacterData';
import { type FloorUserData, readFloorUserData } from './Floor';
import { turnCharacter } from './Locomotion';

// Moving platforms: a character on one (a floor collider whose body's user data has
// `isMovingPlatform`, eg. the toolkit's MovingPlatform) moves and turns with it, keeping its own
// velocity relative to the platform.

/** Below this (rad/s), a platform's spin doesn't turn the character. */
const PLATFORM_ROTATION_EPSILON = 0.001;

/** What a moving platform keeps in its body's user data next to `isMovingPlatform` (the toolkit's
 * MovingPlatform writes it every step). */
type MovingPlatformUserData = FloorUserData & {
  /** The platform's linear velocity (m/s). */
  velo: PhysVector;
  /** The platform's angular velocity (rad/s); without it, the body's own is read. */
  angVelo?: PhysVector;
  /** How much of the character's own velocity relative to the platform is kept per sub-step
   * without move input (0 sticks, 0.8 slides a bit). */
  friction: number;
};

const _platformPose = new Float64Array(7);
const _r = new THREE.Vector3();
const _omega = new THREE.Vector3();
const _vTan = new THREE.Vector3();
const _currentRelVelo = new THREE.Vector3();

/** Moves the character with the platform `pb` for one sub-step: the floor's velocity under its
 * feet (the platform's plus its spin's), its turn, and the character's own velocity relative to
 * it (decaying by the platform's friction without move input). Updates the body, the velocity
 * scratch and the state's velocities. */
const rideOnPlatform = (
  c: DynamicCharacterContext,
  pb: RigidBodyAPI,
  ud: MovingPlatformUserData,
  dt: number
) => {
  const { state, internal, pose, vels } = c;
  const currentPlatformVelo = internal.currentPlatformVelocity;
  const lastAppliedPlatformVelo = internal.lastAppliedPlatformVelocity;

  // Rapier's angvel() is often 0 for a kinematic body: the platform's own (its user data) comes
  // first, the physics engine's only when it's missing
  const udAngVel = ud.angVelo;
  const physicsAngVel = udAngVel ? null : pb.avel;
  const angVeloX = udAngVel ? udAngVel.x : physicsAngVel!.x;
  const angVeloY = udAngVel ? udAngVel.y : physicsAngVel!.y;
  const angVeloZ = udAngVel ? udAngVel.z : physicsAngVel!.z;

  // The floor's world velocity under the character: the platform's plus its spin's at the
  // character's offset from the platform's center (flat, so a height difference adds no wobble)
  pb.readPoseInto(_platformPose);
  const r = _r.set(pose[0] - _platformPose[0], 0, pose[2] - _platformPose[2]);
  const omega = _omega.set(angVeloX, angVeloY, angVeloZ);
  const vTan = _vTan.crossVectors(omega, r);
  currentPlatformVelo.x = ud.velo.x + vTan.x;
  currentPlatformVelo.y = ud.velo.y + vTan.y;
  currentPlatformVelo.z = ud.velo.z + vTan.z;

  // Turn with the platform through the body, like a turn input: the mesh is synced from the
  // body's rotation
  const hasPlatformRotation = Math.abs(angVeloY) > PLATFORM_ROTATION_EPSILON;
  if (hasPlatformRotation && !state.isTumbling) {
    turnCharacter(c, angVeloY * dt);
  }

  // The character's own velocity relative to the platform: the world velocity less the platform
  // velocity applied last sub-step, turned with the platform's spin. Re-adding the new platform
  // velocity to it (not to the world velocity) keeps the platform's speed from piling up, which
  // used to sling the character off.
  const currentRelVelo = _currentRelVelo.set(
    vels[0] - lastAppliedPlatformVelo.x,
    vels[1] - lastAppliedPlatformVelo.y,
    vels[2] - lastAppliedPlatformVelo.z
  );
  if (hasPlatformRotation) {
    currentRelVelo.applyAxisAngle(LEVEL_GROUND_NORMAL, angVeloY * dt);
  }

  // Without move input the relative horizontal velocity decays by the platform's friction and
  // snaps to 0 when slow: a spinning platform's centrifugal drift never builds up
  if (!state.hasMoveInput && !state.isTumbling) {
    currentRelVelo.x *= ud.friction;
    currentRelVelo.z *= ud.friction;
    if (Math.abs(currentRelVelo.x) < 0.01) currentRelVelo.x = 0;
    if (Math.abs(currentRelVelo.z) < 0.01) currentRelVelo.z = 0;
  }

  const newVelX = currentRelVelo.x + currentPlatformVelo.x;
  const newVelY = currentRelVelo.y + currentPlatformVelo.y;
  const newVelZ = currentRelVelo.z + currentPlatformVelo.z;
  c.body.setLinvel(setVec(newVelX, newVelY, newVelZ), true);
  vels[0] = newVelX;
  vels[1] = newVelY;
  vels[2] = newVelZ;
  lastAppliedPlatformVelo.x = currentPlatformVelo.x;
  lastAppliedPlatformVelo.y = currentPlatformVelo.y;
  lastAppliedPlatformVelo.z = currentPlatformVelo.z;

  const { velocity, relVelocity, angularVelocity } = state;
  velocity.x = newVelX;
  velocity.y = newVelY;
  velocity.z = newVelZ;
  velocity.length = Math.hypot(newVelX, newVelY, newVelZ);
  relVelocity.x = newVelX - currentPlatformVelo.x;
  relVelocity.y = newVelY - currentPlatformVelo.y;
  relVelocity.z = newVelZ - currentPlatformVelo.z;
  relVelocity.length = Math.hypot(relVelocity.x, relVelocity.y, relVelocity.z);
  angularVelocity.x = angVeloX;
  angularVelocity.y = angVeloY;
  angularVelocity.z = angVeloZ;
  angularVelocity.length = Math.hypot(angVeloX, angVeloY, angVeloZ);
};

/** On a moving platform (and controlled), rides the first touching floor body that is one; off
 * it, forgets the platform velocity last applied. Resets this sub-step's floor velocity first. */
export const followMovingPlatform = (
  c: DynamicCharacterContext,
  isControlled: boolean,
  dt: number
) => {
  const { state, internal } = c;
  const currentPlatformVelo = internal.currentPlatformVelocity;
  currentPlatformVelo.x = 0;
  currentPlatformVelo.y = 0;
  currentPlatformVelo.z = 0;

  if (!isControlled || !state.isOnMovingPlatform) {
    const lastAppliedPlatformVelo = internal.lastAppliedPlatformVelocity;
    lastAppliedPlatformVelo.x = 0;
    lastAppliedPlatformVelo.y = 0;
    lastAppliedPlatformVelo.z = 0;
    return;
  }
  const world = getPhysicsWorld();
  const touching = internal.touchingGroundColliders;
  for (let i = 0; i < touching.length; i++) {
    const collider = world.getColliderSync(touching[i]);
    if (!collider) continue;
    const pb = world.getRigidBodySync(collider.parentId ?? -1);
    if (!pb) continue;
    const ud = readFloorUserData(pb);
    if (ud?.isMovingPlatform) {
      // The flag comes with the platform's motion (the toolkit's MovingPlatform writes both)
      rideOnPlatform(c, pb, ud as MovingPlatformUserData, dt);
      break;
    }
  }
};
