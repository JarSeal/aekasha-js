// The text decal material's effect parts (p397 D4, Phase 3), each built only into a pool's
// material whose variant has its bit (`TextDecalRow.ts`), its values read from the decal's row.
// Wear and stencil change the glyphs' distances before the coverage, so the fill, the outline,
// the anti-aliasing ramp and the paint's bevel all follow the worn or cut edge as they follow a
// glyph's: the wear raises the threshold by a seeded noise in em over the decal's box, less deep
// inside the strokes by its `edge`; a stencil gap is a distance field of its own (bars across the
// box), intersected with the glyphs' (their min). The emissive is the fill's coverage × its colour
// × its intensity.
import { abs, attribute, float, fract, int, smoothstep, varying } from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { FontData } from '../text/Fonts';
import type { TextTable } from '../text/TextTable';
import { textDecalNoise } from './TextDecalNoise';
import type { TextDecalRowLayout } from './TextDecalRow';

type FloatNode = Node<'float'>;
type Vec2Node = Node<'vec2'>;

/** The distance where the wear's `edge` stops sparing a stroke's inside: 0.45 of the field's
 * range in from the edge, the effects' reach */
const INSIDE_DISTANCE = 0.95;

/**
 * What the effect parts read: the decal's row, its layout, and its box coordinate (0..1 over the
 * box, both paths' `uv1`).
 * @internal
 */
export type TextDecalEffectContext = {
  table: TextTable;
  row: Node<'int'>;
  layout: TextDecalRowLayout;
  /** 0..1 over the decal's box. */
  boxUv: Vec2Node;
  /** Field units per em: the font's `size ÷ pxRange`. */
  fieldPerEm: number;
};

/**
 * The decal's box coordinate: both paths' `uv1` (a flat decal's quads over the box, a curved
 * one's surface patch over it), 0..1.
 * @internal
 */
export const getTextDecalBoxUv = (): Vec2Node =>
  varying(attribute('uv1', 'vec2'), 'vTextDecalBoxUv') as unknown as Vec2Node;

/**
 * Field units per em of a font's atlas (its distance 0..1 spans `pxRange` atlas pixels, an em
 * `size`).
 * @internal
 */
export const getTextDecalFieldPerEm = (font: Pick<FontData, 'size' | 'pxRange'>) =>
  font.size / font.pxRange;

/** The box coordinate in em (the box texel's first two values) */
const getBoxEm = (ctx: TextDecalEffectContext): Vec2Node =>
  ctx.boxUv.mul(ctx.table.readTexel(ctx.row, ctx.layout.box).xy) as unknown as Vec2Node;

/**
 * Applies the variant's distance effects, wear then stencil, to the glyphs' distances: returns
 * them changed (the same nodes when it has neither).
 * @internal
 */
export const applyTextDecalDistanceEffects = (
  ctx: TextDecalEffectContext,
  distance: FloatNode,
  trueDistance: FloatNode
): { distance: FloatNode; trueDistance: FloatNode } => {
  const { layout } = ctx;
  if (layout.box < 0 || (layout.wear < 0 && layout.stencil < 0)) {
    return { distance, trueDistance };
  }
  const em = getBoxEm(ctx);
  let worn = distance;
  let wornTrue = trueDistance;
  if (layout.wear >= 0) {
    // amount, scale (cells per em), edge, seed
    const wear = ctx.table.readTexel(ctx.row, layout.wear);
    const seed = int(wear.w).toUint() as unknown as Node<'uint'>;
    const noise = textDecalNoise(em.mul(wear.y) as unknown as Vec2Node, seed);
    // Less deep inside a stroke by `edge`: the inside read from the median, before the wear
    const inside = smoothstep(0.5, INSIDE_DISTANCE, distance);
    const erosion = wear.x.mul(noise).mul(float(1).sub(wear.z.mul(inside))) as unknown as FloatNode;
    worn = distance.sub(erosion) as unknown as FloatNode;
    wornTrue = trueDistance.sub(erosion) as unknown as FloatNode;
  }
  if (layout.stencil >= 0) {
    // width, spacing, offset (em): the distance from the nearest gap's centre across the box
    const stencil = ctx.table.readTexel(ctx.row, layout.stencil);
    const spacing = stencil.y;
    const phase = fract(em.x.sub(stencil.z).div(spacing).add(0.5)).sub(0.5);
    const fromGap = abs(phase).mul(spacing).sub(stencil.x.mul(0.5));
    // As a field (0.5 on the gap's edge, in the glyphs' units), intersected with theirs
    const gap = fromGap.mul(ctx.fieldPerEm).add(0.5) as unknown as FloatNode;
    worn = worn.min(gap) as unknown as FloatNode;
    wornTrue = wornTrue.min(gap) as unknown as FloatNode;
  }
  return { distance: worn, trueDistance: wornTrue };
};

/**
 * The variant's emissive, `null` without the bit: its colour × intensity × the fill's coverage.
 * @internal
 */
export const getTextDecalEmissive = (ctx: TextDecalEffectContext, fill: FloatNode) => {
  if (ctx.layout.emissive < 0) return null;
  const emissive = ctx.table.readTexel(ctx.row, ctx.layout.emissive);
  return emissive.xyz.mul(emissive.w).mul(fill) as unknown as Node<'vec3'>;
};
