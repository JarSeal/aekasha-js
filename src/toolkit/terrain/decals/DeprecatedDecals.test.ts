import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DecalPool, SpawnDecalOpts as EngineSpawnDecalOpts } from 'aekasha/decals';
import type { TerrainBlock } from 'aekasha/terrain';
import { terrainBlockDecalSurface } from './BlockDecalSurface';
import { createDecalPool, spawnDecal, spawnMeshDecalAsync } from './DeprecatedDecals';

// `aekasha/decals`' calls, recorded: each spawn's options copied (the wrapper reuses its own)
const fns = vi.hoisted(() => ({
  createDecalPool: vi.fn((opts: unknown) => ({ opts })),
  spawns: [] as { where: string; opts: unknown }[],
  register: vi.fn(),
}));
vi.mock('aekasha/decals', async (importOriginal) => ({
  ...(await importOriginal<typeof import('aekasha/decals')>()),
  createDecalPool: fns.createDecalPool,
  spawnDecal: (_pool: DecalPool, opts: EngineSpawnDecalOpts) => {
    fns.spawns.push({ where: 'spawnDecal', opts: structuredClone(opts) });
    return 7;
  },
  spawnDecalAsync: async (_pool: DecalPool, opts: EngineSpawnDecalOpts) => {
    fns.spawns.push({ where: 'spawnDecalAsync', opts: structuredClone(opts) });
    return 8;
  },
  registerDecalSurfaceProvider: fns.register,
}));

const pool = {} as DecalPool;
const block = { id: 'meadow', meshEntityId: 3 } as TerrainBlock;

beforeEach(() => {
  fns.spawns.length = 0;
  vi.clearAllMocks();
});

describe('the deprecated runtime decal names', () => {
  it("createDecalPool is aekasha/decals'", () => {
    const opts = { id: 'prints', material: 'decalsGround_cutout', atlas: 'decalsGround' };
    expect(createDecalPool(opts)).toEqual({ opts });
  });

  it("spawnDecal stamps on the block's mesh entity, through the block surface it registers", () => {
    expect(
      spawnDecal(pool, {
        target: block,
        position: { x: 9, z: -7.5 },
        cell: ['footprint', 'track'],
        rotation: 0.5,
        size: 0.4,
        color: 0x808080,
        lifetimeSec: 20,
        fadeSec: 4,
      })
    ).toBe(7);
    expect(fns.register).toHaveBeenCalledWith(terrainBlockDecalSurface);
    expect(fns.spawns).toEqual([
      {
        where: 'spawnDecal',
        opts: expect.objectContaining({
          target: 3,
          position: { x: 9, y: 0, z: -7.5 },
          source: { kind: 'ATLAS', cell: ['footprint', 'track'] },
          rotation: 0.5,
          size: 0.4,
          color: 0x808080,
          lifetimeSec: 20,
          fadeSec: 4,
        }),
      },
    ]);
    // A spawn without the options of the last keeps none of them
    spawnDecal(pool, { target: block, position: { x: 8, z: -8 }, cell: 'footprint' });
    expect(fns.spawns[1].opts).toMatchObject({ rotation: undefined, lifetimeSec: undefined });
  });

  it('spawnMeshDecalAsync projects onto the entity with its place, normal and depth', async () => {
    expect(
      await spawnMeshDecalAsync(pool, {
        target: { entityId: 5 },
        position: { x: 2, y: 0, z: 0.5 },
        normal: { x: 0, y: 0, z: 1 },
        cell: 'scorch',
        depth: 0.2,
      })
    ).toBe(8);
    expect(fns.spawns[0]).toEqual({
      where: 'spawnDecalAsync',
      opts: expect.objectContaining({
        target: 5,
        position: { x: 2, y: 0, z: 0.5 },
        normal: { x: 0, y: 0, z: 1 },
        source: { kind: 'ATLAS', cell: 'scorch' },
        depth: 0.2,
      }),
    });
  });
});
