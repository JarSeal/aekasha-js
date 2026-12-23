import { describe, expect, test } from 'vitest';
import type { AnimationRig } from './AnimationTypes';
import { bindClip, createBoneList, getFilteredClip } from './ClipBinding';
import {
  CLIP_INTERPOLATION,
  CLIP_TRACK_PATH,
  readClipBuffer,
  writeClipBuffer,
  type ClipTrack,
} from './ClipFormat';

const rest = (count: number) => {
  const trs = new Float32Array(count * 10);
  for (let i = 0; i < count; i++) trs.set([0, 0, 0, 0, 0, 0, 1, 1, 1, 1], i * 10);
  return trs;
};

/** A rig of a chain of bones, `morphs` the morph targets of each (none by default) */
const rig = (names: string[], morphs: number[] = []): AnimationRig => {
  const morphOffsets = new Uint16Array(names.length + 1);
  names.forEach((_, i) => (morphOffsets[i + 1] = morphOffsets[i] + (morphs[i] ?? 0)));
  return {
    names,
    parents: Int16Array.from(names, (_, i) => i - 1),
    restTRS: rest(names.length),
    morphOffsets,
    restWeights: new Float32Array(morphOffsets[names.length]),
  };
};

/** `hips` has two morph targets (a body mesh's node, in a test) */
const CLIP_RIG = rig(['hips', 'spine', 'tail', 'head'], [2]);
/** The same bones in another order, without `tail`, a mesh of one morph target first */
const OTHER_RIG = rig(['mesh', 'head', 'hips', 'spine'], [1, 0, 2]);

/** 1/30 s keys from 0.5 s: the frame grid, each track keeping some of its frames */
const frames = (...indices: number[]) => Float32Array.from(indices, (f) => 0.5 + f / 30);

const shared = frames(0, 3, 4, 9);
const TRACKS: ClipTrack[] = [
  {
    target: 1,
    path: CLIP_TRACK_PATH.ROTATION,
    interpolation: CLIP_INTERPOLATION.LINEAR,
    times: shared,
    values: new Float32Array(16),
  },
  {
    target: 3,
    path: CLIP_TRACK_PATH.TRANSLATION,
    interpolation: CLIP_INTERPOLATION.STEP,
    times: shared,
    values: new Float32Array(12),
  },
  {
    target: 2,
    path: CLIP_TRACK_PATH.SCALE,
    interpolation: CLIP_INTERPOLATION.LINEAR,
    times: frames(0, 9),
    values: new Float32Array(6),
  },
  {
    target: 0,
    path: CLIP_TRACK_PATH.WEIGHTS,
    interpolation: CLIP_INTERPOLATION.LINEAR,
    times: frames(0, 9),
    values: new Float32Array(4),
  },
  {
    target: 0,
    path: CLIP_TRACK_PATH.TRANSLATION,
    interpolation: CLIP_INTERPOLATION.LINEAR,
    times: frames(1, 2, 6),
    values: new Float32Array(9),
  },
];

const bind = (tracks: ClipTrack[], to = OTHER_RIG) =>
  bindClip(readClipBuffer(writeClipBuffer(tracks)), CLIP_RIG, to);

