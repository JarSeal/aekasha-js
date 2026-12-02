import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';

const m = vi.hoisted(() => ({
  fonts: new Map<string, unknown>(),
  lerror: vi.fn(),
  lwarn: vi.fn(),
  hasHud: false,
  motion: 1,
  frame: 0,
}));
vi.mock(import('../../kernel/config/Config'), async (importOriginal) => {
  const original = await importOriginal();
  return Object.defineProperties({ ...original }, { IS_DEBUG_ENV: { get: () => true } });
});
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lerror: m.lerror,
  lwarn: m.lwarn,
}));
vi.mock(import('../../kernel/loop/MainLoop'), async (importOriginal) => ({
  ...(await importOriginal()),
  getMainLoopFrame: () => m.frame,
}));
vi.mock(import('../../ui/core/HUD'), async (importOriginal) => ({
  ...(await importOriginal()),
  hasHudRoot: () => m.hasHud,
  getHUDRootCMP: () => ({ elem: {} }) as CMPHandle,
}));
vi.mock(import('../../ui/core/Motion'), () => ({ getMotionFactor: () => m.motion }));
vi.mock(import('./Fonts'), async (importOriginal) => ({
  ...(await importOriginal()),
  getFont: (id: string) => m.fonts.get(id) as FontData | undefined,
}));

import type { FeatureContext } from '../../kernel/init/Features';
import { createRootScene, getRootScene } from '../../kernel/scene/Scene';
import type { SceneHooks } from '../../kernel/scene/SceneHooks';
import type { CMPHandle } from '../../ui/core/CMPTypes';
import { setDynamicFontHandle, type FontData } from './Fonts';
import { getTextEffectLayout } from './TextEffectLayout';
import { installTexts } from './TextInstall';
import { createTextPool, type TextPool } from './TextPool';
import { getTextPoolVariant } from './TextPoolRenderer';
import { getRegisteredTextPools, getTextPoolUpdater } from './TextRegistry';
import { loadTextRendererAsync } from './TextRendererLoad';
import { updateTexts } from './TextSystem';
import { TEXT_TABLE_BASE_FLOATS } from './TextTable';
import { TEXT_EFFECT_BITS, hasVariantEffect } from './TextVariants';
import { setTextEffectClock } from './Texts';

