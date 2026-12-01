// A decal's patch on a terrain block (p309 Phase 4, D4; the engine's surface provider since p396
// D3): the block's own grid points in a window around the decal, so its triangles are the block's
// (each cell split along the block's diagonal, `BlockSurface.ts`) and it lies on the block exactly
// at any grid spacing; only the lift along the block's normals parts them. The decal's UVs are
// projected along its normal (its plane's frame turned by its rotation, the engine's
// `getDecalFrame`), which is affine in the position and so exact on any triangle: the second UV set
// (`uv1`) runs 0..1 over the decal's rect, the first is that mapped into its source's rect. Cells
// wholly outside the rect are left out; their vertices stay in the arrays unused (a batch draws by
// index), and a vertex outside the rect has a `uv1` outside 0..1, which the decal material's edge
// fade draws as 0. A window over the arrays' size takes every n-th grid line, its points still the
// block's but its triangles no longer. `registerTerrainDecalSurface()` makes it the provider of
// every spawned block's decals (`aekasha/decals`' `spawnDecal` onto a block's mesh entity).
import type * as THREE from 'three/webgpu';
import { ComponentType, lwarn } from 'aekasha';
import type { AtlasCellRect, ECSWorld } from 'aekasha';
import { getDecalFrame, registerDecalSurfaceProvider } from 'aekasha/decals';
import type {
  DecalFrame,
  DecalPatchArrays,
  DecalPatchCounts,
  DecalSurfaceProvider,
} from 'aekasha/decals';
import { getTerrainBlock, getTerrainBlockOfEntity } from 'aekasha/terrain';
import type { TerrainBlock } from 'aekasha/terrain';
import {
  createBlockSurfaceSample,
  createFlatBlockSurface,
  readBlockSurface,
  sampleBlockSurface,
} from '../blocks/BlockSurface';
import type { BlockSurface } from '../blocks/BlockSurface';

/**
 * Where a patch goes and what it shows. The centre and the normal are in the block's space.
 * @internal
 */
export type BlockDecalPatchSpec = {
  /** The decal's centre on the block (its height is the block's there) */
  x: number;
  z: number;
  /** The unit normal of the decal's plane, along which its UVs project (default the block's at
   * the centre) */
  normal?: { x: number; y: number; z: number };
  /** Radians around the normal, counter-clockwise seen from its tip; 0 puts u along the plane's
   * x (along +x on flat ground, v toward −z) */
  rotation: number;
  /** The decal's size along u and v, metres */
  width: number;
  height: number;
  /** The atlas cell's UV rect (`getAtlasCell`'s `uv`) */
  cellRect: AtlasCellRect;
  /** How far each vertex is lifted along the block's normal, metres */
  lift: number;
  /** The block's place in the world, added to every position */
  origin: { x: number; y: number; z: number };
};

/**
 * A terrain block target's grid (read once per geometry), its place in the world and its half
 * side.
 * @internal
 */
export type DecalBlockTarget = {
  surface: BlockSurface;
  originX: number;
  originZ: number;
  half: number;
};

/** A block's grid, read once per geometry */
const surfaces = new WeakMap<THREE.BufferGeometry, BlockSurface>();

/**
 * Reads a terrain block target into `out`: its definition from the scene's data, its grid from its
 * mesh's geometry in `world`.
 * @internal
 * @returns `out`, or undefined (warned) when the block's mesh is gone
 * @throws for a block the scene doesn't list, or a geometry that isn't a regular grid
 */
export const readDecalBlockTarget = (
  world: ECSWorld,
  target: TerrainBlock,
  where: string,
  out: DecalBlockTarget
) => {
  const block = getTerrainBlock(target.id);
  if (!block) {
    throw new Error(`${where}: the scene doesn't list the terrain block "${target.id}".`);
  }
  const mesh = world.getComponent(target.meshEntityId, ComponentType.OBJECT3D)?.value as
    | THREE.Mesh
    | undefined;
  if (!mesh?.geometry) {
    lwarn(`${where}: the terrain block "${target.id}" has no mesh (deleted?).`);
    return undefined;
  }
  const { size, x, z } = block.grid;
  let surface = surfaces.get(mesh.geometry);
  if (!surface) {
    surface = readBlockSurface(mesh.geometry, size, `${where}: the terrain block "${target.id}"`);
    surfaces.set(mesh.geometry, surface);
  }
  out.surface = surface;
  out.originX = x * size;
  out.originZ = z * size;
  out.half = size / 2;
  return out;
};

