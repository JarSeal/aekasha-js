import * as THREE from 'three/webgpu';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AppConfig } from '../../../../kernel/config/Config';
import {
  getAssetOwners,
  getViewOwnerKey,
  runInAssetOwnerScope,
  setAssetOwnerScene,
} from '../../../../kernel/assets/AssetOwners';
import { getGeometry, saveBufferGeometry } from '../../../../kernel/assets/Geometry';
import { parseCustomProps } from '../../../../kernel/assets/import/CustomProps';
import type { ImportedAssetManifest } from '../../../../kernel/assets/import/ImportTypes';
import { createMaterial, getMaterial } from '../../../../kernel/assets/Material';
import { deleteECSWorld, ECSWorld } from '../../../../kernel/ecs/ECS';
import { ComponentType } from '../../../../kernel/ecs/ECSCoreComponents';
import { getEventChannel, onEvent } from '../../../../kernel/events/EventChannel';
import { createFeatureHost } from '../../../../kernel/init/Features';
import { installMeshes } from '../../../../kernel/mesh/Mesh';
import { installGroups } from '../../../../kernel/scene/Group';
import { createRootScene } from '../../../../kernel/scene/Scene';
import type { MaterialAsset } from '../../../../schemas/MaterialSchema';
import { animation } from '../../AnimationFeature';
import type { TransferableAnimation } from '../../AnimationGLTF';
import { getClipTime } from '../../AnimationPlayer';
import { CLIP_INTERPOLATION, CLIP_TRACK_PATH, writeClipBuffer } from '../../ClipFormat';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import { createAnimationPreview, type AnimationPreview } from './_dbg__AnimationEditorPreview';

// The imports the fake load registers: one animated node each (`lid`), with a 1 s clip; `library`
// has the clip alone
type Imported = { manifest: ImportedAssetManifest; animation: TransferableAnimation };
const state = vi.hoisted(() => ({
  imports: {} as Record<string, unknown>,
  /** A load waits for its gate when it has one */
  gates: {} as Record<string, Promise<void>>,
  loads: [] as string[],
}));
vi.mock(import('../../../../kernel/assets/import/ImportRegistry'), async (importOriginal) => ({
  ...(await importOriginal()),
  getImportedAsset: (id: string) => (state.imports[id] as Imported | undefined)?.manifest,
  getImportedAnimation: (id: string) =>
    (state.imports[id] as Imported | undefined)?.animation ?? null,
  retagImportedAsset: () => {},
}));
vi.mock(import('../../../../kernel/scene/SceneDataLoader'), async (importOriginal) => ({
  ...(await importOriginal()),
  loadSceneAssetsAsync: async ({ importedAssets, materials }, ownerKey) => {
    const { id } = importedAssets![0] as { id: string };
    state.loads.push(id);
    await state.gates[id];
    if (id === 'broken') return {} as never;
    runInAssetOwnerScope(ownerKey, () => {
      for (const material of materials ?? []) createMaterial(material as never);
      state.imports[id] = createImport(id);
    });
    return {} as never;
  },
}));

