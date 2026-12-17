import { describe, expect, test } from 'vitest';
import {
  type AnimationEditorData,
  getAnimationModels,
  getDefaultModel,
  getModelMaterial,
} from './_dbg__AnimationEditorAssets';

const asset = (id: string, clips: string[] | null, vertexBytes = 100) => ({
  id,
  fileName: `./${id}.glb`,
  __vramBytes: { in: vertexBytes, out: vertexBytes },
  ...(clips ? { __animation: { clips: clips.map((name) => ({ name })) } } : {}),
});

const DATA = {
  importedAssets: {
    crate: asset('crate', null),
    library: asset('library', ['Walk', 'Run'], 0),
    mannequin: asset('mannequin', []),
    horse: asset('horse', ['Gallop']),
  },
  materials: {
    skin: { id: 'skin', type: 'STANDARD', params: {}, __sourcePath: 'src/app/skin.material.json' },
  },
  characters: {
    capsule: { visual: {} },
    ghost: { visual: { mesh: 'mannequin', material: 'missing' } },
    runner: { visual: { mesh: 'mannequin', material: 'skin' } },
  },
} as unknown as AnimationEditorData;

describe("the animation editor's models", () => {
  test('are the animated imports that draw something: no clip library, no plain import', () => {
    expect(getAnimationModels(DATA).map(({ id }) => id)).toEqual(['mannequin', 'horse']);
    expect(getAnimationModels({})).toEqual([]);
  });

  test('an import whose sizes are unknown counts as one', () => {
    const { __vramBytes: _bytes, ...unknown } = asset('robot', []);
    const data = { importedAssets: { robot: unknown } } as unknown as AnimationEditorData;
    expect(getAnimationModels(data)).toHaveLength(1);
  });

  test('the first with clips of its own is shown first, else the first', () => {
    const models = getAnimationModels(DATA);
    expect(getDefaultModel(models)?.id).toBe('horse');
    expect(getDefaultModel(models.slice(0, 1))?.id).toBe('mannequin');
    expect(getDefaultModel([])).toBeUndefined();
  });

  test("a model's material is the first character's that has one, without the gather's fields", () => {
    expect(getModelMaterial(DATA, 'mannequin')).toEqual({
      id: 'skin',
      type: 'STANDARD',
      params: {},
    });
    expect(getModelMaterial(DATA, 'horse')).toBeNull();
  });
});