/** The provider's block and spec, reused */
const blockTarget: DecalBlockTarget = {
  surface: createFlatBlockSurface(1),
  originX: 0,
  originZ: 0,
  half: 0.5,
};
const blockSpec: BlockDecalPatchSpec = {
  x: 0,
  z: 0,
  rotation: 0,
  width: 1,
  height: 1,
  cellRect: [0, 0, 1, 1],
  lift: 0,
  origin: { x: 0, y: 0, z: 0 },
};

/**
 * The terrain blocks' decal surface: a spawned block's mesh entity, its decal a window of the
 * block's own grid; off the block (its centre past the block's square), a miss.
 * @internal
 */
export const terrainBlockDecalSurface: DecalSurfaceProvider = {
  id: 'terrainBlock',
  matches: (entityId) => getTerrainBlockOfEntity(entityId) !== undefined,
  writePatch: (entityId, spec, patch, out) => {
    const handle = getTerrainBlockOfEntity(entityId)!;
    const block = readDecalBlockTarget(patch.world, handle, patch.where, blockTarget);
    if (!block) return false;
    const localX = spec.position.x - block.originX;
    const localZ = spec.position.z - block.originZ;
    if (Math.abs(localX) > block.half || Math.abs(localZ) > block.half) return false;
    blockSpec.x = localX;
    blockSpec.z = localZ;
    blockSpec.normal = spec.normal;
    blockSpec.rotation = spec.rotation;
    blockSpec.width = spec.width;
    blockSpec.height = spec.height;
    blockSpec.cellRect = spec.uvRect;
    blockSpec.lift = spec.lift;
    blockSpec.origin.x = block.originX;
    blockSpec.origin.z = block.originZ;
    writeBlockDecalPatch(block.surface, blockSpec, patch.getArrays(), out);
    return true;
  },
};

/**
 * Registers the toolkit's terrain block decal surface with `aekasha/decals`: a decal spawned onto
 * a terrain block's mesh entity (`spawnTerrainBlock`'s `meshEntityId`) is a window of the block's
 * own grid, so it follows the block exactly at any grid spacing and reads only the cells under it
 * (the engine's mesh surface reads every triangle of the mesh). Call it from the code that spawns
 * decals on blocks, before its first one (a scene's code), never at module load; again does
 * nothing.
 * @remarks Not from an app's install: its code (the block's patch, and `aekasha/terrain`'s spawn
 * it reads blocks through) would join the first download, where only the scenes stamping decals
 * on blocks need it.
 * @example
 * ```ts
 * import { createDecalPool, spawnDecal } from 'aekasha/decals';
 * import { spawnTerrainBlock } from 'aekasha/terrain';
 * import { registerTerrainDecalSurface } from 'aekasha/toolkit/terrain';
 *
 * // A scene file's scene function: prints that follow the block's grid
 * export const scene = async () => {
 *   const block = await spawnTerrainBlock('meadow');
 *   if (!block) return;
 *   registerTerrainDecalSurface();
 *   const prints = createDecalPool({ id: 'prints', material: 'decalsGround_cutout', atlas: 'decalsGround' });
 *   spawnDecal(prints, {
 *     target: block.meshEntityId,
 *     position: { x: 2, y: 0, z: -1 },
 *     source: { kind: 'ATLAS', cell: 'footprintBoot' },
 *   });
 * };
 * ```
 */
export const registerTerrainDecalSurface = () =>
  registerDecalSurfaceProvider(terrainBlockDecalSurface);

/** The centre's sample and the frame, reused */
const centre = createBlockSurfaceSample();
const frame: DecalFrame = { ux: 1, uy: 0, uz: 0, vx: 0, vy: 0, vz: -1 };

/** The points a window of `span` grid cells has along an axis at a stride */
const countPoints = (span: number, stride: number) => Math.ceil(span / stride) + 1;

/**
 * Writes a decal's patch on a block into `arrays`.
 * @internal
 * @param surface the block's grid (`readBlockSurface`)
 * @param spec where the decal goes and what it shows
 * @param arrays the patch's arrays; their size bounds the window (see `stride`)
 * @param out filled and returned
 * @returns `out`
 */
