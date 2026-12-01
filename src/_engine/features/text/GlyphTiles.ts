import type { GlyfFont } from './GlyfReader';
import { flattenOutline, type OutlineCommand } from './GlyphOutline';
import { generateGlyphSdf } from './GlyphSdf';

// A dynamic font's glyph tiles (p395 D1, D2): what the encoder's atlas would hold for a glyph,
// made at runtime from the font's subset (`GlyfReader.ts`): the outline flattened as the encoder
// does (a hundredth of an atlas pixel), its tile and projection as msdfgen-wasm's
// `computeGlpyhMsdfData` gives them for the outline's exact box (msdfgen's `bound()`: the curves'
// extrema, not the flattened points'; as 32-bit floats, as msdfgen-wasm keeps it), and its true SDF (`GlyphSdf.ts`) in
// every channel, so the text graph's median of RGB reads the field its alpha holds and the graph
// doesn't change. The advance and the plane rounded to 4 decimals as the layout's are, so a
// dynamic glyph's numbers are a static one's (`devTools/assetPipeline/fonts/glyphTiles.test.ts`).
// The assets worker's glyph job runs it, and the main thread when the worker can't. Import-free.

/** The flattening's tolerance in atlas pixels: the encoder's */
const FLATTEN_TOLERANCE_PX = 0.01;

/**
 * Floats per glyph in {@link GlyphTiles}' `glyphs`: code point, advance, the plane's left,
 * bottom, right and top (em, rounded to 4 decimals, y up, the tile's whole quad), the tile's
 * width and height in pixels (0 without ink).
 * @internal
 */
export const GLYPH_TILE_STRIDE = 8;

/**
 * A batch of glyph tiles: each glyph's numbers, the inked ones' pixels one after the other (rows
 * top first, `channels` bytes a pixel), and the code points the font has no glyph for (or one
 * the reader can't place).
 * @internal
 */
export type GlyphTiles = {
  glyphs: Float32Array;
  pixels: Uint8Array;
  missing: number[];
};

/**
 * The tile options: the font's em size and distance range in atlas pixels, and the atlas's
 * channels (4 for `MTSDF` and `MSDF`, the field in each; 1 for `SDF`).
 * @internal
 */
export type GlyphTileOptions = { size: number; pxRange: number; channels: 1 | 4 };

/** Rounded to 4 decimals, never -0: the layout's em values (`roundEm` in the encoder) */
const roundEm = (value: number) => Math.round(value * 1e4) / 1e4 || 0;

/**
 * A glyph tile's size and projection for an outline's box in em: msdfgen-wasm's
 * `computeGlpyhMsdfData` (the range's half on each side, the height's rounding taken from the
 * bottom), which the encoder's atlases use. Zero-sized for an empty box.
 * @internal
 */
export const getGlyphTileProjection = (
  box: { left: number; bottom: number; right: number; top: number },
  size: number,
  pxRange: number
) => {
  const { left, bottom, right, top } = box;
  const width = size * (right - left) + pxRange;
  const height = size * (top - bottom) + pxRange;
  const isEmpty = right === left && top === bottom;
  return {
    width: isEmpty ? 0 : Math.round(width),
    height: isEmpty ? 0 : Math.round(height),
    scale: size,
    range: pxRange / size,
    xTranslate: isEmpty ? 0 : -left + pxRange / size / 2,
    yTranslate: isEmpty ? 0 : -bottom + pxRange / size / 2 - (height - Math.round(height)) / size,
  };
};

/** A box growing to hold points */
type Box = { left: number; bottom: number; right: number; top: number };

const addPoint = (box: Box, x: number, y: number) => {
  if (x < box.left) box.left = x;
  if (x > box.right) box.right = x;
  if (y < box.bottom) box.bottom = y;
  if (y > box.top) box.top = y;
};

/** msdfgen's `mix`: `(1 − t) a + t b` */
const mix = (a: number, b: number, t: number) => (1 - t) * a + t * b;

/**
 * A TrueType outline's exact box in em, as msdfgen's `Shape::bound` makes it: each segment's
 * ends, and a quadratic's extremum on each axis where its derivative is 0 inside the curve
 * (`QuadraticSegment::bound`); null without a point. A cubic (`bezierCurveTo`) isn't read: `glyf`
 * has none.
 * @internal
 */
