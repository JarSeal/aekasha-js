// A text decal source's resolution (p397), shared by the projected text decals (`TextDecals.ts`)
// and the material text decals (`MaterialTextDecals.ts`): the defaults, the checks (each a throw
// naming the field), the text laid out in em by the font's layout, and the paint: its colours,
// its outline's width in field units and its effects' values.
import * as THREE from 'three/webgpu';
import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import { toThreeColor } from '../../kernel/render/ThreeMath';
import { lwarn } from '../../utils/Logger';
import type { FontData } from '../text/Fonts';
import { getTextEffectReach } from '../text/TextEffectLayout';
import { layoutText, TextLayoutBuffer } from '../text/TextLayout';
import { TEXT_ALIGNS, type TextAlign } from '../text/TextTypes';
import type { TextDecalGlyphs } from './TextDecalLayout';
import {
  getTextDecalBevelEm,
  getTextDecalSourceEffects,
  type TextDecalEffectValues,
} from './TextDecalRow';
import {
  TEXT_DECAL_FITS,
  type TextDecalBlend,
  type TextDecalFit,
  type TextDecalSource,
} from './TextDecalSource';

/**
 * A text decal source's defaults, and a text decal pool's.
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
const DEFAULTS = TEXT_DECAL_DEFAULTS;

/** The source's fields both decal kinds read: a material decal's has no `blend` */
type TextSource = Omit<TextDecalSource, 'blend'>;

/** The layout every resolve lays out into */
const layout = new TextLayoutBuffer();
/** Debug: the characters a font lacks and the fonts whose outline was clamped, each warned once */
const warnedGlyphs = new Set<string>();
const warnedReach = new Set<string>();

/**
 * A choice that isn't one of `values`, as a throw naming them.
 * @internal
 */
export const checkTextDecalChoice = <T extends string>(
  name: string,
  value: T | undefined,
  values: readonly T[],
  where: string
) => {
  if (value !== undefined && !values.includes(value)) {
    throw new Error(`${where}: a text decal's ${name} is "${value}": use ${values.join(', ')}.`);
  }
};

/** A finite number in `min`..`max` (`above` excludes `min`), else a throw */
const checkNumber = (
  name: string,
  value: number | undefined,
  fallback: number,
  where: string,
  min: number,
  max = Infinity,
  above = false
) => {
  if (value === undefined) return fallback;
  const isValid = Number.isFinite(value) && (above ? value > min : value >= min) && value <= max;
  if (!isValid) {
    const range =
      min === -Infinity
        ? 'a finite number'
        : max === Infinity
          ? `${above ? 'more than' : 'at least'} ${min}`
          : `${min} to ${max}`;
    throw new Error(`${where}: a text decal's ${name} is ${value}: use ${range}.`);
  }
  return value;
};

/** The effects' values: defaults filled in, each checked (a throw naming it) */
const resolveEffectValues = (
  font: FontData,
  source: TextSource,
  fill: THREE.Color,
  where: string
): TextDecalEffectValues => {
  const { wear, paint, stencil, emissive } = source;
  const seed = wear?.seed ?? 0;
  if (!Number.isInteger(seed)) {
    throw new Error(`${where}: a text decal's wear.seed is ${seed}: use an integer.`);
  }
  const stencilWidth = checkNumber(
    'stencil.width',
    stencil?.width,
    DEFAULTS.stencilWidth,
    where,
    0
  );
  const stencilSpacing = checkNumber(
    'stencil.spacing',
    stencil?.spacing,
    DEFAULTS.stencilSpacing,
    where,
    0,
    Infinity,
    true
  );
  if (stencil && stencilWidth >= stencilSpacing) {
    throw new Error(
      `${where}: a text decal's stencil gap of ${stencilWidth} em isn't narrower than its spacing, ${stencilSpacing} em: nothing would be painted.`
    );
  }
  const thickness = checkNumber('paint.thickness', paint?.thickness, 0, where, 0);
  return {
    roughness: checkNumber('paint.roughness', paint?.roughness, DEFAULTS.roughness, where, 0, 1),
    metalness: checkNumber('paint.metalness', paint?.metalness, DEFAULTS.metalness, where, 0, 1),
    paintHeight: thickness * getTextDecalBevelEm(getTextEffectReach(font)),
    wearAmount: checkNumber('wear.amount', wear?.amount, DEFAULTS.wearAmount, where, 0, 1),
    wearScale: checkNumber('wear.scale', wear?.scale, DEFAULTS.wearScale, where, 0, Infinity, true),
    wearEdge: checkNumber('wear.edge', wear?.edge, DEFAULTS.wearEdge, where, 0, 1),
    wearSeed: seed,
    stencilWidth,
    stencilSpacing,
    stencilOffset: checkNumber('stencil.offset', stencil?.offset, 0, where, -Infinity),
    emissive: emissive?.color !== undefined ? new THREE.Color(toThreeColor(emissive.color)) : fill,
    emissiveIntensity: checkNumber(
      'emissive.intensity',
      emissive?.intensity,
      DEFAULTS.emissiveIntensity,
      where,
      0
    ),
  };
};

