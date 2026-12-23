// A clip bound to a rig (p382 Phase 3, E5): its tracks mapped to the rig's bones by name, flat in
// typed arrays the sampler (`PoseBlend.ts`) walks without touching an object per track, and the
// key lookup per time group. Import-free: no three, so the evaluator's core runs anywhere (a
// headless runtime, the editor view).
//
// The key lookup. Tracks sharing a times array (the asset pipeline shares byte-equal ones) are a
// time group, whose key is found once a sample. The pipeline's resample keeps each track's own
// keys, so they aren't uniform, but they are on the clip's frame grid (every clip of p381's
// files: 1/30 s from its start). A group on the grid gets a table from each frame to its key
// before it (O(1), no per-instance cursor, so a seek, a reverse or a ping-pong costs nothing
// extra); a clip off the grid is searched by bisection.
//
// A bone list (p388 D6): a layer whose mask weighs a few bones samples only their tracks, a
// variant of the binding filtered to the list (`getFilteredClip`, cached per binding and list),
// and the resolve and the combine walk the list alone (`PoseBlend.ts`).
import { CLIP_INTERPOLATION, CLIP_TRACK_PATH, type ClipData } from './ClipFormat';
import type { AnimationRig } from './AnimationTypes';

const WORD_BYTES = 4;
/** How far a key may be from the frame grid, in frames, to count as on it */
const GRID_TOLERANCE = 1e-3;
/** A clip's frame tables are left out past this many entries in all (a long clip, or a grid far
 * finer than its keys): it's searched instead */
const MAX_FRAME_TABLE = 1 << 16;

/**
 * A clip bound to a rig: its tracks that move the rig's bones, in flat arrays (track `i`'s fields
 * at index `i`), its morph target weights tracks likewise (`weight*`), and its time groups' key
 * lookup. Made once per clip and rig
 * ({@link bindClip}); read by the sampler, never written.
 * @internal
 */
export type BoundClip = {
  /** The first key's time, in seconds. */
  readonly start: number;
  /** The last key's time less the first's, in seconds. */
  readonly duration: number;
  /** The clip buffer's floats: the tracks' times and values, at their word offsets. */
  readonly data: Float32Array;
  /** Each track's bone, an index into the rig. */
  readonly trackBones: Uint16Array;
  /** Each track's path (`CLIP_TRACK_PATH`'s `TRANSLATION`, `ROTATION` or `SCALE`). */
  readonly trackPaths: Uint8Array;
  /** 1 for a `STEP` track (held until the next key), 0 for `LINEAR`. */
  readonly trackSteps: Uint8Array;
  /** Each track's time group. */
  readonly trackGroups: Uint16Array;
  /** Each track's values' word offset in `data`. */
  readonly trackValues: Uint32Array;
  /** For a top bone's track (its parent the instance's root): 1 its translation (the root motion a
   * clip played in place leaves out), 2 its rotation (the root yaw a graph's `CLIP` AnimState takes
   * out); else 0. */
  readonly trackRoots: Uint8Array;
  /** Each time group's times' word offset in `data`. */
  readonly groupTimes: Uint32Array;
  /** Each time group's key count. */
  readonly groupKeyCounts: Uint32Array;
  /** Each time group's frame table's offset in `frameKeys`, -1 for none (a clip off its frame
   * grid: its keys are searched). */
  readonly groupFrames: Int32Array;
  /** The time groups' frame tables: for each frame of the clip (0 to `frameCount`), the last key
   * at or before it (0 when none is). */
  readonly frameKeys: Uint16Array;
  /** Frames a second of the clip's grid, 0 when it has no frame tables. */
  readonly frameRate: number;
  /** The clip's frames (its duration × `frameRate`). */
  readonly frameCount: number;
  /** Each weights track's first slot in the morph weights (the rig's `morphOffsets`). */
  readonly weightSlots: Uint16Array;
  /** Each weights track's weights a key (its node's morph targets). */
  readonly weightCounts: Uint16Array;
  /** 1 for a `STEP` weights track, 0 for `LINEAR`. */
  readonly weightSteps: Uint8Array;
  /** Each weights track's time group. */
  readonly weightGroups: Uint16Array;
  /** Each weights track's values' word offset in `data`. */
  readonly weightValues: Uint32Array;
  /** The names of the nodes the clip moves that the rig lacks (their tracks left out). */
  readonly missingBones: readonly string[];
  /** The names of the nodes whose weights track has another count of morph targets than the
   * rig's node (left out). */
  readonly morphMismatches: readonly string[];
};

/** The clip's frame step, when every key of it is on one grid from its start: the shortest gap
 * between two keys, else 0 */
