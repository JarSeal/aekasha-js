import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import { toAppUrl } from '../../kernel/assets/AssetUrl';
import { getRenderer } from '../../kernel/render/Renderer';
import { lerror, lwarn } from '../../utils/Logger';
import { generateGlyphTilesAsync } from './DynamicGlyphTiles';
import {
  addFontGlyphs,
  removeFontGlyph,
  setFontKerningClasses,
  type FontKerningClassMaps,
} from './FontGrowth';
import { FONT_KERNING_FORMAT, type FontKerningFile } from './FontLayoutFormat';
import { setDynamicFontHandle, setDynamicGlyphLander, type FontData } from './Fonts';
import type { SceneFontDef } from './FontSchema';
import { createGlyphPageGpu } from './GlyphPageGpu';
import { createGlyphPages, type GlyphPages } from './GlyphPages';
import type { GlyphPlace, GlyphShelfInfo } from './GlyphShelfPacker';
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
// scene coming back reuses it. Full pages (Phase 3, D3) make room by evicting the runtime glyphs
// nothing draws, the longest idle first: the texts' layouts and the pools' spawns hold what they
// draw (GlyphHolds.ts, `useGlyphs`), and a glyph is idle at 0 users. A glyph that didn't fit
// while nothing was idle is asked for again once a glyph is.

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
  /** The code points of the request in flight (0: none) */
  inFlightCount: number;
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
  /** Each glyph's users (texts' layouts, pool slots' spawns), by glyph index */
  users: Uint32Array;
  /** The runtime glyphs nothing uses, the longest idle first: what makes room */
  idle: Set<number>;
  /** The glyphs the last landing added: idle from the next one unless a text took them (the
   * texts that waited for them lay out after the landing) */
  fresh: number[];
  /** Each placed runtime glyph's tile, by glyph index */
  tiles: Map<number, PlacedTile>;
  /** The evicted glyphs' indices, for the next glyphs */
  freeGlyphs: number[];
  /** The code points that didn't fit while nothing was idle: asked again once a glyph is */
  noRoom: Set<number>;
  evictedCount: number;
  /** The latest evicted code points, oldest first (the debug env's: the Text tab's) */
  recentEvicted: number[];
  /** `makeRoom` for this font's pages (one closure) */
  makeRoom: (tileWidth: number, tileHeight: number) => boolean;
};

/** The evicted code points the debug env keeps */
const RECENT_EVICTED = 64;

/** A runtime glyph's tile on the pages */
type PlacedTile = { place: GlyphPlace; width: number; height: number };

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
  if (state.inFlightCount || state.isBroken || state.isDisposed || !state.queue.length) return;
  if (state.kerning === 'NONE' && state.kerningUrl) void loadKerningAsync(state, state.kerningUrl);
  const codePoints = state.queue.splice(0, DYNAMIC_GLYPH_REQUEST_SIZE);
  const { font } = state;
  state.inFlightCount = codePoints.length;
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
      state.inFlightCount = 0;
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

/** Evicts an idle runtime glyph: its tile freed, its entry gone from the font's map (its index
 * for the next glyph), its code point askable again */
const evict = (state: DynamicFontState, glyph: number) => {
  const tile = state.tiles.get(glyph) as PlacedTile;
  (state.pages as GlyphPages).freeTile(tile.place, tile.width);
  state.tiles.delete(glyph);
  state.idle.delete(glyph);
  const codePoint = removeFontGlyph(state.font, glyph);
  state.asked.delete(codePoint);
  state.freeGlyphs.push(glyph);
  state.evictedCount++;
  if (IS_DEBUG_ENV) {
    state.recentEvicted.push(codePoint);
    if (state.recentEvicted.length > RECENT_EVICTED) state.recentEvicted.shift();
  }
};

/** Frees room for a tile on full pages: the longest idle glyph of its height class at least as
 * wide, else the longest idle of its class (a gap that may merge with another), else every glyph
 * of a shelf whose tiles are all idle and that's at least the class high; false when nothing is */
const makeRoom = (state: DynamicFontState, tileWidth: number, tileHeight: number) => {
  const pages = state.pages as GlyphPages;
  const height = pages.getHeightClass(tileHeight);
  let narrower = -1;
  for (const glyph of state.idle) {
    const tile = state.tiles.get(glyph) as PlacedTile;
    if (pages.getHeightClass(tile.height) !== height) continue;
    if (tile.width >= tileWidth) {
      evict(state, glyph);
      return true;
    }
    if (narrower < 0) narrower = glyph;
  }
  if (narrower >= 0) {
    evict(state, narrower);
    return true;
  }
  const idleOn = new Map<GlyphShelfInfo, number>();
  for (const glyph of state.idle) {
    const shelf = pages.getShelf((state.tiles.get(glyph) as PlacedTile).place);
    if (!shelf || shelf.height < height) continue;
    const count = (idleOn.get(shelf) ?? 0) + 1;
    idleOn.set(shelf, count);
    if (count < shelf.tiles) continue;
    for (const other of [...state.idle]) {
      if (pages.getShelf((state.tiles.get(other) as PlacedTile).place) === shelf) {
        evict(state, other);
      }
    }
    return true;
  }
  return false;
};

