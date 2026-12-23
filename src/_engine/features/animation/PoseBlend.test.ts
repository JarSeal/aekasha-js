import * as THREE from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import type { AnimationRig } from './AnimationTypes';
import {
  bindClip,
  type BoneList,
  type BoundClip,
  createBoneList,
  getFilteredClip,
} from './ClipBinding';
import {
  CLIP_INTERPOLATION,
  CLIP_TRACK_PATH,
  readClipBuffer,
  writeClipBuffer,
  type ClipTrack,
} from './ClipFormat';
import {
  accumulateClip,
  blendPoses,
  createPoseAccumulator,
  POSE_INPUT,
  resetPoseAccumulator,
  resolvePose,
  SLERP_MIN_DOT,
} from './PoseBlend';

const quat = (axis: [number, number, number], degrees: number) =>
  new THREE.Quaternion()
    .setFromAxisAngle(new THREE.Vector3(...axis).normalize(), (degrees * Math.PI) / 180)
    .toArray();

/** Three bones, each with a rest pose of its own; the head is a mesh's node too, with two morph
 * targets (0.5 and 0 at rest) */
const RIG: AnimationRig = {
  names: ['hips', 'spine', 'head'],
  parents: Int16Array.from([-1, 0, 1]),
  restTRS: Float32Array.from([
    ...[0, 1, 0, ...quat([0, 1, 0], 20), 1, 1, 1],
    ...[0, 0.3, 0.1, ...quat([1, 0, 0], -10), 1, 2, 1],
    ...[0.1, 0.2, 0, ...quat([0, 0, 1], 35), 0.5, 0.5, 0.5],
  ]),
  morphOffsets: Uint16Array.of(0, 0, 0, 2),
  restWeights: Float32Array.of(0.5, 0),
};

const TIMES = Float32Array.from([0, 3, 4, 9, 15, 16], (f) => 0.25 + f / 30);

const track = (
  target: number,
  path: ClipTrack['path'],
  values: number[],
  times = TIMES,
  interpolation: ClipTrack['interpolation'] = CLIP_INTERPOLATION.LINEAR
): ClipTrack => ({ target, path, interpolation, times, values: Float32Array.from(values) });

/** Rotation keys turning about one axis by these steps (degrees) */
const turning = (axis: [number, number, number], steps: number[]) => {
  let angle = 0;
  return [0, ...steps].flatMap((step) => quat(axis, (angle += step)));
};

/** A bone each: a translation, rotations with narrow steps (nlerped) and wide ones (slerped), a
 * stepped scale, on the frame grid */
const SAMPLED = [
  track(0, CLIP_TRACK_PATH.TRANSLATION, [0, 1, 0, 1, 1, 0, 1, 2, 0.5, -1, 0, 3, 2, 2, 2, 0, 1, 0]),
  track(1, CLIP_TRACK_PATH.ROTATION, turning([1, 0.2, 0], [9, -12, 14, 5, -15])),
  track(2, CLIP_TRACK_PATH.ROTATION, turning([0, 1, 1], [60, -100, 170, 25, 90])),
  track(
    2,
    CLIP_TRACK_PATH.SCALE,
    [1, 1, 1, 2, 2, 2, 1, 3, 1, 0.5, 0.5, 0.5, 1, 1, 1, 4, 4, 4],
    TIMES,
    CLIP_INTERPOLATION.STEP
  ),
];

const bind = (tracks: ClipTrack[]) => bindClip(readClipBuffer(writeClipBuffer(tracks)), RIG, RIG);

/** The clip's binding with its frame tables left out: its keys searched */
const withoutTables = (clip: BoundClip): BoundClip => ({
  ...clip,
  groupFrames: new Int32Array(clip.groupFrames.length).fill(-1),
});

const acc = createPoseAccumulator();

/** The morph target weights of the last `sample` */
const sampledWeights = new Float32Array(2);

