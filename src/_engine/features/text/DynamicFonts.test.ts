import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import type { GlyphPageGpu } from './GlyphPageGpu';
import { FONT_KERNING_FORMAT, FONT_LAYOUT_FORMAT, type FontKerningFile } from './FontLayoutFormat';
import type { GlyphTileOptions, GlyphTiles } from './GlyphTileFormat';

// p395 Phase 2 step 5: a dynamic font's runtime side (DynamicFonts.ts) with the worker's job, the
// GPU and the renderer stood in for: a glyph asked once, a request a frame's layouts, one in
// flight; the tiles added by `landDynamicGlyphs` under a cap of tiles a call, after the kerning
// file; the pages made by the first call; what never comes (not in the subset, no room, a subset
// that didn't load) answered false and warned; the dispose with the atlas. Fresh modules per
// test: the dynamic fonts are module-wide.

const fns = vi.hoisted(() => ({
  lerror: vi.fn(),
  lwarn: vi.fn(),
  /** The worker requests, each answered by the test */
  requests: [] as {
    url: string;
    codePoints: number[];
    options: GlyphTileOptions;
    resolve: (tiles: GlyphTiles) => void;
    reject: (err: Error) => void;
  }[],
  renderer: {} as object | null,
  /** The stand-in GPU's calls */
  gpu: { created: [] as number[], writes: 0, disposed: 0 },
  fetch: vi.fn(),
}));

vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lerror: fns.lerror,
  lwarn: fns.lwarn,
}));
vi.mock(import('../../kernel/config/Config'), async (importOriginal) => {
  const original = await importOriginal();
  return Object.defineProperties({ ...original }, { IS_DEBUG_ENV: { get: () => true } });
});
vi.mock(import('../../kernel/render/Renderer'), async (importOriginal) => ({
  ...(await importOriginal()),
  getRenderer: () => fns.renderer as THREE.WebGPURenderer | null,
}));
vi.mock(import('./DynamicGlyphTiles'), () => ({
  generateGlyphTilesAsync: (url: string, codePoints: number[], options: GlyphTileOptions) =>
    new Promise<GlyphTiles>((resolve, reject) =>
      fns.requests.push({ url, codePoints, options, resolve, reject })
    ),
}));
vi.mock(import('./GlyphPageGpu'), () => ({
  createGlyphPageGpu: (): GlyphPageGpu => ({
    createPages: (layers) => {
      fns.gpu.created.push(layers);
      const texture = new THREE.DataArrayTexture(null, 1, 1, layers);
      texture.addEventListener('dispose', () => fns.gpu.disposed++);
      return texture;
    },
    copyStaticAtlas: () => {},
    writeRect: () => {
      fns.gpu.writes++;
    },
  }),
}));

const BASE = 'http://localhost/';
vi.stubGlobal('document', { baseURI: BASE });
vi.stubGlobal('fetch', fns.fetch);

/** The modules, fresh for each test */
const load = async () => {
  vi.resetModules();
  const Fonts = await import('./Fonts');
  const DynamicFonts = await import('./DynamicFonts');
  return { ...Fonts, ...DynamicFonts };
};

/** A font of three atlas glyphs (space, `?`, `A`), made dynamic: its subset and kerning file */
const createFont = async (opts: { maxPages?: number; kerning?: boolean } = {}) => {
  const modules = await load();
  const font = modules.parseFontLayout(
    'dyn',
    {
      format: FONT_LAYOUT_FORMAT,
      type: 'MTSDF',
      atlas: { file: 'dyn.atlas.1.ktx2', width: 64, height: 64, size: 48, pxRange: 8 },
      metrics: {
        ascender: 1,
        descender: -0.25,
        lineHeight: 1.3,
        underlineY: -0.1,
        underlineThickness: 0.05,
      },
      fallback: 0x3f,
      glyphs: { 32: [0.25], 63: [0.5, -0.05, -0.1, 0.55, 0.75, 0, 0, 30, 40], 65: [0.6] },
    },
    new THREE.Texture()
  );
  modules.createDynamicFont(font, {
    maxPages: opts.maxPages ?? 4,
    __subsetUrl: '/aek-assets/dyn.subset.1.ttf',
    __kerningUrl: opts.kerning ? '/aek-assets/dyn.kerning.1.json' : undefined,
  });
  const handle = modules.getDynamicFontHandle(font)!;
  return { ...modules, font, handle };
};

/** Tiles of `size`² for the code points (0 for none: no ink), in the job's format */
const tilesOf = (codePoints: number[], size = 40, missing: number[] = []): GlyphTiles => {
  const glyphs = new Float32Array(codePoints.length * 8);
  codePoints.forEach((codePoint, i) =>
    glyphs.set([codePoint, 0.7, -0.05, -0.1, 0.7, 0.8, size, size], i * 8)
  );
  return {
    glyphs,
    pixels: new Uint8Array(codePoints.length * size * size * 4),
    missing,
  };
};

/** Lets the microtasks and the promise chains run */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const ZHE = 0x416;
const YA = 0x42f;

