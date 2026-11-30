// The textures a material's decals need (p396 D2): import-free (no three, no zod), so the gather's
// texture closure and streaming manifest read them as the material decal layer's `dependencies`
// does (devTools/engineImports.test.ts).
import {
  getAtlasSlotTextureId,
  type MaterialInputDependency,
} from '../../kernel/assets/MaterialInputRefs';
import type { MaterialDecal } from './DecalTypes';

/**
 * The most decals a material takes: each is its own block in the shader.
 * @internal
 */
export const MAX_MATERIAL_DECALS = 8;

/**
 * A `DECAL` atlas's slots: `albedoAlpha` RGB albedo and A opacity, `normalRough` RG
 * normal XY, B roughness and A the puddle mask.
 * @internal
 */
export const DECAL_ATLAS_SLOTS = {
  albedoAlpha: 'albedoAlpha',
  normalRough: 'normalRough',
} as const;

/** The material types the layer builds into: the mesh types it builds as their node classes, and
 * the node material types */
const DECAL_MATERIAL_TYPES = new Set([
  'BASIC',
  'LAMBERT',
  'MATCAP',
  'NORMAL',
  'PHONG',
  'PHYSICAL',
  'STANDARD',
  'TOON',
  'BASICNODEMATERIAL',
  'LAMBERTNODEMATERIAL',
  'MATCAPNODEMATERIAL',
  'NORMALNODEMATERIAL',
  'PHONGNODEMATERIAL',
  'PHYSICALNODEMATERIAL',
  'STANDARDNODEMATERIAL',
  'TOONNODEMATERIAL',
]);

/** The types whose shader reads no normal and no roughness: the decal samples only its albedo */
const COLOR_ONLY_TYPES = new Set(['BASIC', 'BASICNODEMATERIAL']);

/**
 * Whether a material type takes decals (a mesh or node material type; not `LINEBASIC`, `DEPTH`,
 * …).
 * @internal
 */
export const isDecalMaterialType = (type: unknown) =>
  typeof type === 'string' && DECAL_MATERIAL_TYPES.has(type);

/**
 * The atlas slots a material type's decals sample: `albedoAlpha`, and `normalRough` unless the
 * type reads no normal (basic); none for a type that takes no decals.
 * @internal
 */
export const getMaterialDecalSlots = (type: unknown): readonly string[] => {
  if (!isDecalMaterialType(type)) return [];
  return COLOR_ONLY_TYPES.has(type as string)
    ? [DECAL_ATLAS_SLOTS.albedoAlpha]
    : [DECAL_ATLAS_SLOTS.albedoAlpha, DECAL_ATLAS_SLOTS.normalRough];
};

/**
 * The textures a material's decals need: each `ATLAS` source's slots its type samples
 * (`<atlas>.<slot>`), each once. Anything that isn't a decal list gives none.
 * @internal
 */
export const getMaterialDecalDependencies = (
  decals: unknown,
  type: unknown
): MaterialInputDependency[] => {
  if (!Array.isArray(decals)) return [];
  const slots = getMaterialDecalSlots(type);
  const ids = new Set<string>();
  for (const decal of decals as Partial<MaterialDecal>[]) {
    const atlas = decal?.source?.kind === 'ATLAS' ? decal.source.atlas : undefined;
    if (typeof atlas !== 'string') continue;
    for (const slot of slots) ids.add(getAtlasSlotTextureId(atlas, slot));
  }
  return [...ids].map((id) => ({ type: 'texture', id }));
};
