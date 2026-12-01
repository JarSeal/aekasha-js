import * as THREE from 'three/webgpu';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { MeshProps } from '../../kernel/mesh/Mesh';
import type { SceneData } from '../../kernel/scene/Scene';
import { setRandomSeed } from '../../utils/RandomStreams';
import { decalSyncSystem } from './DecalEntities';
import { decalSceneHooks } from './DecalSceneLoad';
import { preloadSceneDecalsAsync, spawnSceneDecals } from './DecalSceneSpawn';
import { decalsSchemaPart } from './DecalSchema';
import type { DecalEntityDef } from './DecalSchema';
import { registerDecalSource } from './DecalSources';
import { decalState } from './DecalState';
import { applyDecalDebugEdits, LS_DECALS_KEY } from './debug/DecalDebugStorage';
import {
  meshDecalSurface,
  registerDecalSurfaceProvider,
  unregisterDecalSurfaceProvider,
} from './DecalSurfaces';

// The kernel's and merging's calls the pool makes, recorded (as DecalPools.test.ts)
const kernel = vi.hoisted(() => ({
  materials: new Map<string, { transparent: boolean }>(),
  error: vi.fn(),
  isDebug: false,
  store: {} as Record<string, unknown>,
}));
vi.mock(import('../../kernel/config/Config'), async (importOriginal) => {
  const original = await importOriginal();
  return Object.defineProperties(
    { ...original },
    { IS_DEBUG_ENV: { get: () => kernel.isDebug, enumerable: true } }
  );
});
// `AEK_debugDecals`, the edit window's kept edits (p398 D2)
vi.mock(import('../../utils/LocalAndSessionStorage'), async (importOriginal) => ({
  ...(await importOriginal()),
  lsGetItem: (key: string) => structuredClone(kernel.store[key] ?? {}) as never,
}));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lerror: kernel.error,
}));
vi.mock(import('../../kernel/assets/Material'), () => ({
  getMaterial: ((id: string) => kernel.materials.get(id)) as never,
}));
vi.mock(import('../../kernel/assets/Geometry'), () => ({
  saveBufferGeometry: ((geometry: THREE.BufferGeometry) => geometry) as never,
}));
vi.mock(import('../../kernel/assets/TextureAtlas'), () => ({
  getAtlasCell: ((atlas: string, cellId: string) =>
    atlas === 'walls' && cellId === 'crack'
      ? { uv: [0, 0.5, 0.25, 0.75], size: [512, 512], data: { physicalSize: [0.4, 0.4] } }
      : undefined) as never,
}));
vi.mock(import('../../kernel/mesh/Mesh'), () => ({
  createMeshEntity: ((props: MeshProps, opts: { world: ECSWorld; appId?: string }) => {
    const entityId = opts.world.createEntity({ appId: opts.appId });
    const mesh = new THREE.Mesh(props.geo as THREE.BufferGeometry);
    opts.world.addComponent(entityId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
    return entityId;
  }) as never,
}));
const merging = vi.hoisted(() => ({
  createMergeGroup: vi.fn(),
  colors: [] as { entityId: number; color?: unknown; opacity?: number }[],
}));
vi.mock(import('../merging/MergeGroups'), () => ({
  createMergeGroup: merging.createMergeGroup as never,
  addToMergeGroup: vi.fn(),
  updateMergeMember: vi.fn(),
  dissolveMergeGroup: vi.fn(),
}));
vi.mock(import('../merging/MergeMemberColor'), () => ({
  setMergeMemberColor: (entityId: number, opts: { color?: unknown; opacity?: number }) => {
    merging.colors.push({ entityId, ...opts });
  },
}));

let world: ECSWorld;
beforeAll(async () => {
  await meshDecalSurface.loadAsync!();
});
beforeEach(() => {
  world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 64 });
  decalState.isInstalled = true;
  decalState.exitListeners.clear();
  kernel.materials.clear();
  kernel.materials.set('walls_cutout', { transparent: false });
  kernel.error.mockClear();
  kernel.isDebug = false;
  kernel.store = {};
  merging.createMergeGroup.mockClear();
  merging.colors.length = 0;
  setRandomSeed(396);
});
afterEach(() => {
  ECSWorld.deleteWorld(DEFAULT_ECS_WORLD_ID);
});

