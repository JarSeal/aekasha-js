import * as THREE from 'three/webgpu';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { ECSSystem } from '../../kernel/ecs/ECS';
import type { MeshProps } from '../../kernel/mesh/Mesh';
import { setRandomSeed } from '../../utils/RandomStreams';
import { createDecalPool, getLiveDecalPoolStates, getPoolState } from './DecalPools';
import type { CreateDecalPoolOpts } from './DecalPools';
import { registerDecalSource } from './DecalSources';
import { resolveDecalSource, spawnDecal, spawnDecalAsync, spawnDecalPatch } from './DecalSpawn';
import { decalState, runDecalSceneExit } from './DecalState';
import {
  meshDecalSurface,
  registerDecalSurfaceProvider,
  unregisterDecalSurfaceProvider,
} from './DecalSurfaces';
import type { DecalSurfaceProvider } from './DecalSurfaces';

// The kernel's and merging's calls the pool makes, recorded
const kernel = vi.hoisted(() => ({
  meshes: [] as { props: MeshProps; appId?: string; entityId: number }[],
  materials: new Map<string, { transparent: boolean }>(),
  warn: vi.fn(),
}));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: kernel.warn,
}));
vi.mock(import('../../kernel/assets/Material'), () => ({
  getMaterial: ((id: string) => kernel.materials.get(id)) as never,
}));
vi.mock(import('../../kernel/assets/Geometry'), () => ({
  saveBufferGeometry: ((geometry: THREE.BufferGeometry) => geometry) as never,
}));
vi.mock(import('../../kernel/assets/TextureAtlas'), () => ({
  getAtlasCell: ((atlas: string, cellId: string) =>
    atlas !== 'ground'
      ? undefined
      : {
          footprint: {
            uv: [0, 0.5, 0.25, 0.75],
            size: [512, 512],
            data: { physicalSize: [0.4, 0.4] },
          },
          track: {
            uv: [0, 0, 0.5, 0.125],
            size: [1024, 256],
            data: { physicalSize: [1.8, 0.45] },
          },
          bare: { uv: [0.5, 0.5, 0.75, 0.75], size: [512, 512] },
        }[cellId]) as never,
}));
vi.mock(import('../../kernel/mesh/Mesh'), () => ({
  createMeshEntity: ((props: MeshProps, opts: { world: ECSWorld; appId?: string }) => {
    const entityId = opts.world.createEntity();
    const mesh = new THREE.Mesh(props.geo as THREE.BufferGeometry);
    opts.world.addComponent(entityId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
    kernel.meshes.push({ props, appId: opts.appId, entityId });
    return entityId;
  }) as never,
}));

const merging = vi.hoisted(() => ({
  createMergeGroup: vi.fn(),
  addToMergeGroup: vi.fn(),
  updateMergeMember: vi.fn(),
  dissolveMergeGroup: vi.fn(),
  // The pool reuses its options object: each call's copied
  colors: [] as { entityId: number; color?: unknown; opacity?: number }[],
  setMergeMemberColor: vi.fn(),
}));
vi.mock(import('../merging/MergeGroups'), () => ({
  createMergeGroup: merging.createMergeGroup as never,
  addToMergeGroup: merging.addToMergeGroup,
  updateMergeMember: merging.updateMergeMember,
  dissolveMergeGroup: merging.dissolveMergeGroup,
}));
vi.mock(import('../merging/MergeMemberColor'), () => ({
  setMergeMemberColor: (entityId: number, opts: { color?: unknown; opacity?: number }) => {
    merging.colors.push({ entityId, ...opts });
    merging.setMergeMemberColor(entityId);
  },
}));

const UP = { x: 0, y: 1, z: 0 };
const stubIds: string[] = [];
const worldIds: string[] = [];
beforeAll(async () => {
  // three's DecalGeometry, which the mesh provider loads with the first mesh decal
  await meshDecalSurface.loadAsync!();
});
beforeEach(() => {
  decalState.isInstalled = true;
  decalState.exitListeners.clear();
  kernel.meshes.length = 0;
  kernel.materials.clear();
  kernel.materials.set('decals_blend', { transparent: true });
  kernel.materials.set('decals_cutout', { transparent: false });
  kernel.warn.mockClear();
  for (const fn of Object.values(merging)) if (typeof fn === 'function') fn.mockClear();
  merging.colors.length = 0;
  setRandomSeed(309);
});
afterEach(() => {
  for (const id of worldIds.splice(0)) ECSWorld.deleteWorld(id);
  for (const id of stubIds.splice(0)) unregisterDecalSurfaceProvider(id);
});

/** A world with the ground's mesh (8 m at (8, 0, −8), 2 m cells, facing up), and the pool's
 * system captured */
const createWorld = () => {
  const id = `decalPools-${worldIds.length}`;
  worldIds.push(id);
  const world = new ECSWorld({ id, maxEntities: 64 });
  const groundId = world.createEntity();
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(8, 8, 4, 4).rotateX(-Math.PI / 2));
  ground.position.set(8, 0, -8);
  world.addComponent(groundId, ComponentType.OBJECT3D, { value: ground, _lastVersion: 0 });
  const addSystem = vi.spyOn(world, 'addSystem');
  const removeSystem = vi.spyOn(world, 'removeSystem');
  const run = (dt: number) => (addSystem.mock.calls.at(-1)![2] as ECSSystem)(world, dt);
  return { world, groundId, run, removeSystem };
};

