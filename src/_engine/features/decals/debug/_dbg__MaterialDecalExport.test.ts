import { describe, expect, it } from 'vitest';
import { createMaterialAssetSchema } from '../../../schemas/MaterialSchema';
import { TextureAssetSchema } from '../../../schemas/TextureSchema';
import { decalsSchemaPart } from '../DecalSchema';
import {
  planDecalBakeExport,
  prepareBakedPixels,
  type DecalExportInput,
  type DecalExportPlan,
} from './_dbg__MaterialDecalExport';

// p398 D3: the decal bake's export, its plan and pixels (the readback and the commit are the
// browser check's)

const MaterialSchema = createMaterialAssetSchema([decalsSchemaPart]);

const stripe = {
  source: { kind: 'ATLAS', atlas: 'signs', cell: 'stripe' },
  uv: { center: [0.5, 0.7], size: [0.3, 0.1] },
};
const arrow = { ...stripe, source: { ...stripe.source, cell: 'arrow' } };

const file = {
  $schema: '../../../../.schemas/material.schema.json',
  id: 'crate',
  type: 'STANDARD',
  debugData: { name: 'Crate' },
  params: { color: '#7d5c3a' },
  decals: [stripe],
  __saveData: {
    showcase: [{ decals: [arrow], params: { roughness: 0.4 } }, { decals: [stripe] }],
    other: [{ params: { roughness: 0.9 } }],
  },
};

const input = (fields: Partial<DecalExportInput> = {}): DecalExportInput => ({
  materialId: 'crate',
  sourcePath: 'src/app/scenes/showcase/crate.material.json',
  file,
  resolved: {
    ...file,
    decals: [arrow],
    params: { color: '#7d5c3a', roughness: 0.4 },
    __sourcePath: 'src/app/scenes/showcase/crate.material.json',
  },
  sceneId: 'showcase',
  target: 'REPLACE',
  outputs: ['albedo', 'normalRough'],
  uvSet: 1,
  decalsSource: [arrow],
  ...fields,
});

const plan = (fields: Partial<DecalExportInput> = {}) => {
  const result = planDecalBakeExport(input(fields));
  if (typeof result === 'string') throw new Error(result);
  return result;
};

/** Each texture JSON and the material through the gather's schemas */
const expectValid = (result: DecalExportPlan) => {
  for (const { json } of result.textures) {
    expect(TextureAssetSchema.safeParse(json).error?.issues ?? []).toEqual([]);
  }
  expect(MaterialSchema.safeParse(result.materialJson).error?.issues ?? []).toEqual([]);
};

