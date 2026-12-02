import type * as THREE from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import type { GlyphPageGpu } from './GlyphPageGpu';
import { createGlyphPages, GLYPH_PAGE_PADDING } from './GlyphPages';
import { GLYPH_TILE_STRIDE, type GlyphTiles } from './GlyphTileFormat';

// p395 Phase 2 step 4: a dynamic font's pages on a stand-in GPU (the texture operations
// recorded): page 0 with the static atlas, a batch's runs and their bytes, the growth by a layer
// and its listeners, a full font's unplaced glyphs. The real GPU path is GlyphPageGpu.ts'.

type FakeTexture = { layers: number; dispose: ReturnType<typeof vi.fn> };

const createFakeGpu = () => {
  const calls = {
    created: [] as { layers: number; previous?: FakeTexture }[],
    staticCopies: 0,
    writes: [] as {
      page: number;
      x: number;
      y: number;
      width: number;
      height: number;
      data: Uint8Array;
    }[],
  };
  const gpu: GlyphPageGpu = {
    createPages: (layers, previous) => {
      calls.created.push({ layers, previous: previous as unknown as FakeTexture | undefined });
      return { layers, dispose: vi.fn() } as unknown as THREE.DataArrayTexture;
    },
    copyStaticAtlas: () => {
      calls.staticCopies++;
    },
    writeRect: (_pages, page, x, y, width, height, data) => {
      calls.writes.push({ page, x, y, width, height, data: data.slice() });
    },
  };
  return { gpu, calls };
};

/** A batch of tiles, each filled with its index + 1 in every byte (RGBA) */
const makeTiles = (sizes: [number, number][]): GlyphTiles => {
  const glyphs = new Float32Array(sizes.length * GLYPH_TILE_STRIDE);
  const parts: Uint8Array[] = [];
  sizes.forEach(([width, height], i) => {
    glyphs.set([0x100 + i, 0.5, 0, 0, 0, 0, width, height], i * GLYPH_TILE_STRIDE);
    if (width) parts.push(new Uint8Array(width * height * 4).fill(i + 1));
  });
  const pixels = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  parts.reduce((offset, part) => (pixels.set(part, offset), offset + part.length), 0);
  return { glyphs, pixels, missing: [] };
};

const staticAtlas = { texture: {} as THREE.Texture, width: 64, height: 32 };

describe('createGlyphPages', () => {
  it('makes page 0 with the static atlas, and writes a batch a run a shelf', () => {
    const { gpu, calls } = createFakeGpu();
    const pages = createGlyphPages({ gpu, pageSize: 128, channels: 4, maxPages: 2, staticAtlas });
    expect(calls.created).toEqual([{ layers: 1, previous: undefined }]);
    expect(calls.staticCopies).toBe(1);
    // Two 20 × 20 tiles (one shelf right of the atlas), a space, one 10 × 28 (a taller class)
    const { places, unplaced } = pages.addTiles(
      makeTiles([
        [20, 20],
        [20, 20],
        [0, 0],
        [10, 28],
      ])
    );
    expect(unplaced).toEqual([]);
    // The 32 class's shelf doesn't fit beside the atlas (24 of its 32 rows taken): below it
    expect(places).toEqual([
      { page: 0, x: 64, y: 0 },
      { page: 0, x: 64 + 20 + GLYPH_PAGE_PADDING, y: 0 },
      null,
      { page: 0, x: 0, y: 32 },
    ]);
    expect(calls.writes.map(({ data, ...rect }) => rect)).toEqual([
      { page: 0, x: 64, y: 0, width: 42, height: 20 },
      { page: 0, x: 0, y: 32, width: 10, height: 28 },
    ]);
    // The first run: tile 1's bytes, the padding's zeros, tile 2's, row after row
    const run = calls.writes[0].data;
    const at = (x: number, y: number) => run[(y * 42 + x) * 4];
    expect([at(0, 0), at(19, 19), at(20, 5), at(21, 5), at(22, 0), at(41, 19)]).toEqual([
      1, 1, 0, 0, 2, 2,
    ]);
    expect(calls.writes[1].data.every((value) => value === 4)).toBe(true);
  });

  it('grows by a layer when a batch opens a page, telling the texture’s users', () => {
    const { gpu, calls } = createFakeGpu();
    const pages = createGlyphPages({
      gpu,
      pageSize: 64,
      channels: 4,
      maxPages: 3,
      staticAtlas: { ...staticAtlas, width: 64, height: 64 },
    });
    const first = pages.texture as unknown as FakeTexture;
    const listener = vi.fn();
    pages.onTexture(listener);
    const { places } = pages.addTiles(makeTiles([[30, 30]]));
    expect(places).toEqual([{ page: 1, x: 0, y: 0 }]);
    expect(calls.created[1]).toEqual({ layers: 2, previous: first });
    expect(pages.pageCount).toBe(2);
    expect(listener).toHaveBeenCalledWith(pages.texture);
    expect(first.dispose).toHaveBeenCalled();
    // The write went to the grown texture's page 1
    expect(calls.writes[0]).toMatchObject({ page: 1, x: 0, y: 0 });
  });

  it('lists the glyphs that don’t fit once maxPages are full', () => {
    const { gpu } = createFakeGpu();
    const pages = createGlyphPages({ gpu, pageSize: 64, channels: 4, maxPages: 1, staticAtlas });
    const { places, unplaced } = pages.addTiles(
      makeTiles([
        [40, 20],
        [60, 60],
      ])
    );
    expect(places[0]).not.toBeNull();
    expect(places[1]).toBeNull();
    expect(unplaced).toEqual([0x101]);
  });

  it('writes one byte a pixel for an SDF font', () => {
    const { gpu, calls } = createFakeGpu();
    const pages = createGlyphPages({
      gpu,
      pageSize: 64,
      channels: 1,
      maxPages: 1,
      staticAtlas: { ...staticAtlas, height: 0, width: 0 },
    });
    const tiles = makeTiles([[10, 10]]);
    pages.addTiles({ ...tiles, pixels: tiles.pixels.subarray(0, 100) });
    expect(calls.writes[0].data).toHaveLength(100);
  });
});