export const getOutlineBox = (commands: readonly OutlineCommand[], unitsPerEm: number) => {
  const box: Box = { left: Infinity, bottom: Infinity, right: -Infinity, top: -Infinity };
  const s = 1 / unitsPerEm;
  let x = 0;
  let y = 0;
  for (const { command, args } of commands) {
    if (command === 'moveTo' || command === 'lineTo') {
      x = args[0] * s;
      y = args[1] * s;
      addPoint(box, x, y);
    } else if (command === 'quadraticCurveTo') {
      const [cx, cy, ex, ey] = [args[0] * s, args[1] * s, args[2] * s, args[3] * s];
      addPoint(box, ex, ey);
      for (const axis of [0, 1]) {
        const [p0, p1, p2] = axis ? [y, cy, ey] : [x, cx, ex];
        const bottom = p1 - p0 - (p2 - p1);
        if (!bottom) continue;
        const t = (p1 - p0) / bottom;
        if (t > 0 && t < 1) {
          addPoint(
            box,
            mix(mix(x, cx, t), mix(cx, ex, t), t),
            mix(mix(y, cy, t), mix(cy, ey, t), t)
          );
        }
      }
      x = ex;
      y = ey;
    }
  }
  return box.left === Infinity ? null : box;
};

/**
 * The tiles of the code points the font has, in their order: a glyph without ink its advance
 * alone (a 0 × 0 tile), one the font lacks or the reader can't place in `missing`.
 * @internal
 */
export const generateGlyphTiles = (
  font: GlyfFont,
  codePoints: readonly number[],
  opts: GlyphTileOptions
): GlyphTiles => {
  const { size, pxRange, channels } = opts;
  const glyphs = new Float32Array(codePoints.length * GLYPH_TILE_STRIDE);
  const fields: Uint8Array[] = [];
  const missing: number[] = [];
  let count = 0;
  let bytes = 0;
  for (const codePoint of codePoints) {
    const glyph = font.getGlyphIndex(codePoint);
    const path = glyph ? font.getPath(glyph) : null;
    if (!path) {
      missing.push(codePoint);
      continue;
    }
    const at = count * GLYPH_TILE_STRIDE;
    glyphs[at] = codePoint;
    glyphs[at + 1] = roundEm(font.getAdvance(glyph) / font.unitsPerEm);
    count++;
    const exact = getOutlineBox(path, font.unitsPerEm);
    if (!exact) continue;
    // msdfgen-wasm keeps a glyph's bounds as 32-bit floats and projects in doubles from them: so
    // does this (in doubles, Å's ring moved a byte of its field)
    const box = {
      left: Math.fround(exact.left),
      bottom: Math.fround(exact.bottom),
      right: Math.fround(exact.right),
      top: Math.fround(exact.top),
    };
    const tile = getGlyphTileProjection(box, size, pxRange);
    if (!tile.width || !tile.height) continue;
    glyphs[at + 2] = roundEm(-tile.xTranslate);
    glyphs[at + 3] = roundEm(-tile.yTranslate);
    glyphs[at + 4] = roundEm(tile.width / tile.scale - tile.xTranslate);
    glyphs[at + 5] = roundEm(tile.height / tile.scale - tile.yTranslate);
    glyphs[at + 6] = tile.width;
    glyphs[at + 7] = tile.height;
    const contours = flattenOutline(path, font.unitsPerEm, FLATTEN_TOLERANCE_PX / size);
    const field = generateGlyphSdf(contours, tile, tile.width, tile.height);
    if (channels === 1) {
      fields.push(field);
    } else {
      const rgba = new Uint8Array(field.length * 4);
      for (let p = 0; p < field.length; p++) {
        const value = field[p];
        rgba[p * 4] = value;
        rgba[p * 4 + 1] = value;
        rgba[p * 4 + 2] = value;
        rgba[p * 4 + 3] = value;
      }
      fields.push(rgba);
    }
    bytes += fields[fields.length - 1].length;
  }
  const pixels = new Uint8Array(bytes);
  let offset = 0;
  for (const field of fields) {
    pixels.set(field, offset);
    offset += field.length;
  }
  return { glyphs: glyphs.slice(0, count * GLYPH_TILE_STRIDE), pixels, missing };
};
