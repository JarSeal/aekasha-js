// The drift's tilt (p385 L26): a rotation about the root's origin and a move, in the root's space,
// by the base layer's current AnimState's tilt mode (`ANIM_TILT`), blended in over the switch
// into it and out over the switch out of it (the base layer's last switch's rate, `DRIFT.TILT_RATE`,
// toward 1 or 0; the target kept while it blends out):
// - `UPRIGHT`: the root's tilt taken out by the shortest rotation that rights it (R, in the world):
//   the tilt is Q⁻¹ R Q (Q the root's rotation), so the visual stands upright facing the yaw the
//   root has once righted that way. Its origin goes to the ground under the root: the capsule's
//   lowest point at its tilt, (half height - radius) |cos tilt| + radius under its centre (a
//   character's; without one the mount's height, no radius). The current clip's root path is
//   played into that place, so its end lands on the root: the clip's ground offset now less its
//   end's, turned and scaled as the visual.
// - `GROUND`: the visual's up turned to the ground's normal (a character's `groundNormal`, in the
//   root's space), its origin where a capsule resting on that slope touches it: its bottom sphere's
//   centre less the radius along the normal.
// The move written is the place's (blended from the mount's) less the tilt × the mount's place,
// since the presentation turns the mount's place by the tilt (`AnimationEvaluate.ts`'
// `writePresentation`), kept in the drift's `MOVE_X`-`MOVE_Z`: the presentation's move is it + the
// drift's height's (`RootHeight.ts`). Runs after the base layer's rows and sample (the AnimState they left, its
// clip's time as sampled), so a get-up's row tilts the visual in its own frame; the drift's yaw
// (`updateDrift`) brought the root's world matrix up to date before. No double crosses a call: the
// maths goes through this module's scratch arrays.
import { PLAYBACK } from '../AnimationPlayer';
import { PRESENTATION, type AnimationData } from '../AnimationTypes';
import { readRootOffsetX, readRootOffsetZ, rootValue } from '../RootMotion';
import { ANIM_TILT } from './AnimGraphCompile';
import { DRIFT, type AnimGraphInstance } from './AnimGraphSeam';
import { CHARACTER_FACT_NUMBER } from './CharacterFacts';
import { multiplyInverseQuat, multiplyQuat } from './PoseMath';
import { getMainClip, SYNC_NUMBER, syncNumbers } from './SyncGroups';

/** Quaternions at 0 (the root's rotation), 4 (the righting, then the tilt), 8 (scratch) and 12
 * (the visual's yaw); vectors at 16 and 20 */
const q = new Float64Array(24);
const ROOT = 0;
const TILT = 4;
const SCRATCH = 8;
const YAW = 12;
const V = 16;
const W = 20;

/** Rotates the vector at `q[v]` by the unit quaternion at `q[r]` (its inverse with `inverse`), in
 * place */
const rotate = (r: number, v: number, inverse: boolean) => {
  const sign = inverse ? -1 : 1;
  const x = q[r] * sign;
  const y = q[r + 1] * sign;
  const z = q[r + 2] * sign;
  const w = q[r + 3];
  const vx = q[v];
  const vy = q[v + 1];
  const vz = q[v + 2];
  // v + 2w (t × v) + 2 t × (t × v)
  const cx = 2 * (y * vz - z * vy);
  const cy = 2 * (z * vx - x * vz);
  const cz = 2 * (x * vy - y * vx);
  q[v] = vx + w * cx + (y * cz - z * cy);
  q[v + 1] = vy + w * cy + (z * cx - x * cz);
  q[v + 2] = vz + w * cz + (x * cy - y * cx);
};

/** Normalizes the quaternion at `q[o]` */
const normalize = (o: number) => {
  const length = Math.sqrt(q[o] * q[o] + q[o + 1] * q[o + 1] + q[o + 2] * q[o + 2] + q[o + 3] ** 2);
  q[o] /= length;
  q[o + 1] /= length;
  q[o + 2] /= length;
  q[o + 3] /= length;
};