describe('a clip bound to a rig', () => {
  test("maps its tracks to another rig's bones by name, leaving out the bones it lacks", () => {
    const clip = bind(TRACKS);
    expect(Array.from(clip.trackBones)).toEqual([3, 1, 2]);
    expect(Array.from(clip.trackPaths)).toEqual([
      CLIP_TRACK_PATH.ROTATION,
      CLIP_TRACK_PATH.TRANSLATION,
      CLIP_TRACK_PATH.TRANSLATION,
    ]);
    expect(Array.from(clip.trackSteps)).toEqual([0, 1, 0]);
    expect(clip.missingBones).toEqual(['tail']);
    // The hips' weights: their slots after the mesh's one
    expect(Array.from(clip.weightSlots)).toEqual([1]);
    expect(Array.from(clip.weightCounts)).toEqual([2]);
    expect(clip.start).toBeCloseTo(0.5, 6);
    expect(clip.duration).toBeCloseTo(9 / 30, 6);
  });

  test("binds by index to its own import's rig, whatever the names", () => {
    const clip = bind(TRACKS, CLIP_RIG);
    expect(Array.from(clip.trackBones)).toEqual([1, 3, 2, 0]);
    expect(Array.from(clip.weightSlots)).toEqual([0]);
    expect(clip.missingBones).toEqual([]);
  });

  test("leaves out a weights track whose weights a key aren't its node's morph targets", () => {
    const clip = bind(TRACKS, rig(['hips', 'spine', 'tail', 'head'], [3]));
    expect(clip.weightSlots.length).toBe(0);
    expect(clip.morphMismatches).toEqual(['hips']);
    // A node without morph targets too
    expect(bind(TRACKS, rig(['hips', 'spine', 'tail', 'head'])).morphMismatches).toEqual(['hips']);
  });

  test('points into the buffer: the tracks sharing a times array share a time group', () => {
    const buffer = writeClipBuffer(TRACKS);
    const read = readClipBuffer(buffer);
    const clip = bindClip(read, CLIP_RIG, CLIP_RIG);
    expect(clip.data.buffer).toBe(buffer);
    // The weights track's times are a group of their own (another array than the scale's)
    expect(Array.from(clip.trackGroups)).toEqual([0, 0, 1, 2]);
    expect(Array.from(clip.weightGroups)).toEqual([3]);
    expect(Array.from(clip.groupKeyCounts)).toEqual([4, 2, 3, 2]);
    expect(Array.from(clip.data.subarray(clip.groupTimes[2], clip.groupTimes[2] + 3))).toEqual(
      Array.from(frames(1, 2, 6))
    );
    expect(clip.data[clip.weightValues[0]]).toBe(read.tracks[3].values[0]);
    expect(clip.data[clip.trackValues[3]]).toBe(read.tracks[4].values[0]);
  });

  test('on its frame grid, each time group has a table of the key at or before each frame', () => {
    const clip = bind(TRACKS, CLIP_RIG);
    expect(clip.frameRate).toBeCloseTo(30, 3);
    expect(clip.frameCount).toBe(9);
    const table = (g: number) =>
      Array.from(clip.frameKeys.subarray(clip.groupFrames[g], clip.groupFrames[g] + 10));
    expect(table(0)).toEqual([0, 0, 0, 1, 2, 2, 2, 2, 2, 3]);
    expect(table(1)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    // Before its first key, the first
    expect(table(2)).toEqual([0, 0, 1, 1, 1, 1, 2, 2, 2, 2]);
  });

  test('off its frame grid, no tables: its keys are searched', () => {
    const clip = bind([{ ...TRACKS[0], times: new Float32Array([0, 0.1, 0.25, 0.27]) }]);
    expect(clip.frameRate).toBe(0);
    expect(Array.from(clip.groupFrames)).toEqual([-1]);
    expect(clip.frameKeys.length).toBe(0);
  });

  test('a clip without tracks binds empty', () => {
    const clip = bind([]);
    expect(clip.trackBones.length).toBe(0);
    expect(clip.groupTimes.length).toBe(0);
    expect(clip.duration).toBe(0);
  });
});

describe('a bone list and a binding filtered to it', () => {
  test("a bone list keeps its bones in the rig's order", () => {
    const list = createBoneList([0, 1, 0, 2, 1]);
    expect(Array.from(list.indices)).toEqual([1, 3, 4]);
    expect(Array.from(list.includes)).toEqual([0, 1, 0, 1, 1]);
  });

  test("keeps only the listed bones' tracks and the time groups they use, its weights tracks all", () => {
    const clip = bind(TRACKS, CLIP_RIG);
    // The scale of bone 2 (group 1) and the translation of bone 0 (group 2); the weights, group 3
    const filtered = getFilteredClip(clip, createBoneList([1, 0, 1, 0]));
    expect(Array.from(filtered.trackBones)).toEqual([2, 0]);
    expect(Array.from(filtered.trackPaths)).toEqual([
      CLIP_TRACK_PATH.SCALE,
      CLIP_TRACK_PATH.TRANSLATION,
    ]);
    expect(Array.from(filtered.trackValues)).toEqual([clip.trackValues[2], clip.trackValues[3]]);
    expect(Array.from(filtered.trackGroups)).toEqual([0, 1]);
    expect(Array.from(filtered.weightGroups)).toEqual([2]);
    expect(Array.from(filtered.groupTimes)).toEqual(Array.from(clip.groupTimes.subarray(1)));
    expect(Array.from(filtered.groupKeyCounts)).toEqual([2, 3, 2]);
    expect(Array.from(filtered.groupFrames)).toEqual(Array.from(clip.groupFrames.subarray(1)));
    expect(Array.from(filtered.weightSlots)).toEqual(Array.from(clip.weightSlots));
    // The buffer and the frame tables are the binding's
    expect(filtered.data).toBe(clip.data);
    expect(filtered.frameKeys).toBe(clip.frameKeys);
  });

  test('is cached per binding and list', () => {
    const clip = bind(TRACKS, CLIP_RIG);
    const list = createBoneList([1, 1, 0, 0]);
    expect(getFilteredClip(clip, list)).toBe(getFilteredClip(clip, list));
    expect(getFilteredClip(clip, createBoneList([1, 1, 0, 0]))).not.toBe(
      getFilteredClip(clip, list)
    );
  });

  test("a list none of whose bones the clip tracks leaves no track, and no group but its weights'", () => {
    const clip = bind(TRACKS);
    // OTHER_RIG's mesh (bone 0) is tracked by nothing
    const filtered = getFilteredClip(clip, createBoneList([1, 0, 0, 0]));
    expect(filtered.trackBones.length).toBe(0);
    expect(Array.from(filtered.weightGroups)).toEqual([0]);
    expect(filtered.groupTimes.length).toBe(1);
  });
});
