import * as THREE from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ComponentType, ECSWorld } from 'aekasha';
import type { AtlasCellRect } from 'aekasha';
import { generateTerrain } from 'aekasha/toolkit/geometry';
import {
  createBlockSurfaceSample,
  readBlockSurface,
  sampleBlockSurface,
} from '../blocks/BlockSurface';
import type { BlockSurface } from '../blocks/BlockSurface';
import { createDecalPatchArrays, getDecalPatchMaxIndices } from 'aekasha/decals';
import type {
  DecalPatchArrays,
  DecalPatchCounts,
  DecalPatchTarget,
  DecalSurfaceSpec,
} from 'aekasha/decals';
import {
  registerTerrainDecalSurface,
  terrainBlockDecalSurface,
  writeBlockDecalPatch,
  type BlockDecalPatchSpec,
} from './BlockDecalSurface';

// The engine's registry, recorded; the scene's blocks, a stand-in
const fns = vi.hoisted(() => ({ register: vi.fn() }));
vi.mock('aekasha/decals', async (importOriginal) => ({
  ...(await importOriginal<typeof import('aekasha/decals')>()),
  registerDecalSurfaceProvider: fns.register,
}));
/** The block: 8 m at grid (1, −1), so its centre is (8, 0, −8); its mesh entity in `blocks` */
const BLOCK_DEF = { id: 'meadow', grid: { x: 1, z: -1, size: 8, resolution: 17 } };
const blocks = vi.hoisted(() => new Map<number, { id: string; meshEntityId: number }>());
vi.mock('aekasha/terrain', () => ({
  getTerrainBlock: (id: string) => (id === BLOCK_DEF.id ? BLOCK_DEF : undefined),
  getTerrainBlockOfEntity: (entityId: number) => blocks.get(entityId),
}));

const CELL: AtlasCellRect = [0.25, 0.5, 0.5, 0.75];
const ORIGIN = { x: 100, y: 2, z: -40 };

/** A 16 m block of 33 × 33 points (0.5 m apart) with relief */
const readReliefBlock = () =>
  readBlockSurface(
    generateTerrain({
      width: 16,
      depth: 16,
      widthSegments: 32,
      depthSegments: 32,
      maxHeight: 3,
      seed: 7,
    }).geometry,
    16,
    'test'
  );

/** A block of `segments` cells a side whose heights are `heightAt(x, z)`, positions only */
const readBlock = (size: number, segments: number, heightAt: (x: number, z: number) => number) => {
  const positions: number[] = [];
  for (let row = 0; row <= segments; row++) {
    for (let col = 0; col <= segments; col++) {
      const x = (col / segments - 0.5) * size;
      const z = (row / segments - 0.5) * size;
      positions.push(x, heightAt(x, z), z);
    }
  }
  const geometry = new THREE.BufferGeometry().setAttribute(
    'position',
    new THREE.Float32BufferAttribute(positions, 3)
  );
  return readBlockSurface(geometry, size, 'test');
};

const createSpec = (spec: Partial<BlockDecalPatchSpec> = {}): BlockDecalPatchSpec => ({
  x: 0.3,
  z: -1.1,
  rotation: 0,
  width: 2,
  height: 1,
  cellRect: CELL,
  lift: 0,
  origin: ORIGIN,
  ...spec,
});

const write = (surface: BlockSurface, spec: BlockDecalPatchSpec, arrays: DecalPatchArrays) =>
  writeBlockDecalPatch(surface, spec, arrays, { vertexCount: 0, indexCount: 0, stride: 0 });

/** A patch vertex's position less the origin (the block's space) */
const getLocal = (arrays: DecalPatchArrays, vertex: number) =>
  new THREE.Vector3(
    arrays.positions[vertex * 3] - ORIGIN.x,
    arrays.positions[vertex * 3 + 1] - ORIGIN.y,
    arrays.positions[vertex * 3 + 2] - ORIGIN.z
  );

/** Each triangle's three vertices in the block's space */
const getTriangles = (arrays: DecalPatchArrays, counts: DecalPatchCounts) => {
  const triangles: THREE.Vector3[][] = [];
  for (let i = 0; i < counts.indexCount; i += 3) {
    triangles.push([0, 1, 2].map((k) => getLocal(arrays, arrays.indices[i + k])));
  }
  return triangles;
};