/** The shortest rotation from up (0, 1, 0) to the unit vector at `q[v]`, into `q[o]` (a quarter
 * turn about x for straight down) */
const writeFromUp = (v: number, o: number) => {
  const w = 1 + q[v + 1];
  if (w < 1e-6) {
    q[o] = 1;
    q[o + 1] = 0;
    q[o + 2] = 0;
    q[o + 3] = 0;
    return;
  }
  // (up × v, 1 + up · v), normalized
  q[o] = q[v + 2];
  q[o + 1] = 0;
  q[o + 2] = -q[v];
  q[o + 3] = w;
  normalize(o);
};

/** The root's world rotation (its matrix's columns normalized) into `q[ROOT]`, its scale (the up
 * column's length) into `q[W + 3]`, and its world up into `q[W]` */
const readRoot = (e: ArrayLike<number>) => {
  const sx = Math.sqrt(e[0] * e[0] + e[1] * e[1] + e[2] * e[2]);
  const sy = Math.sqrt(e[4] * e[4] + e[5] * e[5] + e[6] * e[6]);
  const sz = Math.sqrt(e[8] * e[8] + e[9] * e[9] + e[10] * e[10]);
  const m00 = e[0] / sx;
  const m10 = e[1] / sx;
  const m20 = e[2] / sx;
  const m01 = e[4] / sy;
  const m11 = e[5] / sy;
  const m21 = e[6] / sy;
  const m02 = e[8] / sz;
  const m12 = e[9] / sz;
  const m22 = e[10] / sz;
  q[W] = m01;
  q[W + 1] = m11;
  q[W + 2] = m21;
  q[W + 3] = sy;
  // three's `setFromRotationMatrix`
  const trace = m00 + m11 + m22;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    q[ROOT + 3] = 0.25 / s;
    q[ROOT] = (m21 - m12) * s;
    q[ROOT + 1] = (m02 - m20) * s;
    q[ROOT + 2] = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    q[ROOT + 3] = (m21 - m12) / s;
    q[ROOT] = 0.25 * s;
    q[ROOT + 1] = (m01 + m10) / s;
    q[ROOT + 2] = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    q[ROOT + 3] = (m02 - m20) / s;
    q[ROOT] = (m01 + m10) / s;
    q[ROOT + 1] = 0.25 * s;
    q[ROOT + 2] = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    q[ROOT + 3] = (m10 - m01) / s;
    q[ROOT] = (m02 + m20) / s;
    q[ROOT + 1] = (m12 + m21) / s;
    q[ROOT + 2] = 0.25 * s;
  }
  normalize(ROOT);
};

/** `UPRIGHT`'s target into the drift: the tilt and the place (before the mount's place is taken
 * off) */
