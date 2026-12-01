// p398 Phase 2: a material's text decal changed in place, for the material editor. A text decal's
// glyph grid and row are written at the material's build (`MaterialTextDecals.ts`), so a change of
// its text, layout, colours or effect values (or of its rect's size: its text is laid out in it)
// needs them written again, not only its uniforms; the build registers how here. Its own module,
// with no import but types, so the editor's debug code can ask without loading the text decals'
// chunk (a material with a text decal has loaded it).
import type * as THREE from 'three/webgpu';
import type { MaterialDecal } from './DecalTypes';

/**
 * Prepares a text decal's change: checks it and lays it out, and returns the write that applies
 * it, or null when the material must be built again (another font, an effect turned on or off,
 * values that don't check, a text without a glyph in its rect, a decal the build left out).
 * @internal
 */
export type MaterialTextDecalUpdate = (index: number, decal: MaterialDecal) => (() => void) | null;

const updates = new WeakMap<THREE.Material, MaterialTextDecalUpdate>();

/**
 * Registers how a material's text decals are changed in place (its build's).
 * @internal
 */
export const setMaterialTextDecalUpdate = (
  material: THREE.Material,
  update: MaterialTextDecalUpdate
) => {
  updates.set(material, update);
};

/**
 * Prepares a change of a material's text decal at `index` to `decal` (a `TEXT` source): the write
 * that applies it (its grid and row), or null when the material must be built again (see
 * {@link MaterialTextDecalUpdate}; a material without text decals, or a clone, has none). Nothing
 * is written before the returned function runs, so a list's changes apply all or none.
 * @internal
 */
export const prepareMaterialTextDecalUpdate = (
  material: THREE.Material,
  index: number,
  decal: MaterialDecal
) => updates.get(material)?.(index, decal) ?? null;
