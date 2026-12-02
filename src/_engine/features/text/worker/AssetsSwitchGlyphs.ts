/// <reference lib="webworker" />

import type {
  AssetsDownProtocol,
  AssetsGenerateGlyphsRequest,
} from '../../../kernel/assets/AssetsAPITypes';
import { fetchAsset } from '../../../kernel/assets/worker/AssetsFetch';
import { openGlyfFont, type GlyfFont } from '../GlyfReader';
import type { GlyphTileOptions } from '../GlyphTileFormat';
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

/**
 * A dynamic font's glyph tiles from its subset (`loadGlyfFontAsync`, then `generateGlyphTiles`):
 * the job's work, and the main-thread fallback's (`DynamicGlyphTiles.ts` imports this module
 * only then, so a dynamic font's first download holds none of the generator).
 * @internal
 * @param url the subset's absolute URL
 * @param codePoints the characters, each once
 * @param options the font's size, range and atlas channels
 */
export const generateSubsetGlyphTilesAsync = async (
  url: string,
  codePoints: number[],
  options: GlyphTileOptions
) => generateGlyphTiles(await loadGlyfFontAsync(url), codePoints, options);

// p395 D2
/**
 * The assets worker's glyph job (`AssetsWorker.ts` imports this module on the first one):
 * `generateSubsetGlyphTilesAsync`, the tiles' arrays transferred, not copied.
 * @internal
 * @param data the request
 * @param sendMessage posts the response, with the buffers to transfer
 */
export const assetsSwitchGlyphs = async (
  data: AssetsGenerateGlyphsRequest,
  sendMessage: (message: AssetsDownProtocol, transfer?: Transferable[]) => void
) => {
  const { type, requestId, url, codePoints, options } = data;
  const { glyphs, pixels, missing } = await generateSubsetGlyphTilesAsync(url, codePoints, options);
  sendMessage({ type, requestId, glyphs, pixels, missing }, [glyphs.buffer, pixels.buffer]);
};
