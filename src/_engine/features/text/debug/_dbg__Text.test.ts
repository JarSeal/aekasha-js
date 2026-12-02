import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';

// p392 D2, D7: the text edit window's model, the scene texts' save source, the atlas view, the box
// overlay and the tab's rows; p395 Phase 3: a dynamic font's figures and row (its state stood in
// for). `AEK_debugTexts`, the generated data, the fonts, the camera, the undo history and the
// dynamic fonts' state are this test's.
const m = vi.hoisted(() => ({
  store: {} as Record<string, unknown>,
  scenes: {} as Record<string, unknown>,
  fonts: new Map<string, unknown>(),
  camera: null as unknown,
  recorded: [] as { type: string; payload: unknown }[],
  dynamic: new Map<string, unknown>(),
}));
vi.mock(import('../../../kernel/config/Config'), async (importOriginal) => {
  const original = await importOriginal();
  return Object.defineProperties({ ...original }, { IS_DEBUG_ENV: { get: () => true } });
});
vi.mock(import('../../../utils/LocalAndSessionStorage'), async (importOriginal) => ({
  ...(await importOriginal()),
  lsGetItem: (key: string) => structuredClone(m.store[key] ?? {}) as never,
  lsSetItem: (key: string, value: unknown) => {
    m.store[key] = structuredClone(value);
  },
  lsRemoveItem: (key: string) => {
    delete m.store[key];
  },
}));
vi.mock(import('../../../kernel/scene/Scene'), async (importOriginal) => ({
  ...(await importOriginal()),
  getGeneratedAppData: () => ({ scenes: m.scenes }) as never,
  getCurrentSceneId: () => 'scene',
}));
vi.mock(import('../Fonts'), async (importOriginal) => ({
  ...(await importOriginal()),
  getFont: (id: string) => m.fonts.get(id) as FontData | undefined,
  getLoadedFonts: () => m.fonts as Map<string, FontData>,
}));
vi.mock(import('./_dbg__DynamicFontInfo'), async (importOriginal) => ({
  ...(await importOriginal()),
  getDynamicFontDebugInfo: (font: FontData) =>
    (m.dynamic.get(font.id) as DynamicFontDebugInfo | undefined) ?? null,
}));
vi.mock(import('../../../kernel/camera/Camera'), async (importOriginal) => ({
  ...(await importOriginal()),
  getActiveCamera: () => m.camera as THREE.Camera,
}));
vi.mock(import('../../../debug/_dbg__UndoRedo'), async (importOriginal) => ({
  ...(await importOriginal()),
  _recordUndoRedoAction: (type: string, _label: string, payload: unknown) => {
    m.recorded.push({ type, payload });
  },
}));

import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import type { FeatureContext } from '../../../kernel/init/Features';
import { createRootScene } from '../../../kernel/scene/Scene';
import type { SceneHooks } from '../../../kernel/scene/SceneHooks';
import type { LineWriter } from '../../lines/LineWriter';
import type { DynamicFontDebugInfo } from './_dbg__DynamicFontInfo';
import type { FontData } from '../Fonts';
import { installTexts } from '../TextInstall';
import { spawnSceneTexts } from '../TextSceneSpawn';
import type { TextEntityDef } from '../TextSchema';
import { createText, getText, getTextForEntity } from '../Texts';
import { LS_TEXTS_KEY, TEXT_EDIT_KEYS } from './TextDebugStorage';
import {
  flipImageRows,
  formatCharacters,
  getDynamicFontFigures,
  toAtlasView,
} from './_dbg__TextAtlasWindow';
import { writeTextBoxes } from './_dbg__TextBoxes';
import {
  applyTextValue,
  clearTextEdits,
  finishTextEdit,
  readTextValue,
  TEXT_EDIT_ACTION,
} from './_dbg__TextEdits';
import { collectTextChanges } from './_dbg__TextSave';
import { getFontListData, getTextListData } from './_dbg__TextTab';