/** The pose of the clips at their times and weights (their morph target weights into
 * `sampledWeights`) */
const sample = (...clips: [BoundClip, number, number, inPlace?: boolean][]) => {
  resetPoseAccumulator(acc, RIG);
  for (const [clip, time, weight, inPlace] of clips) {
    acc.input[POSE_INPUT.TIME] = time;
    acc.input[POSE_INPUT.WEIGHT] = weight;
    acc.input[POSE_INPUT.IN_PLACE] = inPlace ? 1 : 0;
    accumulateClip(acc, clip);
  }
  const pose = new Float32Array(30);
  resolvePose(acc, pose, sampledWeights);
  return pose;
};

const expectClose = (actual: ArrayLike<number>, expected: ArrayLike<number>, digits: number) => {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) expect(actual[i]).toBeCloseTo(expected[i], digits);
};

/** q and -q are one rotation: `actual` compared in `expected`'s hemisphere */
const expectRotation = (actual: ArrayLike<number>, expected: number[], digits: number) => {
  const dot = expected.reduce((sum, value, i) => sum + value * actual[i], 0);
  expectClose(
    Array.from(actual, (value) => (dot < 0 ? -value : value)),
    expected,
    digits
  );
};

/** Three's interpolant of a track (the mixer's: slerp for a rotation) */
const threeInterpolant = ({ path, times, values, interpolation }: ClipTrack) => {
  const keyframes =
    path === CLIP_TRACK_PATH.ROTATION
      ? new THREE.QuaternionKeyframeTrack('.quaternion', times, values)
      : new THREE.VectorKeyframeTrack('.position', times, values);
  return interpolation === CLIP_INTERPOLATION.STEP
    ? keyframes.InterpolantFactoryMethodDiscrete()
    : keyframes.InterpolantFactoryMethodLinear();
};

describe('the clip sampler', () => {
  test("samples one clip as three's interpolants, on the frame tables and by search alike", () => {
    const clip = bind(SAMPLED);
    expect(clip.frameRate).toBeGreaterThan(0);
    const searched = withoutTables(clip);
    const [translation, narrow, wide, scale] = SAMPLED.map(threeInterpolant);
    const start = TIMES[0];
    const end = TIMES[TIMES.length - 1];
    // Every key, and between them, and before and after the clip
    const times = [...TIMES];
    for (let t = start - 0.1; t < end + 0.1; t += 0.0071) times.push(t);
    for (const time of times) {
      const pose = sample([clip, time, 1]);
      expect(sample([searched, time, 1])).toEqual(pose);
      expectClose(pose.subarray(0, 3), translation.evaluate(time), 5);
      expectClose(pose.subarray(27, 30), scale.evaluate(time), 6);
      // nlerp under 15° a step: within 7.2e-5 rad of slerp
      expectRotation(pose.subarray(13, 17), Array.from(narrow.evaluate(time)), 4);
      // Slerp over it
      expectRotation(pose.subarray(23, 27), Array.from(wide.evaluate(time)), 5);
    }
  });

  test('its slerp threshold is a 15° step', () => {
    expect(2 * Math.acos(SLERP_MIN_DOT) * (180 / Math.PI)).toBeCloseTo(15, 6);
  });

  test('a clip off its frame grid samples by search', () => {
    const times = Float32Array.from([0, 0.11, 0.2, 0.47]);
    const values = [0, 0, 0, 1, 0, 0, 1, 5, 0, -2, 0, 1];
    const clip = bind([track(0, CLIP_TRACK_PATH.TRANSLATION, values, times)]);
    expect(clip.frameRate).toBe(0);
    const reference = threeInterpolant(track(0, CLIP_TRACK_PATH.TRANSLATION, values, times));
    for (let time = -0.05; time < 0.55; time += 0.013) {
      expectClose(sample([clip, time, 1]).subarray(0, 3), reference.evaluate(time), 5);
    }
  });

  test('a track of one key holds it', () => {
    const one = Float32Array.from([0.4]);
    const clip = bind([track(1, CLIP_TRACK_PATH.TRANSLATION, [3, 2, 1], one)]);
    for (const time of [0, 0.4, 2]) {
      expect(Array.from(sample([clip, time, 1]).subarray(10, 13))).toEqual([3, 2, 1]);
    }
  });
});

