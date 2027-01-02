// `UPRIGHT`'s frame (p385 L26; split out of `RootTilt.ts` by p406 Phase 5 so the ragdoll's
// runtime reads it without the graph's compile): the root's world rotation and up read from its
// matrix, the shortest rotation that rights it (the tilt Q⁻¹ R Q in the root's space), the ground
// under its centre (the capsule's lowest point at its tilt, (half height - radius) |cos tilt| +
// radius under its centre: a character's numbers, else the mount's height) and a clip's root path
// turned as the visual (the drift's tilt × the mount's and drift's yaw) and scaled. `RootTilt.ts`'
// tilt and the ragdoll's hand-over (`RagdollHandOver.ts`) both go through it, so the hand-over's
// start frame is `UPRIGHT`'s, value for value. The maths goes through `UPRIGHT_SCRATCH`, which
// `RootTilt.ts` shares (its lean's quaternions at 24 and 28): no double crosses a call.
import { PRESENTATION, type AnimationData } from '../AnimationTypes';
import { CHARACTER_FACT_NUMBER, DRIFT, type AnimGraphInstance } from './AnimGraphSeam';
import { multiplyInverseQuat, multiplyQuat } from './PoseMath';

/** Quaternions at 0 (the root's rotation), 4 (the righting, then the tilt), 8 (scratch), 12
 * (the visual's yaw), 24 (the lean in the root's space) and 28 (the lean × the tilt); vectors at
 * 16 and 20 */
const q = new Float64Array(32);
/**
 * `UPRIGHT`'s and the tilt's scratch quaternions and vectors (`RootTilt.ts` shares it).
 * @internal
 */
export const UPRIGHT_SCRATCH = q;
/**
 * `UPRIGHT_SCRATCH`'s offsets: the root's rotation, the righting then the tilt, scratch, the
 * visual's yaw, two vectors, the lean in the root's space and the lean × the tilt.
 * @internal
 */
export const UPRIGHT_SLOT = {
  ROOT: 0,
  TILT: 4,
  SCRATCH: 8,
  YAW: 12,
  V: 16,
  W: 20,
  LEAN: 24,
  LEANED: 28,
} as const;
const { ROOT, TILT, SCRATCH, YAW, V, W } = UPRIGHT_SLOT;

/**
 * Rotates the vector at `q[v]` by the unit quaternion at `q[r]` (its inverse with `inverse`), in
 * place
 * @internal
 */
export const rotate = (r: number, v: number, inverse: boolean) => {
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

/**
 * Normalizes the quaternion at `q[o]`
 * @internal
 */
export const normalize = (o: number) => {
  const length = Math.sqrt(q[o] * q[o] + q[o + 1] * q[o + 1] + q[o + 2] * q[o + 2] + q[o + 3] ** 2);
  q[o] /= length;
  q[o + 1] /= length;
  q[o + 2] /= length;
  q[o + 3] /= length;
};

/**
 * The shortest rotation from up (0, 1, 0) to the unit vector at `q[v]`, into `q[o]` (a quarter
 * turn about x for straight down)
 * @internal
 */
export const writeFromUp = (v: number, o: number) => {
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

/**
 * The root's world rotation (its matrix's columns normalized) into `q[ROOT]`, its scale (the up
 * column's length) into `q[W + 3]`, and its world up into `q[W]`
 * @internal
 */
export const readRoot = (e: ArrayLike<number>) => {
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

/**
 * `UPRIGHT`'s righting and ground into the drift (the tilt, and the place at the ground under the
 * root's centre), after `readRoot`; leaves the righted root (R Q, the world) in `q[SCRATCH]`
 * @internal
 */
export const writeUprightGround = (data: AnimationData, instance: AnimGraphInstance) => {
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
};

/**
 * A root path offset (`q[V]`, the root's ground plane, the rig's units) turned as the visual (the
 * drift's tilt × the mount's and drift's yaw), scaled by the mount's scale and added to the drift's
 * place
 * @internal
 */
export const addUprightPath = (data: AnimationData, instance: AnimGraphInstance) => {
  const { drift } = instance;
  const values = data.presentation!.values;
  const scale = values[PRESENTATION.SCALE];
  q[V] *= scale;
  q[V + 1] = 0;
  q[V + 2] *= scale;
  const halfYaw = (values[PRESENTATION.YAW] + values[PRESENTATION.DRIFT_YAW]) / 2;
  q[YAW] = 0;
  q[YAW + 1] = Math.sin(halfYaw);
  q[YAW + 2] = 0;
  q[YAW + 3] = Math.cos(halfYaw);
  q[TILT] = drift[DRIFT.TILT_X];
  q[TILT + 1] = drift[DRIFT.TILT_Y];
  q[TILT + 2] = drift[DRIFT.TILT_Z];
  q[TILT + 3] = drift[DRIFT.TILT_W];
  rotate(YAW, V, false);
  rotate(TILT, V, false);
  drift[DRIFT.PLACE_X] += q[V];
  drift[DRIFT.PLACE_Y] += q[V + 1];
  drift[DRIFT.PLACE_Z] += q[V + 2];
};

// p406 Phase 5 (T2)
/**
 * `UPRIGHT`'s righting of the root as its world matrix is now (update it first), for a ragdoll's
 * hand-over into a get-up: the tilt and the ground under the root's centre into the drift's
 * `TILT_*` and `PLACE_*`, and the righted root's heading in the world (radians about +y, 0 along
 * +z, positive toward +x) into `out[0]`.
 * @internal
 */
export const writeUprightFrame = (
  data: AnimationData,
  instance: AnimGraphInstance,
  out: Float64Array
) => {
  readRoot(data.root.matrixWorld.elements);
  writeUprightGround(data, instance);
  // +z turned by the righted root
  const x = q[SCRATCH];
  const y = q[SCRATCH + 1];
  const z = q[SCRATCH + 2];
  const w = q[SCRATCH + 3];
  out[0] = Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y));
};

/**
 * Adds a clip's root path (`path[0]`, `path[1]`: its ground offset x and z, the rig's units) to the
 * drift's place as `UPRIGHT` does, turned by the drift's tilt and the presentation's yaw and drift
 * yaw and scaled by its scale: `writeUprightFrame`'s place, then this with the clip's start less its
 * end, is where `UPRIGHT` puts the clip's first frame.
 * @internal
 */
export const addUprightRootPath = (
  data: AnimationData,
  instance: AnimGraphInstance,
  path: Float64Array
) => {
  q[V] = path[0];
  q[V + 2] = path[1];
  addUprightPath(data, instance);
};
