// A ragdoll's get-up on a character (p406 Phase 4, H4): at the stop, the side it lies on, the
// get-up clip that side plays, and the capsule's place: where that clip ends, turned and moved so
// its first frame lies on the ragdoll (its pelvis on the ragdoll's on the ground, its trunk along
// the ragdoll's), on the floor the ragdoll lies on. In the runtime's chunk; run once a stop, so it
// may allocate. Headings are yaws about +y of a direction on the ground, 0 along +z (a rig's
// forward), positive toward +x (left).
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import { lwarn } from '../../../utils/Logger';
import type { CharacterObject, CharacterPlace } from '../../character/CharacterTypes';
import { createPlayback } from '../AnimationPlayer';
import { PRESENTATION, type AnimationData, type AnimationClipRef } from '../AnimationTypes';
import type { TransferableClip } from '../AnimationGLTF';
import { sampleClipPose } from '../ClipPoseSample';
import { computeRigWorldMatrices } from '../RigMatrices';
import { getClipRootMotion } from '../RootMotion';
import { conjugate, rotate, type Quat, type Vec3 } from './RagdollMath';
import type { RagdollPlan } from './RagdollPlan';
import { getRagdollBodyPoses } from './RagdollPoses';
import { POSE_FLOATS } from './RagdollStart';
import {
  GET_UP_SPOT,
  TRUNK_FRAME,
  type RagdollGetUpSlots,
  type RagdollInstance,
  type RagdollSide,
} from './RagdollTypes';

const MATRIX_FLOATS = 16;
/** The trunk's shortest run on the ground that gives its heading (metres; in the rig's units for a
 * clip, over its scale) */
const MIN_TRUNK = 0.05;
/** How far over the ragdoll's lowest point the capsule's bottom is put (metres) */
const FLOOR_CLEARANCE = 0.02;
/** The get-up's slots by default */
const DEFAULT_SLOTS: Required<RagdollGetUpSlots> = { front: 'getUpFront', back: 'getUpBack' };

/** A plan's figure axes in its pelvis body's frame, and the body the trunk's heading runs to */
type FigureAxes = { forward: Vec3; up: Vec3; chest: number };

const planAxes = new WeakMap<RagdollPlan, FigureAxes>();

/** The figure's forward (+z) and up (+y) of the reference posture in the pelvis body's frame, and
 * the chest's body (else the abdomen's, else none: -1) */
const getFigureAxes = (plan: RagdollPlan): FigureAxes => {
  let axes = planAxes.get(plan);
  if (axes) return axes;
  const r = plan.bodies[0].reference;
  const inverse = conjugate([r.x, r.y, r.z, r.w]);
  const chest = plan.bodies.findIndex((body) => body.segment === 'CHEST');
  axes = {
    forward: rotate(inverse, [0, 0, 1]),
    up: rotate(inverse, [0, 1, 0]),
    chest: chest >= 0 ? chest : plan.bodies.findIndex((body) => body.segment === 'ABDOMEN'),
  };
  planAxes.set(plan, axes);
  return axes;
};

/** An angle wrapped to -π..π */
const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** A direction's heading on the ground, or NaN when it has less than `min` there */
const headingOf = (x: number, z: number, min: number) =>
  x * x + z * z > min * min ? Math.atan2(x, z) : NaN;

/**
 * The trunk's heading: the pelvis body to the chest's on the ground (over `min`), else the figure's
 * up from its pelvis (a body lying curled), else its forward (one standing).
 */
const trunkHeading = (
  axes: FigureAxes,
  pelvis: Readonly<Vec3>,
  pelvisRotation: Readonly<Quat>,
  chest: Readonly<Vec3> | null,
  min: number
) => {
  const trunk = chest ? headingOf(chest[0] - pelvis[0], chest[2] - pelvis[2], min) : NaN;
  if (!Number.isNaN(trunk)) return trunk;
  const up = rotate(pelvisRotation, axes.up);
  const upHeading = headingOf(up[0], up[2], 1e-3);
  if (!Number.isNaN(upHeading)) return upHeading;
  const forward = rotate(pelvisRotation, axes.forward);
  return Math.atan2(forward[0], forward[2]);
};

/**
 * A get-up clip's first frame, as the place and the hand-over need it: its pose (the rig's local
 * TRS, 10 floats a bone, in place), its pelvis body (the rig's space), the trunk's heading and the
 * root's ground path to the clip's end (the rig's units).
 * @internal
 */
