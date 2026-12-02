import { describe, expect, it } from 'vitest';
import {
  flattenOutline,
  getContourWinding,
  getSignedArea,
  hasOverlappingContours,
  type OutlineCommand,
} from './outline';

// p391 Phase 2 section 3: the true SDF's outline (D1): the overlap check (the flattening's tests
// are the engine's, GlyphOutline.test.ts)

/** A square path in font units, counter-clockwise unless `clockwise` */
const square = (x: number, y: number, size: number, clockwise = false): OutlineCommand[] => {
  const corners = [
    [x, y],
    [x + size, y],
    [x + size, y + size],
    [x, y + size],
  ];
  if (clockwise) corners.reverse();
  return [
    { command: 'moveTo', args: corners[0] },
    ...corners.slice(1).map((args) => ({ command: 'lineTo' as const, args })),
    { command: 'closePath', args: [] },
  ];
};

describe('winding and area', () => {
  it('count a counter-clockwise contour +1, a clockwise one −1', () => {
    const [ccw] = flattenOutline(square(0, 0, 1000), 1000, 0.001);
    const [cw] = flattenOutline(square(0, 0, 1000, true), 1000, 0.001);
    expect(getSignedArea(ccw)).toBeCloseTo(1);
    expect(getSignedArea(cw)).toBeCloseTo(-1);
    expect(getContourWinding(ccw, 0.5, 0.5)).toBe(1);
    expect(getContourWinding(cw, 0.5, 0.5)).toBe(-1);
    expect(getContourWinding(ccw, 1.5, 0.5)).toBe(0);
  });
});

describe('hasOverlappingContours', () => {
  const contoursOf = (...paths: OutlineCommand[][]) => flattenOutline(paths.flat(), 1000, 0.001);

  it('finds two contours of one direction that overlap', () => {
    expect(hasOverlappingContours(contoursOf(square(0, 0, 600), square(400, 400, 600)))).toBe(true);
    // One inside the other, of one direction: its whole edge is inside the fill
    expect(hasOverlappingContours(contoursOf(square(0, 0, 1000), square(300, 300, 300)))).toBe(
      true
    );
  });

  it('passes a hole (a contour of the other direction inside) and contours apart', () => {
    expect(
      hasOverlappingContours(contoursOf(square(0, 0, 1000), square(300, 300, 300, true)))
    ).toBe(false);
    expect(hasOverlappingContours(contoursOf(square(0, 0, 400), square(600, 0, 400)))).toBe(false);
    expect(hasOverlappingContours(contoursOf(square(0, 0, 400)))).toBe(false);
  });
});
