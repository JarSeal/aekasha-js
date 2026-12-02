import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateGlyphSdf, type SdfProjection } from '../../../src/_engine/features/text/GlyphSdf';
import { ROOT } from '../../paths';
import { openFont } from './fontFile';
import { flattenOutline, type Contour, type OutlineCommand } from './outline';

// p395 Phase 2 step 1: the engine's fast true SDF (GlyphSdf.ts), which the encoder writes into
// its atlases since p395, against the brute-force field it replaced (p391's trueSdf.ts, kept here
// as the reference): byte for byte on every inked glyph of the toolkit's fonts, at the encoder's
// flattening (a hundredth of an atlas pixel). A difference here moves every font's output.

/** p391's true SDF: every pixel's distance to every segment, signed by non-zero winding (em) */
const generateReferenceSdf = (
  contours: readonly Contour[],
  projection: SdfProjection,
  width: number,
  height: number
): Uint8Array => {
  const out = new Uint8ClampedArray(width * height);
  const { scale, xTranslate, yTranslate, range } = projection;
  for (let row = 0; row < height; row++) {
    const py = (height - row - 0.5) / scale - yTranslate;
    for (let x = 0; x < width; x++) {
      const px = (x + 0.5) / scale - xTranslate;
      let nearest = Infinity;
      let winding = 0;
      for (const contour of contours) {
        const n = contour.length;
        let ax = contour[n - 2];
        let ay = contour[n - 1];
        for (let i = 0; i < n; i += 2) {
          const bx = contour[i];
          const by = contour[i + 1];
          const ex = bx - ax;
          const ey = by - ay;
          const wx = px - ax;
          const wy = py - ay;
          const lengthSq = ex * ex + ey * ey;
          const t = lengthSq ? Math.min(1, Math.max(0, (wx * ex + wy * ey) / lengthSq)) : 0;
          const dx = wx - t * ex;
          const dy = wy - t * ey;
          const distanceSq = dx * dx + dy * dy;
          if (distanceSq < nearest) nearest = distanceSq;
          const side = ex * wy - wx * ey;
          if (ay <= py) {
            if (by > py && side > 0) winding++;
          } else if (by <= py && side < 0) {
            winding--;
          }
          ax = bx;
          ay = by;
        }
      }
      const distance = Math.sqrt(nearest);
      out[row * width + x] = ((winding !== 0 ? distance : -distance) / range + 0.5) * 256;
    }
  }
  return new Uint8Array(out.buffer);
};

/** msdfgen-wasm's tile for a glyph box in em (`computeGlpyhMsdfData`) */
const getTile = (contours: readonly Contour[], size: number, pxRange: number) => {
  let [left, bottom, right, top] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const contour of contours) {
    for (let i = 0; i < contour.length; i += 2) {
      left = Math.min(left, contour[i]);
      right = Math.max(right, contour[i]);
      bottom = Math.min(bottom, contour[i + 1]);
      top = Math.max(top, contour[i + 1]);
    }
  }
  const width = size * (right - left) + pxRange;
  const height = size * (top - bottom) + pxRange;
  return {
    width: Math.round(width),
    height: Math.round(height),
    scale: size,
    range: pxRange / size,
    xTranslate: -left + pxRange / size / 2,
    yTranslate: -bottom + pxRange / size / 2 - (height - Math.round(height)) / size,
  };
};

const FONTS = [
  { file: 'src/toolkit/fonts/plexSans/IBMPlexSans-Medium.woff', sizes: [48, 32] },
  { file: 'src/toolkit/fonts/plexMono/IBMPlexMono-Regular.woff', sizes: [48] },
  { file: 'src/toolkit/fonts/plexSansDisplay/IBMPlexSans-Bold.woff', sizes: [48] },
];

describe('generateGlyphSdf against the brute-force field', () => {
  for (const { file, sizes } of FONTS) {
    it(`matches it byte for byte on every glyph of ${path.basename(file)}`, () => {
      const font = openFont(new Uint8Array(fs.readFileSync(path.join(ROOT, file))));
      let glyphs = 0;
      for (const codePoint of font.characterSet) {
        const glyph = font.glyphForCodePoint(codePoint);
        if (!glyph.id) continue;
        for (const size of sizes) {
          const commands = glyph.path.commands as OutlineCommand[];
          // The encoder's flattening: a hundredth of an atlas pixel
          const contours = flattenOutline(commands, font.unitsPerEm, 0.01 / size);
          if (!contours.length) continue;
          const tile = getTile(contours, size, 8);
          const fast = generateGlyphSdf(contours, tile, tile.width, tile.height);
          const reference = generateReferenceSdf(contours, tile, tile.width, tile.height);
          if (!fast.every((value, i) => value === reference[i])) {
            const at = fast.findIndex((value, i) => value !== reference[i]);
            expect.fail(
              `U+${codePoint.toString(16)} at ${size} px: pixel ${at} is ${fast[at]}, the reference ${reference[at]}`
            );
          }
          glyphs++;
        }
      }
      expect(glyphs).toBeGreaterThan(200);
    });
  }
});
