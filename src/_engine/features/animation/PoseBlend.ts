// The evaluator's sampling and blending (p382 Phase 3, E5): clips sampled straight into a pose
// accumulator by weight, then resolved into a pose (10 floats a bone: translation, rotation x, y,
// z, w, scale) and the morph target weights (the rig's `restWeights` layout; step 3). Import-free:
// no three.
//
// What Phase 0's spike left as headroom, taken: a clip adds only the channels it tracks (no
// scratch pose filled with the rest pose and blended over every bone per clip), and the rest pose
// fills each channel's missing weight once, at the resolve. The result is the spike's: an
// untracked channel counts at rest in the weighted average, as glTF and three's mixer have it.
//
// Rotations between two keys: nlerp, or slerp when the keys are wider apart than
// SLERP_MIN_DOT (Phase 0: nlerp on `Jog_Fwd_Loop`'s 61° key step is 2.5 mm off slerp; 1.5 % of
// p381's rotation key steps are over 20°). Blended: a normalized sum with a hemisphere check.
//
// Nothing allocates per call. V8 boxes a double passed to or returned from a function it doesn't
// inline (a 16-byte HeapNumber, Phase 0), so a sample's time and weight reach `accumulateClip`
// through the accumulator's `input`, never as arguments; the unit tests can't see a boxed double,
// the bench (`devTools/bench/animationBench.ts`) can.
import { CLIP_TRACK_PATH } from './ClipFormat';
import type { AnimationRig } from './AnimationTypes';
import type { BoneList, BoundClip } from './ClipBinding';

const TRS_FLOATS = 10;
/** A bone's channels in the accumulator's weights: translation, rotation, scale */
const CHANNELS = 3;

/**
 * Between two rotation keys whose dot product is under this (a turn over 15°), the sampler
 * slerps; under it nlerp is within 7.2e-5 rad of slerp, inside the asset pipeline's 1e-4.
 * @internal
 */
export const SLERP_MIN_DOT = Math.cos((7.5 * Math.PI) / 180);

/**
 * `PoseAccumulator.input`'s slots: the next {@link accumulateClip}'s clip time (seconds, the clip's
 * own: its `start` to `start + duration`), weight, in place (1: its top bones' translations keep
 * their rest x and z, the ground plane of the instance root's space, so the clip's root motion
 * doesn't move the skin away from its entity; else 0) and yaw (radians, positive left: a turn
 * about the root's y taken out of its top bones' rotations, the clip's root turn so far, which a
 * graph's drift shows instead; 0 after a reset), and the weights added since the reset.
 * @internal
 */
export const POSE_INPUT = { TIME: 0, WEIGHT: 1, IN_PLACE: 2, TOTAL: 3, YAW: 4 } as const;

/**
 * A pose being blended: clips' samples summed by weight. Its owner resets it for a rig, sets
 * `input`'s slots before each clip it adds, and resolves it into a pose. Evaluation is
 * sequential, so one serves every instance (it grows for a larger rig).
 * @internal
 */
export type PoseAccumulator = {
  /** The bones of the rig it was last reset for. */
  boneCount: number;
  /** That rig's rest pose, or the reference it was reset with (10 floats a bone): what an
   * untracked channel resolves to. */
  rest: Float32Array;
  /** That rig's morph target weights at rest. */
  restWeights: Float32Array;
  /** 10 floats a bone: each channel's weighted sum. */
  sums: Float32Array;
  /** 3 floats a bone: the weight each channel (translation, rotation, scale) got. */
  weights: Float32Array;
  /** Each morph target weight's weighted sum, and the weight it got. */
  morphSums: Float32Array;
  morphTotals: Float32Array;
  /** {@link POSE_INPUT}'s slots (doubles kept off the call boundaries). */
  readonly input: Float64Array;
  /** Each time group's key and the fraction to the next, for the clip being added (scratch). */
  groupKeys: Uint32Array;
  groupFractions: Float64Array;
};

/**
 * An empty pose accumulator ({@link resetPoseAccumulator} sizes it for a rig).
 * @internal
 */
export const createPoseAccumulator = (): PoseAccumulator => ({
  boneCount: 0,
  rest: new Float32Array(0),
  restWeights: new Float32Array(0),
  sums: new Float32Array(0),
  weights: new Float32Array(0),
  morphSums: new Float32Array(0),
  morphTotals: new Float32Array(0),
  input: new Float64Array(5),
  groupKeys: new Uint32Array(16),
  groupFractions: new Float64Array(16),
});