const createPool = (world: ECSWorld, opts: Partial<CreateDecalPoolOpts> = {}) =>
  createDecalPool({ id: 'prints', material: 'decals_blend', atlas: 'ground', world, ...opts });

/** An `ATLAS` source of the pool's atlas */
const cell = (id: string | string[]) => ({ kind: 'ATLAS' as const, cell: id });

/** The vertices a patch draws: its index's largest + 1 (its attributes span the place's arrays) */
const getDrawnVertexCount = (geometry: THREE.BufferGeometry) => {
  const index = geometry.index!;
  let largest = -1;
  for (let i = 0; i < index.count; i++) largest = Math.max(largest, index.getX(i));
  return largest + 1;
};

/** The opacity last written for an entity */
const getOpacity = (entityId: number) =>
  merging.colors.filter((write) => write.entityId === entityId).at(-1)?.opacity;

/** A provider matching the entities in `ids`: a quad at the decal (a miss off x 0..20) */
const addStubProvider = (ids: Set<number>, extra: Partial<DecalSurfaceProvider> = {}) => {
  const provider: DecalSurfaceProvider = {
    id: `stub${stubIds.length}`,
    matches: (entityId) => ids.has(entityId),
    writePatch: (_entityId, spec, patch, out) => {
      if (spec.position.x < 0 || spec.position.x > 20) return false;
      const arrays = patch.getArrays(4);
      for (let i = 0; i < 4; i++) {
        arrays.positions.set(
          [spec.position.x + (i & 1) * spec.width, 0, spec.position.z - (i >> 1) * spec.height],
          i * 3
        );
        arrays.decalUvs.set([i & 1, i >> 1], i * 2);
      }
      arrays.indices.set([0, 2, 1, 1, 2, 3]);
      out.vertexCount = 4;
      out.indexCount = 6;
      out.stride = 1;
      return true;
    },
    ...extra,
  };
  stubIds.push(provider.id);
  registerDecalSurfaceProvider(provider);
  return provider;
};

