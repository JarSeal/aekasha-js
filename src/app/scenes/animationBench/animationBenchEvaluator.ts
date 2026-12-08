// The animation bench's evaluator (p382 Phase 0): the minimal one p380 D1 proposes, a spike to
// measure against three's `AnimationMixer`, not Phase 3's code. Three-free: plain arrays in,
// a pose out (10 floats a bone: translation, rotation x, y, z, w, scale). App code reaches the
// engine only through its entries, and `aekasha/animation` is Phase 2's, so it reads three's
// keyframe arrays (the floats `ClipFormat.ts` holds) rather than Phase 1's clip buffers.
//
// It does the work E5 describes, no less: each clip with weight is sampled into a scratch pose
// (filled with the rest pose first, so an untracked bone counts at rest, as glTF and the mixer
// have it), then summed into the output pose by weight, per bone for the layer, rotations as a
// quaternion sum with a hemisphere check, normalized at the end. Rotations interpolate by nlerp
// between keys (the mixer slerps). Nothing allocates per call: a double passed to or returned
// from a function V8 doesn't inline is boxed (a 16-byte HeapNumber), so the clip's time reaches
// the sampler through `clipTimes`, never as an argument.

const TRS_FLOATS = 10;

/** A track's property: `ClipFormat.ts`' `CLIP_TRACK_PATH` values */
export const SPIKE_PATH = { TRANSLATION: 0, ROTATION: 1, SCALE: 2 } as const;
export type SpikePath = (typeof SPIKE_PATH)[keyof typeof SPIKE_PATH];

export type SpikeTrack = {
  /** The bone it moves, an index into the rig */
  bone: number;
  path: SpikePath;
  /** Held until the next key (glTF's `STEP`), else `LINEAR` */
  step: boolean;
  times: Float32Array;
  values: Float32Array;
};

export type SpikeClip = {
  duration: number;
  tracks: SpikeTrack[];
  /** Its first track's index among all clips' tracks (an instance's key cursors) */
  firstTrack: number;
};

export type SpikeRig = {
  boneCount: number;
  /** 10 floats a bone */
  restTRS: Float32Array;
};

/** An instance's own state: its output pose and a key cursor per track */
export type SpikeInstance = {
  pose: Float32Array;
  cursors: Int32Array;
};

/** The clips, each given its first track's index (an instance's cursors are per track) */
export const createSpikeClips = (clips: { duration: number; tracks: SpikeTrack[] }[]) => {
  let firstTrack = 0;
  return clips.map((clip): SpikeClip => {
    const spikeClip = { ...clip, firstTrack };
    firstTrack += clip.tracks.length;
    return spikeClip;
  });
};

export const createSpikeInstance = (rig: SpikeRig, clips: SpikeClip[]): SpikeInstance => {
  const last = clips[clips.length - 1];
  return {
    pose: rig.restTRS.slice(),
    cursors: new Int32Array(last ? last.firstTrack + last.tracks.length : 0),
  };
};

/** The scratch pose all instances share (evaluation is sequential) */
let scratch = new Float32Array(0);

/** The key before `time` (or the first), walking on from the cursor: a frame moves it a key or
 * two; a loop's wrap starts again from the first */
const findKey = (
  times: Float32Array,
  clipTimes: Float32Array,
  clip: number,
  cursors: Int32Array,
  track: number
) => {
  const time = clipTimes[clip];
  const last = times.length - 1;
  let k = cursors[track];
  if (k >= last || times[k] > time) k = 0;
  while (k < last - 1 && times[k + 1] <= time) k++;
  cursors[track] = k;
  return k;
};

