// p393 D4: where a variant's effect values sit in a text's row, after its base texels
// (TextTable.ts), and their packing from a text's effects (TextEffectState.ts). The layout is
// fixed per effect set, so the CPU writer and the graph (TextEffects.ts) read the same offsets:
// each colour starts a texel (its xyz), the scalars fill the colours' `w` and then texels of their
// own. A variant without effects has none (its rows keep their 4 texels).
//
// The values are in the units the graph compares with: an outline's width, a glow's radius and a
// softness (the edge's or the shadow's) in distance-field units (em × the font's size ÷ its
// pxRange: the table is per font), clamped to the atlas's reach (D1), warned once per text and
// effect in the debug env; the shadow's offset in the glyph planes' unit (em × the text's size),
// which the field doesn't bound (a second sample, not a distance). p394's parts after them: the
// plate (its colour, opacity and radius in the planes' unit; its padding is in the layout), the
// distance fade (metres) and a pool's motion (its spawn's: seconds on the effects' clock, the
// planes' unit and scale factors), which the pool writes per spawn, not `packTextEffects`.
import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import { lwarn } from '../../utils/Logger';
import type { FontData } from './Fonts';
import type { TextEffectState } from './TextEffectState';
import {
  TEXT_EFFECT_BITS,
  TEXT_PARTS,
  TEXT_VARIANT_EFFECTS_MASK,
  type TextGraphPartName,
} from './TextVariants';

/**
 * A value an effect writes into a text's row.
 * @internal
 */
export type TextEffectField =
  | 'outlineColor'
  | 'outlineWidth'
  | 'softness'
  | 'pulseColor'
  | 'pulseMix'
  | 'pulseFrequency'
  | 'pulsePhase'
  | 'gradientTop'
  | 'gradientBottom'
  | 'gradientMinY'
  | 'gradientInvHeight'
  | 'glowColor'
  | 'glowRadius'
  | 'glowIntensity'
  | 'shadowColor'
  | 'shadowOpacity'
  | 'shadowOffsetX'
  | 'shadowOffsetY'
  | 'shadowSoftness'
  | 'plateColor'
  | 'plateOpacity'
  | 'plateRadius'
  | 'fadeNear'
  | 'fadeFar'
  | 'motionStart'
  | 'motionLifetime'
  | 'motionFadeOut'
  | 'motionRise'
  | 'motionDrift'
  | 'motionScaleFrom'
  | 'motionScaleTo';

/** Each part's values: its colours (a texel's xyz each) and its scalars */
const EFFECT_FIELDS: Record<
  TextGraphPartName,
  { colors: readonly TextEffectField[]; scalars: readonly TextEffectField[] }
> = {
  outline: { colors: ['outlineColor'], scalars: ['outlineWidth'] },
  softness: { colors: [], scalars: ['softness'] },
  pulse: { colors: ['pulseColor'], scalars: ['pulseMix', 'pulseFrequency', 'pulsePhase'] },
  gradient: {
    colors: ['gradientTop', 'gradientBottom'],
    scalars: ['gradientMinY', 'gradientInvHeight'],
  },
  glow: { colors: ['glowColor'], scalars: ['glowRadius', 'glowIntensity'] },
  shadow: {
    colors: ['shadowColor'],
    scalars: ['shadowOpacity', 'shadowOffsetX', 'shadowOffsetY', 'shadowSoftness'],
  },
  plate: { colors: ['plateColor'], scalars: ['plateOpacity', 'plateRadius'] },
  distanceFade: { colors: [], scalars: ['fadeNear', 'fadeFar'] },
  // A pool's spawn: written by the pool per spawn (TextPoolRenderer.ts), not by `packTextEffects`
  motion: {
    colors: [],
    scalars: [
      'motionStart',
      'motionLifetime',
      'motionFadeOut',
      'motionRise',
      'motionDrift',
      'motionScaleFrom',
      'motionScaleTo',
    ],
  },
};

/**
 * A variant's effect values in a row: the texels they take after the base ones and each value's
 * float offset from the first of them (a colour's is its x).
 * @internal
 */
