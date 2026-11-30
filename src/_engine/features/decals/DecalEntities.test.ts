import * as THREE from 'three/webgpu';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { MeshProps } from '../../kernel/mesh/Mesh';
import { setRandomSeed } from '../../utils/RandomStreams';
import {
  createDecalEntityAsync,
  decalSyncSystem,
  getDecalEntityPlace,
  updateDecalEntity,
} from './DecalEntities';
import type { CreateDecalEntityProps } from './DecalEntities';
import { createDecalPool } from './DecalPools';
import type { DecalPool } from './DecalPools';
import { registerDecalSource } from './DecalSources';
import { spawnDecalAsync } from './DecalSpawn';
import { decalState } from './DecalState';
import { meshDecalSurface } from './DecalSurfaces';

// The kernel's and merging's calls the pool makes, recorded (as DecalPools.test.ts)
const kernel = vi.hoisted(() => ({
  meshes: [] as { props: MeshProps; entityId: number }[],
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
    atlas !== 'walls'
      ? undefined
      : {
          crack: { uv: [0, 0.5, 0.25, 0.75], size: [512, 512], data: { physicalSize: [0.4, 0.4] } },
          leak: {
            uv: [0.5, 0.5, 0.75, 0.75],
            size: [512, 512],
            data: { physicalSize: [0.6, 0.6] },
          },
        }[cellId]) as never,
}));
vi.mock(import('../../kernel/mesh/Mesh'), () => ({
  createMeshEntity: ((props: MeshProps, opts: { world: ECSWorld; appId?: string }) => {
    const entityId = opts.world.createEntity({ appId: opts.appId });
    const mesh = new THREE.Mesh(props.geo as THREE.BufferGeometry);
    opts.world.addComponent(entityId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
    kernel.meshes.push({ props, entityId });
    return entityId;
  }) as never,
}));

const merging = vi.hoisted(() => ({
  createMergeGroup: vi.fn(),
  addToMergeGroup: vi.fn(),
  updateMergeMember: vi.fn(),
  dissolveMergeGroup: vi.fn(),
  colors: [] as { entityId: number; color?: unknown; opacity?: number }[],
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
  },
}));

const worldIds: string[] = [];
beforeAll(async () => {
  await meshDecalSurface.loadAsync!();
});
beforeEach(() => {
  decalState.isInstalled = true;
  decalState.exitListeners.clear();
  kernel.meshes.length = 0;
  kernel.materials.clear();
  kernel.materials.set('walls_cutout', { transparent: false });
  kernel.materials.set('walls_blend', { transparent: true });
  kernel.warn.mockClear();
  for (const fn of Object.values(merging)) if (typeof fn === 'function') fn.mockClear();
  merging.colors.length = 0;
  setRandomSeed(396);
});
afterEach(() => {
  for (const id of worldIds.splice(0)) ECSWorld.deleteWorld(id);
});

/** A world with a 2 m wall facing +z, its centre at (4, 1, −2), and a 1 m crate at (−3, 0.5, 0) */
const createWorld = () => {
  const id = `decalEntities-${worldIds.length}`;
  worldIds.push(id);
  const world = new ECSWorld({ id, maxEntities: 64 });
  const addMesh = (geometry: THREE.BufferGeometry, x: number, y: number, z: number) => {
    const entityId = world.createEntity();
    const mesh = new THREE.Mesh(geometry);
    mesh.position.set(x, y, z);
    world.addComponent(entityId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
    return { entityId, mesh };
  };
  const wall = addMesh(new THREE.PlaneGeometry(2, 2, 2, 2), 4, 1, -2);
  const crate = addMesh(new THREE.BoxGeometry(1, 1, 1), -3, 0.5, 0);
  return { world, wall, crate, sync: () => decalSyncSystem(world) };
};

/** A crack on the wall's middle, in the wall's own space, in the scene pool of `walls_cutout` */
const crackProps = (target: number): CreateDecalEntityProps => ({
  target,
  position: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 1 },
  source: { kind: 'ATLAS', atlas: 'walls', cell: 'crack' },
  material: 'walls_cutout',
});

const getGeometry = (world: ECSWorld, entityId: number) =>
  (world.getComponent(entityId, ComponentType.OBJECT3D)!.value as THREE.Mesh).geometry;

