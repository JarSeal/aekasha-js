// A tumble's tether (p406 Phase 5, T3): a `VISUAL` ragdoll showing a character's tumble is pulled
// toward where the get-up at the capsule will start, so it lies there when the capsule gets up and
// the get-up has little left to blend. The target (Section 5) is the get-up's pelvis spot: the
// ground under the capsule's centre plus the get-up clip's first frame's pelvis from the clip's end,
// the clip by the side the pelvis faces at the step, turned so the clip's trunk lies along the
// ragdoll's (what `writeStartVisual` gives the get-up at the capsule). At each physics step (the
// runtime's `step`, the step's `dt`), on the ground plane: past the slack, a critically damped
// spring of time constant `time` on the pelvis' distance from its spot and the pelvis' and the
// capsule's velocities' difference, its acceleration capped at `maxAcceleration`, given to every
// body alike (each its mass × the change of speed): a push on the pelvis alone would stretch the
// joints, which a `VISUAL` ragdoll solves at the world's own PGS iterations (1 by default). The
// positions and velocities are read at the step (the step's state on `MAIN_THREAD`, the latched
// snapshot on a worker). It writes only the ragdoll's bodies, which meet no dynamic body (their
// visual group): nothing else steps differently. In the runtime's chunk; every step of a tumble runs
// it, so it allocates nothing but the get-up's spots, once a tumble.
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import { getAnimationInstances } from '../AnimationSystem';
import type { AnimationData } from '../AnimationTypes';
import { getRagdollChestBody, writeGetUpSpots, writeTrunkFrame } from './RagdollGetUp';
import { POSE_FLOATS } from './RagdollStart';
import { GET_UP_SPOT, TETHER, TRUNK_FRAME, type RagdollInstance } from './RagdollTypes';

/** The pelvis' pose (at 0) and the chest's (at `POSE_FLOATS`) read at the step; a body's velocities */
const pose = new Float64Array(POSE_FLOATS * 2);
const velocities = new Float64Array(6);
/** The capsule's ground place and velocity: x, z, vx, vz */
const capsule = new Float64Array(4);
/** The trunk's heading and side (`TRUNK_FRAME`) */
const trunk = new Float64Array(2);
/** The impulse given to each body (reused: a worker's commands copy it at capture) */
const impulse = { x: 0, y: 0, z: 0 };

/** Pulls one tumble's ragdoll toward its get-up's pelvis spot */
const pullTether = (data: AnimationData, ragdoll: RagdollInstance, world: ECSWorld, dt: number) => {
  const tumble = ragdoll.tumble!;
  const tether = tumble.tether!;
  const capsuleBody = world.getRigidBody(tumble.characterEntityId);
  const pelvisBody = world.getRigidBody(ragdoll.bodies[0].entityId);
  if (!capsuleBody || !pelvisBody) return;
  if (!tumble.hasSpots) {
    writeGetUpSpots(data, ragdoll, tumble.spots);
    tumble.hasSpots = true;
  }
  capsuleBody.readPoseInto(pose, 0);
  capsuleBody.readVelocitiesInto(velocities, 0);
  capsule[0] = pose[0];
  capsule[1] = pose[2];
  capsule[2] = velocities[0];
  capsule[3] = velocities[2];
  // The spot: the side's clip pelvis offset turned as the ragdoll lies (no clip: the capsule's centre)
  const chest = getRagdollChestBody(ragdoll.plan);
  const chestBody = chest >= 0 ? world.getRigidBody(ragdoll.bodies[chest].entityId) : undefined;
  pelvisBody.readPoseInto(pose, 0);
  if (chestBody) chestBody.readPoseInto(pose, POSE_FLOATS);
  writeTrunkFrame(ragdoll.plan, pose, !!chestBody, trunk);
  const { spots } = tumble;
  const o = trunk[TRUNK_FRAME.FRONT] === 1 ? GET_UP_SPOT.FRONT : GET_UP_SPOT.BACK;
  if (spots[o] === spots[o]) {
    const yaw = trunk[TRUNK_FRAME.HEADING] - spots[o + 2];
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    capsule[0] += spots[o] * cos + spots[o + 1] * sin;
    capsule[1] += spots[o + 1] * cos - spots[o] * sin;
  }
  pelvisBody.readVelocitiesInto(velocities, 0);
  const dx = capsule[0] - pose[0];
  const dz = capsule[1] - pose[2];
  const distance = Math.sqrt(dx * dx + dz * dz);
  const slack = tether[TETHER.SLACK];
  if (distance <= slack) return;
  // The spring on the distance past the slack, the damper on the velocities' difference
  const omega = 1 / tether[TETHER.TIME];
  const spring = (omega * omega * (distance - slack)) / distance;
  let ax = spring * dx + 2 * omega * (capsule[2] - velocities[0]);
  let az = spring * dz + 2 * omega * (capsule[3] - velocities[2]);
  const length = Math.sqrt(ax * ax + az * az);
  const max = tether[TETHER.MAX_ACCELERATION];
  if (length > max) {
    ax *= max / length;
    az *= max / length;
  }
  // Every body changes by the same velocity: no joint stretched
  const { bodies } = ragdoll.plan;
  for (let b = 0; b < bodies.length; b++) {
    const share = bodies[b].mass * dt;
    const body = world.getRigidBody(ragdoll.bodies[b].entityId);
    if (!body) continue;
    impulse.x = ax * share;
    impulse.y = 0;
    impulse.z = az * share;
    body.applyImpulse(impulse, true);
  }
};

/**
 * At a physics step: each tumble's ragdoll with a tether pulled toward its get-up's pelvis spot (the
 * runtime's `step`).
 * @internal
 */
export const pullRagdollTethers = (world: ECSWorld, dt: number) => {
  const { data } = getAnimationInstances(world);
  for (let i = 0; i < data.length; i++) {
    const ragdoll = data[i].ragdoll;
    if (!ragdoll?.tumble?.tether || ragdoll.phase !== 'ACTIVE') continue;
    pullTether(data[i], ragdoll, world, dt);
  }
};
