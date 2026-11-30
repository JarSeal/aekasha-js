// p392 D1, D3: a text's options. The value lists are `as const` arrays so the scene JSON's schema
// (p392 Phase 3) and the debug tab read the same values.
import type * as THREE from 'three/webgpu';
import type { ECSWorld } from '../../kernel/ecs/ECS';

/** What a text's `size` measures: `WORLD` metres, `SCREEN` CSS pixels at any distance. */
export const TEXT_SIZINGS = ['WORLD', 'SCREEN'] as const;
/** What a text's `size` measures: `WORLD` metres, `SCREEN` CSS pixels at any distance. */
export type TextSizing = (typeof TEXT_SIZINGS)[number];

/**
 * How a text faces: `PLANE` lies in its own transform's XY plane (signs, floor markings),
 * `BILLBOARD` faces the camera, `BILLBOARD_Y` turns about world Y only (nameplates).
 */
export const TEXT_ORIENTATIONS = ['PLANE', 'BILLBOARD', 'BILLBOARD_Y'] as const;
/**
 * How a text faces: `PLANE` lies in its own transform's XY plane (signs, floor markings),
 * `BILLBOARD` faces the camera, `BILLBOARD_Y` turns about world Y only (nameplates).
 */
export type TextOrientation = (typeof TEXT_ORIENTATIONS)[number];

/** Each line's place in the text's box: its left edge, its centre or its right edge. */
export const TEXT_ALIGNS = ['LEFT', 'CENTER', 'RIGHT'] as const;
/** Each line's place in the text's box: its left edge, its centre or its right edge. */
export type TextAlign = (typeof TEXT_ALIGNS)[number];

/**
 * The text box's point that sits at the text's origin: a row (`TOP` the first line's ascender,
 * `MIDDLE` the box's centre, `BASELINE` the first line's baseline, `BOTTOM` the last line's
 * descender) and a column (`LEFT`, `CENTER`, `RIGHT` of the widest line).
 */
export const TEXT_ANCHORS = [
  'TOP_LEFT',
  'TOP_CENTER',
  'TOP_RIGHT',
  'MIDDLE_LEFT',
  'MIDDLE_CENTER',
  'MIDDLE_RIGHT',
  'BASELINE_LEFT',
  'BASELINE_CENTER',
  'BASELINE_RIGHT',
  'BOTTOM_LEFT',
  'BOTTOM_CENTER',
  'BOTTOM_RIGHT',
] as const;
/**
 * The text box's point that sits at the text's origin: a row (`TOP` the first line's ascender,
 * `MIDDLE` the box's centre, `BASELINE` the first line's baseline, `BOTTOM` the last line's
 * descender) and a column (`LEFT`, `CENTER`, `RIGHT` of the widest line).
 */
export type TextAnchor = (typeof TEXT_ANCHORS)[number];

/**
 * How a text's edge meets what's behind it: `BLEND` (blended, no depth write: sorted with the
 * transparent objects by `renderOrder`), `ALPHA_TO_COVERAGE` (writes depth, no sorting; needs
 * MSAA, else an alpha test; draws a dark rim over a bright background, so only over dark
 * surroundings) or `AUTO` (the engine's choice: `BLEND`).
 */
export const TEXT_BLENDS = ['AUTO', 'ALPHA_TO_COVERAGE', 'BLEND'] as const;
/**
 * How a text's edge meets what's behind it: `BLEND` (blended, no depth write: sorted with the
 * transparent objects by `renderOrder`), `ALPHA_TO_COVERAGE` (writes depth, no sorting; needs
 * MSAA, else an alpha test; draws a dark rim over a bright background, so only over dark
 * surroundings) or `AUTO` (the engine's choice: `BLEND`).
 */
export type TextBlend = (typeof TEXT_BLENDS)[number];

/**
 * The effects a text can draw with: `outline`, `softness`, `pulse`, `gradient`, `glow`, `shadow`.
 * Each one a text uses is a part of its batch's graph; one no text uses costs nothing.
 */
export const TEXT_EFFECTS = ['outline', 'softness', 'pulse', 'gradient', 'glow', 'shadow'] as const;
/**
 * The effects a text can draw with: `outline`, `softness`, `pulse`, `gradient`, `glow`, `shadow`.
 * Each one a text uses is a part of its batch's graph; one no text uses costs nothing.
 */
export type TextEffectName = (typeof TEXT_EFFECTS)[number];

/**
 * A band of its own colour around the glyphs' edge, outside the fill.
 *
 * Its width can't pass the font atlas's reach, `0.45 × pxRange ÷ size` em (0.075 em for a font
 * encoded at 48 px with an 8 px range): a wider one is clamped, and warned about in a debug build.
 */
