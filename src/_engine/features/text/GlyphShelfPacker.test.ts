import { describe, expect, it } from 'vitest';
import { createGlyphShelfPacker, getGlyphRuns, type GlyphPlace } from './GlyphShelfPacker';

// p395 Phase 2 step 4: the dynamic pages' shelf packer and a batch's upload runs

const options = { pageSize: 256, maxPages: 2, heightStep: 8, padding: 2 };

describe('createGlyphShelfPacker', () => {
  it('fills a shelf of a height class left to right, and opens a shelf below for another', () => {
    const packer = createGlyphShelfPacker(options);
    // 30 + 2 = 32 high: class 32
    expect(packer.place(20, 30)).toEqual({ page: 0, x: 0, y: 0 });
    expect(packer.place(20, 26)).toEqual({ page: 0, x: 22, y: 0 });
    // 40 + 2 rounds to 48: a shelf of its own below the 32 one
    expect(packer.place(20, 40)).toEqual({ page: 0, x: 0, y: 32 });
    expect(packer.place(20, 30)).toEqual({ page: 0, x: 44, y: 0 });
    expect(packer.pageCount).toBe(1);
  });

  it('opens page 0’s shelves right of the static atlas, then below it', () => {
    const packer = createGlyphShelfPacker({ ...options, reserved: { width: 200, height: 100 } });
    expect(packer.place(40, 30)).toEqual({ page: 0, x: 200, y: 0 });
    // Not wide enough right of the atlas: below it
    expect(packer.place(60, 30)).toEqual({ page: 0, x: 0, y: 100 });
    // The 32 class's shelf beside the atlas still has room for a narrow one
    expect(packer.place(10, 30)).toEqual({ page: 0, x: 242, y: 0 });
  });

  it('adds a page when no shelf has room, and returns null past maxPages', () => {
    const packer = createGlyphShelfPacker(options);
    const places: (GlyphPlace | null)[] = [];
    // 254 + 2 wide, 254 + 2 high: one a page
    for (let i = 0; i < 3; i++) places.push(packer.place(254, 254));
    expect(places).toEqual([{ page: 0, x: 0, y: 0 }, { page: 1, x: 0, y: 0 }, null]);
    expect(packer.pageCount).toBe(2);
    expect(packer.place(300, 10)).toBeNull();
  });

  it('never overlaps two tiles, the static atlas or a page’s edge', () => {
    const reserved = { width: 120, height: 90 };
    const packer = createGlyphShelfPacker({ ...options, maxPages: 3, reserved });
    let seed = 3;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const rects: { page: number; x: number; y: number; w: number; h: number }[] = [];
    for (let i = 0; i < 2000; i++) {
      const w = 4 + Math.floor(random() * 30);
      const h = 10 + Math.floor(random() * 40);
      const at = packer.place(w, h);
      if (!at) break;
      rects.push({ ...at, w: w + 2, h: h + 2 });
    }
    expect(rects.length).toBeGreaterThan(150);
    for (const r of rects) {
      expect(r.x + r.w <= 256 && r.y + r.h <= 256).toBe(true);
      if (r.page === 0) expect(r.x >= reserved.width || r.y >= reserved.height).toBe(true);
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        const overlaps =
          a.page === b.page &&
          a.x < b.x + b.w &&
          b.x < a.x + a.w &&
          a.y < b.y + b.h &&
          b.y < a.y + a.h;
        if (overlaps) expect.fail(`tiles ${i} and ${j} overlap`);
      }
    }
  });
});

describe('getGlyphRuns', () => {
  it('makes one run of a shelf’s edge to edge tiles, as tall as the tallest', () => {
    const packer = createGlyphShelfPacker(options);
    const sizes = [
      { width: 20, height: 30 },
      { width: 10, height: 40 },
      { width: 20, height: 25 },
      { width: 5, height: 41 },
    ];
    const places = sizes.map(({ width, height }) => packer.place(width, height) as GlyphPlace);
    // Shelf 32: tiles 0 and 2; shelf 48: tiles 1 and 3
    expect(getGlyphRuns(places, sizes, 2)).toEqual([
      { page: 0, x: 0, y: 0, width: 42, height: 30, tiles: [0, 2] },
      { page: 0, x: 0, y: 32, width: 17, height: 41, tiles: [1, 3] },
    ]);
  });

  it('starts a new run where a later batch’s tiles continue a shelf', () => {
    const packer = createGlyphShelfPacker(options);
    const size = { width: 20, height: 30 };
    packer.place(20, 30);
    const later = [packer.place(20, 30), packer.place(20, 30)] as GlyphPlace[];
    expect(getGlyphRuns(later, [size, size], 2)).toEqual([
      { page: 0, x: 22, y: 0, width: 42, height: 30, tiles: [0, 1] },
    ]);
  });
});

