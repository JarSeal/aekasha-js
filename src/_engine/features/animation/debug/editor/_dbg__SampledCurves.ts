// p383 Phase 3 (sections 4 and 5)
/**
 * The animation editor's sampled curves, pure (no three): a clip, or a blend of clips (a crossfade),
 * sampled on a model's rig apart from the preview's instance (the evaluator's own binding, blend and
 * rig matrices, in place as the preview plays it), for the root its speed and turn on the ground and
 * for each foot its sole's height over the ground and its speed on the ground. A planted foot is at
 * its rest height and still on the ground (the root's travel counted), so a contact over a foot that
 * rises or slides shows, in a crossfade too.
 *
 * The root's travel: each clip's ground offset (`readRootOffsetX` / `Z`) and yaw at its time, their
 * changes from the last sample (across a loop's end, the rest of the clip and its start) blended by
 * the clips' weights: the blend moves at the mean of the clips' velocities, as a body following it
 * would. One clip's travel is its offset.
 *
 * The sole is the lower of the foot and its toes, each over its height in the rig's rest pose
 * (where it stands on the ground: an ankle's height isn't the sole's): a walk's ankle rises 4 cm
 * through its contact as the heel peels off, its toes still down. Its ground speed is that part's in
 * the world as the clip travels: its place in the root's space plus the root's travel, the change
 * across its neighbouring samples over their time.
 */
import type { AnimationRig } from '../../AnimationTypes';
import { bindClip } from '../../ClipBinding';
import { readClipBuffer } from '../../ClipFormat';
import {
  createPoseAccumulator,
  POSE_INPUT,
  resetPoseAccumulator,
  accumulateClip,
  resolvePose,
} from '../../PoseBlend';
import { computeRigWorldMatrices } from '../../RigMatrices';
import {
  type ClipRootMotion,
  readRootOffsetX,
  readRootOffsetZ,
  readRootYaw,
  rootValue,
} from '../../RootMotion';

const MATRIX_FLOATS = 16;
const TRS_FLOATS = 10;
/** The most samples a clip gets: a long clip is sampled more sparsely than its frames */
const MAX_SAMPLES = 600;

/** A foot's curves over a clip. */
export type FootCurve = {
  /** The model's bone */
  bone: number;
  /** The sole's height (the lower of the foot and its toes) over its rest height at each sample,
   * metres */
  heights: Float32Array;
  /** The sole's speed on the ground at each sample, metres a second */
  speeds: Float32Array;
};

/** The root's curves: its speed on the ground and its turn. */
export type RootCurve = {
  /** Metres a second */
  speeds: Float32Array;
  /** Degrees a second, positive left */
  turns: Float32Array;
  maxSpeed: number;
  /** The largest turn either way */
  maxTurn: number;
};

/** The curves over the timeline, at the same samples. */
export type SampledCurves = {
  /** Seconds from the timeline's start */
  times: Float32Array;
  /** The root's, null when no clip's root moves or turns */
  root: RootCurve | null;
  feet: FootCurve[];
  /** The highest height and speed of every foot, for one scale */
  maxHeight: number;
  maxSpeed: number;
};

/** A clip sampled. */
export type SampledClip = {
  /** Its buffer and the rig of the import it's in */
  buffer: ArrayBuffer;
  clipRig: AnimationRig;
  /** Its length, seconds */
  duration: number;
  /** Its root's curves, null when it doesn't travel */
  motion: ClipRootMotion | null;
};

/** What `sampleClipCurves` samples. */
export type SampledCurvesInput = {
  /** The model's rig, the feet's bones in it */
  rig: AnimationRig;
  /** The clips: one, or a blend's */
  clips: readonly SampledClip[];
  /** The timeline's length, seconds */
  duration: number;
  /** Frames a second: a sample a frame */
  frameRate: number;
  /** Each clip's time and weight at a time of the timeline, into `out` (two slots a clip, in
   * `clips`' order); without it the one clip at the time, at weight 1 */
  readClips?: (time: number, out: Float64Array) => void;
  /** The feet's bones (-1: none, left out) and their toes' (-1: none) */
  feet: readonly { bone: number; toes: number }[];
};

/** A clip's root offset (x, z) and yaw at a time, into `out` */
const readRoot = (motion: ClipRootMotion | null, time: number, out: number[]) => {
  if (!motion) {
    out[0] = out[1] = out[2] = 0;
    return;
  }
  rootValue[0] = time;
  readRootOffsetX(motion);
  out[0] = rootValue[0];
  rootValue[0] = time;
  readRootOffsetZ(motion);
  out[1] = rootValue[0];
  rootValue[0] = time;
  readRootYaw(motion);
  out[2] = rootValue[0];
};