export type RagdollGetUpStart = {
  /** The clip's pose at its start, in place (10 floats a bone). */
  readonly pose: Float32Array;
  /** Its pelvis body's x and z in the rig's space. */
  readonly pelvisX: number;
  readonly pelvisZ: number;
  /** Its trunk's heading (radians, 0 along +z, positive toward +x). */
  readonly heading: number;
  /** The root's ground offset at the clip's end from its start (the rig's units). */
  readonly endX: number;
  readonly endZ: number;
};

/** Per clip, per plan (a plan is of one rig): its get-up start */
const clipStarts = new WeakMap<TransferableClip, WeakMap<RagdollPlan, RagdollGetUpStart>>();

/** A get-up clip's start for the instance's plan, made once per clip and plan; null without the
 * clip (warned by `createPlayback`) */
const getGetUpStart = (
  data: AnimationData,
  plan: RagdollPlan,
  ref: AnimationClipRef
): RagdollGetUpStart | null => {
  const playback = createPlayback(data, ref, 'stopRagdoll');
  if (!playback) return null;
  let byPlan = clipStarts.get(playback.clip);
  if (!byPlan) clipStarts.set(playback.clip, (byPlan = new WeakMap()));
  let start = byPlan.get(plan);
  if (start) return start;
  const pose = sampleClipPose(data, playback, 0, null);
  const matrices = new Float32Array(data.rig.parents.length * MATRIX_FLOATS);
  computeRigWorldMatrices(data.rig.parents, pose, matrices);
  const poses = getRagdollBodyPoses(plan, matrices);
  const axes = getFigureAxes(plan);
  const pelvis = poses[0].position;
  const motion = getClipRootMotion(playback.clip.buffer, playback.animation.rig);
  const last = motion.offsetsX.length - 1;
  start = {
    pose,
    pelvisX: pelvis[0],
    pelvisZ: pelvis[2],
    heading: trunkHeading(
      axes,
      pelvis,
      poses[0].rotation,
      axes.chest >= 0 ? poses[axes.chest].position : null,
      MIN_TRUNK
    ),
    endX: last >= 0 ? motion.offsetsX[last] : 0,
    endZ: last >= 0 ? motion.offsetsZ[last] : 0,
  };
  byPlan.set(plan, start);
  return start;
};

/** The instances warned that their get-up has no clip (once each) */
const warnedNoClip = new WeakSet<AnimationData>();

/** The clip a graph's slot plays now (its first variant), or null */
const findSlotClip = (data: AnimationData, slot: string): AnimationClipRef | null => {
  const graph = data.graph;
  if (!graph) return null;
  const index = graph.graph.slots.indexOf(slot);
  const clip = index >= 0 ? graph.slots[index]?.[0] : undefined;
  return clip ? { importId: clip.importId, name: clip.name } : null;
};

// p406 Phase 5 (Section 5): the tether's target
/**
 * A tumble's get-up spots for its tether (`RagdollTumble.spots`): per side (`GET_UP_SPOT`'s
 * offsets), the get-up clip's first frame's pelvis from where the clip's root path ends (at a get-up
 * at the capsule, the ground under the capsule's centre), on the ground in the rig's frame at the
 * ragdoll's scale, and the clip's trunk heading; x NaN for a side whose slot has no clip. By the
 * graph's default slots, as a tumble's stop. Once a tumble (the clips' starts are cached), so it may
 * allocate.
 * @internal
 */
export const writeGetUpSpots = (
  data: AnimationData,
  ragdoll: RagdollInstance,
  out: Float64Array
) => {
  const sides = [
    [GET_UP_SPOT.FRONT, DEFAULT_SLOTS.front],
    [GET_UP_SPOT.BACK, DEFAULT_SLOTS.back],
  ] as const;
  for (const [o, slot] of sides) {
    const clip = findSlotClip(data, slot);
    const start = clip ? getGetUpStart(data, ragdoll.plan, clip) : null;
    out[o] = start ? (start.pelvisX - start.endX) * ragdoll.scale : NaN;
    out[o + 1] = start ? (start.pelvisZ - start.endZ) * ragdoll.scale : NaN;
    out[o + 2] = start ? start.heading : 0;
  }
};

/**
 * A plan's chest body (else its abdomen's), whose place from the pelvis gives the trunk's heading;
 * -1 for none.
 * @internal
 */