export type TextEffectLayout = {
  /** The effect set's bits. */
  readonly bits: number;
  /** Texels after `TEXT_TABLE_BASE_TEXELS`. */
  readonly texels: number;
  /** Floats written (`texels × 4`, the unused slots included). */
  readonly floats: number;
  /** Each used value's float offset from the effect texels' start. */
  readonly offsets: Readonly<Partial<Record<TextEffectField, number>>>;
};

const layouts = new Map<number, TextEffectLayout>();

/**
 * The effect values' layout of a variant (its effect bits'), made once per effect set.
 * @internal
 */
export const getTextEffectLayout = (variant: number): TextEffectLayout => {
  const bits = variant & TEXT_VARIANT_EFFECTS_MASK;
  let layout = layouts.get(bits);
  if (layout) return layout;
  const offsets: Partial<Record<TextEffectField, number>> = {};
  const scalars: TextEffectField[] = [];
  let texels = 0;
  for (const name of TEXT_PARTS) {
    if (!(bits & TEXT_EFFECT_BITS[name])) continue;
    for (const color of EFFECT_FIELDS[name].colors) offsets[color] = texels++ * 4;
    scalars.push(...EFFECT_FIELDS[name].scalars);
  }
  // The scalars: the colours' w first, then texels of their own
  const colorTexels = texels;
  let slot = 0;
  for (const scalar of scalars) {
    if (slot < colorTexels) {
      offsets[scalar] = slot++ * 4 + 3;
    } else {
      const free = slot++ - colorTexels;
      offsets[scalar] = (colorTexels + (free >> 2)) * 4 + (free & 3);
    }
  }
  texels = colorTexels + Math.ceil(Math.max(0, scalars.length - colorTexels) / 4);
  layout = { bits, texels, floats: texels * 4, offsets };
  layouts.set(bits, layout);
  return layout;
};

// p393 step 2: an outline's edge in the field's last tenth (where it runs out at the tile's
// edge) came out in texel-sized lumps, on the toolkit's fonts at 0.08 of their 0.083 em.
/** The share of the field's half range an effect may use. */
const REACH_SHARE = 0.9;

/**
 * How far past a glyph's edge a font's distance field reaches cleanly, in em: 90 % of half its
 * range in atlas pixels over its glyph size. An outline or a glow can't be wider, a softness (the
 * edge's or the shadow's) twice it.
 * @internal
 */
export const getTextEffectReach = (font: Pick<FontData, 'size' | 'pxRange'>) =>
  (REACH_SHARE * 0.5 * font.pxRange) / font.size;

/** The effects whose values the reach clamps: a width or radius from the edge outwards (the
 * reach), or a ramp centred on the edge (twice it) */
type ReachValue = 'outline' | 'glow' | 'softness' | 'shadow';

const REACH_WORDS: Record<ReachValue, string> = {
  outline: "its outline's width",
  glow: "its glow's radius",
  softness: 'its softness',
  shadow: "its shadow's softness",
};

/**
 * What `packTextEffects` reads of a text: a `TextObject`, or a pool's spawn (TextPoolRenderer.ts).
 * @internal
 */
export type TextEffectSource = {
  /** Named in the warnings. */
  readonly id: string;
  /** The table's font: the reach and the field's units. */
  readonly font: FontData;
  /** The em's size in the planes' unit. */
  readonly size: number;
  /** The resolved values. */
  readonly effectState: Readonly<TextEffectState>;
  /** The laid-out box (the gradient's), in the planes' unit. */
  readonly bounds: {
    readonly min: { readonly y: number };
    readonly max: { readonly y: number };
  };
};

/** The texts warned about an effect past the reach, by the effects' bits warned */
const warnedReach = new WeakMap<TextEffectSource, number>();

/** `value` em clamped to `max` em, warned once per text and effect in the debug env */
const clampToReach = (text: TextEffectSource, effect: ReachValue, value: number, max: number) => {
  if (value <= max) return value;
  if (IS_DEBUG_ENV) {
    const bit = TEXT_EFFECT_BITS[effect];
    const warned = warnedReach.get(text) ?? 0;
    if (!(warned & bit)) {
      warnedReach.set(text, warned | bit);
      const { font } = text;
      // The pxRange that reaches it: an outline's or a glow's is twice its width, a softness's
      // its own, in atlas pixels, over the share used
      const isOutward = effect === 'outline' || effect === 'glow';
      const needed = Math.ceil(((isOutward ? 2 : 1) * value * font.size) / REACH_SHARE);
      lwarn(
        `[Text] Text "${text.id}": ${REACH_WORDS[effect]} ${value} em is past what the font "${font.id}" reaches (${round(max)} em: pxRange ${font.pxRange} at size ${font.size}); clamped. A font encoded with pxRange ${needed} or more reaches it.`
      );
    }
  }
  return max;
};