describe('writeBlockDecalPatch', () => {
  it("lies on the block's own triangles, facing up, its UVs 0..1 over the decal and in its cell", () => {
    const surface = readReliefBlock();
    const arrays = createDecalPatchArrays(169);
    const counts = write(surface, createSpec(), arrays);
    expect(counts.stride).toBe(1);
    expect(counts.indexCount).toBeGreaterThan(0);
    const sample = createBlockSurfaceSample();
    for (const triangle of getTriangles(arrays, counts)) {
      const normal = new THREE.Vector3()
        .subVectors(triangle[1], triangle[0])
        .cross(new THREE.Vector3().subVectors(triangle[2], triangle[0]));
      expect(normal.y).toBeGreaterThan(0);
      // Off the grid points: a patch on other triangles would part from the block on relief
      const centroid = new THREE.Vector3().add(triangle[0]).add(triangle[1]).add(triangle[2]);
      centroid.divideScalar(3);
      sampleBlockSurface(surface, centroid.x, centroid.z, sample);
      expect(centroid.y).toBeCloseTo(sample.height, 4);
    }
    for (let vertex = 0; vertex < counts.vertexCount; vertex++) {
      const u = arrays.decalUvs[vertex * 2];
      const v = arrays.decalUvs[vertex * 2 + 1];
      expect(arrays.uvs[vertex * 2]).toBeCloseTo(CELL[0] + u * (CELL[2] - CELL[0]), 6);
      expect(arrays.uvs[vertex * 2 + 1]).toBeCloseTo(CELL[1] + v * (CELL[3] - CELL[1]), 6);
    }
  });

  it("lifts along the block's normals, and places the patch at the origin", () => {
    const surface = readReliefBlock();
    const flat = createDecalPatchArrays(169);
    const lifted = createDecalPatchArrays(169);
    const counts = write(surface, createSpec(), flat);
    write(surface, createSpec({ lift: 0.01 }), lifted);
    for (let vertex = 0; vertex < counts.vertexCount; vertex++) {
      const n = new THREE.Vector3().fromArray(flat.normals, vertex * 3);
      expect(n.length()).toBeCloseTo(1, 5);
      const moved = new THREE.Vector3()
        .fromArray(lifted.positions, vertex * 3)
        .sub(new THREE.Vector3().fromArray(flat.positions, vertex * 3));
      expect(moved.distanceTo(n.multiplyScalar(0.01))).toBeLessThan(2e-5);
    }
    // A flat block's patch: its points' heights the origin's
    const ground = readBlock(8, 16, () => 0);
    const groundArrays = createDecalPatchArrays(169);
    const groundCounts = write(ground, createSpec(), groundArrays);
    for (let vertex = 0; vertex < groundCounts.vertexCount; vertex++) {
      expect(groundArrays.positions[vertex * 3 + 1]).toBe(ORIGIN.y);
    }
  });

  it('maps u along x and v toward −z on flat ground, turned counter-clockwise by the rotation', () => {
    const ground = readBlock(8, 16, () => 0);
    const arrays = createDecalPatchArrays(169);
    // The vertex at a point, by its place in the block's space
    const findUv = (x: number, z: number) => {
      for (let vertex = 0; vertex < arrays.positions.length / 3; vertex++) {
        const local = getLocal(arrays, vertex);
        if (Math.abs(local.x - x) < 1e-6 && Math.abs(local.z - z) < 1e-6) {
          return [arrays.decalUvs[vertex * 2], arrays.decalUvs[vertex * 2 + 1]];
        }
      }
      throw new Error(`No vertex at (${x}, ${z}).`);
    };
    write(ground, createSpec({ x: 0, z: 0, width: 2, height: 1 }), arrays);
    expect(findUv(0, 0)).toEqual([0.5, 0.5]);
    expect(findUv(1, 0)).toEqual([1, 0.5]);
    expect(findUv(0, -0.5)).toEqual([0.5, 1]);
    // A quarter turn seen from above: u along −z
    write(ground, createSpec({ x: 0, z: 0, width: 2, height: 2, rotation: Math.PI / 2 }), arrays);
    const [u, v] = findUv(0, -1);
    expect(u).toBeCloseTo(1, 6);
    expect(v).toBeCloseTo(0.5, 6);
  });

  it("projects along the decal's normal: on a slope u counts metres along it", () => {
    // A plane rising 0.5 m a metre along x; the default normal is the block's
    const slope = readBlock(8, 16, (x) => 0.5 * x);
    const arrays = createDecalPatchArrays(169);
    write(slope, createSpec({ x: 0, z: 0, width: 2, height: 2 }), arrays);
    const a = getLocal(arrays, 0);
    const b = getLocal(arrays, 1);
    const du = arrays.decalUvs[2] - arrays.decalUvs[0];
    expect(du * 2).toBeCloseTo(a.distanceTo(b), 5);
    // Straight down instead: u counts x (the points 0.5 m apart)
    write(
      slope,
      createSpec({ x: 0, z: 0, width: 2, height: 2, normal: { x: 0, y: 1, z: 0 } }),
      arrays
    );
    expect((arrays.decalUvs[2] - arrays.decalUvs[0]) * 2).toBeCloseTo(0.5, 5);
  });

  it('leaves out the cells wholly outside a turned rect, never one it covers', () => {
    const ground = readBlock(8, 32, () => 0);
    const arrays = createDecalPatchArrays(400);
    const square = write(ground, createSpec({ x: 0, z: 0, width: 3, height: 3 }), arrays);
    const turned = write(
      ground,
      createSpec({ x: 0, z: 0, width: 3, height: 3, rotation: Math.PI / 4 }),
      arrays
    );
    // The diamond's window is twice the square's area, its kept cells far fewer than the window's
    const windowCells = (Math.sqrt(turned.vertexCount) - 1) ** 2;
    expect(turned.indexCount / 6).toBeLessThan(windowCells * 0.7);
    expect(square.indexCount / 6).toBeLessThan(turned.indexCount / 6);
    // Every point of the rect lies over a kept triangle
    const triangles = getTriangles(arrays, turned).map(
      ([p, q, r]) => new THREE.Triangle(p.setY(0), q.setY(0), r.setY(0))
    );
    const cos = Math.cos(Math.PI / 4);
    for (let i = 0; i <= 10; i++) {
      for (let j = 0; j <= 10; j++) {
        const s = (i / 10 - 0.5) * 2.98;
        const t = (j / 10 - 0.5) * 2.98;
        const point = new THREE.Vector3(s * cos + t * cos, 0, -s * cos + t * cos);
        expect(triangles.some((triangle) => triangle.containsPoint(point))).toBe(true);
      }
    }
  });

  it("takes every n-th grid line past its arrays' size, its points still the block's", () => {
    const surface = readReliefBlock();
    const arrays = createDecalPatchArrays(25);
    const counts = write(surface, createSpec({ x: 0, z: 0, width: 6, height: 6 }), arrays);
    expect(counts.stride).toBeGreaterThan(1);
    expect(counts.vertexCount).toBeLessThanOrEqual(25);
    expect(counts.indexCount).toBeLessThanOrEqual(getDecalPatchMaxIndices(25));
    expect(counts.indexCount).toBeGreaterThan(0);
    const sample = createBlockSurfaceSample();
    for (let vertex = 0; vertex < counts.vertexCount; vertex++) {
      const local = getLocal(arrays, vertex);
      expect(local.y).toBeCloseTo(sampleBlockSurface(surface, local.x, local.z, sample).height, 5);
    }
  });

  it("stops at the block's edge, and writes nothing for a decal off the block", () => {
    const ground = readBlock(8, 16, () => 0);
    const arrays = createDecalPatchArrays(169);
    const edge = write(ground, createSpec({ x: 3.9, z: 0, width: 2, height: 2 }), arrays);
    expect(edge.indexCount).toBeGreaterThan(0);
    for (let vertex = 0; vertex < edge.vertexCount; vertex++) {
      expect(getLocal(arrays, vertex).x).toBeLessThanOrEqual(4);
    }
    const off = write(ground, createSpec({ x: 7, z: 0, width: 2, height: 2 }), arrays);
    expect(off).toEqual({ vertexCount: 0, indexCount: 0, stride: 1 });
  });
});

