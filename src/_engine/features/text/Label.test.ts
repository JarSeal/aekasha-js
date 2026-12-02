import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';

const m = vi.hoisted(() => ({
  fonts: new Map<string, unknown>(),
  lerror: vi.fn(),
  lwarn: vi.fn(),
}));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lerror: m.lerror,
  lwarn: m.lwarn,
}));
vi.mock(import('./Fonts'), async (importOriginal) => ({
  ...(await importOriginal()),
  getFont: (id: string) => m.fonts.get(id) as FontData | undefined,
}));

import { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { FeatureContext } from '../../kernel/init/Features';
import { createRootScene } from '../../kernel/scene/Scene';
import type { SceneHooks } from '../../kernel/scene/SceneHooks';
import type { FontData } from './Fonts';
import { createLabel, createLabelEntity } from './Label';
import { composeAttachedTextMatrix } from './TextObject';
import { installTexts } from './TextInstall';
import { getTextForEntity } from './Texts';
import { TEXT_EFFECT_BITS } from './TextVariants';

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
const sceneHooks: SceneHooks[] = [];

describe('labels', () => {
  const world = new ECSWorld({ id: 'labels' });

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
    m.fonts.set('sans', sans);
    m.lwarn.mockClear();
    sceneHooks[0].exit?.('previous');
  });

  test('the defaults: screen-sized, billboarded, on a plate, at the plate’s bottom, depth-tested', () => {
    const label = createLabel({ text: 'Crate', font: 'sans', position: { x: 1, y: 2, z: 3 } });
    expect([label.sizing, label.size, label.orientation, label.anchor]).toEqual([
      'SCREEN',
      14,
      'BILLBOARD',
      'BOTTOM_CENTER',
    ]);
    expect(label.depthTest).toBe(true);
    expect(label.plate).toEqual({});
    expect(label.effectState.bits).toBe(TEXT_EFFECT_BITS.plate);
    expect(label.distanceFade).toBeUndefined();
    expect(label.attachment).toEqual({ to: 'WORLD' });
    expect(label.position.toArray()).toEqual([1, 2, 3]);
    // A metres label keeps a text's default size
    expect(createLabel({ font: 'sans', sizing: 'WORLD' }).size).toBe(1);
  });

  test('its options: the offset from the position, no plate, no occlusion, the fade', () => {
    const label = createLabel({
      font: 'sans',
      position: { x: 1, y: 0, z: 0 },
      offset: { x: 0, y: 1.5, z: -1 },
      plate: null,
      occlusion: 'NONE',
      fade: { near: 5, far: 20 },
      size: 20,
      anchor: 'MIDDLE_LEFT',
    });
    expect(label.position.toArray()).toEqual([1, 1.5, -1]);
    expect(label.plate).toBeUndefined();
    expect(label.depthTest).toBe(false);
    expect(label.distanceFade).toEqual({ near: 5, far: 20 });
    expect(label.effectState.bits).toBe(TEXT_EFFECT_BITS.distanceFade);
    expect([label.size, label.anchor]).toEqual([20, 'MIDDLE_LEFT']);
  });

  test('a target entity: its position followed, the offset in world axes', () => {
    const target = world.createEntity();
    const object = new THREE.Object3D();
    world.addComponent(target, ComponentType.OBJECT3D, { value: object, _lastVersion: -1 });
    const label = createLabel({
      font: 'sans',
      target,
      world,
      offset: { x: 0, y: 1.1, z: 0 },
      plate: { color: '#203040' },
    });
    expect(label.attachment).toEqual({
      to: 'ENTITY',
      entityId: target,
      world,
      follow: 'POSITION',
    });
    expect(label.position.toArray()).toEqual([0, 1.1, 0]);
    expect(label.plate).toEqual({ color: '#203040' });
    // A tumbling target: the label stays 1.1 m above it, unturned
    object.position.set(4, 0, 2);
    object.rotation.set(Math.PI / 2, 0, 0);
    object.updateMatrixWorld();
    const local = new THREE.Matrix4().compose(label.position, label.quaternion, label.scale);
    const matrix = composeAttachedTextMatrix(
      object,
      label.resolvedAttachment.to === 'ENTITY' ? label.resolvedAttachment.follow : undefined,
      local,
      new THREE.Matrix4()
    );
    expect(new THREE.Vector3().setFromMatrixPosition(matrix).toArray()).toEqual([4, 1.1, 2]);
    expect(matrix.elements[5]).toBe(1);
    // A target ignores a position, warned
    createLabel({ font: 'sans', target, world, position: { x: 9, y: 9, z: 9 } });
    expect(m.lwarn).toHaveBeenCalledTimes(1);
    expect(m.lwarn.mock.calls[0][0]).toMatch(/ignores its position/);
    world.deleteEntity(target);
  });

  test('a target Object3D (a bone, a camera)', () => {
    const object = new THREE.Object3D();
    const label = createLabel({ font: 'sans', target: object, offset: { x: 0, y: 0.3, z: 0 } });
    expect(label.attachment).toEqual({ to: 'OBJECT3D', object3D: object, follow: 'POSITION' });
  });

  test('createLabelEntity: the entity is the point, the label its offset away, unturned', () => {
    const entityId = createLabelEntity(
      {
        text: 'Camp',
        font: 'sans',
        position: { x: 12, y: 0, z: -30 },
        rotation: { x: 0, y: 1, z: 0 },
        offset: { x: 0, y: 2, z: 0 },
        fade: { far: 60 },
      },
      { world, appId: 'camp' }
    );
    const label = getTextForEntity(entityId, world)!;
    const object = world.getComponent(entityId, ComponentType.OBJECT3D)!.value;
    expect(label.id).toBe('camp');
    expect(label.attachment).toEqual({ to: 'OBJECT3D', object3D: object, follow: 'POSITION' });
    expect(label.position.toArray()).toEqual([0, 2, 0]);
    expect(object.position.toArray()).toEqual([12, 0, -30]);
    expect([label.sizing, label.anchor, label.depthTest]).toEqual([
      'SCREEN',
      'BOTTOM_CENTER',
      true,
    ]);
    expect(label.effectState.bits).toBe(TEXT_EFFECT_BITS.plate | TEXT_EFFECT_BITS.distanceFade);
    // A text entity: deleting the entity disposes the label
    world.deleteEntity(entityId);
    expect(label.isDisposed).toBe(true);
  });
});