const round = (value: number) => Math.round(value * 1000) / 1000;

/**
 * Writes a text's effect values into `out` (from 0, `layout.floats` of them; the unused slots 0)
 * in the layout's places, in the graph's units.
 * @internal
 * @param text the text (or a pool's spawn), its font the table's
 * @param layout its table's (`getTextEffectLayout`)
 * @param out at least `layout.floats` long
 */
export const packTextEffects = (
  text: TextEffectSource,
  layout: TextEffectLayout,
  out: Float32Array
) => {
  out.fill(0, 0, layout.floats);
  const { offsets, bits } = layout;
  const state = text.effectState;
  const font = text.font;
  const reach = getTextEffectReach(font);
  // Distance-field units per em: the field changes by 1 over pxRange atlas pixels
  const fieldPerEm = font.size / font.pxRange;
  if (bits & TEXT_EFFECT_BITS.outline) {
    writeColor(out, offsets.outlineColor, state.outlineColor);
    out[offsets.outlineWidth as number] =
      clampToReach(text, 'outline', state.outlineWidth, reach) * fieldPerEm;
  }
  if (bits & TEXT_EFFECT_BITS.softness) {
    out[offsets.softness as number] =
      clampToReach(text, 'softness', state.softness, 2 * reach) * fieldPerEm;
  }
  if (bits & TEXT_EFFECT_BITS.pulse) {
    writeColor(out, offsets.pulseColor, state.pulseColor);
    out[offsets.pulseMix as number] = state.pulseMix;
    out[offsets.pulseFrequency as number] = 1 / state.pulsePeriod;
    out[offsets.pulsePhase as number] = state.pulsePhase;
  }
  if (bits & TEXT_EFFECT_BITS.gradient) {
    writeColor(out, offsets.gradientTop, state.gradientTop);
    writeColor(out, offsets.gradientBottom, state.gradientBottom);
    // The box in the text's space (the planes' unit): its bottom and 1 ÷ its height
    const { min, max } = text.bounds;
    const height = max.y - min.y;
    out[offsets.gradientMinY as number] = min.y;
    out[offsets.gradientInvHeight as number] = height > 0 ? 1 / height : 0;
  }
  if (bits & TEXT_EFFECT_BITS.glow) {
    writeColor(out, offsets.glowColor, state.glowColor);
    out[offsets.glowRadius as number] =
      clampToReach(text, 'glow', state.glowRadius, reach) * fieldPerEm;
    out[offsets.glowIntensity as number] = state.glowIntensity;
  }
  if (bits & TEXT_EFFECT_BITS.shadow) {
    writeColor(out, offsets.shadowColor, state.shadowColor);
    out[offsets.shadowOpacity as number] = state.shadowOpacity;
    // The glyph planes' unit (em × size), as the layout's rects
    out[offsets.shadowOffsetX as number] = state.shadowOffsetX * text.size;
    out[offsets.shadowOffsetY as number] = state.shadowOffsetY * text.size;
    out[offsets.shadowSoftness as number] =
      clampToReach(text, 'shadow', state.shadowSoftness, 2 * reach) * fieldPerEm;
  }
  if (bits & TEXT_EFFECT_BITS.plate) {
    writeColor(out, offsets.plateColor, state.plateColor);
    out[offsets.plateOpacity as number] = state.plateOpacity;
    // The glyph planes' unit; the graph keeps it within half the plate's shorter side
    out[offsets.plateRadius as number] = state.plateRadius * text.size;
  }
  if (bits & TEXT_EFFECT_BITS.distanceFade) {
    out[offsets.fadeNear as number] = state.fadeNear;
    out[offsets.fadeFar as number] = state.fadeFar;
  }
};

const writeColor = (
  out: Float32Array,
  offset: number | undefined,
  color: { r: number; g: number; b: number }
) => {
  const o = offset as number;
  out[o] = color.r;
  out[o + 1] = color.g;
  out[o + 2] = color.b;
};
