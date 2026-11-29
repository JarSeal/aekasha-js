// p393 D2: the effects' parts of the text graph, each built only into a variant that has its bit
// (TextVariants.ts), reading the text's values from its row (TextEffectLayout.ts' places).
//
// - Colour (the vertex stage, into the colour varying): the gradient (the fill from the box's
//   bottom to its top by the vertex's y in the text's space: exact per vertex, the quad being
//   linear in y) and then the pulse (`0.5 − 0.5 cos(2π (t ÷ period + phase))` of `mix` towards its
//   colour, `t` the feature's one time uniform, as `LinePulse.ts`).
// - Edge (the fragment stage, the values through flat varyings): the softness widens the
//   coverage's ramp from a screen pixel to its width, its field moving from the median to the
//   atlas's alpha (the true SDF) as the ramp outgrows the pixel (the median is wrong away from
//   the edge: spikes past a corner; a blur's corner is round anyway); the outline is a second
//   coverage from the alpha (a corner's offset is round) at `0.5 − width`, the fill composited
//   over it.
//
// Every distance is in field units (the atlas's 0..1, 0.5 on the edge). The outer threshold stays
// above half the ramp, so a ramp never reaches the quad's edge, where the field is 0.
import * as THREE from 'three/webgpu';
import { clamp, cos, float, max, min, mix, uniform, varying } from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { TextEffectField, TextEffectLayout } from './TextEffectLayout';
import { TEXT_TABLE_BASE_TEXELS, type TextTable } from './TextTable';
import { hasVariantEffect } from './TextVariants';

type FloatNode = Node<'float'>;
type Vec3Node = Node<'vec3'>;
type Vec4Node = Node<'vec4'>;

/**
 * The effects' time in seconds: the app's clock (`setTextEffectClock`), else the main loop's
 * (`getElapsedTime`: it scales with the play speed and stands still while the loop is paused).
 * Written once a frame by the texts' system; every pulse reads it.
 * @internal
 */
export const textTimeUniform = uniform(0);

const COMPONENTS = ['x', 'y', 'z', 'w'] as const;

/**
 * A text's effect values as graph reads: in the vertex stage straight from the table, in the
 * fragment stage through a flat varying per texel (made on first use).
 * @internal
 */
export class TextEffectReads {
  private readonly texels: (Vec4Node | undefined)[] = [];
  private readonly varyings: (Vec4Node | undefined)[] = [];

  /**
   * The reads of one row.
   * @param table the batch's table
   * @param row the glyph's row index
   * @param layout the variant's (its table's)
   */
  constructor(
    private readonly table: TextTable,
    private readonly row: Node<'int'>,
    private readonly layout: TextEffectLayout
  ) {}

  /** A scalar in the vertex stage. */
  vertex(field: TextEffectField): FloatNode {
    const offset = this.offsetOf(field);
    return this.texel(offset >> 2)[COMPONENTS[offset & 3]] as unknown as FloatNode;
  }

  /** A colour in the vertex stage. */
  vertexColor(field: TextEffectField): Vec3Node {
    return this.texel(this.offsetOf(field) >> 2).xyz as unknown as Vec3Node;
  }

  /** A scalar in the fragment stage. */
  fragment(field: TextEffectField): FloatNode {
    const offset = this.offsetOf(field);
    return this.varying(offset >> 2)[COMPONENTS[offset & 3]] as unknown as FloatNode;
  }

  /** A colour in the fragment stage. */
  fragmentColor(field: TextEffectField): Vec3Node {
    return this.varying(this.offsetOf(field) >> 2).xyz as unknown as Vec3Node;
  }

  private offsetOf(field: TextEffectField) {
    const offset = this.layout.offsets[field];
    if (offset === undefined) throw new Error(`The text variant has no effect value ${field}.`);
    return offset;
  }

  private texel(index: number): Vec4Node {
    let node = this.texels[index];
    if (!node) {
      node = this.table.readTexel(this.row, TEXT_TABLE_BASE_TEXELS + index);
      this.texels[index] = node;
    }
    return node;
  }

  private varying(index: number): Vec4Node {
    let node = this.varyings[index];
    if (!node) {
      node = varying(this.texel(index), `vTextEffect${index}`).setInterpolation(
        THREE.InterpolationSamplingType.FLAT
      ) as unknown as Vec4Node;
      this.varyings[index] = node;
    }
    return node;
  }
}