const writeUprightTarget = (data: AnimationData, instance: AnimGraphInstance) => {
  const { drift } = instance;
  const values = data.presentation!.values;
  const numbers = instance.character?.numbers;
  // The righting R in the world, then the tilt Q⁻¹ R Q
  const up = q[W + 1];
  q[V] = q[W];
  q[V + 1] = q[W + 1];
  q[V + 2] = q[W + 2];
  // From v to up is the inverse of from up to v
  writeFromUp(V, TILT);
  q[TILT] = -q[TILT];
  q[TILT + 1] = -q[TILT + 1];
  q[TILT + 2] = -q[TILT + 2];
  multiplyQuat(q, TILT, q, ROOT, q, SCRATCH);
  multiplyInverseQuat(q, ROOT, q, SCRATCH, q, TILT);
  drift[DRIFT.TILT_X] = q[TILT];
  drift[DRIFT.TILT_Y] = q[TILT + 1];
  drift[DRIFT.TILT_Z] = q[TILT + 2];
  drift[DRIFT.TILT_W] = q[TILT + 3];
  // The ground under the root's centre, in the root's space
  const half =
    numbers && numbers[CHARACTER_FACT_NUMBER.HALF_HEIGHT] > 0
      ? numbers[CHARACTER_FACT_NUMBER.HALF_HEIGHT]
      : -values[PRESENTATION.Y];
  const radius = numbers ? numbers[CHARACTER_FACT_NUMBER.RADIUS] : 0;
  const reach = (half - radius) * (up < 0 ? -up : up) + radius;
  q[V] = 0;
  q[V + 1] = -reach / q[W + 3];
  q[V + 2] = 0;
  rotate(ROOT, V, true);
  drift[DRIFT.PLACE_X] = q[V];
  drift[DRIFT.PLACE_Y] = q[V + 1];
  drift[DRIFT.PLACE_Z] = q[V + 2];
  // The clip's root path from its end, turned as the visual (tilt × its yaw) and scaled
  const base = instance.layers[0];
  const stateIndex = base.activeStates[base.activeCount - 1];
  const playbacks = base.playbacks[stateIndex];
  const playback = playbacks[playbacks.length > 1 ? getMainClip(base, stateIndex) : 0];
  const motion = playback.rootMotion;
  const count = motion ? motion.offsetsX.length : 0;
  if (!motion || !count) return;
  const scale = values[PRESENTATION.SCALE];
  rootValue[0] = playback.values[PLAYBACK.TIME];
  readRootOffsetX(motion);
  q[V] = (rootValue[0] - motion.offsetsX[count - 1]) * scale;
  rootValue[0] = playback.values[PLAYBACK.TIME];
  readRootOffsetZ(motion);
  q[V + 2] = (rootValue[0] - motion.offsetsZ[count - 1]) * scale;
  q[V + 1] = 0;
  const halfYaw = (values[PRESENTATION.YAW] + values[PRESENTATION.DRIFT_YAW]) / 2;
  q[YAW] = 0;
  q[YAW + 1] = Math.sin(halfYaw);
  q[YAW + 2] = 0;
  q[YAW + 3] = Math.cos(halfYaw);
  rotate(YAW, V, false);
  rotate(TILT, V, false);
  drift[DRIFT.PLACE_X] += q[V];
  drift[DRIFT.PLACE_Y] += q[V + 1];
  drift[DRIFT.PLACE_Z] += q[V + 2];
};

/** `GROUND`'s target into the drift: the tilt up to the ground's normal and the place where the
 * capsule touches it */
const writeGroundTarget = (data: AnimationData, instance: AnimGraphInstance) => {
  const { drift } = instance;
  const numbers = instance.character?.numbers;
  const values = data.presentation!.values;
  q[V] = numbers ? numbers[CHARACTER_FACT_NUMBER.NORMAL_X] : 0;
  q[V + 1] = numbers ? numbers[CHARACTER_FACT_NUMBER.NORMAL_Y] : 1;
  q[V + 2] = numbers ? numbers[CHARACTER_FACT_NUMBER.NORMAL_Z] : 0;
  rotate(ROOT, V, true);
  writeFromUp(V, TILT);
  drift[DRIFT.TILT_X] = q[TILT];
  drift[DRIFT.TILT_Y] = q[TILT + 1];
  drift[DRIFT.TILT_Z] = q[TILT + 2];
  drift[DRIFT.TILT_W] = q[TILT + 3];
  const half =
    numbers && numbers[CHARACTER_FACT_NUMBER.HALF_HEIGHT] > 0
      ? numbers[CHARACTER_FACT_NUMBER.HALF_HEIGHT]
      : -values[PRESENTATION.Y];
  const radius = numbers ? numbers[CHARACTER_FACT_NUMBER.RADIUS] : 0;
  const scale = q[W + 3];
  drift[DRIFT.PLACE_X] = (-radius * q[V]) / scale;
  drift[DRIFT.PLACE_Y] = (-(half - radius) - radius * q[V + 1]) / scale;
  drift[DRIFT.PLACE_Z] = (-radius * q[V + 2]) / scale;
};

// p405 Phase 4: upright until section 2's frame
/** `LEAN`'s target into the drift: about the mount's place (the ground under the root, the feet's
 * line) */