/** The drawn vertices' world positions' and decal UVs' range (the patch's first `count`) */
const readPatch = (geometry: THREE.BufferGeometry) => {
  const index = geometry.index!;
  let count = 0;
  for (let i = 0; i < index.count; i++) count = Math.max(count, index.getX(i) + 1);
  const box = new THREE.Box3();
  const position = geometry.getAttribute('position');
  const uv1 = geometry.getAttribute('uv1');
  /** Whether v (the source's top) grows with world y over the patch */
  let vAlongY = 0;
  for (let i = 0; i < count; i++) {
    box.expandByPoint(new THREE.Vector3().fromBufferAttribute(position, i));
    vAlongY += (uv1.getY(i) - 0.5) * (position.getY(i) - box.getCenter(new THREE.Vector3()).y);
  }
  return { count, box, vAlongY };
};

/** Moves an entity's mesh as `object3DSyncSystem` would: its version goes up */
const move = (world: ECSWorld, entityId: number, x: number, y: number, z: number) => {
  const object = world.getComponent(entityId, ComponentType.OBJECT3D)!;
  object.value.position.set(x, y, z);
  object._lastVersion++;
};

describe('createDecalEntityAsync', () => {
  it("places a decal on the target in its scene's pool, its placement kept in the target's space", async () => {
    const { world, wall } = createWorld();
    const id = await createDecalEntityAsync(crackProps(wall.entityId), {
      world,
      appId: 'wallCrack',
      userData: { note: 'a crack' },
    });
    expect(id).not.toBeNull();
    // The scene pool for the material: a BATCHED group of 1024 places, no FIFO fade
    expect(merging.createMergeGroup.mock.calls[0][0]).toMatchObject({ id: 'decals:walls_cutout' });
    const { state, place } = getDecalEntityPlace(id!, world)!;
    expect(state!.pool).toMatchObject({ maxDecals: 1024, material: 'walls_cutout' });
    expect([state!.held[place], state!.orderCount, state!.pool.getDecalCount()]).toEqual([1, 0, 1]);
    expect(world.getEntityIdByAppId('wallCrack')).toBe(id);
    expect(world.getComponent(id!, ComponentType.USER_DATA)).toEqual({ note: 'a crack' });
    const data = world.getComponent(id!, ComponentType.DECAL)!;
    expect(data).toMatchObject({
      target: wall.entityId,
      position: { x: 0, y: 0, z: 0 },
      normal: { x: 0, y: 0, z: 1 },
      up: { x: 0, y: 1, z: 0 },
      rotation: 0,
      isDrawn: true,
      opacity: 1,
    });
    // The cell's 0.4 m square on the wall's face, at its centre in world space, lifted 5 mm
    const { box } = readPatch(getGeometry(world, id!));
    expect(box.min.x).toBeCloseTo(3.8, 5);
    expect(box.max.y).toBeCloseTo(1.2, 5);
    expect(box.max.z).toBeCloseTo(-1.995, 5);
  });

  it("turns the decal's top along up, the target's +y by default, on any face", async () => {
    const { world, crate } = createWorld();
    // The crate's faces: +x, −z (rotation 0 is upside down there) and +z
    for (const normal of [
      { x: 1, y: 0, z: 0 },
      { x: 0, y: 0, z: -1 },
      { x: 0, y: 0, z: 1 },
    ]) {
      const id = await createDecalEntityAsync(
        {
          ...crackProps(crate.entityId),
          position: { x: normal.x * 0.5, y: 0, z: normal.z * 0.5 },
          normal,
          size: 0.5,
        },
        { world }
      );
      expect(readPatch(getGeometry(world, id!)).vAlongY).toBeGreaterThan(0.1);
    }
    // up −y and a half turn more: still upright
    const flipped = await createDecalEntityAsync(
      {
        ...crackProps(crate.entityId),
        position: { x: 0, y: 0, z: 0.5 },
        up: { x: 0, y: -1, z: 0 },
        rotation: Math.PI,
        size: 0.5,
      },
      { world }
    );
    expect(readPatch(getGeometry(world, flipped!)).vAlongY).toBeGreaterThan(0.1);
  });

  it("takes a WORLD placement into the target's space, and keeps a list's cell drawn", async () => {
    const { world, crate } = createWorld();
    crate.mesh.rotation.y = Math.PI / 2;
    // The crate's local +z face is world +x after the turn
    const id = await createDecalEntityAsync(
      {
        ...crackProps(crate.entityId),
        space: 'WORLD',
        position: { x: -2.5, y: 0.6, z: 0 },
        normal: { x: 1, y: 0, z: 0 },
        source: { kind: 'ATLAS', atlas: 'walls', cell: ['crack', 'leak'] },
        size: 0.3,
      },
      { world }
    );
    const data = world.getComponent(id!, ComponentType.DECAL)!;
    expect(data.position.x).toBeCloseTo(0, 5);
    expect(data.position.y).toBeCloseTo(0.1, 5);
    expect(data.position.z).toBeCloseTo(0.5, 5);
    expect(data.normal.z).toBeCloseTo(1, 5);
    expect(['crack', 'leak']).toContain((data.source as { cell: string }).cell);
  });

  it('never gives a held place to a spawn, and refuses a pool whose places are all held', async () => {
    const { world, wall } = createWorld();
    const pool = createDecalPool({ id: 'two', material: 'walls_blend', maxDecals: 2, world });
    const spawn = () =>
      spawnDecalAsync(pool, {
        target: wall.entityId,
        position: { x: 4, y: 1, z: -2 },
        normal: { x: 0, y: 0, z: 1 },
        source: { kind: 'ATLAS', atlas: 'walls', cell: 'leak' },
      });
    const spawned = await spawn();
    const placed = await createDecalEntityAsync(
      { ...crackProps(wall.entityId), material: undefined, pool },
      { world }
    );
    // The pool's places: the spawned decal's and the placed one's; a spawn takes only its own
    expect(placed).not.toBe(spawned);
    expect(await spawn()).toBe(spawned);
    expect(await spawn()).toBe(spawned);
    expect(pool.getDecalCount()).toBe(2);
    // A second placed decal takes the spawned decal's place: none left for a spawn
    const second = await createDecalEntityAsync(
      { ...crackProps(wall.entityId), material: undefined, pool },
      { world }
    );
    expect(second).toBe(spawned);
    expect(await spawn()).toBeNull();
    expect(await spawn()).toBeNull();
    expect(kernel.warn).toHaveBeenCalledTimes(1);
    await expect(
      createDecalEntityAsync({ ...crackProps(wall.entityId), material: undefined, pool }, { world })
    ).rejects.toThrow(/maxDecals is 2/);
  });

  it('refuses a missing feature, a gone target, a normal without length and a material that isn’t the pool’s, and misses off the surface', async () => {
    const { world, wall } = createWorld();
    const props = crackProps(wall.entityId);
    await expect(
      createDecalEntityAsync({ ...props, material: undefined }, { world })
    ).rejects.toThrow(/material or a pool/);
    const pool = createDecalPool({ id: 'p', material: 'walls_blend', world });
    await expect(createDecalEntityAsync({ ...props, pool }, { world })).rejects.toThrow(
      /isn't the pool/
    );
    await expect(
      createDecalEntityAsync({ ...props, normal: { x: 0, y: 0, z: 0 } }, { world })
    ).rejects.toThrow(/no length/);
    await expect(createDecalEntityAsync({ ...props, target: 63 }, { world })).rejects.toThrow(
      /gone/
    );
    // 3 m off the wall's side: nothing drawn, no place taken
    expect(
      await createDecalEntityAsync({ ...props, position: { x: 3, y: 0, z: 0 } }, { world })
    ).toBeNull();
    expect(kernel.meshes).toHaveLength(0);
    decalState.isInstalled = false;
    await expect(createDecalEntityAsync(props, { world })).rejects.toThrow(/decals feature/);
  });

  it('places a source kind’s decal in its own pool, its code loaded first, and shapes every rebuild', async () => {
    const { world, wall, sync } = createWorld();
    let isLoaded = false;
    const pools = new Map<ECSWorld, DecalPool>();
    const shapes: number[] = [];
    registerDecalSource<{ kind: 'test.ownPool' }>({
      kind: 'test.ownPool',
      resolve: () => ({ id: 'own', rect: [0, 0, 1, 1], size: [0.5, 0.5] }),
      isLoaded: () => isLoaded,
      loadAsync: async () => {
        isLoaded = true;
      },
      getPool: (_source, inWorld) => {
        let pool = pools.get(inWorld);
        if (!pool) {
          pool = createDecalPool({ id: 'own', material: 'walls_blend', world: inWorld });
          pools.set(inWorld, pool);
        }
        return pool;
      },
      shapePatch: (_look, spec) => {
        shapes.push(spec.position.y);
        return true;
      },
    });
    const props: CreateDecalEntityProps = {
      ...crackProps(wall.entityId),
      material: undefined,
      source: { kind: 'test.ownPool' } as never,
    };
    const id = (await createDecalEntityAsync(props, { world }))!;
    expect(getDecalEntityPlace(id, world)!.state!.pool).toBe(pools.get(world));
    expect(shapes).toEqual([1]);
    // A rebuild for the moved wall shapes its patch again
    move(world, wall.entityId, 4, 3, -2);
    sync();
    expect(shapes).toEqual([1, 3]);
    // A kind without a pool of its own needs a material or a pool
    await expect(
      createDecalEntityAsync({ ...props, source: crackProps(0).source }, { world })
    ).rejects.toThrow(/give the decal a material or a pool/);
  });
});