const createFont = (id: string, type: FontData['type'] = 'MTSDF'): FontData => ({
  id,
  type,
  atlas: {} as THREE.Texture,
  atlasWidth: 64,
  atlasHeight: 32,
  size: 48,
  pxRange: 8,
  metrics: {
    ascender: 0.8,
    descender: -0.2,
    lineHeight: 1.25,
    underlineY: -0.1,
    underlineThickness: 0.05,
  },
  glyphCount: 2,
  staticGlyphCount: 2,
  codePoints: new Uint32Array([0x3f, 0x41]),
  advances: new Float32Array([0.5, 0.5]),
  planeRects: new Float32Array([0, -0.1, 0.5, 1, 0, -0.1, 0.5, 1]),
  atlasRects: new Float32Array([0, 0, 0.5, 0.5, 0.5, 0, 0.5, 0.5]),
  glyphIndices: new Map([
    [0x3f, 0],
    [0x41, 1],
  ]),
  fallbackIndex: 0,
  kerning: new Map(),
});

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID });
const sceneHooks: SceneHooks[] = [];
const SCENE_PATH = 'src/app/scenes/scene/scene.scene.json';

/** The scene's JSON text `sign` as the dev data has it, and the file's */
const SIGN: TextEntityDef = {
  id: 'sign',
  font: 'sans',
  text: 'EXIT',
  size: 0.5,
  color: '#ff0000',
  position: { x: 1, y: 2, z: 3 },
};

const spawnSign = (def: TextEntityDef = SIGN) => {
  const [entityId] = spawnSceneTexts({ id: 'scene', texts: [def] });
  return getTextForEntity(entityId)!;
};
const edits = () => (m.store[LS_TEXTS_KEY] as Record<string, Record<string, unknown>>)?.scene;

beforeAll(() => {
  createRootScene();
  installTexts({
    addSceneHooks: (hooks: SceneHooks) => {
      sceneHooks.push(hooks);
      return () => {};
    },
    registerComponentHooks: (type, hooks) => ECSWorld.registerComponentHooks(type, hooks),
    registerCorePlugin: () => {},
    onDebug: () => {},
  } as Partial<FeatureContext> as FeatureContext);
});

beforeEach(() => {
  m.fonts.clear();
  m.fonts.set('sans', createFont('sans'));
  m.fonts.set('mono', createFont('mono', 'SDF'));
  m.scenes = { scene: { texts: [SIGN], __sourcePath: SCENE_PATH } };
  m.store = {};
  m.recorded = [];
});

afterEach(() => {
  sceneHooks[0].exit?.('scene');
  world.clearWorld();
});