const findFrameStep = (groups: readonly Float32Array[], start: number) => {
  let step = Infinity;
  for (const times of groups) {
    for (let k = 1; k < times.length; k++) {
      const gap = times[k] - times[k - 1];
      if (gap > 0 && gap < step) step = gap;
    }
  }
  if (!Number.isFinite(step)) return 0;
  for (const times of groups) {
    for (let k = 0; k < times.length; k++) {
      const frame = (times[k] - start) / step;
      if (Math.abs(frame - Math.round(frame)) > GRID_TOLERANCE) return 0;
    }
  }
  return step;
};

/** Each frame's last key at or before it, for one time group */
const fillFrameTable = (
  times: Float32Array,
  start: number,
  step: number,
  table: Uint16Array,
  offset: number,
  frameCount: number
) => {
  let k = 0;
  for (let frame = 0; frame <= frameCount; frame++) {
    while (k + 1 < times.length && Math.round((times[k + 1] - start) / step) <= frame) k++;
    table[offset + frame] = k;
  }
};

/**
 * Binds a clip to a rig: each of its tracks moves the rig's bone of its target's name (by index
 * when the clip is the rig's own import's), and a track whose node the rig lacks is left out
 * (named in `missingBones`, for a warning). A morph target weights track weighs its node's
 * slots, left out (named in `morphMismatches`) when its weights a key aren't the node's morph
 * targets.
 * @internal
 * @param clipRig the rig of the import the clip came from (its tracks' targets index it)
 * @param rig the rig it plays on
 */
export const bindClip = (clip: ClipData, clipRig: AnimationRig, rig: AnimationRig): BoundClip => {
  const boneByName = new Map<string, number>();
  if (clipRig !== rig) {
    // The first of a repeated name: a file's names aren't unique, the renames are GLTFLoader's
    rig.names.forEach((name, i) => {
      if (!boneByName.has(name)) boneByName.set(name, i);
    });
  }
  const missing = new Set<string>();
  const mismatches = new Set<string>();
  type Kept = { bone: number; track: ClipData['tracks'][number] };
  const kept: Kept[] = [];
  const keptWeights: Kept[] = [];
  for (const track of clip.tracks) {
    const name = clipRig.names[track.target] ?? `node ${track.target}`;
    const bone = clipRig === rig ? track.target : boneByName.get(name);
    if (bone === undefined || bone >= rig.names.length) {
      missing.add(name);
      continue;
    }
    if (track.path !== CLIP_TRACK_PATH.WEIGHTS) {
      kept.push({ bone, track });
      continue;
    }
    const count = rig.morphOffsets[bone + 1] - rig.morphOffsets[bone];
    if (!count || track.values.length !== track.times.length * count) {
      mismatches.add(name);
      continue;
    }
    keptWeights.push({ bone, track });
  }

  // Tracks sharing a times array share its view's offset
  const groupByOffset = new Map<number, number>();
  const groups: Float32Array[] = [];
  const toGroup = ({ track }: Kept) => {
    let group = groupByOffset.get(track.times.byteOffset);
    if (group === undefined) {
      group = groups.length;
      groupByOffset.set(track.times.byteOffset, group);
      groups.push(track.times);
    }
    return group;
  };
  const trackGroups = Uint16Array.from(kept, toGroup);
  const weightGroups = Uint16Array.from(keptWeights, toGroup);

  const step = findFrameStep(groups, clip.start);
  const frameCount = step > 0 ? Math.round(clip.duration / step) : 0;
  const hasTables =
    step > 0 &&
    (frameCount + 1) * groups.length <= MAX_FRAME_TABLE &&
    groups.every((times) => times.length <= 0xffff);
  const frameKeys = new Uint16Array(hasTables ? (frameCount + 1) * groups.length : 0);
  const groupFrames = new Int32Array(groups.length).fill(-1);
  if (hasTables) {
    groups.forEach((times, g) => {
      groupFrames[g] = g * (frameCount + 1);
      fillFrameTable(times, clip.start, step, frameKeys, groupFrames[g], frameCount);
    });
  }

  const buffer = clip.tracks[0]?.times.buffer ?? new ArrayBuffer(0);
  return {
    start: clip.start,
    duration: clip.duration,
    data: new Float32Array(buffer as ArrayBuffer),
    trackBones: Uint16Array.from(kept, ({ bone }) => bone),
    trackPaths: Uint8Array.from(kept, ({ track }) => track.path),
    trackSteps: Uint8Array.from(kept, ({ track }) =>
      track.interpolation === CLIP_INTERPOLATION.STEP ? 1 : 0
    ),
    trackGroups,
    trackValues: Uint32Array.from(kept, ({ track }) => track.values.byteOffset / WORD_BYTES),
    trackRoots: Uint8Array.from(kept, ({ bone, track }) =>
      rig.parents[bone] >= 0
        ? 0
        : track.path === CLIP_TRACK_PATH.TRANSLATION
          ? 1
          : track.path === CLIP_TRACK_PATH.ROTATION
            ? 2
            : 0
    ),
    groupTimes: Uint32Array.from(groups, (times) => times.byteOffset / WORD_BYTES),
    groupKeyCounts: Uint32Array.from(groups, (times) => times.length),
    groupFrames,
    frameKeys,
    frameRate: hasTables ? 1 / step : 0,
    frameCount: hasTables ? frameCount : 0,
    weightSlots: Uint16Array.from(keptWeights, ({ bone }) => rig.morphOffsets[bone]),
    weightCounts: Uint16Array.from(
      keptWeights,
      ({ bone }) => rig.morphOffsets[bone + 1] - rig.morphOffsets[bone]
    ),
    weightSteps: Uint8Array.from(keptWeights, ({ track }) =>
      track.interpolation === CLIP_INTERPOLATION.STEP ? 1 : 0
    ),
    weightGroups,
    weightValues: Uint32Array.from(
      keptWeights,
      ({ track }) => track.values.byteOffset / WORD_BYTES
    ),
    missingBones: [...missing],
    morphMismatches: [...mismatches],
  };
};

