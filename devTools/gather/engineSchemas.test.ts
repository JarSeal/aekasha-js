import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as schemasEntry from '../../src/_engine/schemas';
import { ENGINE_SCHEMA_PARTS, getSceneFeatureIds } from './engineSchemas';

const ENGINE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/_engine');

describe('ENGINE_SCHEMA_PARTS (p619 G8: zod strips the fields of a part missing from it)', () => {
  it('holds every schema part the engine declares', () => {
    const declared = (fs.readdirSync(ENGINE_DIR, { recursive: true }) as string[])
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
      .flatMap((file) => [
        ...fs
          .readFileSync(path.join(ENGINE_DIR, file), 'utf8')
          .matchAll(/^export const (\w+SchemaPart)\b/gm),
      ])
      .map((match) => match[1])
      .sort();
    const listed = Object.entries(schemasEntry)
      .filter(([, value]) => (ENGINE_SCHEMA_PARTS as readonly unknown[]).includes(value))
      .map(([name]) => name)
      .sort();
    expect(declared.length).toBeGreaterThan(0);
    expect(listed).toEqual(declared);
  });
});

const mesh = (props: Record<string, unknown>) => ({ props: { geo: 'box', mat: 'grey', ...props } });

describe('getSceneFeatureIds (the scene manifest)', () => {
  it('lists nothing for a scene with only kernel fields', () => {
    expect(getSceneFeatureIds({ id: 'a', sceneFile: 'a.ts', meshes: [mesh({})] })).toEqual([]);
  });

  it('lists each feature whose scene fields the scene uses, in part order', () => {
    const scene = {
      id: 'a',
      impostors: [{ id: 'tree' }],
      postFx: ['bloom'],
      skyboxes: ['day'],
      spatialDomains: [{ id: 'DEFAULT' }],
      streaming: { cellSize: 64 },
      mergeGroups: [{ id: 'AUTO', cellSize: 32 }],
    };
    expect(getSceneFeatureIds(scene)).toEqual([
      'skybox',
      'postfx',
      'spatial',
      'lod',
      'streaming',
      'merging',
    ]);
  });

  it('lists a feature whose mesh field one of the scene’s meshes uses', () => {
    const scene = { id: 'a', meshes: ['unresolvedId', mesh({}), mesh({ lod: 'AUTO' })] };
    expect(getSceneFeatureIds(scene)).toEqual(['lod']);
    const merged = { id: 'a', meshes: [mesh({ merge: 'AUTO' })] };
    expect(getSceneFeatureIds(merged)).toEqual(['merging']);
  });

  it('lists a feature whose material field a listed material or an inline one uses (p396 D2)', () => {
    const decals = [{ source: { kind: 'ATLAS', atlas: 'signs', cell: 'stripe' } }];
    const listed = { id: 'a', materials: ['unresolved', { id: 'm', type: 'BASIC', decals }] };
    expect(getSceneFeatureIds(listed)).toEqual(['decals']);
    const inline = { id: 'a', meshes: [mesh({ mat: { id: 'm', type: 'BASIC', decals } })] };
    expect(getSceneFeatureIds(inline)).toEqual(['decals']);
    const none = { id: 'a', materials: [{ id: 'm', type: 'BASIC', decals: [] }] };
    expect(getSceneFeatureIds(none)).toEqual([]);
  });

  it('doesn’t count an empty list or a missing value', () => {
    expect(getSceneFeatureIds({ id: 'a', skyboxes: [], postFx: undefined })).toEqual([]);
  });

  it('lists physics for world bounds, not for a null one (p102 Phase 4)', () => {
    expect(getSceneFeatureIds({ id: 'a', worldBounds: { min: { y: -50 } } })).toEqual(['physics']);
    expect(getSceneFeatureIds({ id: 'a', worldBounds: null })).toEqual([]);
  });

  it("lists physics for a mesh's physics, physicsBodies and joints (p845)", () => {
    const physics = { colliders: [{ type: 'BOX' }] };
    expect(getSceneFeatureIds({ id: 'a', meshes: [mesh({ physics })] })).toEqual(['physics']);
    const body = { id: 'wall', colliders: [{ type: 'BOX', hx: 1, hy: 1, hz: 1 }] };
    expect(getSceneFeatureIds({ id: 'a', physicsBodies: [body] })).toEqual(['physics']);
    const joint = { kind: 'IMPULSE', type: 'SPHERICAL', body1: 'a', body2: 'b' };
    expect(getSceneFeatureIds({ id: 'a', joints: [joint] })).toEqual(['physics']);
    expect(getSceneFeatureIds({ id: 'a', physicsBodies: [], joints: [] })).toEqual([]);
  });

  it('reads the parts it’s given', () => {
    const fog = { feature: 'fog', scene: { fogDensity: z.number().optional() } };
    expect(getSceneFeatureIds({ fogDensity: 0 }, [fog])).toEqual(['fog']);
    expect(getSceneFeatureIds({ fogDensity: 0 })).toEqual([]);
  });

  it('covers every engine part’s fields', () => {
    const fields = ENGINE_SCHEMA_PARTS.flatMap((part) => [
      ...Object.keys(('scene' in part && part.scene) || {}),
      ...Object.keys(('mesh' in part && part.mesh) || {}),
      ...Object.keys(('material' in part && part.material) || {}),
    ]);
    expect(fields).toEqual([
      'skyboxes',
      'postFx',
      'postFxEnabled',
      'spatialDomains',
      'impostors',
      'lod',
      'streaming',
      'mergeGroups',
      'mergeMaterials',
      'merge',
      'textureSets',
      'textureSetArrays',
      'terrainBlocks',
      'decalSets',
      'surfaceConditions',
      'fogs',
      'scatters',
      'worldBounds',
      'physicsBodies',
      'joints',
      'physics',
      'fonts',
      'texts',
      // A scene's placed decals, then a material's, and a material's baked decals' source (p398)
      'decals',
      'decals',
      'decalsSource',
      'characters',
      'animGraphs',
      'clipSets',
    ]);
  });
});
