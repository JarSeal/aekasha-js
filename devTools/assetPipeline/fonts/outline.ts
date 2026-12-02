import {
  flattenOutline,
  type Contour,
  type OutlineCommand,
} from '../../../src/_engine/features/text/GlyphOutline';

// A glyph's outline (p391 D1's true SDF): the overlap check the true SDF needs (Phase 2: a contour
// edge inside another contour's fill is no edge of the glyph). The flattening is the engine's
// (`GlyphOutline.ts`, p395 D1: the dynamic atlas's worker job flattens the same way).
export { flattenOutline, type Contour, type OutlineCommand };

/** A contour's signed area: positive counter-clockwise (y up) */
export const getSignedArea = (contour: Contour) => {
  let area = 0;
  const n = contour.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    area += contour[i] * contour[j + 1] - contour[j] * contour[i + 1];
  }
  return area / 2;
};

/** A contour's winding number around a point (counter-clockwise +1) */
export const getContourWinding = (contour: Contour, px: number, py: number) => {
  let winding = 0;
  const n = contour.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    const ax = contour[i];
    const ay = contour[i + 1];
    const bx = contour[j];
    const by = contour[j + 1];
    const side = (bx - ax) * (py - ay) - (px - ax) * (by - ay);
    if (ay <= py) {
      if (by > py && side > 0) winding++;
    } else if (by <= py && side < 0) {
      winding--;
    }
  }
  return winding;
};

/** Points per contour the overlap check tests, evenly along its length */
const OVERLAP_SAMPLES = 128;

/**
 * Whether an edge of one contour runs inside another contour's fill (non-zero winding): a glyph
 * whose contours overlap (a static font cut from a variable one without removing its overlaps).
 * The fill is right either way; the true SDF isn't, inside near such an edge. A point of a contour
 * is on the glyph's edge when exactly one of its sides is outside: the other contours' winding
 * there is `w`, and its own contour adds its direction on its inner side. The points are spread
 * evenly along each contour (not its segments' midpoints: a long straight edge has one, which may
 * lie outside the part that overlaps).
 */
export const hasOverlappingContours = (contours: readonly Contour[]) => {
  if (contours.length < 2) return false;
  const isOnEdge = (c: number, direction: number, x: number, y: number) => {
    let others = 0;
    for (let o = 0; o < contours.length; o++) {
      if (o !== c) others += getContourWinding(contours[o], x, y);
    }
    return others === 0 || others + direction === 0;
  };
  for (let c = 0; c < contours.length; c++) {
    const contour = contours[c];
    const direction = Math.sign(getSignedArea(contour));
    if (!direction) continue;
    const n = contour.length;
    let perimeter = 0;
    for (let i = 0; i < n; i += 2) {
      const j = (i + 2) % n;
      perimeter += Math.hypot(contour[j] - contour[i], contour[j + 1] - contour[i + 1]);
    }
    const step = perimeter / OVERLAP_SAMPLES;
    // The next sample's distance along the contour: half a step in, so none lands on a vertex
    let next = step / 2;
    let walked = 0;
    for (let i = 0; i < n; i += 2) {
      const j = (i + 2) % n;
      const length = Math.hypot(contour[j] - contour[i], contour[j + 1] - contour[i + 1]);
      while (next < walked + length) {
        const t = (next - walked) / length;
        const x = contour[i] + t * (contour[j] - contour[i]);
        const y = contour[i + 1] + t * (contour[j + 1] - contour[i + 1]);
        if (!isOnEdge(c, direction, x, y)) return true;
        next += step;
      }
      walked += length;
    }
  }
  return false;
};
