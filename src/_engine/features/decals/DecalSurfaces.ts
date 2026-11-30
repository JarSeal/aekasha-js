// Decal surfaces (p396 D1): how a decal's patch is made on what it's spawned onto. A surface
// provider matches a target entity and writes the decal's patch into the pool's place's arrays.
// The registered providers are asked newest first; the engine's mesh provider, last, matches any
// mesh: three's `DecalGeometry` (loaded with the first mesh decal, p309 D4) clips the mesh's
// triangles to a box at the decal. A provider that knows its surface better registers itself (the
// toolkit's terrain blocks: their own grid, so a decal conforms exactly), from a feature's install
// or the first call of the code that needs it, never at a module's load.
import * as THREE from 'three/webgpu';
import type { AtlasCellRect } from '../../kernel/assets/TextureAtlas';
import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import type { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { lwarn } from '../../utils/Logger';
import { getDecalFrame, writeMeshDecalPatch } from './DecalPatch';
import type { DecalFrame, DecalPatchArrays, DecalPatchCounts } from './DecalPatch';

/** Where a decal goes and what it maps into, as a surface provider's `writePatch` gets it. */
export type DecalSurfaceSpec = {
  /** Its centre, in world space. */
  readonly position: { readonly x: number; readonly y: number; readonly z: number };
  /** The unit normal of its plane, along which it's projected, in world space (none: the surface's own, where it has one). */
  readonly normal: { readonly x: number; readonly y: number; readonly z: number } | undefined;
  /** Radians around the normal, counter-clockwise seen from its tip ({@link getDecalFrame}). */
  readonly rotation: number;
  /** Its size along u and v, metres. */
  readonly width: number;
  readonly height: number;
  /** The source's UV rect: the decal's 0..1 maps into it. */
  readonly uvRect: AtlasCellRect;
  /** Metres along the surface's normals the patch is lifted. */
  readonly lift: number;
  /** How far the projection reaches along the normal, metres, half each side of the centre (none: the provider's default). */
  readonly depth: number | undefined;
};

/** The pool's place a surface provider writes a patch into. */
export type DecalPatchTarget = {
  /** The pool's world. */
  readonly world: ECSWorld;
  /** The pool's id, for messages. */
  readonly poolId: string;
  /** The pool's `maxPatchVertices`: what its places hold without growing the batch. */
  readonly maxPatchVertices: number;
  /** The spawning function's name, for messages. */
  readonly where: string;
  /** The place `getArrays` took, from 0 (below the pool's `maxDecals`), -1 before its first call: a source's row of per-decal data. */
  readonly index: number;
  /**
   * The place's arrays, holding at least `minVertices` (default the pool's `maxPatchVertices`;
   * more gives the place larger ones, and its slot grows the batch's buffers once). The first call
   * takes the pool's place (a free one, else the oldest decal's): a provider that misses returns
   * before calling it, and takes none.
   */
  getArrays(minVertices?: number): DecalPatchArrays;
};

/** A decal surface provider, registered with {@link registerDecalSurfaceProvider}. */
export type DecalSurfaceProvider = {
  /** Names it (unique: namespace an app's, `'myGame.water'`). */
  id: string;
  /** Whether it makes the patches of decals on this entity. The newest provider matching it does. */
  matches(entityId: number, world: ECSWorld): boolean;
  /** Whether its code is loaded, for a provider with a `loadAsync` (default: loaded). */
  isLoaded?(): boolean;
  /** Loads its code; `spawnDecalAsync` awaits it, `spawnDecal` throws before it. */
  loadAsync?(): Promise<void>;
  /**
   * Writes the decal's patch on the entity into the place's arrays (`patch.getArrays`) and `out`.
   * Returns false when the decal misses the surface: no decal is drawn, and the place (if taken)
   * is given back. Throws for a target or a spec it can't take.
   */
  writePatch(
    entityId: number,
    spec: DecalSurfaceSpec,
    patch: DecalPatchTarget,
    out: DecalPatchCounts
  ): boolean;
};

/** The registered providers, oldest first */
const providers: DecalSurfaceProvider[] = [];

/**
 * Registers a decal surface provider: a decal spawned onto an entity it `matches` gets the patch
 * its `writePatch` writes. The providers are asked newest first, the engine's mesh provider (any
 * mesh) last. Register from a feature's `install` or the first call of the code that spawns such
 * decals, never at a module's load. An id registered again with the same functions does nothing;
 * with other ones the first stay (the debug env warns).
 * @param provider its id, `matches`, `writePatch` and, for code loaded on first use, `isLoaded`
 * and `loadAsync`
 * @example
 * ```ts
 * import { getDecalFrame, registerDecalSurfaceProvider, type DecalFrame } from 'aekasha/decals';
 *
 * // Decals on a water plane at y 0: a flat quad, whatever the mesh
 * const frame: DecalFrame = { ux: 1, uy: 0, uz: 0, vx: 0, vy: 0, vz: -1 };
 * registerDecalSurfaceProvider({
 *   id: 'myGame.water',
 *   matches: (entityId) => waterIds.has(entityId),
 *   writePatch: (_entityId, spec, patch, out) => {
 *     const { positions, normals, uvs, decalUvs, indices } = patch.getArrays(4);
 *     getDecalFrame(0, 1, 0, spec.rotation, frame);
 *     const [u0, v0, u1, v1] = spec.uvRect;
 *     for (let i = 0; i < 4; i++) {
 *       const u = i & 1;
 *       const v = i >> 1;
 *       const du = (u - 0.5) * spec.width;
 *       const dv = (v - 0.5) * spec.height;
 *       positions.set([spec.position.x + frame.ux * du + frame.vx * dv, spec.lift, spec.position.z + frame.uz * du + frame.vz * dv], i * 3);
 *       normals.set([0, 1, 0], i * 3);
 *       decalUvs.set([u, v], i * 2);
 *       uvs.set([u0 + u * (u1 - u0), v0 + v * (v1 - v0)], i * 2);
 *     }
 *     indices.set([0, 2, 1, 1, 2, 3]);
 *     out.vertexCount = 4;
 *     out.indexCount = 6;
 *     out.stride = 1;
 *     return true;
 *   },
 * });
 * ```
 */
export const registerDecalSurfaceProvider = (provider: DecalSurfaceProvider) => {
  const existing = providers.find((p) => p.id === provider.id);
  if (existing) {
    if (
      IS_DEBUG_ENV &&
      (existing.matches !== provider.matches || existing.writePatch !== provider.writePatch)
    ) {
      lwarn(
        `registerDecalSurfaceProvider: "${provider.id}" is registered with other functions already: the first stay.`
      );
    }
    return;
  }
  providers.push(provider);
};

/**
 * Unregisters a decal surface provider by id: its surfaces' decals are the next provider's.
 * Nothing for an id not registered.
 */
export const unregisterDecalSurfaceProvider = (id: string) => {
  const index = providers.findIndex((p) => p.id === id);
  if (index >= 0) providers.splice(index, 1);
};

/**
 * The provider of an entity's decals: the newest registered one matching it, else the mesh
 * provider when it's a mesh; undefined when none matches (not a mesh, or gone).
 * @internal
 */
export const findDecalSurfaceProvider = (entityId: number, world: ECSWorld) => {
  for (let i = providers.length - 1; i >= 0; i--) {
    if (providers[i].matches(entityId, world)) return providers[i];
  }
  return meshDecalSurface.matches(entityId, world) ? meshDecalSurface : undefined;
};

/** three's `DecalGeometry`, loaded with the first mesh decal */
let decalGeometryModule:
  | Promise<typeof import('three/examples/jsm/geometries/DecalGeometry.js')>
  | undefined;
let DecalGeometryClass:
  | (typeof import('three/examples/jsm/geometries/DecalGeometry.js'))['DecalGeometry']
  | undefined;

const frame: DecalFrame = { ux: 1, uy: 0, uz: 0, vx: 0, vy: 0, vz: -1 };
/** The projector, reused */
const projectorPosition = new THREE.Vector3();
const projectorSize = new THREE.Vector3();
const projectorU = new THREE.Vector3();
const projectorV = new THREE.Vector3();
const projectorN = new THREE.Vector3();
const projectorBasis = new THREE.Matrix4();
const projectorEuler = new THREE.Euler();

const getMesh = (entityId: number, world: ECSWorld) =>
  world.getComponent(entityId, ComponentType.OBJECT3D)?.value as
    | (THREE.Mesh & { isInstancedMesh?: boolean; isBatchedMesh?: boolean; isSkinnedMesh?: boolean })
    | undefined;

/**
 * The engine's surface provider: a decal projected onto any plain mesh (a prop, a structure) by
 * three's `DecalGeometry`, loaded with the first: the mesh's triangles clipped to a box at the
 * decal. It reads every triangle of the mesh, so it costs with the mesh's size.
 * @internal
 */
export const meshDecalSurface: DecalSurfaceProvider = {
  id: 'mesh',
  matches: (entityId, world) =>
    world.isAlive(entityId) && getMesh(entityId, world)?.isMesh === true,
  isLoaded: () => DecalGeometryClass !== undefined,
  loadAsync: async () => {
    const { DecalGeometry } = await (decalGeometryModule ??= import(
      'three/examples/jsm/geometries/DecalGeometry.js'
    ));
    DecalGeometryClass = DecalGeometry;
  },
  writePatch: (entityId, spec, patch, out) => {
    const { where, world } = patch;
    const mesh = getMesh(entityId, world)!;
    if (mesh.isInstancedMesh || mesh.isBatchedMesh || mesh.isSkinnedMesh) {
      throw new Error(
        `${where}: the entity ${entityId} isn't a plain mesh (instanced, batched or skinned): a decal can't be projected onto it.`
      );
    }
    const { normal, position } = spec;
    if (!normal) {
      throw new Error(
        `${where}: a decal on the mesh entity ${entityId} needs a normal (the surface's at its position, in world space).`
      );
    }
    const length = Math.hypot(normal.x, normal.y, normal.z) || 1;
    getDecalFrame(normal.x / length, normal.y / length, normal.z / length, spec.rotation, frame);
    projectorBasis.makeBasis(
      projectorU.set(frame.ux, frame.uy, frame.uz),
      projectorV.set(frame.vx, frame.vy, frame.vz),
      projectorN.set(normal.x / length, normal.y / length, normal.z / length)
    );
    projectorEuler.setFromRotationMatrix(projectorBasis);
    projectorSize.set(spec.width, spec.height, spec.depth ?? Math.max(spec.width, spec.height));
    // A member of a merge group is out of the scene graph: nothing else updates its matrix
    mesh.updateWorldMatrix(true, false);
    const source = new DecalGeometryClass!(
      mesh,
      projectorPosition.set(position.x, position.y, position.z),
      projectorEuler,
      projectorSize
    );
    const vertexCount = source.getAttribute('position').count;
    if (!vertexCount) {
      source.dispose();
      return false;
    }
    if (vertexCount > 65536) {
      source.dispose();
      throw new Error(
        `${where}: the decal has ${vertexCount} vertices on the entity ${entityId}, over the 65 536 a patch takes (a smaller decal or depth).`
      );
    }
    const arrays = patch.getArrays(Math.max(vertexCount, 4));
    writeMeshDecalPatch(source, spec.uvRect, spec.lift, arrays, out);
    source.dispose();
    return true;
  },
};