describe('the edit model', () => {
  test('every field reads and writes in its JSON form, the place on the entity', () => {
    const text = spawnSign();
    const values: Record<string, unknown> = {
      text: 'A\nA',
      font: 'mono',
      size: 2,
      sizing: 'SCREEN',
      orientation: 'BILLBOARD',
      color: '#00ff80',
      opacity: 0.5,
      align: 'LEFT',
      anchor: 'TOP_LEFT',
      maxWidth: 3,
      lineHeight: 1.5,
      letterSpacing: 0.1,
      depthTest: false,
      renderOrder: 4,
      blend: 'ALPHA_TO_COVERAGE',
      visible: false,
      position: { x: 4, y: 5, z: 6 },
      rotation: { x: 0, y: 0.5, z: 0 },
    };
    expect(Object.keys(values)).toEqual([...TEXT_EDIT_KEYS]);
    for (const key of TEXT_EDIT_KEYS) {
      applyTextValue(text, key, values[key]);
      expect(readTextValue(text, key)).toEqual(values[key]);
    }
    const entityId = text.entityBinding!.entityId;
    expect(world.getComponent(entityId, ComponentType.TRANSFORM)?.position.toArray()).toEqual([
      4, 5, 6,
    ]);
    // None: back to no wrapping and the font's line height
    applyTextValue(text, 'maxWidth', null);
    applyTextValue(text, 'lineHeight', null);
    expect([text.maxWidth, text.lineHeight]).toEqual([Infinity, 1.25]);
  });

  test("a code text's place is its own transform, and its edits aren't kept", () => {
    const text = createText({ id: 'code', font: 'sans', position: { x: 1, y: 0, z: 0 } });
    applyTextValue(text, 'position', { x: 2, y: 0, z: 0 });
    expect(text.position.x).toBe(2);
    finishTextEdit(text, 'position', { x: 1, y: 0, z: 0 }, { x: 2, y: 0, z: 0 });
    expect(m.store[LS_TEXTS_KEY]).toBeUndefined();
    expect(m.recorded).toHaveLength(1);
  });

  test("a JSON text's finished edit is kept and recorded; back to the scene's value it's dropped", () => {
    const text = spawnSign();
    applyTextValue(text, 'text', 'ENTRY');
    finishTextEdit(text, 'text', 'EXIT', 'ENTRY');
    expect(edits()).toEqual({ sign: { text: 'ENTRY' } });
    expect(m.recorded).toEqual([
      {
        type: TEXT_EDIT_ACTION,
        payload: { sceneId: 'scene', textId: 'sign', key: 'text', prev: 'EXIT', next: 'ENTRY' },
      },
    ]);
    finishTextEdit(text, 'text', 'ENTRY', 'EXIT');
    expect(m.store[LS_TEXTS_KEY]).toBeUndefined();
    // A default the JSON leaves out is the scene's too
    finishTextEdit(text, 'align', 'LEFT', 'CENTER');
    expect(m.store[LS_TEXTS_KEY]).toBeUndefined();
  });

  test('the spawn makes a JSON text with its kept edits (a rotation over a quaternion)', () => {
    m.store[LS_TEXTS_KEY] = {
      scene: { quat: { text: 'Edited', rotation: { x: 0, y: 1, z: 0 } } },
    };
    const text = spawnSign({
      id: 'quat',
      font: 'sans',
      text: 'Saved',
      quaternion: { x: 0, y: 0, z: 0, w: 1 },
    });
    expect(text.text).toBe('Edited');
    expect(readTextValue(text, 'rotation')).toEqual({ x: 0, y: 1, z: 0 });
    clearTextEdits('scene', 'quat');
    expect(m.store[LS_TEXTS_KEY]).toBeUndefined();
  });
});

describe('the save source', () => {
  /** The file as written: the dev data's text, no entry */
  const file = (extra: Record<string, unknown> = {}) => ({
    id: 'scene',
    texts: [{ ...SIGN, ...extra }],
  });

  test('a kept edit is a change of the scene; its entry item has the id, the font and the change', () => {
    m.store[LS_TEXTS_KEY] = { scene: { sign: { text: 'ENTRY', size: 0.5 } } };
    const [change] = collectTextChanges();
    expect(change).toMatchObject({
      id: 'scene:sign',
      sceneId: 'scene',
      path: SCENE_PATH,
      summary: ['texts.sign.text'],
    });
    expect(change.build({ json: file(), path: SCENE_PATH } as never)).toEqual({
      saveData: {
        sceneId: 'scene',
        entry: { texts: [{ id: 'sign', font: 'sans', text: 'ENTRY' }] },
      },
    });
  });

  test('merged into the latest entry by id; a file quaternion gets the rotation as one', () => {
    m.store[LS_TEXTS_KEY] = { scene: { sign: { rotation: { x: 0, y: Math.PI / 2, z: 0 } } } };
    const json = {
      ...file({ quaternion: { x: 0, y: 0, z: 0, w: 1 } }),
      __saveData: {
        scene: [
          {
            texts: [
              { id: 'other', font: 'sans', text: 'x' },
              { id: 'sign', font: 'sans', opacity: 0.5 },
            ],
          },
        ],
      },
    };
    const write = collectTextChanges()[0].build({ json, path: SCENE_PATH } as never) as unknown as {
      saveData: { entry: { texts: Record<string, unknown>[] } };
    };
    const [other, sign] = write.saveData.entry.texts;
    expect(other).toEqual({ id: 'other', font: 'sans', text: 'x' });
    expect(sign).toMatchObject({ id: 'sign', font: 'sans', opacity: 0.5 });
    expect(sign.rotation).toBeUndefined();
    const q = sign.quaternion as { y: number; w: number };
    expect([q.y, q.w].map((v) => Number(v.toFixed(6)))).toEqual([0.707107, 0.707107]);
  });

  test('no change for edits the scene has; a text the JSON lacks is unsaveable', () => {
    m.store[LS_TEXTS_KEY] = { scene: { sign: { text: 'EXIT' }, code: { text: 'x' } } };
    const changes = collectTextChanges();
    expect(changes.map((change) => change.id)).toEqual(['scene:code']);
    expect(changes[0].unsaveable).toBe("not in the scene JSON's texts");
  });
});

