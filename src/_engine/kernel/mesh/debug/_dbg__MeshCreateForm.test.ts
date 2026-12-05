import { describe, expect, it } from 'vitest';
import type { CreateFileFormDef } from '../../../debug/CreateForms';
import type { DevIndexRow } from '../../../debug/DevFilesProtocol';
import {
  buildCreateWrites,
  getAllFields,
  getCreateInitialValues,
  getSceneAdditions,
} from '../../../debug/create/_dbg__CreateFiles';
import { meshCreateForm } from './_dbg__MeshCreateForm';

const def = meshCreateForm as unknown as CreateFileFormDef;

const INDEX: DevIndexRow[] = [
  { type: 'geometry', id: 'rock', sourcePath: 'src/app/geometries/rock.geometry.json' },
  { type: 'material', id: 'stone', sourcePath: 'src/app/materials/stone.material.json' },
  { type: 'importedAsset', id: 'kit', sourcePath: 'src/app/importedAssets/kit.importedAsset.json' },
];

const ctx = { sceneId: 'forest', sceneFolder: null, index: INDEX, folder: 'src/app/', id: 'a' };

const field = (key: string) => getAllFields(def.fields).find((one) => one.key === key);

describe('the mesh’s create form (p843 D3)', () => {
  it('lists the geometry and the material the index has with "Add to scene"', () => {
    const values = getCreateInitialValues(def, { geo: 'rock', mat: 'stone' });
    expect(getSceneAdditions(def, values, ctx)).toEqual([
      { list: 'meshes', id: 'a' },
      { list: 'geometries', id: 'rock' },
      { list: 'materials', id: 'stone' },
    ]);
  });

  it('lists an imported piece’s import, and leaves out an id the index doesn’t have', () => {
    const piece = getCreateInitialValues(def, { geo: 'kit/Crate', mat: 'typed' });
    expect(getSceneAdditions(def, piece, ctx)).toEqual([
      { list: 'meshes', id: 'a' },
      { list: 'importedAssets', id: 'kit' },
    ]);
    const unknown = getCreateInitialValues(def, { geo: 'other/Crate', mat: 'stone' });
    expect(getSceneAdditions(def, unknown, ctx)).toEqual([
      { list: 'meshes', id: 'a' },
      { list: 'materials', id: 'stone' },
    ]);
  });

  it('writes a baked group as its id and a batched one as the options', () => {
    const merge = (values: Record<string, unknown>) => {
      const all = getCreateInitialValues(def, { geo: 'rock', mat: 'stone', ...values });
      const [write] = buildCreateWrites(def, all, ctx);
      return (write as { json: { props: Record<string, unknown> } }).json.props.merge;
    };
    expect(merge({})).toBeUndefined();
    expect(merge({ merge: 'AUTO' })).toBe('AUTO');
    expect(merge({ merge: 'GROUP', mergeGroup: ' rocks ' })).toBe('rocks');
    expect(merge({ merge: 'GROUP', mergeGroup: 'rocks', mergeMode: 'BATCHED' })).toEqual({
      group: 'rocks',
      mode: 'BATCHED',
    });
  });

  it('refuses an automatic group’s id and LOD in a baked group', () => {
    const groupCheck = field('mergeGroup')?.validate;
    expect(groupCheck?.('AUTO', {})).toMatch(/automatic groups/);
    expect(groupCheck?.('auto:x', {})).toMatch(/automatic groups/);
    expect(groupCheck?.('rocks', {})).toBeNull();
    const modeCheck = field('mergeMode')?.validate;
    expect(modeCheck?.('BAKED', { lod: 'AUTO', merge: 'AUTO', mergeMode: 'BAKED' })).toMatch(
      /choose Batched/
    );
    expect(modeCheck?.('BATCHED', { lod: 'AUTO', merge: 'AUTO', mergeMode: 'BATCHED' })).toBeNull();
    expect(modeCheck?.('BAKED', { lod: 'NONE', merge: 'AUTO', mergeMode: 'BAKED' })).toBeNull();
  });
});
