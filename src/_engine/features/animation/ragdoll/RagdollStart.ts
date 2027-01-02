// A ragdoll's start (p406 Phase 3, K6-K7): the bodies' world poses and velocities for each `from`,
// and the shown poses' records a `SHOWN` start takes its velocities from; a clip start's own motion
// on top of the root's (p406 Phase 5, T5). In the runtime's chunk.
// The records are written every posed frame of a pooled `VISUAL` ragdoll, so that path allocates
// nothing and takes its doubles in typed arrays (integers only as arguments: V8 boxes a double
// passed to a call it doesn't inline). A pose is 7 floats (position, rotation x y z w), a
// velocity 6 (linear, angular); a frame 8 (a pose and a uniform scale).
import type { AnimationClock } from '../AnimationSystem';
import { createPlayback } from '../AnimationPlayer';
import type { AnimationData } from '../AnimationTypes';
import { sampleClipPose } from '../ClipPoseSample';
import { computeRigWorldMatrices, decomposeRigidMatrix } from '../RigMatrices';
import type { RagdollPlan } from './RagdollPlan';
import {
  getRagdollBodyPoses,
  getRagdollReferencePoses,
  getRestWorldMatrices,
} from './RagdollPoses';
import {
  RAGDOLL_NUMBER,
  ROOT_STATE,
  type RagdollInstance,
  type RagdollStartPose,
} from './RagdollTypes';

/** A pose's floats: position, rotation */
export const POSE_FLOATS = 7;
/** A velocity's floats: linear, angular */
export const VELOCITY_FLOATS = 6;
const MATRIX_FLOATS = 16;
/** The oldest a record may be, and the longest between two, for a `SHOWN` start's velocities (s) */
const MAX_RECORD_AGE = 0.25;

/** The frame a rig-space pose is placed by: position, rotation, uniform scale */
const frame = new Float64Array(8);
/** A bone's rigid pose, then a body's in the rig's space */
const rigid = new Float64Array(POSE_FLOATS);
const rigPose = new Float64Array(POSE_FLOATS);
/** The scale `composePose` puts `b`'s position at (a double, so not an argument) */
const composeScale = new Float64Array(1);

/** Per plan, each body's offset from its bone (7 floats a body) */
const planOffsets = new WeakMap<RagdollPlan, Float64Array>();
/** Per plan, each body's reference posture in the rig's space, the pelvis at the rest pose's */
const planReferences = new WeakMap<RagdollPlan, Float64Array>();

/**
 * Each body's offset from its bone (7 floats a body: position, rotation), made once per plan.
 * @internal
 */
export const getOffsets = (plan: RagdollPlan) => {
  let offsets = planOffsets.get(plan);
  if (offsets) return offsets;
  offsets = new Float64Array(plan.bodies.length * POSE_FLOATS);
  plan.bodies.forEach(({ offset: { position: p, rotation: r } }, b) => {
    offsets!.set([p.x, p.y, p.z, r.x, r.y, r.z, r.w], b * POSE_FLOATS);
  });
  planOffsets.set(plan, offsets);
  return offsets;
};

/** Per plan, its pelvis body's height in the rig's rest pose (the rig's units) */
const planRestPelvisHeights = new WeakMap<RagdollPlan, number>();

/**
 * The plan's pelvis body's height in the instance's rig's rest pose (the rig's units): how far over
 * the rig's origin a standing figure's pelvis is.
 * @internal
 */
export const getRestPelvisHeight = (plan: RagdollPlan, data: AnimationData) => {
  let height = planRestPelvisHeights.get(plan);
  if (height === undefined) {
    height = getRagdollBodyPoses(plan, getRestWorldMatrices(data.rig))[0].position[1];
    planRestPelvisHeights.set(plan, height);
  }
  return height;
};

const getReferences = (plan: RagdollPlan, data: AnimationData) => {
  let references = planReferences.get(plan);
  if (references) return references;
  const rest = getRagdollBodyPoses(plan, getRestWorldMatrices(data.rig));
  const poses = getRagdollReferencePoses(plan, rest[0].position);
  references = new Float64Array(plan.bodies.length * POSE_FLOATS);
  poses.forEach(({ position, rotation }, b) => {
    references!.set([...position, ...rotation], b * POSE_FLOATS);
  });
  planReferences.set(plan, references);
  return references;
};