/** Writes a track's value at its clip's time (`clipTimes[clip]`) into the pose at its bone */
const sampleTrack = (
  track: SpikeTrack,
  clipTimes: Float32Array,
  clip: number,
  cursors: Int32Array,
  cursor: number,
  pose: Float32Array
) => {
  const { times, values, path, bone } = track;
  const time = clipTimes[clip];
  const size = path === SPIKE_PATH.ROTATION ? 4 : 3;
  const at =
    bone * TRS_FLOATS +
    (path === SPIKE_PATH.TRANSLATION ? 0 : path === SPIKE_PATH.ROTATION ? 3 : 7);
  const last = times.length - 1;
  if (last === 0 || time <= times[0] || time >= times[last]) {
    const key = last === 0 || time <= times[0] ? 0 : last;
    for (let i = 0; i < size; i++) pose[at + i] = values[key * size + i];
    return;
  }
  const k = findKey(times, clipTimes, clip, cursors, cursor);
  const a = k * size;
  if (track.step) {
    for (let i = 0; i < size; i++) pose[at + i] = values[a + i];
    return;
  }
  const t = (time - times[k]) / (times[k + 1] - times[k]);
  const b = a + size;
  if (size === 3) {
    pose[at] = values[a] + (values[b] - values[a]) * t;
    pose[at + 1] = values[a + 1] + (values[b + 1] - values[a + 1]) * t;
    pose[at + 2] = values[a + 2] + (values[b + 2] - values[a + 2]) * t;
    return;
  }
  // nlerp, the shorter way round
  const dot =
    values[a] * values[b] +
    values[a + 1] * values[b + 1] +
    values[a + 2] * values[b + 2] +
    values[a + 3] * values[b + 3];
  const tb = dot < 0 ? -t : t;
  const ta = 1 - t;
  const x = values[a] * ta + values[b] * tb;
  const y = values[a + 1] * ta + values[b + 1] * tb;
  const z = values[a + 2] * ta + values[b + 2] * tb;
  const w = values[a + 3] * ta + values[b + 3] * tb;
  const inv = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
  pose[at] = x * inv;
  pose[at + 1] = y * inv;
  pose[at + 2] = z * inv;
  pose[at + 3] = w * inv;
};

/**
 * Evaluates an instance's pose: every clip with weight sampled at its time and blended. The base
 * clips' weights sum to 1; the layer clip's weight times `layerMask` (a weight per bone) takes
 * that share of each bone from the base.
 * @param clipTimes each clip's time, in `clips`' order
 * @param weights each clip's weight, in `clips`' order
 * @param layerClip the layer's clip index (-1: none)
 */
export const evaluateSpikePose = (
  rig: SpikeRig,
  clips: readonly SpikeClip[],
  instance: SpikeInstance,
  clipTimes: Float32Array,
  weights: Float32Array,
  layerClip: number,
  layerMask: Float32Array
) => {
  const { boneCount, restTRS } = rig;
  const { pose, cursors } = instance;
  if (scratch.length < restTRS.length) scratch = new Float32Array(restTRS.length);
  const layerWeight = layerClip >= 0 ? weights[layerClip] : 0;
  pose.fill(0);

  for (let c = 0; c < clips.length; c++) {
    const weight = weights[c];
    if (weight <= 0) continue;
    const clip = clips[c];
    scratch.set(restTRS);
    for (let j = 0; j < clip.tracks.length; j++) {
      sampleTrack(clip.tracks[j], clipTimes, c, cursors, clip.firstTrack + j, scratch);
    }
    const isLayer = c === layerClip;
    for (let bone = 0; bone < boneCount; bone++) {
      const mask = layerMask[bone] * layerWeight;
      const w = weight * (isLayer ? mask : 1 - mask);
      if (w <= 0) continue;
      const o = bone * TRS_FLOATS;
      pose[o] += scratch[o] * w;
      pose[o + 1] += scratch[o + 1] * w;
      pose[o + 2] += scratch[o + 2] * w;
      const dot =
        pose[o + 3] * scratch[o + 3] +
        pose[o + 4] * scratch[o + 4] +
        pose[o + 5] * scratch[o + 5] +
        pose[o + 6] * scratch[o + 6];
      const wq = dot < 0 ? -w : w;
      pose[o + 3] += scratch[o + 3] * wq;
      pose[o + 4] += scratch[o + 4] * wq;
      pose[o + 5] += scratch[o + 5] * wq;
      pose[o + 6] += scratch[o + 6] * wq;
      pose[o + 7] += scratch[o + 7] * w;
      pose[o + 8] += scratch[o + 8] * w;
      pose[o + 9] += scratch[o + 9] * w;
    }
  }

  for (let bone = 0; bone < boneCount; bone++) {
    const o = bone * TRS_FLOATS;
    // Not Math.hypot: V8's is many times slower than this
    const length = Math.sqrt(
      pose[o + 3] * pose[o + 3] +
        pose[o + 4] * pose[o + 4] +
        pose[o + 5] * pose[o + 5] +
        pose[o + 6] * pose[o + 6]
    );
    if (length < 1e-8) {
      // No clip weighed this bone: its rest pose
      for (let i = 0; i < TRS_FLOATS; i++) pose[o + i] = restTRS[o + i];
      continue;
    }
    const inv = 1 / length;
    pose[o + 3] *= inv;
    pose[o + 4] *= inv;
    pose[o + 5] *= inv;
    pose[o + 6] *= inv;
  }
};