beforeEach(() => {
  fns.lerror.mockClear();
  fns.lwarn.mockClear();
  fns.requests.length = 0;
  fns.renderer = {};
  fns.gpu = { created: [], writes: 0, disposed: 0 };
  fns.fetch.mockReset();
});

describe('createDynamicFont', () => {
  it('asks for nothing and makes no pages until a text does', async () => {
    const { handle, landDynamicGlyphs } = await createFont();
    await settle();
    expect(fns.requests).toHaveLength(0);
    expect(fns.gpu.created).toEqual([]);
    expect(landDynamicGlyphs(64)).toEqual([]);
    // The first table's call makes them, the static atlas in page 0
    expect(handle.getPages()?.pageSize).toBe(2048);
    expect(fns.gpu.created).toEqual([1]);
    expect(handle.getPages()).toBe(handle.getPages());
  });

  it("a frame's layouts ask once each, in one request: the subset's URL, the font's tiles", async () => {
    const { handle } = await createFont();
    expect(handle.requestGlyph(ZHE)).toBe(true);
    expect(handle.requestGlyph(YA)).toBe(true);
    expect(handle.requestGlyph(ZHE)).toBe(true);
    await settle();
    expect(fns.requests).toHaveLength(1);
    expect(fns.requests[0]).toMatchObject({
      url: `${BASE}aek-assets/dyn.subset.1.ttf`,
      codePoints: [ZHE, YA],
      options: { size: 48, pxRange: 8, channels: 4 },
    });
  });

  it('one request in flight, 64 code points at most; the next sent when it returns', async () => {
    const { handle } = await createFont();
    for (let i = 0; i < 100; i++) handle.requestGlyph(0x400 + i);
    await settle();
    expect(fns.requests).toHaveLength(1);
    expect(fns.requests[0].codePoints).toHaveLength(64);
    handle.requestGlyph(0x500);
    await settle();
    expect(fns.requests).toHaveLength(1);
    fns.requests[0].resolve(tilesOf(fns.requests[0].codePoints));
    await settle();
    expect(fns.requests).toHaveLength(2);
    expect(fns.requests[1].codePoints).toEqual([
      ...Array.from({ length: 36 }, (_, i) => 0x400 + 64 + i),
      0x500,
    ]);
  });
});

describe('landDynamicGlyphs', () => {
  it('adds what came: placed and written on the pages, in the font’s map; the font returned', async () => {
    const { font, handle, landDynamicGlyphs } = await createFont();
    handle.requestGlyph(ZHE);
    await settle();
    expect(landDynamicGlyphs(64)).toEqual([]);
    fns.requests[0].resolve(tilesOf([ZHE]));
    await settle();
    expect(landDynamicGlyphs(64)).toEqual([font]);
    expect(font.glyphCount).toBe(4);
    expect(font.staticGlyphCount).toBe(3);
    const glyph = font.glyphIndices.get(ZHE)!;
    // Page 0, right of the 64 px atlas and its padding: u from 2
    expect(font.atlasRects[glyph * 4]).toBeGreaterThan(2);
    expect(fns.gpu.writes).toBe(1);
    // Nothing more: an empty list
    expect(landDynamicGlyphs(64)).toEqual([]);
  });

  it('a call adds whole batches up to the cap of inked tiles, the first always; the rest after', async () => {
    const { font, handle, landDynamicGlyphs } = await createFont();
    for (let i = 0; i < 100; i++) handle.requestGlyph(0x400 + i);
    await settle();
    fns.requests[0].resolve(tilesOf(fns.requests[0].codePoints, 20));
    await settle();
    fns.requests[1].resolve(tilesOf(fns.requests[1].codePoints, 20));
    await settle();
    // 64 then 36: the second batch is past a cap of 80
    landDynamicGlyphs(80);
    expect(font.glyphCount).toBe(3 + 64);
    landDynamicGlyphs(80);
    expect(font.glyphCount).toBe(3 + 100);
    // A cap below a batch still adds one batch
    handle.requestGlyph(0x600);
    handle.requestGlyph(0x601);
    await settle();
    fns.requests[2].resolve(tilesOf([0x600, 0x601], 20));
    await settle();
    landDynamicGlyphs(1);
    expect(font.glyphCount).toBe(3 + 102);
  });

  it('the first tiles wait for the kerning file; its classes kern the runtime glyphs', async () => {
    const kerning: FontKerningFile = {
      format: FONT_KERNING_FORMAT,
      unitsPerEm: 1000,
      left: [0x41, 1],
      right: [ZHE, 1],
      classes: [[1, -30]],
    };
    let answer: (value: unknown) => void = () => {};
    fns.fetch.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    );
    const { font, handle, landDynamicGlyphs } = await createFont({ kerning: true });
    handle.requestGlyph(ZHE);
    await settle();
    expect(fns.fetch).toHaveBeenCalledWith(`${BASE}aek-assets/dyn.kerning.1.json`);
    fns.requests[0].resolve(tilesOf([ZHE]));
    await settle();
    expect(landDynamicGlyphs(64)).toEqual([]);
    answer({ ok: true, status: 200, json: async () => kerning });
    await settle();
    expect(landDynamicGlyphs(64)).toEqual([font]);
    const classes = font.kerningClasses!;
    const a = font.glyphIndices.get(0x41)!;
    const zhe = font.glyphIndices.get(ZHE)!;
    expect(classes.amounts[classes.left[a] * classes.stride + classes.right[zhe]]).toBeCloseTo(
      -0.03
    );
  });

  it('a kerning file that doesn’t load is warned; the glyphs come unkerned', async () => {
    fns.fetch.mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });
    const { font, handle, landDynamicGlyphs } = await createFont({ kerning: true });
    handle.requestGlyph(ZHE);
    await settle();
    fns.requests[0].resolve(tilesOf([ZHE]));
    await settle();
    expect(landDynamicGlyphs(64)).toEqual([font]);
    expect(font.kerningClasses).toBeUndefined();
    expect(fns.lwarn.mock.calls[0][0]).toMatch(/"dyn"'s kerning file .* didn't load: .*HTTP 404/);
  });

  it('a batch waits while there’s no renderer', async () => {
    fns.renderer = null;
    const { font, handle, landDynamicGlyphs } = await createFont();
    expect(handle.getPages()).toBeNull();
    handle.requestGlyph(ZHE);
    await settle();
    fns.requests[0].resolve(tilesOf([ZHE]));
    await settle();
    expect(landDynamicGlyphs(64)).toEqual([]);
    fns.renderer = {};
    expect(landDynamicGlyphs(64)).toEqual([font]);
  });
});

