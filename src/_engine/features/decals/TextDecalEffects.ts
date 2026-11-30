// The text decal material's effect parts (p397 D4, Phase 3), each built only into a pool's
// material whose variant has its bit (`TextDecalRow.ts`), its values read from the decal's row.
// Wear and stencil change the glyphs' distances before the coverage, so the fill, the outline,
// the anti-aliasing ramp and the paint's bevel all follow the worn or cut edge as they follow a
// glyph's: the wear raises the threshold by a seeded noise in em over the decal's box (its depth
// in em too, so a font's distance range doesn't change it), less deep inside the strokes by its
// `edge`; a stencil gap is a distance field of its own (bars across the
// box), intersected with the glyphs' (their min). The paint's thickness is a height over the
// distance (0 at the edge, its bevel's height `TEXT_DECAL_PAINT_BEVEL_EM` in), its normal from the
// height's screen derivatives (Mikkelsen's surface gradient, 2010) over the patch's view position:
// unnormalised, so the bevel's slope is the thickness whatever the decal's size (three's bump
// node normalises them, a look the same at any scale). The emissive is the fill's coverage × its
// colour × its intensity.
import {
  abs,
  attribute,
  dFdx,
  dFdy,
  float,
  fract,
  int,
  normalView,
  positionView,
  smoothstep,
  varying,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { FontData } from '../text/Fonts';
import type { TextTable } from '../text/TextTable';
import { textDecalNoise } from './TextDecalNoise';
import {
  TEXT_DECAL_EFFECT_BITS,
  TEXT_DECAL_WEAR_DEPTH_EM,
  TEXT_DECAL_WEAR_INSIDE_EM,
  type TextDecalRowLayout,
} from './TextDecalRow';

type FloatNode = Node<'float'>;
type Vec2Node = Node<'vec2'>;

/** The field's reach inside the edge (the text effects' 0.45 of its half range): no distance
 * reads past it */
const FIELD_REACH = 0.45;
/** The wear noise's range stretched to 0..1: below it no wear, above it the full depth */
const WEAR_NOISE_FROM = 0.5;
const WEAR_NOISE_TO = 0.8;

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
  /** The paint's bevel width, em (`getTextDecalBevelEm`). */
  bevelEm: number;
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
    // In em, so a font's range doesn't change it: up to the depth at the noise's peaks (its
    // contrast raised: clean patches between worn spots), less deep inside a stroke by `edge`
    // (the inside read from the median, before the wear)
    const insideTo = 0.5 + Math.min(TEXT_DECAL_WEAR_INSIDE_EM * ctx.fieldPerEm, FIELD_REACH);
    const inside = smoothstep(0.5, insideTo, distance);
    const erosion = wear.x
      .mul(smoothstep(WEAR_NOISE_FROM, WEAR_NOISE_TO, noise))
      .mul(TEXT_DECAL_WEAR_DEPTH_EM * ctx.fieldPerEm)
      .mul(float(1).sub(wear.z.mul(inside))) as unknown as FloatNode;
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
 * The paint's normal in view space, `null` without the thickness bit: its height (the box texel's
 * bevel height × a smoothstep from the edge in) bent over the patch's normal by the height's
 * screen derivatives. Outside the glyphs and on their flat tops the height doesn't change, so
 * the normal is the patch's. Uses derivatives: call it outside any branch.
 * @internal
 * @param distance the glyphs' distance after wear and stencil
 */
export const getTextDecalPaintNormal = (ctx: TextDecalEffectContext, distance: FloatNode) => {
  const { layout } = ctx;
  if (!(layout.effects & TEXT_DECAL_EFFECT_BITS.thickness)) return null;
  const bevelHeight = ctx.table.readTexel(ctx.row, layout.box).z;
  const bevelTo = 0.5 + Math.min(ctx.bevelEm * ctx.fieldPerEm, FIELD_REACH);
  const height = bevelHeight.mul(smoothstep(0.5, bevelTo, distance));
  const sigmaX = dFdx(positionView) as unknown as Node<'vec3'>;
  const sigmaY = dFdy(positionView) as unknown as Node<'vec3'>;
  const n = normalView as unknown as Node<'vec3'>;
  const r1 = sigmaY.cross(n);
  const r2 = n.cross(sigmaX);
  const det = sigmaX.dot(r1);
  const gradient = r1
    .mul(dFdx(height))
    .add(r2.mul(dFdy(height)))
    .mul(det.sign());
  return n.mul(det.abs()).sub(gradient).normalize() as unknown as Node<'vec3'>;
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