/**
 * The fill colour with the variant's colour effects (gradient, then pulse), in the vertex stage.
 * @internal
 * @param rgb the text's colour (its row's)
 * @param localY the vertex's y in the text's space (the layout's unit)
 */
export const applyTextColorEffects = (
  variant: number,
  reads: TextEffectReads,
  rgb: Vec3Node,
  localY: FloatNode
): Vec3Node => {
  let color = rgb;
  if (hasVariantEffect(variant, 'gradient')) {
    // A box without height has 1 ÷ height 0: the bottom colour throughout
    const k = clamp(
      localY.sub(reads.vertex('gradientMinY')).mul(reads.vertex('gradientInvHeight')),
      0,
      1
    );
    color = mix(
      reads.vertexColor('gradientBottom'),
      reads.vertexColor('gradientTop'),
      k
    ) as unknown as Vec3Node;
  }
  if (hasVariantEffect(variant, 'pulse')) {
    const cycle = textTimeUniform
      .mul(reads.vertex('pulseFrequency'))
      .add(reads.vertex('pulsePhase'))
      .mul(2 * Math.PI);
    // 0 at the cycle's start (the text's colour), 1 halfway
    const wave = float(0.5).sub(cos(cycle).mul(0.5));
    color = mix(
      color,
      reads.vertexColor('pulseColor'),
      wave.mul(reads.vertex('pulseMix'))
    ) as unknown as Vec3Node;
  }
  return color;
};

/**
 * Whether a variant changes the fill's colour (a gradient or a pulse): its colour varying isn't
 * the row's then.
 * @internal
 */
export const hasTextColorEffects = (variant: number) =>
  hasVariantEffect(variant, 'gradient') || hasVariantEffect(variant, 'pulse');

/**
 * Whether a variant changes the edge (an outline or a softness): its fragment stage isn't the
 * plain fill's then.
 * @internal
 */
export const hasTextEdgeEffects = (variant: number) =>
  hasVariantEffect(variant, 'outline') || hasVariantEffect(variant, 'softness');

/**
 * The edge with the variant's outline and softness: the coverage (alpha) and the colour, the fill
 * composited over the outline. Fragment stage.
 * @internal
 * @param distance the atlas's fill distance (the median; `sampleMtsdfFields`)
 * @param outerDistance the true distance (`sampleMtsdfFields`' `trueDistance`): the outline's, and
 *   a wide softness's
 * @param screenPxRange screen pixels the field's range spans (`getMtsdfScreenPxRange`)
 * @param fillRgb the fill's colour
 */
export const applyTextEdgeEffects = (
  variant: number,
  reads: TextEffectReads,
  distance: FloatNode,
  outerDistance: FloatNode,
  screenPxRange: FloatNode,
  fillRgb: Vec3Node
): { coverage: FloatNode; rgb: Vec3Node } => {
  // A screen pixel in field units, widened by the softness, at most the whole range
  const pixel = float(1).div(screenPxRange) as unknown as FloatNode;
  let ramp = pixel;
  let fillDistance = distance;
  if (hasVariantEffect(variant, 'softness')) {
    ramp = min(max(pixel, reads.fragment('softness')), 1) as unknown as FloatNode;
    // The median while the ramp is a pixel's, the true distance as it widens past it
    fillDistance = mix(
      distance,
      outerDistance,
      float(1).sub(pixel.div(ramp))
    ) as unknown as FloatNode;
  }
  const fill = clamp(fillDistance.sub(0.5).div(ramp).add(0.5), 0, 1) as unknown as FloatNode;
  if (!hasVariantEffect(variant, 'outline')) return { coverage: fill, rgb: fillRgb };

  const threshold = max(float(0.5).sub(reads.fragment('outlineWidth')), ramp.mul(0.5));
  const outer = clamp(outerDistance.sub(threshold).div(ramp).add(0.5), 0, 1);
  // The fill over the outline (premultiplied), then back to a straight colour
  const under = outer.mul(float(1).sub(fill));
  const coverage = fill.add(under) as unknown as FloatNode;
  const rgb = fillRgb
    .mul(fill)
    .add(reads.fragmentColor('outlineColor').mul(under))
    .div(max(coverage, 1e-4)) as unknown as Vec3Node;
  return { coverage, rgb };
};
