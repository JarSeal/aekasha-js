// A clip as one ArrayBuffer (p382 E1): what the glTF extraction writes (AnimationGLTF.ts), the
// evaluator samples, and a headless runtime or the editor reads. Import-free: no three, so the
// evaluator's core and the tests read it anywhere; a future asset pipeline output may write it
// directly.
//
// The layout, in 4-byte little-endian words:
// - the header (CLIP_HEADER_WORDS): the format version, the track count, the first key's time,
//   the duration (the last key's time less the first's; floats)
// - the track table (CLIP_TRACK_WORDS per track): its target (a rig node's index), path,
//   interpolation, key count, value size (floats per key), and the word offsets of its times and
//   of its values in the buffer
// - the data: each times array once (tracks with the same keys share it), then each track's values

/**
 * Bump on a change to the buffer's layout: {@link readClipBuffer} refuses another version.
 * @internal
 */
export const CLIP_FORMAT_VERSION = 1;

/**
 * A track's property: a node's translation, rotation (a quaternion x, y, z, w), scale, or its
 * mesh's morph target weights (as many floats per key as the mesh has targets).
 * @internal
 */
export const CLIP_TRACK_PATH = { TRANSLATION: 0, ROTATION: 1, SCALE: 2, WEIGHTS: 3 } as const;

/**
 * One of {@link CLIP_TRACK_PATH}'s values.
 * @internal
 */
export type ClipTrackPath = (typeof CLIP_TRACK_PATH)[keyof typeof CLIP_TRACK_PATH];

/**
 * How a track's values go from key to key: `LINEAR` (a rotation by slerp or nlerp, which the
 * asset pipeline keeps within its tolerance of each other) or `STEP` (held until the next key).
 * @internal
 */
export const CLIP_INTERPOLATION = { LINEAR: 0, STEP: 1 } as const;

/**
 * One of {@link CLIP_INTERPOLATION}'s values.
 * @internal
 */
export type ClipInterpolation = (typeof CLIP_INTERPOLATION)[keyof typeof CLIP_INTERPOLATION];

/**
 * The header's words.
 * @internal
 */
export const CLIP_HEADER_WORDS = 4;

/**
 * A track table row's words.
 * @internal
 */
export const CLIP_TRACK_WORDS = 7;

const WORD_BYTES = 4;

/**
 * One track of a clip: {@link writeClipBuffer}'s input, and {@link readClipBuffer}'s output (whose
 * arrays are views into the buffer).
 * @internal
 */
export type ClipTrack = {
  /** The node it moves: an index into its rig's nodes. */
  target: number;
  path: ClipTrackPath;
  interpolation: ClipInterpolation;
  /** The keys' times in seconds, ascending. */
  times: Float32Array;
  /** `times.length` × the value size floats. */
  values: Float32Array;
};

/**
 * A clip read from its buffer.
 * @internal
 */
export type ClipData = {
  /** The first key's time (0 for most clips). */
  start: number;
  /** The last key's time less the first's. */
  duration: number;
  tracks: ClipTrack[];
};

/**
 * Writes a clip's tracks into one buffer. Tracks given the same `times` array store it once.
 * @internal
 * @throws for a track whose values aren't a whole number of floats per key, or without keys
 */
export const writeClipBuffer = (tracks: readonly ClipTrack[]): ArrayBuffer => {
  let start = Infinity;
  let end = -Infinity;
  const timesOffsets = new Map<Float32Array, number>();
  let words = CLIP_HEADER_WORDS + tracks.length * CLIP_TRACK_WORDS;
  for (const { times, values } of tracks) {
    if (!times.length || values.length % times.length) {
      throw new Error(
        `writeClipBuffer: a track has ${times.length} keys and ${values.length} values.`
      );
    }
    start = Math.min(start, times[0]);
    end = Math.max(end, times[times.length - 1]);
    if (!timesOffsets.has(times)) {
      timesOffsets.set(times, words);
      words += times.length;
    }
  }
  const valuesOffsets: number[] = [];
  for (const { values } of tracks) {
    valuesOffsets.push(words);
    words += values.length;
  }

  const buffer = new ArrayBuffer(words * WORD_BYTES);
  const uints = new Uint32Array(buffer);
  const floats = new Float32Array(buffer);
  uints[0] = CLIP_FORMAT_VERSION;
  uints[1] = tracks.length;
  floats[2] = tracks.length ? start : 0;
  floats[3] = tracks.length ? end - start : 0;
  tracks.forEach(({ target, path, interpolation, times, values }, i) => {
    const row = CLIP_HEADER_WORDS + i * CLIP_TRACK_WORDS;
    const timesOffset = timesOffsets.get(times)!;
    uints.set(
      [
        target,
        path,
        interpolation,
        times.length,
        values.length / times.length,
        timesOffset,
        valuesOffsets[i],
      ],
      row
    );
    floats.set(times, timesOffset);
    floats.set(values, valuesOffsets[i]);
  });
  return buffer;
};

/**
 * Reads a clip's buffer: its tracks' times and values are views into it, not copies (tracks that
 * share keys share one view's memory).
 * @internal
 * @throws for a buffer of another format version, or one too short for its table
 */
export const readClipBuffer = (buffer: ArrayBuffer): ClipData => {
  const words = buffer.byteLength / WORD_BYTES;
  const uints = new Uint32Array(buffer, 0, Math.min(words, CLIP_HEADER_WORDS));
  if (words < CLIP_HEADER_WORDS || uints[0] !== CLIP_FORMAT_VERSION) {
    throw new Error(
      `readClipBuffer: not a clip of format version ${CLIP_FORMAT_VERSION} (${words < CLIP_HEADER_WORDS ? 'too short' : `version ${uints[0]}`}).`
    );
  }
  const trackCount = uints[1];
  if (words < CLIP_HEADER_WORDS + trackCount * CLIP_TRACK_WORDS) {
    throw new Error(`readClipBuffer: too short for its ${trackCount} tracks.`);
  }
  const header = new Float32Array(buffer, 0, CLIP_HEADER_WORDS);
  const table = new Uint32Array(buffer, 0, CLIP_HEADER_WORDS + trackCount * CLIP_TRACK_WORDS);
  const tracks: ClipTrack[] = [];
  for (let i = 0; i < trackCount; i++) {
    const row = CLIP_HEADER_WORDS + i * CLIP_TRACK_WORDS;
    const keyCount = table[row + 3];
    const valueSize = table[row + 4];
    tracks.push({
      target: table[row],
      path: table[row + 1] as ClipTrackPath,
      interpolation: table[row + 2] as ClipInterpolation,
      times: new Float32Array(buffer, table[row + 5] * WORD_BYTES, keyCount),
      values: new Float32Array(buffer, table[row + 6] * WORD_BYTES, keyCount * valueSize),
    });
  }
  return { start: header[2], duration: header[3], tracks };
};

/**
 * A clip buffer's duration (the last key's time less the first's), read from its header alone.
 * @internal
 */
export const readClipDuration = (buffer: ArrayBuffer): number =>
  buffer.byteLength >= CLIP_HEADER_WORDS * WORD_BYTES ? new Float32Array(buffer, 0, 4)[3] : 0;