/**
 * Empties an accumulator for a rig: no clip added, no weight. Grows it for a rig larger than any
 * before (an allocation only then). Keeps the rig's rest pose and weights until the next reset: the
 * channels the clips don't track resolve to them.
 * @internal
 * @param reference a pose (as the rig's `restTRS`) the untracked channels resolve to in place of
 * the rest pose: an additive layer's reference, so they add nothing
 */
export const resetPoseAccumulator = (
  acc: PoseAccumulator,
  rig: AnimationRig,
  reference?: Float32Array
) => {
  const { restWeights } = rig;
  const restTRS = reference ?? rig.restTRS;
  const boneCount = restTRS.length / TRS_FLOATS;
  if (acc.sums.length < restTRS.length) {
    acc.sums = new Float32Array(restTRS.length);
    acc.weights = new Float32Array(boneCount * CHANNELS);
  }
  if (acc.morphSums.length < restWeights.length) {
    acc.morphSums = new Float32Array(restWeights.length);
    acc.morphTotals = new Float32Array(restWeights.length);
  }
  acc.boneCount = boneCount;
  acc.rest = restTRS;
  acc.restWeights = restWeights;
  acc.sums.fill(0, 0, restTRS.length);
  acc.weights.fill(0, 0, boneCount * CHANNELS);
  acc.morphSums.fill(0, 0, restWeights.length);
  acc.morphTotals.fill(0, 0, restWeights.length);
  acc.input[POSE_INPUT.TOTAL] = 0;
  acc.input[POSE_INPUT.YAW] = 0;
};

/** Each time group's key before `acc.input`'s time and the fraction to the next one, into the
 * accumulator's scratch */
const findKeys = (clip: BoundClip, acc: PoseAccumulator) => {
  const time = acc.input[POSE_INPUT.TIME];
  const { data, groupTimes, groupKeyCounts, groupFrames, frameKeys, frameRate, frameCount } = clip;
  const { groupKeys, groupFractions } = acc;
  let frame = 0;
  if (frameRate > 0) {
    frame = Math.floor((time - clip.start) * frameRate);
    if (frame < 0) frame = 0;
    else if (frame > frameCount) frame = frameCount;
  }
  for (let g = 0; g < groupTimes.length; g++) {
    const at = groupTimes[g];
    const last = groupKeyCounts[g] - 1;
    let k = 0;
    if (groupFrames[g] >= 0) {
      k = frameKeys[groupFrames[g] + frame];
    } else {
      // The last key at or before the time, by bisection
      let high = last;
      while (k < high) {
        const mid = (k + high + 1) >> 1;
        if (data[at + mid] <= time) k = mid;
        else high = mid - 1;
      }
    }
    groupKeys[g] = k;
    if (k >= last) {
      groupFractions[g] = 0;
      continue;
    }
    const t0 = data[at + k];
    const fraction = (time - t0) / (data[at + k + 1] - t0);
    groupFractions[g] = fraction < 0 ? 0 : fraction > 1 ? 1 : fraction;
  }
};

/**
 * Samples a bound clip at `acc.input`'s time and adds it to the accumulator at its weight: each
 * track's value between its keys (`LINEAR`: translations, scales and morph target weights lerped,
 * rotations nlerped, or slerped over a wide step; `STEP`: the key before), held at its first and
 * last key outside them. Only the channels the clip tracks get its weight; the others count at rest when
 * resolved. A weight of 0 or less adds nothing.
 * @internal
 */