describe('createDecalPool', () => {
  it('makes a BATCHED merge group sized for its patches, JOIN only for a BLEND material', () => {
    const { world } = createWorld();
    createPool(world, { maxPatchVertices: 100 });
    expect(merging.createMergeGroup).toHaveBeenCalledWith(
      {
        id: 'prints',
        mode: 'BATCHED',
        castShadow: false,
        receiveShadow: true,
        geometryReserve: { vertices: 100, indices: 6 * 81 },
        transparentOrder: 'JOIN',
      },
      world
    );
    createPool(world, { id: 'cracks', material: 'decals_cutout' });
    expect(merging.createMergeGroup.mock.calls[1][0]).not.toHaveProperty('transparentOrder');
  });

  it('refuses a material not loaded, sizes out of range and an extra attribute it can’t take', () => {
    const { world } = createWorld();
    expect(() => createPool(world, { material: 'nope' })).toThrow(/"nope" isn't loaded/);
    expect(() => createPool(world, { maxDecals: 0 })).toThrow(/maxDecals is 0/);
    expect(() => createPool(world, { maxPatchVertices: 2 })).toThrow(/maxPatchVertices is 2/);
    expect(() => createPool(world, { maxDecals: 4, fifoFade: 5 })).toThrow(/fifoFade is 5/);
    expect(() => createPool(world, { attributes: { uv1: 2 } })).toThrow(/"uv1" is the patch's own/);
    expect(() => createPool(world, { attributes: { row: 5 } })).toThrow(/"row"'s size is 5/);
    expect(merging.createMergeGroup).not.toHaveBeenCalled();
  });

  it('throws without the decals() feature', () => {
    const { world } = createWorld();
    decalState.isInstalled = false;
    expect(() => createPool(world)).toThrow(/list decals\(\) from 'aekasha\/decals'/);
  });
});

describe('spawnDecal', () => {
  it('joins a mesh entity at the origin to the group, its patch on the surface in world space', () => {
    const { world, groundId } = createWorld();
    const pool = createPool(world);
    const entityId = spawnDecal(pool, {
      target: groundId,
      position: { x: 9, y: 0, z: -7.5 },
      normal: UP,
      source: cell('footprint'),
      rotation: 0,
    })!;
    expect(kernel.meshes).toHaveLength(1);
    const { props, appId } = kernel.meshes[0];
    expect(props).toMatchObject({
      mat: 'decals_blend',
      castShadow: false,
      receiveShadow: true,
      renderOrder: 10,
    });
    expect(props).not.toHaveProperty('position');
    expect(appId).toBe('decalPool/prints/0');
    expect(merging.addToMergeGroup).toHaveBeenCalledWith('prints', [entityId], world);
    expect(getOpacity(entityId)).toBe(1);
    expect(pool.getDecalCount()).toBe(1);

    const geometry = props.geo as THREE.BufferGeometry;
    for (const name of ['position', 'normal', 'uv', 'uv1'])
      expect(geometry.getAttribute(name)).toBeDefined();
    expect(geometry.index!.count).toBeGreaterThan(0);
    // Around (9, −7.5) in the world, lifted 5 mm, inside the cell's rect in the atlas
    const box = geometry.boundingBox!;
    expect(box.min.x).toBeGreaterThan(8.3);
    expect(box.max.x).toBeLessThan(9.7);
    expect(box.min.z).toBeGreaterThan(-8.2);
    expect(box.max.z).toBeLessThan(-6.8);
    expect(box.max.y).toBeCloseTo(0.005, 6);
    const uv1 = geometry.getAttribute('uv1');
    const centre = { u: 0, n: 0 };
    for (let i = 0; i < getDrawnVertexCount(geometry); i++) {
      if (uv1.getX(i) < 0 || uv1.getX(i) > 1) continue;
      centre.u += geometry.getAttribute('uv').getX(i);
      centre.n++;
    }
    expect(centre.u / centre.n).toBeGreaterThan(0);
    expect(centre.u / centre.n).toBeLessThan(0.25);
  });

  it('returns null off the surface or on a target no provider matches, and refuses an unknown cell or one it has no size for', () => {
    const { world, groundId } = createWorld();
    const pool = createPool(world);
    const at = (x: number) => ({ target: groundId, position: { x, y: 0, z: -8 }, normal: UP });
    expect(spawnDecal(pool, { ...at(13), source: cell('footprint') })).toBe(null);
    expect(
      spawnDecal(pool, { ...at(8), target: world.createEntity(), source: cell('footprint') })
    ).toBe(null);
    expect(kernel.meshes).toHaveLength(0);
    expect(() => spawnDecal(pool, { ...at(8), source: cell('paw') })).toThrow(
      /atlas "ground" has no cell "paw"/
    );
    expect(() => spawnDecal(pool, { ...at(8), source: cell('bare') })).toThrow(
      /"bare" has no size of its own/
    );
    expect(spawnDecal(pool, { ...at(8), source: cell('bare'), size: 0.5 })).not.toBeNull();
    expect(() =>
      spawnDecal(pool, { ...at(8), source: { kind: 'ATLAS', atlas: 'sky', cell: 'footprint' } })
    ).toThrow(/atlas "sky" has no cell/);
  });

  it("sizes a decal by a width with the cell's aspect", () => {
    const { world, groundId } = createWorld();
    const pool = createPool(world);
    spawnDecal(pool, {
      target: groundId,
      position: { x: 8, y: 0, z: -8 },
      normal: UP,
      source: cell('track'),
      size: 3.6,
      rotation: 0,
    });
    const geometry = kernel.meshes[0].props.geo as THREE.BufferGeometry;
    const uv1 = geometry.getAttribute('uv1');
    const position = geometry.getAttribute('position');
    // u counts 3.6 m along x, v 0.9 m along −z
    expect((uv1.getX(1) - uv1.getX(0)) * 3.6).toBeCloseTo(position.getX(1) - position.getX(0), 3);
    expect((uv1.getY(1) - uv1.getY(0)) * -0.9).toBeCloseTo(position.getZ(1) - position.getZ(0), 3);
    // The mesh's triangles clipped to the decal: 3.6 × 0.9 m
    const box = geometry.boundingBox!;
    expect(box.max.x - box.min.x).toBeCloseTo(3.6, 4);
    expect(box.max.z - box.min.z).toBeCloseTo(0.9, 4);
  });

  it("takes the oldest decal's place when full, rewriting it in place, and fades the oldest by their place in line", () => {
    const { world, groundId } = createWorld();
    const pool = createPool(world, { maxDecals: 4, fifoFade: 2 });
    const spawn = (x: number) =>
      spawnDecal(pool, {
        target: groundId,
        position: { x, y: 0, z: -8.5 },
        normal: UP,
        source: cell('footprint'),
        rotation: 0,
      })!;
    const ids = [6.5, 7, 9, 9.5].map(spawn);
    const state = getPoolState(pool)!;
    expect(state.evictions).toBe(0);
    // Full: the oldest two go next, at a third and two thirds
    expect(getOpacity(ids[0])).toBeCloseTo(1 / 3, 6);
    expect(getOpacity(ids[1])).toBeCloseTo(2 / 3, 6);
    expect(getOpacity(ids[2])).toBe(1);
    const geometry = kernel.meshes[0].props.geo as THREE.BufferGeometry;
    const buffer = geometry.getAttribute('position').array.buffer;

    expect(spawn(10.5)).toBe(ids[0]);
    // The FIFO took the oldest's place: the debugger's pressure figure
    expect(state.evictions).toBe(1);
    expect(kernel.meshes).toHaveLength(4);
    expect(merging.updateMergeMember).toHaveBeenCalledWith(ids[0], world);
    expect(getOpacity(ids[0])).toBe(1);
    expect(getOpacity(ids[1])).toBeCloseTo(1 / 3, 6);
    expect(getOpacity(ids[2])).toBeCloseTo(2 / 3, 6);
    // The same arrays, the patch now at x 10.5
    expect(geometry.getAttribute('position').array.buffer).toBe(buffer);
    expect(geometry.boundingBox!.min.x).toBeGreaterThan(10.2);
    expect(pool.getDecalCount()).toBe(4);

    // A respawn whose patch has other counts keeps its place's attributes: none made per spawn
    const second = kernel.meshes[1].props.geo as THREE.BufferGeometry;
    const names = ['position', 'normal', 'uv', 'uv1'];
    const attributes = names.map((name) => second.getAttribute(name));
    const index = second.index!;
    const indexCount = index.count;
    expect(
      spawnDecal(pool, {
        target: groundId,
        position: { x: 8, y: 0, z: -8 },
        normal: UP,
        source: cell('footprint'),
        rotation: Math.PI / 4,
        size: 1.3,
      })
    ).toBe(ids[1]);
    names.forEach((name, i) => expect(second.getAttribute(name)).toBe(attributes[i]));
    expect(second.index).toBe(index);
    expect(index.count).not.toBe(indexCount);
    // Every vertex of the attribute within the patch's bounds: three bounds a batch's slot by
    // all of them, so a tail elsewhere (the origin, an older patch) would stretch the decal's
    const position = second.getAttribute('position');
    expect(getDrawnVertexCount(second)).toBeLessThan(position.count);
    const bounds = second.boundingBox!.clone().expandByScalar(1e-5);
    const point = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      expect(bounds.containsPoint(point.fromBufferAttribute(position, i))).toBe(true);
      expect(second.boundingSphere!.distanceToPoint(point)).toBeLessThanOrEqual(1e-5);
    }
  });

  it("fades a lifetime's end by time, hides the decal when it ends and gives its place to the next spawn", () => {
    const { world, groundId, run } = createWorld();
    const pool = createPool(world, { maxDecals: 4, fifoFade: 0 });
    const spawn = (lifetimeSec?: number) =>
      spawnDecal(pool, {
        target: groundId,
        position: { x: 8, y: 0, z: -8 },
        normal: UP,
        source: cell('footprint'),
        rotation: 0,
        lifetimeSec,
        fadeSec: 1,
      })!;
    const timed = spawn(2);
    const lasting = spawn();
    const writes = () => merging.setMergeMemberColor.mock.calls.length;
    let before = writes();
    run(0.5);
    expect(writes()).toBe(before);
    run(1);
    expect(getOpacity(timed)).toBeCloseTo(0.5, 5);
    // Only the fading decal is written
    expect(writes()).toBe(before + 1);
    run(0.6);
    expect(world.isDisabled(timed)).toBe(true);
    expect(world.isDisabled(lasting)).toBe(false);
    expect(pool.getDecalCount()).toBe(1);
    before = writes();
    run(5);
    expect(writes()).toBe(before);

    expect(spawn()).toBe(timed);
    expect(world.isDisabled(timed)).toBe(false);
    expect(kernel.meshes).toHaveLength(2);
    expect(getOpacity(timed)).toBe(1);
    expect(pool.getDecalCount()).toBe(2);
  });

  it('draws a cell from a list and a missing rotation from its random stream', () => {
    const stamp = () => {
      const { world, groundId } = createWorld();
      const pool = createPool(world, { id: `p${worldIds.length}` });
      const cells: string[] = [];
      for (let i = 0; i < 6; i++) {
        spawnDecal(pool, {
          target: groundId,
          position: { x: 8, y: 0, z: -8 },
          normal: UP,
          source: cell(['footprint', 'track']),
        });
        const geometry = kernel.meshes.at(-1)!.props.geo as THREE.BufferGeometry;
        cells.push(
          `${geometry.getAttribute('uv').getY(0).toFixed(4)}:${geometry.getAttribute('uv1').getX(0).toFixed(4)}`
        );
      }
      return cells;
    };
    setRandomSeed(1);
    const first = stamp();
    setRandomSeed(1);
    expect(stamp()).toEqual(first);
    expect(new Set(first).size).toBeGreaterThan(1);
  });

  it("ends with its scene's exit, and dispose deletes its decals and group", () => {
    const { world, groundId, removeSystem } = createWorld();
    const pool = createPool(world);
    const opts = {
      target: groundId,
      position: { x: 8, y: 0, z: -8 },
      normal: UP,
      source: cell('footprint'),
    };
    const entityId = spawnDecal(pool, opts)!;
    const state = getPoolState(pool)!;
    expect(getLiveDecalPoolStates().has(state)).toBe(true);
    runDecalSceneExit();
    expect(pool.isDisposed()).toBe(true);
    expect(getLiveDecalPoolStates().has(state)).toBe(false);
    expect(removeSystem).toHaveBeenCalledWith('decalPool:prints');
    expect(spawnDecal(pool, opts)).toBeNull();
    expect(kernel.warn).toHaveBeenCalledWith(expect.stringMatching(/"prints" is gone/));

    const other = createPool(world, { id: 'other' });
    const otherId = spawnDecal(other, opts)!;
    expect(decalState.exitListeners.size).toBe(1);
    expect(getLiveDecalPoolStates().has(getPoolState(other)!)).toBe(true);
    other.dispose();
    expect(getLiveDecalPoolStates().has(getPoolState(other)!)).toBe(false);
    other.dispose();
    expect(world.isAlive(otherId)).toBe(false);
    expect(world.isAlive(entityId)).toBe(true);
    expect(merging.dissolveMergeGroup).toHaveBeenCalledTimes(1);
    expect(merging.dissolveMergeGroup).toHaveBeenCalledWith('other', world);
    expect(decalState.exitListeners.size).toBe(0);
  });

  it('asks the newest provider first, the mesh provider last, and takes no place for a miss', () => {
    const { world, groundId } = createWorld();
    const pool = createPool(world, { maxDecals: 1, fifoFade: 0 });
    const stubbed = new Set([groundId]);
    addStubProvider(stubbed);
    const at = (x: number) => ({
      target: groundId,
      position: { x, y: 0, z: -8 },
      source: cell('footprint'),
      rotation: 0,
    });
    // The stub's quad: no normal needed, 4 vertices
    const first = spawnDecal(pool, at(8))!;
    expect(getDrawnVertexCount(kernel.meshes[0].props.geo as THREE.BufferGeometry)).toBe(4);
    // A miss in a full pool leaves its decal drawn
    expect(spawnDecal(pool, at(-5))).toBeNull();
    expect(world.isDisabled(first)).toBe(false);
    expect(pool.getDecalCount()).toBe(1);
    // Without the stub, the mesh provider: it needs the normal
    stubbed.clear();
    expect(() => spawnDecal(pool, at(8))).toThrow(/needs a normal/);
    expect(pool.getDecalCount()).toBe(1);
  });

  it("throws for a surface whose code isn't loaded, which spawnDecalAsync loads", async () => {
    const { world, groundId } = createWorld();
    const pool = createPool(world);
    let isLoaded = false;
    addStubProvider(new Set([groundId]), {
      isLoaded: () => isLoaded,
      loadAsync: async () => {
        isLoaded = true;
      },
    });
    const opts = {
      target: groundId,
      position: { x: 8, y: 0, z: -8 },
      source: cell('footprint'),
    };
    expect(() => spawnDecal(pool, opts)).toThrow(/loads its code on first use/);
    expect(await spawnDecalAsync(pool, opts)).not.toBeNull();
    expect(spawnDecal(pool, opts)).not.toBeNull();
  });
});

describe('spawnDecalAsync', () => {
  /** A 1 m box entity at (2, 0, 0) */
  const addBox = (world: ECSWorld, mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))) => {
    const entityId = world.createEntity();
    mesh.position.set(2, 0, 0);
    world.addComponent(entityId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
    return entityId;
  };
  const onFront = { position: { x: 2, y: 0, z: 0.5 }, normal: { x: 0, y: 0, z: 2 } };

  it("projects the cell onto the mesh's face, u along +x and v up, lifted along it", async () => {
    const { world } = createWorld();
    const pool = createPool(world);
    const boxId = addBox(world);
    const entityId = await spawnDecalAsync(pool, {
      target: boxId,
      ...onFront,
      source: cell('footprint'),
      rotation: 0,
    });
    expect(entityId).not.toBeNull();
    expect(merging.addToMergeGroup).toHaveBeenCalledWith('prints', [entityId], world);
    const geometry = kernel.meshes[0].props.geo as THREE.BufferGeometry;
    const position = geometry.getAttribute('position');
    const uv1 = geometry.getAttribute('uv1');
    const vertexCount = getDrawnVertexCount(geometry);
    expect(geometry.index!.count).toBe(vertexCount);
    for (let i = 0; i < vertexCount; i++) {
      expect(position.getZ(i)).toBeCloseTo(0.505, 5);
      expect(position.getX(i)).toBeGreaterThanOrEqual(1.8 - 1e-6);
      expect(position.getX(i)).toBeLessThanOrEqual(2.2 + 1e-6);
      // 0.4 m wide: u counts x from 1.8, v counts y from −0.2
      expect(uv1.getX(i)).toBeCloseTo((position.getX(i) - 1.8) / 0.4, 5);
      expect(uv1.getY(i)).toBeCloseTo((position.getY(i) + 0.2) / 0.4, 5);
      expect(geometry.getAttribute('normal').getZ(i)).toBeCloseTo(1, 6);
    }
  });

  it('returns null for a decal missing the mesh or a mesh gone, without taking a place', async () => {
    const { world } = createWorld();
    const pool = createPool(world);
    const boxId = addBox(world);
    const away = { ...onFront, position: { x: 9, y: 0, z: 0.5 } };
    expect(await spawnDecalAsync(pool, { target: boxId, ...away, source: cell('footprint') })).toBe(
      null
    );
    world.deleteEntity(boxId);
    expect(
      await spawnDecalAsync(pool, { target: boxId, ...onFront, source: cell('footprint') })
    ).toBeNull();
    expect(kernel.meshes).toHaveLength(0);
    expect(pool.getDecalCount()).toBe(0);
  });

  it("refuses a mesh that isn't a plain one", async () => {
    const { world } = createWorld();
    const pool = createPool(world);
    const instancedId = addBox(
      world,
      new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 2)
    );
    await expect(
      spawnDecalAsync(pool, { target: instancedId, ...onFront, source: cell('footprint') })
    ).rejects.toThrow(/isn't a plain mesh/);
  });

  it("grows a place's arrays for a decal past maxPatchVertices", async () => {
    const { world } = createWorld();
    const pool = createPool(world, { maxPatchVertices: 4 });
    const boxId = addBox(world);
    // The whole face and the side faces' edges within the depth: past the 4 vertices
    await spawnDecalAsync(pool, {
      target: boxId,
      ...onFront,
      source: cell('footprint'),
      size: [2, 2],
      depth: 0.2,
    });
    const geometry = kernel.meshes[0].props.geo as THREE.BufferGeometry;
    expect(geometry.getAttribute('position').count).toBeGreaterThan(4);
    expect(geometry.index!.count).toBe(geometry.getAttribute('position').count);
  });

  it('returns null when the pool goes during the load', async () => {
    const { world, groundId } = createWorld();
    const pool = createPool(world);
    addStubProvider(new Set([groundId]), {
      isLoaded: () => false,
      loadAsync: () => Promise.resolve(),
    });
    const spawned = spawnDecalAsync(pool, {
      target: groundId,
      position: { x: 8, y: 0, z: -8 },
      source: cell('footprint'),
    });
    pool.dispose();
    expect(await spawned).toBeNull();
    expect(kernel.meshes).toHaveLength(0);
  });
});

describe('spawnDecalPatch', () => {
  it('draws the patch written, and gives a taken place back for nothing written or a throw', () => {
    const { world } = createWorld();
    const pool = createPool(world, { maxDecals: 1, fifoFade: 0 });
    const written = spawnDecalPatch(pool, {
      lifetimeSec: 5,
      write: (patch, out) => {
        const arrays = patch.getArrays();
        expect(arrays.positions.length).toBe(169 * 3);
        arrays.indices.set([0, 1, 2]);
        out.vertexCount = 3;
        out.indexCount = 3;
        out.stride = 1;
        return true;
      },
    })!;
    expect(written).not.toBeNull();
    expect(pool.getDecalCount()).toBe(1);
    // A full pool's place taken, then given back: hidden and free
    expect(
      spawnDecalPatch(pool, {
        write: (patch) => {
          patch.getArrays();
          return false;
        },
      })
    ).toBeNull();
    expect(world.isDisabled(written)).toBe(true);
    expect(pool.getDecalCount()).toBe(0);
    expect(() =>
      spawnDecalPatch(pool, {
        write: (patch) => {
          patch.getArrays();
          throw new Error('too long');
        },
      })
    ).toThrow(/too long/);
    expect(pool.getDecalCount()).toBe(0);
    expect(kernel.meshes).toHaveLength(1);
  });
});

describe('resolveDecalSource', () => {
  it("returns a cell's look once per pool, and a registered kind's", () => {
    const { world } = createWorld();
    const pool = createPool(world);
    const look = resolveDecalSource(pool, cell('track'));
    expect(look).toEqual({ id: 'track', rect: [0, 0, 0.5, 0.125], size: [1.8, 0.45] });
    expect(resolveDecalSource(pool, cell('track'))).toBe(look);
    const noAtlas = createPool(world, { id: 'plain', atlas: undefined });
    expect(() => resolveDecalSource(noAtlas, cell('track'))).toThrow(/names no atlas/);

    expect(() => registerDecalSource({ kind: 'ATLAS', resolve: () => look })).toThrow(/built in/);
    registerDecalSource<{ kind: 'test.whole' }>({
      kind: 'test.whole',
      resolve: () => ({ id: 'whole', rect: [0, 0, 1, 1], size: [2, 1] }),
    });
    expect(resolveDecalSource(pool, { kind: 'test.whole' } as never).size).toEqual([2, 1]);
    expect(() => resolveDecalSource(pool, { kind: 'test.none' } as never)).toThrow(
      /no decal source of the kind "test.none"/
    );
  });
});

describe('a source kind’s optional parts', () => {
  it('throws for a kind whose code isn’t loaded, which spawnDecalAsync loads', async () => {
    const { world, groundId } = createWorld();
    const pool = createPool(world);
    addStubProvider(new Set([groundId]));
    let isLoaded = false;
    const loadAsync = vi.fn(async () => {
      isLoaded = true;
    });
    registerDecalSource<{ kind: 'test.lazy' }>({
      kind: 'test.lazy',
      resolve: () => ({ id: 'lazy', rect: [0, 0, 1, 1], size: [1, 1] }),
      isLoaded: () => isLoaded,
      loadAsync,
    });
    const opts = {
      target: groundId,
      position: { x: 8, y: 0, z: -8 },
      source: { kind: 'test.lazy' } as never,
      rotation: 0,
    };
    expect(() => spawnDecal(pool, opts)).toThrow(/"test.lazy" loads its code on first use/);
    expect(() => resolveDecalSource(pool, opts.source)).toThrow(/loads its code on first use/);
    expect(pool.getDecalCount()).toBe(0);
    expect(await spawnDecalAsync(pool, opts)).not.toBeNull();
    expect(spawnDecal(pool, opts)).not.toBeNull();
    expect(loadAsync).toHaveBeenCalledTimes(1);
  });

  it('registers a feature’s kind with its first async spawn, from its loader', async () => {
    const { world, groundId } = createWorld();
    const pool = createPool(world);
    addStubProvider(new Set([groundId]));
    const loader = vi.fn(async () => {
      registerDecalSource<{ kind: 'test.loaded' }>({
        kind: 'test.loaded',
        resolve: () => ({ id: 'loaded', rect: [0, 0, 1, 1], size: [1, 1] }),
      });
    });
    decalState.sourceLoaders.set('test.loaded', loader);
    const opts = {
      target: groundId,
      position: { x: 8, y: 0, z: -8 },
      source: { kind: 'test.loaded' } as never,
      rotation: 0,
    };
    try {
      expect(() => spawnDecal(pool, opts)).toThrow(/"test.loaded" loads its code on first use/);
      expect(await spawnDecalAsync(pool, opts)).not.toBeNull();
      expect(spawnDecal(pool, opts)).not.toBeNull();
      expect(loader).toHaveBeenCalledTimes(1);
    } finally {
      decalState.sourceLoaders.delete('test.loaded');
    }
  });

  it('shapes the patch after the surface, writing the pool’s extra attributes by its place, and misses', () => {
    const { world, groundId } = createWorld();
    const pool = createPool(world, { maxDecals: 2, fifoFade: 0, attributes: { row: 1 } });
    addStubProvider(new Set([groundId]));
    registerDecalSource<{ kind: 'test.shaped'; isMiss?: boolean }>({
      kind: 'test.shaped',
      resolve: (source) => ({
        id: source.isMiss ? 'miss' : 'quad',
        rect: [0, 0, 1, 1],
        size: [1, 1],
      }),
      shapePatch: (look, spec, patch, out) => {
        if (look.id === 'miss') return false;
        // The surface's quad, read back, its first triangle kept, each vertex its place's row
        const arrays = patch.getArrays();
        expect([out.vertexCount, arrays.positions[0]]).toEqual([4, spec.position.x]);
        arrays.attributes!.row.fill(patch.index, 0, 3);
        out.vertexCount = 3;
        out.indexCount = 3;
        return true;
      },
    });
    const at = (isMiss: boolean) => ({
      target: groundId,
      position: { x: 8, y: 0, z: -8 },
      source: { kind: 'test.shaped', isMiss } as never,
      rotation: 0,
    });
    spawnDecal(pool, at(false));
    const second = spawnDecal(pool, at(false))!;
    const geometry = kernel.meshes[1].props.geo as THREE.BufferGeometry;
    expect(geometry.index!.count).toBe(3);
    const row = geometry.getAttribute('row');
    expect([row.itemSize, row.getX(0), row.getX(2)]).toEqual([1, 1, 1]);
    expect((kernel.meshes[0].props.geo as THREE.BufferGeometry).getAttribute('row').getX(0)).toBe(
      0
    );
    // The shape's miss comes after the surface took a place: the full pool's oldest is gone
    expect(spawnDecal(pool, at(true))).toBeNull();
    expect(pool.getDecalCount()).toBe(1);
    expect(world.isDisabled(second)).toBe(false);
  });
});