describe('the atlas view', () => {
  test('the median, each channel as grey, the RGB, opaque; an SDF atlas its red', () => {
    const texel = (channel: Parameters<typeof toAtlasView>[1], isSdf = false) => [
      ...toAtlasView(
        new Uint8ClampedArray([200, 100, 50, 30]),
        channel,
        isSdf,
        new Uint8ClampedArray(4)
      ),
    ];
    expect(texel('MEDIAN')).toEqual([100, 100, 100, 255]);
    expect(texel('G')).toEqual([100, 100, 100, 255]);
    expect(texel('A')).toEqual([30, 30, 30, 255]);
    expect(texel('RGB')).toEqual([200, 100, 50, 255]);
    expect(texel('MEDIAN', true)).toEqual([200, 200, 200, 255]);
  });
});

describe('the atlas read-back', () => {
  // p395 Phase 3: the preview's read-back of a font's atlas (v from the top) is upside down
  test('its rows turned over, an odd row count’s middle row kept', () => {
    const rows = (n: number) =>
      Uint8ClampedArray.from({ length: n * 8 }, (_, i) => Math.floor(i / 8));
    expect([...flipImageRows(rows(3), 2, 3)]).toEqual([...rows(3)].reverse());
    expect([...flipImageRows(rows(4), 2, 4)].filter((_, i) => i % 8 === 0)).toEqual([3, 2, 1, 0]);
  });
});

describe('the box overlay', () => {
  /** The overlay's segments' ends, rounded */
  const draw = () => {
    const segments: number[][] = [];
    const writer = {
      vec: (a: THREE.Vector3, b: THREE.Vector3) =>
        segments.push(
          [...a.toArray(), ...b.toArray()].map((v) => Math.round(v * 1000) / 1000 || 0)
        ),
    } as unknown as LineWriter;
    return { count: writeTextBoxes(writer, 500), segments };
  };
  const boxed = (props: Parameters<typeof createText>[0]) => {
    const text = createText(props);
    (text.bounds as THREE.Box3).set(new THREE.Vector3(-1, -0.5, 0), new THREE.Vector3(1, 0.5, 0));
    // A glyph count, as the layout gives it
    Object.defineProperty(text, 'glyphCount', { value: 2 });
    return text;
  };

  beforeEach(() => {
    const camera = new THREE.PerspectiveCamera(90, 1, 0.1, 100);
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    m.camera = camera;
  });

  test('a PLANE text: its box in its transform', () => {
    boxed({
      id: 'plane',
      font: 'sans',
      position: { x: 1, y: 2, z: 3 },
      scale: { x: 2, y: 1, z: 1 },
    });
    const { count, segments } = draw();
    expect(count).toBe(1);
    expect(segments[0]).toEqual([-1, 1.5, 3, 3, 1.5, 3]);
    expect(segments[2]).toEqual([3, 2.5, 3, -1, 2.5, 3]);
  });

  test("a BILLBOARD text faces the camera; a SCREEN text's box is in CSS pixels", () => {
    const camera = m.camera as THREE.PerspectiveCamera;
    camera.position.set(10, 0, 0);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    boxed({ id: 'bb', font: 'sans', orientation: 'BILLBOARD' });
    // Seen from +x: its right is -z
    expect(draw().segments[0]).toEqual([0, -0.5, 1, 0, -0.5, -1]);
    getText('bb')!.dispose();
    // 10 m away, fov 90 over 500 px: 20 m / 500 px, a 2 px box 0.08 m wide
    boxed({ id: 'screen', font: 'sans', sizing: 'SCREEN', orientation: 'BILLBOARD' });
    expect(draw().segments[0]).toEqual([0, -0.02, 0.04, 0, -0.02, -0.04]);
  });

  test('a hidden or empty text has no box', () => {
    boxed({ id: 'hidden', font: 'sans', visible: false });
    createText({ id: 'empty', font: 'sans' });
    expect(draw().count).toBe(0);
  });
});

