import { describe, expect, it } from 'vitest';
import { decalsSchemaPart, MaterialDecalSchema } from './DecalSchema';
import {
  getBakedDecalTextureIds,
  getMaterialDecalDependencies,
  getMaterialDecalSlots,
  isDecalMaterialType,
  MAX_MATERIAL_DECALS,
} from './MaterialDecalRefs';

const stripe = {
  source: { kind: 'ATLAS', atlas: 'signs', cell: 'stripe' },
  uv: { center: [0.5, 0.7], size: [0.3, 0.1] },
} as const;

describe('MaterialDecalSchema', () => {
  it('takes a source and a placement, the rest optional, roughness and emissive nullable', () => {
    expect(MaterialDecalSchema.safeParse(stripe).success).toBe(true);
    const full = {
      ...stripe,
      uv: { ...stripe.uv, set: 1, rotation: 0.5 },
      opacity: 0.5,
      color: { r: 255, g: 128, b: 0 },
      normalStrength: 0,
      roughness: null,
      emissive: '#ff8000',
    };
    expect(MaterialDecalSchema.parse(full)).toEqual(full);
    expect(MaterialDecalSchema.safeParse({ ...stripe, emissive: null }).success).toBe(true);
  });

  it('refuses a cell list, a size of 0, an opacity past 1, an unknown key and a missing uv', () => {
    const refused = [
      { ...stripe, source: { ...stripe.source, cell: ['stripe'] } },
      { ...stripe, uv: { ...stripe.uv, size: [0, 0.1] } },
      { ...stripe, uv: { ...stripe.uv, set: 4 } },
      { ...stripe, opacity: 1.5 },
      { ...stripe, metalness: 0 },
      { source: stripe.source },
    ];
    for (const decal of refused) expect(MaterialDecalSchema.safeParse(decal).success).toBe(false);
  });

  it('takes a TEXT source: a placed text decal’s without blend, its fontSize in UV units', () => {
    const lot = {
      ...stripe,
      source: {
        kind: 'TEXT',
        text: 'LOT 4471',
        font: 'plexSans',
        fit: 'NONE',
        fontSize: 0.05,
        outline: { width: 0.05 },
        wear: { amount: 0.5, seed: 2 },
        paint: { thickness: 0.4, roughness: 0.3 },
        stencil: null,
        emissive: { intensity: 2 },
      },
      color: '#ffcc00',
      normalStrength: 0.5,
    };
    expect(MaterialDecalSchema.parse(lot)).toEqual(lot);
    const refused = [
      // The material's colour is what it's mixed into
      { ...lot, source: { ...lot.source, blend: 'CUTOUT' } },
      { ...lot, source: { ...lot.source, cell: 'stripe' } },
      { ...lot, source: { ...lot.source, font: '' } },
    ];
    for (const decal of refused) expect(MaterialDecalSchema.safeParse(decal).success).toBe(false);
    // Its roughness and emissive are its source's
    for (const key of ['roughness', 'emissive']) {
      const result = MaterialDecalSchema.safeParse({ ...lot, [key]: null });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]).toMatchObject({ path: [key] });
      expect(result.error?.issues[0].message).toMatch(/A text decal takes no/);
    }
  });

  it('takes a BAKED source: its textures by id, no roughness or emissive of its own', () => {
    const baked = {
      source: {
        kind: 'BAKED',
        albedo: 'crate_decals_albedo',
        normalRough: 'crate_decals_normalRough',
        emissive: 'crate_decals_emissive',
        emissiveScale: 4,
      },
      uv: { set: 1, center: [0.5, 0.5], size: [1, 1] },
      opacity: 0.8,
      normalStrength: 0.5,
    };
    expect(MaterialDecalSchema.parse(baked)).toEqual(baked);
    expect(
      MaterialDecalSchema.safeParse({ ...baked, source: { kind: 'BAKED', albedo: 'a' } }).success
    ).toBe(true);
    const refused = [
      { ...baked, source: { ...baked.source, albedo: '' } },
      { ...baked, source: { kind: 'BAKED', normalRough: 'n' } },
      { ...baked, source: { ...baked.source, emissiveScale: 0 } },
      { ...baked, source: { ...baked.source, cell: 'stripe' } },
    ];
    for (const decal of refused) expect(MaterialDecalSchema.safeParse(decal).success).toBe(false);
    for (const key of ['roughness', 'emissive']) {
      const result = MaterialDecalSchema.safeParse({ ...baked, [key]: null });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]).toMatchObject({ path: [key] });
      expect(result.error?.issues[0].message).toMatch(/A baked decal takes no/);
    }
  });

  it(`is the part's material field, at most ${MAX_MATERIAL_DECALS}`, () => {
    const field = decalsSchemaPart.material.decals;
    expect(field.safeParse(Array(MAX_MATERIAL_DECALS).fill(stripe)).success).toBe(true);
    expect(field.safeParse(Array(MAX_MATERIAL_DECALS + 1).fill(stripe)).success).toBe(false);
  });

  it('keeps the decals a bake was made from in decalsSource, at most 8', () => {
    const field = decalsSchemaPart.material.decalsSource;
    expect(field.safeParse([stripe, stripe]).success).toBe(true);
    expect(field.safeParse(Array(MAX_MATERIAL_DECALS + 1).fill(stripe)).success).toBe(false);
    expect(field.safeParse([{ source: stripe.source }]).success).toBe(false);
  });
});