describe('the pose blend', () => {
  const constant = (target: number, path: ClipTrack['path'], value: number[]) =>
    track(target, path, [...value, ...value], Float32Array.from([0, 1]));

  test('with no weight it is the rest pose; a weight of 0 or less adds nothing', () => {
    expect(sample()).toEqual(RIG.restTRS);
    const clip = bind(SAMPLED);
    expect(sample([clip, 0.3, 0], [clip, 0.3, -1])).toEqual(RIG.restTRS);
    expect(acc.input[POSE_INPUT.TOTAL]).toBe(0);
  });

  test("averages clips by weight, which needn't sum to 1", () => {
    const a = bind([constant(0, CLIP_TRACK_PATH.TRANSLATION, [0, 0, 0])]);
    const b = bind([constant(0, CLIP_TRACK_PATH.TRANSLATION, [4, 8, -4])]);
    expectClose(sample([a, 0, 1], [b, 0, 3]).subarray(0, 3), [3, 6, -3], 6);
    expectClose(sample([a, 0, 0.25], [b, 0, 0.25]).subarray(0, 3), [2, 4, -2], 6);
  });

  test("a clip weighs only the channels it tracks: the rest pose fills the others' share", () => {
    const qa = quat([0, 1, 0], 80);
    const rotates = bind([constant(0, CLIP_TRACK_PATH.ROTATION, qa)]);
    const moves = bind([constant(0, CLIP_TRACK_PATH.TRANSLATION, [2, 3, 4])]);
    const pose = sample([rotates, 0, 1], [moves, 0, 1]);
    const rest = RIG.restTRS;
    expectClose(pose.subarray(0, 3), [(2 + rest[0]) / 2, (3 + rest[1]) / 2, (4 + rest[2]) / 2], 6);
    const half = new THREE.Quaternion(...qa)
      .slerp(new THREE.Quaternion(...rest.subarray(3, 7)), 0.5)
      .toArray();
    expectRotation(pose.subarray(3, 7), half, 6);
    expectClose(pose.subarray(7, 10), rest.subarray(7, 10), 6);
    // The bones no clip tracks are at rest
    expectClose(pose.subarray(10), rest.subarray(10), 6);
  });

  test('reset with a reference, the untracked channels resolve to it, not the rest pose', () => {
    const reference = Float32Array.from(RIG.restTRS, (value, i) => value + (i % 10 < 3 ? 0.5 : 0));
    const moves = bind([constant(0, CLIP_TRACK_PATH.TRANSLATION, [2, 3, 4])]);
    resetPoseAccumulator(acc, RIG, reference);
    acc.input[POSE_INPUT.TIME] = 0;
    acc.input[POSE_INPUT.WEIGHT] = 1;
    acc.input[POSE_INPUT.IN_PLACE] = 0;
    accumulateClip(acc, moves);
    const pose = new Float32Array(30);
    resolvePose(acc, pose, sampledWeights);
    expectClose(pose.subarray(0, 3), [2, 3, 4], 6);
    expectClose(pose.subarray(3), reference.subarray(3), 6);
    // Nothing added: the reference
    resetPoseAccumulator(acc, RIG, reference);
    resolvePose(acc, pose, sampledWeights);
    expectClose(pose, reference, 6);
  });

  test('blends rotations in one hemisphere: q and -q are the same rotation', () => {
    const q = quat([1, 1, 0], 50);
    const a = bind([constant(1, CLIP_TRACK_PATH.ROTATION, q)]);
    const b = bind([
      constant(
        1,
        CLIP_TRACK_PATH.ROTATION,
        q.map((value) => -value)
      ),
    ]);
    expectRotation(sample([a, 0, 0.5], [b, 0, 0.5]).subarray(13, 17), q, 6);
  });

  test("grows its scratch for a clip of many time groups, and a reset forgets what's added", () => {
    // Not a real clip (glTF moves a node's property once a clip): only its groups count here
    const tracks = Array.from({ length: 40 }, (_, i) =>
      track(i % 3, CLIP_TRACK_PATH.SCALE, [1, 1, 1, 3, 3, 3], Float32Array.from([0, 1 + i / 30]))
    );
    const clip = bind(tracks);
    expect(clip.groupTimes.length).toBe(40);
    sample([clip, 0.5, 1]);
    expect(acc.groupKeys.length).toBeGreaterThanOrEqual(40);
    expect(acc.input[POSE_INPUT.TOTAL]).toBe(1);
    expect(sample()).toEqual(RIG.restTRS);
  });

  test("in place, a top bone's translation keeps its rest x and z: the clip's root motion", () => {
    const walks = bind([
      track(0, CLIP_TRACK_PATH.TRANSLATION, [0, 1, 0, 2, 1.5, 3], Float32Array.from([0, 1])),
      track(1, CLIP_TRACK_PATH.TRANSLATION, [0, 0, 0, 1, 1, 1], Float32Array.from([0, 1])),
    ]);
    expect(Array.from(walks.trackRoots)).toEqual([1, 0]);
    const rest = RIG.restTRS;
    expectClose(sample([walks, 0.5, 1, true]).subarray(0, 3), [rest[0], 1.25, rest[2]], 6);
    expectClose(sample([walks, 0.5, 1, true]).subarray(10, 13), [0.5, 0.5, 0.5], 6);
    expectClose(sample([walks, 0.5, 1]).subarray(0, 3), [1, 1.25, 1.5], 6);
  });

  test('grows for a larger rig, and resolves only the rig it was reset for', () => {
    const large = createPoseAccumulator();
    resetPoseAccumulator(large, {
      ...RIG,
      restTRS: Float32Array.from({ length: 200 }, (_, i) => i),
      restWeights: new Float32Array(9),
    });
    resetPoseAccumulator(large, RIG);
    expect(large.sums.length).toBe(200);
    expect(large.morphSums.length).toBe(9);
    const out = new Float32Array(30);
    const weights = new Float32Array(2);
    resolvePose(large, out, weights);
    expect(out).toEqual(RIG.restTRS);
    expect(weights).toEqual(RIG.restWeights);
  });

  test('blends morph target weights as the other channels: lerped, stepped, the rest filling', () => {
    const times = Float32Array.from([0, 1]);
    const pulse = bind([track(2, CLIP_TRACK_PATH.WEIGHTS, [0, 0, 1, 0.5], times)]);
    const held = bind([
      track(2, CLIP_TRACK_PATH.WEIGHTS, [1, 1, 0, 0], times, CLIP_INTERPOLATION.STEP),
    ]);
    sample([pulse, 0.25, 1]);
    expectClose(sampledWeights, [0.25, 0.125], 6);
    sample([held, 0.9, 1]);
    expectClose(sampledWeights, [1, 1], 6);
    sample([pulse, 1, 1], [held, 0.5, 1]);
    expectClose(sampledWeights, [1, 0.75], 6);
    // A clip that doesn't weigh them leaves its share at rest
    const moves = bind([track(0, CLIP_TRACK_PATH.TRANSLATION, [0, 0, 0, 0, 0, 0], times)]);
    sample([pulse, 1, 1], [moves, 0, 3]);
    expectClose(sampledWeights, [(1 + 0.5 * 3) / 4, 0.5 / 4], 6);
    sample();
    expect(sampledWeights).toEqual(RIG.restWeights);
  });
});

