import fs from 'fs/promises';
import path from 'path';
import type { Font } from 'fontkit';
import { FONT_DEFAULTS } from '../../src/_engine/schemas';
import { openFont } from '../assetPipeline/fonts/fontFile';
import { SRC_DIR } from '../paths';

/**
 * The checks of a font file that its JSON's schema can't make (p843 D4), shared by
 * `yarn importFont` (before it writes anything) and the dev file server's commit (a `*.font.json`
 * write, the Create dialog's dry run among them, so a font JSON the encode would refuse is never
 * written): a file the encoder can't read (WOFF2, a collection, a variable font, one fontkit can't
 * parse) and a fallback glyph the font lacks. Loads fontkit: the commit `import()`s this module
 * with its first font JSON.
 */

/** Whether the font draws the code point (a glyph other than `.notdef`) */
export const hasFontGlyph = (font: Font, codePoint: number) =>
  font.hasGlyphForCodePoint(codePoint) && font.glyphForCodePoint(codePoint).id !== 0;

/**
 * Parses a font file as the encoder reads it, or throws why it can't (`<fileName>: it's a WOFF2
 * file…`)
 * @param fileName the file's name, as the message names it
 */
export const openFontFile = (bytes: Uint8Array, fileName: string): Font => {
  try {
    return openFont(bytes);
  } catch (error) {
    throw new Error(`${fileName}: ${(error as Error).message}`);
  }
};

/**
 * Why the font can't be a font asset with this fallback glyph (the encoder always puts it in the
 * atlas), or null
 * @param fileName the file's name, as the message names it
 */
export const getFallbackGlyphError = (
  font: Font,
  fileName: string,
  fallbackGlyph: string = FONT_DEFAULTS.fallbackGlyph
) =>
  hasFontGlyph(font, fallbackGlyph.codePointAt(0) as number)
    ? null
    : `${fileName} has no glyph for the fallback glyph "${fallbackGlyph}"`;

/** A font JSON's issue, as the gather's schema issues are (a JSON path and the message) */
export type FontJsonIssue = { path: string; message: string };

/**
 * A font JSON's font file checked: it exists under `src/` beside the JSON's `fileName`, the
 * encoder can read it, and it has the fallback glyph. Run on a JSON its schema took.
 * @param jsonFile the JSON's absolute path (its `fileName` is relative to it)
 * @returns the issues, none for a font the encode takes
 */
export const checkFontJsonAsync = async (
  jsonFile: string,
  json: { fileName: string; fallbackGlyph?: string }
): Promise<FontJsonIssue[]> => {
  const { fileName } = json;
  const fontFile = path.resolve(path.dirname(jsonFile), fileName);
  const fromSrc = path.relative(SRC_DIR, fontFile);
  if (fromSrc.startsWith('..') || path.isAbsolute(fromSrc)) {
    return [{ path: 'fileName', message: `${fileName} is outside src/, which the gather reads` }];
  }
  let bytes: Buffer;
  try {
    bytes = await fs.readFile(fontFile);
  } catch (error) {
    const isMissing = ['ENOENT', 'EISDIR'].includes((error as NodeJS.ErrnoException).code ?? '');
    if (!isMissing) throw error;
    return [
      {
        path: 'fileName',
        message: `${fileName} isn't a file next to the JSON: a new font file comes in with yarn importFont <file>`,
      },
    ];
  }
  const name = path.basename(fontFile);
  let font: Font;
  try {
    font = openFontFile(new Uint8Array(bytes), name);
  } catch (error) {
    return [{ path: 'fileName', message: (error as Error).message }];
  }
  const fallbackError = getFallbackGlyphError(font, name, json.fallbackGlyph);
  // Without a `fallbackGlyph` the default is the one missing: the issue is the file's
  return fallbackError
    ? [
        {
          path: json.fallbackGlyph === undefined ? 'fileName' : 'fallbackGlyph',
          message: fallbackError,
        },
      ]
    : [];
};
