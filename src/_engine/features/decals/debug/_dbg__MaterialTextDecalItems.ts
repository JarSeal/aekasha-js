// p398 Phase 2: a text decal's fields in the material editor's Decals tab: its source (the text,
// the font, the layout) and its effects (outline, wear, paint, stencil, glow), each effect a
// switch and its values. The tab's decal folder holds them; their writes go through
// `setTextDecalField` and the tab's edit.
import type { DebuggerPaneItem } from '../../../debug/DebuggerGUI';
import { getNoteItem } from '../../../debug/_dbg__DebugWindowGrid';
import { getFont } from '../../text/Fonts';
import { TEXT_ALIGNS, type TextAlign } from '../../text/TextTypes';
import { TEXT_DECAL_DEFAULTS, TEXT_DECAL_FITS, type TextDecalFit } from '../TextDecalSource';
import type { MaterialDecalJSON } from './_dbg__MaterialDecalEdits';
import {
  getMissingCharacters,
  toHexColor,
  type DecalFontEntry,
  type TextDecalField,
} from './_dbg__MaterialTextDecalEdits';

const DEFAULTS = TEXT_DECAL_DEFAULTS;

/** A text decal's fields' values, read from its source before every build and refresh. */
export type TextDecalTarget = {
  text: string;
  font: string;
  align: TextAlign;
  fit: TextDecalFit;
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  textColor: string;
  outline: boolean;
  outlineWidth: number;
  outlineColor: string;
  wear: boolean;
  wearAmount: number;
  wearScale: number;
  wearEdge: number;
  wearSeed: number;
  thickness: boolean;
  thicknessValue: number;
  paintRoughness: number;
  paintMetalness: number;
  stencil: boolean;
  stencilWidth: number;
  stencilSpacing: number;
  stencilOffset: number;
  emissive: boolean;
  emissiveIntensity: number;
  emissiveColor: string;
};

/** A font's line height when it's loaded, else a common one (the field's value until it is). */
export const getFontLineHeight = (font: string) => getFont(font)?.metrics.lineHeight ?? 1.2;

type Part = Record<string, unknown> | null | undefined;
const num = (part: Part, key: string, fallback: number) =>
  typeof part?.[key] === 'number' ? (part[key] as number) : fallback;

/** A new target, its values the defaults. */
export const createTextDecalTarget = (): TextDecalTarget => ({
  text: '',
  font: '',
  align: DEFAULTS.align,
  fit: DEFAULTS.fit,
  fontSize: DEFAULTS.fontSize,
  lineHeight: 1.2,
  letterSpacing: 0,
  textColor: '#ffffff',
  outline: false,
  outlineWidth: DEFAULTS.outlineWidth,
  outlineColor: '#000000',
  wear: false,
  wearAmount: DEFAULTS.wearAmount,
  wearScale: DEFAULTS.wearScale,
  wearEdge: DEFAULTS.wearEdge,
  wearSeed: 0,
  thickness: false,
  thicknessValue: 0.5,
  paintRoughness: DEFAULTS.roughness,
  paintMetalness: DEFAULTS.metalness,
  stencil: false,
  stencilWidth: DEFAULTS.stencilWidth,
  stencilSpacing: DEFAULTS.stencilSpacing,
  stencilOffset: 0,
  emissive: false,
  emissiveIntensity: DEFAULTS.emissiveIntensity,
  emissiveColor: '#ffffff',
});

