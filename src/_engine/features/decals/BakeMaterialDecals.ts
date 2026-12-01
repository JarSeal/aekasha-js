// p398 D3: a material's decals baked into textures in a mesh's UV space (the epic's D9), so the
// decals cost one fetch per texture instead of their layer. The public entry, kept small: it checks
// the options and loads what the decals need (the layer's chunk, the text decals' code and fonts,
// the atlas slots), then `import()`s the bake's graph (`MaterialDecalBake.ts`, with the layer's
// chunk), so an app that never bakes decals carries none of it. The material editor's Decals tab
// bakes through it, and its export writes the textures into the repo (debug only).
import type * as THREE from 'three/webgpu';
import type { MatProps } from '../../kernel/assets/Material';
import { ensureMaterialDependencies } from '../../kernel/assets/MaterialDependencies';
import type { BakedTexture } from '../../kernel/render/TextureBaker';
import { assertDecalsInstalled } from './DecalState';
import type { MaterialDecal } from './DecalTypes';
import { isDecalMaterialType, MAX_MATERIAL_DECALS } from './MaterialDecalRefs';

/** What {@link bakeMaterialDecalsAsync} bakes. */
export type BakeMaterialDecalsOpts = {
  /** The bake's id: its textures are registered as `<id>.albedo`, `<id>.normalRough` and
   * `<id>.emissive`. */
  id: string;
  /** The decals, as a material's `decals` (1 to 8, no `BAKED` one). */
  decals: readonly MaterialDecal[];
  /** The mesh's geometry the decals are baked on: they're laid out in its UV set `uvSet`, which
   * needs no overlapping islands (each texel holds one point of the surface). */
  geometry: THREE.BufferGeometry;
  /** The type of the material the bake is for (`STANDARD`, `BASIC`, `PHONGNODEMATERIAL`, …): the
   * outputs its sockets read. Default `STANDARD`. */
  type?: string;
  /** The UV set the textures are laid out in, 0 to 3 (default 0). A decal in another set is baked
   * where its own set places it. */
  uvSet?: number;
  /** Width and height in texels, one number for a square. Default 1024. */
  size?: number | [number, number];
  /** Where the mesh stands (default the identity): only a decal reading the world position cares. */
  matrixWorld?: THREE.Matrix4;
  /** Never released with its scene. */
  isPersistent?: boolean;
};

/** A bake of a material's decals, from {@link bakeMaterialDecalsAsync}. */
export type BakedMaterialDecals = {
  /** The bake: its textures, `rebake()` and `dispose()`. */
  bake: BakedTexture;
  /** The decal drawing the bake: a `BAKED` source naming its textures over the whole UV square in
   * the bake's set. A material's `decals: [decal]` in place of the decals draws them. */
  decal: MaterialDecal;
};

/**
 * Why a bake's options can't bake, or null when they can.
 * @internal
 */
export const getBakeMaterialDecalsError = (opts: BakeMaterialDecalsOpts): string | null => {
  const { id, decals, geometry, type = 'STANDARD', uvSet = 0 } = opts;
  if (!id) return 'the bake needs an id.';
  if (!decals.length || decals.length > MAX_MATERIAL_DECALS) {
    return `"${id}" has ${decals.length} decals; it bakes 1 to ${MAX_MATERIAL_DECALS}.`;
  }
  if (decals.some((decal) => decal.source.kind === 'BAKED')) {
    return `"${id}" has a BAKED decal, which can't be baked again: bake the decals it was baked from (its material's decalsSource).`;
  }
  if (!isDecalMaterialType(type)) return `a ${type} material takes no decals.`;
  if (!Number.isInteger(uvSet) || uvSet < 0 || uvSet > 3) {
    return `"${id}" has the UV set ${uvSet}; it takes 0 to 3.`;
  }
  const sets = new Set([uvSet, ...decals.map((decal) => decal.uv.set ?? 0)]);
  for (const set of sets) {
    const name = set ? `uv${set}` : 'uv';
    if (!geometry.getAttribute(name)) return `the geometry of "${id}" has no ${name} attribute.`;
  }
  return null;
};

/**
 * Bakes a material's decals into textures in a mesh's UV space: the decals alone, over a
 * transparent base, so one `BAKED` decal (`decal`) in the material's `decals` draws them with one
 * fetch per texture whatever their number. `albedo` is sRGB with the decals' coverage in A,
 * `normalRough` (when the type reads a normal or a roughness) the normal's XY in the UV set's
 * tangent space, the roughness and the metalness, each premultiplied by the coverage (the decal
 * divides a filtered sample by its coverage, so an edge doesn't blend in the empty texels), and
 * `emissive` (`HALF_FLOAT`, when a decal emits) their light. It loads what the decals need first (`ensureMaterialDependencies`), then
 * renders as `bakeTexture` does (during a scene load at once, else on a frame; owned by the
 * loading or current scene unless `isPersistent`).
 *
 * The UV set needs islands that don't overlap and a texel density the decals' detail needs: an
 * overlap gets one of its points' decals. A text decal's edge is smoothed over a texel of the
 * bake. A decal without a normal of its own (a text decal without raised paint) bakes a flat one,
 * so the material's own normal map no longer shows through it.
 * @returns the bake and its decal, once rendered
 * @throws when `decals()` isn't installed, the options can't bake (an empty list, a `BAKED` decal,
 * a type that takes no decals, a UV set the geometry lacks), a bake of the id is alive, or no
 * decal could be built (each warned)
 * @remarks Visual only: a baked texture never feeds gameplay.
 * @example
 * ```ts
 * import { bakeMaterialDecalsAsync } from 'aekasha/decals';
 * import { createMaterial } from 'aekasha';
 *
 * // The crate's eight stencils, baked into its uv1 at load
 * const { decal } = await bakeMaterialDecalsAsync({
 *   id: 'crateDecals',
 *   decals: crateDecals,
 *   geometry: crateGeometry,
 *   uvSet: 1,
 *   size: 1024,
 * });
 * const material = createMaterial({ id: 'crateBaked', type: 'STANDARD', decals: [decal] });
 * ```
 */
export const bakeMaterialDecalsAsync = async (
  opts: BakeMaterialDecalsOpts
): Promise<BakedMaterialDecals> => {
  const where = 'bakeMaterialDecalsAsync';
  assertDecalsInstalled(where);
  const error = getBakeMaterialDecalsError(opts);
  if (error) throw new Error(`${where}: ${error}`);
  const type = opts.type ?? 'STANDARD';
  await ensureMaterialDependencies({ id: opts.id, type, decals: opts.decals } as MatProps);
  const { createMaterialDecalBakeAsync } = await import('./MaterialDecalBake');
  return createMaterialDecalBakeAsync({
    ...opts,
    type,
    uvSet: opts.uvSet ?? 0,
    size: opts.size ?? 1024,
  });
};