describe('the textures a material’s decals need', () => {
  it('takes the mesh and node material types, not the others', () => {
    for (const type of [
      'BASIC',
      'STANDARD',
      'TOON',
      'PHYSICALNODEMATERIAL',
      'MATCAPNODEMATERIAL',
    ]) {
      expect(isDecalMaterialType(type), type).toBe(true);
    }
    for (const type of ['LINEBASIC', 'DEPTH', 'SHADER', 'SPRITE', undefined]) {
      expect(isDecalMaterialType(type), String(type)).toBe(false);
    }
  });

  it('samples the albedo slot, and the normal one unless the type reads no normal', () => {
    expect(getMaterialDecalSlots('STANDARD')).toEqual(['albedoAlpha', 'normalRough']);
    expect(getMaterialDecalSlots('BASICNODEMATERIAL')).toEqual(['albedoAlpha']);
    expect(getMaterialDecalSlots('LINEBASIC')).toEqual([]);
  });

  it("names each atlas's slots once, nothing for a type that takes none or a non-list", () => {
    const ground = { ...stripe, source: { ...stripe.source, atlas: 'ground' } };
    expect(getMaterialDecalDependencies([stripe, stripe, ground], 'LAMBERT')).toEqual([
      { type: 'texture', id: 'signs.albedoAlpha' },
      { type: 'texture', id: 'signs.normalRough' },
      { type: 'texture', id: 'ground.albedoAlpha' },
      { type: 'texture', id: 'ground.normalRough' },
    ]);
    expect(getMaterialDecalDependencies([stripe], 'BASIC')).toEqual([
      { type: 'texture', id: 'signs.albedoAlpha' },
    ]);
    expect(getMaterialDecalDependencies([stripe], 'POINTS')).toEqual([]);
    // A text decal's font isn't a texture: its scene's fonts load it
    const text = { ...stripe, source: { kind: 'TEXT', text: 'A', font: 'plexSans' } };
    expect(getMaterialDecalDependencies([text], 'STANDARD')).toEqual([]);
    expect(getMaterialDecalDependencies(undefined, 'STANDARD')).toEqual([]);
  });

  it("names a baked decal's textures its type samples: no normalRough on basic", () => {
    const baked = {
      ...stripe,
      source: { kind: 'BAKED', albedo: 'b_albedo', normalRough: 'b_nr', emissive: 'b_em' },
    };
    expect(getMaterialDecalDependencies([baked, stripe], 'STANDARD')).toEqual([
      { type: 'texture', id: 'b_albedo' },
      { type: 'texture', id: 'b_nr' },
      { type: 'texture', id: 'b_em' },
      { type: 'texture', id: 'signs.albedoAlpha' },
      { type: 'texture', id: 'signs.normalRough' },
    ]);
    expect(getMaterialDecalDependencies([baked], 'BASIC')).toEqual([
      { type: 'texture', id: 'b_albedo' },
      { type: 'texture', id: 'b_em' },
    ]);
    expect(getBakedDecalTextureIds({ albedo: 'b_albedo' }, 'PHONG')).toEqual(['b_albedo']);
    expect(getBakedDecalTextureIds(baked.source as never, 'LINEBASIC')).toEqual([]);
  });
});
