// p392 D5: a text's graph variant, as bits: its orientation, its sizing, its blend mode and
// (p393 D4) each effect it uses, each a branch-free graph of its own. A batch is one variant of
// one font (TextSystem.ts' key adds the depth test and the render order, material and mesh
// state). A text without effects has the variant it had before p393.
import type { TextEffectState } from './TextEffectState';
import type { TextBlend, TextEffectName, TextOrientation, TextSizing } from './TextTypes';

/** The orientation's two bits: `PLANE` 0, `BILLBOARD` 1, `BILLBOARD_Y` 2 */
export const TEXT_VARIANT_ORIENTATION_MASK = 0b11;
/** `SCREEN` sizing (else `WORLD`) */
export const TEXT_VARIANT_SCREEN = 1 << 2;
/** `BLEND` (else alpha to coverage) */
export const TEXT_VARIANT_BLEND = 1 << 3;
/** The first effect's bit: each of `TEXT_EFFECTS` in its order from here */
const EFFECT_SHIFT = 4;

/**
 * Each effect's variant bit, in `TEXT_EFFECTS`' order (the row layout's; the graph draws the
 * shadow, the glow, the outline, then the fill).
 * @internal
 */
export const TEXT_EFFECT_BITS: Readonly<Record<TextEffectName, number>> = {
  outline: 1 << EFFECT_SHIFT,
  softness: 1 << (EFFECT_SHIFT + 1),
  pulse: 1 << (EFFECT_SHIFT + 2),
  gradient: 1 << (EFFECT_SHIFT + 3),
  glow: 1 << (EFFECT_SHIFT + 4),
  shadow: 1 << (EFFECT_SHIFT + 5),
};
const EFFECT_NAMES = Object.keys(TEXT_EFFECT_BITS) as TextEffectName[];
/**
 * The effects' bits together: a variant's `& TEXT_VARIANT_EFFECTS_MASK` is its effect set.
 * @internal
 */
export const TEXT_VARIANT_EFFECTS_MASK = EFFECT_NAMES.reduce(
  (mask, name) => mask | TEXT_EFFECT_BITS[name],
  0
);

const ORIENTATION_BITS: Record<TextOrientation, number> = {
  PLANE: 0,
  BILLBOARD: 1,
  BILLBOARD_Y: 2,
};
const ORIENTATIONS: readonly TextOrientation[] = ['PLANE', 'BILLBOARD', 'BILLBOARD_Y'];

/** A blend mode resolved: `AUTO` gone */
export type ResolvedTextBlend = Exclude<TextBlend, 'AUTO'>;

// p392 Phase 2: AUTO was alpha to coverage for an opaque fill (D5); on WebGPU with MSAA it drew a
// dark, dithered rim over a bright background (the coverage is the fragment's alpha too, which the
// colour attachment keeps and three r187's output darkens). p393 decides AUTO again.
/**
 * A text's blend mode with `AUTO` resolved: `BLEND`. Alpha to coverage draws a dark, dithered rim
 * over a bright background on three r187, even with MSAA: ask for it only over dark surroundings.
 * @internal
 * @param blend the text's option
 * @returns the blend mode its graph is built for
 */
export const resolveTextBlend = (blend: TextBlend): ResolvedTextBlend =>
  blend === 'AUTO' ? 'BLEND' : blend;

/**
 * The variant bits of a text's graph.
 * @internal
 * @param effects the effects' bits (`TEXT_EFFECT_BITS`, or'ed), 0 for none
 */
export const getTextVariant = (
  orientation: TextOrientation,
  sizing: TextSizing,
  blend: ResolvedTextBlend,
  effects = 0
) =>
  ORIENTATION_BITS[orientation] |
  (sizing === 'SCREEN' ? TEXT_VARIANT_SCREEN : 0) |
  (blend === 'BLEND' ? TEXT_VARIANT_BLEND : 0) |
  (effects & TEXT_VARIANT_EFFECTS_MASK);

/**
 * A text's variant from its options: what its batch's graph is built for.
 * @internal
 */
export const getTextObjectVariant = (text: {
  readonly orientation: TextOrientation;
  readonly sizing: TextSizing;
  readonly blend: TextBlend;
  readonly effectState: Readonly<Pick<TextEffectState, 'bits'>>;
}) =>
  getTextVariant(
    text.orientation,
    text.sizing,
    resolveTextBlend(text.blend),
    text.effectState.bits
  );

/**
 * Whether a variant draws an effect.
 * @internal
 */
export const hasVariantEffect = (variant: number, effect: TextEffectName) =>
  (variant & TEXT_EFFECT_BITS[effect]) !== 0;

/**
 * A variant's orientation.
 * @internal
 */
export const getVariantOrientation = (variant: number): TextOrientation =>
  ORIENTATIONS[variant & TEXT_VARIANT_ORIENTATION_MASK];

/**
 * A variant's sizing.
 * @internal
 */
export const getVariantSizing = (variant: number): TextSizing =>
  variant & TEXT_VARIANT_SCREEN ? 'SCREEN' : 'WORLD';

/**
 * A variant's blend mode.
 * @internal
 */
export const getVariantBlend = (variant: number): ResolvedTextBlend =>
  variant & TEXT_VARIANT_BLEND ? 'BLEND' : 'ALPHA_TO_COVERAGE';

/**
 * A variant as words, for the debugger and the logs: `BILLBOARD · SCREEN · BLEND`, then its
 * effects (`· outline + pulse`).
 * @internal
 */
export const describeTextVariant = (variant: number) => {
  const base = `${getVariantOrientation(variant)} · ${getVariantSizing(variant)} · ${getVariantBlend(variant)}`;
  if (!(variant & TEXT_VARIANT_EFFECTS_MASK)) return base;
  return `${base} · ${EFFECT_NAMES.filter((name) => hasVariantEffect(variant, name)).join(' + ')}`;
};
