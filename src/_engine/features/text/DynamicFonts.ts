import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import { toAppUrl } from '../../kernel/assets/AssetUrl';
import { getRenderer } from '../../kernel/render/Renderer';
import { lerror, lwarn } from '../../utils/Logger';
import { generateGlyphTilesAsync } from './DynamicGlyphTiles';
import { addFontGlyphs, setFontKerningClasses, type FontKerningClassMaps } from './FontGrowth';
import { FONT_KERNING_FORMAT, type FontKerningFile } from './FontLayoutFormat';
import { setDynamicFontHandle, setDynamicGlyphLander, type FontData } from './Fonts';
import type { SceneFontDef } from './FontSchema';
import { createGlyphPageGpu } from './GlyphPageGpu';
import { createGlyphPages, type GlyphPages } from './GlyphPages';
import { GLYPH_TILE_STRIDE, type GlyphTiles } from './GlyphTileFormat';

// A dynamic font's runtime side (p395 D2, Phase 2 step 5), a lazy chunk the font's load imports
// (Fonts.ts): a code point the font lacks is asked for once (`requestGlyph`, from the layout), the
// asked ones go to the assets worker's glyph job in requests of `DYNAMIC_GLYPH_REQUEST_SIZE`, one
// in flight a font (the next sent when it returns), and the tiles that came are added by the
// texts' system at the start of its frame (`landDynamicGlyphs`, at most a cap of tiles a frame:
// placing and writing 522 tiles was 3.8-5.6 ms on the PC): placed on the font's pages and written
// (GlyphPages.ts), then added to its map (FontGrowth.ts), so the texts that wanted them lay out
// again in the same frame. The pages are made by the font's first text table (it draws from them
// from then on: no material rebuilt when the first glyph comes) and freed with its atlas. The
// kerning file loads with the first request, and the first tiles wait for it, so a runtime glyph
// kerns from its first frame. The worker keeps a subset it parsed (by URL) after the font goes: a
// scene coming back reuses it.

/**
 * A page's side in pixels (at least the atlas's: page 0 holds it).
 * @internal
 */
export const DYNAMIC_GLYPH_PAGE_SIZE = 2048;

/**
 * The code points a worker request asks for at most; the cap of a frame's tiles is the texts'
 * system's.
 * @internal
 */
export const DYNAMIC_GLYPH_REQUEST_SIZE = 64;

type DynamicFontDef = NonNullable<SceneFontDef['dynamic']>;

/** A dynamic font's state */
type DynamicFontState = {
  font: FontData;
  subsetUrl: string;
  kerningUrl: string | null;
  maxPages: number;
  /** Made by the first text table's call; null before (or when it can't be) */
  pages: GlyphPages | null;
  /** The pages couldn't be made (logged): every glyph keeps the fallback */
  hasNoPages: boolean;
  /** Every code point asked for, once */
  asked: Set<number>;
  /** The code points that won't come: not in the subset, or no room */
  failed: Set<number>;
  /** Asked, not sent yet */
  queue: number[];
  isSendScheduled: boolean;
  isInFlight: boolean;
  /** The batches that came, waiting for the texts' system */
  arrived: GlyphTiles[];
  /** The kerning file: not asked, loading (the tiles wait), or settled (its classes, or none) */
  kerning: 'NONE' | 'LOADING' | 'SETTLED';
  classMaps: FontKerningClassMaps | undefined;
  /** Its subset didn't load: nothing more is asked */
  isBroken: boolean;
  isDisposed: boolean;
  /** The pages full, warned once */
  hasWarnedFull: boolean;
};

/** The live dynamic fonts, in their load order */
const states = new Set<DynamicFontState>();
/** The fonts that grew in a `landGlyphs` call: reused */
const grown: FontData[] = [];
/** The characters warned about as missing, by font id (debug env) */
const warnedMissing = new Map<string, Set<number>>();

const toCharacter = (codePoint: number) =>
  `"${String.fromCodePoint(codePoint)}" (U+${codePoint.toString(16).toUpperCase().padStart(4, '0')})`;

/** The characters a missing glyphs' warning names; the rest counted */
const MISSING_LISTED = 8;