describe("the tab's rows", () => {
  test('the texts by search (id, name, string), the fonts', () => {
    createText({ id: 'a', font: 'sans', text: 'North gate' });
    createText({ id: 'b', name: 'Exit sign', font: 'mono', text: 'EXIT' });
    expect(getTextListData('').map((row) => row.itemId)).toEqual(['a', 'b']);
    expect(getTextListData('north').map((row) => row.itemId)).toEqual(['a']);
    expect(getTextListData('SIGN').map((row) => row.itemId)).toEqual(['b']);
    expect(getTextListData('B')[0]).toMatchObject({ badge: 'PL', subTitle: '[b]' });
    expect(getFontListData().map((row) => [row.itemId, row.badge])).toEqual([
      ['sans', 'MTSDF'],
      ['mono', 'SDF'],
    ]);
  });

  // p395 Phase 3
  test("a dynamic font's row, figures and character lists", () => {
    const sans = m.fonts.get('sans') as FontData;
    const info: DynamicFontDebugInfo = {
      maxPages: 4,
      pages: {} as THREE.DataArrayTexture,
      pageCount: 2,
      pageSize: 2048,
      runtimeGlyphs: 40,
      onPages: 38,
      inUse: 30,
      idle: 6,
      fresh: 2,
      queued: [0x416, 0x42f],
      inFlight: 64,
      arrived: 12,
      failed: [],
      noRoom: [],
      evictedCount: 7,
      recentEvicted: Array.from({ length: 34 }, (_, i) => 0x410 + i),
      kerning: 'LOADED',
      subsetUrl: '/aek-assets/sans.subset.ttf',
      isBroken: false,
    };
    m.dynamic.set('sans', info);
    try {
      expect(getFontListData()[0]).toMatchObject({
        badge: 'MTSDF · dynamic',
        suffix: `${sans.staticGlyphCount} + 40 glyphs`,
      });
      expect(getFontListData()[0].description).toMatch(/; 2 of 4 pages$/);
      expect(getDynamicFontFigures(sans, info)).toEqual({
        Glyphs: `${sans.staticGlyphCount} in the atlas, 40 made at runtime`,
        Pages: '2 of 4, 2048 × 2048',
        'On the pages': '38: 30 in use, 6 idle, 2 just added',
        Requests: '2 queued, 64 in flight, 12 waiting to land',
        'Kerning file': 'Loaded',
        Evicted: '7',
      });
      expect(getDynamicFontFigures(sans, { ...info, pages: null, isBroken: true })).toMatchObject({
        Pages: 'None yet: its first text makes them (4 at most)',
        Requests: 'None: its subset didn’t load',
      });
      expect(formatCharacters(info.queued)).toBe('Ж Я');
      expect(formatCharacters(info.recentEvicted)).toMatch(/^А Б .* Я and 2 more$/);
      expect(formatCharacters([])).toBe('None');
    } finally {
      m.dynamic.clear();
    }
  });
});