/** `a × b` (two poses, `b`'s position × `composeScale`) into `out` at `o` */
const composePose = (
  a: Float64Array,
  ao: number,
  b: Float64Array,
  bo: number,
  out: Float64Array,
  o: number
) => {
  const scale = composeScale[0];
  const qx = a[ao + 3];
  const qy = a[ao + 4];
  const qz = a[ao + 5];
  const qw = a[ao + 6];
  const vx = b[bo] * scale;
  const vy = b[bo + 1] * scale;
  const vz = b[bo + 2] * scale;
  // v + 2w (q × v) + 2 q × (q × v)
  const cx = 2 * (qy * vz - qz * vy);
  const cy = 2 * (qz * vx - qx * vz);
  const cz = 2 * (qx * vy - qy * vx);
  const bx = b[bo + 3];
  const by = b[bo + 4];
  const bz = b[bo + 5];
  const bw = b[bo + 6];
  out[o] = a[ao] + vx + qw * cx + (qy * cz - qz * cy);
  out[o + 1] = a[ao + 1] + vy + qw * cy + (qz * cx - qx * cz);
  out[o + 2] = a[ao + 2] + vz + qw * cz + (qx * cy - qy * cx);
  out[o + 3] = qw * bx + qx * bw + qy * bz - qz * by;
  out[o + 4] = qw * by - qx * bz + qy * bw + qz * bx;
  out[o + 5] = qw * bz + qx * by - qy * bx + qz * bw;
  out[o + 6] = qw * bw - qx * bx - qy * by - qz * bz;
};

/** The skin frame's world pose and scale into `frame` (its world matrix updated first) */
const readSkinFrame = (data: AnimationData) => {
  data.skinFrame.updateWorldMatrix(true, false);
  const m = data.skinFrame.matrixWorld.elements;
  decomposeRigidMatrix(m, 0, frame);
  frame[7] = Math.sqrt(m[0] * m[0] + m[1] * m[1] + m[2] * m[2]);
};

/** The root's step frame into `frame`: its pose × the mount's offset and yaw, at the ragdoll's
 * scale (its bodies' sizes, the mount's scale in it) */
const readRootFrame = (root: Float64Array, scale: number) => {
  const half = root[ROOT_STATE.MOUNT_YAW] / 2;
  rigPose[0] = root[ROOT_STATE.MOUNT_X];
  rigPose[1] = root[ROOT_STATE.MOUNT_X + 1];
  rigPose[2] = root[ROOT_STATE.MOUNT_X + 2];
  rigPose[3] = 0;
  rigPose[4] = Math.sin(half);
  rigPose[5] = 0;
  rigPose[6] = Math.cos(half);
  // The root's pose (its first 7 slots), the mount's place scaled by the root's scale
  composeScale[0] = root[ROOT_STATE.SCALE];
  composePose(root, ROOT_STATE.X, rigPose, 0, frame, 0);
  frame[7] = scale;
};

/** Each body's world pose from the rig's bone matrices (the rig's space) placed by `frame` */
const writeBodyPoses = (
  plan: RagdollPlan,
  matrices: ArrayLike<number>,
  out: Float64Array,
  offset: number
) => {
  const offsets = getOffsets(plan);
  const { bodies } = plan;
  for (let b = 0; b < bodies.length; b++) {
    decomposeRigidMatrix(matrices, bodies[b].bone * MATRIX_FLOATS, rigid);
    composeScale[0] = 1;
    composePose(rigid, 0, offsets, b * POSE_FLOATS, rigPose, 0);
    composeScale[0] = frame[7];
    composePose(frame, 0, rigPose, 0, out, offset + b * POSE_FLOATS);
  }
};

/**
 * A ragdoll's bodies' world poses for a start from `from` into `out` (7 floats a body): `SHOWN`
 * from the instance's pose and its skin frame now, the others placed by the root's step state.
 * @internal
 * @returns null, or why there are none (a clip not found)
 */
