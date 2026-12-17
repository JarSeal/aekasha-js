import { expect, test } from 'vitest';
import { GRAPH_TEST_HUMANOID, HUMANOID } from '../../graph/AnimGraphTestRig';
import { getClipRootMotion } from '../../RootMotion';
import { sampleFootCurves } from './_dbg__FootCurves';

const { rig, clips } = GRAPH_TEST_HUMANOID;
const clip = (name: string) => clips.find((candidate) => candidate.name === name)!.buffer;
const input = (name: string, isTravelling = true) => ({
  rig,
  buffer: clip(name),
  clipRig: rig,
  duration: 1,
  frameRate: 10,
  motion: isTravelling ? getClipRootMotion(clip(name), rig) : null,
  feet: [HUMANOID.footL, HUMANOID.footR, -1].map((bone) => ({ bone, toes: -1 })),
});
const sample = (name: string, isTravelling = true) => sampleFootCurves(input(name, isTravelling));
const round = (values: Float32Array) => [
  ...new Set(Array.from(values, (v) => Math.round(v * 1000) / 1000)),
];

test('a held stride travelling 1 m/s: each foot at its height, sliding along at the root’s speed', () => {
  const curves = sample('walk');
  expect(curves.times).toHaveLength(11);
  expect(curves.feet.map(({ bone }) => bone)).toEqual([HUMANOID.footL, HUMANOID.footR]);
  for (const { heights, speeds } of curves.feet) {
    expect(round(speeds)).toEqual([1]);
    expect(round(heights)).toHaveLength(1);
    expect(heights[0]).toBeGreaterThan(0);
  }
  expect(curves.maxSpeed).toBeCloseTo(1);
});

test('in place nothing slides; a sunk root takes the feet under the ground', () => {
  expect(sample('walk', false).maxSpeed).toBe(0);
  const walk = sample('walk');
  const sink = sample('sink');
  expect(sink.maxSpeed).toBe(0);
  expect(sink.feet[0].heights[0]).toBeCloseTo(walk.feet[0].heights[0] - 0.2);
});

test('no time or no feet, no samples', () => {
  expect(
    sampleFootCurves({
      rig,
      buffer: clip('walk'),
      clipRig: rig,
      duration: 0,
      frameRate: 30,
      motion: null,
      feet: [{ bone: HUMANOID.footL, toes: -1 }],
    }).times
  ).toHaveLength(0);
  expect(sample('walk').feet).toHaveLength(2);
  expect(
    sampleFootCurves({
      rig,
      buffer: clip('walk'),
      clipRig: rig,
      duration: 1,
      frameRate: 30,
      motion: null,
      feet: [],
    }).feet
  ).toEqual([]);
});

test("the sole: the lower of the foot and its toes, each over its rest, that part's speed", () => {
  const part = (bone: number) =>
    sampleFootCurves({ ...input('walk'), feet: [{ bone, toes: -1 }] }).feet[0];
  const foot = part(HUMANOID.footL);
  const lower = part(HUMANOID.lowerL);
  const sole = sampleFootCurves({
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
