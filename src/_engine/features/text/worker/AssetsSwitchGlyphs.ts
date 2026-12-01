/// <reference lib="webworker" />

import type {
  AssetsDownProtocol,
  AssetsGenerateGlyphsRequest,
} from '../../../kernel/assets/AssetsAPITypes';
import { fetchAsset } from '../../../kernel/assets/worker/AssetsFetch';
import { openGlyfFont, type GlyfFont } from '../GlyfReader';
import { generateGlyphTiles } from '../GlyphTiles';

/** The fonts' subsets by URL, fetched and parsed once per worker (a failed one tried again) */
const fonts = new Map<string, Promise<GlyfFont>>();

/**
 * A dynamic font's subset, fetched and opened once per URL; a failed fetch or parse is forgotten,
 * so the next request tries again.
 * @internal
 * @throws (rejects) `AssetsSourceError` when the fetch fails, the reader's error for a file that
 * isn't a TrueType font it reads
 */
export const loadGlyfFontAsync = (url: string) => {
  let font = fonts.get(url);
  if (!font) {
    font = fetchAsset(url)
      .then((response) => response.arrayBuffer())
      .then((bytes) => openGlyfFont(bytes));
    font.catch(() => fonts.delete(url));
    fonts.set(url, font);
  }
  return font;
};

// p395 D2
/**
 * The assets worker's glyph job (`AssetsWorker.ts` imports this module on the first one): the
 * font's subset (`loadGlyfFontAsync`), then `generateGlyphTiles`, the main-thread
 * fallback's code. The tiles' arrays are transferred, not copied.
 * @internal
 * @param data the request
 * @param sendMessage posts the response, with the buffers to transfer
 */
export const assetsSwitchGlyphs = async (
  data: AssetsGenerateGlyphsRequest,
  sendMessage: (message: AssetsDownProtocol, transfer?: Transferable[]) => void
) => {
  const { type, requestId, url, codePoints, options } = data;
  const font = await loadGlyfFontAsync(url);
  const { glyphs, pixels, missing } = generateGlyphTiles(font, codePoints, options);
  sendMessage({ type, requestId, glyphs, pixels, missing }, [glyphs.buffer, pixels.buffer]);
};