const createImport = (id: string): Imported => {
  const isLibrary = id === 'library';
  if (!isLibrary && !getGeometry(`${id}/lid`)) {
    saveBufferGeometry(new THREE.BoxGeometry(1, 2, 1), { id: `${id}/lid` });
  }
  return {
    manifest: {
      id,
      fileName: `${id}.glb`,
      textureIds: [],
      geometries: isLibrary
        ? []
        : [
            {
              geometryId: `${id}/lid`,
              importId: id,
              nodeName: 'lid',
              parentPath: [],
              transform: {
                position: { x: 0, y: 1, z: 0 },
                quaternion: { x: 0, y: 0, z: 0, w: 1 },
                scale: { x: 1, y: 1, z: 1 },
              },
              customProps: parseCustomProps({}),
              isDracoCompressed: false,
            },
          ],
    },
    animation: {
      rig: {
        names: ['lid'],
        nodeIndices: Int32Array.of(0),
        parents: Int16Array.of(-1),
        restTRS: Float32Array.of(0, 1, 0, 0, 0, 0, 1, 1, 1, 1),
        morphOffsets: new Uint16Array(2),
        restWeights: new Float32Array(0),
      },
      skins: [],
      clips: [
        {
          name: 'rise',
          duration: 1,
          buffer: writeClipBuffer([
            {
              target: 0,
              path: CLIP_TRACK_PATH.TRANSLATION,
              interpolation: CLIP_INTERPOLATION.LINEAR,
              times: Float32Array.of(0, 1),
              values: Float32Array.of(0, 1, 0, 0, 3, 0),
            },
          ]),
        },
      ],
      primitiveNodes: Int16Array.of(0),
      primitiveAnchors: Int16Array.of(0),
      warnings: [],
    } as unknown as TransferableAnimation,
  };
};

const VIEW = 'testEditor';
const OWNER = getViewOwnerKey(VIEW);
const SKIN = { id: 'skin', type: 'BASIC', params: {} } as unknown as MaterialAsset;
const sink = { clipEvent: vi.fn(), notify: vi.fn(), action: vi.fn() };
const parent = new THREE.Group();
const itemParent = new THREE.Group();
let scene: ECSWorld;
let preview: AnimationPreview;

const create = () =>
  createAnimationPreview({
    viewId: VIEW,
    parent,
    itemParent,
    getImportParams: (id) => (id === 'library' ? { id, fileName: 'library.glb' } : undefined),
    sink,
  });
const model = (id: string, material: MaterialAsset | null = null) => ({
  importParams: { id, fileName: `${id}.glb` },
  material,
});
/** Waits out the loads queued before it, and a dispose's release after them */
const settle = () => new Promise((resolve) => setTimeout(resolve));
/** A gate of a load: call it to let the load go on */
const gate = (id: string) => {
  let open = () => {};
  state.gates[id] = new Promise((resolve) => (open = resolve));
  return () => open();
};

beforeAll(() => {
  scene = new ECSWorld();
  createRootScene();
  const { ctx } = createFeatureHost({} as AppConfig);
  installMeshes(ctx);
  installGroups(ctx);
  animation().install(ctx);
  setAssetOwnerScene('scene');
});

beforeEach(() => {
  state.imports = {};
  state.gates = {};
  state.loads = [];
  preview = create();
});

afterEach(async () => {
  preview.dispose();
  await settle();
  vi.clearAllMocks();
});