export const getRagdollChestBody = (plan: RagdollPlan) => getFigureAxes(plan).chest;

/** `TRUNK_FRAME`'s scratch: a body's axis turned into the world */
const turned = new Float64Array(3);

/** `turned` = the pose's rotation (at `o + 3`) applied to `v` (inline: no double crosses a call) */
const turnByPose = (poses: Float64Array, o: number, v: Readonly<Vec3>) => {
  const qx = poses[o + 3];
  const qy = poses[o + 4];
  const qz = poses[o + 5];
  const qw = poses[o + 6];
  const cx = qy * v[2] - qz * v[1] + qw * v[0];
  const cy = qz * v[0] - qx * v[2] + qw * v[1];
  const cz = qx * v[1] - qy * v[0] + qw * v[2];
  turned[0] = v[0] + 2 * (qy * cz - qz * cy);
  turned[1] = v[1] + 2 * (qz * cx - qx * cz);
  turned[2] = v[2] + 2 * (qx * cy - qy * cx);
};

/**
 * The ragdoll's trunk heading and side from its pelvis body's pose (at 0 of `poses`) and its
 * chest's (at `POSE_FLOATS`, when `hasChest`), as a stop reads them (`writeRagdollGetUpPlace`,
 * `readRagdollSide`), into `out`: `TRUNK_FRAME.HEADING` (radians, 0 along +z, positive toward +x)
 * and `TRUNK_FRAME.FRONT` (1 on the front, 0 on the back). Every physics step of a tether: it
 * allocates nothing.
 * @internal
 */
export const writeTrunkFrame = (
  plan: RagdollPlan,
  poses: Float64Array,
  hasChest: boolean,
  out: Float64Array
) => {
  const axes = getFigureAxes(plan);
  turnByPose(poses, 0, axes.forward);
  out[TRUNK_FRAME.FRONT] = turned[1] < 0 ? 1 : 0;
  const forwardX = turned[0];
  const forwardZ = turned[2];
  if (hasChest) {
    const x = poses[POSE_FLOATS] - poses[0];
    const z = poses[POSE_FLOATS + 2] - poses[2];
    if (x * x + z * z > MIN_TRUNK * MIN_TRUNK) {
      out[TRUNK_FRAME.HEADING] = Math.atan2(x, z);
      return;
    }
  }
  turnByPose(poses, 0, axes.up);
  out[TRUNK_FRAME.HEADING] =
    turned[0] * turned[0] + turned[2] * turned[2] > 1e-6
      ? Math.atan2(turned[0], turned[2])
      : Math.atan2(forwardX, forwardZ);
};

/**
 * Each body's world pose (7 floats a body) as physics has it now: the step's on `MAIN_THREAD` (a
 * `SIMULATED` stop is at a step), the latched snapshot's on a worker.
 * @internal
 */
export const readRagdollBodyPoses = (
  ragdoll: RagdollInstance,
  world: ECSWorld,
  out: Float64Array
) => {
  ragdoll.bodies.forEach((body, b) =>
    world.getRigidBody(body.entityId)!.readPoseInto(out, b * POSE_FLOATS)
  );
};

/** A body's position and rotation out of the poses */
const poseAt = (poses: Float64Array, b: number): { position: Vec3; rotation: Quat } => {
  const o = b * POSE_FLOATS;
  return {
    position: [poses[o], poses[o + 1], poses[o + 2]],
    rotation: [poses[o + 3], poses[o + 4], poses[o + 5], poses[o + 6]],
  };
};

/**
 * The side a ragdoll lies on: its figure's forward pointing down is its front (the toolkit graph's
 * rule for the root's `faceUp`).
 * @internal
 */
export const readRagdollSide = (plan: RagdollPlan, poses: Float64Array): RagdollSide => {
  const forward = rotate(poseAt(poses, 0).rotation, getFigureAxes(plan).forward);
  return forward[1] < 0 ? 'FRONT' : 'BACK';
};

/** The lowest point of the ragdoll's capsules (world y) */
const lowestPoint = (ragdoll: RagdollInstance, poses: Float64Array) => {
  let lowest = Infinity;
  ragdoll.plan.bodies.forEach((body, b) => {
    const { position, rotation } = poseAt(poses, b);
    const axis = rotate(rotation, [0, body.halfHeight * ragdoll.scale, 0]);
    const bottom = position[1] - Math.abs(axis[1]) - body.radius * ragdoll.scale;
    if (bottom < lowest) lowest = bottom;
  });
  return lowest;
};

