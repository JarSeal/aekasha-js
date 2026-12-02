// A batch of dynamic glyph tiles as the assets worker's glyph job sends it (p395 D2), apart from
// the generator (`GlyphTiles.ts`): the main thread's side (the pages, the map, the lander) reads
// the batch, and importing the generator for its stride kept it, the field and the flattening in
// the dynamic glyphs' chunk, where only the worker and the main-thread fallback run them.
// Import-free.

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