/** Places a batch on the pages (evicting idle glyphs when they're full) and adds it to the font;
 * whether the font grew, or null without pages yet (no renderer: the batch waits) */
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
  const { places, unplaced } = pages.addTiles(tiles, state.makeRoom);
  for (const codePoint of unplaced) {
    // Asked again once a glyph is idle
    state.asked.delete(codePoint);
    state.noRoom.add(codePoint);
    if (!state.hasWarnedFull) {
      state.hasWarnedFull = true;
      lwarn(
        `[Text] The font "${font.id}"'s dynamic pages are full (${state.maxPages}) of glyphs in use: ${toCharacter(codePoint)} and what comes after it draw the fallback until a glyph is free. Raise its dynamic.maxPages, or put the characters in its atlas's charset.`
      );
    }
  }
  const added = addFontGlyphs(
    font,
    tiles,
    places,
    pages.pageSize,
    state.classMaps,
    state.freeGlyphs
  );
  if (state.users.length < font.codePoints.length) {
    const users = new Uint32Array(font.codePoints.length);
    users.set(state.users);
    state.users = users;
  }
  for (let i = 0; i < places.length; i++) {
    const place = places[i];
    if (!place) continue;
    const at = i * GLYPH_TILE_STRIDE;
    const width = tiles.glyphs[at + 6];
    const glyph = font.glyphIndices.get(tiles.glyphs[at]);
    // Not added (the font has it already): its tile back
    if (glyph === undefined || state.tiles.has(glyph)) {
      pages.freeTile(place, width);
      continue;
    }
    state.tiles.set(glyph, { place, width, height: tiles.glyphs[at + 7] });
    state.fresh.push(glyph);
  }
  return added.length > 0;
};

/** Adds the batches that came, whole, while the frame's tiles are under `maxTiles` (the first
 * batch always); returns the fonts that grew */
const landGlyphs = (maxTiles: number): readonly FontData[] => {
  grown.length = 0;
  // The last landing's glyphs that no text took are idle now
  for (const state of states) {
    for (const glyph of state.fresh) if (!state.users[glyph]) state.idle.add(glyph);
    state.fresh.length = 0;
  }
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
    inFlightCount: 0,
    arrived: [],
    kerning: 'NONE',
    classMaps: undefined,
    isBroken: false,
    isDisposed: false,
    hasWarnedFull: false,
    users: new Uint32Array(font.codePoints.length),
    idle: new Set(),
    fresh: [],
    tiles: new Map(),
    freeGlyphs: [],
    noRoom: new Set(),
    evictedCount: 0,
    recentEvicted: [],
    makeRoom: (tileWidth, tileHeight) => makeRoom(state, tileWidth, tileHeight),
  };
  states.add(state);
  setDynamicGlyphLander(landGlyphs);
  setDynamicFontHandle(font, {
    getPages: () => getPages(state),
    requestGlyph: (codePoint) => {
      if (state.isBroken || state.isDisposed || state.hasNoPages) return false;
      if (state.failed.has(codePoint)) return false;
      if (state.noRoom.has(codePoint)) {
        if (!state.idle.size) return false;
        state.noRoom.delete(codePoint);
      }
      if (!state.asked.has(codePoint)) {
        state.asked.add(codePoint);
        state.queue.push(codePoint);
        scheduleSend(state);
      }
      return true;
    },
    useGlyphs: (glyphs, count, delta) => {
      if (state.isDisposed) return;
      const { users, idle } = state;
      for (let i = 0; i < count; i++) {
        const glyph = glyphs[i];
        const before = users[glyph];
        if (delta > 0) {
          users[glyph] = before + 1;
          if (!before) idle.delete(glyph);
        } else if (before) {
          users[glyph] = before - 1;
          if (before === 1) idle.add(glyph);
        }
      }
    },
    dispose: () => {
      state.isDisposed = true;
      states.delete(state);
      state.queue.length = 0;
      state.arrived.length = 0;
      state.idle.clear();
      state.tiles.clear();
      state.pages?.dispose();
      state.pages = null;
    },
  });
};

/**
 * A dynamic font's state as the Text tab shows it: its pages, its runtime glyphs (in use, idle,
 * just added), its requests and what didn't come.
 * @internal
 */
export type DynamicFontDebugInfo = {
  maxPages: number;
  /** The pages' array texture: null until the font's first text table makes it. */
  pages: GlyphPages['texture'] | null;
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

const getState = (font: FontData) => {
  for (const state of states) if (state.font === font) return state;
  return undefined;
};

/**
 * A dynamic font's state for the Text tab; null for a static font (or one disposed).
 * @internal
 */
export const getDynamicFontDebugInfo = (font: FontData): DynamicFontDebugInfo | null => {
  const state = getState(font);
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

/**
 * Evicts every idle runtime glyph of a dynamic font (the Text tab's button: eviction seen without
 * filling the pages); nothing a text or pool draws goes.
 * @internal
 * @returns the glyphs evicted
 */
export const evictIdleDynamicGlyphs = (font: FontData) => {
  const state = getState(font);
  if (!state?.pages) return 0;
  const idle = [...state.idle];
  for (const glyph of idle) evict(state, glyph);
  // The room is free now, with nothing idle: what didn't fit is asked again
  if (idle.length) state.noRoom.clear();
  return idle.length;
};
