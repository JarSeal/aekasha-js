import { beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import type { FontData } from './Fonts';

const m = vi.hoisted(() => ({
  fonts: new Map<string, unknown>(),
  lwarn: vi.fn(),
  linesInstalled: true,
  /** Each refill's floats, and the fake line's calls */
  writes: [] as number[][],
  visible: [] as boolean[],
  created: [] as Record<string, unknown>[],
  styles: [] as unknown[][],
}));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: m.lwarn,
}));
vi.mock(import('./Fonts'), async (importOriginal) => ({
  ...(await importOriginal()),
  getFont: (id: string) => m.fonts.get(id) as FontData | undefined,
}));
vi.mock(import('../lines/Lines'), async (importOriginal) => ({
  ...(await importOriginal()),
  isLinesInstalledFor: () => m.linesInstalled,
  createLines: ((props: Record<string, unknown>) => {
    m.created.push(props);
    let floats: number[] = [];
    return {
      beginWrite: () => {
        floats = [];
        return {
          raw: (src: Float32Array, start: number, count: number) => {
            floats.push(...src.subarray(start, start + count));
          },
        };
      },
      endWrite: () => m.writes.push(floats),
      setVisible: (visible: boolean) => m.visible.push(visible),
      setColor: (...args: unknown[]) => m.styles.push(['color', ...args]),
      setWidth: (width: number) => m.styles.push(['width', width]),
      setDepthTest: (depthTest: boolean) => m.styles.push(['depthTest', depthTest]),
    };
  }) as never,
}));

const sans = {
  id: 'sans',
  type: 'MTSDF',
  atlas: {} as THREE.Texture,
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
} as FontData;

/** Fresh modules per test: the leaders, their line and the text registry are module-wide */
const load = async () => {
  vi.resetModules();
  const { ECSWorld } = await import('../../kernel/ecs/ECS');
  const { createRootScene } = await import('../../kernel/scene/Scene');
  const { installTexts } = await import('./TextInstall');
  const Label = await import('./Label');
  const Leaders = await import('./LabelLeaders');
  const { getTextFrameHook } = await import('./TextRegistry');
  const { layoutTextObject } = await import('./TextObjectLayout');
  const { TextLayoutBuffer } = await import('./TextLayout');
  createRootScene();
  installTexts({
    addSceneHooks: () => () => {},
    registerComponentHooks: (type, hooks) => ECSWorld.registerComponentHooks(type, hooks),
    registerCorePlugin: () => {},
    onDebug: () => {},
  } as Partial<
    import('../../kernel/init/Features').FeatureContext
  > as import('../../kernel/init/Features').FeatureContext);
  const buffer = new TextLayoutBuffer();
  return {
    ...Label,
    ...Leaders,
    /** The texts' frame hook, as the system runs it */
    frame: () => getTextFrameHook()?.(),
    /** Lays a text out, as the system would (its glyph count) */
    layout: (text: Parameters<typeof layoutTextObject>[0]) => layoutTextObject(text, buffer),
  };
};

