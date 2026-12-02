import { beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import type { FontData } from '../Fonts';

const m = vi.hoisted(() => ({
  fonts: new Map<string, unknown>(),
  loads: [] as [string, unknown][],
  loadResult: null as Promise<unknown> | null,
  llog: vi.fn(),
  lwarn: vi.fn(),
  lerror: vi.fn(),
  appPlaying: true,
}));
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  llog: m.llog,
  lwarn: m.lwarn,
  lerror: m.lerror,
}));
vi.mock(import('../Fonts'), async (importOriginal) => ({
  ...(await importOriginal()),
  getFont: (id: string) => m.fonts.get(id) as FontData | undefined,
  loadFontAsync: ((id: string, opts: unknown) => {
    m.loads.push([id, opts]);
    return m.loadResult ?? new Promise(() => {});
  }) as never,
}));
vi.mock(import('../../../kernel/loop/MainLoop'), async (importOriginal) => ({
  ...(await importOriginal()),
  isAppPlaying: () => m.appPlaying,
}));

/** Every character a test draws, each 0.5 em wide (a space without ink); `?` the fallback */
const CHARS = ' ?ABx=0123456789';
const createMono = (): FontData => {
  const codePoints = Array.from(CHARS, (char) => char.codePointAt(0)!);
  const count = codePoints.length;
  const planeRects = new Float32Array(count * 4);
  const atlasRects = new Float32Array(count * 4);
  codePoints.forEach((codePoint, i) => {
    if (codePoint === 0x20) return;
    planeRects.set([0, -0.2, 0.5, 1], i * 4);
    atlasRects.set([i / count, 0, 0.02, 0.5], i * 4);
  });
  return {
    id: 'plexMono',
    type: 'MTSDF',
    atlas: new THREE.Texture(),
    atlasWidth: 64,
    atlasHeight: 64,
    size: 48,
    pxRange: 8,
    metrics: {
      ascender: 0.8,
      descender: -0.2,
      lineHeight: 1.25,
      underlineY: -0.1,
      underlineThickness: 0.05,
    },
    glyphCount: count,
    staticGlyphCount: count,
    codePoints: new Uint32Array(codePoints),
    advances: new Float32Array(count).fill(0.5),
    planeRects,
    atlasRects,
    glyphIndices: new Map(codePoints.map((codePoint, i) => [codePoint, i])),
    fallbackIndex: 1,
    kerning: new Map(),
  };
};

/** Fresh modules per test: the debug text's batches, font and callbacks are module-wide */
const load = async (opts: { installText?: boolean } = {}) => {
  vi.resetModules();
  const ECS = await import('../../../kernel/ecs/ECS');
  const { createRootScene, getRootScene } = await import('../../../kernel/scene/Scene');
  const Registry = await import('../TextRegistry');
  const DebugText = await import('./_dbg__DebugText');
  const { TEXT_TABLE_BASE_FLOATS } = await import('../TextTable');
  const { TEXT_EFFECT_BITS } = await import('../TextVariants');
  createRootScene();
  if (opts.installText !== false) Registry.setTextFeatureInstalled();
  return { ...ECS, ...DebugText, getRootScene, TEXT_TABLE_BASE_FLOATS, TEXT_EFFECT_BITS };
};

type Loaded = Awaited<ReturnType<typeof load>>;

const at = (x: number, y: number, z: number) => ({ x, y, z });

/** A kind's batch' glyph attribute values up to its draw's count */
const glyphsOf = (t: Loaded, isOnTop = true) => {
  const drawing = t._getDebugTextDrawings()[isOnTop ? 'onTop' : 'depthTested']!;
  const { geometry } = drawing.batch.mesh;
  const rows = geometry.getAttribute('textRow') as THREE.InstancedBufferAttribute;
  const planes = geometry.getAttribute('textPlane') as THREE.InstancedBufferAttribute;
  const count = drawing.batch.glyphEnd;
  return {
    drawing,
    rows: Array.from(rows.array.subarray(0, count)),
    planes: Array.from(planes.array.subarray(0, count * 4)),
  };
};

