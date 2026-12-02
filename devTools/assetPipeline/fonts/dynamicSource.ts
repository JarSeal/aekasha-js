import fs from 'fs';
import { createRequire } from 'module';
import type { Font } from 'fontkit';
import { getFontDynamicScriptCodePoints } from '../../../src/_engine/features/text/FontCharsets';
import { openFont } from './fontFile';
import type { FontSource } from './fontSource';
import { getGposKerning } from './gposKerning';
import { buildFontKerningFile, type FontKerningFile } from './layout';
import { makeLeanSubset } from './sfnt';

/**
 * A dynamic font's source (p395 D1): the characters of its `dynamic.scripts` the font has and its
 * atlas doesn't, as a lean TrueType subset (HarfBuzz' subsetter through `subset-font`, without
 * hinting or GSUB's closure, renamed and cut to the tables the runtime's worker reads,
 * `sfnt.ts`), and the kerning pairs with one of them (`gposKerning.ts`), which the worker doesn't
 * read from the font. Loaded with the encode (`encodeFont.ts`).
 */

/** `subset-font`'s one function (the package ships no types) */
type SubsetFont = (
  buffer: Buffer,
  text: string,
  options: {
    targetFormat: 'sfnt';
    noHinting: boolean;
    noLayoutClosure: boolean;
    preserveNameIds: number[];
  }
) => Promise<Buffer>;

/** Loaded with the first dynamic font's encode */
let subsetFont: SubsetFont | null = null;

/**
 * The name every subset gets (the OFL's Reserved Font Names, IBM Plex' "Plex" among them, may
 * not name a Modified Version, which a subset is): never shown, the runtime reads no name
 */
export const FONT_SUBSET_NAME = 'AekashaDynamicSubset';

/**
 * The name records HarfBuzz would drop that a copy keeps: copyright (0, kept anyway), trademark,
 * manufacturer, designer, description, the vendor's and designer's URLs, the licence and its URL
 * (the OFL asks every copy to carry the licence; the font's names, 1-6, are replaced by
 * `makeLeanSubset`)
 */
const PRESERVED_NAME_IDS = [0, 7, 8, 9, 10, 11, 12, 13, 14];

/**
 * Why a font can't be dynamic: CFF outlines (an OTF's `CFF ` or `CFF2`), which a subset keeps and
 * the runtime's worker can't read (it reads `glyf`). Null for a TrueType-flavoured one.
 */
export const getDynamicOutlineError = (font: Font) => {
  // fontkit's table directory (its types leave it out)
  const { directory } = font as Font & { directory?: { tables: Record<string, unknown> } };
  const tables = directory?.tables ?? {};
  if (!tables['CFF '] && !tables.CFF2) return null;
  return "its outlines are CFF (PostScript), and a dynamic font's runtime glyphs are read from TrueType outlines: use the family's TrueType-flavoured build (a .ttf, or a WOFF made from one), or leave `dynamic` out";
};

/** What a dynamic font's encode adds: kept in its lock entry and the run's stats */
export type FontDynamicStats = {
  /** The subset's characters */
  characters: number;
  /** The subset's size in bytes */
  subsetBytes: number;
  /** The kerning file's pairs (0 without one) */
  kerningPairs: number;
};

/** A dynamic font's source: the subset's bytes, its kerning file (null without pairs or with
 * `kerning: false`) and the figures */
export type FontDynamicSource = {
  subset: Uint8Array;
  kerning: FontKerningFile | null;
  stats: FontDynamicStats;
};

/**
 * Makes a dynamic font's subset and kerning file. Throws naming the problem: a font that isn't
 * dynamic, CFF outlines (`getDynamicOutlineError`), a font with none of its scripts' characters
 * past the atlas's, or a subset that lost a character.
 * @param atlasCodePoints The atlas's characters (the layout's glyphs): not in the subset, but in
 * the kerning pairs with its characters
 */
export const generateFontDynamicSourceAsync = async (
  source: FontSource,
  atlasCodePoints: Iterable<number>
): Promise<FontDynamicSource> => {
  const { dynamic } = source.font;
  if (!dynamic) throw new Error(`${source.repoPath}: the font isn't dynamic`);
  const bytes = fs.readFileSync(source.file);
  const font = openFont(new Uint8Array(bytes));
  const outlineError = getDynamicOutlineError(font);
  if (outlineError) throw new Error(`${source.repoPath}: ${outlineError}`);

  const inAtlas = new Set(atlasCodePoints);
  const codePoints = [...new Set(dynamic.scripts.flatMap(getFontDynamicScriptCodePoints))]
    .filter((cp) => !inAtlas.has(cp) && font.hasGlyphForCodePoint(cp))
    .filter((cp) => font.glyphForCodePoint(cp).id)
    .sort((a, b) => a - b);
  if (!codePoints.length) {
    throw new Error(
      `${source.repoPath}: the font has no character of its dynamic scripts (${dynamic.scripts.join(', ')}) that the atlas lacks: add a script, or leave \`dynamic\` out`
    );
  }

  subsetFont ??= createRequire(import.meta.url)('subset-font') as SubsetFont;
  const subsetBytes = await subsetFont(bytes, String.fromCodePoint(...codePoints), {
    targetFormat: 'sfnt',
    noHinting: true,
    noLayoutClosure: true,
    preserveNameIds: PRESERVED_NAME_IDS,
  });
  const subset = makeLeanSubset(new Uint8Array(subsetBytes), FONT_SUBSET_NAME);
  // Every character still maps to its glyph (HarfBuzz keeps what it's given; a check, not trust)
  const check = openFont(subset);
  const lost = codePoints.filter((cp) => !check.glyphForCodePoint(cp).id);
  if (lost.length) {
    throw new Error(
      `${source.repoPath}: the subset lost ${lost.length} character(s) (U+${lost[0].toString(16)}, …)`
    );
  }

  let kerning: FontKerningFile | null = null;
  let kerningPairs = 0;
  if (source.font.kerning) {
    const isDynamic = new Set(codePoints);
    const pairs = getGposKerning(
      font,
      [...new Set([...inAtlas, ...codePoints])].filter((cp) => font.glyphForCodePoint(cp).id),
      (first, second) => isDynamic.has(first) || isDynamic.has(second)
    );
    for (const list of pairs.values()) kerningPairs += list.length;
    if (kerningPairs) kerning = buildFontKerningFile(font.unitsPerEm, pairs);
  }
  return {
    subset,
    kerning,
    stats: { characters: codePoints.length, subsetBytes: subset.byteLength, kerningPairs },
  };
};
