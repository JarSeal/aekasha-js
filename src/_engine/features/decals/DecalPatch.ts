// A decal's patch (p309 D4, moved by p396 D3): the arrays a pool's place keeps and every surface
// writes into (so a spawn allocates nothing), the decal's frame, and the patch of a decal projected
// onto a plain mesh. A surface's own patch (a terrain block's grid, the toolkit's) writes the same
// arrays: positions in world space, normals, the source's UVs (`uv`) and 0..1 over the decal's
// rect (`uv1`, which a decal material's edge fade reads), and indices, a patch using the start of
// each.
import type * as THREE from 'three/webgpu';
import type { AtlasCellRect } from '../../kernel/assets/TextureAtlas';

/**
 * A decal patch's arrays, sized for its most vertices; a patch uses the start of each and says how
 * much in its {@link DecalPatchCounts}.
 */
export type DecalPatchArrays = {
  /** World space, 3 per vertex. */
  positions: Float32Array;
  /** Unit normals, 3 per vertex. */
  normals: Float32Array;
  /** The source's UVs (an atlas cell's), 2 per vertex. */
  uvs: Float32Array;
  /** 0..1 over the decal's rect (the `uv1` a decal material's edge fade reads), 2 per vertex. */
  decalUvs: Float32Array;
  /** The triangles, 3 per triangle. */
  indices: Uint16Array;
  /** A pool's extra vertex attributes by name (`createDecalPool`'s `attributes`), which a source's `shapePatch` writes. */
  attributes?: Record<string, Float32Array>;
};

/**
 * What a patch writer wrote: its vertices, its indices (0: nothing drawn) and, for a surface
 * sampled on a grid, the grid lines' stride (1: every line; more when the arrays couldn't hold the
 * window, which the pool warns of once).
 */
export type DecalPatchCounts = { vertexCount: number; indexCount: number; stride: number };

/**
 * The most indices a patch of `maxVertices` has on a grid: its window of `cols × rows ≤
 * maxVertices` points has at most `(√maxVertices − 1)²` cells (`cols + rows ≥ 2√(cols · rows)`),
 * two triangles each. A pool reserves this much of its batch per decal.
 */
export const getDecalPatchMaxIndices = (maxVertices: number) =>
  6 * Math.floor((Math.sqrt(maxVertices) - 1) ** 2);

/**
 * A patch's arrays for at most `maxVertices` vertices (Uint16 indices: at most 65 536), its
 * indices sized by {@link getDecalPatchMaxIndices}.
 * @param maxVertices an integer from 4 to 65 536
 * @param attributes extra vertex attributes by name, their floats per vertex
 * @throws for a `maxVertices` out of range
 */
export const createDecalPatchArrays = (
  maxVertices: number,
  attributes?: Readonly<Record<string, number>>
): DecalPatchArrays => {
  if (!Number.isInteger(maxVertices) || maxVertices < 4 || maxVertices > 65536) {
    throw new Error(
      `createDecalPatchArrays: maxVertices is ${maxVertices}: use an integer from 4 to 65536.`
    );
  }
  const arrays: DecalPatchArrays = {
    positions: new Float32Array(maxVertices * 3),
    normals: new Float32Array(maxVertices * 3),
    uvs: new Float32Array(maxVertices * 2),
    decalUvs: new Float32Array(maxVertices * 2),
    indices: new Uint16Array(getDecalPatchMaxIndices(maxVertices)),
  };
  if (attributes) {
    arrays.attributes = {};
    for (const name in attributes) {
      arrays.attributes[name] = new Float32Array(maxVertices * attributes[name]);
    }
  }
  return arrays;
};

/** A decal's frame: the unit directions its u and v run along (u × v is its normal). */
export type DecalFrame = { ux: number; uy: number; uz: number; vx: number; vy: number; vz: number };

/**
 * A decal's frame from its plane's unit normal and its rotation: u along the plane's x (+x less its
 * share along the normal; +z for a normal along x) and v the normal × u (−z on flat ground, so the
 * cell's top is away from +z; up a wall facing +z), both turned counter-clockwise seen from the
 * normal's tip. Every surface projects a decal's UVs by it, so a decal reads the same on each.
 * @param rotation radians
 * @param out filled and returned
 * @returns `out`
 */