/** Warns (debug env) that a dynamic font's subset lacks a batch's characters: one warning a
 * batch, each character once per font (a long text of another script would warn a line each) */
const warnMissing = (font: FontData, codePoints: readonly number[]) => {
  if (!IS_DEBUG_ENV || !codePoints.length) return;
  let warned = warnedMissing.get(font.id);
  if (!warned) warnedMissing.set(font.id, (warned = new Set()));
  const fresh = codePoints.filter((codePoint) => !warned.has(codePoint));
  if (!fresh.length) return;
  for (const codePoint of fresh) warned.add(codePoint);
  const listed = fresh.slice(0, MISSING_LISTED).map(toCharacter).join(', ');
  const more = fresh.length > MISSING_LISTED ? ` and ${fresh.length - MISSING_LISTED} more` : '';
  lwarn(
    `[Text] The font "${font.id}" has no glyph, in its atlas or its dynamic subset, for ${listed}${more}: the fallback is drawn.`
  );
};

/** The font's pages, made on the first call that has a renderer */
const getPages = (state: DynamicFontState) => {
  if (state.pages || state.hasNoPages || state.isDisposed) return state.pages;
  const renderer = getRenderer();
  if (!renderer) return null;
  const { font } = state;
  try {
    const channels = font.type === 'SDF' ? 1 : 4;
    const pageSize = Math.max(DYNAMIC_GLYPH_PAGE_SIZE, font.atlasWidth, font.atlasHeight);
    state.pages = createGlyphPages({
      gpu: createGlyphPageGpu(renderer, { pageSize, channels }),
      pageSize,
      channels,
      maxPages: state.maxPages,
      staticAtlas: { texture: font.atlas, width: font.atlasWidth, height: font.atlasHeight },
    });
  } catch (err) {
    state.hasNoPages = true;
    lerror(
      `[Text] The font "${font.id}"'s dynamic pages couldn't be made: it draws its atlas alone (${(err as Error).message}).`
    );
  }
  return state.pages;
};

/** The kerning file's classes, set on the font; a failure warned (the glyphs come unkerned) */
const loadKerningAsync = async (state: DynamicFontState, url: string) => {
  state.kerning = 'LOADING';
  try {
    const response = await fetch(toAppUrl(url));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const file = (await response.json()) as FontKerningFile;
    if (file.format !== FONT_KERNING_FORMAT) {
      throw new Error(
        `format ${String(file.format)}, and this engine reads ${FONT_KERNING_FORMAT}: run "yarn assets --only ${state.font.id}"`
      );
    }
    if (!state.isDisposed) state.classMaps = setFontKerningClasses(state.font, file);
  } catch (err) {
    lwarn(
      `[Text] The font "${state.font.id}"'s kerning file ("${url}") didn't load: its runtime glyphs aren't kerned (${(err as Error).message}).`
    );
  }
  state.kerning = 'SETTLED';
};

/** Sends the next request when none is in flight */
const send = (state: DynamicFontState) => {
  if (state.isInFlight || state.isBroken || state.isDisposed || !state.queue.length) return;
  if (state.kerning === 'NONE' && state.kerningUrl) void loadKerningAsync(state, state.kerningUrl);
  const codePoints = state.queue.splice(0, DYNAMIC_GLYPH_REQUEST_SIZE);
  const { font } = state;
  state.isInFlight = true;
  generateGlyphTilesAsync(state.subsetUrl, codePoints, {
    size: font.size,
    pxRange: font.pxRange,
    channels: font.type === 'SDF' ? 1 : 4,
  })
    .then(
      (tiles) => {
        if (!state.isDisposed) state.arrived.push(tiles);
      },
      (err: unknown) => {
        if (state.isDisposed) return;
        state.isBroken = true;
        state.queue.length = 0;
        lerror(
          `[Text] The font "${font.id}"'s dynamic glyphs didn't load (its subset "${state.subsetUrl}"): its texts keep the fallback for what its atlas lacks (${(err as Error).message}).`
        );
      }
    )
    .finally(() => {
      state.isInFlight = false;
      send(state);
    });
};

