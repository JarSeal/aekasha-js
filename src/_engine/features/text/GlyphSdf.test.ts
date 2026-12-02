import { describe, expect, it } from 'vitest';
import { flattenOutline, type OutlineCommand } from './GlyphOutline';
import { generateGlyphSdf } from './GlyphSdf';

// p391 Phase 2 section 3 (moved from the encoder's trueSdf.test.ts by p395 Phase 2): the true SDF
// on a shape whose distances are known (D1's mapping: `distance / range + 0.5`, the byte
// `clamp(256 x)`, inside positive, rows top first). The glyphs against their outline are the
// encoder's encodeFont.test.ts', the field against the brute-force one its glyphSdf.test.ts'.

/** A unit square (em), counter-clockwise or clockwise: the field mustn't care */
const squareOf = (clockwise: boolean): OutlineCommand[] => {
  const corners = [
    [0, 0],
    [1000, 0],
    [1000, 1000],
    [0, 1000],
  ];
  if (clockwise) corners.reverse();
  return [
    { command: 'moveTo', args: corners[0] },
    ...corners.slice(1).map((args) => ({ command: 'lineTo' as const, args })),
    { command: 'closePath', args: [] },
  ];
};

/** The byte msdfgen-wasm writes for a value (a Uint8ClampedArray's rounding) */
const toByte = (value: number) => Uint8ClampedArray.of(value * 256)[0];

describe('generateGlyphSdf', () => {
  // 10 px per em, the square at (1, 1) px of a 12 × 12 tile, a range of 4 px (0.4 em)
  const projection = { scale: 10, xTranslate: 0.1, yTranslate: 0.1, range: 0.4 };

  for (const clockwise of [false, true]) {
    it(`maps the signed distance as msdfgen does (${clockwise ? 'clockwise' : 'counter-clockwise'})`, () => {
      const contours = flattenOutline(squareOf(clockwise), 1000, 1e-6);
      const field = generateGlyphSdf(contours, projection, 12, 12);
      const at = (x: number, rowFromTop: number) => field[rowFromTop * 12 + x];
      // Pixel (x, row) samples em ((x + 0.5) / 10 − 0.1, (12 − row − 0.5) / 10 − 0.1)
      // The centre (x 5, row 6: em 0.45, 0.45): 0.45 em inside
      expect(at(5, 6)).toBe(toByte(0.45 / 0.4 + 0.5));
      // Just inside the left edge (x 1: em 0.05), mid-height: 0.05 em in
      expect(at(1, 6)).toBe(toByte(0.05 / 0.4 + 0.5));
      // Just outside it (x 0: em −0.05): 0.05 em out
      expect(at(0, 6)).toBe(toByte(-0.05 / 0.4 + 0.5));
      // Outside a corner (x 0, row 11: em (−0.05, −0.05)): to the corner, diagonally
      expect(at(0, 11)).toBe(toByte(-Math.hypot(0.05, 0.05) / 0.4 + 0.5));
      // The bottom row is the shape's bottom (y up): row 10 is em y 0.05, inside
      expect(at(5, 10)).toBe(toByte(0.05 / 0.4 + 0.5));
    });
  }

  it('clamps far distances to 0 and 255', () => {
    const contours = flattenOutline(squareOf(false), 1000, 1e-6);
    const far = { scale: 10, xTranslate: 3, yTranslate: 0.1, range: 0.2 };
    const field = generateGlyphSdf(contours, far, 2, 12);
    expect(field[6 * 2]).toBe(0);
    const inside = generateGlyphSdf(contours, { ...projection, range: 0.1 }, 12, 12);
    expect(inside[6 * 12 + 5]).toBe(255);
  });

  it('gives the same field after its scratch arrays grew for a larger glyph (p395)', () => {
    const contours = flattenOutline(squareOf(false), 1000, 1e-6);
    const before = generateGlyphSdf(contours, projection, 12, 12);
    // A circle of many segments on a large tile: every scratch array grows
    const circle: OutlineCommand[] = [{ command: 'moveTo', args: [1000, 500] }];
    for (let i = 1; i < 5000; i++) {
      const a = (i / 5000) * 2 * Math.PI;
      circle.push({ command: 'lineTo', args: [500 + 500 * Math.cos(a), 500 + 500 * Math.sin(a)] });
    }
    circle.push({ command: 'closePath', args: [] });
    const large = { scale: 300, xTranslate: 0.05, yTranslate: 0.05, range: 0.05 };
    const field = generateGlyphSdf(flattenOutline(circle, 1000, 1e-6), large, 330, 330);
    // The centre is far inside, a corner far outside
    expect(field[165 * 330 + 165]).toBe(255);
    expect(field[0]).toBe(0);
    expect(generateGlyphSdf(contours, projection, 12, 12)).toEqual(before);
  });
});