export const getDecalFrame = (
  nx: number,
  ny: number,
  nz: number,
  rotation: number,
  out: DecalFrame
) => {
  let t0x = 1 - nx * nx;
  let t0y = -nx * ny;
  let t0z = -nx * nz;
  let length = Math.sqrt(t0x * t0x + t0y * t0y + t0z * t0z);
  if (length < 1e-3) {
    t0x = -nz * nx;
    t0y = -nz * ny;
    t0z = 1 - nz * nz;
    length = Math.sqrt(t0x * t0x + t0y * t0y + t0z * t0z);
  }
  t0x /= length;
  t0y /= length;
  t0z /= length;
  const b0x = ny * t0z - nz * t0y;
  const b0y = nz * t0x - nx * t0z;
  const b0z = nx * t0y - ny * t0x;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  out.ux = t0x * cos + b0x * sin;
  out.uy = t0y * cos + b0y * sin;
  out.uz = t0z * cos + b0z * sin;
  out.vx = b0x * cos - t0x * sin;
  out.vy = b0y * cos - t0y * sin;
  out.vz = b0z * cos - t0z * sin;
  return out;
};

/**
 * Writes a decal projected onto a mesh (three's `DecalGeometry`: world-space triangles, not
 * indexed, its UVs 0..1 over the decal) into `arrays`: the positions lifted along the normals, the
 * normals (each face's own where the source has none), its UVs as the decal's (`uv1`) and mapped
 * into the source's rect, and an index listing every vertex in order.
 * @internal
 * @param source the projected geometry
 * @param uvRect the source's UV rect
 * @param lift metres along the normals
 * @param arrays the patch's arrays, at least as large as the source
 * @param out filled and returned (`stride` 1)
 * @returns `out`
 * @throws when the arrays are smaller than the source
 */
export const writeMeshDecalPatch = (
  source: THREE.BufferGeometry,
  uvRect: AtlasCellRect,
  lift: number,
  arrays: DecalPatchArrays,
  out: DecalPatchCounts
) => {
  const position = source.getAttribute('position');
  const normal = source.getAttribute('normal');
  const uv = source.getAttribute('uv');
  const count = position ? position.count : 0;
  const { positions, normals, uvs, decalUvs, indices } = arrays;
  if (count * 3 > positions.length || count > indices.length) {
    throw new Error(
      `writeMeshDecalPatch: the decal's ${count} vertices don't fit arrays of ${positions.length / 3}.`
    );
  }
  const u0 = uvRect[0];
  const v0 = uvRect[1];
  const u1 = uvRect[2];
  const v1 = uvRect[3];
  let nx = 0;
  let ny = 1;
  let nz = 0;
  for (let i = 0; i < count; i++) {
    if (normal) {
      nx = normal.getX(i);
      ny = normal.getY(i);
      nz = normal.getZ(i);
    } else if (i % 3 === 0) {
      // The face's: (b − a) × (c − a)
      const ax = position.getX(i);
      const ay = position.getY(i);
      const az = position.getZ(i);
      const bx = position.getX(i + 1) - ax;
      const by = position.getY(i + 1) - ay;
      const bz = position.getZ(i + 1) - az;
      const cx = position.getX(i + 2) - ax;
      const cy = position.getY(i + 2) - ay;
      const cz = position.getZ(i + 2) - az;
      nx = by * cz - bz * cy;
      ny = bz * cx - bx * cz;
      nz = bx * cy - by * cx;
      const length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nx /= length;
      ny /= length;
      nz /= length;
    }
    positions[i * 3] = position.getX(i) + nx * lift;
    positions[i * 3 + 1] = position.getY(i) + ny * lift;
    positions[i * 3 + 2] = position.getZ(i) + nz * lift;
    normals[i * 3] = nx;
    normals[i * 3 + 1] = ny;
    normals[i * 3 + 2] = nz;
    const u = uv.getX(i);
    const v = uv.getY(i);
    decalUvs[i * 2] = u;
    decalUvs[i * 2 + 1] = v;
    uvs[i * 2] = u0 + u * (u1 - u0);
    uvs[i * 2 + 1] = v0 + v * (v1 - v0);
    indices[i] = i;
  }
  out.vertexCount = count;
  out.indexCount = count;
  out.stride = 1;
  return out;
};
