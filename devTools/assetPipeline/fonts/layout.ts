import type { FontType } from '../../../src/_engine/schemas';
import {
  FONT_KERNING_FORMAT,
  FONT_LAYOUT_FORMAT,
  type FontKerningFile,
  type FontLayout,
  type FontLayoutGlyph,
} from '../../../src/_engine/features/text/FontLayoutFormat';

// The formats' versions and types are the engine's (the runtime parses what this writes)
export {
  FONT_KERNING_FORMAT,
  FONT_LAYOUT_FORMAT,
  type FontKerningFile,
  type FontLayout,
  type FontLayoutGlyph,
};

/**
 * A font's layout JSON (p391 D3): what the text layout needs and nothing else, minified. Em values
 * (the em is 1) rounded to 4 decimals, atlas pixels whole, kerning in font units.
 *
 * - `atlas.file`: the atlas's file name, beside the layout (both are a font's outputs).
 * - `glyphs[codePoint]`: `[advance]` for a glyph with no ink (space), else `[advance, planeLeft,
 *   planeBottom, planeRight, planeTop, atlasX, atlasY, atlasWidth, atlasHeight]`: the plane
 *   bounds in em (y up, the tile's whole quad, its distance range included) and the tile in atlas
 *   pixels from the top left, so `v = y / height` (Phase 1: no flip on either backend).
 * - `kerning[first]`: `[second, amount, second, amount, …]`, the amounts in `kerningUnitsPerEm`
 *   (Phase 1: about half the bytes of em amounts in triples).
 */

/** Rounded to 4 decimals, never -0 */
export const roundEm = (value: number) => Math.round(value * 1e4) / 1e4 || 0;

/** A placed glyph's layout input: em values unrounded */
export type FontLayoutGlyphInput = {
  codePoint: number;
  advance: number;
  /** Absent for a glyph with no ink */
  tile?: {
    plane: [left: number, bottom: number, right: number, top: number];
    atlas: [x: number, y: number, width: number, height: number];
  };
};

/** The layout JSON, by ascending code point */
export const buildFontLayout = (input: {
  type: FontType;
  atlas: FontLayout['atlas'];
  metrics: FontLayout['metrics'];
  fallback: number;
  glyphs: FontLayoutGlyphInput[];
  /** By first code point, ascending; amounts in `unitsPerEm`; null without kerning */
  kerning: { unitsPerEm: number; pairs: Map<number, [number, number][]> } | null;
}): FontLayout => {
  const metrics = Object.fromEntries(
    Object.entries(input.metrics).map(([key, value]) => [key, roundEm(value)])
  ) as FontLayout['metrics'];
  const glyphs: Record<string, FontLayoutGlyph> = {};
  for (const glyph of [...input.glyphs].sort((a, b) => a.codePoint - b.codePoint)) {
    const advance = roundEm(glyph.advance);
    glyphs[glyph.codePoint] = glyph.tile
      ? [
          advance,
          ...(glyph.tile.plane.map(roundEm) as [number, number, number, number]),
          ...glyph.tile.atlas,
        ]
      : [advance];
  }
  const layout: FontLayout = {
    format: FONT_LAYOUT_FORMAT,
    type: input.type,
    atlas: input.atlas,
    metrics,
    fallback: input.fallback,
    glyphs,
  };
  if (input.kerning && input.kerning.pairs.size) {
    layout.kerningUnitsPerEm = input.kerning.unitsPerEm;
    layout.kerning = groupKerning(input.kerning.pairs);
  }
  return layout;
};

/** Kerning pairs by first code point in the formats' grouped form, both levels ascending */
const groupKerning = (pairs: Map<number, [number, number][]>) => {
  const grouped: Record<string, number[]> = {};
  for (const first of [...pairs.keys()].sort((a, b) => a - b)) {
    grouped[first] = [...(pairs.get(first) ?? [])].sort((a, b) => a[0] - b[0]).flat();
  }
  return grouped;
};

/**
 * Numbers the distinct keys in order of first appearance, from 1: each member's class
 * @param members ascending
 */
const classify = (members: readonly number[], getKey: (member: number) => string) => {
  const classes = new Map<string, number>();
  const classOf = new Map<number, number>();
  for (const member of members) {
    const key = getKey(member);
    let id = classes.get(key);
    if (id === undefined) classes.set(key, (id = classes.size + 1));
    classOf.set(member, id);
  }
  return { classOf, count: classes.size };
};

/**
 * A dynamic font's kerning file (p395 D1) as classes (`FontKerningFile`): the characters whose
 * row (as the first of a pair) is the same share a left class, those whose column is the same a
 * right class. Lossless: every listed pair's amount comes back, and every unlisted one between
 * characters of the table is 0.
 * @param pairs By first code point, amounts in `unitsPerEm`
 */
export const buildFontKerningFile = (
  unitsPerEm: number,
  pairs: Map<number, [number, number][]>
): FontKerningFile => {
  const amounts = new Map<number, Map<number, number>>();
  const seconds = new Set<number>();
  for (const [first, list] of pairs) {
    const row = new Map<number, number>();
    for (const [second, amount] of list) {
      if (!amount) continue;
      row.set(second, amount);
      seconds.add(second);
    }
    if (row.size) amounts.set(first, row);
  }
  const firstList = [...amounts.keys()].sort((a, b) => a - b);
  const secondList = [...seconds].sort((a, b) => a - b);
  const left = classify(firstList, (first) => {
    const row = amounts.get(first) as Map<number, number>;
    return secondList.map((second) => row.get(second) ?? 0).join(',');
  });
  const right = classify(secondList, (second) =>
    firstList.map((first) => amounts.get(first)?.get(second) ?? 0).join(',')
  );
  // Each class's row from its first member's (every member's is the same)
  const classes: number[][] = Array.from({ length: left.count }, () => []);
  const seen = new Set<number>();
  for (const first of firstList) {
    const leftClass = left.classOf.get(first) as number;
    if (seen.has(leftClass)) continue;
    seen.add(leftClass);
    const entries = new Map<number, number>();
    for (const [second, amount] of amounts.get(first) as Map<number, number>) {
      entries.set(right.classOf.get(second) as number, amount);
    }
    classes[leftClass - 1] = [...entries].sort((a, b) => a[0] - b[0]).flat();
  }
  const toList = (classOf: Map<number, number>) => [...classOf].sort((a, b) => a[0] - b[0]).flat();
  return {
    format: FONT_KERNING_FORMAT,
    unitsPerEm,
    left: toList(left.classOf),
    right: toList(right.classOf),
    classes,
  };
};
