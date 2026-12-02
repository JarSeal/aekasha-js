import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  getFontCharsetPresetCodePoints,
  getFontDynamicScriptCodePoints,
} from '../../../src/_engine/features/text/FontCharsets';
import type { FontAsset } from '../../../src/_engine/schemas';
import { ROOT } from '../../paths';
import { FONT_SUBSET_NAME, generateFontDynamicSourceAsync } from './dynamicSource';
import { generateFontAtlasAsync } from './encodeFont';
import { openFont } from './fontFile';
import { createFontSource, getFontKeyParams, type FontSource } from './fontSource';
import { getGposKerning } from './gposKerning';
import type { FontKerningFile } from './layout';
import { readSfnt, writeSfnt } from './sfnt';

// p395 Phase 2 step 2: a dynamic font's source (its scripts' characters the atlas lacks, as a lean
// TrueType subset) and its kerning file (the pairs with one of them, as classes), from the
// toolkit's plexSans; the CFF refusal; a static font's key untouched.

const PLEX_SANS_DIR = path.join(ROOT, 'src/toolkit/fonts/plexSans');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'aek-dynamic-font-'));
afterAll(() => fs.rmSync(TMP, { recursive: true, force: true }));

/** A font source for a JSON beside a font file (the toolkit's plexSans by default) */
const sourceOf = (
  data: Omit<FontAsset, 'fileName'>,
  dir = PLEX_SANS_DIR,
  fileName = './IBMPlexSans-Medium.woff'
) => {
  const source = createFontSource(path.join(dir, 'test.font.json'), { fileName, ...data });
  if ('error' in source) throw new Error(source.error);
  return source;
};

const ASCII = getFontCharsetPresetCodePoints('ASCII');

/** Every pair's amount in a kerning file, by `first,second` */
const expandKerning = (file: FontKerningFile) => {
  const toMap = (list: number[]) => {
    const map = new Map<number, number>();
    for (let i = 0; i < list.length; i += 2) map.set(list[i], list[i + 1]);
    return map;
  };
  const left = toMap(file.left);
  const right = toMap(file.right);
  const pairs = new Map<string, number>();
  for (const [first, leftClass] of left) {
    const row = toMap(file.classes[leftClass - 1]);
    for (const [second, rightClass] of right) {
      const amount = row.get(rightClass);
      if (amount) pairs.set(`${first},${second}`, amount);
    }
  }
  return pairs;
};