export const accumulateClip = (acc: PoseAccumulator, clip: BoundClip) => {
  const { input } = acc;
  const weight = input[POSE_INPUT.WEIGHT];
  if (!(weight > 0)) return;
  input[POSE_INPUT.TOTAL] += weight;
  const { groupTimes } = clip;
  if (acc.groupKeys.length < groupTimes.length) {
    acc.groupKeys = new Uint32Array(groupTimes.length);
    acc.groupFractions = new Float64Array(groupTimes.length);
  }
  findKeys(clip, acc);

  const { data, trackBones, trackPaths, trackSteps, trackGroups, trackValues, trackRoots } = clip;
  const { sums, weights, groupKeys, groupFractions, rest } = acc;
  const inPlace = input[POSE_INPUT.IN_PLACE] === 1;
  // The yaw taken out: a turn of -yaw about y before each top bone's rotation
  const yaw = input[POSE_INPUT.YAW];
  const yawSin = yaw === 0 ? 0 : Math.sin(-yaw / 2);
  const yawCos = yaw === 0 ? 1 : Math.cos(-yaw / 2);
  for (let i = 0; i < trackBones.length; i++) {
    const bone = trackBones[i];
    const path = trackPaths[i];
    const g = trackGroups[i];
    const isRotation = path === CLIP_TRACK_PATH.ROTATION;
    const size = isRotation ? 4 : 3;
    const a = trackValues[i] + groupKeys[g] * size;
    const t = trackSteps[i] === 1 ? 0 : groupFractions[g];
    const o = bone * TRS_FLOATS + (path === CLIP_TRACK_PATH.TRANSLATION ? 0 : isRotation ? 3 : 7);
    // The paths are the channels' order: translation, rotation, scale
    weights[bone * CHANNELS + path] += weight;

    if (!isRotation) {
      let x = data[a];
      let y = data[a + 1];
      let z = data[a + 2];
      if (t > 0) {
        x += (data[a + 3] - x) * t;
        y += (data[a + 4] - y) * t;
        z += (data[a + 5] - z) * t;
      }
      if (inPlace && trackRoots[i] === 1) {
        x = rest[o];
        z = rest[o + 2];
      }
      sums[o] += x * weight;
      sums[o + 1] += y * weight;
      sums[o + 2] += z * weight;
      continue;
    }

    let x = data[a];
    let y = data[a + 1];
    let z = data[a + 2];
    let w = data[a + 3];
    if (t > 0) {
      const b = a + 4;
      let dot = x * data[b] + y * data[b + 1] + z * data[b + 2] + w * data[b + 3];
      // The shorter way round
      const sign = dot < 0 ? -1 : 1;
      dot *= sign;
      let wa = 1 - t;
      let wb = t;
      if (dot < SLERP_MIN_DOT) {
        const theta = Math.acos(dot);
        const sin = Math.sin(theta);
        wa = Math.sin(wa * theta) / sin;
        wb = Math.sin(t * theta) / sin;
      }
      wb *= sign;
      x = x * wa + data[b] * wb;
      y = y * wa + data[b + 1] * wb;
      z = z * wa + data[b + 2] * wb;
      w = w * wa + data[b + 3] * wb;
      // For nlerp; a blend of several is normalized again at the resolve
      const inv = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
      x *= inv;
      y *= inv;
      z *= inv;
      w *= inv;
    }
    if (yawSin !== 0 && trackRoots[i] === 2) {
      const tx = yawCos * x + yawSin * z;
      const ty = yawCos * y + yawSin * w;
      const tz = yawCos * z - yawSin * x;
      w = yawCos * w - yawSin * y;
      x = tx;
      y = ty;
      z = tz;
    }
    // Into the sums' hemisphere: q and -q are one rotation
    const along = sums[o] * x + sums[o + 1] * y + sums[o + 2] * z + sums[o + 3] * w;
    const signed = along < 0 ? -weight : weight;
    sums[o] += x * signed;
    sums[o + 1] += y * signed;
    sums[o + 2] += z * signed;
    sums[o + 3] += w * signed;
  }

  const { weightSlots, weightCounts, weightSteps, weightGroups, weightValues } = clip;
  const { morphSums, morphTotals } = acc;
  for (let i = 0; i < weightSlots.length; i++) {
    const g = weightGroups[i];
    const count = weightCounts[i];
    const slot = weightSlots[i];
    const a = weightValues[i] + groupKeys[g] * count;
    const t = weightSteps[i] === 1 ? 0 : groupFractions[g];
    for (let k = 0; k < count; k++) {
      const value = t > 0 ? data[a + k] + (data[a + count + k] - data[a + k]) * t : data[a + k];
      morphSums[slot + k] += value * weight;
      morphTotals[slot + k] += weight;
    }
  }
};

/**
 * Resolves an accumulator into a pose and morph target weights: each channel the weighted average
 * of the clips added, the part of the total weight a channel didn't get filled by the rest pose
 * (an untracked bone's channel, or weight, counts at rest), rotations normalized. The clips'
 * weights needn't sum to 1. With no weight added, the rest pose and weights. With a bone list,
 * only its bones are written: the others keep what `out` holds (the morph target weights are all
 * written either way).
 * @internal
 * @param out the pose (10 floats a bone of the rig it was reset for); may not be `acc.sums`
 * @param outWeights the morph target weights (the rig's `restWeights` layout)
 * @param bones the bones to resolve, of the rig it was reset for (default: every bone)
 */