const writeLeanTarget = (data: AnimationData, instance: AnimGraphInstance) => {
  const { drift } = instance;
  const values = data.presentation!.values;
  drift[DRIFT.TILT_X] = 0;
  drift[DRIFT.TILT_Y] = 0;
  drift[DRIFT.TILT_Z] = 0;
  drift[DRIFT.TILT_W] = 1;
  drift[DRIFT.PLACE_X] = values[PRESENTATION.X];
  drift[DRIFT.PLACE_Y] = values[PRESENTATION.Y];
  drift[DRIFT.PLACE_Z] = values[PRESENTATION.Z];
};

/**
 * The drift's tilt this frame by the base layer's current AnimState's tilt mode, blended at the
 * last switch's rate, into the presentation (dirty when it changed). After `updateDrift`.
 * @internal
 */
export const updateTilt = (data: AnimationData, instance: AnimGraphInstance) => {
  const { drift } = instance;
  const presentation = data.presentation;
  if (!presentation) return;
  const base = instance.layers[0];
  const mode = base.layer.states[base.activeStates[base.activeCount - 1]].tilt;
  let weight = drift[DRIFT.TILT_WEIGHT];
  if (mode === ANIM_TILT.BODY && weight === 0) return;
  if (mode !== ANIM_TILT.BODY) {
    readRoot(data.root.matrixWorld.elements);
    if (mode === ANIM_TILT.UPRIGHT) writeUprightTarget(data, instance);
    else if (mode === ANIM_TILT.LEAN) writeLeanTarget(data, instance);
    else writeGroundTarget(data, instance);
  }
  const goal = mode === ANIM_TILT.BODY ? 0 : 1;
  const step = drift[DRIFT.TILT_RATE] * syncNumbers[SYNC_NUMBER.DT];
  weight = goal > weight ? Math.min(goal, weight + step) : Math.max(goal, weight - step);
  drift[DRIFT.TILT_WEIGHT] = weight;
  // The tilt nlerped from none (the target the short way round), the place by the weight
  const sign = drift[DRIFT.TILT_W] < 0 ? -weight : weight;
  q[SCRATCH] = drift[DRIFT.TILT_X] * sign;
  q[SCRATCH + 1] = drift[DRIFT.TILT_Y] * sign;
  q[SCRATCH + 2] = drift[DRIFT.TILT_Z] * sign;
  q[SCRATCH + 3] = 1 - weight + drift[DRIFT.TILT_W] * sign;
  normalize(SCRATCH);
  // The place from the mount's (weight 0) to the target's (1), less the tilt × the mount's place:
  // the presentation turns that by the tilt
  const values = presentation.values;
  const mx = values[PRESENTATION.X];
  const my = values[PRESENTATION.Y];
  const mz = values[PRESENTATION.Z];
  q[V] = mx;
  q[V + 1] = my;
  q[V + 2] = mz;
  rotate(SCRATCH, V, false);
  values[PRESENTATION.TILT_X] = q[SCRATCH];
  values[PRESENTATION.TILT_Y] = q[SCRATCH + 1];
  values[PRESENTATION.TILT_Z] = q[SCRATCH + 2];
  values[PRESENTATION.TILT_W] = q[SCRATCH + 3];
  const rest = 1 - weight;
  drift[DRIFT.MOVE_X] = drift[DRIFT.PLACE_X] * weight + mx * rest - q[V];
  drift[DRIFT.MOVE_Y] = drift[DRIFT.PLACE_Y] * weight + my * rest - q[V + 1];
  drift[DRIFT.MOVE_Z] = drift[DRIFT.PLACE_Z] * weight + mz * rest - q[V + 2];
  values[PRESENTATION.DRIFT_X] = drift[DRIFT.MOVE_X] + drift[DRIFT.HEIGHT_X];
  values[PRESENTATION.DRIFT_Y] = drift[DRIFT.MOVE_Y] + drift[DRIFT.HEIGHT_Y];
  values[PRESENTATION.DRIFT_Z] = drift[DRIFT.MOVE_Z] + drift[DRIFT.HEIGHT_Z];
  presentation.dirty = true;
};