/**
 * A set of a rig's bones: what a layer samples, resolves and combines (its mask's bones, and in
 * `MESH` their ancestors). Made once per rig and use ({@link createBoneList}); its identity keys
 * the filtered bindings' cache, so keep one rather than making it again.
 * @internal
 */
export type BoneList = {
  /** The bones in it, in the rig's order (parents first). */
  readonly indices: Uint16Array;
  /** 1 for a bone in it, 0 for one not, a byte a bone of the rig. */
  readonly includes: Uint8Array;
};

/**
 * A bone list from a byte a bone of the rig (non-zero: in it).
 * @internal
 */
export const createBoneList = (includes: ArrayLike<number>): BoneList => {
  const bytes = Uint8Array.from(includes, (value) => (value ? 1 : 0));
  const indices: number[] = [];
  for (let bone = 0; bone < bytes.length; bone++) if (bytes[bone]) indices.push(bone);
  return { indices: Uint16Array.from(indices), includes: bytes };
};

const filtered = new WeakMap<BoundClip, WeakMap<BoneList, BoundClip>>();

/**
 * A bound clip with only the tracks of a bone list's bones (its morph target weights tracks all
 * kept), its time groups those its tracks still use: sampled into an accumulator, the listed
 * bones' channels are the full binding's, and the others get nothing. Cached per binding and list
 * (read it, never write it); it shares the binding's buffer and frame tables.
 * @internal
 */
export const getFilteredClip = (clip: BoundClip, bones: BoneList): BoundClip => {
  let byList = filtered.get(clip);
  if (!byList) filtered.set(clip, (byList = new WeakMap()));
  let variant = byList.get(bones);
  if (variant) return variant;

  const { includes } = bones;
  const kept: number[] = [];
  for (let i = 0; i < clip.trackBones.length; i++) {
    if (includes[clip.trackBones[i]]) kept.push(i);
  }
  // The groups still used, renumbered in their order
  const groupMap = new Int32Array(clip.groupTimes.length).fill(-1);
  for (const i of kept) groupMap[clip.trackGroups[i]] = 0;
  for (let i = 0; i < clip.weightGroups.length; i++) groupMap[clip.weightGroups[i]] = 0;
  const groups: number[] = [];
  for (let g = 0; g < groupMap.length; g++) {
    if (groupMap[g] < 0) continue;
    groupMap[g] = groups.length;
    groups.push(g);
  }
  const pick = <T extends Uint8Array | Uint16Array | Uint32Array>(
    from: T,
    make: (values: number[]) => T
  ) => make(kept.map((i) => from[i]));
  variant = {
    ...clip,
    trackBones: pick(clip.trackBones, (v) => Uint16Array.from(v)),
    trackPaths: pick(clip.trackPaths, (v) => Uint8Array.from(v)),
    trackSteps: pick(clip.trackSteps, (v) => Uint8Array.from(v)),
    trackGroups: Uint16Array.from(kept, (i) => groupMap[clip.trackGroups[i]]),
    trackValues: pick(clip.trackValues, (v) => Uint32Array.from(v)),
    trackRoots: pick(clip.trackRoots, (v) => Uint8Array.from(v)),
    groupTimes: Uint32Array.from(groups, (g) => clip.groupTimes[g]),
    groupKeyCounts: Uint32Array.from(groups, (g) => clip.groupKeyCounts[g]),
    groupFrames: Int32Array.from(groups, (g) => clip.groupFrames[g]),
    weightGroups: Uint16Array.from(clip.weightGroups, (g) => groupMap[g]),
  };
  byList.set(bones, variant);
  return variant;
};
