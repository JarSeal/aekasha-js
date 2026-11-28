// p392 D3: a text handle's layout, on the renderer's side (TextSystem.ts' lazy chunk), so the
// handle and `createText` don't bring the layout code into an app's first download. The
// missing-glyph warning is here too: the layout stays pure.
import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import { lwarn } from '../../utils/Logger';
import type { FontData } from './Fonts';
import { layoutText, type TextLayoutBuffer } from './TextLayout';
import type { TextObject } from './TextObject';

/** The code points warned about, by font id: once per character per font (debug env) */
const warnedMissing = new Map<string, Set<number>>();

const warnMissingGlyph = (font: FontData, codePoint: number) => {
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
 * and bounds on the handle, clearing its layout bit. A character its font lacks warns once per
 * character and font in the debug env.
 * @internal
 * @returns the glyphs written
 */
export const layoutTextObject = (text: TextObject, out: TextLayoutBuffer) => {
  layoutText(text.font, text.text, text.getLayoutParams(), out, warnMissingGlyph);
  text.applyLayout(out);
  return out.glyphCount;
};