/** Sends after the current task (a frame's layouts ask for many: one request for them) */
const scheduleSend = (state: DynamicFontState) => {
  if (state.isSendScheduled) return;
  state.isSendScheduled = true;
  queueMicrotask(() => {
    state.isSendScheduled = false;
    send(state);
  });
};

/** The inked glyphs of a batch: what placing and writing it costs */
const countInked = (tiles: GlyphTiles) => {
  let inked = 0;
  for (let at = 0; at < tiles.glyphs.length; at += GLYPH_TILE_STRIDE) {
    if (tiles.glyphs[at + 6] > 0) inked++;
  }
  return inked;
};

/** Places a batch on the pages and adds it to the font; whether the font grew, or null without
 * pages yet (no renderer: the batch waits) */
const landBatch = (state: DynamicFontState, tiles: GlyphTiles) => {
  const { font } = state;
  for (const codePoint of tiles.missing) state.failed.add(codePoint);
  warnMissing(font, tiles.missing);
  const pages = getPages(state);
  if (!pages) {
    if (!state.hasNoPages) return null;
    for (let at = 0; at < tiles.glyphs.length; at += GLYPH_TILE_STRIDE) {
      state.failed.add(tiles.glyphs[at]);
    }
    return false;
  }
  const { places, unplaced } = pages.addTiles(tiles);
  for (const codePoint of unplaced) {
    state.failed.add(codePoint);
    if (!state.hasWarnedFull) {
      state.hasWarnedFull = true;
      lwarn(
        `[Text] The font "${font.id}"'s dynamic pages are full (${state.maxPages}): ${toCharacter(codePoint)} and what comes after it draw the fallback. Raise its dynamic.maxPages, or put the characters in its atlas's charset.`
      );
    }
  }
  return addFontGlyphs(font, tiles, places, pages.pageSize, state.classMaps).length > 0;
};

/** Adds the batches that came, whole, while the frame's tiles are under `maxTiles` (the first
 * batch always); returns the fonts that grew */
const landGlyphs = (maxTiles: number): readonly FontData[] => {
  grown.length = 0;
  let landed = 0;
  for (const state of states) {
    // The first tiles wait for the kerning file
    while (state.arrived.length && state.kerning !== 'LOADING') {
      const tiles = state.arrived[0];
      const inked = countInked(tiles);
      if (landed > 0 && landed + inked > maxTiles) return grown;
      const hasGrown = landBatch(state, tiles);
      // No renderer yet: the batch waits
      if (hasGrown === null) break;
      state.arrived.shift();
      landed += inked;
      if (hasGrown && !grown.includes(state.font)) grown.push(state.font);
    }
  }
  return grown;
};

/**
 * A dynamic font's runtime side, made at its load (Fonts.ts) and set as its handle: nothing is
 * downloaded or made until a text asks for a glyph or makes its first table.
 * @internal
 */
export const createDynamicFont = (font: FontData, def: DynamicFontDef) => {
  const state: DynamicFontState = {
    font,
    subsetUrl: toAppUrl(def.__subsetUrl as string),
    kerningUrl: def.__kerningUrl ?? null,
    maxPages: def.maxPages,
    pages: null,
    hasNoPages: false,
    asked: new Set(),
    failed: new Set(),
    queue: [],
    isSendScheduled: false,
    isInFlight: false,
    arrived: [],
    kerning: 'NONE',
    classMaps: undefined,
    isBroken: false,
    isDisposed: false,
    hasWarnedFull: false,
  };
  states.add(state);
  setDynamicGlyphLander(landGlyphs);
  setDynamicFontHandle(font, {
    getPages: () => getPages(state),
    requestGlyph: (codePoint) => {
      if (state.isBroken || state.isDisposed || state.hasNoPages) return false;
      if (state.failed.has(codePoint)) return false;
      if (!state.asked.has(codePoint)) {
        state.asked.add(codePoint);
        state.queue.push(codePoint);
        scheduleSend(state);
      }
      return true;
    },
    dispose: () => {
      state.isDisposed = true;
      states.delete(state);
      state.queue.length = 0;
      state.arrived.length = 0;
      state.pages?.dispose();
      state.pages = null;
    },
  });
};
