import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';

const m = vi.hoisted(() => ({
  fonts: new Map<string, unknown>(),
  lerror: vi.fn(),
}));
vi.mock(import('../../kernel/config/Config'), async (importOriginal) => {
  const original = await importOriginal();
  return Object.defineProperties({ ...original }, { IS_DEBUG_ENV: { get: () => true } });
});
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lerror: m.lerror,
}));
vi.mock(import('./Fonts'), async (importOriginal) => ({
  ...(await importOriginal()),
  getFont: (id: string) => m.fonts.get(id) as FontData | undefined,
}));

import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { FeatureContext } from '../../kernel/init/Features';
import type { SceneData } from '../../kernel/scene/Scene';
import { createRootScene, getRootScene } from '../../kernel/scene/Scene';
import type { SceneHooks } from '../../kernel/scene/SceneHooks';
import type { FontData } from './Fonts';
import { installTexts } from './TextInstall';
import { spawnSceneTexts } from './TextSceneSpawn';
import { TextEntitySchema, textSchemaPart } from './TextSchema';
import type { TextEntityDef } from './TextSchema';
import { getText, getTextForEntity } from './Texts';

// p392 D2: a scene's JSON texts, made as text entities after its JSON lights and meshes

const font = { id: 'sans', metrics: { lineHeight: 1.25 } } as FontData;
const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID });
const sceneHooks: SceneHooks[] = [];

const spawn = (texts: TextEntityDef[]) => spawnSceneTexts({ id: 'scene', texts });
const objectOf = (entityId: number) => world.getComponent(entityId, ComponentType.OBJECT3D)?.value;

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
  m.fonts.set('sans', font);
  m.lerror.mockClear();
  sceneHooks[0].exit?.('previous');
  world.clearWorld();
});

describe('the schema', () => {
  const texts = textSchemaPart.scene.texts;

  test('an id and a font are required; each id once; persistent refuses a parent', () => {
    expect(TextEntitySchema.safeParse({ id: 'a', font: 'sans' }).success).toBe(true);
    expect(TextEntitySchema.safeParse({ font: 'sans' }).error?.issues[0].message).toMatch(/'id'/);
    expect(TextEntitySchema.safeParse({ id: 'a' }).error?.issues[0].message).toMatch(/'font'/);
    const twice = texts.safeParse([
      { id: 'a', font: 'sans' },
      { id: 'a', font: 'sans' },
    ]);
    expect(twice.error?.issues[0].message).toBe("The text 'a' is listed more than once.");
    const persistentChild = TextEntitySchema.safeParse({
      id: 'a',
      font: 'sans',
      entityOpts: { persistent: true, parent: 'crate' },
    });
    expect(persistentChild.error?.issues[0].path).toEqual(['entityOpts', 'parent']);
  });

  test('refuses values the handle would refuse or that mean nothing in a JSON', () => {
    for (const bad of [
      { size: 0 },
      { opacity: 1.5 },
      { maxWidth: -1 },
      { lineHeight: 0 },
      { sizing: 'PIXELS' },
      { anchor: 'CENTER' },
      { entityOpts: { appId: 'other' } },
    ]) {
      const parsed = TextEntitySchema.strict().safeParse({ id: 'a', font: 'sans', ...bad });
      // entityOpts' appId is stripped (the id is the app id), the others refused
      if ('entityOpts' in bad) expect(parsed.data?.entityOpts).toEqual({});
      else expect(parsed.success).toBe(false);
    }
  });
});

