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
