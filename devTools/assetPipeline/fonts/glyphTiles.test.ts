import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getFontCharsetPresetCodePoints } from '../../../src/_engine/features/text/FontCharsets';
import { openGlyfFont } from '../../../src/_engine/features/text/GlyfReader';
import { flattenOutline } from '../../../src/_engine/features/text/GlyphOutline';
import { generateGlyphSdf } from '../../../src/_engine/features/text/GlyphSdf';
import { GLYPH_TILE_STRIDE } from '../../../src/_engine/features/text/GlyphTileFormat';
import {
  generateGlyphTiles,
  getGlyphTileProjection,
} from '../../../src/_engine/features/text/GlyphTiles';
import type { FontAsset } from '../../../src/_engine/schemas';
import { ROOT } from '../../paths';
import { generateFontDynamicSourceAsync } from './dynamicSource';
import { generateFontAtlasAsync } from './encodeFont';
import { openFont } from './fontFile';
import { createFontSource } from './fontSource';
import { roundEm } from './layout';
import type { OutlineCommand } from './outline';

// p395 Phase 2 step 3: the dynamic atlas's `glyf` reader against fontkit on the lean subsets the
// encoder ships (every glyph's index, advance and field), and its tiles against the static atlas
// the encoder makes of the same characters (the same tile, plane, advance and true SDF), so a
// dynamic glyph draws as a static one would.

const FONTS = [
  { dir: 'src/toolkit/fonts/plexSans', file: './IBMPlexSans-Medium.woff' },
  { dir: 'src/toolkit/fonts/plexMono', file: './IBMPlexMono-Regular.woff' },
  { dir: 'src/toolkit/fonts/plexSansDisplay', file: './IBMPlexSans-Bold.woff' },
];

const sourceOf = (dir: string, fileName: string, data: Omit<FontAsset, 'fileName'>) => {
  const source = createFontSource(path.join(ROOT, dir, 'test.font.json'), { fileName, ...data });
  if ('error' in source) throw new Error(source.error);
  return source;
};

/** The lean subset of a font's Latin, Greek and Cyrillic (nothing in an atlas), as shipped */
const makeSubsetAsync = async (dir: string, file: string) =>
  (
    await generateFontDynamicSourceAsync(
      sourceOf(dir, file, { dynamic: { scripts: ['LATIN', 'GREEK', 'CYRILLIC'] } }),
      []
    )
  ).subset;

describe('openGlyfFont against fontkit', () => {
  for (const { dir, file } of FONTS) {
    it(`reads every character's glyph, advance and outline: ${path.basename(dir)}`, async () => {
      const subset = await makeSubsetAsync(dir, file);
      const reader = openGlyfFont(subset);
      const font = openFont(subset);
      expect(reader.unitsPerEm).toBe(font.unitsPerEm);
      expect(reader.glyphCount).toBe(font.numGlyphs);
      let glyphs = 0;
      for (const codePoint of font.characterSet) {
        const glyph = font.glyphForCodePoint(codePoint);
        expect([codePoint, reader.getGlyphIndex(codePoint)]).toEqual([codePoint, glyph.id]);
        expect(reader.getAdvance(glyph.id)).toBe(glyph.advanceWidth);
        const path = reader.getPath(glyph.id);
        expect(path).not.toBeNull();
        // The field from either outline: byte for byte (fontkit's commands may start elsewhere)
        const size = 48;
        const ours = flattenOutline(path as OutlineCommand[], font.unitsPerEm, 0.01 / size);
        const theirs = flattenOutline(
          glyph.path.commands as OutlineCommand[],
          font.unitsPerEm,
          0.01 / size
        );
        if (!theirs.length) {
          expect(ours).toHaveLength(0);
          continue;
        }
        const tile = getGlyphTileProjection(
          {
            left: Math.min(...theirs.flatMap((c) => [...c].filter((_, i) => i % 2 === 0))),
            right: Math.max(...theirs.flatMap((c) => [...c].filter((_, i) => i % 2 === 0))),
            bottom: Math.min(...theirs.flatMap((c) => [...c].filter((_, i) => i % 2 === 1))),
            top: Math.max(...theirs.flatMap((c) => [...c].filter((_, i) => i % 2 === 1))),
          },
          size,
          8
        );
        expect(generateGlyphSdf(ours, tile, tile.width, tile.height)).toEqual(
          generateGlyphSdf(theirs, tile, tile.width, tile.height)
        );
        glyphs++;
      }
      expect(glyphs).toBeGreaterThan(300);
      // A character the subset lacks is glyph 0
      expect(reader.getGlyphIndex(0x4e00)).toBe(0);
    }, 15_000); // About 2 s; slower when the whole suite shares the cores
  }
});