/** Every character a test draws, each 0.5 em wide (a space without ink); `?` the fallback */
const CHARS = ' ?-+.0123456789AMSIx';
const createFont = (id: string): FontData => {
  const codePoints = Array.from(CHARS, (char) => char.codePointAt(0)!);
  const count = codePoints.length;
  const planeRects = new Float32Array(count * 4);
  const atlasRects = new Float32Array(count * 4);
  codePoints.forEach((codePoint, i) => {
    if (codePoint === 0x20) return;
    planeRects.set([0, -0.1, 0.5, 1], i * 4);
    atlasRects.set([i / count, 0, 0.02, 0.5], i * 4);
  });
  return {
    id,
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

const digits = createFont('digits');
const sceneHooks: SceneHooks[] = [];
let now = 0;

/** One frame of the texts' system at the effects' clock `seconds` */
const stepAt = (seconds: number) => {
  now = seconds;
  m.frame++;
  updateTexts(m.frame);
};

/** A slot's row: base floats, then the effect and motion values */
const rowOf = (pool: TextPool, slot: number) => {
  const drawing = pool.drawing!;
  const { row } = drawing.slots[slot];
  const { table } = drawing.shared;
  return table.data.subarray(row * table.rowFloats, (row + 1) * table.rowFloats);
};
/** A slot's motion values by name */
const motionOf = (pool: TextPool, slot: number) => {
  const row = rowOf(pool, slot);
  const { offsets } = pool.drawing!.shared.effectLayout;
  const at = (field: keyof typeof offsets) => row[TEXT_TABLE_BASE_FLOATS + offsets[field]!];
  return {
    start: at('motionStart'),
    lifetime: at('motionLifetime'),
    fadeOut: at('motionFadeOut'),
    rise: at('motionRise'),
    drift: at('motionDrift'),
    scaleFrom: at('motionScaleFrom'),
    scaleTo: at('motionScaleTo'),
  };
};
/** The glyphs a slot draws */
const glyphsOf = (pool: TextPool, slot: number) => pool.drawing!.slots[slot].count;

describe('screen text pools', () => {
  beforeAll(async () => {
    createRootScene();
    installTexts({
      addSceneHooks: (hooks: SceneHooks) => {
        sceneHooks.push(hooks);
        return () => {};
      },
      registerComponentHooks: () => {},
      registerCorePlugin: () => {},
      onDebug: () => {},
    } as Partial<FeatureContext> as FeatureContext);
    await loadTextRendererAsync();
    m.fonts.set('digits', digits);
    // The first pool loads the pools' renderer
    createTextPool({ font: 'digits' });
    await vi.waitFor(() => expect(getTextPoolUpdater()).not.toBeNull());
  });

  beforeEach(() => {
    m.fonts.set('digits', digits);
    m.lwarn.mockClear();
    m.lerror.mockClear();
    m.hasHud = false;
    m.motion = 1;
    setTextEffectClock(() => now);
    // The previous test's pools go with a scene switch
    sceneHooks[0].exit?.('previous');
    stepAt(0);
  });

  test('createTextPool: the defaults, the refusals', () => {
    const pool = createTextPool({ font: 'digits' });
    expect(getRegisteredTextPools()).toContain(pool);
    expect(pool.id).toMatch(/^textPool_\d+$/);
    expect([
      pool.capacity,
      pool.maxGlyphs,
      pool.sizing,
      pool.size,
      pool.orientation,
      pool.anchor,
      pool.depthTest,
      pool.renderOrder,
      pool.liveCount,
    ]).toEqual([32, 8, 'SCREEN', 16, 'BILLBOARD', 'MIDDLE_CENTER', false, 1, 0]);
    expect(() => createTextPool({ font: 'missing' })).toThrow(/loadFontAsync\('missing'\)/);
    const odd = createTextPool({
      id: 'odd',
      font: 'digits',
      capacity: 0,
      maxGlyphs: 1.5,
      size: -1,
    });
    expect([odd.capacity, odd.maxGlyphs, odd.size]).toEqual([32, 8, 16]);
    expect(m.lwarn).toHaveBeenCalledTimes(3);
  });

  test('a spawn: drawn on the next frame, its glyphs, row and motion; started at that frame', () => {
    const pool = createTextPool({ font: 'digits', size: 20, rise: 2, drift: -1 });
    stepAt(1);
    expect(pool.drawing?.batch.mesh.visible).toBe(false);
    expect(pool.spawn({ text: 'MISS', position: { x: 1, y: 2, z: 3 }, color: 0xff0000 })).toBe(
      true
    );
    expect(pool.liveCount).toBe(1);
    expect(Number.isNaN(pool.slots.starts[0])).toBe(true);
    stepAt(2);
    const { mesh } = pool.drawing!.batch;
    expect([mesh.parent, mesh.visible]).toEqual([getRootScene(), true]);
    expect(hasVariantEffect(pool.drawing!.variant, 'motion')).toBe(true);
    expect(glyphsOf(pool, 0)).toBe(4);
    const row = rowOf(pool, 0);
    expect([row[3], row[7], row[11]]).toEqual([1, 2, 3]);
    expect([row[12], row[13], row[14], row[15]]).toEqual([1, 0, 0, 1]);
    expect(motionOf(pool, 0)).toEqual({
      start: 2,
      lifetime: 1,
      fadeOut: expect.closeTo(0.3, 6),
      rise: 40,
      drift: -20,
      scaleFrom: 1,
      scaleTo: 1,
    });
    // Past its lifetime: no draw, no live spawn
    stepAt(3);
    expect([pool.liveCount, mesh.visible]).toEqual([0, false]);
  });

  test('spawnNumber: formatted when drawn; a non-finite number refused, warned once', () => {
    const pool = createTextPool({ font: 'digits' });
    pool.spawnNumber(-42, { position: { x: 0, y: 0, z: 0 } });
    pool.spawnNumber(15, { position: { x: 0, y: 0, z: 0 }, sign: 'ALWAYS' });
    pool.spawnNumber(3.25, { position: { x: 0, y: 0, z: 0 }, decimals: 1, prefix: 'x' });
    expect(pool.spawnNumber(NaN, { position: { x: 0, y: 0, z: 0 } })).toBe(false);
    expect(pool.spawnNumber(Infinity, { position: { x: 0, y: 0, z: 0 } })).toBe(false);
    expect(m.lwarn).toHaveBeenCalledTimes(1);
    stepAt(1);
    // `-42`, `+15`, `x3.3` (half away from zero)
    expect([glyphsOf(pool, 0), glyphsOf(pool, 1), glyphsOf(pool, 2)]).toEqual([3, 3, 4]);
    const tile = (slot: number, glyph: number) => {
      const { batch, slots } = pool.drawing!;
      const atlas = batch.mesh.geometry.getAttribute('textAtlas') as THREE.BufferAttribute;
      return CHARS[Math.round(atlas.getX(slots[slot].start + glyph) * CHARS.length)];
    };
    expect([0, 1, 2, 3].map((glyph) => tile(2, glyph)).join('')).toBe('x3.3');
    expect([0, 1, 2].map((glyph) => tile(1, glyph)).join('')).toBe('+15');
  });

  test('the slot: an expired one, else the oldest spawn’s', () => {
    const pool = createTextPool({ font: 'digits', capacity: 2 });
    const at = { x: 0, y: 0, z: 0 };
    pool.spawn({ text: 'A', position: at, lifetime: 500 });
    pool.spawn({ text: 'AA', position: at, lifetime: 5000 });
    stepAt(1);
    // Both live: the oldest (slot 0) is taken
    pool.spawn({ text: 'AAA', position: at });
    expect(pool.slots.strings).toEqual(['AAA', 'AA']);
    stepAt(2);
    expect(motionOf(pool, 0).start).toBe(2);
    // Slot 0 (1 s) has ended at 3: it's taken again, though slot 1 is older
    stepAt(3.5);
    expect(pool.liveCount).toBe(1);
    pool.spawn({ text: 'S', position: at });
    expect(pool.slots.strings).toEqual(['S', 'AA']);
  });

  test('a spawn past maxGlyphs is cut, warned once; a missing character draws the fallback', () => {
    const pool = createTextPool({ font: 'digits', maxGlyphs: 2 });
    pool.spawn({ text: 'AAAA', position: { x: 0, y: 0, z: 0 } });
    pool.spawn({ text: 'AAA', position: { x: 0, y: 0, z: 0 } });
    stepAt(1);
    expect([glyphsOf(pool, 0), glyphsOf(pool, 1)]).toEqual([2, 2]);
    expect(m.lwarn.mock.calls.filter(([msg]) => /maxGlyphs 2/.test(msg))).toHaveLength(1);
    pool.spawn({ text: 'Z', position: { x: 0, y: 0, z: 0 } });
    stepAt(2);
    expect(m.lwarn.mock.calls.some(([msg]) => /no "Z"/.test(msg))).toBe(true);
  });

  test('the options: the pool’s defaults under a spawn’s, invalid ones warned and kept', () => {
    const pool = createTextPool({
      font: 'digits',
      color: '#00ff00',
      opacity: 0.5,
      lifetime: 2000,
      fadeOut: 400,
      scale: { from: 2 },
    });
    pool.spawn({ text: 'A', position: { x: 0, y: 0, z: 0 }, scale: { to: 0.5 }, opacity: 2 });
    pool.spawn({
      text: 'A',
      position: { x: 0, y: 0, z: 0 },
      color: new THREE.Color(0, 0, 1),
      lifetime: -1,
      fadeOut: NaN,
      rise: Infinity,
    });
    expect(m.lwarn).toHaveBeenCalledTimes(3);
    stepAt(1);
    const first = rowOf(pool, 0);
    expect([first[12], first[13], first[14], first[15]]).toEqual([0, 1, 0, 1]);
    expect(motionOf(pool, 0)).toMatchObject({
      lifetime: 2,
      fadeOut: expect.closeTo(0.4, 6),
      rise: 24,
      scaleFrom: 2,
      scaleTo: 0.5,
    });
    const second = rowOf(pool, 1);
    expect([second[12], second[13], second[14], second[15]]).toEqual([0, 0, 1, 0.5]);
    expect(motionOf(pool, 1)).toMatchObject({ lifetime: 2, rise: 24, scaleFrom: 2, scaleTo: 1 });
    // A short lifetime's fade out is its whole life (the lesser of 300 ms and it)
    const short = createTextPool({ font: 'digits' });
    short.spawn({ text: 'A', position: { x: 0, y: 0, z: 0 }, lifetime: 200 });
    stepAt(1.1);
    expect(motionOf(short, 0).fadeOut).toBeCloseTo(0.2, 6);
  });

  test('reduced motion: still for its lifetime, gone at its end', () => {
    m.hasHud = true;
    m.motion = 0;
    // The factor is read again after 60 frames
    m.frame += 100;
    const pool = createTextPool({ font: 'digits', rise: 2, drift: 1, scale: { from: 1.6, to: 1 } });
    pool.spawn({ text: 'A', position: { x: 0, y: 0, z: 0 } });
    stepAt(1);
    expect(motionOf(pool, 0)).toMatchObject({
      lifetime: 1,
      fadeOut: 0,
      rise: 0,
      drift: 0,
      scaleFrom: 1,
      scaleTo: 1,
    });
  });

  test('setEffect: a value rewrites the live rows; a new set makes the batch again, starts kept', () => {
    const pool = createTextPool({ font: 'digits', effects: { outline: { width: 0.05 } } });
    pool.spawn({ text: 'A', position: { x: 0, y: 0, z: 0 } });
    stepAt(1);
    const first = pool.drawing!;
    const outlineAt =
      TEXT_TABLE_BASE_FLOATS + getTextEffectLayout(first.variant).offsets.outlineColor!;
    pool.setEffect('outline', { color: '#ff0000' });
    stepAt(1.1);
    expect(pool.drawing).toBe(first);
    expect(rowOf(pool, 0)[outlineAt]).toBe(1);
    pool.setEffect('glow', { radius: 0.05 });
    stepAt(1.2);
    const second = pool.drawing!;
    expect(second).not.toBe(first);
    expect(first.batch.mesh.parent).toBeNull();
    expect(second.variant).toBe(getTextPoolVariant(pool));
    expect(second.variant & TEXT_EFFECT_BITS.glow).toBeTruthy();
    expect(glyphsOf(pool, 0)).toBe(1);
    expect(motionOf(pool, 0).start).toBe(1);
    expect(pool.effects).toEqual({
      outline: { width: 0.05, color: '#ff0000' },
      glow: { radius: 0.05 },
    });
  });

  test('a clock gone back drops the drawn spawns; clear() empties every slot', () => {
    const pool = createTextPool({ font: 'digits', lifetime: 10_000 });
    pool.spawn({ text: 'A', position: { x: 0, y: 0, z: 0 } });
    stepAt(5);
    expect(pool.liveCount).toBe(1);
    stepAt(1);
    expect(pool.liveCount).toBe(0);
    expect(rowOf(pool, 0)[15]).toBe(0);
    pool.spawn({ text: 'A', position: { x: 0, y: 0, z: 0 } });
    pool.spawn({ text: 'A', position: { x: 0, y: 0, z: 0 } });
    stepAt(2);
    pool.clear();
    expect(pool.liveCount).toBe(0);
    stepAt(2.1);
    expect([rowOf(pool, 0)[15], rowOf(pool, 1)[15]]).toEqual([0, 0]);
  });

  // p395 Phase 3
  test('a slot holds its spawn’s runtime glyphs until its next spawn, its clearing, a new batch or the dispose', () => {
    // `x`, the last glyph, is a runtime glyph of a dynamic font
    const dyn = { ...createFont('dyn'), staticGlyphCount: CHARS.length - 1 };
    const x = CHARS.length - 1;
    const users = new Map<number, number>();
    setDynamicFontHandle(dyn, {
      getPages: () => null,
      requestGlyph: () => false,
      useGlyphs: (glyphs, count, delta) => {
        for (let i = 0; i < count; i++) users.set(glyphs[i], (users.get(glyphs[i]) ?? 0) + delta);
      },
      dispose: () => {},
    });
    m.fonts.set('dyn', dyn);
    const pool = createTextPool({ font: 'dyn', capacity: 1, lifetime: 10_000 });
    const at = { x: 0, y: 0, z: 0 };
    pool.spawn({ text: 'xAx', position: at });
    stepAt(1);
    expect(users.get(x)).toBe(2);
    // The slot's next spawn
    pool.spawn({ text: 'A', position: at });
    stepAt(1.1);
    expect(users.get(x)).toBe(0);
    pool.spawn({ text: 'x', position: at });
    stepAt(1.2);
    pool.clear();
    stepAt(1.3);
    expect(users.get(x)).toBe(0);
    pool.spawn({ text: 'x', position: at });
    stepAt(1.4);
    // A new batch: the old one's given back, the live spawn written (and held) again
    pool.setEffect('glow', { radius: 0.05 });
    stepAt(1.5);
    expect(users.get(x)).toBe(1);
    pool.dispose();
    expect(users.get(x)).toBe(0);
    expect([...users.keys()]).toEqual([x]);
  });

  test('dispose and the scene exit: the batch freed, later spawns refused; a persistent one kept', () => {
    const pool = createTextPool({ font: 'digits' });
    const kept = createTextPool({ font: 'digits', persistent: true });
    pool.spawn({ text: 'A', position: { x: 0, y: 0, z: 0 } });
    kept.spawn({ text: 'A', position: { x: 0, y: 0, z: 0 } });
    stepAt(1);
    const { mesh } = pool.drawing!.batch;
    sceneHooks[0].exit?.('next');
    expect([pool.isDisposed, kept.isDisposed]).toEqual([true, false]);
    expect([mesh.parent, pool.drawing]).toEqual([null, null]);
    expect(getRegisteredTextPools()).toEqual([kept]);
    expect(pool.spawn({ text: 'A', position: { x: 0, y: 0, z: 0 } })).toBe(false);
    kept.dispose();
    expect(getRegisteredTextPools()).toEqual([]);
  });
});