/** A 2 m wall facing +z at (0, 1, 0), app id `wall` */
const addWall = (appId = 'wall') => {
  const entityId = world.createEntity({ appId });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  mesh.position.set(0, 1, 0);
  world.addComponent(entityId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
  return entityId;
};

const crack = (fields: Partial<DecalEntityDef> = {}): DecalEntityDef => ({
  id: 'crack',
  target: 'wall',
  position: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 1 },
  source: { kind: 'ATLAS', atlas: 'walls', cell: 'crack' },
  material: 'walls_cutout',
  ...fields,
});

const sceneData = (decals: DecalEntityDef[]) => ({ id: 'decalScene', decals }) as SceneData;

describe('the scene schema', () => {
  const parse = (decals: unknown) => decalsSchemaPart.scene.decals.safeParse(decals);

  it("takes a decal's placement, an atlas cell or a list, and its entity options", () => {
    expect(
      parse([crack({ source: { kind: 'ATLAS', atlas: 'walls', cell: ['a', 'b'] } })]).success
    ).toBe(true);
    expect(
      parse([
        crack({ size: [1, 0.5], color: { r: 255, g: 0, b: 0 }, entityOpts: { disabled: true } }),
      ]).success
    ).toBe(true);
  });

  it('takes null for up, size, depth and a text decal’s material (a save entry undoing a file’s value), not an atlas decal’s', () => {
    expect(parse([crack({ up: null, size: null, depth: null })]).success).toBe(true);
    const text = { kind: 'TEXT', text: 'A', font: 'plexSans' } as const;
    expect(parse([crack({ source: text, material: null })]).success).toBe(true);
    expect(parse([crack({ material: null })]).error?.issues[0].message).toMatch(
      /'crack' needs a 'material'/
    );
  });

  it('refuses an id twice, a source without its atlas, a decal without a material and a size not over 0', () => {
    expect(parse([crack(), crack()]).error?.issues[0].message).toMatch(
      /'crack' is listed more than once/
    );
    const { atlas: _atlas, ...noAtlas } = crack().source as Extract<
      DecalEntityDef['source'],
      { kind: 'ATLAS' }
    >;
    expect(parse([crack({ source: noAtlas as never })]).success).toBe(false);
    const { material: _material, ...noMaterial } = crack();
    expect(parse([noMaterial]).success).toBe(false);
    expect(parse([crack({ size: 0 })]).success).toBe(false);
  });

  it('takes a TEXT source without a material, and refuses one with a material or an unknown field', () => {
    const { material: _material, ...placement } = crack();
    const sign = (source: Record<string, unknown>, fields: Partial<DecalEntityDef> = {}) => ({
      ...placement,
      id: 'sign',
      source: { kind: 'TEXT', text: 'FRAGILE', font: 'plexSans', ...source },
      ...fields,
    });
    expect(
      parse([
        sign({
          fit: 'WIDTH',
          align: 'LEFT',
          color: { r: 200, g: 30, b: 30 },
          outline: { width: 0.05, color: '#000000' },
          blend: 'CUTOUT',
        }),
      ]).success
    ).toBe(true);
    expect(parse([sign({}, { material: 'walls_cutout' })]).error?.issues[0].message).toMatch(
      /'sign' takes no 'material'/
    );
    expect(parse([sign({ fit: 'FILL' })]).success).toBe(false);
    expect(parse([sign({ size: 2 })]).success).toBe(false);
    expect(parse([sign({ outline: null })]).success).toBe(true);
  });

  it('takes a TEXT source’s effects, and refuses their values out of range', () => {
    const { material: _material, ...placement } = crack();
    const sign = (source: Record<string, unknown>) => ({
      ...placement,
      id: 'sign',
      source: { kind: 'TEXT', text: 'DANGER', font: 'plexSans', ...source },
    });
    expect(
      parse([
        sign({
          wear: { amount: 0.4, scale: 6, edge: 0.6, seed: 3 },
          paint: { thickness: 0.4, roughness: 0.6, metalness: 0 },
          stencil: { width: 0.08, spacing: 0.6, offset: 0.3 },
          emissive: { intensity: 2, color: { r: 255, g: 200, b: 120 } },
        }),
      ]).success
    ).toBe(true);
    expect(parse([sign({ wear: null, paint: null, stencil: null, emissive: null })]).success).toBe(
      true
    );
    expect(parse([sign({ wear: { amount: 2 } })]).success).toBe(false);
    expect(parse([sign({ wear: { seed: 1.5 } })]).success).toBe(false);
    expect(parse([sign({ paint: { roughness: -0.1 } })]).success).toBe(false);
    expect(parse([sign({ stencil: { spacing: 0 } })]).success).toBe(false);
    expect(parse([sign({ emissive: { glow: 1 } })]).success).toBe(false);
  });
});

