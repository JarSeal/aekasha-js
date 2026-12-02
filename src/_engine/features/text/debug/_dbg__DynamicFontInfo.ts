// p395 Phase 3: a dynamic font's state as the Text tab shows it, read from DynamicFonts.ts' state
// (`getDynamicFontState`). Its own module, not an export of DynamicFonts.ts: that module is loaded
// by an `import()`, whose namespace keeps every export in the production chunk.
import type * as THREE from 'three/webgpu';
import { getDynamicFontState } from '../DynamicFonts';
import type { FontData } from '../Fonts';
import { GLYPH_TILE_STRIDE } from '../GlyphTileFormat';

/**
 * A dynamic font's state as the Text tab shows it: its pages, its runtime glyphs (in use, idle,
 * just added), its requests and what didn't come.
 * @internal
 */
export type DynamicFontDebugInfo = {
  maxPages: number;
  /** The pages' array texture: null until the font's first text table makes it. */
  pages: THREE.DataArrayTexture | null;
  pageCount: number;
  pageSize: number;
  /** The runtime glyphs in the font's map (an evicted one's index left out). */
  runtimeGlyphs: number;
  /** The inked ones' tiles on the pages: in use, idle and added by the last landing. */
  onPages: number;
  inUse: number;
  idle: number;
  fresh: number;
  /** Asked for, not sent yet. */
  queued: readonly number[];
  inFlight: number;
  /** The glyphs that came, waiting for the texts' system to add them. */
  arrived: number;
  /** The code points that won't come: not in the subset (or no pages). */
  failed: readonly number[];
  /** The code points that didn't fit while nothing was idle. */
  noRoom: readonly number[];
  evictedCount: number;
  /** The latest evicted code points (the debug env keeps 64), oldest first. */
  recentEvicted: readonly number[];
  kerning: 'NO_FILE' | 'NOT_LOADED' | 'LOADING' | 'LOADED' | 'FAILED';
  subsetUrl: string;
  /** Its subset didn't load: nothing more is asked. */
  isBroken: boolean;
};

/**
 * A dynamic font's state for the Text tab; null for a static font (or one disposed).
 * @internal
 */
export const getDynamicFontDebugInfo = (font: FontData): DynamicFontDebugInfo | null => {
  const state = getDynamicFontState(font);
  if (!state) return null;
  let inUse = 0;
  for (const glyph of state.tiles.keys()) if (state.users[glyph]) inUse++;
  let arrived = 0;
  for (const tiles of state.arrived) arrived += tiles.glyphs.length / GLYPH_TILE_STRIDE;
  const { kerning, kerningUrl } = state;
  return {
    maxPages: state.maxPages,
    pages: state.pages?.texture ?? null,
    pageCount: state.pages?.pageCount ?? 0,
    pageSize: state.pages?.pageSize ?? 0,
    runtimeGlyphs: font.glyphCount - font.staticGlyphCount - state.freeGlyphs.length,
    onPages: state.tiles.size,
    inUse,
    idle: state.idle.size,
    fresh: state.fresh.filter((glyph) => !state.users[glyph]).length,
    queued: [...state.queue],
    inFlight: state.inFlightCount,
    arrived,
    failed: [...state.failed],
    noRoom: [...state.noRoom],
    evictedCount: state.evictedCount,
    recentEvicted: [...state.recentEvicted],
    kerning: !kerningUrl
      ? 'NO_FILE'
      : kerning === 'NONE'
        ? 'NOT_LOADED'
        : kerning === 'LOADING'
          ? 'LOADING'
          : state.classMaps
            ? 'LOADED'
            : 'FAILED',
    subsetUrl: state.subsetUrl,
    isBroken: state.isBroken,
  };
};