/**
 * A character's capsule's height: its controller's `config.values.height` (read by name, as the
 * mount does), else the instance's rest height at the ragdoll's scale.
 * @internal
 */
export const readCharacterHeight = (
  data: AnimationData,
  ragdoll: RagdollInstance,
  character: CharacterObject
) => {
  const values = character.controller?.config?.values as { height?: unknown } | undefined;
  return typeof values?.height === 'number' && values.height > 0
    ? values.height
    : data.restHeight * ragdoll.scale;
};

/**
 * Where a stop puts the character's capsule.
 * @internal
 */
export type RagdollGetUpPlace = {
  /** The side the ragdoll lies on. */
  side: RagdollSide;
  /** Whether the place is the get-up clip's (else under the pelvis along the trunk). */
  isClip: boolean;
  /** The visual's yaw in the world at the get-up's start (the rig's +z's heading). */
  visualYaw: number;
  /** The capsule's place: upright at the clip's end, turned by the visual's yaw less the mount's. */
  place: CharacterPlace;
  /** The get-up clip's start, null without a clip. */
  start: RagdollGetUpStart | null;
};

/**
 * The capsule's place for a stop on a character (H4), from the bodies' poses (`poses`, as
 * `readRagdollBodyPoses` reads them): by the side's get-up clip when `getUp` asks for one and the
 * graph plays it, else under the pelvis along the trunk (warned once per instance when a get-up
 * had no clip).
 * @internal
 */
export const writeRagdollGetUpPlace = (
  data: AnimationData,
  ragdoll: RagdollInstance,
  character: CharacterObject,
  poses: Float64Array,
  getUp: boolean | RagdollGetUpSlots | undefined
): RagdollGetUpPlace => {
  const { plan, scale } = ragdoll;
  const axes = getFigureAxes(plan);
  const side = readRagdollSide(plan, poses);
  const pelvis = poseAt(poses, 0);
  const heading = trunkHeading(
    axes,
    pelvis.position,
    pelvis.rotation,
    axes.chest >= 0 ? poseAt(poses, axes.chest).position : null,
    MIN_TRUNK
  );
  const mountYaw = data.presentation?.values[PRESENTATION.YAW] ?? 0;
  const height = readCharacterHeight(data, ragdoll, character);
  const y = lowestPoint(ragdoll, poses) + height / 2 + FLOOR_CLEARANCE;

  let start: RagdollGetUpStart | null = null;
  if (getUp !== false) {
    const slots = { ...DEFAULT_SLOTS, ...(typeof getUp === 'object' ? getUp : {}) };
    const slot = side === 'FRONT' ? slots.front : slots.back;
    const clip = findSlotClip(data, slot);
    start = clip ? getGetUpStart(data, plan, clip) : null;
    if (!start && !warnedNoClip.has(data)) {
      warnedNoClip.add(data);
      lwarn(
        `stopRagdoll (character "${character.id}"): no get-up clip in the slot "${slot}" of its animation graph: its capsule is put under the pelvis.`
      );
    }
  }
  if (!start) {
    return {
      side,
      isClip: false,
      visualYaw: heading,
      place: {
        position: { x: pelvis.position[0], y, z: pelvis.position[2] },
        yaw: wrapAngle(heading - mountYaw),
      },
      start: null,
    };
  }
  // The visual turned so the clip's trunk lies along the ragdoll's, its origin where the clip's
  // pelvis comes onto the ragdoll's, the capsule where the clip's root path ends from there
  const yaw = wrapAngle(heading - start.heading);
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const turnX = (x: number, z: number) => (x * cos + z * sin) * scale;
  const turnZ = (x: number, z: number) => (z * cos - x * sin) * scale;
  const originX = pelvis.position[0] - turnX(start.pelvisX, start.pelvisZ);
  const originZ = pelvis.position[2] - turnZ(start.pelvisX, start.pelvisZ);
  return {
    side,
    isClip: true,
    visualYaw: yaw,
    place: {
      position: {
        x: originX + turnX(start.endX, start.endZ),
        y,
        z: originZ + turnZ(start.endX, start.endZ),
      },
      yaw: wrapAngle(yaw - mountYaw),
    },
    start,
  };
};