describe('spawnSceneDecals', () => {
  it('places each decal on its target by app id, in order, in the scene pool for its material', () => {
    const wall = addWall();
    const { entityIds } = spawnSceneDecals(
      sceneData([
        crack({ entityOpts: { userData: { note: 'first' } } }),
        crack({
          id: 'redCrack',
          position: { x: 0.5, y: 0, z: 0 },
          color: { r: 255, g: 0, b: 0 },
          opacity: 0.5,
        }),
      ])
    );
    expect(entityIds).toHaveLength(2);
    expect(entityIds.map((id) => world.getComponent(id, ComponentType.APP_ID)!.id)).toEqual([
      'crack',
      'redCrack',
    ]);
    expect(world.getComponent(entityIds[0], ComponentType.USER_DATA)).toEqual({ note: 'first' });
    expect(world.getComponent(entityIds[1], ComponentType.DECAL)).toMatchObject({
      target: wall,
      opacity: 0.5,
    });
    // The JSON colour as a three colour
    const red = merging.colors.find((entry) => entry.entityId === entityIds[1])!
      .color as THREE.Color;
    expect([red.r, red.g, red.b]).toEqual([1, 0, 0]);
    expect(merging.createMergeGroup).toHaveBeenCalledTimes(1);
    expect(kernel.error).not.toHaveBeenCalled();
  });

  it('places a decal whose up, size and depth are null at their defaults', () => {
    addWall();
    const [entityId] = spawnSceneDecals(
      sceneData([crack({ up: null, size: null, depth: null })])
    ).entityIds;
    expect(world.getComponent(entityId, ComponentType.DECAL)).toMatchObject({
      up: { x: 0, y: 1, z: 0 },
      size: undefined,
      depth: undefined,
    });
    expect(kernel.error).not.toHaveBeenCalled();
  });

  it("logs and skips a decal whose target isn't there, whose app id is taken, that misses or that throws", () => {
    addWall();
    world.createEntity({ appId: 'taken' });
    const { entityIds } = spawnSceneDecals(
      sceneData([
        crack({ id: 'noTarget', target: 'nope' }),
        crack({ id: 'taken' }),
        crack({ id: 'offTheWall', position: { x: 5, y: 0, z: 0 } }),
        crack({ id: 'noCell', source: { kind: 'ATLAS', atlas: 'walls', cell: 'nope' } }),
        crack(),
      ])
    );
    expect(entityIds).toHaveLength(1);
    const logged = kernel.error.mock.calls.map((call) => String(call[0]));
    expect(logged).toEqual([
      expect.stringMatching(
        /"decalScene"'s decal "noTarget" wasn't placed: its target "nope" is no entity/
      ),
      expect.stringMatching(
        /"taken" wasn't placed: an entity with the app id "taken" exists already/
      ),
      expect.stringMatching(/"offTheWall" wasn't placed: it misses its target's surface/),
      expect.stringMatching(/"noCell" wasn't placed: .*no cell "nope"/),
    ]);
  });

  it("places a decal on a surface whose code loads later once it's loaded", async () => {
    const wall = addWall();
    let isLoaded = false;
    registerDecalSurfaceProvider({
      id: 'test.lazy',
      matches: (entityId) => entityId === wall,
      isLoaded: () => isLoaded,
      loadAsync: async () => {
        isLoaded = true;
      },
      writePatch: (entityId, spec, patch, out) =>
        meshDecalSurface.writePatch(entityId, spec, patch, out),
    });
    try {
      const { entityIds, pending } = spawnSceneDecals(sceneData([crack()]));
      expect(entityIds).toEqual([]);
      await pending;
      expect(world.getEntityIdByAppId('crack')).toBeDefined();
    } finally {
      unregisterDecalSurfaceProvider('test.lazy');
    }
  });
});

describe('spawnSceneDecals with kept edits', () => {
  // The edits of the decal "crack" in the scene "decalScene"
  const keepEdits = (edits: Record<string, unknown>) => {
    kernel.store[LS_DECALS_KEY] = { decalScene: { crack: edits } };
  };

  it('places a decal with its kept edits over its JSON in the debug env, and the JSON outside it', () => {
    addWall();
    keepEdits({ opacity: 0.25, position: { x: 0.5, y: 0, z: 0 }, disabled: true });
    const { entityIds } = spawnSceneDecals(
      sceneData([crack({ entityOpts: { userData: { a: 1 } } })])
    );
    expect(world.getComponent(entityIds[0], ComponentType.DECAL)).toMatchObject({ opacity: 1 });
    expect(world.isDisabled(entityIds[0])).toBe(false);
    world.deleteEntity(entityIds[0]);

    kernel.isDebug = true;
    const [edited] = spawnSceneDecals(
      sceneData([crack({ entityOpts: { userData: { a: 1 } } })])
    ).entityIds;
    expect(world.getComponent(edited, ComponentType.DECAL)).toMatchObject({
      opacity: 0.25,
      position: { x: 0.5, y: 0, z: 0 },
    });
    // `disabled` goes into the entity options, the others kept
    expect(world.isDisabled(edited)).toBe(true);
    expect(world.getComponent(edited, ComponentType.USER_DATA)).toEqual({ a: 1 });
  });

  it("drops a field an edit sets back to null (its default), and a TEXT source's material", () => {
    kernel.isDebug = true;
    keepEdits({ size: null, depth: null, source: { kind: 'TEXT', text: 'HI', font: 'plexMono' } });
    const def = applyDecalDebugEdits('decalScene', crack({ size: 0.5, depth: 0.1 }));
    expect(def).not.toHaveProperty('size');
    expect(def).not.toHaveProperty('depth');
    expect(def).not.toHaveProperty('material');
    expect(def.source).toEqual({ kind: 'TEXT', text: 'HI', font: 'plexMono' });
    // Another scene's or decal's edits aren't this one's
    expect(applyDecalDebugEdits('otherScene', crack())).toEqual(crack());
    expect(applyDecalDebugEdits('decalScene', crack({ id: 'other' }))).toEqual(
      crack({ id: 'other' })
    );
  });
});

describe('preloadSceneDecalsAsync', () => {
  it("loads the scene's source kinds, and a decal of a kind not loaded is placed once it loads", async () => {
    addWall();
    let isLoaded = false;
    const loadAsync = vi.fn(async () => {
      isLoaded = true;
    });
    registerDecalSource<{ kind: 'test.sceneLazy' }>({
      kind: 'test.sceneLazy',
      resolve: () => ({ id: 'lazy', rect: [0, 0, 1, 1], size: [0.4, 0.4] }),
      isLoaded: () => isLoaded,
      loadAsync,
    });
    const lazy = crack({ source: { kind: 'test.sceneLazy' } as never });
    const { entityIds, pending } = spawnSceneDecals(sceneData([lazy]));
    expect(entityIds).toEqual([]);
    await pending;
    expect(world.getEntityIdByAppId('crack')).toBeDefined();
    // The preload: the kind's code (once), and a kind nothing registered left to the spawn
    isLoaded = false;
    const unknown = crack({ id: 'other', source: { kind: 'test.unknown' } as never });
    await preloadSceneDecalsAsync(sceneData([lazy, unknown]));
    expect([isLoaded, loadAsync.mock.calls.length]).toEqual([true, 2]);
  });
});

describe('the scene hooks', () => {
  it("load the spawn with a scene's assets, place its decals after its objects and await the rest before it's entered", async () => {
    addWall();
    const data = sceneData([crack()]);
    await decalSceneHooks.assetsLoaded!(data);
    decalSceneHooks.objectsCreated!(data);
    await decalSceneHooks.entered!();
    const id = world.getEntityIdByAppId('crack')!;
    expect(world.getComponent(id, ComponentType.DECAL)?.isDrawn).toBe(true);
    // The system follows it; the scene's exit ends its pool, and the system drops it
    decalSyncSystem(world);
    decalSceneHooks.exit!('decalScene');
    expect(world.getComponent(id, ComponentType.DECAL)!.pool.isDisposed()).toBe(true);
    // A scene without decals: nothing
    decalSceneHooks.objectsCreated!(sceneData([]));
    expect(kernel.error).not.toHaveBeenCalled();
  });
});