describe('terrainBlockDecalSurface', () => {
  const worldIds: string[] = [];
  afterEach(() => {
    blocks.clear();
    for (const id of worldIds.splice(0)) ECSWorld.deleteWorld(id);
  });

  /** A world with the block's mesh (16 cells a side, 0.5 m), listed as a spawned block */
  const createWorld = () => {
    const id = `blockDecalSurface-${worldIds.length}`;
    worldIds.push(id);
    const world = new ECSWorld({ id, maxEntities: 16 });
    const meshEntityId = world.createEntity();
    const terrain = generateTerrain({
      width: 8,
      depth: 8,
      widthSegments: 16,
      depthSegments: 16,
      maxHeight: 1,
      seed: 3,
    });
    world.addComponent(meshEntityId, ComponentType.OBJECT3D, {
      value: new THREE.Mesh(terrain.geometry),
      _lastVersion: 0,
    });
    blocks.set(meshEntityId, { id: 'meadow', meshEntityId });
    return { world, meshEntityId };
  };

  /** A patch target over arrays of 169 vertices, its `getArrays` calls counted */
  const createPatch = (world: ECSWorld) => {
    const arrays = createDecalPatchArrays(169);
    const patch: DecalPatchTarget & { taken: number } = {
      world,
      poolId: 'prints',
      maxPatchVertices: 169,
      where: 'spawnDecal',
      index: 0,
      taken: 0,
      getArrays: () => {
        patch.taken++;
        return arrays;
      },
    };
    return { patch, arrays };
  };

  const createSurfaceSpec = (spec: Partial<DecalSurfaceSpec> = {}): DecalSurfaceSpec => ({
    position: { x: 9, y: 0, z: -7.5 },
    normal: undefined,
    rotation: 0,
    width: 0.4,
    height: 0.4,
    uvRect: [0, 0.5, 0.25, 0.75],
    lift: 0.005,
    depth: undefined,
    ...spec,
  });

  it("matches a spawned block's mesh entity, and registers once", () => {
    const { world, meshEntityId } = createWorld();
    expect(terrainBlockDecalSurface.matches(meshEntityId, world)).toBe(true);
    expect(terrainBlockDecalSurface.matches(meshEntityId + 1, world)).toBe(false);
    registerTerrainDecalSurface();
    expect(fns.register).toHaveBeenCalledWith(terrainBlockDecalSurface);
  });

  it("writes the block's grid around the decal in world space, its UVs in the cell", () => {
    const { world, meshEntityId } = createWorld();
    const { patch, arrays } = createPatch(world);
    const out = { vertexCount: 0, indexCount: 0, stride: 0 };
    expect(terrainBlockDecalSurface.writePatch(meshEntityId, createSurfaceSpec(), patch, out)).toBe(
      true
    );
    expect(patch.taken).toBe(1);
    expect(out.indexCount).toBeGreaterThan(0);
    expect(out.stride).toBe(1);
    // Around (9, −7.5) in the world, inside the cell's rect in the atlas
    const centre = { u: 0, n: 0 };
    for (let vertex = 0; vertex < out.vertexCount; vertex++) {
      const x = arrays.positions[vertex * 3];
      const z = arrays.positions[vertex * 3 + 2];
      expect(x).toBeGreaterThan(8.3);
      expect(x).toBeLessThan(9.7);
      expect(z).toBeGreaterThan(-8.2);
      expect(z).toBeLessThan(-6.8);
      const u = arrays.decalUvs[vertex * 2];
      if (u < 0 || u > 1) continue;
      centre.u += arrays.uvs[vertex * 2];
      centre.n++;
    }
    expect(centre.u / centre.n).toBeGreaterThan(0);
    expect(centre.u / centre.n).toBeLessThan(0.25);
  });

  it('covers a decal with the cells under it, within a grid cell of it each side', () => {
    const { world, meshEntityId } = createWorld();
    const { patch, arrays } = createPatch(world);
    const out = { vertexCount: 0, indexCount: 0, stride: 0 };
    const spec = createSurfaceSpec({
      position: { x: 8, y: 0, z: -8 },
      width: 3.6,
      height: 0.9,
      uvRect: [0, 0, 0.5, 0.125],
    });
    terrainBlockDecalSurface.writePatch(meshEntityId, spec, patch, out);
    const box = new THREE.Box3();
    const point = new THREE.Vector3();
    for (let vertex = 0; vertex < out.vertexCount; vertex++) {
      box.expandByPoint(point.fromArray(arrays.positions, vertex * 3));
    }
    // u counts 3.6 m along x
    expect((arrays.decalUvs[2] - arrays.decalUvs[0]) * 3.6).toBeCloseTo(
      arrays.positions[3] - arrays.positions[0],
      3
    );
    expect(box.max.x - box.min.x).toBeGreaterThanOrEqual(3.6);
    expect(box.max.x - box.min.x).toBeLessThanOrEqual(4.6 + 0.01);
    expect(box.max.z - box.min.z).toBeGreaterThanOrEqual(0.9);
    expect(box.max.z - box.min.z).toBeLessThanOrEqual(1.9 + 0.01);
  });

  it("misses off the block without taking a place, and refuses a block the scene doesn't list", () => {
    const { world, meshEntityId } = createWorld();
    const { patch } = createPatch(world);
    const out = { vertexCount: 0, indexCount: 0, stride: 0 };
    const off = createSurfaceSpec({ position: { x: 13, y: 0, z: -8 } });
    expect(terrainBlockDecalSurface.writePatch(meshEntityId, off, patch, out)).toBe(false);
    expect(patch.taken).toBe(0);
    blocks.set(meshEntityId, { id: 'other', meshEntityId });
    expect(() =>
      terrainBlockDecalSurface.writePatch(meshEntityId, createSurfaceSpec(), patch, out)
    ).toThrow(/doesn't list the terrain block "other"/);
  });
});
