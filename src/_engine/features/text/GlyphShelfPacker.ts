// A dynamic font's pages packed in shelves (p395 D2, Phase 2 step 4): rows of a height class
// (the tile's height rounded up to `heightStep`), each filled left to right, so a batch's tiles on
// a shelf are one contiguous run: one upload a run from a buffer of its own, and no CPU copy of a
// page (a skyline packer's batch spans old glyphs, so its band needs the page's 16 MB copy). On
// Plex Sans' Latin, Greek and Cyrillic at 48 px, 8 px classes hold 3.5 % fewer tiles on a page
// than a skyline packer, 2 % at 32 px. Page 0 starts with the static atlas in its top left
// corner: its shelves open to the right of it and below it. A freed tile (Phase 3, an evicted
// glyph's) leaves a gap on its shelf, which a tile of the shelf's height class can take, and a
// shelf emptied whole takes any class up to its own height. Import-free.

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
/** A shelf: `height` its rows, `classHeight` the tiles' class it takes now (`height` until it's
 * emptied and taken by a lower class), `x` the free space's start, `gaps` freed slots left of it
 * (by x, never touching each other or `x`), `tiles` how many it holds */
type Shelf = {
  page: number;
  y: number;
  height: number;
  classHeight: number;
  left: number;
  x: number;
  right: number;
  gaps: { x: number; width: number }[];
  tiles: number;
};

/**
 * A shelf as the packer's caller sees it: its rows and how many tiles it holds.
 * @internal
 */
export type GlyphShelfInfo = { readonly height: number; readonly tiles: number };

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
 * has room (the caller evicts or keeps the fallback), `free` gives a placed tile's slot back.
 * `pageCount` is how many pages hold a shelf.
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

  /** The shelves by page and row, for `free` */
  const shelvesAt = new Map<number, Shelf>();
  const shelfKey = (page: number, y: number) => page * (pageSize + 1) + y;

  const openShelf = (width: number, height: number): Shelf | null => {
    for (const region of regions) {
      if (region.right - region.left < width || region.bottom - region.top < height) continue;
      const shelf: Shelf = {
        page: region.page,
        y: region.top,
        height,
        classHeight: height,
        left: region.left,
        x: region.left,
        right: region.right,
        gaps: [],
        tiles: 0,
      };
      region.top += height;
      shelves.push(shelf);
      shelvesAt.set(shelfKey(shelf.page, shelf.y), shelf);
      return shelf;
    }
    return null;
  };

  /** A tile more on a shelf, at `x` */
  const take = (shelf: Shelf, x: number): GlyphPlace => {
    shelf.tiles++;
    return { page: shelf.page, x, y: shelf.y };
  };

  /** A gap of a shelf of the class wide enough: the first one, shrunk from its left */
  const takeGap = (height: number, width: number): GlyphPlace | null => {
    for (const shelf of shelves) {
      if (shelf.classHeight !== height) continue;
      for (let i = 0; i < shelf.gaps.length; i++) {
        const gap = shelf.gaps[i];
        if (gap.width < width) continue;
        const x = gap.x;
        gap.x += width;
        gap.width -= width;
        if (!gap.width) shelf.gaps.splice(i, 1);
        return take(shelf, x);
      }
    }
    return null;
  };

  /** The lowest empty shelf at least `height` high, taken by the class */
  const takeEmptyShelf = (height: number, width: number): Shelf | null => {
    let best: Shelf | null = null;
    for (const shelf of shelves) {
      if (shelf.tiles || shelf.height < height || shelf.right - shelf.left < width) continue;
      if (!best || shelf.height < best.height) best = shelf;
    }
    if (best) best.classHeight = height;
    return best;
  };

  /** The shelves' height class a tile goes in */
  const getHeightClass = (tileHeight: number) =>
    Math.ceil((tileHeight + padding) / heightStep) * heightStep;

  const place = (tileWidth: number, tileHeight: number): GlyphPlace | null => {
    const width = tileWidth + padding;
    const height = getHeightClass(tileHeight);
    if (width > pageSize || height > pageSize) return null;
    let shelf = shelves.find((s) => s.classHeight === height && s.x + width <= s.right) ?? null;
    if (!shelf) {
      const gap = takeGap(height, width);
      if (gap) return gap;
      shelf = openShelf(width, height) ?? takeEmptyShelf(height, width);
    }
    while (!shelf && pageCount < maxPages) {
      addPage();
      shelf = openShelf(width, height);
    }
    if (!shelf) return null;
    const at = take(shelf, shelf.x);
    shelf.x += width;
    return at;
  };

  /** Gives a placed tile's slot back: a gap, merged with its neighbours, or the free space's
   * start moved back when it ends there; a shelf left empty is whole again */
  const free = (at: GlyphPlace, tileWidth: number) => {
    const shelf = shelvesAt.get(shelfKey(at.page, at.y));
    if (!shelf || !shelf.tiles || at.x < shelf.left || at.x >= shelf.x) {
      throw new Error(`No tile at page ${at.page}, ${at.x}, ${at.y} to free.`);
    }
    if (!--shelf.tiles) {
      shelf.x = shelf.left;
      shelf.gaps.length = 0;
      return;
    }
    const { gaps } = shelf;
    let start = at.x;
    let end = at.x + tileWidth + padding;
    // The gaps are by x: merge with the one ending at the start and the one starting at the end
    let i = 0;
    while (i < gaps.length && gaps[i].x < start) i++;
    if (i > 0 && gaps[i - 1].x + gaps[i - 1].width === start) {
      start = gaps[--i].x;
      gaps.splice(i, 1);
    }
    if (i < gaps.length && gaps[i].x === end) {
      end += gaps[i].width;
      gaps.splice(i, 1);
    }
    if (end === shelf.x) shelf.x = start;
    else gaps.splice(i, 0, { x: start, width: end - start });
  };

  return {
    place,
    free,
    getHeightClass,
    /** The shelf a placed tile is on (the same object for every tile on it); undefined for a
     * place that isn't a shelf's */
    getShelf: (at: GlyphPlace): GlyphShelfInfo | undefined =>
      shelvesAt.get(shelfKey(at.page, at.y)),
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
