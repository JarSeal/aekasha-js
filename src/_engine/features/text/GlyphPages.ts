import type * as THREE from 'three/webgpu';
import type { GlyphPageGpu } from './GlyphPageGpu';
import {
  createGlyphShelfPacker,
  getGlyphRuns,
  type GlyphPlace,
  type GlyphShelfInfo,
} from './GlyphShelfPacker';
import { GLYPH_TILE_STRIDE, type GlyphTiles } from './GlyphTileFormat';

// A dynamic font's pages (p395 D2, Phase 2 step 4): an array texture of `pageSize`² pages, page 0
// the static atlas in its corner, the runtime's glyph tiles packed in shelves
// (`GlyphShelfPacker.ts`) and written a run at a time (`GlyphPageGpu.ts`). Decided by measuring
// (the plan's Phase 2 step 4): shelf runs without a CPU copy against a skyline packer's band from
// the page's 16 MB copy (50 tiles: 0.38 against 0.68 ms of work on WebGPU, 0.21 against 0.36 on
// WebGL2, on the PC), and an array texture grown by a layer at a time (each growth a GPU copy of
// the pages so far, 0.2 ms of work) against a texture a page, whose text would split over
// batches. A growth gives the texture's users the new one (`onTexture`). A run's write covers its
// tiles' padding right and below too (Phase 3): a tile placed where an evicted one was gets its
// whole slot cleared, so a bilinear tap at its edge never reads the old tile's pixels.

/**
 * The space right of and below each tile, so a bilinear tap at a tile's edge never reads a
 * neighbour (the encoder's default `atlas.padding`).
 * @internal
 */
export const GLYPH_PAGE_PADDING = 2;

/** The shelves' height classes in pixels: 8 holds 3.5 % fewer tiles than a skyline packer at
 * 48 px, 16 about 6 % fewer for 4 runs a 50-glyph batch instead of 6 */
const HEIGHT_STEP = 8;

/**
 * A dynamic font's pages: `addTiles` places and writes a batch, `texture` is the current array
 * texture (it changes when the pages grow: `onTexture`), `dispose` frees it.
 * @internal
 */
export type GlyphPages = {
  readonly texture: THREE.DataArrayTexture;
  readonly pageSize: number;
  readonly pageCount: number;
  /**
   * Places a batch's inked tiles and writes them, growing the texture first when they need a
   * page more. A tile that doesn't fit once `maxPages` are full calls `makeRoom` (which frees
   * tiles: true when it freed one) until it fits or `makeRoom` gives up. Returns each glyph's
   * place in the batch's order: null for a glyph without ink, and for one that didn't fit
   * (listed in `unplaced` by code point).
   */
  addTiles(
    tiles: GlyphTiles,
    makeRoom?: (tileWidth: number, tileHeight: number) => boolean
  ): { places: (GlyphPlace | null)[]; unplaced: number[] };
  /** Gives a placed tile's space back (an evicted glyph's); its pixels stay until a tile is
   * placed there. */
  freeTile(place: GlyphPlace, tileWidth: number): void;
  /** The shelves' height class a tile of `tileHeight` goes in (pixels). */
  getHeightClass(tileHeight: number): number;
  /** The shelf a placed tile is on: its rows and tiles (the same object for its every tile). */
  getShelf(place: GlyphPlace): GlyphShelfInfo | undefined;
  /** Calls `listener` with the new texture after each growth; returns its remover. */
  onTexture(listener: (texture: THREE.DataArrayTexture) => void): () => void;
  dispose(): void;
};

/**
 * A dynamic font's pages, page 0 made at once with the static atlas copied in.
 * @internal
 * @param opts.gpu the texture operations (`createGlyphPageGpu`)
 * @param opts.staticAtlas the font's atlas and its size: page 0's top left corner
 */
export const createGlyphPages = (opts: {
  gpu: GlyphPageGpu;
  pageSize: number;
  channels: 1 | 4;
  maxPages: number;
  staticAtlas: { texture: THREE.Texture; width: number; height: number };
}): GlyphPages => {
  const { gpu, pageSize, channels, maxPages, staticAtlas } = opts;
  const packer = createGlyphShelfPacker({
    pageSize,
    maxPages,
    heightStep: HEIGHT_STEP,
    padding: GLYPH_PAGE_PADDING,
    reserved: { width: staticAtlas.width, height: staticAtlas.height },
  });
  let texture = gpu.createPages(1);
  gpu.copyStaticAtlas(staticAtlas.texture, texture);
  let layers = 1;
  const listeners = new Set<(texture: THREE.DataArrayTexture) => void>();
  let runBuffer = new Uint8Array(0);

  /** One layer more for each page the packer opened past the texture's */
  const grow = () => {
    if (packer.pageCount <= layers) return;
    const previous = texture;
    texture = gpu.createPages(packer.pageCount, previous);
    layers = packer.pageCount;
    for (const listener of listeners) listener(texture);
    previous.dispose();
  };

  const addTiles: GlyphPages['addTiles'] = (tiles, makeRoom) => {
    const count = tiles.glyphs.length / GLYPH_TILE_STRIDE;
    const places: (GlyphPlace | null)[] = [];
    const unplaced: number[] = [];
    // The placed tiles' places, sizes and pixel offsets, for the runs
    const inkedPlaces: GlyphPlace[] = [];
    const sizes: { width: number; height: number }[] = [];
    const offsets: number[] = [];
    let offset = 0;
    for (let i = 0; i < count; i++) {
      const at = i * GLYPH_TILE_STRIDE;
      const width = tiles.glyphs[at + 6];
      const height = tiles.glyphs[at + 7];
      if (!width || !height) {
        places.push(null);
        continue;
      }
      const tileOffset = offset;
      offset += width * height * channels;
      let place = packer.place(width, height);
      while (!place && makeRoom?.(width, height)) place = packer.place(width, height);
      places.push(place);
      if (!place) {
        unplaced.push(tiles.glyphs[at]);
        continue;
      }
      inkedPlaces.push(place);
      sizes.push({ width, height });
      offsets.push(tileOffset);
    }
    grow();
    for (const run of getGlyphRuns(inkedPlaces, sizes, GLYPH_PAGE_PADDING)) {
      // The last tile's padding right and the tallest's below, inside their shelf
      const width = run.width + GLYPH_PAGE_PADDING;
      const height = run.height + GLYPH_PAGE_PADDING;
      const rowBytes = width * channels;
      const bytes = rowBytes * height;
      if (runBuffer.length < bytes) runBuffer = new Uint8Array(bytes);
      const buffer = runBuffer.subarray(0, bytes);
      // Zeros where no tile is: the padding and the rows below a short tile
      buffer.fill(0);
      for (const t of run.tiles) {
        const { width, height } = sizes[t];
        const left = (inkedPlaces[t].x - run.x) * channels;
        const tileRow = width * channels;
        for (let row = 0; row < height; row++) {
          const from = offsets[t] + row * tileRow;
          buffer.set(tiles.pixels.subarray(from, from + tileRow), row * rowBytes + left);
        }
      }
      gpu.writeRect(texture, run.page, run.x, run.y, width, height, buffer);
    }
    return { places, unplaced };
  };

  return {
    get texture() {
      return texture;
    },
    pageSize,
    get pageCount() {
      return layers;
    },
    addTiles,
    freeTile: (place, tileWidth) => packer.free(place, tileWidth),
    getHeightClass: packer.getHeightClass,
    getShelf: packer.getShelf,
    onTexture(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      listeners.clear();
      texture.dispose();
    },
  };
};