export const writeStartPoses = (
  data: AnimationData,
  ragdoll: Pick<RagdollInstance, 'plan' | 'scale'>,
  from: RagdollStartPose,
  root: Float64Array,
  out: Float64Array
): string | null => {
  const { plan } = ragdoll;
  if (from === 'REFERENCE') {
    const references = getReferences(plan, data);
    readRootFrame(root, ragdoll.scale);
    composeScale[0] = frame[7];
    for (let b = 0; b < plan.bodies.length; b++) {
      composePose(frame, 0, references, b * POSE_FLOATS, out, b * POSE_FLOATS);
    }
    return null;
  }
  const matrices = new Float32Array(data.rig.parents.length * MATRIX_FLOATS);
  if (from === 'SHOWN') {
    computeRigWorldMatrices(data.rig.parents, data.pose, matrices);
    readSkinFrame(data);
  } else {
    const playback = createPlayback(data, from.clip, 'startRagdollAsync');
    if (!playback) return 'its clip was not found';
    const pose = sampleClipPose(data, playback, from.time, null);
    computeRigWorldMatrices(data.rig.parents, pose, matrices);
    readRootFrame(root, ragdoll.scale);
  }
  writeBodyPoses(plan, matrices, out, 0);
  return null;
};

/**
 * Each body's velocity from the root's body (its linear velocity and its angular one about the
 * root), 6 floats a body into `out`, the bodies' poses in `poses`.
 * @internal
 */
export const writeRootVelocities = (
  count: number,
  root: Float64Array,
  poses: Float64Array,
  out: Float64Array
) => {
  const wx = root[ROOT_STATE.ANGVEL];
  const wy = root[ROOT_STATE.ANGVEL + 1];
  const wz = root[ROOT_STATE.ANGVEL + 2];
  for (let b = 0; b < count; b++) {
    const p = b * POSE_FLOATS;
    const rx = poses[p] - root[ROOT_STATE.X];
    const ry = poses[p + 1] - root[ROOT_STATE.X + 1];
    const rz = poses[p + 2] - root[ROOT_STATE.X + 2];
    const v = b * VELOCITY_FLOATS;
    out[v] = root[ROOT_STATE.LINVEL] + (wy * rz - wz * ry);
    out[v + 1] = root[ROOT_STATE.LINVEL + 1] + (wz * rx - wx * rz);
    out[v + 2] = root[ROOT_STATE.LINVEL + 2] + (wx * ry - wy * rx);
    out[v + 3] = wx;
    out[v + 4] = wy;
    out[v + 5] = wz;
  }
};

/**
 * A body's velocity from its pose in `earlier` (at `e`) to its pose in `later` (at `l`) over `dt`
 * seconds: linear, then angular (the shorter turn), written (or added, `isAdd`) at `out[v]`.
 */
const writePoseVelocity = (
  later: Float64Array,
  l: number,
  earlier: Float64Array,
  e: number,
  dt: number,
  out: Float64Array,
  v: number,
  isAdd: boolean
) => {
  const keep = isAdd ? 1 : 0;
  out[v] = out[v] * keep + (later[l] - earlier[e]) / dt;
  out[v + 1] = out[v + 1] * keep + (later[l + 1] - earlier[e + 1]) / dt;
  out[v + 2] = out[v + 2] * keep + (later[l + 2] - earlier[e + 2]) / dt;
  // The turn from the earlier to the later: q1 × q0⁻¹, the shorter way
  const ax = later[l + 3];
  const ay = later[l + 4];
  const az = later[l + 5];
  const aw = later[l + 6];
  const bx = -earlier[e + 3];
  const by = -earlier[e + 4];
  const bz = -earlier[e + 5];
  const bw = earlier[e + 6];
  let x = aw * bx + ax * bw + ay * bz - az * by;
  let y = aw * by - ax * bz + ay * bw + az * bx;
  let z = aw * bz + ax * by - ay * bx + az * bw;
  const w = aw * bw - ax * bx - ay * by - az * bz;
  if (w < 0) {
    x = -x;
    y = -y;
    z = -z;
  }
  const sin = Math.sqrt(x * x + y * y + z * z);
  // The angle over the sine (2 as the turn goes to 0), over the time
  const k = (sin > 1e-9 ? (2 * Math.atan2(sin, Math.abs(w))) / sin : 2) / dt;
  out[v + 3] = out[v + 3] * keep + x * k;
  out[v + 4] = out[v + 4] * keep + y * k;
  out[v + 5] = out[v + 5] * keep + z * k;
};

