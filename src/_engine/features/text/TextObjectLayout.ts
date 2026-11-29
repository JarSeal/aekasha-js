// p392 D3: a text handle's layout, on the renderer's side (TextSystem.ts' lazy chunk), so the
// handle and `createText` don't bring the layout code into an app's first download. The
// missing-glyph warning is here too: the layout stays pure.
import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import { lwarn } from '../../utils/Logger';
import type { FontData } from './Fonts';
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

/**
 * Lays a text out into `out` (the system's shared buffer) and keeps its glyph count, line count
 * and bounds on the handle, clearing its layout bit; a text with a plate gets its plate quad as
 * the first (not counted in the text's `glyphCount`). A character its font lacks warns once
 * per character and font in the debug env.
 * @internal
 * @returns the quads written (the plate's included)
 */
export const layoutTextObject = (text: TextObject, out: TextLayoutBuffer) => {
  const params = text.getLayoutParams();
  layoutText(text.font, text.text, params, out, warnMissingTextGlyph);
  text.applyLayout(out);
  if (text.effectState.bits & TEXT_EFFECT_BITS.plate) {
    prependTextPlate(out, (params.padX ?? 0) * params.size, (params.padY ?? 0) * params.size);
  }
  return out.glyphCount;
};
