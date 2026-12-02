import type { FontData, FontKerningClasses } from './Fonts';
import { GLYPH_PAGE_U_STRIDE, type FontKerningFile } from './FontLayoutFormat';
import type { GlyphPlace } from './GlyphShelfPacker';
import { GLYPH_TILE_STRIDE, type GlyphTiles } from './GlyphTileFormat';

// A dynamic font's map growing after the parse (p395 Phase 2 step 5): the runtime glyphs appended
// to its arrays (grown by doubling, so the arrays are replaced: the layout reads them through the
// font each call) and its glyph index map, each glyph's tile in its page's UV with the page in
// `u` (`encodeGlyphPageU`), and its kerning classes from the kerning file, so a pair with a
// runtime glyph kerns (the atlas's pairs stay in the font's `kerning` map). An evicted glyph
// (Phase 3, `removeFontGlyph`) leaves the map, its index reused by a later glyph. Imports no
// module with code but `GlyphTiles.ts`' and `FontLayoutFormat.ts`' constants.

/**
 * A runtime glyph's atlas `u`: its `u` in its page's UV, offset by its page.
 * @internal
 */
export const encodeGlyphPageU = (u: number, page: number) => u + GLYPH_PAGE_U_STRIDE * (page + 1);

/** A typed array at least `length` long: `array` itself, or a copy grown by doubling */
const grow = <T extends Float32Array | Uint32Array | Uint16Array>(array: T, length: number): T => {
  if (array.length >= length) return array;
  let next = Math.max(1, array.length);
  while (next < length) next *= 2;
  const grown = new (array.constructor as new (length: number) => T)(next);
  grown.set(array);
  return grown;
};

/** Each code point's class from a kerning file's `[codePoint, class, …]` list */
const toClassMap = (list: readonly number[]) => {
  const classes = new Map<number, number>();
  for (let i = 0; i + 1 < list.length; i += 2) classes.set(list[i], list[i + 1]);
  return classes;
};

/** The highest class in a `[codePoint, class, …]` list */
const getClassCount = (list: readonly number[]) => {
  let count = 0;
  for (let i = 1; i < list.length; i += 2) count = Math.max(count, list[i]);
  return count;
};

/**
 * A kerning file's classes by code point: what `addFontGlyphs` gives a runtime glyph.
 * @internal
 */
export type FontKerningClassMaps = { left: Map<number, number>; right: Map<number, number> };

/**
 * Sets a dynamic font's kerning classes from its kerning file: the amount table in em and every
 * glyph's classes so far; returns the classes by code point for the glyphs added after.
 * @internal
 */
export const setFontKerningClasses = (
  font: FontData,
  file: FontKerningFile
): FontKerningClassMaps => {
  const stride = getClassCount(file.right) + 1;
  const amounts = new Float32Array((file.classes.length + 1) * stride);
  const scale = 1 / file.unitsPerEm;
  for (let leftClass = 1; leftClass <= file.classes.length; leftClass++) {
    const row = file.classes[leftClass - 1];
    for (let i = 0; i + 1 < row.length; i += 2) {
      amounts[leftClass * stride + row[i]] = row[i + 1] * scale;
    }
  }
  const maps = { left: toClassMap(file.left), right: toClassMap(file.right) };
  const length = font.codePoints.length;
  const classes: FontKerningClasses = {
    left: new Uint16Array(length),
    right: new Uint16Array(length),
    stride,
    amounts,
  };
  for (let glyph = 0; glyph < font.glyphCount; glyph++) {
    const codePoint = font.codePoints[glyph];
    classes.left[glyph] = maps.left.get(codePoint) ?? 0;
    classes.right[glyph] = maps.right.get(codePoint) ?? 0;
  }
  font.kerningClasses = classes;
  return maps;
};

/** Room for `count` glyphs in every per-glyph array of the font */
const reserveGlyphs = (font: FontData, count: number) => {
  font.codePoints = grow(font.codePoints, count);
  font.advances = grow(font.advances, count);
  font.planeRects = grow(font.planeRects, count * 4);
  font.atlasRects = grow(font.atlasRects, count * 4);
  const classes = font.kerningClasses;
  if (classes) {
    classes.left = grow(classes.left, font.codePoints.length);
    classes.right = grow(classes.right, font.codePoints.length);
  }
};