/**
 * Each body's velocity over the two shown poses recorded last, 6 floats a body into `out`.
 * @internal
 * @returns false when there aren't two recent ones (the caller takes the root's)
 */
export const writeRecordVelocities = (
  ragdoll: RagdollInstance,
  clock: AnimationClock,
  out: Float64Array
) => {
  const { numbers, records } = ragdoll;
  if (numbers[RAGDOLL_NUMBER.RECORD_COUNT] < 2) return false;
  const latest = numbers[RAGDOLL_NUMBER.RECORD_LATEST];
  const latestTime = numbers[RAGDOLL_NUMBER.RECORD_TIME_0 + latest];
  const dt = latestTime - numbers[RAGDOLL_NUMBER.RECORD_TIME_1 - latest];
  if (!(dt > 0) || dt > MAX_RECORD_AGE || clock.time - latestTime > MAX_RECORD_AGE) return false;
  const count = ragdoll.plan.bodies.length;
  const slot = count * POSE_FLOATS;
  const l = latest * slot;
  const e = (1 - latest) * slot;
  for (let b = 0; b < count; b++) {
    const p = b * POSE_FLOATS;
    writePoseVelocity(records, l + p, records, e + p, dt, out, b * VELOCITY_FLOATS, false);
  }
  return true;
};

/**
 * A clip start's own motion added to each body's velocity in `out` (6 floats a body; the root's
 * already there): the clip's pose `step` seconds before `from.time` (clamped at its start) against
 * the start's poses in `poses`, placed the same. So a death from its clip keeps falling the way the
 * clip fell. Once a start: it allocates.
 * @internal
 */
export const addClipVelocities = (
  data: AnimationData,
  ragdoll: Pick<RagdollInstance, 'plan' | 'scale'>,
  from: Extract<RagdollStartPose, { clip: unknown }>,
  root: Float64Array,
  poses: Float64Array,
  step: number,
  out: Float64Array
) => {
  const earlierTime = Math.max(0, from.time - step);
  const dt = from.time - earlierTime;
  if (!(dt > 0)) return;
  const earlier = new Float64Array(poses.length);
  if (writeStartPoses(data, ragdoll, { clip: from.clip, time: earlierTime }, root, earlier)) return;
  const count = ragdoll.plan.bodies.length;
  for (let b = 0; b < count; b++) {
    const p = b * POSE_FLOATS;
    writePoseVelocity(poses, p, earlier, p, dt, out, b * VELOCITY_FLOATS, true);
  }
};

/**
 * Records a pooled ragdoll's bodies' shown poses (the instance's bones as just written), the
 * earlier record's slot taken, at the animation clock's time.
 * @internal
 */
export const recordShownPoses = (
  data: AnimationData,
  ragdoll: RagdollInstance,
  clock: AnimationClock
) => {
  const { numbers } = ragdoll;
  const count = numbers[RAGDOLL_NUMBER.RECORD_COUNT];
  const slot = count === 0 ? 0 : 1 - numbers[RAGDOLL_NUMBER.RECORD_LATEST];
  readSkinFrame(data);
  writeBodyPoses(
    ragdoll.plan,
    data.worldMatrices,
    ragdoll.records,
    slot * ragdoll.plan.bodies.length * POSE_FLOATS
  );
  numbers[RAGDOLL_NUMBER.RECORD_LATEST] = slot;
  numbers[RAGDOLL_NUMBER.RECORD_COUNT] = count < 2 ? count + 1 : 2;
  numbers[RAGDOLL_NUMBER.RECORD_TIME_0 + slot] = clock.time;
};
