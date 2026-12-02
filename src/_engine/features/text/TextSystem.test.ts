import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';

const m = vi.hoisted(() => ({
  fonts: new Map<string, unknown>(),
  lerror: vi.fn(),
  lwarn: vi.fn(),
  hasHud: false,
  motion: 1,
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

import { ECSWorld, type WorldPlugin } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { FeatureContext } from '../../kernel/init/Features';
import { APP_RENDER_SYNC_ORDER, ECSSystemStage } from '../../kernel/loop/SystemStages';
import { createRootScene, getRootScene } from '../../kernel/scene/Scene';
import type { SceneHooks } from '../../kernel/scene/SceneHooks';
import type { CMPHandle } from '../../ui/core/CMPTypes';
import { addFontGlyphs } from './FontGrowth';
import { setDynamicFontHandle, setDynamicGlyphLander, type FontData } from './Fonts';
import { requestMissingTextGlyph } from './TextObjectLayout';
import { TEXT_PLATE_TILE_U } from './TextLayout';
import { TEXT_ATLAS_ATTRIBUTE, TEXT_PLANE_ATTRIBUTE } from './TextMaterial';
import type { TextObject } from './TextObject';
import { getTextUpdateQueue } from './TextRegistry';
import { getLoadedTextRenderer, loadTextRendererAsync } from './TextRendererLoad';
import { getFadingTexts, getTextBatches, updateTexts } from './TextSystem';
import { TEXT_TABLE_BASE_FLOATS } from './TextTable';
import { getTextVariant, TEXT_EFFECT_BITS } from './TextVariants';
import { installTexts } from './TextInstall';
import { textTimeUniform } from './TextEffects';
import { createText, createTextEntity, getTextForEntity, setTextEffectClock } from './Texts';
import { getElapsedTime } from '../../kernel/loop/MainLoop';

/** A space and two inked glyphs, `?` (the fallback) and `A`, each 0.5 em wide */
const createFont = (id: string): FontData => ({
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
  glyphCount: 3,
  staticGlyphCount: 3,
  codePoints: new Uint32Array([0x20, 0x3f, 0x41]),
  advances: new Float32Array([0.25, 0.5, 0.5]),
  planeRects: new Float32Array([0, 0, 0, 0, 0, -0.1, 0.5, 1, 0, -0.1, 0.5, 1]),
  atlasRects: new Float32Array([0, 0, 0, 0, 0, 0, 0.5, 0.5, 0.5, 0, 0.5, 0.5]),
  glyphIndices: new Map([
    [0x20, 0],
    [0x3f, 1],
    [0x41, 2],
  ]),
  fallbackIndex: 1,
  kerning: new Map(),
});

const sans = createFont('sans');
const mono = createFont('mono');
const sceneHooks: SceneHooks[] = [];
const plugins: WorldPlugin[] = [];
let frame = 0;

/** One frame of the texts' system */
const step = () => updateTexts(++frame);

/** The text's row in its batch's table: 3 matrix rows, then colour and opacity */
const rowOf = (text: TextObject) => {
  const slot = text.batchSlot!;
  const o = slot.row * slot.batch.table.rowFloats;
  return Array.from(slot.batch.table.data.subarray(o, o + TEXT_TABLE_BASE_FLOATS));
};
const translationOf = (text: TextObject) => {
  const row = rowOf(text);
  return [row[3], row[7], row[11]];
};
const opacityOf = (text: TextObject) => rowOf(text)[15];
/** The text's effect values in its row, after the base texels */
const effectsOf = (text: TextObject) => {
  const slot = text.batchSlot!;
  const { table } = slot.batch;
  const o = slot.row * table.rowFloats + TEXT_TABLE_BASE_FLOATS;
  return Array.from(table.data.subarray(o, o + table.rowFloats - TEXT_TABLE_BASE_FLOATS));
};

describe('the texts’ system', () => {
  beforeAll(() => {
    createRootScene();
    installTexts({
      addSceneHooks: (hooks: SceneHooks) => {
        sceneHooks.push(hooks);
        return () => {};
      },
      registerComponentHooks: (type, hooks) => ECSWorld.registerComponentHooks(type, hooks),
      registerCorePlugin: (plugin: WorldPlugin) => plugins.push(plugin),
      onDebug: () => {},
    } as Partial<FeatureContext> as FeatureContext);
  });

  beforeEach(() => {
    m.fonts.clear();
    m.fonts.set('sans', sans);
    m.fonts.set('mono', mono);
    m.lwarn.mockClear();
    m.lerror.mockClear();
    m.hasHud = false;
    m.motion = 1;
    setTextEffectClock(null);
    // The previous test's texts go, and their batches after a whole empty frame
    sceneHooks[0].exit?.('previous');
    step();
    step();
    step();
  });

  // First: the renderer's module isn't loaded yet
  test('the systems load the renderer with the first queued text, then run it', async () => {
    const addSystem = vi.fn();
    for (const plugin of plugins) plugin({ addSystem } as unknown as ECSWorld);
    const sync = addSystem.mock.calls.find(
      (call) => call[1] === 'textSyncSystem'
    )![2] as () => void;
    sync();
    expect(getLoadedTextRenderer()).toBeNull();
    const text = createText({ font: 'sans', text: 'A' });
    sync();
    expect(text.batchSlot).toBeNull();
    await loadTextRendererAsync();
    expect(getLoadedTextRenderer()?.updateTexts).toBe(updateTexts);
    sync();
    expect(text.batchSlot?.batch.glyphEnd).toBe(4);
    // A scene listing fonts awaits it (loaded here already); one without doesn't
    await expect(sceneHooks[0].assetsLoaded?.({ fonts: [{ id: 'sans' }] } as never)).resolves.toBe(
      undefined
    );
  });

  test('a text is drawn by its font’s batch in the root scene: its glyphs, its row', () => {
    const text = createText({
      font: 'sans',
      text: 'AA',
      position: { x: 1, y: 2, z: 3 },
      color: '#ff0000',
    });
    expect(getTextBatches()).toHaveLength(0);
    step();
    expect(getTextUpdateQueue()).toHaveLength(0);
    expect(text.dirtyFlags).toBe(0);
    const [batch] = getTextBatches();
    expect(batch.mesh.parent).toBe(getRootScene());
    expect([batch.font, batch.textCount, batch.glyphEnd]).toEqual([sans, 1, 4]);
    expect(batch.mesh.geometry.instanceCount).toBe(4);
    expect(batch.mesh.visible).toBe(true);
    expect(text.batchSlot?.count).toBe(2);
    // The quads: the layout's, the first 0.5 em wide from the box's left (centred: -0.5)
    const planes = batch.mesh.geometry.getAttribute(TEXT_PLANE_ATTRIBUTE).array;
    expect(planes[0]).toBeCloseTo(-0.5);
    expect(planes[4]).toBeCloseTo(0);
    expect(translationOf(text)).toEqual([1, 2, 3]);
    expect(rowOf(text).slice(12)).toEqual([1, 0, 0, 1]);
  });

  test('one key shares a batch; another font, orientation, sizing, depth test or render order is another', () => {
    const texts = [
      createText({ font: 'sans', text: 'A' }),
      createText({ font: 'sans', text: 'AA' }),
      createText({ font: 'mono', text: 'A' }),
      createText({ font: 'sans', text: 'A', orientation: 'BILLBOARD' }),
      createText({ font: 'sans', text: 'A', sizing: 'SCREEN' }),
      createText({ font: 'sans', text: 'A', depthTest: false }),
      createText({ font: 'sans', text: 'A', renderOrder: 5 }),
    ];
    step();
    expect(getTextBatches()).toHaveLength(6);
    expect(texts[0].batchSlot?.batch).toBe(texts[1].batchSlot?.batch);
    // AUTO blends
    expect(texts[0].batchSlot?.batch.variant).toBe(getTextVariant('PLANE', 'WORLD', 'BLEND'));
    expect(texts[6].batchSlot?.batch.mesh.renderOrder).toBe(5);
    expect(texts[5].batchSlot?.batch.mesh.material.depthTest).toBe(false);
  });

  test('effects: a table of their set, its rows wider; values written, a value change a row write', () => {
    const plain = createText({ font: 'sans', text: 'A' });
    const outlined = createText({
      font: 'sans',
      text: 'A',
      effects: { outline: { width: 0.05, color: '#ff0000' } },
    });
    const other = createText({ font: 'sans', text: 'AA', effects: { outline: {} } });
    step();
    const plainTable = plain.batchSlot!.batch.shared;
    const table = outlined.batchSlot!.batch.shared;
    expect(other.batchSlot?.batch).toBe(outlined.batchSlot?.batch);
    expect(table).not.toBe(plainTable);
    expect(table.variant).toBe(getTextVariant('PLANE', 'WORLD', 'BLEND', TEXT_EFFECT_BITS.outline));
    expect([plainTable.table.texelsPerRow, table.table.texelsPerRow]).toEqual([4, 5]);
    expect(effectsOf(outlined)).toEqual([1, 0, 0, expect.closeTo(0.3)]);
    expect(effectsOf(other)).toEqual([0, 0, 0, expect.closeTo(0.3)]);
    // The base texels as without effects
    expect(rowOf(outlined).slice(12)).toEqual([1, 1, 1, 1]);

    // A value: its row only, in the same batch
    table.table.flush();
    const batch = outlined.batchSlot!.batch;
    outlined.setEffect('outline', { color: '#0000ff' });
    step();
    expect(outlined.batchSlot?.batch).toBe(batch);
    expect(effectsOf(outlined).slice(0, 3)).toEqual([0, 0, 1]);
    // Another set: another table, its row written there; the outline's table empties
    outlined.setEffect('outline', null);
    other.setEffect('softness', 0.1);
    step();
    expect(outlined.batchSlot?.batch.shared).toBe(plainTable);
    expect(other.batchSlot?.batch.shared.table.texelsPerRow).toBe(6);
    expect(effectsOf(other)).toEqual([0, 0, 0, expect.closeTo(0.3), expect.closeTo(0.6), 0, 0, 0]);
    expect(batch.textCount).toBe(0);
  });

  test('a plate: its own table, its quad first in the text’s range, padding a relayout', () => {
    const plain = createText({ font: 'sans', text: 'AA' });
    const plated = createText({
      font: 'sans',
      text: 'AA',
      anchor: 'BOTTOM_CENTER',
      plate: { color: '#ff0000', opacity: 0.5, padding: { x: 0.5, y: 0.25 } },
      distanceFade: { near: 5, far: 15 },
    });
    step();
    const slot = plated.batchSlot!;
    const table = slot.batch.shared;
    expect(table).not.toBe(plain.batchSlot?.batch.shared);
    expect(table.variant).toBe(
      getTextVariant(
        'PLANE',
        'WORLD',
        'BLEND',
        TEXT_EFFECT_BITS.plate | TEXT_EFFECT_BITS.distanceFade
      )
    );
    // The plate, then the two glyphs; the text's glyph count without it
    expect([slot.count, plated.glyphCount]).toEqual([3, 2]);
    const planes = slot.batch.mesh.geometry.getAttribute(TEXT_PLANE_ATTRIBUTE).array;
    const tiles = slot.batch.mesh.geometry.getAttribute(TEXT_ATLAS_ATTRIBUTE).array;
    const o = slot.start * 4;
    expect(Array.from(planes.slice(o, o + 4))).toEqual([-1, 0, 2, 1.5]);
    expect(tiles[o]).toBe(TEXT_PLATE_TILE_U);
    expect(tiles[o + 4]).toBe(0.5);
    // Colour and opacity, the radius in the planes' unit, the fade's metres
    const { offsets } = table.effectLayout;
    const values = effectsOf(plated);
    expect(values.slice(offsets.plateColor, offsets.plateColor! + 3)).toEqual([1, 0, 0]);
    expect([values[offsets.plateOpacity!], values[offsets.plateRadius!]]).toEqual([0.5, 0.25]);
    expect([values[offsets.fadeNear!], values[offsets.fadeFar!]]).toEqual([5, 15]);

    // The padding: laid out again in its batch
    plated.setPlate({ padding: 0 });
    step();
    expect(plated.batchSlot?.batch).toBe(slot.batch);
    expect(Array.from(planes.slice(o, o + 4))).toEqual([-0.5, 0, 1, 1]);
    // An empty string: no plate either
    plated.setText('');
    step();
    expect(plated.batchSlot?.count).toBe(0);
  });

  test('a gradient’s box follows the layout', () => {
    const text = createText({ font: 'sans', text: 'A', effects: { gradient: {} } });
    step();
    const layout = text.batchSlot!.batch.shared.effectLayout;
    const box = () => {
      const e = effectsOf(text);
      return [e[layout.offsets.gradientMinY!], e[layout.offsets.gradientInvHeight!]];
    };
    // One line of 1 em, centred
    expect(box()).toEqual([-0.5, 1]);
    text.setText('A\nA');
    step();
    expect(box()[0]).toBeCloseTo(-1.125);
    expect(box()[1]).toBeCloseTo(1 / 2.25);
  });

  test('static texts: a batch per cell sharing one table; followers and SCREEN texts in the dynamic one', () => {
    const near = createText({ font: 'sans', text: 'A', position: { x: 1, y: 0, z: 1 } });
    const sameCell = createText({ font: 'sans', text: 'A', position: { x: 20, y: 5, z: 3 } });
    const far = createText({ font: 'sans', text: 'A', position: { x: 100, y: 0, z: 0 } });
    const follower = createText({ font: 'sans', text: 'A' });
    follower.attach({ to: 'OBJECT3D', object3D: new THREE.Object3D() });
    const screen = createText({ font: 'sans', text: 'A', sizing: 'SCREEN' });
    step();
    const cell = near.batchSlot!.batch;
    expect(sameCell.batchSlot?.batch).toBe(cell);
    expect(far.batchSlot?.batch).not.toBe(cell);
    expect([cell.cell, far.batchSlot?.batch.cell]).toEqual([
      { x: 0, z: 0 },
      { x: 3, z: 0 },
    ]);
    // One table and material for the static key's cells, rows apart
    expect(far.batchSlot?.batch.shared).toBe(cell.shared);
    expect(far.batchSlot?.batch.mesh.material).toBe(cell.mesh.material);
    expect(far.batchSlot?.row).not.toBe(near.batchSlot?.row);
    expect(cell.mesh.frustumCulled).toBe(true);
    // The dynamic ones: their own table (not the static rows'), drawn whole
    const dynamic = follower.batchSlot!.batch;
    expect([dynamic.cell, dynamic.mesh.frustumCulled]).toEqual([null, false]);
    expect(dynamic.shared).not.toBe(cell.shared);
    expect(screen.batchSlot?.batch.cell).toBeNull();
    expect(getTextBatches()).toHaveLength(4);
  });

  test('a cell’s bound covers its texts: their positions, boxes and scale', () => {
    const a = createText({ font: 'sans', text: 'AA', position: { x: 2, y: 1, z: 2 } });
    const b = createText({
      font: 'sans',
      text: 'AA',
      position: { x: 10, y: 1, z: 2 },
      scale: { x: 2, y: 2, z: 2 },
    });
    step();
    const sphere = a.batchSlot!.batch.mesh.geometry.boundingSphere!;
    // Each box is 1 × 1 (2 glyphs of 0.5 em, the lines 0.8 + 0.2 em), centred: corner √0.5, plus
    // the quads' 0.25 em margin; b's doubled
    const ra = Math.SQRT1_2 + 0.25;
    expect(a.batchSlot?.sphereRadius).toBeCloseTo(ra);
    expect(b.batchSlot?.sphereRadius).toBeCloseTo(2 * ra);
    expect(sphere.center.x).toBeCloseTo((2 - ra + 10 + 2 * ra) / 2);
    expect(sphere.radius).toBeCloseTo((10 + 2 * ra - (2 - ra)) / 2);
    // A longer text widens it
    a.setText('AAAAAA');
    step();
    expect(a.batchSlot?.sphereRadius).toBeGreaterThan(ra + 0.5);
    // A shadow's quads grow by its offset: the sphere by its length, again on a value change
    b.setEffect('shadow', { offset: { x: 0.3, y: -0.4 } });
    step();
    expect(b.batchSlot?.sphereRadius).toBeCloseTo(2 * (ra + 0.5));
    b.setEffect('shadow', { offset: { x: 0, y: 0 } });
    step();
    expect(b.batchSlot?.sphereRadius).toBeCloseTo(2 * ra);
    // A plate's padding likewise (the anchor's shift is in the box's corner already)
    b.setEffect('shadow', null);
    b.setPlate({ padding: { x: 0.3, y: 0.4 } });
    step();
    expect(b.batchSlot?.sphereRadius).toBeCloseTo(2 * (ra + 0.5));
  });

  test('a move inside its cell keeps its batch; across a cell’s edge it moves batch', () => {
    const text = createText({ font: 'sans', text: 'A', position: { x: 1, y: 0, z: 1 } });
    step();
    const first = text.batchSlot!.batch;
    text.setLocalTransform({ position: { x: 30, y: 0, z: 1 } });
    step();
    expect(text.batchSlot?.batch).toBe(first);
    expect(first.mesh.geometry.boundingSphere!.center.x).toBeCloseTo(30);
    text.setLocalTransform({ position: { x: 33, y: 0, z: 1 } });
    step();
    const second = text.batchSlot!.batch;
    expect(second).not.toBe(first);
    expect([second.cell, second.shared, first.textCount]).toEqual([
      { x: 1, z: 0 },
      first.shared,
      0,
    ]);
    expect(translationOf(text)).toEqual([33, 0, 1]);
    // The empty cell goes after a whole empty frame; the table stays with the other
    step();
    step();
    expect(getTextBatches()).toEqual([second]);
    expect(second.shared.batches.size).toBe(1);
    // Attached: into the dynamic batch
    text.attach({ to: 'OBJECT3D', object3D: new THREE.Object3D() });
    step();
    expect(text.batchSlot?.batch.cell).toBeNull();
  });

  test('a moving follower doesn’t mark the static texts’ table', () => {
    const still = createText({ font: 'sans', text: 'A', position: { x: 1, y: 0, z: 1 } });
    const target = new THREE.Object3D();
    const follower = createText({ font: 'sans', text: 'A' });
    follower.attach({ to: 'OBJECT3D', object3D: target });
    step();
    const staticTable = still.batchSlot!.batch.table;
    const dynamicTable = follower.batchSlot!.batch.table;
    const versions = [staticTable.texture.version, dynamicTable.texture.version];
    target.position.x = 3;
    step();
    expect([staticTable.texture.version, dynamicTable.texture.version]).toEqual([
      versions[0],
      versions[1] + 1,
    ]);
  });

  test('setText lays out its glyphs only; setColor and a move write its row only', () => {
    const text = createText({ font: 'sans', text: 'A' });
    step();
    const batch = text.batchSlot!.batch;
    const writeGlyphs = vi.spyOn(batch, 'writeGlyphs');
    const writeRow = vi.spyOn(batch.table, 'writeRow');
    text.setText('AAA');
    step();
    expect([writeGlyphs.mock.calls.length, writeRow.mock.calls.length]).toEqual([1, 0]);
    expect(text.batchSlot?.count).toBe(3);
    text.setColor('#0000ff');
    text.setLocalTransform({ position: { x: 0, y: 4, z: 0 } });
    step();
    expect([writeGlyphs.mock.calls.length, writeRow.mock.calls.length]).toEqual([1, 1]);
    expect(translationOf(text)).toEqual([0, 4, 0]);
    expect(rowOf(text).slice(12, 15)).toEqual([0, 0, 1]);
    // Nothing changed: no work
    step();
    expect([writeGlyphs.mock.calls.length, writeRow.mock.calls.length]).toEqual([1, 1]);
  });

  test('a batch move: the text drawn by the new batch, the old one disposed after an empty frame', () => {
    const text = createText({ font: 'sans', text: 'A' });
    step();
    const first = text.batchSlot!.batch;
    text.setOrientation('BILLBOARD');
    step();
    const second = text.batchSlot!.batch;
    expect(second).not.toBe(first);
    expect([first.textCount, second.textCount, second.glyphEnd]).toEqual([0, 1, 4]);
    expect(getTextBatches()).toHaveLength(2);
    step();
    expect(getTextBatches()).toContain(first);
    step();
    expect(getTextBatches()).toEqual([second]);
    expect(first.mesh.parent).toBeNull();
    // Back: a new batch of that key
    text.setOrientation('PLANE');
    step();
    expect(text.batchSlot?.batch).not.toBe(first);
  });

  test('an empty batch is kept through a scene load: the next scene’s text reuses it; disposed a frame after the load', () => {
    const text = createText({ font: 'sans', text: 'A' });
    step();
    const batch = text.batchSlot!.batch;
    sceneHooks[0].loadStart?.();
    sceneHooks[0].exit?.('previous');
    for (let i = 0; i < 4; i++) step();
    expect(batch.textCount).toBe(0);
    expect(getTextBatches()).toEqual([batch]);
    // The next scene's text of the same font and key
    const next = createText({ font: 'sans', text: 'AA' });
    step();
    expect(next.batchSlot?.batch).toBe(batch);
    // Emptied again; the load settles: gone after a whole empty frame, as outside a load
    next.dispose();
    step();
    sceneHooks[0].loadSettled?.();
    step();
    step();
    expect(getTextBatches()).toContain(batch);
    step();
    expect(getTextBatches()).toEqual([]);
    expect(batch.mesh.parent).toBeNull();
  });

  test('dispose frees the text’s glyphs: the others move down', () => {
    const a = createText({ font: 'sans', text: 'AAA' });
    const b = createText({ font: 'sans', text: 'A' });
    step();
    const batch = b.batchSlot!.batch;
    expect([b.batchSlot?.start, batch.glyphEnd]).toEqual([4, 8]);
    a.dispose();
    step();
    expect(a.batchSlot).toBeNull();
    expect([b.batchSlot?.start, batch.glyphEnd, batch.textCount]).toEqual([0, 4, 1]);
  });

  test('the effects’ clock: the main loop’s time, else the app’s', () => {
    step();
    expect(textTimeUniform.value).toBe(getElapsedTime());
    let seconds = 12.5;
    setTextEffectClock(() => seconds);
    step();
    expect(textTimeUniform.value).toBe(12.5);
    seconds = 13;
    step();
    expect(textTimeUniform.value).toBe(13);
    setTextEffectClock(null);
    step();
    expect(textTimeUniform.value).toBe(getElapsedTime());
  });

  describe('fades', () => {
    let seconds = 10;
    beforeEach(() => {
      seconds = 10;
      setTextEffectClock(() => seconds);
    });
    /** A frame at the effects' clock's `at` seconds */
    const stepAt = (at: number) => {
      seconds = at;
      step();
    };

    test('a fade in: transparent on its first frame, ease-out on the effects’ clock, then off the list', () => {
      const text = createText({ font: 'sans', text: 'A', opacity: 0.5, fadeIn: 1000 });
      expect(getFadingTexts()).toHaveLength(0);
      stepAt(10);
      expect(getFadingTexts()).toEqual([text]);
      expect(opacityOf(text)).toBe(0);
      stepAt(10.5);
      // 1 − (1 − 0.5)²
      expect(opacityOf(text)).toBeCloseTo(0.5 * 0.75);
      expect(text.opacity).toBe(0.5);
      stepAt(11);
      expect(opacityOf(text)).toBe(0.5);
      expect([getFadingTexts().length, text.fadeIndex, text.fadeOpacity]).toEqual([0, -1, 1]);
      // Nothing per frame from then on: a colour change writes the full opacity
      text.setOpacity(0.25);
      stepAt(12);
      expect(opacityOf(text)).toBe(0.25);
    });

    test('a fade out: live until its end, then disposed, its glyphs freed the next frame', () => {
      const text = createText({ font: 'sans', text: 'A' });
      stepAt(10);
      const batch = text.batchSlot!.batch;
      text.dispose({ fade: 1000 });
      stepAt(10);
      expect(opacityOf(text)).toBe(1);
      stepAt(10.5);
      expect(opacityOf(text)).toBeCloseTo(0.25);
      expect([text.isFadingOut, text.isDisposed]).toEqual([true, false]);
      stepAt(11);
      expect(opacityOf(text)).toBe(0);
      expect([text.isFadingOut, text.isDisposed]).toEqual([false, true]);
      expect(getFadingTexts()).toHaveLength(0);
      stepAt(11.1);
      expect([text.batchSlot, batch.textCount]).toEqual([null, 0]);
    });

    test('a text entity faded out: its entity deleted at the end', () => {
      const world = new ECSWorld({ id: 'textFades' });
      const entityId = createTextEntity({ text: 'A', font: 'sans' }, { world });
      const text = getTextForEntity(entityId, world)!;
      stepAt(10);
      text.dispose({ fade: 500 });
      // Started by the system's next frame
      stepAt(10.25);
      stepAt(10.5);
      expect(world.isAlive(entityId)).toBe(true);
      stepAt(10.75);
      expect(world.isAlive(entityId)).toBe(false);
      expect(text.isDisposed).toBe(true);
    });

    test('a fade out interrupting a fade in starts where it was, over its whole duration', () => {
      const text = createText({ font: 'sans', text: 'A', fadeIn: 1000 });
      stepAt(10);
      stepAt(10.5);
      expect(opacityOf(text)).toBeCloseTo(0.75);
      text.dispose({ fade: 1000 });
      stepAt(10.5);
      expect(getFadingTexts()).toEqual([text]);
      expect(opacityOf(text)).toBeCloseTo(0.75);
      stepAt(11);
      expect(opacityOf(text)).toBeCloseTo(0.75 * 0.25);
      stepAt(11.5);
      expect(text.isDisposed).toBe(true);
    });

    test('a clock that goes back restarts the fade there; texts fading together keep their own', () => {
      const a = createText({ font: 'sans', text: 'A', fadeIn: 1000 });
      stepAt(10);
      const b = createText({ font: 'sans', text: 'A', fadeIn: 2000 });
      stepAt(10.5);
      expect(getFadingTexts()).toEqual([a, b]);
      stepAt(5);
      expect([opacityOf(a), opacityOf(b)].map((o) => +o.toFixed(4))).toEqual([0.75, 0]);
      stepAt(5.5);
      expect(opacityOf(a)).toBeCloseTo(0.75 + 0.25 * 0.75);
      expect(opacityOf(b)).toBeCloseTo(1 - 0.75 * 0.75);
      stepAt(6);
      expect(getFadingTexts()).toEqual([b]);
      expect(b.fadeIndex).toBe(0);
    });

    test('reduced motion: the durations × the HUD root’s motion factor, 0 instant', () => {
      m.hasHud = true;
      m.motion = 0;
      const shown = createText({ font: 'sans', text: 'A', fadeIn: 1000 });
      stepAt(10);
      expect(opacityOf(shown)).toBe(1);
      expect(getFadingTexts()).toHaveLength(0);
      shown.dispose({ fade: 1000 });
      stepAt(10);
      expect(shown.isDisposed).toBe(true);

      m.motion = 0.5;
      const half = createText({ font: 'sans', text: 'A', fadeIn: 1000 });
      stepAt(10);
      stepAt(10.25);
      expect(opacityOf(half)).toBeCloseTo(0.75);
      stepAt(10.5);
      expect(getFadingTexts()).toHaveLength(0);
    });

    test('the scene exit disposes a fading text, which leaves the list', () => {
      const text = createText({ font: 'sans', text: 'A', fadeIn: 1000 });
      stepAt(10);
      sceneHooks[0].exit?.('scene');
      expect(text.isDisposed).toBe(true);
      stepAt(10.1);
      expect(getFadingTexts()).toHaveLength(0);
    });
  });

  test('a hidden text’s row has opacity 0 (its quads collapse)', () => {
    const text = createText({ font: 'sans', text: 'A', opacity: 0.5 });
    step();
    expect(opacityOf(text)).toBe(0.5);
    text.setVisible(false);
    step();
    expect(opacityOf(text)).toBe(0);
  });

  test('an attached text’s row follows its Object3D’s pose this frame, written only when it moved', () => {
    const parent = new THREE.Object3D();
    parent.position.set(10, 0, 0);
    const target = new THREE.Object3D();
    target.position.set(5, 0, 0);
    parent.add(target);
    const text = createText({ font: 'sans', text: 'A', position: { x: 0, y: 1, z: 0 } });
    text.attach({ to: 'OBJECT3D', object3D: target });
    step();
    expect(translationOf(text)).toEqual([15, 1, 0]);
    // No render ran: the system updates the world matrix itself
    target.position.x = 6;
    step();
    expect(translationOf(text)).toEqual([16, 1, 0]);
    const table = text.batchSlot!.batch.table;
    const version = table.texture.version;
    step();
    expect(table.texture.version).toBe(version);
    // Back to world space: no longer following
    text.attach({ to: 'WORLD' });
    step();
    target.position.x = 100;
    step();
    expect(translationOf(text)).toEqual([0, 1, 0]);
  });

  test('follow POSITION: the target’s world position only, the text’s own transform in world axes', () => {
    const parent = new THREE.Object3D();
    parent.position.set(10, 0, 0);
    parent.rotation.set(0, 0, Math.PI / 2);
    parent.scale.setScalar(3);
    const target = new THREE.Object3D();
    target.position.set(1, 0, 0);
    parent.add(target);
    const text = createText({ font: 'sans', text: 'A', position: { x: 0, y: 1, z: 0 } });
    text.attach({ to: 'OBJECT3D', object3D: target, follow: 'POSITION' });
    step();
    // The target is at (10, 3, 0) (its parent turned and scaled); the offset stays world up
    const [x, y, z] = translationOf(text);
    expect([x, y, z].map((v) => Math.round(v * 1e5) / 1e5)).toEqual([10, 4, 0]);
    // The basis is the text's own: no turn, no scale
    const row = rowOf(text);
    expect([row[0], row[1], row[5], row[10]]).toEqual([1, 0, 1, 1]);
    // TRANSFORM (the default) takes the whole matrix
    text.attach({ to: 'OBJECT3D', object3D: target });
    step();
    expect(rowOf(text)[0]).toBeCloseTo(0, 6);
    expect(rowOf(text)[4]).toBeCloseTo(3, 6);
  });

  test('a text entity follows its entity and hides with its Object3D', () => {
    const world = new ECSWorld({ id: 'textSystemEntities' });
    const entityId = createTextEntity(
      { font: 'sans', text: 'A', position: { x: 0, y: 2, z: 0 } },
      { world }
    );
    const text = getTextForEntity(entityId, world)!;
    step();
    expect(translationOf(text)).toEqual([0, 2, 0]);
    const object = world.getComponent(entityId, ComponentType.OBJECT3D)!.value;
    object.position.set(3, 2, 1);
    object.visible = false;
    step();
    expect(translationOf(text)).toEqual([3, 2, 1]);
    expect(opacityOf(text)).toBe(0);
    world.deleteEntity(entityId);
    step();
    expect(text.isDisposed).toBe(true);
    expect(text.batchSlot).toBeNull();
  });

  test('a text attached to an entity that’s gone is hidden, warned once', () => {
    const world = new ECSWorld({ id: 'textSystemGone' });
    const entityId = world.createEntity();
    world.addComponent(entityId, ComponentType.OBJECT3D, {
      value: new THREE.Object3D(),
      _lastVersion: -1,
    });
    const text = createText({ font: 'sans', text: 'A' });
    text.attach({ to: 'ENTITY', entityId, world });
    step();
    expect(opacityOf(text)).toBe(1);
    world.deleteEntity(entityId);
    step();
    step();
    expect(opacityOf(text)).toBe(0);
    expect(m.lwarn).toHaveBeenCalledOnce();
    expect(m.lwarn.mock.calls[0][0]).toMatch(/attached to an entity that's gone/);
    text.setColor('#00ff00');
    step();
    expect(m.lwarn).toHaveBeenCalledOnce();
  });

  test('its systems: APP_RENDER_SYNC after the poses, MAIN while the app loop is paused', () => {
    const addSystem = vi.fn();
    for (const plugin of plugins) plugin({ addSystem } as unknown as ECSWorld);
    expect(addSystem).toHaveBeenCalledWith(
      ECSSystemStage.APP_RENDER_SYNC,
      'textSyncSystem',
      expect.any(Function),
      APP_RENDER_SYNC_ORDER.TEXT_SYNC
    );
    expect(addSystem).toHaveBeenCalledWith(
      ECSSystemStage.MAIN,
      'textPausedSyncSystem',
      expect.any(Function)
    );
    expect(APP_RENDER_SYNC_ORDER.TEXT_SYNC).toBeLessThan(APP_RENDER_SYNC_ORDER.POSE_CONSUMERS);
  });

  // p395 Phase 2 step 5
  describe("a dynamic font's glyphs", () => {
    const ZHE = 0x416;
    /** A dynamic stand-in: the code points asked for, the ones that won't come, the frames'
     * landings, each glyph's users; `grow` adds Ж on the next landing */
    const createDynamic = () => {
      const font = { ...createFont('dyn'), glyphIndices: new Map(sans.glyphIndices) };
      const state = {
        asked: [] as number[],
        failed: new Set<number>(),
        landings: 0,
        grow: false,
        users: new Map<number, number>(),
      };
      setDynamicFontHandle(font, {
        getPages: () => null,
        requestGlyph: (codePoint) => {
          state.asked.push(codePoint);
          return !state.failed.has(codePoint);
        },
        useGlyphs: (glyphs, count, delta) => {
          for (let i = 0; i < count; i++) {
            state.users.set(glyphs[i], (state.users.get(glyphs[i]) ?? 0) + delta);
          }
        },
        dispose: () => {},
      });
      setDynamicGlyphLander(() => {
        state.landings++;
        if (!state.grow) return [];
        state.grow = false;
        const glyphs = Float32Array.from([ZHE, 0.6, -0.05, -0.1, 0.6, 0.8, 40, 44]);
        addFontGlyphs(
          font,
          { glyphs, pixels: new Uint8Array(0), missing: [] },
          [{ page: 0, x: 64, y: 0 }],
          2048
        );
        return [font];
      });
      m.fonts.set('dyn', font);
      return { font, state };
    };
    /** Each quad's atlas u in the text's range */
    const tileUs = (text: TextObject) => {
      const slot = text.batchSlot!;
      const tiles = slot.batch.mesh.geometry.getAttribute(TEXT_ATLAS_ATTRIBUTE).array;
      return Array.from({ length: text.glyphCount }, (_, i) => tiles[(slot.start + i) * 4]);
    };

    test('a missing glyph is asked for, not warned; the text lays out again in the frame its font grows', () => {
      const { state } = createDynamic();
      const text = createText({ font: 'dyn', text: 'AЖ' });
      step();
      expect(state.asked).toEqual([ZHE]);
      expect(m.lwarn).not.toHaveBeenCalled();
      // The fallback meanwhile (its tile's u 0)
      expect(tileUs(text)).toEqual([0.5, 0]);
      step();
      expect(text.dirtyFlags).toBe(0);
      state.grow = true;
      step();
      expect(tileUs(text)[1]).toBeCloseTo(2 + 64 / 2048, 5);
      // Laid out with the glyph: nothing asked again
      expect(state.asked).toEqual([ZHE]);
    });

    test('the glyphs are added once a frame, whatever the worlds', () => {
      const { state } = createDynamic();
      step();
      const before = state.landings;
      updateTexts(frame);
      expect(state.landings).toBe(before);
      step();
      expect(state.landings).toBe(before + 1);
    });

    test('a disposed text, or one in another font now, isn’t laid out again; one that won’t come isn’t waited for', () => {
      const { state } = createDynamic();
      const gone = createText({ font: 'dyn', text: 'Ж' });
      const moved = createText({ font: 'dyn', text: 'Ж' });
      state.failed.add(0x4e00);
      const never = createText({ font: 'dyn', text: '一' });
      step();
      gone.dispose();
      moved.setFont('sans');
      step();
      expect([moved.dirtyFlags, never.dirtyFlags]).toEqual([0, 0]);
      state.grow = true;
      step();
      // Only the moved text laid out again: by its font change, not the growth (sans lacks Ж)
      expect(getTextUpdateQueue()).toHaveLength(0);
      expect(tileUs(moved)).toEqual([0]);
      expect(tileUs(never)).toEqual([0]);
      // The dynamic font warns about what won't come itself; a static one is warned here
      expect(m.lwarn).toHaveBeenCalledTimes(1);
      expect(m.lwarn.mock.calls[0][0]).toMatch(/"sans" has no "Ж"/);
    });

    test("pools' and debug text's handler: a dynamic font asked (whether it's coming), a static one warned", () => {
      const { state } = createDynamic();
      state.failed.add(0x4e00);
      const dyn = m.fonts.get('dyn') as FontData;
      expect(requestMissingTextGlyph(dyn, ZHE)).toBe(true);
      expect(requestMissingTextGlyph(dyn, 0x4e00)).toBe(false);
      expect(m.lwarn).not.toHaveBeenCalled();
      // Я: the warnings are once per character and font, and the test before warned Ж
      expect(requestMissingTextGlyph(sans, 0x42f)).toBe(false);
      expect(m.lwarn).toHaveBeenCalledTimes(1);
    });

    // p395 Phase 3 (last: its font change warns that sans has no Ж, once per character)
    test('a text holds the runtime glyphs its layout draws, given back at its next layout, a font change and its disposal', () => {
      const { font, state } = createDynamic();
      const zhe = font.glyphCount;
      const text = createText({ font: 'dyn', text: 'AЖЖ' });
      const other = createText({ font: 'dyn', text: 'Ж' });
      step();
      state.grow = true;
      step();
      expect(state.users.get(zhe)).toBe(3);
      text.setText('A');
      step();
      expect(state.users.get(zhe)).toBe(1);
      text.setText('ЖA');
      step();
      expect(state.users.get(zhe)).toBe(2);
      other.setFont('sans');
      step();
      expect(state.users.get(zhe)).toBe(1);
      text.dispose();
      step();
      expect(state.users.get(zhe)).toBe(0);
      // Atlas glyphs are never held
      expect([...state.users.keys()]).toEqual([zhe]);
    });
  });
});