describe('generateFontDynamicSourceAsync', () => {
  let source: FontSource;
  let result: Awaited<ReturnType<typeof generateFontDynamicSourceAsync>>;

  it('subsets the scripts’ characters the font has and the atlas lacks', async () => {
    source = sourceOf({
      charset: { presets: ['ASCII'] },
      dynamic: { scripts: ['LATIN', 'CYRILLIC'] },
    });
    result = await generateFontDynamicSourceAsync(source, ASCII);
    const original = openFont(new Uint8Array(fs.readFileSync(source.file)));
    const expected = [
      ...getFontDynamicScriptCodePoints('LATIN'),
      ...getFontDynamicScriptCodePoints('CYRILLIC'),
    ].filter((cp) => !ASCII.includes(cp) && original.glyphForCodePoint(cp).id);
    const subset = openFont(result.subset);
    expect(result.stats.characters).toBe(expected.length);
    expect(result.stats.subsetBytes).toBe(result.subset.byteLength);
    expect(subset.familyName).toBe(FONT_SUBSET_NAME);
    // å ä ö in, A (the atlas's) out, Greek (not asked for) out
    for (const cp of [0xe5, 0xe4, 0xf6, 0x416]) expect(subset.glyphForCodePoint(cp).id).not.toBe(0);
    for (const cp of [0x41, 0x3bb]) expect(subset.glyphForCodePoint(cp).id).toBe(0);
    // Each character's outline and advance are the source's
    for (const cp of expected) {
      const a = subset.glyphForCodePoint(cp);
      const b = original.glyphForCodePoint(cp);
      expect([cp, a.advanceWidth, a.path.toSVG()]).toEqual([cp, b.advanceWidth, b.path.toSVG()]);
    }
  });

  it('writes every pair with a subset character as classes, losing none', () => {
    const original = openFont(new Uint8Array(fs.readFileSync(source.file)));
    const dynamic = new Set(
      [
        ...getFontDynamicScriptCodePoints('LATIN'),
        ...getFontDynamicScriptCodePoints('CYRILLIC'),
      ].filter((cp) => !ASCII.includes(cp) && original.glyphForCodePoint(cp).id)
    );
    const pairs = getGposKerning(
      original,
      [...ASCII, ...dynamic].filter((cp) => original.glyphForCodePoint(cp).id),
      (first, second) => dynamic.has(first) || dynamic.has(second)
    );
    const expected = new Map<string, number>();
    for (const [first, list] of pairs) {
      for (const [second, amount] of list) expected.set(`${first},${second}`, amount);
    }
    expect(result.kerning).not.toBeNull();
    const file = result.kerning as FontKerningFile;
    expect(file.unitsPerEm).toBe(original.unitsPerEm);
    expect(result.stats.kerningPairs).toBe(expected.size);
    expect(expandKerning(file)).toEqual(expected);
    // Classes, not pairs: far fewer rows than characters
    expect(file.classes.length).toBeLessThan(file.left.length / 2 / 2);
  });

  it('writes no kerning file for a font with kerning off', async () => {
    const off = await generateFontDynamicSourceAsync(
      sourceOf({ kerning: false, dynamic: { scripts: ['GREEK'] } }),
      ASCII
    );
    expect(off.kerning).toBeNull();
    expect(off.stats.kerningPairs).toBe(0);
  });

  it('refuses a font none of whose script characters the atlas lacks', async () => {
    const greek = getFontDynamicScriptCodePoints('GREEK');
    await expect(
      generateFontDynamicSourceAsync(sourceOf({ dynamic: { scripts: ['GREEK'] } }), greek)
    ).rejects.toThrow(/no character of its dynamic scripts \(GREEK\)/);
  });

  it('refuses CFF outlines, before the atlas’s work too', async () => {
    // A TrueType font with a CFF table: what the check reads is the table directory
    const ttf = readSfnt(
      (await generateFontDynamicSourceAsync(sourceOf({ dynamic: { scripts: ['GREEK'] } }), ASCII))
        .subset
    );
    ttf.tables.set('CFF ', new Uint8Array(8));
    fs.writeFileSync(path.join(TMP, 'cff.ttf'), writeSfnt(ttf));
    const cff = sourceOf({ dynamic: { scripts: ['LATIN'] } }, TMP, './cff.ttf');
    await expect(generateFontDynamicSourceAsync(cff, ASCII)).rejects.toThrow(/outlines are CFF/);
    await expect(generateFontAtlasAsync(cff, { warn: () => {} })).rejects.toThrow(
      /outlines are CFF/
    );
    // The same file without `dynamic` isn't refused for it (its fallback a glyph it has)
    const asStatic = sourceOf({ charset: { presets: [] }, fallbackGlyph: 'λ' }, TMP, './cff.ttf');
    await expect(generateFontAtlasAsync(asStatic, { warn: () => {} })).resolves.toBeTruthy();
  });
});

describe('a dynamic font’s key', () => {
  it('leaves a static font’s key params as they were, and adds the subsetter for a dynamic one', () => {
    const asStatic = getFontKeyParams(sourceOf({}));
    expect(Object.keys(asStatic)).toEqual(['kind', 'font', 'charset', 'encoder', 'output']);
    expect('dynamic' in asStatic.font).toBe(false);
    const dynamic = getFontKeyParams(sourceOf({ dynamic: { scripts: ['LATIN'] } }));
    expect(dynamic.font.dynamic).toEqual({ scripts: ['LATIN'], maxPages: 4 });
    expect(dynamic).toMatchObject({ dynamic: { encoder: 1, subsetFont: '2.9.0' } });
  });
});