export type TextOutline = {
  /** In em, outwards from the glyphs' edge. Default 0.05. */
  width?: number;
  /** Default `'#000000'`. */
  color?: THREE.ColorRepresentation;
};

/**
 * The fill's colour mixed with another and back, as a sine over `period` seconds of the main
 * loop's time (it stands still while the loop is paused). Costs no CPU per frame.
 */
export type TextPulse = {
  /** The colour mixed in. Default `'#ffffff'`. */
  color?: THREE.ColorRepresentation;
  /** Seconds a cycle; above 0. Default 1. */
  period?: number;
  /** How far towards `color` the pulse goes at its peak, 0..1. Default 0.5. */
  mix?: number;
  /** Where in its cycle the pulse starts, 0..1: texts with the same period and phase pulse
   * together. Default 0. */
  phase?: number;
};

/** The fill from one colour at the text box's top to another at its bottom, in place of the
 * text's `color` (its opacity stays). */
export type TextGradient = {
  /** At the first line's ascender. Default `'#ffffff'`. */
  top?: THREE.ColorRepresentation;
  /** At the last line's descender. Default `'#000000'`. */
  bottom?: THREE.ColorRepresentation;
};

/**
 * A light around the glyphs, fading from their edge outwards to `radius` (under the outline and
 * the fill).
 *
 * Its radius can't pass the font atlas's reach (see `TextOutline`): a font meant for wide glows is
 * encoded with a larger `pxRange` (the toolkit's `plexSansDisplay` has 16: 0.15 em).
 */
export type TextGlow = {
  /** In em, outwards from the glyphs' edge. Default 0.05. */
  radius?: number;
  /** Default `'#ffffff'`. */
  color?: THREE.ColorRepresentation;
  /** Its strength, 0 or above: up to 1 its opacity at the edge, past 1 a light brighter than its
   * colour (for bloom). Default 1. */
  intensity?: number;
};

/**
 * The glyphs' shape again behind them (the outline's included), offset and softened: a drop
 * shadow in the text's plane, turning with it.
 */
export type TextShadow = {
  /** In em, in the text's plane (y up). Not bounded by the atlas's reach. Default
   * `{ x: 0.04, y: -0.04 }`. */
  offset?: { x: number; y: number };
  /** Its edge's blur in em, as the effect `softness`: at most twice the atlas's reach (see
   * `TextOutline`). Default 0: sharp. */
  softness?: number;
  /** Default `'#000000'`. */
  color?: THREE.ColorRepresentation;
  /** 0..1. Default 0.5. */
  opacity?: number;
};

/**
 * A text's effects. Each one given is built into its batch's graph; its values are the text's
 * own, so texts with the same effects (whatever their values) share a draw. A value of 0 (an
 * outline's width, a softness) keeps the effect's part, so animating it to 0 keeps the text in
 * its batch; leaving an effect out (or `setEffect(name, null)`) takes the part away.
 */
export type TextEffects = {
  /** A band around the glyphs' edge. */
  outline?: TextOutline;
  /** The edge's blur, in em: its ramp widened from a screen pixel to this (a blur of the edge,
   * not of the image), at most twice the atlas's reach (see `TextOutline`). */
  softness?: number;
  /** The fill's colour mixed with another and back over time. */
  pulse?: TextPulse;
  /** The fill from top to bottom. */
  gradient?: TextGradient;
  /** A light around the glyphs. */
  glow?: TextGlow;
  /** A drop shadow. */
  shadow?: TextShadow;
};

/**
 * A rounded rectangle behind a text (a label's background): the text's box grown by `padding`,
 * drawn in the same draw as the text, its glyphs and their effects over it. With a plate the
 * text's `anchor` is the plate's box, so `BOTTOM_CENTER` puts the plate's bottom edge at the
 * origin.
 */
export type TextPlate = {
  /** Default `'#000000'`. */
  color?: THREE.ColorRepresentation;
  /** 0..1. Default 0.8 (blended before the tone mapping, a lower one is faint over a bright sky). */
  opacity?: number;
  /** Around the text's box (its lines' advances, ascender to descender), in em: one number for
   * both ways, or each. Default `{ x: 0.4, y: 0.2 }`. */
  padding?: number | { x: number; y: number };
  /** The corners' radius in em, at most half the plate's shorter side. Default 0.25. */
  radius?: number;
};

/**
 * A text's opacity by its distance from the camera: whole up to `near` metres, gone at `far`
 * (smoothly between), from the text's origin. Costs no CPU per frame; a text faded out draws
 * nothing.
 */