const warnMissingGlyph = (font: FontData, codePoint: number) => {
  if (!IS_DEBUG_ENV) return;
  const key = `${font.id}/${codePoint}`;
  if (warnedGlyphs.has(key)) return;
  warnedGlyphs.add(key);
  lwarn(
    `A text decal's font "${font.id}" has no glyph for "${String.fromCodePoint(codePoint)}" (U+${codePoint.toString(16).toUpperCase()}): its fallback is drawn (add it to the font's charset and run "yarn assets --only ${font.id}").`
  );
};

/** The outline's width in distance units: em clamped to the font's reach (warned once a font) */
const getOutlineWidth = (font: FontData, source: TextSource, where: string) => {
  const { outline } = source;
  if (!outline) return 0;
  const width = outline.width ?? DEFAULTS.outlineWidth;
  if (!(width >= 0)) {
    throw new Error(`${where}: a text decal's outline width is ${width}: use 0 or more (em).`);
  }
  const reach = getTextEffectReach(font);
  if (width > reach && IS_DEBUG_ENV && !warnedReach.has(font.id)) {
    warnedReach.add(font.id);
    lwarn(
      `${where}: a text decal's outline of ${width} em is past the font "${font.id}"'s reach, ${reach.toFixed(3)} em: drawn at it (a font with a larger pxRange reaches further).`
    );
  }
  return (Math.min(width, reach) * font.size) / font.pxRange;
};

/**
 * A source's text, fit, alignment and size, checked: its fit and alignment with their defaults,
 * its `fontSize` over 0.
 * @internal
 * @param unit `fontSize`'s unit per em, for the message (a projected decal's metres, a material
 * decal's UV units)
 */
export const checkTextDecalSource = (source: TextSource, where: string, unit = 'metres') => {
  if (typeof source.text !== 'string') {
    throw new Error(`${where}: a text decal's text is ${String(source.text)}: give a string.`);
  }
  checkTextDecalChoice('fit', source.fit, TEXT_DECAL_FITS, where);
  checkTextDecalChoice('align', source.align, TEXT_ALIGNS, where);
  const fontSize = source.fontSize ?? DEFAULTS.fontSize;
  if (!(fontSize > 0) || !Number.isFinite(fontSize)) {
    throw new Error(`${where}: a text decal's fontSize is ${fontSize}: use ${unit} over 0.`);
  }
  return {
    fit: source.fit ?? DEFAULTS.fit,
    align: source.align ?? DEFAULTS.align,
    fontSize,
  };
};

/**
 * A source's text laid out in em by the font's layout (its own copy of the glyphs: the next
 * layout reuses the buffer); a character the font lacks is drawn as its fallback, warned once per
 * font and character in the debug env.
 * @internal
 */
export const layoutTextDecalGlyphs = (
  font: FontData,
  source: TextSource,
  align: TextAlign
): TextDecalGlyphs => {
  layoutText(
    font,
    source.text,
    {
      size: 1,
      maxWidth: Infinity,
      lineHeight: source.lineHeight ?? font.metrics.lineHeight,
      letterSpacing: source.letterSpacing ?? 0,
      align,
      anchor: 'MIDDLE_CENTER',
    },
    layout,
    warnMissingGlyph
  );
  const count = layout.glyphCount;
  return {
    count,
    planeRects: layout.planeRects.slice(0, count * 4),
    atlasRects: layout.atlasRects.slice(0, count * 4),
    minX: layout.minX,
    minY: layout.minY,
    maxX: layout.maxX,
    maxY: layout.maxY,
  };
};

/**
 * A text decal's paint: its fill's and outline's linear colours, the outline's width in the
 * atlas's distance units (0: none), and its effects (`TEXT_DECAL_EFFECT_BITS`) with their values.
 * @internal
 */
export type TextDecalPaintValues = {
  fill: THREE.Color;
  outline: THREE.Color;
  outlineWidth: number;
  effects: number;
  effectValues: TextDecalEffectValues;
};

/**
 * A source's paint (`TextDecalPaintValues`), each value checked (a throw naming the field).
 * @internal
 */
export const resolveTextDecalPaint = (
  font: FontData,
  source: TextSource,
  where: string
): TextDecalPaintValues => {
  const fill = new THREE.Color(toThreeColor(source.color ?? DEFAULTS.color));
  return {
    fill,
    outline: new THREE.Color(toThreeColor(source.outline?.color ?? DEFAULTS.outlineColor)),
    outlineWidth: getOutlineWidth(font, source, where),
    effects: getTextDecalSourceEffects(source),
    effectValues: resolveEffectValues(font, source, fill, where),
  };
};