/**
 * Adds a batch of runtime glyphs to a dynamic font: each glyph of `tiles` the font doesn't have
 * yet, with its place on the pages (`places`, in the batch's order: null for a glyph without ink,
 * or for an inked one that didn't fit, which isn't added and keeps drawing the fallback). Its
 * plane rect is the tile's, its atlas rect its page's UV with the page in `u`; its kerning
 * classes from `classMaps` (the kerning file's, when it has loaded). A glyph takes an evicted
 * glyph's index from `freeGlyphs` first, else one after the others.
 * @internal
 * @param pageSize the pages' side in pixels
 * @param freeGlyphs the evicted glyphs' indices (`removeFontGlyph`'s): taken from its end
 * @returns the code points added
 */
export const addFontGlyphs = (
  font: FontData,
  tiles: GlyphTiles,
  places: readonly (GlyphPlace | null)[],
  pageSize: number,
  classMaps?: FontKerningClassMaps,
  freeGlyphs?: number[]
) => {
  const glyphIndices = font.glyphIndices as Map<number, number>;
  const count = tiles.glyphs.length / GLYPH_TILE_STRIDE;
  reserveGlyphs(font, font.glyphCount + count);
  const added: number[] = [];
  const texel = 1 / pageSize;
  for (let i = 0; i < count; i++) {
    const at = i * GLYPH_TILE_STRIDE;
    const codePoint = tiles.glyphs[at];
    const width = tiles.glyphs[at + 6];
    const height = tiles.glyphs[at + 7];
    const place = places[i];
    const isInked = width > 0 && height > 0;
    if (glyphIndices.has(codePoint) || (isInked && !place)) continue;
    const glyph = freeGlyphs?.length ? (freeGlyphs.pop() as number) : font.glyphCount++;
    glyphIndices.set(codePoint, glyph);
    font.codePoints[glyph] = codePoint;
    font.advances[glyph] = tiles.glyphs[at + 1];
    const r = glyph * 4;
    if (isInked && place) {
      const left = tiles.glyphs[at + 2];
      const bottom = tiles.glyphs[at + 3];
      font.planeRects[r] = left;
      font.planeRects[r + 1] = bottom;
      font.planeRects[r + 2] = tiles.glyphs[at + 4] - left;
      font.planeRects[r + 3] = tiles.glyphs[at + 5] - bottom;
      font.atlasRects[r] = encodeGlyphPageU(place.x * texel, place.page);
      font.atlasRects[r + 1] = place.y * texel;
      font.atlasRects[r + 2] = width * texel;
      font.atlasRects[r + 3] = height * texel;
    } else {
      font.planeRects.fill(0, r, r + 4);
      font.atlasRects.fill(0, r, r + 4);
    }
    const classes = font.kerningClasses;
    if (classes && classMaps) {
      classes.left[glyph] = classMaps.left.get(codePoint) ?? 0;
      classes.right[glyph] = classMaps.right.get(codePoint) ?? 0;
    }
    added.push(codePoint);
  }
  return added;
};

/**
 * Removes a runtime glyph from a dynamic font (evicted: no text draws it): its code point leaves
 * the map, its entries are zeroed (its code point 0) and its index stays in `glyphCount` for the
 * next glyph added (`addFontGlyphs`' `freeGlyphs`).
 * @internal
 * @returns its code point
 */
export const removeFontGlyph = (font: FontData, glyph: number) => {
  const codePoint = font.codePoints[glyph];
  (font.glyphIndices as Map<number, number>).delete(codePoint);
  font.codePoints[glyph] = 0;
  font.advances[glyph] = 0;
  font.planeRects.fill(0, glyph * 4, glyph * 4 + 4);
  font.atlasRects.fill(0, glyph * 4, glyph * 4 + 4);
  const classes = font.kerningClasses;
  if (classes) {
    classes.left[glyph] = 0;
    classes.right[glyph] = 0;
  }
  return codePoint;
};