/** A row's base floats: the matrix rows (translation in their w), colour, opacity */
const rowOf = (t: Loaded, row: number, isOnTop = true) => {
  const { table } = t._getDebugTextDrawings()[isOnTop ? 'onTop' : 'depthTested']!.shared;
  return Array.from(table.data.subarray(row * table.rowFloats, (row + 1) * table.rowFloats));
};

describe('drawDebugText (p394 D4)', () => {
  beforeEach(() => {
    m.fonts.clear();
    m.loads.length = 0;
    m.loadResult = null;
    m.appPlaying = true;
    m.llog.mockReset();
    m.lwarn.mockReset();
    m.lerror.mockReset();
  });

  test('without text(): nothing drawn, one log line', async () => {
    const t = await load({ installText: false });
    m.fonts.set('plexMono', createMono());
    t._drawDebugText(at(0, 0, 0), 'A');
    t._drawDebugText(at(0, 0, 0), 'A');
    expect(m.llog).toHaveBeenCalledTimes(1);
    expect(m.llog.mock.calls[0][0]).toContain('text()');
    expect(t._getDebugTextDrawings()).toEqual({ onTop: null, depthTested: null });
    expect(m.loads).toEqual([]);
  });

  test('the font: loaded persistent once while it isn’t there, the calls meanwhile dropped; a failed load logged once', async () => {
    const t = await load();
    t._drawDebugText(at(0, 0, 0), 'A');
    t._drawDebugText(at(0, 0, 0), 'B');
    expect(m.loads).toEqual([['plexMono', { isPersistent: true }]]);
    expect(t._getDebugTextDrawings().onTop).toBeNull();
    // A scene's own plexMono: reused, no load
    m.fonts.set('plexMono', createMono());
    t._drawDebugText(at(0, 0, 0), 'A');
    expect(t._getDebugTextDrawings().onTop?.calls).toBe(1);

    const failing = await load();
    m.fonts.clear();
    m.loads.length = 0;
    m.loadResult = Promise.reject(new Error('no data'));
    failing._drawDebugText(at(0, 0, 0), 'A');
    await Promise.resolve();
    await Promise.resolve();
    failing._drawDebugText(at(0, 0, 0), 'A');
    expect(m.loads).toHaveLength(1);
    expect(m.lerror).toHaveBeenCalledTimes(1);
    expect(m.lerror.mock.calls[0][0]).toContain('"plexMono" didn\'t load');
  });

  test('a frame’s calls: a row each (place, colour), the glyphs after each other, flushed into the root scene; the next frame starts empty', async () => {
    const t = await load();
    m.fonts.set('plexMono', createMono());
    t._drawDebugText(at(1, 2, 3), 'AB', { color: 0xff0000 });
    t._drawDebugText(at(-4, 5, 6), 'x', { size: 24, anchor: 'BOTTOM_LEFT' });
    t._flushDebugText();
    const { drawing, rows, planes } = glyphsOf(t);
    const [row0, row1] = drawing.rows;
    // Each call's plate first, then its glyphs
    expect(rows).toEqual([row0, row0, row0, row1, row1]);
    // 12 px by default (MIDDLE_CENTER: the box, descender to ascender, centred), 24 px from its corner
    const round = (values: number[]) => values.map((value) => Math.round(value * 1000) / 1000 + 0);
    // The plate (padding 0.3 by 0.1 em) centred, its text box inside
    expect(round(planes.slice(0, 4))).toEqual([-9.6, -7.2, 19.2, 14.4]);
    expect(round(planes.slice(4, 8))).toEqual([-6, -6, 6, 12]);
    // BOTTOM_LEFT: the plate's corner at the origin, the glyph inside its padding
    expect(round(planes.slice(12, 16))).toEqual([0, 0, 26.4, 28.8]);
    expect(round(planes.slice(16, 20))).toEqual([7.2, 2.4, 12, 24]);
    expect(rowOf(t, row0).slice(0, 16)).toEqual([1, 0, 0, 1, 0, 1, 0, 2, 0, 0, 1, 3, 1, 0, 0, 1]);
    expect(rowOf(t, row1).slice(0, 16)).toEqual([1, 0, 0, -4, 0, 1, 0, 5, 0, 0, 1, 6, 1, 1, 1, 1]);
    expect(drawing.batch.mesh.parent).toBe(t.getRootScene());
    expect([drawing.batch.mesh.geometry.instanceCount, drawing.batch.mesh.visible]).toEqual([
      5,
      true,
    ]);

    // A call after the flush is the next frame's
    t._drawDebugText(at(0, 0, 0), 'A');
    t._flushDebugText();
    expect(glyphsOf(t).rows).toEqual([row0, row0]);
    // A frame without a call draws nothing
    t._flushDebugText();
    expect([drawing.batch.mesh.geometry.instanceCount, drawing.batch.mesh.visible]).toEqual([
      0,
      false,
    ]);
    // An empty string or one of spaces is no call
    t._drawDebugText(at(0, 0, 0), '  ');
    t._drawDebugText(at(0, 0, 0), '');
    expect(drawing.calls).toBe(0);
    // An invalid size is the default
    t._drawDebugText(at(0, 0, 0), 'A', { size: -3 });
    t._flushDebugText();
    expect(glyphsOf(t).planes[7]).toBe(12);
  });

  test('two kinds: on top (no depth test) and depth-tested, debug helpers; each call outlined at the font’s reach, on a plate of its size', async () => {
    const t = await load();
    m.fonts.set('plexMono', createMono());
    t._drawDebugText(at(0, 0, 0), 'A');
    t._drawDebugText(at(0, 0, 0), 'B', { onTop: false });
    const { onTop, depthTested } = t._getDebugTextDrawings();
    expect([onTop!.shared.depthTest, depthTested!.shared.depthTest]).toEqual([false, true]);
    expect([onTop!.batch.mesh.renderOrder, depthTested!.batch.mesh.renderOrder]).toEqual([
      1000, 1000,
    ]);
    expect(onTop!.batch.mesh.userData).toMatchObject({ aekDebugHelper: true });
    expect(onTop!.shared.variant & t.TEXT_EFFECT_BITS.outline).toBeTruthy();
    const { offsets } = onTop!.shared.effectLayout;
    expect(onTop!.shared.variant & t.TEXT_EFFECT_BITS.plate).toBeTruthy();
    t._drawDebugText(at(0, 0, 0), 'A', { size: 24 });
    const valueOf = (row: number, field: keyof typeof offsets) =>
      rowOf(t, row)[t.TEXT_TABLE_BASE_FLOATS + offsets[field]!];
    for (const row of [onTop!.rows[0], onTop!.rows[1]]) {
      // 0.075 em (the reach, pxRange 8 at 48) in field units: × 48 ÷ 8
      expect(valueOf(row, 'outlineWidth')).toBeCloseTo(0.45);
      expect(valueOf(row, 'plateOpacity')).toBeCloseTo(0.9);
    }
    // The plate's radius, 0.2 em, in each call's pixels
    expect(valueOf(onTop!.rows[0], 'plateRadius')).toBeCloseTo(2.4);
    expect(valueOf(onTop!.rows[1], 'plateRadius')).toBeCloseTo(4.8);
    expect(m.lwarn).not.toHaveBeenCalled();
  });

  test('past 1,024 calls or 4,096 glyphs a kind’s call is dropped whole, warned once', async () => {
    const t = await load();
    m.fonts.set('plexMono', createMono());
    for (let i = 0; i < 1030; i++) t._drawDebugText(at(0, 0, 0), 'A');
    expect(t._getDebugTextDrawings().onTop!.calls).toBe(1024);
    expect(m.lwarn).toHaveBeenCalledTimes(1);
    t._flushDebugText();
    // Glyphs (a call's plate one of them): 800 calls of 4 fill 4,000; one of 100 doesn't fit, one
    // of 95 just does
    for (let i = 0; i < 800; i++) t._drawDebugText(at(0, 0, 0), 'AAAA');
    t._drawDebugText(at(0, 0, 0), 'A'.repeat(100));
    t._drawDebugText(at(0, 0, 0), 'A'.repeat(95));
    const { drawing } = glyphsOf(t);
    expect([drawing.calls, drawing.batch.glyphEnd]).toEqual([801, 4096]);
    expect(m.lwarn).toHaveBeenCalledTimes(1);
    // The other kind has its own room
    t._drawDebugText(at(0, 0, 0), 'AB', { onTop: false });
    expect(t._getDebugTextDrawings().depthTested!.batch.glyphEnd).toBe(3);
  });

  test('frame callbacks run before each flush (their calls in it), a throwing one logged once, removable', async () => {
    const t = await load();
    m.fonts.set('plexMono', createMono());
    const order: string[] = [];
    const remove = t._onDebugTextFrame(() => {
      order.push('overlay');
      t._drawDebugText(at(0, 0, 0), 'AB');
    });
    const failing = () => {
      throw new Error('broken');
    };
    t._onDebugTextFrame(failing);
    t._flushDebugText();
    t._flushDebugText();
    expect(order).toEqual(['overlay', 'overlay']);
    expect(glyphsOf(t).drawing.batch.mesh.geometry.instanceCount).toBe(3);
    expect(m.lerror).toHaveBeenCalledTimes(1);
    remove();
    t._flushDebugText();
    expect(order).toHaveLength(2);
    expect(glyphsOf(t).drawing.batch.mesh.visible).toBe(false);
  });

  test('the font’s atlas gone (with its scene): the batches disposed, made again once it’s loaded again', async () => {
    const t = await load();
    m.fonts.set('plexMono', createMono());
    t._drawDebugText(at(0, 0, 0), 'A');
    t._flushDebugText();
    const first = t._getDebugTextDrawings().onTop!;
    const disposed = vi.spyOn(first, 'dispose');
    m.fonts.delete('plexMono');
    t._flushDebugText();
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(first.batch.mesh.parent).toBeNull();
    expect(t._getDebugTextDrawings().onTop).toBeNull();
    // A call loads it again (persistent), then draws in the new font
    t._drawDebugText(at(0, 0, 0), 'A');
    expect(m.loads).toEqual([['plexMono', { isPersistent: true }]]);
    const again = createMono();
    m.fonts.set('plexMono', again);
    t._drawDebugText(at(0, 0, 0), 'A');
    expect(t._getDebugTextDrawings().onTop!.shared.font).toBe(again);
  });

  test('the systems: registered once, the flush last in APP_RENDER_SYNC and in MAIN while paused, the default world only', async () => {
    const t = await load();
    m.fonts.set('plexMono', createMono());
    const world = new t.ECSWorld({ maxEntities: 10 });
    const added = vi.spyOn(world, 'addSystem');
    t._drawDebugText(at(0, 0, 0), 'A');
    t._onDebugTextFrame(() => {});
    expect(added.mock.calls.map(([stage, name, , order]) => [stage, name, order])).toEqual([
      ['APP_RENDER_SYNC', 'debugTextSystem', -3],
      ['MAIN', 'debugTextPausedSystem', undefined],
    ]);
    const [renderSync, paused] = added.mock.calls.map((call) => call[2]);
    const mesh = t._getDebugTextDrawings().onTop!.batch.mesh;
    // Another world's frame: nothing
    renderSync(new t.ECSWorld({ id: 'other', maxEntities: 10 }), 0);
    expect(mesh.parent).toBeNull();
    // The paused one only while paused
    paused(world, 0);
    expect(mesh.parent).toBeNull();
    m.appPlaying = false;
    paused(world, 0);
    expect(mesh.geometry.instanceCount).toBe(2);
    t._drawDebugText(at(0, 0, 0), 'AB');
    renderSync(world, 0);
    expect(mesh.geometry.instanceCount).toBe(3);
  });
});