describe('spawnSceneTexts', () => {
  test('makes text entities in order: the id is the app id, the props the text’s, a JSON colour', () => {
    const [signId, labelId] = spawn([
      {
        id: 'sign',
        font: 'sans',
        text: 'EXIT',
        size: 0.3,
        color: { r: 255, g: 0, b: 0 },
        anchor: 'BASELINE_LEFT',
        position: { x: 1, y: 2, z: 3 },
        entityOpts: { userData: { kind: 'sign' } },
      },
      { id: 'label', font: 'sans', color: '#00ff00', orientation: 'BILLBOARD' },
    ]);
    const sign = getTextForEntity(signId);
    expect(sign?.id).toBe('sign');
    expect(world.getEntityIdByAppId('sign')).toBe(signId);
    expect([sign?.text, sign?.size, sign?.anchor]).toEqual(['EXIT', 0.3, 'BASELINE_LEFT']);
    expect(sign?.color.getHex()).toBe(0xff0000);
    expect(world.getComponent(signId, ComponentType.TRANSFORM)?.position.toArray()).toEqual([
      1, 2, 3,
    ]);
    expect(world.getComponent(signId, ComponentType.USER_DATA)).toMatchObject({ kind: 'sign' });
    expect(world.getComponent(signId, ComponentType.DEBUG_DATA)?.source).toBe('SCENE_JSON');
    expect(objectOf(signId)?.parent).toBe(getRootScene());
    expect(getTextForEntity(labelId)?.color.getHex()).toBe(0x00ff00);
    expect(getTextForEntity(labelId)?.orientation).toBe('BILLBOARD');
  });

  test('a parent holds the text’s Object3D, its transform local to it', () => {
    const crate = new THREE.Object3D();
    getRootScene()?.add(crate);
    const crateId = world.createEntity({ appId: 'crate' });
    world.addComponent(crateId, ComponentType.OBJECT3D, { value: crate, _lastVersion: -1 });
    const [plateId] = spawn([
      {
        id: 'plate',
        font: 'sans',
        position: { x: 0, y: 1.2, z: 0 },
        entityOpts: { parent: 'crate' },
      },
    ]);
    expect(objectOf(plateId)?.parent).toBe(crate);
    expect(world.getComponent(plateId, ComponentType.TRANSFORM)?.position.y).toBe(1.2);
    crate.removeFromParent();
  });

  test('a text that can’t be made is logged naming the scene, and the others are made', () => {
    spawn([{ id: 'taken', font: 'sans' }]);
    const made = spawn([
      { id: 'noFont', font: 'serif' },
      { id: 'taken', font: 'sans' },
      { id: 'orphan', font: 'sans', entityOpts: { parent: 'nobody' } },
      { id: 'fine', font: 'sans' },
    ]);
    expect(made).toHaveLength(1);
    expect(getText('fine')).toBeDefined();
    expect(getText('noFont')).toBeUndefined();
    expect(getText('orphan')).toBeUndefined();
    expect(m.lerror.mock.calls.map(([message]) => message)).toEqual([
      'The scene "scene"\'s text "noFont" wasn\'t made: its font "serif" isn\'t loaded.',
      'The scene "scene"\'s text "taken" wasn\'t made: a text with the id "taken" exists already.',
      'The scene "scene"\'s text "orphan" wasn\'t made: its parent "nobody" is no entity with an Object3D.',
    ]);
  });

  test('a persistent text an earlier visit made is kept, not made again', () => {
    const def: TextEntityDef = { id: 'hud', font: 'sans', entityOpts: { persistent: true } };
    const [hudId] = spawn([def]);
    sceneHooks[0].exit?.('scene');
    expect(spawn([def])).toEqual([]);
    expect(getTextForEntity(hudId)?.id).toBe('hud');
    expect(m.lerror).not.toHaveBeenCalled();
    world.deleteEntity(hudId);
  });
});

describe('the scene hooks', () => {
  test('a scene with texts loads their spawn with its assets and makes them after its objects', async () => {
    const data = {
      id: 'hooks',
      fonts: [{ id: 'sans' }],
      texts: [{ id: 'hooked', font: 'sans' }],
    } as SceneData;
    await sceneHooks[0].assetsLoaded?.(data);
    sceneHooks[0].objectsCreated?.(data);
    expect(getText('hooked')?.entityBinding).not.toBeNull();
    // A scene without texts makes none
    sceneHooks[0].objectsCreated?.({ id: 'none' } as SceneData);
    expect(m.lerror).not.toHaveBeenCalled();
  });
});
