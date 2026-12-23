// Inertialization (p384 Phase 3, G13; Bollo, "Inertialization: High-Performance Animation
// Transitions in Gears of War", GDC 2018): a switch shown at once, the difference between the pose
// shown before it and the new one decayed to nothing over the transition's time, so the new
// AnimState is the only one sampled. Per bone and channel (translation, rotation as an axis and
// angle, scale) the offset's size `x0` and its velocity `v0` (from the two poses shown before)
// start a quintic that reaches 0 with no velocity or acceleration at `t1`:
// - `v0` is clamped to 0 when the offset grows (the old pose moving away), so it never overshoots.
// - `t1` is the transition's time, shortened to `-5 x0 / v0` when the velocity would get there
//   first, and the start's acceleration `a0` is kept at 0 or more.
// The offset's direction is fixed at the start; a request mid-decay starts from the pose as shown,
// the old offset in it. Import-free and allocation-free: the curves are in a `Float32Array` per
// layer, the times in `input` (doubles kept off the call boundaries).
import type { BoneList } from '../ClipBinding';

const TRS_FLOATS = 10;
/** A channel: its direction (an axis for a rotation), x0, v0, a0, t1 */
const CHANNEL = { DIR: 0, X0: 3, V0: 4, A0: 5, T1: 6 } as const;
const CHANNEL_FLOATS = 7;
/** Translation, rotation, scale */
const BONE_FLOATS = CHANNEL_FLOATS * 3;
/** Under it an offset is none (metres, radians, scale) */
const EPSILON = 1e-6;
/** Seconds within which the curves count as ended (frames' deltas summed in floats fall short) */
const END_SLACK = 1e-9;

/**
 * `InertializationState.input`'s slots: the transition's time (s), the time between the two poses
 * shown before the request (s, 0: no velocity), this frame's advance (s), the time since the
 * request (s), when the last curve ends (s, 0 when none runs), and the module's own passing slots
 * (a channel's offset now and a frame before at a start, a curve's offset at a time: a double
 * argument or result of a call V8 doesn't inline is boxed).
 * @internal
 */
export const INERTIA_INPUT = {
  DURATION: 0,
  PREVIOUS_DT: 1,
  DT: 2,
  ELAPSED: 3,
  END: 4,
  OFFSET: 5,
  OFFSET_BEFORE: 6,
} as const;

/**
 * A layer's inertialization: a curve per bone and channel.
 * @internal
 */
export type InertializationState = {
  readonly channels: Float32Array;
  /** {@link INERTIA_INPUT}'s slots. */
  readonly input: Float64Array;
};

/**
 * An inertialization for a rig of `boneCount` bones, none running.
 * @internal
 */
export const createInertialization = (boneCount: number): InertializationState => ({
  channels: new Float32Array(boneCount * BONE_FLOATS),
  input: new Float64Array(7),
});

/**
 * Whether a curve is running.
 * @internal
 */
export const isInertializing = (state: InertializationState) => state.input[INERTIA_INPUT.END] > 0;

/**
 * Stops the curves (the pose as sampled from then).
 * @internal
 */
export const stopInertialization = (state: InertializationState) => {
  state.input[INERTIA_INPUT.END] = 0;
};

/** A channel's curve from its offset now (`input[OFFSET]`, ≥ 0) and a frame before along the same
 * direction (`input[OFFSET_BEFORE]`); its end (0 for none) moves `input[END]` on */
const setCurve = (channels: Float32Array, c: number, input: Float64Array) => {
  const x0 = input[INERTIA_INPUT.OFFSET];
  const xBefore = input[INERTIA_INPUT.OFFSET_BEFORE];
  const duration = input[INERTIA_INPUT.DURATION];
  if (!(x0 > EPSILON) || !(duration > 0)) {
    channels[c + CHANNEL.T1] = 0;
    return;
  }
  const dt = input[INERTIA_INPUT.PREVIOUS_DT];
  let v0 = dt > 0 ? (x0 - xBefore) / dt : 0;
  // An offset growing would overshoot: it starts still instead
  if (v0 > 0) v0 = 0;
  let t1 = duration;
  if (v0 < 0) t1 = Math.min(t1, (-5 * x0) / v0);
  const a0 = Math.max(0, (-8 * v0 * t1 - 20 * x0) / (t1 * t1));
  channels[c + CHANNEL.X0] = x0;
  channels[c + CHANNEL.V0] = v0;
  channels[c + CHANNEL.A0] = a0;
  channels[c + CHANNEL.T1] = t1;
  if (t1 > input[INERTIA_INPUT.END]) input[INERTIA_INPUT.END] = t1;
};

