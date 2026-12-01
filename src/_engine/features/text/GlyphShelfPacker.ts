// A dynamic font's pages packed in shelves (p395 D2, Phase 2 step 4): rows of a height class
// (the tile's height rounded up to `heightStep`), each filled left to right, so a batch's tiles on
// a shelf are one contiguous run: one upload a run from a buffer of its own, and no CPU copy of a
// page (a skyline packer's batch spans old glyphs, so its band needs the page's 16 MB copy). On
// Plex Sans' Latin, Greek and Cyrillic at 48 px, 8 px classes hold 3.5 % fewer tiles on a page
// than a skyline packer, 2 % at 32 px. Page 0 starts with the static atlas in its top left
// corner: its shelves open to the right of it and below it. Import-free.

/**
 * Where a tile goes: its page (the array texture's layer) and its top left pixel.
 * @internal
 */
export type GlyphPlace = { page: number; x: number; y: number };

/**
 * A run of a batch's tiles on one shelf: its rect on its page, the tiles' places in it.
 * @internal
 */
export type GlyphRun = {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Indices into the batch's tiles, left to right */
  tiles: number[];
};

/** A rect of a page shelves open in, from its top */
type Region = { page: number; left: number; right: number; top: number; bottom: number };
type Shelf = { page: number; y: number; height: number; x: number; right: number };

/**
 * The packer's options: the pages' side, how many there may be, the shelves' height step, the
 * space around each tile (its right and bottom: a bilinear tap never reads a neighbour), and the
 * static atlas's corner of page 0 (none: page 0 is free).
 * @internal
 */
export type GlyphShelfPackerOptions = {
  pageSize: number;
  maxPages: number;
  heightStep: number;
  padding: number;
  reserved?: { width: number; height: number };
};

/**
 * A packer of tiles into shelves on up to `maxPages` pages. `place` returns null when no page
 * has room (the caller evicts or keeps the fallback). `pageCount` is how many pages hold a shelf.
 * @internal
 */
export const createGlyphShelfPacker = (opts: GlyphShelfPackerOptions) => {
  const { pageSize, maxPages, heightStep, padding } = opts;
  const regions: Region[] = [];
  const shelves: Shelf[] = [];
  let pageCount = 0;

  const addPage = () => {
    const page = pageCount++;
    const reserved = page === 0 ? opts.reserved : undefined;
    if (reserved && reserved.width < pageSize && reserved.height > 0) {
      // Right of the static atlas, as tall as it
      regions.push({
        page,
        left: reserved.width,
        right: pageSize,
        top: 0,
        bottom: Math.min(reserved.height, pageSize),
      });
    }
    regions.push({
      page,
      left: 0,
      right: pageSize,
      top: reserved ? Math.min(reserved.height, pageSize) : 0,
      bottom: pageSize,
    });
  };

  const openShelf = (width: number, height: number): Shelf | null => {
    for (const region of regions) {
      if (region.right - region.left < width || region.bottom - region.top < height) continue;
      const shelf = {
        page: region.page,
        y: region.top,
        height,
        x: region.left,
        right: region.right,
      };
      region.top += height;
      shelves.push(shelf);
      return shelf;
    }
    return null;
  };

  const place = (tileWidth: number, tileHeight: number): GlyphPlace | null => {
    const width = tileWidth + padding;
    const height = Math.ceil((tileHeight + padding) / heightStep) * heightStep;
    if (width > pageSize || height > pageSize) return null;
    let shelf = shelves.find((s) => s.height === height && s.x + width <= s.right) ?? null;
    if (!shelf) shelf = openShelf(width, height);
    while (!shelf && pageCount < maxPages) {
      addPage();
      shelf = openShelf(width, height);
    }
    if (!shelf) return null;
    const at = { page: shelf.page, x: shelf.x, y: shelf.y };
    shelf.x += width;
    return at;
  };

  return {
    place,
    /** How many pages hold a shelf (the array texture's layers needed) */
    get pageCount() {
      return pageCount;
    },
  };
};

/**
 * A batch's places grouped into runs, one per shelf row: the tiles on one page and row that sit
 * edge to edge (the packer puts a batch's tiles on a shelf so) are one rect, as tall as its
 * tallest tile.
 * @internal
 * @param places the batch's places, in its order
 * @param sizes each tile's width and height, in the same order
 * @param padding the packer's (the space right of each tile, inside a run)
 */
export const getGlyphRuns = (
  places: readonly GlyphPlace[],
  sizes: readonly { width: number; height: number }[],
  padding: number
): GlyphRun[] => {
  const runs: GlyphRun[] = [];
  const order = places.map((_, i) => i);
  order.sort((a, b) => {
    const p = places[a];
    const q = places[b];
    return p.page - q.page || p.y - q.y || p.x - q.x;
  });
  for (const i of order) {
    const { page, x, y } = places[i];
    const { width, height } = sizes[i];
    const last = runs[runs.length - 1];
    if (last && last.page === page && last.y === y && last.x + last.width + padding === x) {
      last.width += padding + width;
      last.height = Math.max(last.height, height);
      last.tiles.push(i);
    } else {
      runs.push({ page, x, y, width, height, tiles: [i] });
    }
  }
  return runs;
};