describe('generateGlyphTiles against the static atlas', () => {
  it('makes the tile, plane, advance and true SDF the encoder’s atlas holds', async () => {
    const { dir, file } = FONTS[0];
    const codePoints = [
      ...getFontCharsetPresetCodePoints('ASCII'),
      ...getFontCharsetPresetCodePoints('LATIN_1'),
    ];
    const atlas = await generateFontAtlasAsync(
      sourceOf(dir, file, { charset: { presets: ['ASCII', 'LATIN_1'] } }),
      { warn: () => {} }
    );
    const reader = openGlyfFont(await makeSubsetAsync(dir, file));
    const tiles = generateGlyphTiles(reader, codePoints, { size: 48, pxRange: 8, channels: 4 });
    const staticGlyphs = new Map(atlas.layout.glyphs.map((glyph) => [glyph.codePoint, glyph]));
    expect(tiles.missing).toEqual(codePoints.filter((cp) => !staticGlyphs.has(cp)));

    let offset = 0;
    let inked = 0;
    for (let i = 0; i < tiles.glyphs.length; i += GLYPH_TILE_STRIDE) {
      const [codePoint, advance, left, bottom, right, top, width, height] = tiles.glyphs.subarray(
        i,
        i + GLYPH_TILE_STRIDE
      );
      const expected = staticGlyphs.get(codePoint);
      if (!expected) throw new Error(`U+${codePoint.toString(16)} isn't in the atlas`);
      const label = `U+${codePoint.toString(16)}`;
      expect([label, advance]).toEqual([label, Math.fround(roundEm(expected.advance))]);
      if (!expected.tile) {
        expect([label, width, height]).toEqual([label, 0, 0]);
        continue;
      }
      const [x, y, w, h] = expected.tile.atlas;
      expect([label, width, height]).toEqual([label, w, h]);
      expect([label, left, bottom, right, top]).toEqual([
        label,
        ...expected.tile.plane.map((value) => Math.fround(roundEm(value))),
      ]);
      // The field in every channel; the static atlas's alpha is the true SDF
      for (let row = 0; row < h; row++) {
        for (let col = 0; col < w; col++) {
          const value = tiles.pixels[offset + (row * w + col) * 4];
          const rgba = tiles.pixels.subarray(
            offset + (row * w + col) * 4,
            offset + (row * w + col) * 4 + 4
          );
          if (rgba.some((channel) => channel !== value)) expect.fail(`${label}: channels differ`);
          const staticAlpha = atlas.pixels[((y + row) * atlas.width + x + col) * 4 + 3];
          if (value !== staticAlpha) {
            expect.fail(`${label} pixel (${col}, ${row}): ${value}, the atlas ${staticAlpha}`);
          }
        }
      }
      offset += w * h * 4;
      inked++;
    }
    expect(offset).toBe(tiles.pixels.length);
    expect(inked).toBeGreaterThan(150);
  }, 15_000); // About 2 s; slower when the whole suite shares the cores

  it('writes one channel for an SDF font, and lists what the font lacks', async () => {
    const { dir, file } = FONTS[0];
    const reader = openGlyfFont(await makeSubsetAsync(dir, file));
    // å, a space (no ink), 一 (not in the font)
    const tiles = generateGlyphTiles(reader, [0xe5, 0x20, 0x4e00], {
      size: 32,
      pxRange: 6,
      channels: 1,
    });
    expect(tiles.missing).toEqual([0x4e00]);
    expect(tiles.glyphs).toHaveLength(2 * GLYPH_TILE_STRIDE);
    const [width, height] = tiles.glyphs.subarray(6, 8);
    expect(tiles.pixels).toHaveLength(width * height);
    expect([...tiles.glyphs.subarray(GLYPH_TILE_STRIDE + 2, 2 * GLYPH_TILE_STRIDE)]).toEqual([
      0, 0, 0, 0, 0, 0,
    ]);
  });
});
