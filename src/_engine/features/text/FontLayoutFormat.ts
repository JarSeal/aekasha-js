import type { FontType } from './FontSchema';

// A font's layout JSON (p391 D3), the asset pipeline's output beside the atlas: the one definition
// the encoder writes (`devTools/assetPipeline/fonts/layout.ts`) and the runtime's parse reads
// (`Fonts.ts`). Import-free (types only), so the encoder imports it from devTools
// (`devTools/engineImports.test.ts`). A change to what it holds bumps `FONT_LAYOUT_FORMAT`.

/**
 * The layout format's version: the encoder writes it, and the runtime refuses a layout of another.
 * @internal
 */
export const FONT_LAYOUT_FORMAT = 1;

/**
 * A glyph's entry: `[advance]` for a glyph with no ink (space), else `[advance, planeLeft,
 * planeBottom, planeRight, planeTop, atlasX, atlasY, atlasWidth, atlasHeight]`: the plane bounds
 * in em (y up, the tile's whole quad, its distance range included) and the tile in atlas pixels
 * from the top left, so `v = y / height` (no flip on either backend).
 * @internal
 */
export type FontLayoutGlyph =
  | [number]
  | [number, number, number, number, number, number, number, number, number];

/**
 * A font's layout JSON, minified: em values (the em is 1) rounded to 4 decimals, atlas pixels
 * whole, kerning in font units.
 * @internal
 */
export type FontLayout = {
  format: number;
  type: FontType;
  atlas: {
    /** The atlas's file name, beside the layout (both are a font's outputs) */
    file: string;
    width: number;
    height: number;
    /** The em's size in atlas pixels */
    size: number;
    /** The distance range in atlas pixels, its full width */
    pxRange: number;
  };
  metrics: {
    ascender: number;
    descender: number;
    lineHeight: number;
    /** The underline's centre */
    underlineY: number;
    underlineThickness: number;
  };
  /** The fallback glyph's code point */
  fallback: number;
  /** By code point, ascending */
  glyphs: Record<string, FontLayoutGlyph>;
  /** The font units the kerning amounts are in; absent without kerning */
  kerningUnitsPerEm?: number;
  /** By first code point: `[second, amount, second, amount, …]`, amounts in
   * `kerningUnitsPerEm`; absent without kerning */
  kerning?: Record<string, number[]>;
};

// p395 D1: a dynamic font's kerning, a lazy file beside its source's subset: the encoder's pairs
// between the subset's characters and the atlas's (at least one of the two the subset's), as
// classes: characters with the same kerning against every other share a left class (as the first
// of a pair) or a right class (as the second), and a pair's amount is its classes' entry. A font's
// class kerning written pair by pair grows with the square of its characters (Plex Sans' Latin,
// Greek and Cyrillic: 73,160 pairs, 91 kB gzipped; as classes 22 kB). The runtime's worker reads
// no `kern` or `GPOS`; a pair of two atlas characters is the layout's.

/**
 * The dynamic kerning file's version: the encoder writes it, and the runtime refuses another.
 * @internal
 */
export const FONT_KERNING_FORMAT = 1;

/**
 * A dynamic font's kerning file, minified: a pair `(first, second)`'s amount is
 * `classes[left(first) - 1]`'s entry for `right(second)`, 0 when either has no class (class 0)
 * or the row has no entry.
 * @internal
 */
export type FontKerningFile = {
  format: number;
  /** The font units the amounts are in */
  unitsPerEm: number;
  /** `[codePoint, leftClass, codePoint, leftClass, …]`, code points ascending, classes from 1 */
  left: number[];
  /** `[codePoint, rightClass, …]`, as `left` */
  right: number[];
  /** Per left class (class 1 first): `[rightClass, amount, rightClass, amount, …]`, right
   * classes ascending, amounts in `unitsPerEm`, none 0 */
  classes: number[][];
};

// p395 D2, Phase 2 step 5: the page goes in the tile's `u`, so a glyph needs no attribute more
/**
 * A dynamic font's runtime glyph's page in its atlas `u`: `u + GLYPH_PAGE_U_STRIDE ×
 * (page + 1)`, `u` in its page's UV. An atlas glyph's `u` is below 1 and a plate's −1, so the
 * graph tells the three apart; as a 32-bit float the `u` of page 15 keeps about 1/128 of a pixel
 * of a 2048 px page.
 * @internal
 */
export const GLYPH_PAGE_U_STRIDE = 2;