describe('what never comes', () => {
  it('a code point the subset lacks: false from then on, warned once', async () => {
    const { handle, landDynamicGlyphs } = await createFont();
    handle.requestGlyph(0x4e00);
    await settle();
    fns.requests[0].resolve(tilesOf([], 40, [0x4e00]));
    await settle();
    landDynamicGlyphs(64);
    expect(handle.requestGlyph(0x4e00)).toBe(false);
    expect(handle.requestGlyph(0x4e00)).toBe(false);
    expect(fns.lwarn).toHaveBeenCalledTimes(1);
    expect(fns.lwarn.mock.calls[0][0]).toMatch(
      /"dyn" has no glyph, in its atlas or its dynamic subset, for "一" \(U\+4E00\)/
    );
  });

  it('the characters a batch lacks: one warning naming 8 of them, each character once per font', async () => {
    const { handle, landDynamicGlyphs } = await createFont();
    const lacking = Array.from({ length: 20 }, (_, i) => 0x4e00 + i);
    for (const codePoint of lacking) handle.requestGlyph(codePoint);
    await settle();
    fns.requests[0].resolve(tilesOf([], 40, lacking));
    await settle();
    landDynamicGlyphs(64);
    expect(fns.lwarn).toHaveBeenCalledTimes(1);
    expect(fns.lwarn.mock.calls[0][0]).toMatch(/for "一" \(U\+4E00\), .*\(U\+4E07\) and 12 more: /);
    expect(lacking.every((codePoint) => !handle.requestGlyph(codePoint))).toBe(true);
  });

  it('full pages: the glyphs that don’t fit are false, warned once naming maxPages', async () => {
    const { font, handle, landDynamicGlyphs } = await createFont({ maxPages: 1 });
    // 300 px tiles: 36 fit around the 64 px atlas on a 2048 page, not 64
    for (let i = 0; i < 64; i++) handle.requestGlyph(0x400 + i);
    await settle();
    fns.requests[0].resolve(tilesOf(fns.requests[0].codePoints, 300));
    await settle();
    landDynamicGlyphs(64);
    const placed = font.glyphCount - 3;
    expect(placed).toBeGreaterThan(0);
    expect(placed).toBeLessThan(64);
    expect(handle.requestGlyph(0x400 + 63)).toBe(false);
    expect(handle.requestGlyph(0x400)).toBe(true);
    expect(fns.lwarn).toHaveBeenCalledTimes(1);
    expect(fns.lwarn.mock.calls[0][0]).toMatch(/"dyn"'s dynamic pages are full \(1\)/);
  });

  it('a subset that doesn’t load: logged, nothing more asked', async () => {
    const { handle } = await createFont();
    handle.requestGlyph(ZHE);
    handle.requestGlyph(YA);
    await settle();
    fns.requests[0].reject(new Error('HTTP 404'));
    await settle();
    expect(fns.lerror.mock.calls[0][0]).toMatch(
      /"dyn"'s dynamic glyphs didn't load .*\(HTTP 404\)/
    );
    expect(handle.requestGlyph(0x400)).toBe(false);
    await settle();
    expect(fns.requests).toHaveLength(1);
  });
});

describe('the dispose', () => {
  it('frees the pages; a reply after it is dropped; nothing more asked', async () => {
    const { handle, landDynamicGlyphs } = await createFont();
    handle.getPages();
    handle.requestGlyph(ZHE);
    await settle();
    handle.dispose();
    expect(fns.gpu.disposed).toBe(1);
    fns.requests[0].resolve(tilesOf([ZHE]));
    await settle();
    expect(landDynamicGlyphs(64)).toEqual([]);
    expect(handle.requestGlyph(YA)).toBe(false);
    expect(handle.getPages()).toBeNull();
  });
});
