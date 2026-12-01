// Text decals (p397 D1): the `TEXT` decal source, a font's text laid out in the decal's box and
// drawn from its distance field atlas, and (Phase 3) its effects from the field: wear, paint
// thickness, stencil gaps and emissive. Its type and its choices, import-free (the scene schema
// reads the choices); the kind and its code are `TextDecals.ts`, which `decals()` loads with the
// first text decal when `text()` is installed.
import type * as THREE from 'three/webgpu';
import type { ColorJSON } from '../../schemas/_HelperSchemas';
import type { TextAlign } from '../text/TextTypes';

/** How a text decal's text fits its box. */
export const TEXT_DECAL_FITS = ['CONTAIN', 'WIDTH', 'NONE'] as const;
/** How a text decal's text fits its box: `CONTAIN` as large as fits it both ways, `WIDTH` across its width (cut at its top and bottom), `NONE` at its `fontSize` (cut at its edges). */
export type TextDecalFit = (typeof TEXT_DECAL_FITS)[number];

/** How a text decal is drawn. */
export const TEXT_DECAL_BLENDS = ['BLEND', 'CUTOUT'] as const;
/** How a text decal is drawn: `BLEND` alpha-blended in the transparent pass, `CUTOUT` alpha-tested in the opaque pass. */
export type TextDecalBlend = (typeof TEXT_DECAL_BLENDS)[number];

/** The text decal effects a pool's material can draw: each one a decal uses is built into it. */
export const TEXT_DECAL_EFFECTS = ['wear', 'thickness', 'stencil', 'emissive'] as const;
/**
 * A text decal effect: `wear` (a source's `wear`), `thickness` (its `paint.thickness`), `stencil`
 * and `emissive`. A pool's material is built with the effects its decals use (an effect it lacks
 * costs nothing).
 */
export type TextDecalEffect = (typeof TEXT_DECAL_EFFECTS)[number];

/** A text decal's outline. */
export type TextDecalOutline = {
  /** Its width outwards from the glyphs' edge, em (default 0.05; at most the font's reach, 0.45 × `pxRange` ÷ `size`). */
  width?: number;
  /** Its colour (default black). */
  color?: THREE.ColorRepresentation | ColorJSON;
};

/** Worn paint: a seeded noise eats the glyphs (and the outline), from their edges in. */
export type TextDecalWear = {
  /** How much is worn away, 0..1 (default 0.4): up to 0.16 em deep where the noise peaks, so from about 0.6 its high spots take a bold stroke through. */
  amount?: number;
  /** The noise's cells per em (default 6): larger is finer chipping. */
  scale?: number;
  /** How much the wear keeps to the edges, 0..1 (default 0.6): 0 wears the strokes evenly, 1 only from their edges. */
  edge?: number;
  /** The noise's seed, an integer (default 0): decals of one text with other seeds wear differently. */
  seed?: number;
};

/** The paint's surface. */
export type TextDecalPaint = {
  /** The paint's raised edge, the slope of its bevel 0.04 em wide (0 flat, 1 at 45°; default none: flat, no normal of its own). Lit by a normal computed per pixel from the distance field. */
  thickness?: number;
  /** Its roughness, 0..1 (default 0.6). */
  roughness?: number;
  /** Its metalness, 0..1 (default 0). */
  metalness?: number;
};

/** Stencil gaps: unpainted bars across the text at intervals along its width. */
export type TextDecalStencil = {
  /** A gap's width, em (default 0.08). */
  width?: number;
  /** From a gap to the next, em (default 0.6; more than `width`). */
  spacing?: number;
  /** The first gap's centre from the decal box's left edge, em (default 0). */
  offset?: number;
};

/** A glowing fill (signs that glow at night): its colour × intensity into the emissive. */
export type TextDecalEmissive = {
  /** How bright, 0 or more (default 1; past 1 for bloom). */
  intensity?: number;
  /** Its colour (default the fill's). */
  color?: THREE.ColorRepresentation | ColorJSON;
};

/**
 * A text painted on a surface: a decal source (`source: { kind: 'TEXT', … }`) laid out by the
 * font's layout in the decal's box, its glyphs drawn from the font's distance field atlas, so it
 * stays sharp at any size. The font must be loaded (a scene's `fonts`, or `loadFontAsync`).
 */
export type TextDecalSource = {
  kind: 'TEXT';
  /** The text (`\n` breaks a line). */
  text: string;
  /** The font's id (a `*.font.json`). */
  font: string;
  /** Each line's place across the box (default `CENTER`); the lines are centred up and down. */
  align?: TextAlign;
  /** How the text fits the decal's box (default `CONTAIN`). */
  fit?: TextDecalFit;
  /** Metres per em: the text's size with `fit: 'NONE'`, and the decal's default size (the text's box at it; default 0.1). */
  fontSize?: number;
  /** Baseline to baseline, em (default the font's). */
  lineHeight?: number;
  /** Between a line's glyphs, em (default 0). */
  letterSpacing?: number;
  /** The paint's colour (default white); the decal's own `color` tints it and the outline. */
  color?: THREE.ColorRepresentation | ColorJSON;
  /** An outline around the glyphs (default none). */
  outline?: TextDecalOutline | null;
  /** Worn paint (default none). */
  wear?: TextDecalWear | null;
  /** The paint's thickness, roughness and metalness (default flat, roughness 0.6, metalness 0). */
  paint?: TextDecalPaint | null;
  /** Stencil gaps across the text (default none). */
  stencil?: TextDecalStencil | null;
  /** A glowing fill (default none). */
  emissive?: TextDecalEmissive | null;
  /** How it's drawn (default `BLEND`): its scene pool's, so a placed decal's pool is by its font and blend. */
  blend?: TextDecalBlend;
};

/**
 * A text decal source's defaults, and a text decal pool's (here, import-free: the material
 * editor's Decals tab reads them without the text decals' code).
 * @internal
 */
export const TEXT_DECAL_DEFAULTS = {
  fit: 'CONTAIN' as TextDecalFit,
  align: 'CENTER' as TextAlign,
  blend: 'BLEND' as TextDecalBlend,
  fontSize: 0.1,
  color: 0xffffff,
  outlineWidth: 0.05,
  outlineColor: 0x000000,
  roughness: 0.6,
  metalness: 0,
  wearAmount: 0.4,
  wearScale: 6,
  wearEdge: 0.6,
  stencilWidth: 0.08,
  stencilSpacing: 0.6,
  emissiveIntensity: 1,
  /** `createDecalPool`'s */
  maxDecals: 128,
};
