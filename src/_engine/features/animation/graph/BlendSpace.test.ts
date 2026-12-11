import { describe, expect, test } from 'vitest';
import {
  createBlend1D,
  createBlend2D,
  writeBlend1DWeights,
  writeBlend2DWeights,
  type Blend1D,
  type Blend2D,
} from './BlendSpace';

const weights1D = (space: Blend1D, x: number) => {
  const out = new Float32Array(space.ats.length);
  writeBlend1DWeights(space, Float64Array.of(x), 0, out);
  return [...out];
};

const weights2D = (space: Blend2D, x: number, y: number) => {
  const out = new Float32Array(space.points.length / 2);
  writeBlend2DWeights(space, Float64Array.of(x, y), 0, 1, out);
  return [...out];
};

/** The value the weights put together from the points (the value itself inside the hull) */
const reconstruct = (space: Blend2D, weights: number[]) => [
  weights.reduce((sum, w, i) => sum + w * space.points[i * 2], 0),
  weights.reduce((sum, w, i) => sum + w * space.points[i * 2 + 1], 0),
];

const sum = (weights: number[]) => weights.reduce((a, b) => a + b, 0);

describe('1D blend spaces', () => {
  // Out of order on purpose: the weights stay in the definition's order
  const space = createBlend1D([4, 0, 1.5]) as Blend1D;

  test('the two points around the value, by distance', () => {
    expect(weights1D(space, 0)).toEqual([0, 1, 0]);
    expect(weights1D(space, 1.5)).toEqual([0, 0, 1]);
    const between = weights1D(space, 2.75);
    expect(between[0]).toBeCloseTo(0.5);
    expect(between[2]).toBeCloseTo(0.5);
    expect(weights1D(space, 0.375)[1]).toBeCloseTo(0.75);
  });

  test('the end points alone past the ends', () => {
    expect(weights1D(space, -3)).toEqual([0, 1, 0]);
    expect(weights1D(space, 99)).toEqual([1, 0, 0]);
    expect(weights1D(space, NaN)).toEqual([0, 1, 0]);
  });

  test('one point, and a position twice', () => {
    expect(weights1D(createBlend1D([2]) as Blend1D, 5)).toEqual([1]);
    expect(createBlend1D([0, 1, 1])).toBe(2);
  });
});

describe('2D blend spaces', () => {
  /** Eight directions around a centre at two speeds: co-circular rings, Delaunay's hard case */
  const ring = (radius: number) =>
    Array.from({ length: 8 }, (_, i): [number, number] => [
      Math.round(Math.cos((i * Math.PI) / 4) * radius * 1e6) / 1e6,
      Math.round(Math.sin((i * Math.PI) / 4) * radius * 1e6) / 1e6,
    ]);
  const locomotion = createBlend2D([[0, 0], ...ring(1.4), ...ring(4)]) as Blend2D;
  const grid = createBlend2D(
    [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((x): [number, number] => [x, y]))
  ) as Blend2D;

  test('a point alone on itself', () => {
    expect(weights2D(grid, 1, -1)).toEqual([0, 0, 1, 0, 0, 0, 0, 0, 0]);
    expect(weights2D(locomotion, 0, 0)[0]).toBe(1);
  });

  test('inside the hull the weights put the value back together', () => {
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let i = 0; i < 200; i++) {
      const x = random() * 0.99;
      const y = random() * 0.99;
      const weights = weights2D(grid, x, y);
      expect(sum(weights)).toBeCloseTo(1, 6);
      expect(Math.min(...weights)).toBeGreaterThanOrEqual(0);
      const [rx, ry] = reconstruct(grid, weights);
      expect(rx).toBeCloseTo(x, 5);
      expect(ry).toBeCloseTo(y, 5);
      // At most three points take part
      expect(weights.filter((w) => w > 0).length).toBeLessThanOrEqual(3);
    }
    for (let i = 0; i < 200; i++) {
      const angle = random() * Math.PI;
      const radius = (random() * 0.5 + 0.5) * 3.6;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      const [rx, ry] = reconstruct(locomotion, weights2D(locomotion, x, y));
      expect(rx).toBeCloseTo(x, 4);
      expect(ry).toBeCloseTo(y, 4);
    }
  });

  test('on an edge, its two ends', () => {
    const weights = weights2D(grid, 0.5, -1);
    expect(weights[1]).toBeCloseTo(0.5);
    expect(weights[2]).toBeCloseTo(0.5);
    expect(sum(weights)).toBeCloseTo(1);
  });

  test('outside the hull, the nearest point on its edge', () => {
    const beside = weights2D(grid, 3, 0.5);
    expect(beside[5]).toBeCloseTo(0.5);
    expect(beside[8]).toBeCloseTo(0.5);
    const corner = weights2D(grid, 5, 5);
    expect(corner[8]).toBeCloseTo(1);
    expect(sum(corner)).toBeCloseTo(1);
    const fast = weights2D(locomotion, 10, 0);
    expect(fast[9]).toBeCloseTo(1);
  });

  test('points on one line blend along it', () => {
    const line = createBlend2D([
      [2, 2],
      [0, 0],
      [1, 1],
    ]) as Blend2D;
    expect(line.triangles.length).toBe(0);
    const weights = weights2D(line, 0.5, 0.6);
    expect(weights[0]).toBe(0);
    expect(weights[1]).toBeCloseTo(0.45);
    expect(weights[2]).toBeCloseTo(0.55);
    expect(weights2D(createBlend2D([[3, 4]]) as Blend2D, 0, 0)).toEqual([1]);
  });

  test('a position twice', () => {
    expect(
      createBlend2D([
        [0, 0],
        [1, 0],
        [0, 0],
      ])
    ).toBe(2);
  });
});