export type TextDistanceFade = {
  /** Metres, 0 or above. Default 10. */
  near?: number;
  /** Metres, above `near`. Default 40. */
  far?: number;
};

/**
 * What an attached text takes of its target's world transform: `TRANSFORM` all of it (its own
 * transform is in the target's space: it turns and scales with it), `POSITION` only where it is
 * (its own transform is in world axes from there: a label's offset stays above a target that
 * tumbles).
 */
export type TextFollow = 'TRANSFORM' | 'POSITION';

/**
 * What a text's transform is relative to. `WORLD`: world space. `ENTITY`: an entity's Object3D,
 * followed as it moves (placement only: `bindTextToEntity` ties the lifetimes). `OBJECT3D`: any
 * Object3D (a camera, a bone). A text is in no scene graph: it follows its target's world matrix
 * (`follow`, default `'TRANSFORM'`), or only its position (`'POSITION'`).
 */
export type TextAttachment =
  | { to: 'WORLD' }
  | { to: 'ENTITY'; entityId: number; world?: ECSWorld; follow?: TextFollow }
  | { to: 'OBJECT3D'; object3D: THREE.Object3D; follow?: TextFollow };

/** A text's transform relative to what it's attached to. Each part given replaces the text's own. */
export type TextLocalTransform = {
  /** Where the text's origin (its `anchor`) is. */
  position?: THREE.Vector3Like;
  /** Euler angles in radians (XYZ order). */
  rotation?: THREE.Vector3Like;
  /** Over `rotation`. */
  quaternion?: THREE.QuaternionLike;
  /** A factor per axis on top of `size`. */
  scale?: THREE.Vector3Like;
};

/**
 * What `createText` and `createTextEntity` take: the string, its font and size, its look, its
 * layout and its place. Only `font` is required.
 */
export type TextProps = TextLocalTransform & {
  /** Registry id. Generated (`text_<n>`) when left out; unique among live texts. */
  id?: string;
  /** A name for debugging. Defaults to the id. */
  name?: string;
  /** The string drawn. `\n` breaks a line. Default `''`. */
  text?: string;
  /** A loaded font's id (`loadFontAsync`, or the scene's `fonts`). */
  font: string;
  /** The em's size: metres (`WORLD`) or CSS pixels (`SCREEN`). Default 1 (`WORLD`), 16
   * (`SCREEN`). */
  size?: number;
  /** Default `'WORLD'`. */
  sizing?: TextSizing;
  /** Default `'PLANE'`. */
  orientation?: TextOrientation;
  /** Default `'#ffffff'`. */
  color?: THREE.ColorRepresentation;
  /** 0..1, default 1. */
  opacity?: number;
  /** Default `'CENTER'`. */
  align?: TextAlign;
  /** Default `'MIDDLE_CENTER'`. */
  anchor?: TextAnchor;
  /** The widest a line gets before it wraps at a space or after a hyphen (a word longer than that
   * breaks between glyphs), in `size`'s unit. Default `Infinity`: no wrapping. */
  maxWidth?: number;
  /** Baseline to baseline, in em. Default: the font's own. */
  lineHeight?: number;
  /** Added between the glyphs of a line, in em (negative tightens). Default 0. */
  letterSpacing?: number;
  /** Default true. False draws the text over whatever would hide it. */
  depthTest?: boolean;
  /** Draw order among transparent objects. Default 0. */
  renderOrder?: number;
  /** How its edge blends. Default `'AUTO'` (`BLEND`). */
  blend?: TextBlend;
  /** Outline, softness, pulse, gradient, glow, shadow. Default none. */
  effects?: TextEffects;
  /** A rounded rectangle behind the text. Default none. */
  plate?: TextPlate;
  /** The opacity by the distance from the camera. Default none. */
  distanceFade?: TextDistanceFade;
  /** A fade in from transparent over this many ms, started on the text's first drawn frame
   * (ease-out, on the effects' clock: `setTextEffectClock`; instant under the kit's reduced
   * motion). Default none. `dispose({ fade })` is the fade out. */
  fadeIn?: number;
  /** Default true. */
  visible?: boolean;
  /** Default `{ to: 'WORLD' }`. */
  attach?: TextAttachment;
  /** Kept on scene switches, which dispose every other text not bound to an entity. Default
   * false. A text bound to an entity follows its entity instead. */
  persistent?: boolean;
};

/**
 * What `createTextEntity` takes: `createText`'s props without `attach` (the entity places the
 * text) and `persistent` (the entity's options' `persistent` keeps both).
 */
export type TextEntityProps = Omit<TextProps, 'attach' | 'persistent'>;
