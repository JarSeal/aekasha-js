import { describe, expect, test } from 'vitest';
import { GRAPH_TEST_HUMANOID, HUMANOID } from '../../graph/AnimGraphTestRig';
import { getClipRootMotion } from '../../RootMotion';
import { type SampledCurvesInput, sampleClipCurves } from './_dbg__SampledCurves';

const { rig, clips } = GRAPH_TEST_HUMANOID;
const buffer = (name: string) => clips.find((candidate) => candidate.name === name)!.buffer;
const clip = (name: string, isTravelling = true) => ({
  buffer: buffer(name),
  clipRig: rig,
  duration: 1,
  motion: isTravelling ? getClipRootMotion(buffer(name), rig) : null,
});
const FEET = [HUMANOID.footL, HUMANOID.footR, -1].map((bone) => ({ bone, toes: -1 }));
const input = (name: string, isTravelling = true): SampledCurvesInput => ({
  rig,
  clips: [clip(name, isTravelling)],
  duration: 1,
  frameRate: 10,
  feet: FEET,
});
const sample = (name: string, isTravelling = true) => sampleClipCurves(input(name, isTravelling));
const round = (values: Float32Array) => [
  ...new Set(Array.from(values, (v) => Math.round(v * 1000) / 1000)),
];

describe('one clip', () => {
  test('a held stride travelling 1 m/s: each foot at its height, sliding along with the root', () => {
    const curves = sample('walk');
    expect(curves.times).toHaveLength(11);
    expect(curves.feet.map(({ bone }) => bone)).toEqual([HUMANOID.footL, HUMANOID.footR]);
    for (const { heights, speeds } of curves.feet) {
      expect(round(speeds)).toEqual([1]);
      expect(round(heights)).toHaveLength(1);
      expect(heights[0]).toBeGreaterThan(0);
    }
    expect(curves.maxSpeed).toBeCloseTo(1);
    expect(round(curves.root!.speeds)).toEqual([1]);
    expect(curves.root!.maxSpeed).toBeCloseTo(1);
  });

  test('in place nothing slides; a sunk root takes the feet under the ground', () => {
    const still = sample('walk', false);
    expect(still.maxSpeed).toBe(0);
    expect(still.root).toBe(null);
    const walk = sample('walk');
    const sink = sample('sink');
    expect(sink.maxSpeed).toBe(0);
    expect(sink.feet[0].heights[0]).toBeCloseTo(walk.feet[0].heights[0] - 0.2);
  });

  test('no time, or no feet and no travel: no samples', () => {
    expect(sampleClipCurves({ ...input('walk'), duration: 0 }).times).toHaveLength(0);
    expect(sampleClipCurves({ ...input('walk', false), feet: [] }).times).toHaveLength(0);
    // The root alone
    const root = sampleClipCurves({ ...input('walk'), feet: [] });
    expect(root.feet).toEqual([]);
    expect(round(root.root!.speeds)).toEqual([1]);
  });

  test("the sole: the lower of the foot and its toes, each over its rest, that part's speed", () => {
    const part = (bone: number) =>
      sampleClipCurves({ ...input('walk'), feet: [{ bone, toes: -1 }] }).feet[0];
    const foot = part(HUMANOID.footL);
    const lower = part(HUMANOID.lowerL);
    const sole = sampleClipCurves({
      ...input('walk'),
      feet: [{ bone: HUMANOID.footL, toes: HUMANOID.lowerL }],
    }).feet[0];
    expect(sole.bone).toBe(HUMANOID.footL);
    sole.heights.forEach((height, k) => {
      const isLower = lower.heights[k] < foot.heights[k];
      expect(height).toBe(isLower ? lower.heights[k] : foot.heights[k]);
      expect(sole.speeds[k]).toBe(isLower ? lower.speeds[k] : foot.speeds[k]);
    });
  });
});

describe('a blend', () => {
  test("a loop's travel goes on round its end", () => {
    const curves = sampleClipCurves({
      ...input('walk'),
      clips: [{ ...clip('walk'), duration: 0.5 }],
      readClips: (time, out) => {
        out[0] = time % 0.5;
        out[1] = 1;
      },
    });
    expect(round(curves.root!.speeds)).toEqual([1]);
    expect(round(curves.feet[0].speeds)).toEqual([1]);
  });

  test("two clips by their weights: the pose's average, the travel at the mean velocity", () => {
    const curves = sampleClipCurves({
      ...input('walk'),
      clips: [clip('walk'), clip('sink')],
      readClips: (time, out) => {
        out.set([time, 0.5, time, 0.5]);
      },
    });
    const walk = sample('walk');
    expect(curves.feet[0].heights[3]).toBeCloseTo(walk.feet[0].heights[3] - 0.1);
    // The sink doesn't travel: half the walk's
    expect(round(curves.root!.speeds)).toEqual([0.5]);
    expect(round(curves.feet[0].speeds)).toEqual([0.5]);
    // At weight 0 a clip adds nothing
    const alone = sampleClipCurves({
      ...input('walk'),
      clips: [clip('walk'), clip('sink')],
      readClips: (time, out) => {
        out.set([time, 1, time, 0]);
      },
    });
    expect(Array.from(alone.feet[0].heights)).toEqual(Array.from(walk.feet[0].heights));
  });
});