/** Reads a text decal's source into its target (an effect turned off keeps its last values). */
export const fillTextDecalTarget = (target: TextDecalTarget, decal: MaterialDecalJSON) => {
  const source = decal.source as Record<string, unknown>;
  if (source.kind !== 'TEXT') return;
  const outline = source.outline as Part;
  const wear = source.wear as Part;
  const paint = source.paint as Part;
  const stencil = source.stencil as Part;
  const emissive = source.emissive as Part;
  target.text = String(source.text ?? '');
  target.font = String(source.font ?? '');
  target.align = (source.align as TextAlign) ?? DEFAULTS.align;
  target.fit = (source.fit as TextDecalFit) ?? DEFAULTS.fit;
  target.fontSize = num(source, 'fontSize', DEFAULTS.fontSize);
  target.lineHeight = num(source, 'lineHeight', getFontLineHeight(target.font));
  target.letterSpacing = num(source, 'letterSpacing', 0);
  target.textColor = toHexColor(source.color, '#ffffff');
  target.outline = Boolean(outline);
  if (outline) {
    target.outlineWidth = num(outline, 'width', DEFAULTS.outlineWidth);
    target.outlineColor = toHexColor(outline.color, '#000000');
  }
  target.wear = Boolean(wear);
  if (wear) {
    target.wearAmount = num(wear, 'amount', DEFAULTS.wearAmount);
    target.wearScale = num(wear, 'scale', DEFAULTS.wearScale);
    target.wearEdge = num(wear, 'edge', DEFAULTS.wearEdge);
    target.wearSeed = num(wear, 'seed', 0);
  }
  target.thickness = typeof paint?.thickness === 'number';
  if (target.thickness) target.thicknessValue = paint?.thickness as number;
  target.paintRoughness = num(paint, 'roughness', DEFAULTS.roughness);
  target.paintMetalness = num(paint, 'metalness', DEFAULTS.metalness);
  target.stencil = Boolean(stencil);
  if (stencil) {
    target.stencilWidth = num(stencil, 'width', DEFAULTS.stencilWidth);
    target.stencilSpacing = num(stencil, 'spacing', DEFAULTS.stencilSpacing);
    target.stencilOffset = num(stencil, 'offset', 0);
  }
  target.emissive = Boolean(emissive);
  // Its colour by default the fill's
  target.emissiveColor = toHexColor(emissive?.color, target.textColor);
  if (emissive) target.emissiveIntensity = num(emissive, 'intensity', DEFAULTS.emissiveIntensity);
};

/** The note under the text: the font not loaded, or the characters its atlas lacks. */
const getCharactersNote = (target: TextDecalTarget, opts: TextDecalItemsOpts) => {
  const font = getFont(target.font);
  if (!font) return `The font "${target.font}" isn't loaded (${opts.loadsFont}).`;
  const missing = getMissingCharacters(target.text, font);
  if (!missing.length) return '';
  const list = missing
    .slice(0, 12)
    .map((c) => `"${c}"`)
    .join(' ');
  return `Not in ${font.id}'s atlas, drawn as its fallback glyph: ${list}${missing.length > 12 ? ' …' : ''}. Save the scene, then run yarn assets --only ${font.id} (a font that collects its scenes' characters gets them; else add them to its charset).`;
};

/** Where the items differ between a material's decal and a placed one. */
export type TextDecalItemsOpts = {
  /** The effects folder's id (its open state's key). */
  folderId: string;
  /** The font size's unit: `UV/em` (a material's decal), `m/em` (a placed one). */
  fontSizeUnit: string;
  /** What loads a font that isn't loaded, for the note under the text. */
  loadsFont: string;
};

/** What the items write through: a field's value, with the gesture's end */
export type TextDecalEdit = (field: TextDecalField, value: unknown, last: boolean) => void;

const OFF = null;

/** The source's fields: the text, its font and its layout. */
const getSourceItems = (
  target: TextDecalTarget,
  base: TextDecalTarget | null,
  fonts: () => DecalFontEntry[],
  edit: TextDecalEdit,
  opts: TextDecalItemsOpts
): DebuggerPaneItem[] => {
  const field = (key: keyof TextDecalTarget & TextDecalField, label: string) => ({
    target,
    key,
    label,
    ...(base ? { default: base[key] } : {}),
    onChange: (value: unknown, e: { last: boolean }) => edit(key, value, e.last),
  });
  return [
    { ...field('text', 'Text'), multiline: true, rows: 2, live: true },
    getNoteItem(() => getCharactersNote(target, opts)),
    {
      ...field('font', 'Font'),
      searchable: true,
      options: () =>
        fonts().map(({ id, hasOutput, isInScene }) => ({
          text: `${id}${isInScene ? '' : ' (not in this scene)'}${hasOutput ? '' : ' (no output: yarn assets)'}`,
          value: id,
        })),
    },
    {
      ...field('align', 'Align'),
      kind: 'segmented',
      options: TEXT_ALIGNS.map((align) => ({ label: align.toLowerCase(), value: align })),
    },
    {
      ...field('fit', 'Fit'),
      kind: 'segmented',
      hint: 'Contain: the whole text in the rect. Width: across its width. None: at the font size.',
      options: TEXT_DECAL_FITS.map((fit) => ({ label: fit.toLowerCase(), value: fit })),
    },
    {
      ...field('fontSize', 'Font size'),
      unit: opts.fontSizeUnit,
      // Each min on its step's grid: the kit snaps a typed value to `min + k × step`
      min: 0.005,
      step: 0.005,
      precision: 3,
      hidden: () => target.fit !== 'NONE',
    },
    { ...field('lineHeight', 'Line height'), unit: 'em', min: 0.1, step: 0.01, precision: 3 },
    { ...field('letterSpacing', 'Letter spacing'), unit: 'em', step: 0.005, precision: 3 },
    { ...field('textColor', 'Text colour') },
  ];
};