/** The rate of change at each sample across its neighbours (one side at the ends) of `values`,
 * `size` floats a sample, its length over `size` (a speed) or its first float (a turn) */
const getRates = (times: Float32Array, values: Float64Array, size: number, scale: number) => {
  const count = times.length;
  const rates = new Float32Array(count);
  for (let k = 0; k < count; k++) {
    const before = Math.max(0, k - 1);
    const after = Math.min(count - 1, k + 1);
    const span = times[after] - times[before];
    if (!(span > 0)) continue;
    if (size === 1) {
      rates[k] = ((values[after] - values[before]) / span) * scale;
      continue;
    }
    const dx = values[after * size] - values[before * size];
    const dz = values[after * size + 1] - values[before * size + 1];
    rates[k] = Math.sqrt(dx * dx + dz * dz) / span;
  }
  return rates;
};

const getMax = (values: Float32Array, isAbsolute = false) => {
  let max = 0;
  for (const value of values) max = Math.max(max, isAbsolute ? Math.abs(value) : value);
  return max;
};

/** The root's travel (x, z, yaw) at every sample, the clips' changes blended (see the file
 * comment) */
const sampleTravel = (
  clips: readonly SampledClip[],
  clipTimes: Float64Array,
  count: number
): Float64Array => {
  const travel = new Float64Array(count * 3);
  const now = [0, 0, 0];
  const before = [0, 0, 0];
  const end = [0, 0, 0];
  const slots = clips.length * 2;
  for (let k = 1; k < count; k++) {
    let total = 0;
    for (let c = 0; c < clips.length; c++) total += clipTimes[k * slots + c * 2 + 1];
    for (let axis = 0; axis < 3; axis++) travel[k * 3 + axis] = travel[(k - 1) * 3 + axis];
    if (!(total > 0)) continue;
    clips.forEach(({ motion, duration }, c) => {
      const weight = clipTimes[k * slots + c * 2 + 1] / total;
      if (!motion || !weight) return;
      const time = clipTimes[k * slots + c * 2];
      const last = clipTimes[(k - 1) * slots + c * 2];
      readRoot(motion, time, now);
      readRoot(motion, last, before);
      if (time < last) {
        // Round its end: the rest of the clip, then from its start (its offsets start at 0)
        readRoot(motion, duration, end);
        for (let axis = 0; axis < 3; axis++) now[axis] += end[axis];
      }
      for (let axis = 0; axis < 3; axis++) {
        travel[k * 3 + axis] += weight * (now[axis] - before[axis]);
      }
    });
  }
  return travel;
};

/** Samples a clip or a blend (see the file comment); none for a timeline without time, or without
 * feet and travel. */
export const sampleClipCurves = (input: SampledCurvesInput): SampledCurves => {
  const { rig, clips, duration } = input;
  const isBone = (bone: number) => bone >= 0 && bone < rig.parents.length;
  const given = input.feet.filter(({ bone }) => isBone(bone));
  const hasMotion = clips.some(({ motion }) => motion);
  const steps = Math.min(MAX_SAMPLES - 1, Math.max(1, Math.round(duration * input.frameRate)));
  const count = duration > 0 && clips.length && (given.length || hasMotion) ? steps + 1 : 0;
  const times = new Float32Array(count);
  const feet: FootCurve[] = given.map(({ bone }) => ({
    bone,
    heights: new Float32Array(count),
    speeds: new Float32Array(count),
  }));
  if (!count) return { times, root: null, feet, maxHeight: 0, maxSpeed: 0 };

  // Each clip's time and weight at every sample
  const slots = clips.length * 2;
  const clipTimes = new Float64Array(count * slots);
  const read = new Float64Array(slots);
  for (let k = 0; k < count; k++) {
    times[k] = (duration * k) / steps;
    if (input.readClips) input.readClips(times[k], read);
    else [read[0], read[1]] = [times[k], 1];
    clipTimes.set(read, k * slots);
  }
  const travel = sampleTravel(clips, clipTimes, count);
  const root = hasMotion ? getRootCurve(times, travel) : null;

  /** The parts sampled: each foot's bone, then its toes when it has them */
  const bones = given.flatMap(({ bone, toes }) => (isBone(toes) ? [bone, toes] : [bone]));
  const heights = bones.map(() => new Float32Array(count));
  const places = bones.map(() => new Float64Array(count * 2));
  if (bones.length) samplePoses(input, clipTimes, count, bones, travel, heights, places);
  const speeds = places.map((place) => getRates(times, place, 2, 1));

  let maxHeight = 0;
  let maxSpeed = 0;
  feet.forEach((foot, f) => {
    const part = bones.indexOf(foot.bone);
    const hasToes = bones[part + 1] === given[f].toes && isBone(given[f].toes);
    for (let k = 0; k < count; k++) {
      // The sole: the lower part over its rest
      const p = hasToes && heights[part + 1][k] < heights[part][k] ? part + 1 : part;
      foot.heights[k] = heights[p][k];
      foot.speeds[k] = speeds[p][k];
    }
    maxHeight = Math.max(maxHeight, getMax(foot.heights));
    maxSpeed = Math.max(maxSpeed, getMax(foot.speeds));
  });
  return { times, root, feet, maxHeight, maxSpeed };
};

