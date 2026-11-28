// p392 D5: a text's graph variant, as bits: its orientation, its sizing and its blend mode, each
// a branch-free graph of its own (p393 adds its effects' bits). A batch is one variant of one font
// (TextSystem.ts' key adds the depth test and the render order, material and mesh state).
import type { TextBlend, TextOrientation, TextSizing } from './TextTypes';

/** The orientation's two bits: `PLANE` 0, `BILLBOARD` 1, `BILLBOARD_Y` 2 */
export const TEXT_VARIANT_ORIENTATION_MASK = 0b11;
/** `SCREEN` sizing (else `WORLD`) */
export const TEXT_VARIANT_SCREEN = 1 << 2;
/** `BLEND` (else alpha to coverage) */
export const TEXT_VARIANT_BLEND = 1 << 3;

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
 */
export const getTextVariant = (
  orientation: TextOrientation,
  sizing: TextSizing,
  blend: ResolvedTextBlend
) =>
  ORIENTATION_BITS[orientation] |
  (sizing === 'SCREEN' ? TEXT_VARIANT_SCREEN : 0) |
  (blend === 'BLEND' ? TEXT_VARIANT_BLEND : 0);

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
 * A variant as words, for the debugger and the logs: `BILLBOARD · SCREEN · BLEND`.
 * @internal
 */
export const describeTextVariant = (variant: number) =>
  `${getVariantOrientation(variant)} · ${getVariantSizing(variant)} · ${getVariantBlend(variant)}`;
