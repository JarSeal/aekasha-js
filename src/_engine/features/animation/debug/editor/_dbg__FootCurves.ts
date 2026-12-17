// p383 Phase 3
/**
 * The animation editor's foot curves, pure (no three): a clip sampled on a model's rig, apart from
 * the preview's instance (the evaluator's own binding, blend and rig matrices, in place as the
 * preview plays it), for each foot its sole's height over the ground and its speed on the ground.
 * A planted foot is at its rest height and still on the ground (the root's travel counted), so a
 * contact over a foot that rises or slides shows.
 *
 * The sole is the lower of the foot and its toes, each over its height in the rig's rest pose
 * (where it stands on the ground: an ankle's height isn't the sole's): a walk's ankle rises 4 cm
 * through its contact as the heel peels off, its toes still down. Its ground speed is that part's
 * in the world as the clip travels: its place in the root's space plus the root's ground offset
 * (`readRootOffsetX` / `Z`), the change across its neighbouring samples over their time.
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
import { type ClipRootMotion, readRootOffsetX, readRootOffsetZ, rootValue } from '../../RootMotion';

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

/** The feet's curves over a clip, at the same samples. */
export type FootCurves = {
  /** Seconds from the clip's start */
  times: Float32Array;
  feet: FootCurve[];
  /** The highest height and speed of every foot, for one scale */
  maxHeight: number;
  maxSpeed: number;
};

/** What `sampleFootCurves` samples. */
export type FootCurvesInput = {
  /** The model's rig, the feet's bones in it */
  rig: AnimationRig;
  /** The clip's buffer and the rig of the import it's in */
  buffer: ArrayBuffer;
  clipRig: AnimationRig;
  duration: number;
  /** Its frames a second: a sample a frame */
  frameRate: number;
  /** Its root's curves, null when it doesn't travel */
  motion: ClipRootMotion | null;
  /** The feet's bones (-1: none, left out) and their toes' (-1: none) */
  feet: readonly { bone: number; toes: number }[];
};

const readOffset = (motion: ClipRootMotion | null, time: number, out: number[]) => {
  if (!motion) {
    out[0] = out[1] = 0;
    return;
  }
  rootValue[0] = time;
  readRootOffsetX(motion);
  out[0] = rootValue[0];
  rootValue[0] = time;
  readRootOffsetZ(motion);
  out[1] = rootValue[0];
};

/** Samples a clip's feet (see the file comment); none for a clip without time or feet. */
export const sampleFootCurves = (input: FootCurvesInput): FootCurves => {
  const { rig, duration, motion } = input;
  const isBone = (bone: number) => bone >= 0 && bone < rig.parents.length;
  const given = input.feet.filter(({ bone }) => isBone(bone));
  const steps = Math.min(MAX_SAMPLES - 1, Math.max(1, Math.round(duration * input.frameRate)));
  const count = duration > 0 && given.length ? steps + 1 : 0;
  const times = new Float32Array(count);
  const feet: FootCurve[] = given.map(({ bone }) => ({
    bone,
    heights: new Float32Array(count),
    speeds: new Float32Array(count),
  }));
  if (!count) return { times, feet, maxHeight: 0, maxSpeed: 0 };
  /** The parts sampled: each foot's bone, then its toes when it has them */
  const bones = given.flatMap(({ bone, toes }) => (isBone(toes) ? [bone, toes] : [bone]));
  const partsOf = given.map(({ bone }) => bones.indexOf(bone));

  const boneCount = rig.parents.length;
  const matrices = new Float32Array(boneCount * MATRIX_FLOATS);
  computeRigWorldMatrices(rig.parents, rig.restTRS, matrices);
  const restHeights = bones.map((bone) => matrices[bone * MATRIX_FLOATS + 13]);
  const heights = bones.map(() => new Float32Array(count));
  const speeds = bones.map(() => new Float32Array(count));

  const bound = bindClip(readClipBuffer(input.buffer), input.clipRig, rig);
  const acc = createPoseAccumulator();
  const pose = new Float32Array(boneCount * TRS_FLOATS);
  const morphWeights = new Float32Array(rig.restWeights.length);
  /** Each part's ground place (x, z) at every sample, the root's offset in it */
  const places = bones.map(() => new Float32Array(count * 2));
  const offset = [0, 0];
  for (let k = 0; k < count; k++) {
    const time = (duration * k) / steps;
    times[k] = time;
    resetPoseAccumulator(acc, rig);
    acc.input[POSE_INPUT.TIME] = bound.start + time;
    acc.input[POSE_INPUT.WEIGHT] = 1;
    acc.input[POSE_INPUT.IN_PLACE] = 1;
    accumulateClip(acc, bound);
    resolvePose(acc, pose, morphWeights);
    computeRigWorldMatrices(rig.parents, pose, matrices);
    readOffset(motion, time, offset);
    bones.forEach((bone, p) => {
      const at = bone * MATRIX_FLOATS;
      heights[p][k] = matrices[at + 13] - restHeights[p];
      places[p][k * 2] = matrices[at + 12] + offset[0];
      places[p][k * 2 + 1] = matrices[at + 14] + offset[1];
    });
  }
  places.forEach((place, p) => {
    for (let k = 0; k < count; k++) {
      // Across its neighbours, one side at the ends
      const before = Math.max(0, k - 1);
      const after = Math.min(count - 1, k + 1);
      const span = times[after] - times[before];
      const dx = place[after * 2] - place[before * 2];
      const dz = place[after * 2 + 1] - place[before * 2 + 1];
      speeds[p][k] = span > 0 ? Math.sqrt(dx * dx + dz * dz) / span : 0;
    }
  });

  let maxHeight = 0;
  let maxSpeed = 0;
  feet.forEach((foot, f) => {
    const part = partsOf[f];
    const hasToes = bones[part + 1] !== undefined && bones[part + 1] === given[f].toes;
    for (let k = 0; k < count; k++) {
      // The sole: the lower part over its rest
      const p = hasToes && heights[part + 1][k] < heights[part][k] ? part + 1 : part;
      foot.heights[k] = heights[p][k];
      foot.speeds[k] = speeds[p][k];
      maxSpeed = Math.max(maxSpeed, foot.speeds[k]);
      maxHeight = Math.max(maxHeight, foot.heights[k]);
    }
  });
  return { times, feet, maxHeight, maxSpeed };
};