describe('label leaders', () => {
  beforeEach(() => {
    m.fonts.clear();
    m.fonts.set('sans', sans);
    m.lwarn.mockClear();
    m.linesInstalled = true;
    m.writes.length = 0;
    m.visible.length = 0;
    m.created.length = 0;
    m.styles.length = 0;
  });

  test('a target’s leader: from its position to the label, refilled only when an end moves', async () => {
    const L = await load();
    const target = new THREE.Object3D();
    target.position.set(2, 0, -3);
    target.rotation.set(1, 0, 0);
    target.updateMatrixWorld();
    const label = L.createLabel({
      text: 'A',
      font: 'sans',
      target,
      offset: { x: 0, y: 1.5, z: 0 },
      leader: true,
    });
    L.layout(label);
    expect(L.hasLabelLeader(label)).toBe(true);
    L.frame();
    // The line isn't made yet (its module is loading): nothing written
    expect(m.writes).toHaveLength(0);
    await L.whenLabelLeaderLineAsync();
    expect(m.created).toEqual([
      expect.objectContaining({ id: 'TEXT_LABEL_LEADERS', backend: 'FAT', persistent: true }),
    ]);
    expect(L.getLabelLeaderLine()).not.toBeNull();
    L.frame();
    expect(m.writes).toEqual([[2, 0, -3, 2, 1.5, -3]]);
    expect(m.visible.at(-1)).toBe(true);
    // Unmoved: no refill
    L.frame();
    expect(m.writes).toHaveLength(1);
    target.position.x = 4;
    target.updateMatrixWorld();
    L.frame();
    expect(m.writes.at(-1)).toEqual([4, 0, -3, 4, 1.5, -3]);
    // Hidden: its segment out, the line hidden
    label.setVisible(false);
    L.frame();
    expect(m.writes.at(-1)).toEqual([]);
    expect(m.visible.at(-1)).toBe(false);
    // Disposed: out of the list
    label.dispose();
    L.frame();
    expect(L.hasLabelLeader(label)).toBe(false);
  });

  test('a world label’s leader starts at its point; a world text that isn’t a label has none', async () => {
    const L = await load();
    const label = L.createLabel({
      text: 'A',
      font: 'sans',
      position: { x: 1, y: 0, z: 1 },
      offset: { x: 0, y: 2, z: 0 },
    });
    L.layout(label);
    L.setLabelLeader(label, true);
    await L.whenLabelLeaderLineAsync();
    L.frame();
    expect(m.writes).toEqual([[1, 0, 1, 1, 2, 1]]);
    // Off again
    L.setLabelLeader(label, false);
    L.frame();
    expect(m.writes.at(-1)).toEqual([]);

    const { createText } = await import('./Texts');
    const plain = createText({ font: 'sans', text: 'A' });
    L.setLabelLeader(plain, true);
    expect(m.lwarn).toHaveBeenCalledTimes(1);
    expect(m.lwarn.mock.calls[0][0]).toMatch(/isn't a label/);
    expect(L.hasLabelLeader(plain)).toBe(false);
  });

  test('a faded label’s leader goes past the fade’s midpoint; an empty label draws none', async () => {
    const L = await load();
    // No active camera: the camera at the origin
    const near = L.createLabel({
      text: 'A',
      font: 'sans',
      position: { x: 0, y: 0, z: -10 },
      fade: { near: 10, far: 30 },
      leader: true,
    });
    const far = L.createLabel({
      text: 'A',
      font: 'sans',
      position: { x: 0, y: 0, z: -25 },
      fade: { near: 10, far: 30 },
      leader: true,
    });
    const empty = L.createLabel({ font: 'sans', position: { x: 5, y: 0, z: 0 }, leader: true });
    L.layout(near);
    L.layout(far);
    L.layout(empty);
    await L.whenLabelLeaderLineAsync();
    L.frame();
    expect(m.writes).toEqual([[0, 0, -10, 0, 0, -10]]);
  });

  test('without lines(): the leaders are off, none kept', async () => {
    m.linesInstalled = false;
    const L = await load();
    const label = L.createLabel({ text: 'A', font: 'sans', leader: true });
    await L.whenLabelLeaderLineAsync();
    L.frame();
    expect(m.created).toHaveLength(0);
    expect(L.hasLabelLeader(label)).toBe(false);
    L.setLabelLeader(label, true);
    expect(L.hasLabelLeader(label)).toBe(false);
  });

  test('the style: on the line when made, and on it after', async () => {
    const L = await load();
    L.setLabelLeaderStyle({ color: '#ff0000', width: 3 });
    const label = L.createLabel({ text: 'A', font: 'sans', leader: true });
    await L.whenLabelLeaderLineAsync();
    expect(m.created[0]).toMatchObject({ color: '#ff0000', width: 3, opacity: 0.85 });
    L.setLabelLeaderStyle({ opacity: 0.5, depthTest: false });
    expect(m.styles).toEqual([
      ['color', '#ff0000', 0.5],
      ['width', 3],
      ['depthTest', false],
    ]);
    label.dispose();
  });
});