describe('showModelAsync', () => {
  test("spawns the model in the preview's world alone, in the parent, with its box at rest", async () => {
    const shown = await preview.showModelAsync(model('chest', SKIN));
    expect(scene.getEntityCount()).toBe(0);
    expect(preview.world.getEntityCount()).toBe(2);
    const root = preview.world.getComponent(shown!.entityId, ComponentType.OBJECT3D)!.value;
    expect(parent.children).toEqual([root]);
    const mesh = root.children[0] as THREE.Mesh;
    expect(mesh.material).toBe(getMaterial('skin'));
    expect(mesh.castShadow && mesh.receiveShadow).toBe(true);
    expect(shown!.restBox.min.toArray()).toEqual([-0.5, 0, -0.5]);
    expect(shown!.restBox.max.toArray()).toEqual([0.5, 2, 0.5]);
  });

  test('without a material, a neutral one, with vertex colours where the geometry has them', async () => {
    const getShownMaterial = () =>
      (parent.children[0].children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    await preview.showModelAsync(model('plain'));
    expect(getShownMaterial().vertexColors).toBe(false);
    const coloured = new THREE.BoxGeometry();
    coloured.setAttribute('color', coloured.getAttribute('position').clone());
    runInAssetOwnerScope(OWNER, () => saveBufferGeometry(coloured, { id: 'painted/lid' }));
    await preview.showModelAsync(model('painted'));
    expect(getShownMaterial().vertexColors).toBe(true);
  });

  test('shows a clip library as its skeleton: an instance without meshes, its box its bones', async () => {
    const shown = await preview.showModelAsync(model('library'));
    expect(shown!.restBox.min.toArray()).toEqual([0, 1, 0]);
    const instance = preview.getInstance()!;
    expect(instance.rig.names).toEqual(['lid']);
    expect(await preview.showClipAsync('rise', 0.5)).toBe(true);
    preview.update(0);
    expect(instance.worldMatrices[13]).toBeCloseTo(2);
    expect(await preview.showModelAsync(null)).toBeNull();
    expect(preview.getInstance()).toBeNull();
  });

  test('keeps the shown model until the next is ready, then deletes it', async () => {
    await preview.showModelAsync(model('first'));
    const [root] = parent.children;
    const open = gate('second');
    const next = preview.showModelAsync(model('second'));
    await settle();
    expect(parent.children).toEqual([root]);
    open();
    expect((await next)?.importId).toBe('second');
    expect(parent.children).toHaveLength(1);
    expect(parent.children[0]).not.toBe(root);
    expect(preview.world.getEntityCount()).toBe(2);
  });

  test('the last model asked for wins, the overtaken ones not loaded', async () => {
    const results = await Promise.all(
      ['a', 'b', 'a', 'c'].map((id) => preview.showModelAsync(model(id)))
    );
    expect(results.map((shown) => shown?.importId)).toEqual([undefined, undefined, undefined, 'c']);
    expect(state.loads).toEqual(['c']);
    expect(preview.getShownModel()?.importId).toBe('c');
  });

  test('a model whose import fails rejects, and the one shown stays', async () => {
    await preview.showModelAsync(model('chest'));
    await expect(preview.showModelAsync(model('broken'))).rejects.toThrow('broken');
    expect(preview.getShownModel()?.importId).toBe('chest');
    // And the queue goes on
    expect((await preview.showModelAsync(model('next')))?.importId).toBe('next');
  });
});

describe('showClipAsync and setTime', () => {
  test('holds the clip where it is put, its end too; nothing hears an event', async () => {
    const heard = vi.fn();
    const remove = onEvent(getEventChannel('animation.clipEvent'), heard);
    const { entityId } = (await preview.showModelAsync(model('chest')))!;
    preview.setTime(0.5);
    expect(await preview.showClipAsync('rise', 0.25)).toBe(true);
    const mesh = parent.children[0].children[0];
    // The frames' delta moves it nowhere
    preview.update(0.5);
    expect(mesh.position.y).toBeCloseTo(1.5);
    preview.setTime(1);
    preview.update(0.5);
    expect(getClipTime(entityId, 'rise', preview.world)).toBe(1);
    expect(mesh.position.y).toBeCloseTo(3);
    // Backwards, with the view paused
    preview.setTime(0.5);
    preview.update(0);
    expect(mesh.position.y).toBeCloseTo(2);
    expect(sink.clipEvent).not.toHaveBeenCalled();
    expect(heard).not.toHaveBeenCalled();
    remove();
  });

  test("loads a library with its first clip, which replaces the model's", async () => {
    const { entityId } = (await preview.showModelAsync(model('chest')))!;
    await preview.showClipAsync('rise');
    const clip = { importId: 'library', name: 'rise' };
    expect(await preview.showClipAsync(clip)).toBe(true);
    expect(state.loads).toEqual(['chest', 'library']);
    expect(getClipTime(entityId, 'rise', preview.world)).toBeUndefined();
    expect(getClipTime(entityId, clip, preview.world)).toBe(0);
    await preview.showClipAsync(clip);
    expect(state.loads).toHaveLength(2);
    await expect(preview.showClipAsync({ importId: 'nowhere', name: 'x' })).rejects.toThrow(
      'nowhere'
    );
    // The clip before it is still the one shown
    preview.setTime(0.5);
    expect(getClipTime(entityId, clip, preview.world)).toBe(0.5);
  });

  test('a clip of a model that was replaced meanwhile is dropped', async () => {
    await preview.showModelAsync(model('chest'));
    const clip = preview.showClipAsync('rise');
    const next = preview.showModelAsync(model('other'));
    expect(await clip).toBe(false);
    expect((await next)?.importId).toBe('other');
  });
});

describe('showSecondClipAsync and setBlend', () => {
  test("a crossfade's second clip beside the first, each at its time and weight", async () => {
    const { entityId } = (await preview.showModelAsync(model('chest')))!;
    await preview.showClipAsync('rise');
    const second = { importId: 'library', name: 'rise' };
    // The clip shown can't be its own second clip
    expect(await preview.showSecondClipAsync('rise')).toBe(false);
    expect(await preview.showSecondClipAsync(second)).toBe(true);
    expect(state.loads).toEqual(['chest', 'library']);
    expect(getClipTime(entityId, second, preview.world)).toBe(0);
    const mesh = parent.children[0].children[0];
    // Held at weight 0 until the blend: the first clip alone
    preview.update(0);
    expect(mesh.position.y).toBeCloseTo(1);
    preview.setBlend(0, 1, 0.5);
    preview.update(0);
    expect(mesh.position.y).toBeCloseTo(2);
    preview.setBlend(0, 0.5, 1);
    preview.update(0);
    expect(mesh.position.y).toBeCloseTo(2);
    // Taken off: the first at its whole weight again
    expect(await preview.showSecondClipAsync(null)).toBe(false);
    expect(getClipTime(entityId, second, preview.world)).toBeUndefined();
    preview.setTime(0.5);
    preview.update(0);
    expect(mesh.position.y).toBeCloseTo(2);
  });

  test('another first clip takes the second off; a later second clip wins', async () => {
    const { entityId } = (await preview.showModelAsync(model('chest')))!;
    await preview.showClipAsync('rise');
    const second = { importId: 'library', name: 'rise' };
    await preview.showSecondClipAsync(second);
    await preview.showClipAsync(second);
    expect(getClipTime(entityId, 'rise', preview.world)).toBeUndefined();
    // No second clip now: a blend does nothing
    preview.setBlend(0, 0.5, 1);
    expect(getClipTime(entityId, second, preview.world)).toBe(0);
    const first = preview.showSecondClipAsync('rise');
    const last = preview.showSecondClipAsync(null);
    expect(await first).toBe(false);
    expect(await last).toBe(false);
    expect(getClipTime(entityId, 'rise', preview.world)).toBeUndefined();
  });
});

// p383 Phase 5
describe('showGraphAsync', () => {
  /** A graph holding the library's clip */
  const graph = (slots: Record<string, string> = { up: 'rise' }) => ({
    importIds: ['library'],
    getAttach: () => ({
      graph: {
        facts: {},
        layers: [{ name: 'base', entry: 'up', states: [{ name: 'up', motion: { slot: 'up' } }] }],
      } as unknown as AnimGraphDef,
      opts: { clipSets: { base: { importId: 'library', clips: slots } } },
    }),
  });

  test("runs a graph on the frames' delta in the clip's place, until a clip plays", async () => {
    await preview.showModelAsync(model('chest'));
    await preview.showClipAsync('rise', 1);
    expect(await preview.showGraphAsync(graph())).toBe(true);
    expect(state.loads).toEqual(['chest', 'library']);
    const mesh = parent.children[0].children[0];
    preview.update(0);
    expect(mesh.position.y).toBeCloseTo(1);
    preview.update(0.25);
    expect(mesh.position.y).toBeCloseTo(1.5);
    preview.update(0);
    expect(mesh.position.y).toBeCloseTo(1.5);
    expect(await preview.showClipAsync('rise', 1)).toBe(true);
    expect(preview.getInstance()!.graph).toBeNull();
    preview.update(0);
    expect(mesh.position.y).toBeCloseTo(3);
  });

  test('one that fails, and none, stand the model at rest; a later clip wins', async () => {
    await preview.showModelAsync(model('chest'));
    const mesh = parent.children[0].children[0];
    await preview.showGraphAsync(graph());
    // A new graph's first frame settles it, at its start
    preview.update(0);
    preview.update(0.5);
    expect(mesh.position.y).toBeCloseTo(2);
    await expect(preview.showGraphAsync(graph({}))).rejects.toThrow('no clip for the slot(s) up');
    preview.update(0);
    expect(mesh.position.y).toBeCloseTo(1);
    await preview.showGraphAsync(graph());
    // A new graph's first frame settles it, at its start
    preview.update(0);
    preview.update(0.5);
    expect(await preview.showGraphAsync(null)).toBe(false);
    preview.update(0);
    expect(mesh.position.y).toBeCloseTo(1);
    const overtaken = preview.showGraphAsync(graph());
    expect(await preview.showClipAsync('rise')).toBe(true);
    expect(await overtaken).toBe(false);
    expect(preview.getInstance()!.graph).toBeFalsy();
  });

  test("a graph's end is told once, whatever takes it off; not for one that never ran", async () => {
    const onEnd = vi.fn();
    const show = (slots?: Record<string, string>) =>
      preview.showGraphAsync({ ...graph(slots), onEnd });
    await preview.showModelAsync(model('chest'));
    await show();
    expect(onEnd).not.toHaveBeenCalled();
    await show();
    expect(onEnd).toHaveBeenCalledTimes(1);
    await preview.showClipAsync('rise');
    await preview.showClipAsync('rise');
    expect(onEnd).toHaveBeenCalledTimes(2);
    await expect(show({})).rejects.toThrow();
    await preview.showClipAsync('rise');
    expect(onEnd).toHaveBeenCalledTimes(2);
    await show();
    await preview.showModelAsync(null);
    expect(onEnd).toHaveBeenCalledTimes(3);
  });
});

describe('showItemAsync', () => {
  const offset = { position: { x: 0.5, y: 0, z: 0 } };
  const getAt = () => itemParent.children[0].position.toArray().map((v) => Number(v.toFixed(3)));

  test("holds a test box at the bone, its offset on it, as the model's clip moves it", async () => {
    await preview.showModelAsync(model('chest'));
    await preview.showClipAsync('rise');
    expect(await preview.showItemAsync({ name: 'item', bone: 'lid', offset, boxSize: 0.2 })).toBe(
      true
    );
    preview.update(0);
    expect(getAt()).toEqual([0.5, 1, 0]);
    const box = itemParent.children[0].children[0];
    expect(box.scale.x).toBe(0.2);
    preview.setTime(1);
    preview.update(0);
    expect(getAt()).toEqual([0.5, 3, 0]);
    // Its size and place changed: the same box
    expect(
      await preview.showItemAsync({ name: 'item', bone: 'lid', offset: {}, boxSize: 0.4 })
    ).toBe(true);
    preview.update(0);
    expect(itemParent.children).toHaveLength(1);
    expect(itemParent.children[0].children[0]).toBe(box);
    expect([getAt(), box.scale.x]).toEqual([[0, 3, 0], 0.4]);
  });

  test('an import in its place, loaded once; none takes it off', async () => {
    await preview.showModelAsync(model('chest'));
    await preview.showItemAsync({ name: 'item', bone: 'lid', offset, boxSize: 0.2 });
    const item = { name: 'item', bone: 'lid', offset, model: model('sword') };
    expect(await preview.showItemAsync(item)).toBe(true);
    expect(itemParent.children).toHaveLength(1);
    expect(itemParent.children[0].children).toHaveLength(1);
    const [root] = itemParent.children;
    await preview.showItemAsync({ ...item, offset: {} });
    expect(itemParent.children[0]).toBe(root);
    expect(state.loads).toEqual(['chest', 'sword']);
    expect(await preview.showItemAsync(null)).toBe(false);
    expect(itemParent.children).toEqual([]);
    expect(preview.world.getEntityCount()).toBe(2);
  });

  test('a later one wins, and it goes with its model', async () => {
    await preview.showModelAsync(model('chest'));
    const open = gate('sword');
    const first = preview.showItemAsync({
      name: 'item',
      bone: 'lid',
      offset,
      model: model('sword'),
    });
    await settle();
    const last = preview.showItemAsync({ name: 'item', bone: 'lid', offset, boxSize: 0.2 });
    open();
    expect([await first, await last]).toEqual([false, true]);
    expect(itemParent.children).toHaveLength(1);
    await preview.showModelAsync(model('other'));
    expect(itemParent.children).toEqual([]);
    const overtaken = preview.showItemAsync({ name: 'item', bone: 'lid', offset, boxSize: 0.2 });
    await preview.showModelAsync(null);
    expect(await overtaken).toBe(false);
    expect(preview.world.getEntityCount()).toBe(0);
  });

  test('one that does not load, and a bone the model lacks, throw and leave nothing', async () => {
    await preview.showModelAsync(model('chest'));
    await expect(
      preview.showItemAsync({ name: 'item', bone: 'lid', offset, model: model('broken') })
    ).rejects.toThrow('broken');
    await expect(
      preview.showItemAsync({ name: 'item', bone: 'hand', offset, boxSize: 0.2 })
    ).rejects.toThrow('hand');
    expect(itemParent.children).toEqual([]);
  });
});

describe('dispose', () => {
  test('frees what the preview loaded', async () => {
    await preview.showModelAsync(model('chest', SKIN));
    await preview.showModelAsync(model('plain'));
    // Held for the visit: shown again without a new import
    expect(getGeometry('chest/lid')).toBeDefined();
    expect(getAssetOwners(getGeometry('chest/lid')!)).toEqual([OWNER]);
    preview.dispose();
    await settle();
    expect(getGeometry('chest/lid')).toBeUndefined();
    expect(getGeometry('plain/lid')).toBeUndefined();
    expect(getMaterial('skin')).toBeUndefined();
    expect(parent.children).toEqual([]);
    expect(ECSWorld.getWorld(preview.world.id)).toBeUndefined();
  });

  test('leaves what the scene loaded, drawn there or not', async () => {
    const geometry = new THREE.BoxGeometry();
    saveBufferGeometry(geometry, { id: 'shared/lid' });
    const material = createMaterial({ id: 'skin', type: 'BASIC', params: {} });
    await preview.showModelAsync(model('shared', SKIN));
    expect((parent.children[0].children[0] as THREE.Mesh).geometry).toBe(geometry);
    await preview.showModelAsync(model('other'));
    preview.dispose();
    await settle();
    expect(getGeometry('shared/lid')).toBe(geometry);
    expect(getMaterial('skin')).toBe(material);
    expect(getAssetOwners(geometry)).toEqual(['scene']);
  });

  test('during a load: nothing is left of it, and the next visit waits for the release', async () => {
    const open = gate('late');
    const load = preview.showModelAsync(model('late'));
    await settle();
    preview.dispose();
    const visited = preview;
    preview = create();
    const next = preview.showModelAsync(model('late'));
    open();
    expect(await load).toBeNull();
    expect((await next)?.importId).toBe('late');
    expect(getGeometry('late/lid')).toBeDefined();
    expect(visited.world.getEntityCount()).toBe(0);
    expect(parent.children).toHaveLength(1);
  });
});

test("isAlive is false once a scene load deleted the preview's world", async () => {
  await preview.showModelAsync(model('chest'));
  expect(preview.isAlive()).toBe(true);
  deleteECSWorld(preview.world.id);
  expect(preview.isAlive()).toBe(false);
  expect(parent.children).toEqual([]);
  expect(() => preview.update(0.1)).not.toThrow();
});
