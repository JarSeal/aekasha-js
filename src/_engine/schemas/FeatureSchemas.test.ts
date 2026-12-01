import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { FeatureSchemaPart } from './FeatureSchemas';
import { createMaterialAssetSchema } from './MaterialSchema';
import { createMeshAssetSchema } from './MeshSchema';
import { createSceneAssetSchema } from './SceneSchema';

const fogPart = {
  feature: 'fog',
  scene: { fogDensity: z.number().optional() },
} satisfies FeatureSchemaPart;

const wobblePart = {
  feature: 'wobble',
  scene: { wobbleScene: z.boolean().optional() },
  mesh: { wobble: z.number().optional() },
} satisfies FeatureSchemaPart;

const glossPart = {
  feature: 'gloss',
  material: { gloss: z.number().optional() },
} satisfies FeatureSchemaPart;

const scene = { id: 'a', sceneFile: 'a.ts' };
const mesh = { props: { geo: 'box', mat: 'grey' } };

describe('createSceneAssetSchema', () => {
  it('adds each part’s fields after the kernel’s, in part order', () => {
    const keys = Object.keys(createSceneAssetSchema([fogPart, wobblePart]).shape);
    expect(keys.slice(keys.indexOf('importedAssets') + 1)).toEqual([
      'fogDensity',
      'wobbleScene',
      'id',
      'sceneFile',
      '__sourcePath',
      '__saveData',
    ]);
  });

  it('validates a part’s fields, in the scene and in its save entries', () => {
    const schema = createSceneAssetSchema([fogPart]);
    expect(schema.safeParse({ ...scene, fogDensity: 0.1 }).success).toBe(true);
    expect(schema.safeParse({ ...scene, fogDensity: 'thick' }).success).toBe(false);
    expect(schema.safeParse({ ...scene, __saveData: { a: [{ fogDensity: 0.2 }] } }).success).toBe(
      true
    );
    expect(schema.safeParse({ ...scene, __saveData: { a: [{ fogDensity: 'x' }] } }).success).toBe(
      false
    );
  });

  it('drops the fields of a part it wasn’t given', () => {
    const parsed = createSceneAssetSchema([]).parse({ ...scene, fogDensity: 0.1 });
    expect(parsed).not.toHaveProperty('fogDensity');
  });

  it('throws on a field two parts give, or a part gives the kernel has', () => {
    const fogAgain = { feature: 'fog2', scene: { fogDensity: z.number() } };
    expect(() => createSceneAssetSchema([fogPart, fogAgain])).toThrow(
      "The feature schema part 'fog2' gives the scene field 'fogDensity', which 'fog' already has."
    );
    expect(() => createSceneAssetSchema([{ feature: 'x', scene: { meshes: z.any() } }])).toThrow(
      "which 'kernel' already has"
    );
  });
});

describe('createMeshAssetSchema', () => {
  it('adds a part’s mesh fields to the props and the save entries (before `__meta`)', () => {
    const schema = createMeshAssetSchema([wobblePart]);
    expect(Object.keys(schema.shape.props.shape).at(-1)).toBe('wobble');
    const overrides = schema.shape.__saveData.unwrap().valueType.element;
    expect(Object.keys(overrides.shape).slice(-2)).toEqual(['wobble', '__meta']);
    expect(schema.safeParse({ props: { ...mesh.props, wobble: 2 } }).success).toBe(true);
    expect(schema.safeParse({ props: { ...mesh.props, wobble: 'lots' } }).success).toBe(false);
  });
});

describe('createMaterialAssetSchema', () => {
  const plain = { id: 'm', type: 'STANDARD' };
  const tsl = { id: 't', type: 'STANDARDNODEMATERIAL', tslFile: 't.tsl.ts' };

  it('adds a part’s material fields to both branches, last, and to the save entries', () => {
    const schema = createMaterialAssetSchema([glossPart]);
    for (const option of schema.options) expect(Object.keys(option.shape).at(-1)).toBe('gloss');
    for (const material of [plain, tsl]) {
      expect(schema.safeParse({ ...material, gloss: 0.5 }).success).toBe(true);
      expect(schema.safeParse({ ...material, gloss: 'very' }).success).toBe(false);
    }
    expect(schema.safeParse({ ...plain, __saveData: { s: [{ gloss: 1 }] } }).success).toBe(true);
    expect(schema.safeParse({ ...plain, __saveData: { s: [{ gloss: 'x' }] } }).success).toBe(false);
  });

  it('drops the fields of a part it wasn’t given', () => {
    expect(createMaterialAssetSchema([]).parse({ ...plain, gloss: 1 })).not.toHaveProperty('gloss');
  });

  it('throws on a field two parts give, or a part gives the kernel has (either branch’s)', () => {
    const glossAgain = { feature: 'gloss2', material: { gloss: z.number() } };
    expect(() => createMaterialAssetSchema([glossPart, glossAgain])).toThrow(
      "The feature schema part 'gloss2' gives the material field 'gloss', which 'gloss' already has."
    );
    for (const field of ['params', 'tslFile', '__saveData']) {
      expect(() =>
        createMaterialAssetSchema([{ feature: 'x', material: { [field]: z.any() } }])
      ).toThrow("which 'kernel' already has");
    }
  });

  it('composes the inline materials of a scene and a mesh, and a mesh save entry’s', () => {
    const sceneSchema = createSceneAssetSchema([glossPart]);
    expect(sceneSchema.parse({ ...scene, materials: [{ ...plain, gloss: 1 }] }).materials).toEqual([
      { ...plain, gloss: 1 },
    ]);
    expect(sceneSchema.safeParse({ ...scene, materials: [{ ...plain, gloss: 'x' }] }).success).toBe(
      false
    );
    const meshSchema = createMeshAssetSchema([glossPart]);
    const inline = { props: { geo: 'box', mat: { ...plain, gloss: 1 } } };
    expect(meshSchema.parse(inline).props.mat).toEqual({ ...plain, gloss: 1 });
    const saved = { ...mesh, __saveData: { s: [{ mat: { gloss: 'x' } }] } };
    expect(meshSchema.safeParse(saved).success).toBe(false);
  });
});
