import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AssetsDownProtocol,
  AssetsGenerateGlyphsRequest,
} from '../../kernel/assets/AssetsAPITypes';
import type { GlyfFont } from './GlyfReader';
import { GLYPH_TILE_STRIDE } from './GlyphTileFormat';

// p395 Phase 2 step 3: the dynamic glyphs' job on both threads. The worker task's request goes
// through structuredClone with its transfer list into the worker's own job, and its response back
// the same way (what the assets worker does, without a Worker); the main thread's runs the same
// code. The reader is a stand-in (a font of one square glyph): the real reader and tiles are
// checked against fontkit and the encoder's atlas in the encoder's tests (glyphTiles.test.ts).

const worker = vi.hoisted(() => ({ isOn: true, requests: 0, transferred: 0 }));

vi.mock(import('../../kernel/assets/AssetsAPI'), async (importOriginal) => {
  const actual = await importOriginal();
  const { assetsSwitchGlyphs } = await import('./worker/AssetsSwitchGlyphs');
  return {
    ...actual,
    runAssetTask: async <T>(
      _kind: unknown,
      workerTask: () => Promise<T>,
      mainThreadTask: () => Promise<T>
    ) => {
      const target = worker.isOn ? 'WORKER_THREAD' : 'MAIN_THREAD';
      const result = await (worker.isOn ? workerTask() : mainThreadTask());
      return { result, report: { target, loadedOn: target, durationMs: 0 } as const };
    },
    requestAssetsWorker: (async (message: Omit<AssetsGenerateGlyphsRequest, 'requestId'>) => {
      worker.requests++;
      const request = structuredClone({ ...message, requestId: 1 });
      let response: AssetsDownProtocol | undefined;
      await assetsSwitchGlyphs(request, (reply, transfer = []) => {
        worker.transferred = transfer.length;
        response = structuredClone(reply, { transfer });
      });
      if (!response) throw new Error('No response');
      return response;
    }) as typeof actual.requestAssetsWorker,
  };
});

/** A font of one glyph: "A" (glyph 1), a 500-unit square in a 1000-unit em, advance 600 */
const reader = vi.hoisted(() => ({ opened: 0 }));
vi.mock(import('./GlyfReader'), () => ({
  openGlyfFont: (): GlyfFont => {
    reader.opened++;
    return {
      unitsPerEm: 1000,
      glyphCount: 2,
      getGlyphIndex: (codePoint) => (codePoint === 0x41 ? 1 : 0),
      getAdvance: () => 600,
      getPath: () => [
        { command: 'moveTo', args: [0, 0] },
        { command: 'lineTo', args: [500, 0] },
        { command: 'lineTo', args: [500, 500] },
        { command: 'lineTo', args: [0, 500] },
        { command: 'closePath', args: [] },
      ],
    };
  },
}));

const URL_A = 'https://example.test/a.subset.ttf';
const fetches: string[] = [];

beforeEach(() => {
  worker.isOn = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      fetches.push(url);
      if (url.includes('missing')) return new Response('', { status: 404 });
      return new Response(new ArrayBuffer(16), { headers: { 'content-type': 'font/ttf' } });
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetches.length = 0;
});

const OPTIONS = { size: 32, pxRange: 4, channels: 4 } as const;

describe('generateGlyphTilesAsync', () => {
  it('makes the same tiles in the worker and on the main thread, the worker’s transferred', async () => {
    const { generateGlyphTilesAsync } = await import('./DynamicGlyphTiles');
    const inWorker = await generateGlyphTilesAsync(URL_A, [0x41, 0x42], OPTIONS);
    expect(worker.transferred).toBe(2);
    worker.isOn = false;
    const onMain = await generateGlyphTilesAsync(URL_A, [0x41, 0x42], OPTIONS);
    expect(onMain).toEqual(inWorker);
    expect(inWorker.missing).toEqual([0x42]);
    // "A": 0.6 em, the square's 0.5 em and the range's half (2 px of 32) on each side
    const [codePoint, advance, left, bottom, right, top, width, height] = inWorker.glyphs;
    expect([codePoint, advance, width, height]).toEqual([0x41, Math.fround(0.6), 20, 20]);
    expect([left, bottom, right, top]).toEqual([-0.0625, -0.0625, 0.5625, 0.5625].map(Math.fround));
    expect(inWorker.glyphs).toHaveLength(GLYPH_TILE_STRIDE);
    expect(inWorker.pixels).toHaveLength(20 * 20 * 4);
    // Inside at the centre, outside at a corner, every channel the same
    const at = (x: number, y: number) => [
      ...inWorker.pixels.subarray((y * 20 + x) * 4, (y * 20 + x) * 4 + 4),
    ];
    expect(new Set(at(10, 10)).size).toBe(1);
    expect(at(10, 10)[0]).toBe(255);
    expect(at(0, 0)[0]).toBeLessThan(128);
  });

  it('fetches and parses a subset once per URL on each thread', async () => {
    const { generateGlyphTilesAsync } = await import('./DynamicGlyphTiles');
    const url = 'https://example.test/once.subset.ttf';
    const opened = reader.opened;
    await Promise.all([
      generateGlyphTilesAsync(url, [0x41], OPTIONS),
      generateGlyphTilesAsync(url, [0x41], OPTIONS),
    ]);
    await generateGlyphTilesAsync(url, [0x41], OPTIONS);
    expect(fetches.filter((f) => f === url)).toHaveLength(1);
    expect(reader.opened - opened).toBe(1);
  });

  it('rejects for a subset it can’t fetch, and fetches it again on the next request', async () => {
    const { generateGlyphTilesAsync } = await import('./DynamicGlyphTiles');
    const url = 'https://example.test/missing.subset.ttf';
    await expect(generateGlyphTilesAsync(url, [0x41], OPTIONS)).rejects.toThrow(/HTTP 404/);
    await expect(generateGlyphTilesAsync(url, [0x41], OPTIONS)).rejects.toThrow(/HTTP 404/);
    expect(fetches.filter((f) => f === url)).toHaveLength(2);
  });
});