describe('the decals system', () => {
  it('rebuilds a decal whose target moved or changed geometry, at most 8 a frame, round robin', async () => {
    const { world, wall, sync } = createWorld();
    const ids: number[] = [];
    for (let i = 0; i < 10; i++) {
      ids.push(
        (await createDecalEntityAsync({ ...crackProps(wall.entityId), size: 0.2 }, { world }))!
      );
    }
    sync();
    expect(merging.updateMergeMember).not.toHaveBeenCalled();
    move(world, wall.entityId, 4, 3, -2);
    sync();
    expect(merging.updateMergeMember).toHaveBeenCalledTimes(8);
    sync();
    expect(merging.updateMergeMember).toHaveBeenCalledTimes(10);
    expect(new Set(merging.updateMergeMember.mock.calls.map((call) => call[0]))).toEqual(
      new Set(ids)
    );
    // Followed the wall up 2 m
    expect(readPatch(getGeometry(world, ids[0])).box.max.y).toBeCloseTo(3.1, 5);
    sync();
    expect(merging.updateMergeMember).toHaveBeenCalledTimes(10);
    // A new geometry (a LOD level) rebuilds too
    wall.mesh.geometry = new THREE.PlaneGeometry(2, 2);
    sync();
    expect(merging.updateMergeMember).toHaveBeenCalledTimes(18);
  });

  it("follows a dynamic body's mesh by its world matrix (it moves without a version)", async () => {
    const { world, crate, sync } = createWorld();
    const id = await createDecalEntityAsync(
      { ...crackProps(crate.entityId), position: { x: 0, y: 0, z: 0.5 }, size: 0.3 },
      { world }
    );
    world.addComponent(crate.entityId, ComponentType.BODY_DYNAMIC_VISUAL, {} as never);
    // Noted with its matrix at the next rebuild
    updateDecalEntity(id!, { rotation: 0.1 }, world);
    sync();
    merging.updateMergeMember.mockClear();
    sync();
    expect(merging.updateMergeMember).not.toHaveBeenCalled();
    crate.mesh.position.x = 0;
    sync();
    expect(merging.updateMergeMember).toHaveBeenCalledWith(id, world);
  });

  it('lets the place go when the decal is deleted or its DECAL removed, and deletes it with its target', async () => {
    const { world, wall, crate, sync } = createWorld();
    const onWall = (await createDecalEntityAsync(crackProps(wall.entityId), {
      world,
      appId: 'a',
    }))!;
    const { state, place } = getDecalEntityPlace(onWall, world)!;
    world.removeComponent(onWall, ComponentType.DECAL);
    sync();
    // Its place the pool's again: free, hidden, its app id the place's
    expect([state!.held[place], state!.free]).toEqual([0, [place]]);
    expect(world.isDisabled(onWall)).toBe(true);
    expect(world.getEntityIdByAppId('decalPool/decals:walls_cutout/0')).toBe(onWall);
    // The next decal takes the place and its entity
    const next = (await createDecalEntityAsync(crackProps(wall.entityId), { world }))!;
    expect(next).toBe(onWall);
    expect(world.isDisabled(next)).toBe(false);
    world.deleteEntity(next);
    sync();
    expect(state!.free).toEqual([place]);
    // A deleted place's entity is made again, with a geometry of its own
    const remade = (await createDecalEntityAsync(crackProps(wall.entityId), { world }))!;
    expect(remade).not.toBe(next);
    expect(kernel.meshes).toHaveLength(2);
    expect(readPatch(getGeometry(world, remade)).count).toBeGreaterThan(0);
    const onCrate = (await createDecalEntityAsync(
      { ...crackProps(crate.entityId), position: { x: 0, y: 0, z: 0.5 }, size: 0.3 },
      { world }
    ))!;
    world.deleteEntity(crate.entityId);
    sync();
    expect(world.isAlive(onCrate)).toBe(false);
    expect(state!.pool.getDecalCount()).toBe(1);
    // The pool gone (its scene left): the records dropped, nothing written
    state!.pool.dispose();
    sync();
    expect(getDecalEntityPlace(remade, world)).toBeUndefined();
  });
});

