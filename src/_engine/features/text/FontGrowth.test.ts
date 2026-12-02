import { describe, expect, test } from 'vitest';
import * as THREE from 'three/webgpu';
import {
  addFontGlyphs,
  encodeGlyphPageU,
  removeFontGlyph,
  setFontKerningClasses,
} from './FontGrowth';
import {
  FONT_KERNING_FORMAT,
  FONT_LAYOUT_FORMAT,
  GLYPH_PAGE_U_STRIDE,
  type FontKerningFile,
} from './FontLayoutFormat';
import { getFontGlyphIndex, getFontKerningKey, parseFontLayout } from './Fonts';
import type { GlyphTiles } from './GlyphTileFormat';
import { layoutText, TextLayoutBuffer, type TextLayoutParams } from './TextLayout';

// p395 Phase 2 step 5: a dynamic font's map growing after the parse (FontGrowth.ts), and the
// layout reading it: the runtime glyphs, their kerning classes, a decal's atlas glyphs only; Phase
// 3: an evicted glyph removed, its index reused

const PAGE_SIZE = 256;

/** A font of three atlas glyphs (space, `?`, `A`) in a 64 × 64 atlas; `AA` kerns −0.02 em */
const createFont = () =>
  parseFontLayout(
    'dyn',
    {
      format: FONT_LAYOUT_FORMAT,
      type: 'MTSDF',
      atlas: { file: 'dyn.atlas.1.ktx2', width: 64, height: 64, size: 48, pxRange: 8 },
      metrics: {
        ascender: 1,
        descender: -0.25,
        lineHeight: 1.3,
        underlineY: -0.1,
        underlineThickness: 0.05,
      },
      fallback: 0x3f,
      glyphs: {
        32: [0.25],
        63: [0.5, -0.05, -0.1, 0.55, 0.75, 0, 0, 30, 40],
        65: [0.6, -0.06, -0.09, 0.66, 0.87, 32, 0, 32, 48],
      },
      kerningUnitsPerEm: 1000,
      kerning: { 65: [65, -20] },
    },
    new THREE.Texture()
  );

/** A batch of tiles: each `[codePoint, advance, left, bottom, right, top, width, height]` */
const createTiles = (glyphs: number[][]): GlyphTiles => ({
  glyphs: Float32Array.from(glyphs.flat()),
  pixels: new Uint8Array(0),
  missing: [],
});

/** Ж (U+0416) and Я (U+042F), inked; a no-break space (U+00A0) without ink */
const ZHE = [0x416, 0.8, -0.05, -0.1, 0.85, 0.8, 40, 44];
const YA = [0x42f, 0.7, -0.04, -0.1, 0.72, 0.8, 36, 44];
const NBSP = [0xa0, 0.25, 0, 0, 0, 0, 0, 0];

/** Pairs with a Cyrillic letter as classes: `AЖ` −0.03 em, `ЖA` −0.04, `ЯЖ` +0.01; `A` is in
 * the file (it pairs with Ж) and `AA` isn't (two atlas glyphs: the layout's) */
const KERNING: FontKerningFile = {
  format: FONT_KERNING_FORMAT,
  unitsPerEm: 1000,
  // Left classes: A 1, Ж 2, Я 3
  left: [0x41, 1, 0x416, 2, 0x42f, 3],
  // Right classes: A 1, Ж 2
  right: [0x41, 1, 0x416, 2],
  classes: [
    [2, -30],
    [1, -40],
    [2, 10],
  ],
};

const glyphOf = (font: ReturnType<typeof createFont>, codePoint: number) =>
  font.glyphIndices.get(codePoint) as number;
const rect = (array: Float32Array, glyph: number) => [...array.slice(glyph * 4, glyph * 4 + 4)];

