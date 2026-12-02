// A dynamic font's runtime glyphs in use (p395 Phase 3, D3): a text's last layout and a pool
// slot's last spawn hold the runtime glyphs they draw (each occurrence), counted by the font's
// runtime side (`DynamicFontHandle.useGlyphs`), so only a glyph nothing draws is evicted when the
// pages are full: a live text keeps copies of its glyphs' atlas rects in its glyph range, which
// an evicted glyph's tile, taken by another, would turn into the wrong glyph. In the texts'
// renderer chunk; a static font's layout holds nothing and costs a compare.
import { getDynamicFontHandle, type FontData } from './Fonts';
import type { TextLayoutBuffer } from './TextLayout';

/**
 * The runtime glyphs a text's layout or a pool slot's spawn holds, by glyph index, and their font.
 * @internal
 */
export type GlyphHold = { font: FontData; glyphs: Int32Array; count: number };

/** A layout's runtime glyphs, collected before they're held: reused */
let scratch = new Int32Array(64);

/** Gives back what a hold holds (nothing when its font's runtime side is gone) */
const releaseHeld = (hold: GlyphHold) => {
  if (!hold.count) return;
  getDynamicFontHandle(hold.font)?.useGlyphs(hold.glyphs, hold.count, -1);
  hold.count = 0;
};

/**
 * Holds the runtime glyphs of the layout in `out` (the code points decoded into it, of `font`)
 * and gives back what `hold` held before, the new ones taken first (so a glyph in both never
 * turns idle). A static font, or a dynamic one without runtime glyphs, holds nothing.
 * @internal
 * @returns the hold (made on the first layout with runtime glyphs), or `hold` itself (null when
 * it was and there's nothing to hold)
 */
export const holdLayoutGlyphs = (
  hold: GlyphHold | null,
  font: FontData,
  out: TextLayoutBuffer
): GlyphHold | null => {
  const handle = font.glyphCount > font.staticGlyphCount ? getDynamicFontHandle(font) : undefined;
  if (!handle) {
    if (hold) releaseHeld(hold);
    return hold;
  }
  const { glyphs, codePointCount } = out;
  const first = font.staticGlyphCount;
  const planeRects = font.planeRects;
  if (scratch.length < codePointCount) scratch = new Int32Array(codePointCount * 2);
  let count = 0;
  for (let i = 0; i < codePointCount; i++) {
    const glyph = glyphs[i];
    // An inked runtime glyph: a tile on the pages (a line feed is -1)
    if (glyph >= first && planeRects[glyph * 4 + 2] > 0) scratch[count++] = glyph;
  }
  if (!count && !hold) return null;
  if (count) handle.useGlyphs(scratch, count, 1);
  if (hold) releaseHeld(hold);
  else hold = { font, glyphs: new Int32Array(Math.max(8, count)), count: 0 };
  if (hold.glyphs.length < count) hold.glyphs = new Int32Array(count * 2);
  hold.glyphs.set(scratch.subarray(0, count));
  hold.font = font;
  hold.count = count;
  return hold;
};

/**
 * Gives back what a hold holds: its text disposed, its pool slot emptied or its pool's batch
 * made again.
 * @internal
 */
export const releaseGlyphHold = (hold: GlyphHold | null) => {
  if (hold) releaseHeld(hold);
};