describe('planDecalBakeExport', () => {
  it('REPLACE: textures beside the material, its decals the baked one, its source kept', () => {
    const result = plan();
    expect(result.materialPath).toBe('src/app/scenes/showcase/crate.material.json');
    expect(result.isNewMaterial).toBe(false);
    expect(result.textures.map((t) => [t.id, t.pngPath, t.jsonPath])).toEqual([
      [
        'crate_decals_albedo',
        'src/app/scenes/showcase/textures/crate_decals_albedo.png',
        'src/app/scenes/showcase/textures/crate_decals_albedo.texture.json',
      ],
      [
        'crate_decals_normalRough',
        'src/app/scenes/showcase/textures/crate_decals_normalRough.png',
        'src/app/scenes/showcase/textures/crate_decals_normalRough.texture.json',
      ],
    ]);
    const [albedo, normalRough] = result.textures;
    expect(albedo.json).toMatchObject({
      $schema: '../../../../../.schemas/texture.schema.json',
      fileName: './crate_decals_albedo.png',
      texOpts: { wrapS: 'CLAMP_TO_EDGE', wrapT: 'CLAMP_TO_EDGE', colorSpace: 'srgb' },
      optimize: { slot: 'baseColor' },
    });
    expect(normalRough.json.texOpts as object).not.toHaveProperty('colorSpace');
    expect(normalRough.json.optimize).toEqual({
      slot: 'data',
      textures: { data: { codec: 'uastc', rdo: 0 } },
    });
    const decal = {
      source: {
        kind: 'BAKED',
        albedo: 'crate_decals_albedo',
        normalRough: 'crate_decals_normalRough',
      },
      uv: { set: 1, center: [0.5, 0.5], size: [1, 1] },
    };
    expect(result.decal).toEqual(decal);
    expect(result.materialJson.decals).toEqual([decal]);
    expect(result.materialJson.decalsSource).toEqual([arrow]);
    expectValid(result);
  });

  it('drops the scene’s latest entry’s decals (what was baked), keeps the rest and the history', () => {
    const saveData = plan().materialJson.__saveData as typeof file.__saveData;
    expect(saveData.showcase[0]).toEqual({ params: { roughness: 0.4 } });
    expect(saveData.showcase[1]).toEqual({ decals: [stripe] });
    expect(saveData.other).toEqual(file.__saveData.other);
    // The file read isn't changed
    expect(file.__saveData.showcase[0].decals).toEqual([arrow]);
  });

  it('refuses when another scene’s latest entry sets the decals', () => {
    const withOther = {
      ...file,
      __saveData: { ...file.__saveData, other: [{ decals: [stripe] }] },
    };
    expect(planDecalBakeExport(input({ file: withOther }))).toMatch(
      /The scene "other"'s save entry sets this material's decals/
    );
    // Without a current scene, the showcase entry is another scene's too
    expect(planDecalBakeExport(input({ sceneId: null }))).toMatch(/The scene "showcase"/);
  });

  it('names the emissive and its scale, the set left out for uv', () => {
    const result = plan({
      outputs: ['albedo', 'normalRough', 'emissive'],
      emissiveScale: 3.25,
      uvSet: 0,
    });
    expect(result.decal.source).toMatchObject({
      emissive: 'crate_decals_emissive',
      emissiveScale: 3.25,
    });
    expect(result.decal.uv).toEqual({ center: [0.5, 0.5], size: [1, 1] });
    expect(result.textures[2].json).toMatchObject({
      texOpts: { colorSpace: 'srgb' },
      optimize: { slot: 'emissive' },
    });
    expect(
      plan({ outputs: ['albedo', 'emissive'], emissiveScale: 1 }).decal.source
    ).not.toHaveProperty('emissiveScale');
    expectValid(result);
  });

  it('NEW: <id>Baked beside it, from the scene’s material, without its entries', () => {
    const result = plan({ target: 'NEW', dir: 'src/app/textures/' });
    expect(result.isNewMaterial).toBe(true);
    expect(result.materialId).toBe('crateBaked');
    expect(result.materialPath).toBe('src/app/scenes/showcase/crateBaked.material.json');
    expect(result.textures[0].pngPath).toBe('src/app/textures/crateBaked_decals_albedo.png');
    expect(result.textures[0].json.$schema).toBe('../../../.schemas/texture.schema.json');
    const json = result.materialJson;
    expect(json).toMatchObject({
      $schema: '../../../../.schemas/material.schema.json',
      id: 'crateBaked',
      type: 'STANDARD',
      params: { color: '#7d5c3a', roughness: 0.4 },
      decalsSource: [arrow],
    });
    expect((json.debugData as { name: string }).name).toBe('Crate (baked decals)');
    expect(json).not.toHaveProperty('__saveData');
    expect(json).not.toHaveProperty('__sourcePath');
    expectValid(result);
  });

  it('refuses a TSL material as NEW and a folder outside src/app/ and src/toolkit/', () => {
    const tsl = input({ target: 'NEW' });
    tsl.resolved = { ...tsl.resolved, tslFile: './crate.tsl.ts' };
    expect(planDecalBakeExport(tsl)).toMatch(/A TSL material can’t be copied/);
    for (const dir of ['src/_engine/x', 'src/app/../_engine', 'public', 'src/app/.hidden']) {
      expect(planDecalBakeExport(input({ dir })), dir).toMatch(
        /isn't inside src\/app\/ or src\/toolkit\//
      );
    }
  });
});

describe('prepareBakedPixels', () => {
  it('copies bytes and pads round the covered texels', () => {
    const bytes = new Uint8Array(3 * 4);
    bytes.set([10, 20, 30, 128], 4);
    const coverage = {
      width: 3,
      height: 1,
      counts: new Uint8Array([0, 1, 0]),
      covered: 1,
      overlapped: 0,
      outsideTriangles: 0,
    };
    const { data, emissiveScale } = prepareBakedPixels(
      { type: 'UNSIGNED_BYTE', width: 3, height: 1, bytes },
      coverage,
      1
    );
    expect([...data]).toEqual([10, 20, 30, 128, 10, 20, 30, 128, 10, 20, 30, 128]);
    expect(emissiveScale).toBe(1);
    // The read bytes aren't changed
    expect(bytes[0]).toBe(0);
  });

  it('scales floats over 1 by their brightest (rounded up) and sRGB-encodes them, A 1', () => {
    const floats = new Float32Array([2.5, 1.25, 0, 0.3, 0.0025, 0, 0, 0]);
    const { data, emissiveScale } = prepareBakedPixels(
      { type: 'HALF_FLOAT', width: 2, height: 1, floats },
      null
    );
    expect(emissiveScale).toBe(2.5);
    // 1, 0.5 and 0 of the scale, encoded
    expect([...data.slice(0, 4)]).toEqual([255, 188, 0, 255]);
    // 0.0025 ÷ 2.5 = 0.001: sRGB's linear toe, × 12.92
    expect(data[4]).toBe(3);
    const dim = prepareBakedPixels(
      { type: 'HALF_FLOAT', width: 1, height: 1, floats: new Float32Array([0.5, 0, 0, 0]) },
      null
    );
    expect(dim.emissiveScale).toBe(1);
    expect(dim.data[0]).toBe(188);
  });
});