describe('addFontGlyphs', () => {
  test('appends the glyphs after the atlas’s, its arrays replaced by longer ones', () => {
    const font = createFont();
    const { codePoints, advances } = font;
    const added = addFontGlyphs(
      font,
      createTiles([ZHE, NBSP, YA]),
      [{ page: 0, x: 64, y: 0 }, null, { page: 1, x: 128, y: 32 }],
      PAGE_SIZE
    );
    expect(added).toEqual([0x416, 0xa0, 0x42f]);
    expect(font.glyphCount).toBe(6);
    expect(font.staticGlyphCount).toBe(3);
    expect(font.codePoints).not.toBe(codePoints);
    expect(font.advances).not.toBe(advances);
    expect([...font.codePoints.slice(0, 6)]).toEqual([32, 63, 65, 0x416, 0xa0, 0x42f]);
    expect([glyphOf(font, 0x416), glyphOf(font, 0xa0), glyphOf(font, 0x42f)]).toEqual([3, 4, 5]);
    expect(getFontGlyphIndex(font, 0x42f)).toBe(5);
    expect(font.advances[3]).toBeCloseTo(0.8);
    expect(font.advances[4]).toBeCloseTo(0.25);
  });

  test('a glyph’s plane rect is its tile’s; its atlas rect its page’s UV, the page in u', () => {
    const font = createFont();
    addFontGlyphs(
      font,
      createTiles([ZHE, YA]),
      [
        { page: 0, x: 64, y: 0 },
        { page: 1, x: 128, y: 32 },
      ],
      PAGE_SIZE
    );
    const zhe = glyphOf(font, 0x416);
    const ya = glyphOf(font, 0x42f);
    rect(font.planeRects, zhe).forEach((value, i) =>
      expect(value).toBeCloseTo([-0.05, -0.1, 0.9, 0.9][i], 5)
    );
    expect(rect(font.atlasRects, zhe)).toEqual([2.25, 0, 40 / 256, 44 / 256].map(Math.fround));
    expect(rect(font.atlasRects, ya)).toEqual([4.5, 0.125, 36 / 256, 44 / 256].map(Math.fround));
    // An atlas glyph's u stays below 1: the graph tells them apart
    expect(font.atlasRects[glyphOf(font, 65) * 4]).toBe(0.5);
  });

  test('encodeGlyphPageU: page 0 from 2, each page 2 more', () => {
    expect(GLYPH_PAGE_U_STRIDE).toBe(2);
    expect(encodeGlyphPageU(0.25, 0)).toBe(2.25);
    expect(encodeGlyphPageU(0.25, 3)).toBe(8.25);
  });

  test('a glyph without ink has zero rects; an inked one without a place isn’t added', () => {
    const font = createFont();
    const added = addFontGlyphs(font, createTiles([NBSP, YA]), [null, null], PAGE_SIZE);
    expect(added).toEqual([0xa0]);
    expect(rect(font.planeRects, glyphOf(font, 0xa0))).toEqual([0, 0, 0, 0]);
    expect(rect(font.atlasRects, glyphOf(font, 0xa0))).toEqual([0, 0, 0, 0]);
    // Я keeps drawing the fallback
    expect(font.glyphIndices.has(0x42f)).toBe(false);
    expect(getFontGlyphIndex(font, 0x42f)).toBe(font.fallbackIndex);
  });

  test('a code point the font has is skipped: the atlas’s, or one added before', () => {
    const font = createFont();
    const place = { page: 0, x: 64, y: 0 };
    addFontGlyphs(font, createTiles([ZHE]), [place], PAGE_SIZE);
    const added = addFontGlyphs(
      font,
      createTiles([[0x41, 9, 0, 0, 1, 1, 10, 10], ZHE]),
      [place, place],
      PAGE_SIZE
    );
    expect(added).toEqual([]);
    expect(font.glyphCount).toBe(4);
    expect(font.advances[glyphOf(font, 0x41)]).toBeCloseTo(0.6);
  });

  test('grows past many batches, keeping every glyph', () => {
    const font = createFont();
    for (let batch = 0; batch < 20; batch++) {
      const glyphs = Array.from({ length: 10 }, (_, i) => {
        const codePoint = 0x400 + batch * 10 + i;
        return [codePoint, 0.5, 0, 0, 0.5, 0.5, 20, 20];
      });
      addFontGlyphs(
        font,
        createTiles(glyphs),
        glyphs.map((_, i) => ({ page: 0, x: i * 22, y: batch * 10 })),
        PAGE_SIZE
      );
    }
    expect(font.glyphCount).toBe(203);
    expect(font.codePoints.length).toBeGreaterThanOrEqual(203);
    for (let glyph = 3; glyph < 203; glyph++) {
      expect(font.glyphIndices.get(font.codePoints[glyph])).toBe(glyph);
    }
    expect(font.atlasRects[202 * 4 + 1]).toBeCloseTo((19 * 10) / PAGE_SIZE, 5);
  });
});

// p395 Phase 3
describe('removeFontGlyph', () => {
  test('removes a runtime glyph from the map, zeroes its entries, and gives its index to the next', () => {
    const font = createFont();
    const classMaps = setFontKerningClasses(font, KERNING);
    const place = { page: 0, x: 64, y: 0 };
    addFontGlyphs(font, createTiles([ZHE, YA]), [place, place], PAGE_SIZE, classMaps);
    const zhe = glyphOf(font, 0x416);
    expect(removeFontGlyph(font, zhe)).toBe(0x416);
    expect(font.glyphIndices.has(0x416)).toBe(false);
    expect(getFontGlyphIndex(font, 0x416)).toBe(font.fallbackIndex);
    expect([font.codePoints[zhe], font.advances[zhe]]).toEqual([0, 0]);
    expect([...rect(font.planeRects, zhe), ...rect(font.atlasRects, zhe)]).toEqual(
      new Array(8).fill(0)
    );
    expect([font.kerningClasses!.left[zhe], font.kerningClasses!.right[zhe]]).toEqual([0, 0]);
    // A's glyph comes back in its index, with its classes; the count doesn't grow
    const freeGlyphs = [zhe];
    addFontGlyphs(font, createTiles([ZHE]), [place], PAGE_SIZE, classMaps, freeGlyphs);
    expect([glyphOf(font, 0x416), freeGlyphs.length, font.glyphCount]).toEqual([zhe, 0, 5]);
    expect(font.kerningClasses!.left[zhe]).toBe(2);
    expect(font.advances[zhe]).toBeCloseTo(0.8);
  });
});

