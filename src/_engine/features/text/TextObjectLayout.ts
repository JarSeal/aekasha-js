// p392 D3: a text handle's layout, on the renderer's side (TextSystem.ts' lazy chunk), so the
// handle and `createText` don't bring the layout code into an app's first download. The
// missing-glyph warning is here too: the layout stays pure. A dynamic font (p395 D2) is asked for a
// character it lacks instead, and the text waits for it: laid out again by the texts' system when
// the font grows (`takeTextsWaitingFor`), the fallback drawn meanwhile; the runtime glyphs a
// layout draws are held (GlyphHolds.ts: p395 Phase 3, only an idle glyph is evicted).
import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import { lwarn } from '../../utils/Logger';
import { getDynamicFontHandle, type FontData } from './Fonts';
import { holdLayoutGlyphs } from './GlyphHolds';
import { layoutText, prependTextPlate, type TextLayoutBuffer } from './TextLayout';
import type { TextObject } from './TextObject';
import { TEXT_EFFECT_BITS } from './TextVariants';

/** The code points warned about, by font id: once per character per font (debug env) */
const warnedMissing = new Map<string, Set<number>>();

/**
 * Warns that a font lacks a character (its fallback glyph drawn), once per character and font, in
 * the debug env: the layout's `onMissingGlyph` for texts and pools.
 * @internal
 */
export const warnMissingTextGlyph = (font: FontData, codePoint: number) => {
  if (!IS_DEBUG_ENV) return;
  let warned = warnedMissing.get(font.id);
  if (!warned) {
    warned = new Set();
    warnedMissing.set(font.id, warned);
  }
  if (warned.has(codePoint)) return;
  warned.add(codePoint);
  const hex = codePoint.toString(16).toUpperCase().padStart(4, '0');
  lwarn(
    `[Text] The font "${font.id}" has no "${String.fromCodePoint(codePoint)}" (U+${hex}): its fallback glyph is drawn. Add it to the font's charset (its *.font.json) and run \`yarn assets --only ${font.id}\` (warned once per character).`
  );
};

/** The texts that drew a fallback for a glyph their dynamic font is making, by font */
const waitingTexts = new WeakMap<FontData, Set<TextObject>>();
/** The text `layoutTextObject` is laying out: the missing glyph handler's (no closure a call) */
let layingOut: TextObject | null = null;

/**
 * A character a font lacks: a dynamic font is asked for it (the fallback drawn meanwhile; what it
 * can't make, it warns about itself), a static one warns. The layout's `onMissingGlyph` for pools
 * and debug text, whose spawns and calls don't wait for it.
 * @internal
 * @returns whether the glyph is coming
 */
export const requestMissingTextGlyph = (font: FontData, codePoint: number) => {
  const dynamic = getDynamicFontHandle(font);
  if (dynamic) return dynamic.requestGlyph(codePoint);
  warnMissingTextGlyph(font, codePoint);
  return false;
};

/** A text's character its font lacks: asked for, and the text waits for its font to grow */
const onTextMissingGlyph = (font: FontData, codePoint: number) => {
  if (!requestMissingTextGlyph(font, codePoint) || !layingOut) return;
  let waiting = waitingTexts.get(font);
  if (!waiting) waitingTexts.set(font, (waiting = new Set()));
  waiting.add(layingOut);
};

/**
 * The texts waiting for a dynamic font's glyphs, taken (a text that still lacks one waits again
 * at its next layout); undefined when none waits.
 * @internal
 */
export const takeTextsWaitingFor = (font: FontData) => {
  const waiting = waitingTexts.get(font);
  if (waiting) waitingTexts.delete(font);
  return waiting;
};

/**
 * Lays a text out into `out` (the system's shared buffer) and keeps its glyph count, line count
 * and bounds on the handle, clearing its layout bit; a text with a plate gets its plate quad as
 * the first (not counted in the text's `glyphCount`). A character its font lacks warns once
 * per character and font in the debug env; a dynamic font is asked for it, and the text waits.
 * The runtime glyphs it draws are held (`text.glyphHold`), what its last layout held given back.
 * @internal
 * @returns the quads written (the plate's included)
 */
export const layoutTextObject = (text: TextObject, out: TextLayoutBuffer) => {
  const params = text.getLayoutParams();
  layingOut = text;
  layoutText(text.font, text.text, params, out, onTextMissingGlyph);
  layingOut = null;
  text.glyphHold = holdLayoutGlyphs(text.glyphHold, text.font, out);
  text.applyLayout(out);
  if (text.effectState.bits & TEXT_EFFECT_BITS.plate) {
    prependTextPlate(out, (params.padX ?? 0) * params.size, (params.padY ?? 0) * params.size);
  }
  return out.glyphCount;
};