export const writeBlockDecalPatch = (
  surface: BlockSurface,
  spec: BlockDecalPatchSpec,
  arrays: DecalPatchArrays,
  out: DecalPatchCounts
) => {
  const { size, cols, rows, heights, normals } = surface;
  const { width, height, lift, origin, cellRect } = spec;
  const { positions, normals: outNormals, uvs, decalUvs, indices } = arrays;
  const maxVertices = positions.length / 3;
  out.vertexCount = 0;
  out.indexCount = 0;
  out.stride = 1;

  sampleBlockSurface(surface, spec.x, spec.z, centre);
  const cx = spec.x;
  const cy = centre.height;
  const cz = spec.z;
  getDecalFrame(
    spec.normal?.x ?? centre.normalX,
    spec.normal?.y ?? centre.normalY,
    spec.normal?.z ?? centre.normalZ,
    spec.rotation,
    frame
  );
  // u and v per metre: the frame over the decal's size
  const ux = frame.ux / width;
  const uy = frame.uy / width;
  const uz = frame.uz / width;
  const vx = frame.vx / height;
  const vy = frame.vy / height;
  const vz = frame.vz / height;

  // The window: the grid cells under the rect's corners' x and z, inside the block
  const halfX = (Math.abs(ux) * width * width + Math.abs(vx) * height * height) / 2;
  const halfZ = (Math.abs(uz) * width * width + Math.abs(vz) * height * height) / 2;
  const dx = size / (cols - 1);
  const dz = size / (rows - 1);
  const half = size / 2;
  const colMin = Math.max(0, Math.floor((cx - halfX + half) / dx));
  const colMax = Math.min(cols - 1, Math.ceil((cx + halfX + half) / dx));
  const rowMin = Math.max(0, Math.floor((cz - halfZ + half) / dz));
  const rowMax = Math.min(rows - 1, Math.ceil((cz + halfZ + half) / dz));
  if (colMax <= colMin || rowMax <= rowMin) return out;
  let stride = 1;
  while (
    countPoints(colMax - colMin, stride) * countPoints(rowMax - rowMin, stride) >
    maxVertices
  ) {
    stride++;
  }
  const pointCols = countPoints(colMax - colMin, stride);
  const pointRows = countPoints(rowMax - rowMin, stride);

  const u0 = cellRect[0];
  const v0 = cellRect[1];
  const u1 = cellRect[2];
  const v1 = cellRect[3];
  let vertex = 0;
  for (let j = 0; j < pointRows; j++) {
    const row = Math.min(rowMin + j * stride, rowMax);
    for (let k = 0; k < pointCols; k++) {
      const col = Math.min(colMin + k * stride, colMax);
      const point = row * cols + col;
      const x = col * dx - half;
      const y = heights[point];
      const z = row * dz - half;
      const pnx = normals[point * 3];
      const pny = normals[point * 3 + 1];
      const pnz = normals[point * 3 + 2];
      positions[vertex * 3] = origin.x + x + pnx * lift;
      positions[vertex * 3 + 1] = origin.y + y + pny * lift;
      positions[vertex * 3 + 2] = origin.z + z + pnz * lift;
      outNormals[vertex * 3] = pnx;
      outNormals[vertex * 3 + 1] = pny;
      outNormals[vertex * 3 + 2] = pnz;
      const u = (x - cx) * ux + (y - cy) * uy + (z - cz) * uz + 0.5;
      const v = (x - cx) * vx + (y - cy) * vy + (z - cz) * vz + 0.5;
      decalUvs[vertex * 2] = u;
      decalUvs[vertex * 2 + 1] = v;
      uvs[vertex * 2] = u0 + u * (u1 - u0);
      uvs[vertex * 2 + 1] = v0 + v * (v1 - v0);
      vertex++;
    }
  }

  // The cells with any of the rect: not all four corners past the same edge of it
  let index = 0;
  for (let j = 0; j < pointRows - 1; j++) {
    for (let k = 0; k < pointCols - 1; k++) {
      const a = j * pointCols + k;
      const b = a + 1;
      const c = a + pointCols;
      const d = c + 1;
      if (
        isPastEdge(decalUvs, a, b, c, d, 0, -1) ||
        isPastEdge(decalUvs, a, b, c, d, 0, 1) ||
        isPastEdge(decalUvs, a, b, c, d, 1, -1) ||
        isPastEdge(decalUvs, a, b, c, d, 1, 1)
      ) {
        continue;
      }
      // The block's split: (a, c, b) up to the b–c diagonal, (b, c, d) past it; both face up
      indices[index++] = a;
      indices[index++] = c;
      indices[index++] = b;
      indices[index++] = b;
      indices[index++] = c;
      indices[index++] = d;
    }
  }
  out.vertexCount = vertex;
  out.indexCount = index;
  out.stride = stride;
  return out;
};

/** Whether four vertices' decal UV on `axis` (0: u, 1: v) are all under 0 (`side` −1) or over 1 */
const isPastEdge = (
  decalUvs: Float32Array,
  a: number,
  b: number,
  c: number,
  d: number,
  axis: 0 | 1,
  side: -1 | 1
) => {
  const edge = side < 0 ? 0 : 1;
  return (
    (decalUvs[a * 2 + axis] - edge) * side > 0 &&
    (decalUvs[b * 2 + axis] - edge) * side > 0 &&
    (decalUvs[c * 2 + axis] - edge) * side > 0 &&
    (decalUvs[d * 2 + axis] - edge) * side > 0
  );
};
