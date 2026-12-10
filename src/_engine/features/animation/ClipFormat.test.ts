import { describe, expect, test } from 'vitest';
import {
  CLIP_FORMAT_VERSION,
  CLIP_HEADER_WORDS,
  CLIP_INTERPOLATION,
  CLIP_TRACK_PATH,
  CLIP_TRACK_WORDS,
  readClipBuffer,
  writeClipBuffer,
  type ClipTrack,
} from './ClipFormat';

const times = new Float32Array([0.5, 1, 1.5]);

const TRACKS: ClipTrack[] = [
  {
    target: 2,
    path: CLIP_TRACK_PATH.TRANSLATION,
    interpolation: CLIP_INTERPOLATION.LINEAR,
    times,
    values: new Float32Array([0, 0, 0, 1, 2, 3, 4, 5, 6]),
  },
  {
    target: 0,
    path: CLIP_TRACK_PATH.ROTATION,
    interpolation: CLIP_INTERPOLATION.STEP,
    times,
    values: new Float32Array([0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0]),
  },
  {
    target: 5,
    path: CLIP_TRACK_PATH.WEIGHTS,
    interpolation: CLIP_INTERPOLATION.LINEAR,
    times: new Float32Array([0, 2.25]),
    values: new Float32Array([0, 1, 0.5, 0.25]),
  },
];

describe('the clip buffer', () => {
  test('round-trips its tracks, the start and the duration', () => {
    const clip = readClipBuffer(writeClipBuffer(TRACKS));
    expect(clip.start).toBe(0);
    expect(clip.duration).toBe(2.25);
    expect(clip.tracks).toEqual(TRACKS);
  });

  test('stores a times array once for the tracks sharing it, and reads views of it', () => {
    const buffer = writeClipBuffer(TRACKS);
    const keys = times.length + 2;
    const values = 9 + 12 + 4;
    expect(buffer.byteLength).toBe(
      (CLIP_HEADER_WORDS + TRACKS.length * CLIP_TRACK_WORDS + keys + values) * 4
    );
    const [a, b] = readClipBuffer(buffer).tracks;
    expect(a.times.byteOffset).toBe(b.times.byteOffset);
    expect(a.times.buffer).toBe(buffer);
  });

  test("starts at its first key: a clip whose keys don't start at 0", () => {
    const clip = readClipBuffer(writeClipBuffer([TRACKS[0]]));
    expect(clip.start).toBe(0.5);
    expect(clip.duration).toBe(1);
  });

  test('a clip without tracks is empty, not an error', () => {
    expect(readClipBuffer(writeClipBuffer([]))).toEqual({ start: 0, duration: 0, tracks: [] });
  });

  test("refuses values that don't fit the keys, and a track without keys", () => {
    expect(() => writeClipBuffer([{ ...TRACKS[0], values: new Float32Array(8) }])).toThrow(
      '3 keys and 8 values'
    );
    expect(() =>
      writeClipBuffer([{ ...TRACKS[0], times: new Float32Array(0), values: new Float32Array(0) }])
    ).toThrow('0 keys');
  });

  test('refuses another format version and a short buffer', () => {
    const buffer = writeClipBuffer(TRACKS);
    new Uint32Array(buffer)[0] = CLIP_FORMAT_VERSION + 1;
    expect(() => readClipBuffer(buffer)).toThrow(`version ${CLIP_FORMAT_VERSION + 1}`);
    expect(() => readClipBuffer(new ArrayBuffer(8))).toThrow('too short');
    expect(() => readClipBuffer(writeClipBuffer(TRACKS).slice(0, 40))).toThrow('3 tracks');
  });
});