describe('createGlyphShelfPacker’s free', () => {
  // One page of 64: a 24 class shelf holds two 30 wide tiles (32 with the padding)
  const small = { pageSize: 64, maxPages: 1, heightStep: 8, padding: 2 };

  it('gives a slot to the next tile of the shelf’s class, and not to another class', () => {
    const packer = createGlyphShelfPacker(small);
    const a = packer.place(30, 20) as GlyphPlace;
    packer.place(30, 20);
    packer.place(62, 38);
    expect(packer.place(30, 20)).toBeNull();
    packer.free(a, 30);
    // 10 high is the 16 class: the 24 class's gap isn't its
    expect(packer.place(30, 10)).toBeNull();
    expect(packer.place(20, 18)).toEqual({ page: 0, x: 0, y: 0 });
    // The gap's other 10 pixels: 8 + 2
    expect(packer.place(8, 20)).toEqual({ page: 0, x: 22, y: 0 });
    expect(packer.place(1, 20)).toBeNull();
  });

  it('moves the free space back when the freed slot ends at it, and merges gaps', () => {
    const packer = createGlyphShelfPacker({ ...small, pageSize: 128 });
    const tiles = [0, 1, 2, 3].map(() => packer.place(30, 20) as GlyphPlace);
    expect(tiles.map((t) => t.x)).toEqual([0, 32, 64, 96]);
    packer.free(tiles[3], 30);
    expect(packer.place(30, 20)).toEqual({ page: 0, x: 96, y: 0 });
    packer.free(tiles[1], 30);
    packer.free(tiles[2], 30);
    // One gap of 64: a 62 wide tile fits where neither slot alone held it
    expect(packer.place(62, 20)).toEqual({ page: 0, x: 32, y: 0 });
  });

  it('empties a shelf whole, and lets a lower class take it when no region has room', () => {
    const packer = createGlyphShelfPacker(small);
    const a = packer.place(30, 20) as GlyphPlace;
    const b = packer.place(30, 20) as GlyphPlace;
    packer.place(62, 38);
    expect(packer.place(60, 10)).toBeNull();
    packer.free(b, 30);
    packer.free(a, 30);
    // The 24 shelf, empty, takes the 16 class from its left
    expect(packer.place(60, 10)).toEqual({ page: 0, x: 0, y: 0 });
    expect(packer.place(30, 20)).toBeNull();
  });

  it('refuses a place that holds no tile', () => {
    const packer = createGlyphShelfPacker(small);
    const a = packer.place(30, 20) as GlyphPlace;
    expect(() => packer.free({ ...a, y: 8 }, 30)).toThrow(/No tile/);
    expect(() => packer.free({ ...a, x: 40 }, 30)).toThrow(/No tile/);
  });

  it('never overlaps two live tiles while tiles come and go', () => {
    const packer = createGlyphShelfPacker({ ...options, maxPages: 2 });
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const live: { at: GlyphPlace; w: number; h: number }[] = [];
    let placed = 0;
    for (let i = 0; i < 4000; i++) {
      if (live.length && random() < 0.45) {
        const [gone] = live.splice(Math.floor(random() * live.length), 1);
        packer.free(gone.at, gone.w);
        continue;
      }
      const w = 4 + Math.floor(random() * 30);
      const h = 10 + Math.floor(random() * 40);
      const at = packer.place(w, h);
      if (!at) continue;
      placed++;
      live.push({ at, w, h });
    }
    expect(placed).toBeGreaterThan(1500);
    for (let i = 0; i < live.length; i++) {
      const a = live[i];
      expect(a.at.x + a.w + 2 <= 256 && a.at.y + a.h + 2 <= 256).toBe(true);
      for (let j = i + 1; j < live.length; j++) {
        const b = live[j];
        const overlaps =
          a.at.page === b.at.page &&
          a.at.x < b.at.x + b.w + 2 &&
          b.at.x < a.at.x + a.w + 2 &&
          a.at.y < b.at.y + b.h + 2 &&
          b.at.y < a.at.y + a.h + 2;
        if (overlaps) expect.fail(`live tiles ${i} and ${j} overlap`);
      }
    }
  });
});