/** The root's speed and turn from its travel */
const getRootCurve = (times: Float32Array, travel: Float64Array): RootCurve => {
  const yaws = new Float64Array(times.length);
  for (let k = 0; k < times.length; k++) yaws[k] = travel[k * 3 + 2];
  const speeds = getRates(times, travel, 3, 1);
  const turns = getRates(times, yaws, 1, 180 / Math.PI);
  return { speeds, turns, maxSpeed: getMax(speeds), maxTurn: getMax(turns, true) };
};

/** The parts' heights over their rest and ground places (the travel in them) at every sample */
const samplePoses = (
  { rig, clips }: SampledCurvesInput,
  clipTimes: Float64Array,
  count: number,
  bones: readonly number[],
  travel: Float64Array,
  heights: Float32Array[],
  places: Float64Array[]
) => {
  const boneCount = rig.parents.length;
  const matrices = new Float32Array(boneCount * MATRIX_FLOATS);
  computeRigWorldMatrices(rig.parents, rig.restTRS, matrices);
  const restHeights = bones.map((bone) => matrices[bone * MATRIX_FLOATS + 13]);
  const bound = clips.map(({ buffer, clipRig }) => bindClip(readClipBuffer(buffer), clipRig, rig));
  const acc = createPoseAccumulator();
  const pose = new Float32Array(boneCount * TRS_FLOATS);
  const morphWeights = new Float32Array(rig.restWeights.length);
  const slots = clips.length * 2;
  for (let k = 0; k < count; k++) {
    resetPoseAccumulator(acc, rig);
    bound.forEach((clip, c) => {
      const weight = clipTimes[k * slots + c * 2 + 1];
      if (!(weight > 0)) return;
      acc.input[POSE_INPUT.TIME] = clip.start + clipTimes[k * slots + c * 2];
      acc.input[POSE_INPUT.WEIGHT] = weight;
      acc.input[POSE_INPUT.IN_PLACE] = 1;
      accumulateClip(acc, clip);
    });
    resolvePose(acc, pose, morphWeights);
    computeRigWorldMatrices(rig.parents, pose, matrices);
    bones.forEach((bone, p) => {
      const at = bone * MATRIX_FLOATS;
      heights[p][k] = matrices[at + 13] - restHeights[p];
      places[p][k * 2] = matrices[at + 12] + travel[k * 3];
      places[p][k * 2 + 1] = matrices[at + 14] + travel[k * 3 + 1];
    });
  }
};

/**
 * Bones' positions over a clip as the feet's plants heuristic takes them (`_dbg__FootPlants.ts`):
 * `frames + 1` samples `1 / fps` apart from its start (x, y, z each, in the rig's space; the last
 * past a clip's end at its end), the clip in place on the rig with its root's ground offset added, as
 * `findSyncMarkers.ts` samples a GLB's node with its root's motion.
 */
export const sampleBonePositions = (
  rig: AnimationRig,
  clip: SampledClip,
  bones: readonly number[],
  { frames, fps }: { frames: number; fps: number }
): Float64Array[] => {
  const boneCount = rig.parents.length;
  const matrices = new Float32Array(boneCount * MATRIX_FLOATS);
  const bound = bindClip(readClipBuffer(clip.buffer), clip.clipRig, rig);
  const acc = createPoseAccumulator();
  const pose = new Float32Array(boneCount * TRS_FLOATS);
  const morphWeights = new Float32Array(rig.restWeights.length);
  const root = [0, 0, 0];
  const positions = bones.map(() => new Float64Array((frames + 1) * 3));
  for (let f = 0; f <= frames; f++) {
    const time = Math.min(f / fps, clip.duration);
    resetPoseAccumulator(acc, rig);
    acc.input[POSE_INPUT.TIME] = bound.start + time;
    acc.input[POSE_INPUT.WEIGHT] = 1;
    acc.input[POSE_INPUT.IN_PLACE] = 1;
    accumulateClip(acc, bound);
    resolvePose(acc, pose, morphWeights);
    computeRigWorldMatrices(rig.parents, pose, matrices);
    readRoot(clip.motion, time, root);
    bones.forEach((bone, b) => {
      const at = bone * MATRIX_FLOATS;
      positions[b].set(
        [matrices[at + 12] + root[0], matrices[at + 13], matrices[at + 14] + root[1]],
        f * 3
      );
    });
  }
  return positions;
};
