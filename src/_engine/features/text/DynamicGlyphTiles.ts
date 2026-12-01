import { requestAssetsWorker, runAssetTask } from '../../kernel/assets/AssetsAPI';
import {
  AssetsProtocolType,
  type AssetsGenerateGlyphsResponse,
} from '../../kernel/assets/AssetsAPITypes';
import { generateGlyphTiles, type GlyphTileOptions, type GlyphTiles } from './GlyphTiles';
import { loadGlyfFontAsync } from './worker/AssetsSwitchGlyphs';

// A dynamic font's glyph tiles on the main thread's side (p395 D2): the assets worker's glyph
// job, or, where the worker can't run it (`AppConfig.assets.fallbackToMainThread`), the same
// code here (the subset fetched and parsed once per URL on this thread too). A lazy module: the
// dynamic glyphs' code imports it with the first dynamic font, so an app whose fonts are all
// static downloads none of it.

/**
 * Makes a dynamic font's glyph tiles from its subset, in the assets worker (the main thread
 * when the worker can't: the result is the same either way).
 * @internal
 * @param url the subset's absolute URL (the font's `dynamic.__subsetUrl`, resolved)
 * @param codePoints the characters, each once
 * @param options the font's size, range and atlas channels
 * @returns the tiles (`GlyphTiles`) and where they were made
 * @throws (rejects) when the subset can't be fetched (on either thread: not re-run) or read
 */
export const generateGlyphTilesAsync = async (
  url: string,
  codePoints: number[],
  options: GlyphTileOptions
): Promise<GlyphTiles> => {
  const { result } = await runAssetTask(
    'GLYPHS',
    async () => {
      const response = await requestAssetsWorker<AssetsGenerateGlyphsResponse>({
        type: AssetsProtocolType.GENERATE_GLYPHS,
        url,
        codePoints,
        options,
      });
      return { glyphs: response.glyphs, pixels: response.pixels, missing: response.missing };
    },
    async () => generateGlyphTiles(await loadGlyfFontAsync(url), codePoints, options)
  );
  return result;
};