export const resolvePose = (
  acc: PoseAccumulator,
  out: Float32Array,
  outWeights: Float32Array,
  bones?: BoneList
) => {
  const total = acc.input[POSE_INPUT.TOTAL];
  const { sums, weights, boneCount, rest: restTRS, restWeights, morphSums, morphTotals } = acc;
  const indices = bones ? bones.indices : null;
  const count = indices ? indices.length : boneCount;
  if (!(total > 0)) {
    for (let i = 0; i < count; i++) {
      const o = (indices ? indices[i] : i) * TRS_FLOATS;
      for (let c = 0; c < TRS_FLOATS; c++) out[o + c] = restTRS[o + c];
    }
    for (let i = 0; i < restWeights.length; i++) outWeights[i] = restWeights[i];
    return;
  }
  for (let i = 0; i < restWeights.length; i++) {
    const missing = total - morphTotals[i];
    outWeights[i] = (morphSums[i] + restWeights[i] * (missing > 0 ? missing : 0)) / total;
  }
  const inv = 1 / total;
  for (let i = 0; i < count; i++) {
    const bone = indices ? indices[i] : i;
    const o = bone * TRS_FLOATS;
    const c = bone * CHANNELS;

    let missing = total - weights[c];
    if (missing < 0) missing = 0;
    out[o] = (sums[o] + restTRS[o] * missing) * inv;
    out[o + 1] = (sums[o + 1] + restTRS[o + 1] * missing) * inv;
    out[o + 2] = (sums[o + 2] + restTRS[o + 2] * missing) * inv;

    missing = total - weights[c + 2];
    if (missing < 0) missing = 0;
    out[o + 7] = (sums[o + 7] + restTRS[o + 7] * missing) * inv;
    out[o + 8] = (sums[o + 8] + restTRS[o + 8] * missing) * inv;
    out[o + 9] = (sums[o + 9] + restTRS[o + 9] * missing) * inv;

    let x = sums[o + 3];
    let y = sums[o + 4];
    let z = sums[o + 5];
    let w = sums[o + 6];
    missing = total - weights[c + 1];
    if (missing > 0) {
      const rx = restTRS[o + 3];
      const ry = restTRS[o + 4];
      const rz = restTRS[o + 5];
      const rw = restTRS[o + 6];
      const signed = x * rx + y * ry + z * rz + w * rw < 0 ? -missing : missing;
      x += rx * signed;
      y += ry * signed;
      z += rz * signed;
      w += rw * signed;
    }
    // Not Math.hypot: V8's is many times slower than this
    const length = Math.sqrt(x * x + y * y + z * z + w * w);
    if (length < 1e-8) {
      // Opposite rotations at equal weights: no average, the rest rotation
      out[o + 3] = restTRS[o + 3];
      out[o + 4] = restTRS[o + 4];
      out[o + 5] = restTRS[o + 5];
      out[o + 6] = restTRS[o + 6];
      continue;
    }
    const invLength = 1 / length;
    out[o + 3] = x * invLength;
    out[o + 4] = y * invLength;
    out[o + 5] = z * invLength;
    out[o + 6] = w * invLength;
  }
};

// p382 Phase 4
/**
 * Writes the blend of two poses (10 floats a bone, as a rig's `restTRS`) at `amount[0]` (0: `a`,
 * 1: `b`) into `out`: translations and scales lerped, rotations nlerped the shorter way round. A
 * simulated prop's pose between two of its steps, at the step clock its bodies are shown at.
 * `out` may be `a` or `b`. With a bone list, only its bones are written.
 * @internal
 * @param amount the blend in its slot 0 (a typed array: a double passed as an argument is boxed)
 * @param bones the bones to blend (default: every bone)
 */
export const blendPoses = (
  a: Float32Array,
  b: Float32Array,
  amount: Float64Array,
  out: Float32Array,
  bones?: BoneList | null
) => {
  const t = amount[0];
  const indices = bones ? bones.indices : null;
  const count = indices ? indices.length : out.length / TRS_FLOATS;
  for (let i = 0; i < count; i++) {
    const o = (indices ? indices[i] : i) * TRS_FLOATS;
    for (let c = 0; c < 3; c++) out[o + c] = a[o + c] + (b[o + c] - a[o + c]) * t;
    for (let c = 7; c < 10; c++) out[o + c] = a[o + c] + (b[o + c] - a[o + c]) * t;
    const dot =
      a[o + 3] * b[o + 3] + a[o + 4] * b[o + 4] + a[o + 5] * b[o + 5] + a[o + 6] * b[o + 6];
    const sign = dot < 0 ? -1 : 1;
    const x = a[o + 3] + (b[o + 3] * sign - a[o + 3]) * t;
    const y = a[o + 4] + (b[o + 4] * sign - a[o + 4]) * t;
    const z = a[o + 5] + (b[o + 5] * sign - a[o + 5]) * t;
    const w = a[o + 6] + (b[o + 6] * sign - a[o + 6]) * t;
    // Not Math.hypot: V8's is many times slower than this, and boxes its four doubles
    const length = Math.sqrt(x * x + y * y + z * z + w * w) || 1;
    out[o + 3] = x / length;
    out[o + 4] = y / length;
    out[o + 5] = z / length;
    out[o + 6] = w / length;
  }
};
