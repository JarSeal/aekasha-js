// p398 Phase 2: the material editor's Decals tab's text decal edits, without its UI: a new text
// decal, a text source's fields set on a copy of the list (a default left out of the JSON, an
// effect's object made with its first value and removed when turned off), the fonts a decal can
// name, and the characters a loaded font's atlas lacks.
import * as THREE from 'three/webgpu';
import { toThreeColor } from '../../../kernel/render/ThreeMath';
import { getAppData } from '../../../kernel/scene/AppData';
import { isControlCodePoint } from '../../text/FontCharsets';
import type { FontData } from '../../text/Fonts';
import { TEXT_DECAL_DEFAULTS } from '../TextDecalSource';
import { cloneDecals, type MaterialDecalJSON } from './_dbg__MaterialDecalEdits';

const DEFAULTS = TEXT_DECAL_DEFAULTS;

/** A colour as `#rrggbb` (the colour fields' form), `fallback` for none. */
export const toHexColor = (color: unknown, fallback: string) => {
  if (color == null) return fallback;
  return `#${new THREE.Color(toThreeColor(color as THREE.ColorRepresentation)).getHexString()}`;
};

/** The text decal fields the tab edits, each one undo key. */
export type TextDecalField =
  | 'text'
  | 'font'
  | 'align'
  | 'fit'
  | 'fontSize'
  | 'lineHeight'
  | 'letterSpacing'
  | 'textColor'
  | 'outline'
  | 'outlineWidth'
  | 'outlineColor'
  | 'wear'
  | 'wearAmount'
  | 'wearScale'
  | 'wearEdge'
  | 'wearSeed'
  | 'thickness'
  | 'paintRoughness'
  | 'paintMetalness'
  | 'stencil'
  | 'stencilWidth'
  | 'stencilSpacing'
  | 'stencilOffset'
  | 'emissive'
  | 'emissiveIntensity'
  | 'emissiveColor';

/** A text decal's source, plain and mutable. */
export type TextSourceJSON = { kind: 'TEXT'; text: string; font: string } & Record<string, unknown>;
type Fields = Record<string, unknown>;

/** A new text decal in a font: centred, 0.4 of the UV square wide, its text fitted in it. */
export const createTextDecal = (font: string, text = 'TEXT'): MaterialDecalJSON => ({
  source: { kind: 'TEXT', text, font },
  uv: { center: [0.5, 0.5], size: [0.4, 0.12] },
});

/** Sets `key` on `obj`, or deletes it when the value is its default (or none) */
const setOrDefault = (obj: Fields, key: string, value: unknown, fallback: unknown) => {
  if (value === undefined || value === null || value === fallback) delete obj[key];
  else obj[key] = value;
};

/** A colour field's value, or deleted when it's the default colour */
const setColor = (obj: Fields, key: string, value: unknown, fallback: number | null) => {
  const hex = value == null ? null : toHexColor(value, '#000000');
  const isDefault = fallback !== null && hex === toHexColor(fallback, '');
  setOrDefault(obj, key, isDefault ? null : hex, null);
};

/** An effect's object on the source, made when it has none */
const getPart = (source: TextSourceJSON, key: string) =>
  (source[key] && typeof source[key] === 'object' ? source[key] : (source[key] = {})) as Fields;

/** On: its object (`{}`, every value its default); off: none */
const setPartOn = (source: TextSourceJSON, key: string, on: unknown) => {
  if (on) getPart(source, key);
  else delete source[key];
};

/** The paint's object, removed when nothing is left in it */
const setPaint = (source: TextSourceJSON, key: string, value: unknown, fallback: unknown) => {
  const paint = getPart(source, 'paint');
  setOrDefault(paint, key, value, fallback);
  if (!Object.keys(paint).length) delete source.paint;
};

/**
 * A new copy of the list with one text decal's source field set ({@link setTextSourceField}).
 * Nothing for a decal that isn't a text decal.
 * @param fontLineHeight the font's line height, when it's loaded: a `lineHeight` equal to it is
 * left out
 */
export const setTextDecalField = (
  decals: readonly MaterialDecalJSON[],
  index: number,
  field: TextDecalField,
  value: unknown,
  fontLineHeight?: number
): MaterialDecalJSON[] => {
  const next = cloneDecals(decals);
  const source = next[index]?.source as TextSourceJSON | undefined;
  if (source?.kind === 'TEXT') setTextSourceField(source, field, value, fontLineHeight);
  return next;
};

/**
 * Sets a field of a text decal's source (a material's or a placed decal's: the fields they share),
 * in place. A value equal to its default is left out of the JSON; `lineHeight` null (or
 * `fontLineHeight`, the font's) is the font's; `outline`, `wear`, `stencil` and `emissive` take a
 * boolean (on: their object with every value its default; off: none), `thickness` null for none;
 * `emissiveColor` null is the fill's.
 * @param source a plain, mutable copy of the source
 * @param fontLineHeight the font's line height, when it's loaded: a `lineHeight` equal to it is
 * left out
 */