describe('updateDecalEntity', () => {
  it('writes the colour and opacity at once and rebuilds a placement change in the system', async () => {
    const { world, wall, sync } = createWorld();
    const id = (await createDecalEntityAsync(crackProps(wall.entityId), { world }))!;
    merging.colors.length = 0;
    updateDecalEntity(id, { color: '#ff0000', opacity: 0.5 }, world);
    expect(merging.colors).toEqual([{ entityId: id, color: '#ff0000', opacity: 0.5 }]);
    updateDecalEntity(id, { opacity: 0.25 }, world);
    expect(merging.colors[1]).toEqual({ entityId: id, color: undefined, opacity: 0.25 });
    expect(world.getComponent(id, ComponentType.DECAL)).toMatchObject({
      color: '#ff0000',
      opacity: 0.25,
    });
    expect(merging.updateMergeMember).not.toHaveBeenCalled();
    updateDecalEntity(id, { position: { x: 0.5, y: 0.5, z: 0 } }, world);
    expect(getDecalEntityPlace(id, world)!.isDirty).toBe(true);
    sync();
    expect(merging.updateMergeMember).toHaveBeenCalledWith(id, world);
    expect(readPatch(getGeometry(world, id)).box.max.x).toBeCloseTo(4.7, 5);
  });

  it('resolves a new source now, moves to a new target, and hides a decal while it misses', async () => {
    const { world, wall, crate, sync } = createWorld();
    const id = (await createDecalEntityAsync(crackProps(wall.entityId), { world }))!;
    expect(() =>
      updateDecalEntity(id, { source: { kind: 'ATLAS', atlas: 'walls', cell: 'nope' } }, world)
    ).toThrow(/no cell "nope"/);
    updateDecalEntity(id, { source: { kind: 'ATLAS', atlas: 'walls', cell: 'leak' } }, world);
    sync();
    expect(readPatch(getGeometry(world, id)).box.max.x).toBeCloseTo(4.3, 5);
    // Off the wall: hidden, still held
    updateDecalEntity(id, { position: { x: 3, y: 0, z: 0 } }, world);
    sync();
    expect([world.isDisabled(id), world.getComponent(id, ComponentType.DECAL)!.isDrawn]).toEqual([
      true,
      false,
    ]);
    // Onto the crate's front, given in world space: drawn again
    updateDecalEntity(
      id,
      {
        target: crate.entityId,
        space: 'WORLD',
        position: { x: -3, y: 0.5, z: 0.5 },
        normal: { x: 0, y: 0, z: 1 },
        size: 0.3,
      },
      world
    );
    sync();
    expect([world.isDisabled(id), world.getComponent(id, ComponentType.DECAL)!.isDrawn]).toEqual([
      false,
      true,
    ]);
    expect(readPatch(getGeometry(world, id)).box.max.z).toBeCloseTo(0.505, 5);
    // A decal the app disabled stays so when it hits again
    world.setDisabled(id, true);
    updateDecalEntity(id, { rotation: 1 }, world);
    sync();
    expect(world.isDisabled(id)).toBe(true);
    expect(() => updateDecalEntity(crate.entityId, { opacity: 1 }, world)).toThrow(
      /isn't a placed decal/
    );
  });
});