/** An effect's switch and its values (hidden while it's off). */
const getEffectItems = (
  target: TextDecalTarget,
  base: TextDecalTarget | null,
  edit: TextDecalEdit
): DebuggerPaneItem[] => {
  const field = <K extends keyof TextDecalTarget>(
    key: K,
    label: string,
    write: TextDecalField,
    isOn?: () => boolean
  ) => ({
    target,
    key,
    label,
    ...(base ? { default: base[key] } : {}),
    ...(isOn ? { hidden: () => !isOn() } : {}),
    onChange: (value: unknown, e: { last: boolean }) => edit(write, value, e.last),
  });
  const toggle = (key: 'outline' | 'wear' | 'stencil' | 'emissive', label: string) => ({
    ...field(key, label, key),
    kind: 'switch' as const,
  });
  const outline = () => target.outline;
  const wear = () => target.wear;
  const stencil = () => target.stencil;
  const emissive = () => target.emissive;
  return [
    toggle('outline', 'Outline'),
    {
      ...field('outlineWidth', 'Width', 'outlineWidth', outline),
      unit: 'em',
      min: 0,
      max: 0.5,
      step: 0.005,
      precision: 3,
    },
    { ...field('outlineColor', 'Colour', 'outlineColor', outline) },
    toggle('wear', 'Wear'),
    { ...field('wearAmount', 'Amount', 'wearAmount', wear), min: 0, max: 1, step: 0.01 },
    {
      ...field('wearScale', 'Scale', 'wearScale', wear),
      unit: '/em',
      min: 0.5,
      max: 40,
      step: 0.5,
    },
    { ...field('wearEdge', 'Edge', 'wearEdge', wear), min: 0, max: 1, step: 0.01 },
    { ...field('wearSeed', 'Seed', 'wearSeed', wear), step: 1, precision: 0 },
    {
      ...field('thickness', 'Raised paint', 'thickness'),
      kind: 'switch',
      hint: 'A bevel at the glyphs’ edges, lit by a normal from the distance field (the decal’s normal strength scales it).',
      onChange: (value: unknown) => edit('thickness', value ? target.thicknessValue : OFF, true),
    },
    {
      ...field('thicknessValue', 'Thickness', 'thickness', () => target.thickness),
      hint: 'The bevel’s slope: 0 flat, 1 at 45°.',
      min: 0,
      max: 3,
      step: 0.01,
    },
    {
      ...field('paintRoughness', 'Paint roughness', 'paintRoughness'),
      min: 0,
      max: 1,
      step: 0.01,
    },
    {
      ...field('paintMetalness', 'Paint metalness', 'paintMetalness'),
      min: 0,
      max: 1,
      step: 0.01,
    },
    toggle('stencil', 'Stencil'),
    {
      ...field('stencilWidth', 'Gap', 'stencilWidth', stencil),
      unit: 'em',
      min: 0.005,
      step: 0.005,
      precision: 3,
    },
    {
      ...field('stencilSpacing', 'Spacing', 'stencilSpacing', stencil),
      unit: 'em',
      min: 0.01,
      step: 0.01,
      precision: 3,
    },
    {
      ...field('stencilOffset', 'Offset', 'stencilOffset', stencil),
      unit: 'em',
      step: 0.01,
      precision: 3,
    },
    toggle('emissive', 'Glow'),
    {
      ...field('emissiveIntensity', 'Intensity', 'emissiveIntensity', emissive),
      min: 0,
      max: 10,
      step: 0.05,
    },
    { ...field('emissiveColor', 'Colour', 'emissiveColor', emissive) },
  ];
};

/**
 * A text decal's items: its source's fields (the decal's folder, where an atlas decal's atlas and
 * cell are) and its effects (a folder of their own, closed by default).
 * @returns the source's items and the effects' folder
 */
export const getTextDecalItems = (
  index: number,
  target: TextDecalTarget,
  base: TextDecalTarget | null,
  fonts: () => DecalFontEntry[],
  edit: TextDecalEdit,
  opts: TextDecalItemsOpts = {
    folderId: `decals/${index}/effects`,
    fontSizeUnit: 'UV/em',
    loadsFont: 'the copy loads it',
  }
): { source: DebuggerPaneItem[]; effects: DebuggerPaneItem } => ({
  source: getSourceItems(target, base, fonts, edit, opts),
  effects: {
    type: 'folder',
    id: opts.folderId,
    title: 'Text effects',
    expanded: false,
    content: getEffectItems(target, base, edit),
  },
});
