import { describe, expect, it } from 'vitest';
import { resampleBounded, type ResampleInterpolation } from './gltfResample';

const TOLERANCE = 1e-4;
const FPS = 30;

const frames = (count: number) => Float32Array.from({ length: count }, (_, i) => i / FPS);

/** A yaw quaternion (about y) */
const yaw = (angle: number) => [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)];

/** Smoothstep: an eased 0..1 */
const ease = (s: number) => s * s * (3 - 2 * s);

/** How a runtime plays a track: a rotation by slerp (three's) or nlerp (Blender's) */
type Playback = ResampleInterpolation | 'nlerp';

/** The reduced track's value at a time, as `playback` plays it (slerp: shortest path) */
const sampleAt = (
  times: Float32Array,
  values: Float32Array,
  count: number,
  size: number,
  time: number,
  playback: Playback
) => {
  let i = 0;
  while (i < count - 2 && times[i + 1] <= time) i++;
  const a = Array.from(values.subarray(i * size, (i + 1) * size));
  const b = Array.from(values.subarray((i + 1) * size, (i + 2) * size));
  if (playback === 'step') return time >= times[i + 1] ? b : a;
  const s = Math.min(1, Math.max(0, (time - times[i]) / (times[i + 1] - times[i])));
  if (playback === 'lerp') return a.map((v, k) => v * (1 - s) + b[k] * s);
  if (playback === 'nlerp') {
    const mixed = a.map((v, k) => v * (1 - s) + b[k] * s);
    const length = Math.hypot(...mixed);
    return mixed.map((v) => v / length);
  }
  let d = a.reduce((sum, v, k) => sum + v * b[k], 0);
  const sign = d < 0 ? -1 : 1;
  d = Math.abs(d);
  const theta = Math.acos(Math.min(1, d));
  const [wa, wb] =
    theta < 1e-6
      ? [1 - s, s]
      : [Math.sin((1 - s) * theta) / Math.sin(theta), Math.sin(s * theta) / Math.sin(theta)];
  return a.map((v, k) => v * wa + sign * b[k] * wb);
};

/** Reduces a copy and checks every source key against the reduced track as each runtime plays it
 * (a rotation by slerp and by nlerp): the largest distance */
const reduce = (
  times: Float32Array,
  values: Float32Array,
  interpolation: ResampleInterpolation
) => {
  const size = values.length / times.length;
  const outTimes = times.slice();
  const outValues = values.slice();
  const count = resampleBounded(outTimes, outValues, interpolation, TOLERANCE);
  let worst = 0;
  const playbacks: Playback[] = interpolation === 'slerp' ? ['slerp', 'nlerp'] : [interpolation];
  for (const playback of playbacks) {
    for (let k = 0; k < times.length; k++) {
      const got = sampleAt(outTimes, outValues, count, size, times[k], playback);
      const want = Array.from(values.subarray(k * size, (k + 1) * size));
      const flip = size === 4 && got.reduce((sum, v, i) => sum + v * want[i], 0) < 0 ? -1 : 1;
      got.forEach((v, i) => (worst = Math.max(worst, Math.abs(flip * v - want[i]))));
    }
  }
  return { count, worst, times: Array.from(outTimes.subarray(0, count)) };
};

describe('resampleBounded (p381 Phase 2 step 4)', () => {
  it('keeps a straight line its two ends', () => {
    const times = frames(31);
    const values = Float32Array.from(Array.from(times).flatMap((t) => [0, 0, 1.3 * t]));
    const { count, worst } = reduce(times, values, 'lerp');
    expect(count).toBe(2);
    expect(worst).toBeLessThan(1e-6);
  });

  it('keeps an eased 90° yaw within the tolerance', () => {
    const times = frames(61);
    const values = Float32Array.from(
      Array.from(times).flatMap((t) => yaw((Math.PI / 2) * ease(t / 2)))
    );
    const { count, worst } = reduce(times, values, 'slerp');
    expect(worst).toBeLessThanOrEqual(TOLERANCE + 1e-7);
    expect(count).toBeGreaterThan(3);
    expect(count).toBeLessThan(61);
  });

  it('splits a constant-speed turn for nlerp, which slerp alone would keep its two ends', () => {
    // A constant-speed yaw is on slerp's path everywhere (the library's turns: 176° in 49 frames
    // as two keys, 62 mm off at the fingertips in Blender)
    const times = frames(50);
    const values = Float32Array.from(
      Array.from(times).flatMap((t) => yaw(Math.PI * 0.98 * (t / (49 / FPS))))
    );
    const { count, worst } = reduce(times, values, 'slerp');
    expect(worst).toBeLessThanOrEqual(TOLERANCE + 1e-7);
    expect(count).toBeGreaterThan(2);
  });

  it('splits a span whose ends are over 180° apart, so no runtime takes the other way round', () => {
    const times = frames(51);
    const values = Float32Array.from(
      Array.from(times).flatMap((t) => yaw(Math.PI * (t / (50 / FPS)) * 1.9))
    );
    const { count, worst } = reduce(times, values, 'slerp');
    expect(worst).toBeLessThanOrEqual(TOLERANCE + 1e-7);
    expect(count).toBeGreaterThanOrEqual(3);
  });

  it('keeps both keys of a repeated time (a jump)', () => {
    const times = Float32Array.from([0, 0.1, 0.2, 0.2, 0.3, 0.4]);
    const values = Float32Array.from([0, 0, 0, 1, 1, 1]);
    const { times: kept } = reduce(times, values, 'lerp');
    expect(kept.filter((t) => Math.abs(t - 0.2) < 1e-6)).toHaveLength(2);
  });

  it('keeps a STEP track where its value changes', () => {
    const times = frames(6);
    const values = Float32Array.from([1, 1, 1, 2, 2, 2]);
    const { count, worst, times: kept } = reduce(times, values, 'step');
    expect(worst).toBe(0);
    expect(count).toBeLessThan(6);
    expect(kept).toContain(times[3]);
  });

  it('stays within the tolerance on random smooth tracks', () => {
    let seed = 11;
    const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    for (let run = 0; run < 40; run++) {
      const phases = [random(), random(), random()].map((p) => p * Math.PI * 2);
      const times = frames(60);
      const translation = Float32Array.from(
        Array.from(times).flatMap((t) => phases.map((p, i) => 0.3 * Math.sin(2 * t * (i + 1) + p)))
      );
      expect(reduce(times, translation, 'lerp').worst).toBeLessThanOrEqual(TOLERANCE + 1e-7);
      const rotation = Float32Array.from(
        Array.from(times).flatMap((t) => yaw(2 * Math.sin(1.5 * t + phases[0]) + phases[1]))
      );
      expect(reduce(times, rotation, 'slerp').worst).toBeLessThanOrEqual(TOLERANCE + 1e-7);
    }
  });
});
