// A text decal's row in its pool's table (p397; Phase 3: its effects as variant bits, as the text
// effects' `TextEffectLayout.ts`). A pool's material is built for a set of effects (its variant):
// each costs a texel of the row and its part of the graph, an effect it lacks nothing. The row's
// four base texels, then a texel per effect the variant has, in this order:
//   0: the fill's linear RGB, the outline's width (field units)
//   1: the outline's linear RGB, the paint's roughness
//   2: the grid's glyph start (-1: a flat decal), cell start, columns, rows
//   3: the atlas UV per box unit across and up, the paint's metalness, unused
//   box (wear, thickness or stencil): the box in em across and up, the paint's bevel height
//     (metres), unused
//   wear: its amount, scale (cells per em), edge and seed
//   stencil: a gap's width, the spacing and the first gap's offset (em), unused
//   emissive: its linear RGB, its intensity
import type * as THREE from 'three/webgpu';
import type { TextTable } from '../text/TextTable';
import type { TextDecalGridBuffer } from './TextDecalGrid';
import { TEXT_DECAL_EFFECTS, type TextDecalEffect, type TextDecalSource } from './TextDecalSource';

/**
 * Each text decal effect's variant bit, in `TEXT_DECAL_EFFECTS`' order.
 * @internal
 */
export const TEXT_DECAL_EFFECT_BITS: Readonly<Record<TextDecalEffect, number>> = {
  wear: 1,
  thickness: 2,
  stencil: 4,
  emissive: 8,
};

/**
 * The paint's bevel width, em (at most the font's reach): `paint.thickness` is its slope.
 * @internal
 */
export const TEXT_DECAL_PAINT_BEVEL_EM = 0.04;
/**
 * How deep the wear eats at its most (an `amount` of 1 at the noise's peak), em: past a bold
 * stroke's half width.
 * @internal
 */
export const TEXT_DECAL_WEAR_DEPTH_EM = 0.16;
/**
 * How far inside a stroke the wear's `edge` spares it fully, em.
 * @internal
 */
export const TEXT_DECAL_WEAR_INSIDE_EM = 0.05;

/**
 * A font's paint bevel width, em: `TEXT_DECAL_PAINT_BEVEL_EM`, or less where its field reaches
 * less (`reach`, the text effects' `getTextEffectReach`).
 * @internal
 */
export const getTextDecalBevelEm = (reach: number) => Math.min(TEXT_DECAL_PAINT_BEVEL_EM, reach);

/**
 * The texels every row has (a variant without effects has only them).
 * @internal
 */
export const TEXT_DECAL_BASE_TEXELS = 4;

/**
 * A variant's row: its texel count, and each effect texel's index (-1: the variant has none).
 * @internal
 */
export type TextDecalRowLayout = {
  readonly effects: number;
  readonly texels: number;
  readonly box: number;
  readonly wear: number;
  readonly stencil: number;
  readonly emissive: number;
};

const layouts = new Map<number, TextDecalRowLayout>();

/**
 * A variant's row layout, cached per set of effects.
 * @internal
 * @param effects the variant's bits (`TEXT_DECAL_EFFECT_BITS`, or'ed)
 */
export const getTextDecalRowLayout = (effects: number): TextDecalRowLayout => {
  let layout = layouts.get(effects);
  if (layout) return layout;
  let texels = TEXT_DECAL_BASE_TEXELS;
  const next = (has: boolean) => (has ? texels++ : -1);
  const { wear, thickness, stencil, emissive } = TEXT_DECAL_EFFECT_BITS;
  const box = next((effects & (wear | thickness | stencil)) !== 0);
  const wearTexel = next((effects & wear) !== 0);
  const stencilTexel = next((effects & stencil) !== 0);
  const emissiveTexel = next((effects & emissive) !== 0);
  layout = {
    effects,
    texels,
    box,
    wear: wearTexel,
    stencil: stencilTexel,
    emissive: emissiveTexel,
  };
  layouts.set(effects, layout);
  return layout;
};

/**
 * The bits of a list of effects.
 * @internal
 */
export const getTextDecalEffectBits = (names: readonly TextDecalEffect[]) =>
  names.reduce((bits, name) => bits | TEXT_DECAL_EFFECT_BITS[name], 0);

/**
 * The effects a source uses: `wear`, `stencil` and `emissive` when given (not `null`),
 * `thickness` when its `paint` gives one (a 0 keeps the bit, so animating it to 0 needs no other
 * pool).
 * @internal
 */
export const getTextDecalSourceEffects = (
  source: Pick<TextDecalSource, 'wear' | 'paint' | 'stencil' | 'emissive'>
) =>
  (source.wear ? TEXT_DECAL_EFFECT_BITS.wear : 0) |
  (source.paint?.thickness !== undefined ? TEXT_DECAL_EFFECT_BITS.thickness : 0) |
  (source.stencil ? TEXT_DECAL_EFFECT_BITS.stencil : 0) |
  (source.emissive ? TEXT_DECAL_EFFECT_BITS.emissive : 0);