export const setTextSourceField = (
  source: TextSourceJSON,
  field: TextDecalField,
  value: unknown,
  fontLineHeight?: number
) => {
  const num = Number(value);
  switch (field) {
    case 'text':
    case 'font':
      source[field] = String(value);
      break;
    case 'align':
      setOrDefault(source, field, value, DEFAULTS.align);
      break;
    case 'fit':
      setOrDefault(source, field, value, DEFAULTS.fit);
      break;
    case 'fontSize':
      setOrDefault(source, field, num, DEFAULTS.fontSize);
      break;
    case 'lineHeight':
      setOrDefault(source, field, value === null ? null : num, fontLineHeight);
      break;
    case 'letterSpacing':
      setOrDefault(source, field, num, 0);
      break;
    case 'textColor':
      setColor(source, 'color', value, DEFAULTS.color);
      break;
    case 'outline':
    case 'wear':
    case 'stencil':
    case 'emissive':
      setPartOn(source, field, value);
      break;
    case 'outlineWidth':
      setOrDefault(getPart(source, 'outline'), 'width', num, DEFAULTS.outlineWidth);
      break;
    case 'outlineColor':
      setColor(getPart(source, 'outline'), 'color', value, DEFAULTS.outlineColor);
      break;
    case 'wearAmount':
      setOrDefault(getPart(source, 'wear'), 'amount', num, DEFAULTS.wearAmount);
      break;
    case 'wearScale':
      setOrDefault(getPart(source, 'wear'), 'scale', num, DEFAULTS.wearScale);
      break;
    case 'wearEdge':
      setOrDefault(getPart(source, 'wear'), 'edge', num, DEFAULTS.wearEdge);
      break;
    case 'wearSeed':
      setOrDefault(getPart(source, 'wear'), 'seed', Math.round(num), 0);
      break;
    case 'thickness':
      // 0 keeps the effect (its bit): only null turns it off
      setPaint(source, 'thickness', value === null ? null : num, undefined);
      break;
    case 'paintRoughness':
      setPaint(source, 'roughness', num, DEFAULTS.roughness);
      break;
    case 'paintMetalness':
      setPaint(source, 'metalness', num, DEFAULTS.metalness);
      break;
    case 'stencilWidth':
      setOrDefault(getPart(source, 'stencil'), 'width', num, DEFAULTS.stencilWidth);
      break;
    case 'stencilSpacing':
      setOrDefault(getPart(source, 'stencil'), 'spacing', num, DEFAULTS.stencilSpacing);
      break;
    case 'stencilOffset':
      setOrDefault(getPart(source, 'stencil'), 'offset', num, 0);
      break;
    case 'emissiveIntensity':
      setOrDefault(getPart(source, 'emissive'), 'intensity', num, DEFAULTS.emissiveIntensity);
      break;
    case 'emissiveColor':
      setColor(getPart(source, 'emissive'), 'color', value, null);
      break;
  }
};

/** A font a text decal can name: its id, whether it has an output (an atlas to load), whether the
 * current scene lists it. */
export type DecalFontEntry = { id: string; hasOutput: boolean; isInScene: boolean };

type FontDef = { id: string; __url?: string; __atlasUrl?: string };

/**
 * The fonts the app's data declares: the development data's `fonts` section (every font), else
 * the scenes' (a production-gathered build has only those), the current scene's first, then by id.
 * @param sceneId the current scene
 */
export const getDecalFonts = (sceneId: string | null): DecalFontEntry[] => {
  const json = getAppData().json as {
    fonts?: Record<string, FontDef>;
    scenes: Record<string, { fonts?: (string | FontDef)[] }>;
  };
  const toDef = (font: string | FontDef) => (typeof font === 'string' ? { id: font } : font);
  const sceneFonts = new Set(
    ((sceneId && json.scenes[sceneId]?.fonts) || []).map((font) => toDef(font).id)
  );
  const defs = new Map<string, FontDef>();
  const all = json.fonts
    ? Object.values(json.fonts)
    : Object.values(json.scenes).flatMap((scene) => (scene.fonts ?? []).map(toDef));
  for (const def of all) if (!defs.has(def.id) || def.__url) defs.set(def.id, def);
  return [...defs.values()]
    .map((def) => ({
      id: def.id,
      hasOutput: Boolean(def.__url && def.__atlasUrl),
      isInScene: sceneFonts.has(def.id),
    }))
    .sort((a, b) => Number(b.isInScene) - Number(a.isInScene) || a.id.localeCompare(b.id));
};

/**
 * The characters of a text a loaded font's atlas lacks (drawn as its fallback glyph), each once,
 * in the text's order; line breaks and other control characters aren't glyphs. A dynamic font's
 * runtime glyph counts as missing: a decal samples the atlas.
 */
export const getMissingCharacters = (
  text: string,
  font: Pick<FontData, 'glyphIndices' | 'staticGlyphCount'>
) => {
  const missing: string[] = [];
  for (const character of text) {
    const codePoint = character.codePointAt(0) as number;
    const glyph = font.glyphIndices.get(codePoint);
    if (isControlCodePoint(codePoint) || (glyph !== undefined && glyph < font.staticGlyphCount)) {
      continue;
    }
    if (!missing.includes(character)) missing.push(character);
  }
  return missing;
};