/** A vector channel (translation at 0, scale at 7) of bone at `p` */
const startVector = (
  channels: Float32Array,
  c: number,
  previous: Float32Array,
  beforePrevious: Float32Array,
  target: Float32Array,
  p: number,
  input: Float64Array
) => {
  const dx = previous[p] - target[p];
  const dy = previous[p + 1] - target[p + 1];
  const dz = previous[p + 2] - target[p + 2];
  const x0 = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (!(x0 > EPSILON)) {
    input[INERTIA_INPUT.OFFSET] = 0;
    setCurve(channels, c, input);
    return;
  }
  const nx = dx / x0;
  const ny = dy / x0;
  const nz = dz / x0;
  channels[c] = nx;
  channels[c + 1] = ny;
  channels[c + 2] = nz;
  const xBefore =
    (beforePrevious[p] - target[p]) * nx +
    (beforePrevious[p + 1] - target[p + 1]) * ny +
    (beforePrevious[p + 2] - target[p + 2]) * nz;
  input[INERTIA_INPUT.OFFSET] = x0;
  input[INERTIA_INPUT.OFFSET_BEFORE] = xBefore;
  setCurve(channels, c, input);
};

/** The rotation channel of the bone whose quaternion is at `p`: the offset `previous × target⁻¹`
 * as an axis and angle, the one before as its twist about that axis */
const startRotation = (
  channels: Float32Array,
  c: number,
  previous: Float32Array,
  beforePrevious: Float32Array,
  target: Float32Array,
  p: number,
  input: Float64Array
) => {
  // target⁻¹ (unit: the conjugate)
  const tx = -target[p];
  const ty = -target[p + 1];
  const tz = -target[p + 2];
  const tw = target[p + 3];
  let ax = previous[p];
  let ay = previous[p + 1];
  let az = previous[p + 2];
  let aw = previous[p + 3];
  // previous × target⁻¹
  let x = aw * tx + ax * tw + ay * tz - az * ty;
  let y = aw * ty - ax * tz + ay * tw + az * tx;
  let z = aw * tz + ax * ty - ay * tx + az * tw;
  let w = aw * tw - ax * tx - ay * ty - az * tz;
  if (w < 0) {
    x = -x;
    y = -y;
    z = -z;
    w = -w;
  }
  const sine = Math.sqrt(x * x + y * y + z * z);
  const x0 = 2 * Math.atan2(sine, w);
  if (!(x0 > EPSILON)) {
    input[INERTIA_INPUT.OFFSET] = 0;
    setCurve(channels, c, input);
    return;
  }
  const nx = x / sine;
  const ny = y / sine;
  const nz = z / sine;
  channels[c] = nx;
  channels[c + 1] = ny;
  channels[c + 2] = nz;
  ax = beforePrevious[p];
  ay = beforePrevious[p + 1];
  az = beforePrevious[p + 2];
  aw = beforePrevious[p + 3];
  const bx = aw * tx + ax * tw + ay * tz - az * ty;
  const by = aw * ty - ax * tz + ay * tw + az * tx;
  const bz = aw * tz + ax * ty - ay * tx + az * tw;
  const bw = aw * tw - ax * tx - ay * ty - az * tz;
  // On the offset's hemisphere, its twist about the offset's axis
  const sign = bx * x + by * y + bz * z + bw * w < 0 ? -1 : 1;
  const xBefore = 2 * Math.atan2((bx * nx + by * ny + bz * nz) * sign, bw * sign);
  input[INERTIA_INPUT.OFFSET] = x0;
  input[INERTIA_INPUT.OFFSET_BEFORE] = xBefore;
  setCurve(channels, c, input);
};

/**
 * Starts the curves from the pose shown last (`previous`), the one before it (`beforePrevious`,
 * `input[PREVIOUS_DT]` seconds earlier: 0 for none) and the new `target`, each 10 floats a bone,
 * over `input[DURATION]` seconds; a bone at 0 in `mask`, or outside `bones`, gets none (every
 * bone is visited: a switch's start, not a frame's, so a list that grows later finds no old
 * curve). The curves are evaluated from the next {@link applyInertialization}, which advances
 * first.
 * @internal
 * @param bones the bones that get curves (default: every bone)
 */