/**
 * A set of effects as their names joined by `+` (`wear+stencil`), `''` for none: the scene pools'
 * ids and the messages.
 * @internal
 */
export const describeTextDecalEffects = (effects: number) =>
  TEXT_DECAL_EFFECTS.filter((name) => effects & TEXT_DECAL_EFFECT_BITS[name]).join('+');

/**
 * A decal's effect values, resolved from its source (the ones its variant lacks aren't written).
 * @internal
 */
export type TextDecalEffectValues = {
  roughness: number;
  metalness: number;
  /** The paint's bevel height, em (its thickness × the font's bevel width). */
  paintHeight: number;
  wearAmount: number;
  wearScale: number;
  wearEdge: number;
  wearSeed: number;
  /** The stencil's gap width, spacing and offset, em. */
  stencilWidth: number;
  stencilSpacing: number;
  stencilOffset: number;
  /** The emissive's linear colour. */
  emissive: THREE.Color;
  emissiveIntensity: number;
};

/**
 * A decal's row values: its colours, its outline's width in the atlas's distance units (0: none),
 * its grid (`null`: a flat decal) at its store span's `gridStart`, its effects' values, and its
 * placement: the box in em and the text's metres per em.
 * @internal
 */
export type TextDecalRowValues = {
  fill: THREE.Color;
  outline: THREE.Color;
  outlineWidth: number;
  grid: TextDecalGridBuffer | null;
  gridStart: number;
  effects: TextDecalEffectValues;
  boxWidth: number;
  boxHeight: number;
  metresPerEm: number;
};

/**
 * The most floats a row has: the base texels and the four effect texels.
 * @internal
 */
export const TEXT_DECAL_ROW_MAX_FLOATS = (TEXT_DECAL_BASE_TEXELS + 4) * 4;

/** A row's values, reused */
const rowValues = new Float32Array(TEXT_DECAL_ROW_MAX_FLOATS);

/**
 * Packs a decal's row in its variant's layout into `out` (a pool's table row, a material decal's
 * uniforms): `layout.texels × 4` floats from 0.
 * @internal
 * @param out at least `layout.texels × 4` floats
 * @returns `out`
 */
export const packTextDecalRow = (
  layout: TextDecalRowLayout,
  values: TextDecalRowValues,
  out: Float32Array
) => {
  const { fill, outline, grid, effects } = values;
  out[0] = fill.r;
  out[1] = fill.g;
  out[2] = fill.b;
  out[3] = values.outlineWidth;
  out[4] = outline.r;
  out[5] = outline.g;
  out[6] = outline.b;
  out[7] = effects.roughness;
  out[8] = grid ? values.gridStart : -1;
  out[9] = grid ? values.gridStart + grid.glyphCount * 2 : 0;
  out[10] = grid ? grid.cols : 0;
  out[11] = grid ? grid.rows : 0;
  out[12] = grid ? grid.atlasScaleU : 0;
  out[13] = grid ? grid.atlasScaleV : 0;
  out[14] = effects.metalness;
  out[15] = 0;
  if (layout.box >= 0) {
    const i = layout.box * 4;
    out[i] = values.boxWidth;
    out[i + 1] = values.boxHeight;
    out[i + 2] = effects.paintHeight * values.metresPerEm;
    out[i + 3] = 0;
  }
  if (layout.wear >= 0) {
    const i = layout.wear * 4;
    out[i] = effects.wearAmount;
    out[i + 1] = effects.wearScale;
    out[i + 2] = effects.wearEdge;
    out[i + 3] = effects.wearSeed;
  }
  if (layout.stencil >= 0) {
    const i = layout.stencil * 4;
    out[i] = effects.stencilWidth;
    out[i + 1] = effects.stencilSpacing;
    out[i + 2] = effects.stencilOffset;
    out[i + 3] = 0;
  }
  if (layout.emissive >= 0) {
    const i = layout.emissive * 4;
    out[i] = effects.emissive.r;
    out[i + 1] = effects.emissive.g;
    out[i + 2] = effects.emissive.b;
    out[i + 3] = effects.emissiveIntensity;
  }
  return out;
};

/**
 * Writes a decal's row in its variant's layout and uploads the table when it changed.
 * @internal
 */
export const writeTextDecalRow = (
  table: TextTable,
  layout: TextDecalRowLayout,
  row: number,
  values: TextDecalRowValues
) => {
  packTextDecalRow(layout, values, rowValues);
  if (table.writeFloats(row, 0, rowValues, layout.texels * 4)) table.flush();
};
