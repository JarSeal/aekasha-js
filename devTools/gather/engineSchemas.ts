/**
 * The gathered scene and mesh schemas with every engine feature's fields (p607 D10): the gatherer
 * validates any app's data, whichever features its `InitEngine` lists (the scene manifest and
 * `InitEngine`'s check catch a scene that needs one it doesn't).
 */
import type { z } from 'zod';
import {
  animationSchemaPart,
  characterSchemaPart,
  type FeatureSchemaPart,
  type PerType,
  createMaterialAssetSchema,
  createMeshAssetSchema,
  createSceneAssetSchema,
  decalsSchemaPart,
  fogSchemaPart,
  instancingSchemaPart,
  lodSchemaPart,
  mergingSchemaPart,
  physicsSchemaPart,
  postFxSchemaPart,
  skyBoxSchemaPart,
  spatialSchemaPart,
  streamingSchemaPart,
  surfaceConditionsSchemaPart,
  terrainSchemaPart,
  textureSetsSchemaPart,
  textSchemaPart,
} from '../../src/_engine/schemas';

/** Every engine feature's schema part (`engineSchemas.test.ts` fails on a part missing here: zod
 * strips the fields of a part it doesn't know). The order is the JSON Schemas' property order in
 * `.schemas/` (the fields' order before p607), not the install order. */
export const ENGINE_SCHEMA_PARTS = [
  skyBoxSchemaPart,
  postFxSchemaPart,
  spatialSchemaPart,
  lodSchemaPart,
  streamingSchemaPart,
  mergingSchemaPart,
  textureSetsSchemaPart,
  terrainSchemaPart,
  surfaceConditionsSchemaPart,
  fogSchemaPart,
  instancingSchemaPart,
  physicsSchemaPart,
  textSchemaPart,
  decalsSchemaPart,
  characterSchemaPart,
  animationSchemaPart,
] as const;

/** The scene schema with every engine feature's fields */
export const EngineSceneAssetSchema = createSceneAssetSchema(ENGINE_SCHEMA_PARTS);
/** A scene JSON with every engine feature's fields (the engine's `SceneAsset` has the kernel's) */
export type EngineSceneAsset = z.infer<typeof EngineSceneAssetSchema>;

/** The mesh schema with every engine feature's fields */
export const EngineMeshAssetSchema = createMeshAssetSchema(ENGINE_SCHEMA_PARTS);
/** A mesh JSON with every engine feature's fields (the engine's `MeshAsset` has the kernel's) */
export type EngineMeshAsset = z.infer<typeof EngineMeshAssetSchema>;

/** The material schema with every engine feature's fields */
export const EngineMaterialAssetSchema = createMaterialAssetSchema(ENGINE_SCHEMA_PARTS);
/** A material JSON with every engine feature's fields, one member per `type` (the engine's
 * `MaterialAsset` has the kernel's) */
export type EngineMaterialAsset = PerType<z.infer<typeof EngineMaterialAssetSchema>>;

/** Whether a field counts as used: given, and not an empty list */
const isFieldUsed = (value: unknown) =>
  value !== undefined && value !== null && !(Array.isArray(value) && !value.length);

/** The objects of a list: the resolved entries, an unresolved id left out */
const getObjects = (list: unknown) =>
  (Array.isArray(list) ? list : []).filter(
    (entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object'
  );

/**
 * The scene manifest (p607 D10): the features a gathered scene's data needs, in part order. A
 * part's feature is needed when the scene uses one of its `scene` fields, one of the scene's
 * meshes (resolved: `{ props }`) one of its `mesh` fields, or one of its materials (resolved, or
 * a mesh's inline `mat`) one of its `material` fields. `InitEngine` checks the ids against its
 * `features`.
 */
export const getSceneFeatureIds = (
  scene: Record<string, unknown>,
  parts: readonly FeatureSchemaPart[] = ENGINE_SCHEMA_PARTS
): string[] => {
  const meshProps = getObjects(getObjects(scene.meshes).map((mesh) => mesh.props));
  const materials = [...getObjects(scene.materials), ...getObjects(meshProps.map((p) => p.mat))];
  const usesField = (objects: Record<string, unknown>[], shape: object | undefined) =>
    Object.keys(shape ?? {}).some((field) => objects.some((obj) => isFieldUsed(obj[field])));
  return parts
    .filter(
      (part) =>
        usesField([scene], part.scene) ||
        usesField(meshProps, part.mesh) ||
        usesField(materials, part.material)
    )
    .map((part) => part.feature);
};
