// p393 D2: the effects' parts of the text graph, each built only into a variant that has its bit
// (TextVariants.ts), reading the text's values from its row (TextEffectLayout.ts' places).
//
// - Colour (the vertex stage, into the colour varying): the gradient (the fill from the box's
//   bottom to its top by the vertex's y in the text's space: exact per vertex, the quad being
//   linear in y) and then the pulse (`0.5 − 0.5 cos(2π (t ÷ period + phase))` of `mix` towards its
//   colour, `t` the feature's one time uniform, as `LinePulse.ts`).
// - Edge (the fragment stage, the values read from the table at the row, one flat varying): the
//   softness widens the coverage's ramp from a screen pixel to its width, its field moving from
//   the median to the atlas's alpha (the true SDF) as the ramp outgrows the pixel (the median is wrong away from
//   the edge: spikes past a corner; a blur's corner is round anyway); the outline is a second
//   coverage from the alpha (a corner's offset is round) at `0.5 − width`. Phase 2's layers
//   under it: the glow, a falloff from the edge outwards over its radius (exactly 0 there), and
//   the shadow, the glyphs' outer shape (the outline's included) from a second sample at the UV
//   shifted by its offset. Composited premultiplied, back to front: shadow, glow, outline, fill.
// - The shadow's quad (the vertex stage): grown towards its offset (only that way), its UV and the
//   shadow's carried on past the glyph's tile, and both samples clamped to the tile in the
//   fragment stage, so the margin reads the tile's border (past the range: far outside) and never
//   a neighbouring glyph.
//
// Every distance is in field units (the atlas's 0..1, 0.5 on the edge). The outer threshold stays
// above half the ramp, so a ramp never reaches the quad's edge, where the field is 0.
//
// p394's parts: the plate, a rounded rectangle's coverage from its distance computed in the
// fragment stage (the text's first quad, its own colour from the vertex stage), the distance
// fade, the opacity by the camera's distance in the vertex stage, and a screen text pool's motion
// (D2), a spawn's rise, drift, scale and fade out by its age on the effects' clock, in the vertex
// stage.
import * as THREE from 'three/webgpu';
import {
  abs,
  cameraPosition,
  clamp,
  cos,
  exp,
  float,
  fwidth,
  int,
  max,
  min,
  mix,
  smoothstep,
  uniform,
  varying,
  vec2,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { TextEffectField, TextEffectLayout } from './TextEffectLayout';
import { TEXT_TABLE_BASE_TEXELS, type TextTable } from './TextTable';
import { hasVariantEffect } from './TextVariants';

type FloatNode = Node<'float'>;
type Vec2Node = Node<'vec2'>;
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

// Not a flat varying per texel (p393 Phase 4 measured its first build): every vertex's outputs are
// written out and read back before the fragment stage (on a tile-based GPU, through memory), so
// each vec4 cost about 0.6 ms per 160,000 glyph quads on an Apple GPU (WebGPU), whatever the
// pixels. A fragment's texel loads hit the cache: the whole quad reads the same texels.
/**
 * A text's effect values as graph reads, each texel loaded once per stage (on first use): in the
 * vertex stage from the table at the glyph's row, in the fragment stage from the table at the row
 * passed down as one flat varying.
 * @internal
 */
export class TextEffectReads {
  private readonly texels: (Vec4Node | undefined)[] = [];
  private readonly fragmentTexels: (Vec4Node | undefined)[] = [];
  private fragmentRow: Node<'int'> | null = null;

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
    return this.fragmentTexel(offset >> 2)[COMPONENTS[offset & 3]] as unknown as FloatNode;
  }

  /** A colour in the fragment stage. */
  fragmentColor(field: TextEffectField): Vec3Node {
    return this.fragmentTexel(this.offsetOf(field) >> 2).xyz as unknown as Vec3Node;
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

  private fragmentTexel(index: number): Vec4Node {
    let node = this.fragmentTexels[index];
    if (!node) {
      // The row as a float (exact: a table has at most 2^16 rows), flat: the same over the quad
      this.fragmentRow ??= int(
        varying(float(this.row), 'vTextRow').setInterpolation(THREE.InterpolationSamplingType.FLAT)
      ) as unknown as Node<'int'>;
      node = this.table.readTexel(this.fragmentRow, TEXT_TABLE_BASE_TEXELS + index);
      this.fragmentTexels[index] = node;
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
 * Whether a variant changes the edge (an outline, a softness, a glow or a shadow): its fragment
 * stage isn't the plain fill's then.
 * @internal
 */
export const hasTextEdgeEffects = (variant: number) =>
  hasVariantEffect(variant, 'outline') ||
  hasVariantEffect(variant, 'softness') ||
  hasTextLayerEffects(variant);

/**
 * Whether a variant draws a layer of its own colour under the fill (an outline, a glow or a
 * shadow): its colour is the layers' composite then.
 * @internal
 */
export const hasTextLayerEffects = (variant: number) =>
  hasVariantEffect(variant, 'outline') ||
  hasVariantEffect(variant, 'glow') ||
  hasVariantEffect(variant, 'shadow');

/** A quad's plane extent, never 0 (the room past a text's glyphs is zero-size quads) */
const safeExtent = (plane: Node<'vec4'>) => max(plane.zw, vec2(1e-6));

/**
 * A shadowed glyph's quad, in the vertex stage: grown towards the shadow's offset (the planes'
 * unit; only that way, so a shadow down and right adds nothing above and left), with its atlas UV
 * and the shadow's (the UV less the offset) carried on past the tile. A zero-size quad (no glyph)
 * stays one.
 * @internal
 * @param plane the glyph's rect in the text's space (x, y, width, height)
 * @param tile its atlas tile (u, v from the top, width, height)
 * @param corner the template quad's corner, 0..1 both ways, y up
 */
export const growTextShadowQuad = (
  reads: TextEffectReads,
  plane: Node<'vec4'>,
  tile: Node<'vec4'>,
  corner: Vec2Node
): { local: Vec2Node; uv: Vec2Node; shadowUv: Vec2Node } => {
  const offset = vec2(reads.vertex('shadowOffsetX'), reads.vertex('shadowOffsetY'));
  const isGlyph = plane.z.mul(plane.w).greaterThan(0).select(float(1), float(0));
  // Each corner moves out by the offset on the side it points to: 0 on the other
  const grow = mix(max(offset.negate(), vec2(0)).negate(), max(offset, vec2(0)), corner).mul(
    isGlyph
  );
  const extent = safeExtent(plane);
  // The corner's place in the tile, 0..1 inside it, past it in the margin
  const t = corner.add(grow.div(extent));
  const shadowT = t.sub(offset.mul(isGlyph).div(extent));
  const toUv = (place: Vec2Node) =>
    vec2(
      tile.x.add(place.x.mul(tile.z)),
      tile.y.add(float(1).sub(place.y).mul(tile.w))
    ) as unknown as Vec2Node;
  return {
    local: plane.xy.add(corner.mul(plane.zw)).add(grow) as unknown as Vec2Node,
    uv: toUv(t as unknown as Vec2Node),
    shadowUv: toUv(shadowT as unknown as Vec2Node),
  };
};

/**
 * `uv` clamped into a glyph's tile, half a texel in (the linear filter reads no neighbour).
 * @internal
 * @param tile the tile (u, v, width, height), a flat varying
 * @param halfTexel half an atlas texel in UV
 */
export const clampToTextTile = (uv: Vec2Node, tile: Node<'vec4'>, halfTexel: Vec2Node) =>
  clamp(uv, tile.xy.add(halfTexel), tile.xy.add(tile.zw).sub(halfTexel)) as unknown as Vec2Node;

/** e^(−4): the glow's falloff at its radius, taken out so it ends at exactly 0 */
const GLOW_END = Math.exp(-4);

/**
 * The atlas's distances a variant's edge reads at a fragment.
 * @internal
 */
export type TextEdgeFields = {
  /** The fill's (the median; `sampleMtsdfFields`). */
  distance: FloatNode;
  /** The true distance (`sampleMtsdfFields`' `trueDistance`): the outline's, the glow's and a
   * wide softness's. */
  trueDistance: FloatNode;
  /** The true distance at the shadow's UV, for a variant with a shadow. */
  shadowDistance?: FloatNode;
};

/**
 * The edge with the variant's softness and layers: the coverage (alpha) and the colour, the
 * layers composited back to front (shadow, glow, outline, fill). Fragment stage.
 * @internal
 * @param fields the atlas's distances at the fragment (and the shadow's)
 * @param screenPxRange screen pixels the field's range spans (`getMtsdfScreenPxRange`)
 * @param fillRgb the fill's colour
 */
export const applyTextEdgeEffects = (
  variant: number,
  reads: TextEffectReads,
  fields: TextEdgeFields,
  screenPxRange: FloatNode,
  fillRgb: Vec3Node
): { coverage: FloatNode; rgb: Vec3Node } => {
  const { distance, trueDistance: outerDistance } = fields;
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
  if (!hasTextLayerEffects(variant)) return { coverage: fill, rgb: fillRgb };

  // Premultiplied, back to front: each layer over what's under it
  let premultiplied: Vec3Node | null = null;
  let alpha: FloatNode | null = null;
  const over = (rgb: Vec3Node, a: FloatNode) => {
    if (!premultiplied || !alpha) {
      premultiplied = rgb;
      alpha = a;
      return;
    }
    const rest = float(1).sub(a);
    premultiplied = rgb.add(premultiplied.mul(rest)) as unknown as Vec3Node;
    alpha = a.add(alpha.mul(rest)) as unknown as FloatNode;
  };
  // The glyphs' outer edge: the outline's when there is one
  const outerEdge = hasVariantEffect(variant, 'outline')
    ? float(0.5).sub(reads.fragment('outlineWidth'))
    : float(0.5);

  if (hasVariantEffect(variant, 'shadow') && fields.shadowDistance) {
    const shadowRamp = min(max(pixel, reads.fragment('shadowSoftness')), 1);
    const threshold = max(outerEdge, shadowRamp.mul(0.5));
    const shadow = clamp(fields.shadowDistance.sub(threshold).div(shadowRamp).add(0.5), 0, 1).mul(
      reads.fragment('shadowOpacity')
    ) as unknown as FloatNode;
    over(reads.fragmentColor('shadowColor').mul(shadow) as unknown as Vec3Node, shadow);
  }
  if (hasVariantEffect(variant, 'glow')) {
    // 0 on the edge (1 inside), 1 at the radius; a radius of 0 has no glow outside
    const x = clamp(
      float(0.5)
        .sub(outerDistance)
        .div(max(reads.fragment('glowRadius'), 1e-5)),
      0,
      1
    );
    const falloff = exp(x.mul(-4))
      .sub(GLOW_END)
      .div(1 - GLOW_END);
    const strength = falloff.mul(reads.fragment('glowIntensity'));
    // Up to an intensity of 1 an ordinary layer; past it a light brighter than its colour
    over(
      reads.fragmentColor('glowColor').mul(strength) as unknown as Vec3Node,
      min(strength, 1) as unknown as FloatNode
    );
  }
  if (hasVariantEffect(variant, 'outline')) {
    const threshold = max(outerEdge, ramp.mul(0.5));
    const outer = clamp(
      outerDistance.sub(threshold).div(ramp).add(0.5),
      0,
      1
    ) as unknown as FloatNode;
    over(reads.fragmentColor('outlineColor').mul(outer) as unknown as Vec3Node, outer);
  }
  over(fillRgb.mul(fill) as unknown as Vec3Node, fill);
  const coverage = alpha as unknown as FloatNode;
  // Back to a straight colour for three's output (it premultiplies again)
  const rgb = (premultiplied as unknown as Vec3Node).div(
    max(coverage, 1e-4)
  ) as unknown as Vec3Node;
  return { coverage, rgb };
};

/**
 * The distance fade's factor on a text's opacity, in the vertex stage: 1 up to its `near` metres
 * from the camera, 0 at its `far`, smoothly between.
 * @internal
 * @param origin the text's origin in world space (its row's translation)
 */
export const getTextDistanceFade = (reads: TextEffectReads, origin: Vec3Node): FloatNode =>
  float(1).sub(
    smoothstep(
      reads.vertex('fadeNear'),
      reads.vertex('fadeFar'),
      cameraPosition.sub(origin).length()
    )
  ) as unknown as FloatNode;

/**
 * A pool spawn's motion at a vertex, in the vertex stage: its age on the effects' clock
 * (`textTimeUniform`) over its lifetime, eased out (`1 − (1 − p)²`, the fades'), moves the vertex
 * by its drift (right) and rise (up) and scales it about the text's origin from its scale's start
 * to its end; its opacity falls linearly to 0 over its fade out's last seconds. Before its start
 * and from its lifetime's end the factor is 0 (its quads collapse, as a hidden text's).
 * @internal
 * @param local the vertex's place in the text's space (the planes' unit)
 * @returns the vertex's place moved, and the factor on the text's opacity
 */
export const applyTextMotion = (
  reads: TextEffectReads,
  local: Vec2Node
): { local: Vec2Node; opacity: FloatNode } => {
  const age = textTimeUniform.sub(reads.vertex('motionStart'));
  const lifetime = reads.vertex('motionLifetime');
  const progress = clamp(age.div(max(lifetime, 1e-5)), 0, 1);
  const rest = float(1).sub(progress);
  const eased = float(1).sub(rest.mul(rest));
  const scale = mix(reads.vertex('motionScaleFrom'), reads.vertex('motionScaleTo'), eased);
  const offset = vec2(reads.vertex('motionDrift'), reads.vertex('motionRise')).mul(eased);
  // A fade out of 0 is 1 until the end
  const fade = clamp(lifetime.sub(age).div(max(reads.vertex('motionFadeOut'), 1e-5)), 0, 1);
  const isAlive = age.greaterThanEqual(0).and(age.lessThan(lifetime));
  return {
    local: local.mul(scale).add(offset) as unknown as Vec2Node,
    opacity: isAlive.select(fade, float(0)) as unknown as FloatNode,
  };
};

/**
 * A plate's coverage at a fragment: a rounded rectangle's, its edge a screen pixel wide. Call it
 * outside any branch (its `fwidth`).
 * @internal
 * @param position the fragment's place from the plate's centre, in the glyph planes' unit
 * @param shape the plate's half width, half height and corner radius (the planes' unit)
 */
export const getTextPlateCoverage = (position: Vec2Node, shape: Node<'vec4'>): FloatNode => {
  const half = shape.xy;
  // At most half the shorter side: a radius past it would cut the straight edges away
  const radius = max(min(shape.z, min(half.x, half.y)), 0);
  const q = abs(position).sub(half).add(radius);
  const distance = max(q, vec2(0))
    .length()
    .add(min(max(q.x, q.y), 0))
    .sub(radius);
  const pixel = max(fwidth(distance), 1e-6);
  return clamp(float(0.5).sub(distance.div(pixel)), 0, 1) as unknown as FloatNode;
};