export const startInertialization = (
  state: InertializationState,
  previous: Float32Array,
  beforePrevious: Float32Array,
  target: Float32Array,
  mask: Float32Array | null,
  bones?: BoneList | null
) => {
  const { channels, input } = state;
  const boneCount = channels.length / BONE_FLOATS;
  input[INERTIA_INPUT.END] = 0;
  const includes = bones ? bones.includes : null;
  for (let b = 0; b < boneCount; b++) {
    const o = b * BONE_FLOATS;
    if ((mask && !(mask[b] > 0)) || (includes && !includes[b])) {
      channels[o + CHANNEL.T1] = 0;
      channels[o + CHANNEL_FLOATS + CHANNEL.T1] = 0;
      channels[o + 2 * CHANNEL_FLOATS + CHANNEL.T1] = 0;
      continue;
    }
    const p = b * TRS_FLOATS;
    startVector(channels, o, previous, beforePrevious, target, p, input);
    startRotation(channels, o + CHANNEL_FLOATS, previous, beforePrevious, target, p + 3, input);
    startVector(channels, o + 2 * CHANNEL_FLOATS, previous, beforePrevious, target, p + 7, input);
  }
  input[INERTIA_INPUT.ELAPSED] = 0;
};

/** A channel's offset at `input[ELAPSED]` into `input[OFFSET]` (0 past its end) */
const evaluateCurve = (channels: Float32Array, c: number, input: Float64Array) => {
  const t = input[INERTIA_INPUT.ELAPSED];
  const t1 = channels[c + CHANNEL.T1];
  if (!(t < t1)) {
    input[INERTIA_INPUT.OFFSET] = 0;
    return;
  }
  const x0 = channels[c + CHANNEL.X0];
  const v0 = channels[c + CHANNEL.V0];
  const a0 = channels[c + CHANNEL.A0];
  const t2 = t1 * t1;
  const t3 = t2 * t1;
  const a = -(a0 * t2 + 6 * v0 * t1 + 12 * x0) / (2 * t3 * t2);
  const b = (3 * a0 * t2 + 16 * v0 * t1 + 30 * x0) / (2 * t2 * t2);
  const k = -(3 * a0 * t2 + 12 * v0 * t1 + 20 * x0) / (2 * t3);
  input[INERTIA_INPUT.OFFSET] = ((((a * t + b) * t + k) * t + a0 * 0.5) * t + v0) * t + x0;
};

/**
 * Advances the curves by `input[DT]` and adds their offsets to `pose` (10 floats a bone), in
 * place: a rotation's offset turns the bone's rotation from the left (`offset × rotation`). With
 * a bone list, its bones' only (the list the curves were started for, or one inside it).
 * @internal
 * @param bones the bones to offset (default: every bone)
 * @returns whether a curve still runs (false once the last has ended: stopped then)
 */
export const applyInertialization = (
  state: InertializationState,
  pose: Float32Array,
  bones?: BoneList | null
) => {
  const { channels, input } = state;
  const t = (input[INERTIA_INPUT.ELAPSED] += input[INERTIA_INPUT.DT]);
  if (!(t < input[INERTIA_INPUT.END] - END_SLACK)) {
    input[INERTIA_INPUT.END] = 0;
    return false;
  }
  const indices = bones ? bones.indices : null;
  const count = indices ? indices.length : channels.length / BONE_FLOATS;
  for (let i = 0; i < count; i++) {
    const b = indices ? indices[i] : i;
    const o = b * BONE_FLOATS;
    const p = b * TRS_FLOATS;
    evaluateCurve(channels, o, input);
    let x = input[INERTIA_INPUT.OFFSET];
    if (x !== 0) {
      pose[p] += channels[o] * x;
      pose[p + 1] += channels[o + 1] * x;
      pose[p + 2] += channels[o + 2] * x;
    }
    const r = o + CHANNEL_FLOATS;
    evaluateCurve(channels, r, input);
    x = input[INERTIA_INPUT.OFFSET];
    if (x !== 0) {
      const half = x * 0.5;
      const s = Math.sin(half);
      const ox = channels[r] * s;
      const oy = channels[r + 1] * s;
      const oz = channels[r + 2] * s;
      const ow = Math.cos(half);
      const q = p + 3;
      const bx = pose[q];
      const by = pose[q + 1];
      const bz = pose[q + 2];
      const bw = pose[q + 3];
      pose[q] = ow * bx + ox * bw + oy * bz - oz * by;
      pose[q + 1] = ow * by - ox * bz + oy * bw + oz * bx;
      pose[q + 2] = ow * bz + ox * by - oy * bx + oz * bw;
      pose[q + 3] = ow * bw - ox * bx - oy * by - oz * bz;
    }
    const k = o + 2 * CHANNEL_FLOATS;
    evaluateCurve(channels, k, input);
    x = input[INERTIA_INPUT.OFFSET];
    if (x !== 0) {
      pose[p + 7] += channels[k] * x;
      pose[p + 8] += channels[k + 1] * x;
      pose[p + 9] += channels[k + 2] * x;
    }
  }
  return true;
};