describe('a bone list (filtered clips, the resolve over it)', () => {
  /** The clips at their times and weights resolved over a list into a pose that holds `held` */
  const sampleListed = (bones: BoneList, held: number, ...clips: [BoundClip, number, number][]) => {
    resetPoseAccumulator(acc, RIG);
    for (const [clip, time, weight] of clips) {
      acc.input[POSE_INPUT.TIME] = time;
      acc.input[POSE_INPUT.WEIGHT] = weight;
      acc.input[POSE_INPUT.IN_PLACE] = 0;
      accumulateClip(acc, getFilteredClip(clip, bones));
    }
    const pose = new Float32Array(30).fill(held);
    resolvePose(acc, pose, sampledWeights, bones);
    return pose;
  };

  test("the listed bones are the full binding's pose, the others keep what the pose held", () => {
    const sampled = bind(SAMPLED);
    const other = bind([
      track(0, CLIP_TRACK_PATH.ROTATION, turning([0, 1, 0], [30, 30, 30, 30, 30])),
      track(
        2,
        CLIP_TRACK_PATH.TRANSLATION,
        Array.from({ length: 18 }, (_, i) => i / 10)
      ),
    ]);
    const full = sample([sampled, 0.41, 0.7], [other, 0.62, 0.3]);
    const fullWeights = sampledWeights.slice();
    for (const includes of [
      [1, 0, 1],
      [0, 1, 0],
      [1, 1, 1],
    ]) {
      const bones = createBoneList(includes);
      const listed = sampleListed(bones, -9, [sampled, 0.41, 0.7], [other, 0.62, 0.3]);
      for (let bone = 0; bone < 3; bone++) {
        const at = listed.subarray(bone * 10, bone * 10 + 10);
        if (includes[bone]) expectClose(at, full.subarray(bone * 10, bone * 10 + 10), 6);
        else expect(Array.from(at)).toEqual(new Array(10).fill(-9));
      }
      // The morph target weights are all resolved
      expectClose(sampledWeights, fullWeights, 6);
    }
  });

  test('with no weight added, only the listed bones go to rest', () => {
    const pose = sampleListed(createBoneList([0, 1, 0]), 7);
    expect(Array.from(pose.subarray(10, 20))).toEqual(Array.from(RIG.restTRS.subarray(10, 20)));
    expect(Array.from(pose.subarray(0, 10))).toEqual(new Array(10).fill(7));
    expect(Array.from(pose.subarray(20))).toEqual(new Array(10).fill(7));
  });

  test('a listed bone the filtered clip leaves untracked fills from the rest, as in the full pose', () => {
    // Only the head's tracks survive a list of the hips and head; the hips are then at rest
    const bones = createBoneList([1, 0, 1]);
    const pose = sampleListed(bones, 0, [bind(SAMPLED.slice(1)), 0.3, 1]);
    expectClose(pose.subarray(0, 10), RIG.restTRS.subarray(0, 10), 6);
    expectClose(pose.subarray(20), sample([bind(SAMPLED.slice(1)), 0.3, 1]).subarray(20), 6);
  });
});

describe('two poses blended (blendPoses)', () => {
  test('translations and scales lerped, rotations nlerped the shorter way round', () => {
    const a = Float32Array.of(0, 0, 0, ...quat([0, 0, 1], 0), 1, 1, 1);
    // The same 90° turn, written in the other hemisphere
    const b = Float32Array.of(2, 4, -2, ...quat([0, 0, 1], 90).map((v) => -v), 3, 1, 1);
    const out = new Float32Array(10);
    blendPoses(a, b, Float64Array.of(0.5), out);
    const expected = [1, 2, -1, ...quat([0, 0, 1], 45), 2, 1, 1];
    out.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 5));
    blendPoses(a, b, Float64Array.of(0), out);
    expect(Array.from(out)).toEqual(Array.from(a));
  });
});