describe('setFontKerningClasses', () => {
  test('the amounts in em by class, class 0 a row and a column of zeros', () => {
    const font = createFont();
    setFontKerningClasses(font, KERNING);
    const classes = font.kerningClasses!;
    expect(classes.stride).toBe(3);
    expect([...classes.amounts]).toEqual(
      [0, 0, 0, 0, 0, -0.03, 0, -0.04, 0, 0, 0, 0.01].map(Math.fround)
    );
    // The atlas's A has its classes; space and ? none
    expect(classes.left[glyphOf(font, 0x41)]).toBe(1);
    expect(classes.right[glyphOf(font, 0x41)]).toBe(1);
    expect(classes.left[glyphOf(font, 0x20)]).toBe(0);
  });

  test('glyphs added before and after it get their classes', () => {
    const font = createFont();
    addFontGlyphs(font, createTiles([ZHE]), [{ page: 0, x: 64, y: 0 }], PAGE_SIZE);
    const maps = setFontKerningClasses(font, KERNING);
    addFontGlyphs(font, createTiles([YA]), [{ page: 0, x: 108, y: 0 }], PAGE_SIZE, maps);
    const classes = font.kerningClasses!;
    expect(classes.left[glyphOf(font, 0x416)]).toBe(2);
    expect(classes.right[glyphOf(font, 0x416)]).toBe(2);
    expect(classes.left[glyphOf(font, 0x42f)]).toBe(3);
    expect(classes.right[glyphOf(font, 0x42f)]).toBe(0);
    expect(classes.left.length).toBe(font.codePoints.length);
  });
});

describe("the layout of a dynamic font's glyphs", () => {
  const params: TextLayoutParams = {
    size: 1,
    maxWidth: Infinity,
    lineHeight: 1.3,
    letterSpacing: 0,
    align: 'LEFT',
    anchor: 'BASELINE_LEFT',
  };

  /** Each inked glyph's quad x and tile u */
  const lay = (font: ReturnType<typeof createFont>, text: string, more = {}) => {
    const out = new TextLayoutBuffer();
    const missing: number[] = [];
    const count = layoutText(font, text, { ...params, ...more }, out, (_, codePoint) =>
      missing.push(codePoint)
    );
    const xs = Array.from({ length: count }, (_, i) => out.planeRects[i * 4]);
    const us = Array.from({ length: count }, (_, i) => out.atlasRects[i * 4]);
    return { xs, us, missing };
  };

  const createGrownFont = () => {
    const font = createFont();
    const maps = setFontKerningClasses(font, KERNING);
    addFontGlyphs(
      font,
      createTiles([ZHE, YA]),
      [
        { page: 0, x: 64, y: 0 },
        { page: 0, x: 108, y: 0 },
      ],
      PAGE_SIZE,
      maps
    );
    return font;
  };

  test('draws a runtime glyph from its page; before it came, the fallback', () => {
    const before = lay(createFont(), 'AЖ');
    expect(before.missing).toEqual([0x416]);
    expect(before.us).toEqual([0.5, 0]);
    const after = lay(createGrownFont(), 'AЖ');
    expect(after.missing).toEqual([]);
    expect(after.us).toEqual([0.5, 2.25]);
  });

  test('kerns a pair with a runtime glyph by its classes, two atlas glyphs by the map', () => {
    const font = createGrownFont();
    // A advances 0.6, Ж 0.8; the quads' x is the pen plus the plane's left
    const ax = -0.06;
    const zheLeft = -0.05;
    expect(lay(font, 'AЖ').xs[1]).toBeCloseTo(0.6 - 0.03 + zheLeft, 5);
    expect(lay(font, 'ЖA').xs[1]).toBeCloseTo(0.8 - 0.04 + ax, 5);
    expect(lay(font, 'ЯЖ').xs[1]).toBeCloseTo(0.7 + 0.01 + zheLeft, 5);
    // Я has no right class: no kerning after Ж
    expect(lay(font, 'ЖЯ').xs[1]).toBeCloseTo(0.8 - 0.04, 5);
    // AA is the map's
    expect(font.kerning.get(getFontKerningKey(0x41, 0x41))).toBeCloseTo(-0.02);
    expect(lay(font, 'AA').xs[1]).toBeCloseTo(0.6 - 0.02 + ax, 5);
    // Two atlas glyphs the map lacks: 0, whatever their classes
    expect(lay(font, '?A').xs[1]).toBeCloseTo(0.5 + ax, 5);
  });

  test('staticGlyphsOnly: a runtime glyph reads as missing (a decal samples the atlas)', () => {
    const font = createGrownFont();
    const result = lay(font, 'AЖ', { staticGlyphsOnly: true });
    expect(result.missing).toEqual([0x416]);
    expect(result.us).toEqual([0.5, 0]);
  });
});
