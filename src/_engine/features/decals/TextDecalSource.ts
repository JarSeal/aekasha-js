// Text decals (p397 D1): the `TEXT` decal source, a font's text laid out in the decal's box and
// drawn from its distance field atlas. Its type and its choices, import-free (the scene schema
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

/** A text decal's outline. */
export type TextDecalOutline = {
  /** Its width outwards from the glyphs' edge, em (default 0.05; at most the font's reach, 0.45 × `pxRange` ÷ `size`). */
  width?: number;
  /** Its colour (default black). */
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
  /** How it's drawn (default `BLEND`): its scene pool's, so a placed decal's pool is by its font and blend. */
  blend?: TextDecalBlend;
};
