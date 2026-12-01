import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { initEnvironment } from '../../kernel/config/Config';
import { createFeatureHost } from '../../kernel/init/Features';
import { createMaterial, getMaterialVariant, type MatProps } from '../../kernel/assets/Material';
import {
  ensureMaterialDependencies,
  getMaterialTextureIds,
} from '../../kernel/assets/MaterialDependencies';
import { saveTexture } from '../../kernel/assets/Texture';
import type { TextureAtlasInfo } from '../../kernel/assets/TextureAtlas';
import { buildShader } from '../../kernel/render/testing/BuildShader';
import type { MaterialDecal } from './DecalTypes';
import { decals } from './DecalsFeature';
import { getMaterialDecalLocalUv, type MaterialDecalUniforms } from './MaterialDecalLayer';

// p396 D2, Phase 4: the material decal layer through createMaterial, its shaders built by three's
// WGSLNodeBuilder in Node (buildShader)

const fns = vi.hoisted(() => ({ lwarn: vi.fn() }));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: fns.lwarn,
}));

/** A `DECAL` atlas `signs` of 512 × 256 with two cells, each slot one texel */
const saveSlot = (slot: string) => {
  const tex = saveTexture(
    new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1),
    `signs.${slot}`
  );
  tex.userData.textureAtlas = {
    id: 'signs',
    slot,
    cells: {
      stripe: { uv: [0, 0, 0.5, 1], size: [256, 256] },
      arrow: { uv: [0.5, 0, 1, 1], size: [256, 256] },
    },
    width: 512,
    height: 256,
  } as Partial<TextureAtlasInfo>;
};

const stripe: MaterialDecal = {
  source: { kind: 'ATLAS', atlas: 'signs', cell: 'stripe' },
  uv: { center: [0.5, 0.7], size: [0.3, 0.1] },
};
const arrow: MaterialDecal = {
  ...stripe,
  source: { kind: 'ATLAS', atlas: 'signs', cell: 'arrow' },
  uv: { center: [0.25, 0.25], size: [0.2, 0.2], rotation: Math.PI / 2 },
};

let nextId = 0;
/** Props of a fresh id (a registered id returns its material) */
const props = (fields: Record<string, unknown>) =>
  ({ id: `decalLayerTest${nextId++}`, type: 'STANDARD', ...fields }) as unknown as MatProps;

/** The decal's uniforms the layer kept */
const getUniforms = (material: THREE.Material, index: number) => {
  const all = material.userData.uniforms as Record<string, unknown>;
  const prefix = `decal${index}_`;
  return Object.fromEntries(
    Object.entries(all)
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, node]) => [key.slice(prefix.length), node])
  ) as MaterialDecalUniforms;
};

/** The texture bindings a WGSL declares */
const countTextureBindings = (wgsl: string) => wgsl.match(/: texture_2d<f32>;/g)?.length ?? 0;

/** A baked decal's textures, `crateBake_<output>`, each one texel */
const saveBakedOutput = (output: string) =>
  saveTexture(
    new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1),
    `crateBake_${output}`
  );

const baked: MaterialDecal = {
  source: {
    kind: 'BAKED',
    albedo: 'crateBake_albedo',
    normalRough: 'crateBake_normalRough',
    emissive: 'crateBake_emissive',
    emissiveScale: 3,
  },
  uv: { set: 1, center: [0.5, 0.5], size: [1, 1] },
};

beforeAll(() => {
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  const { ctx } = createFeatureHost({});
  decals().install(ctx);
  saveSlot('albedoAlpha');
  saveSlot('normalRough');
  for (const output of ['albedo', 'normalRough', 'emissive']) saveBakedOutput(output);
});

afterEach(() => {
  fns.lwarn.mockClear();
});

describe('getMaterialDecalLocalUv (the graph’s placement, on the CPU)', () => {
  test('maps the decal’s rect to 0..1, its centre to 0.5', () => {
    const { uv } = stripe;
    expect(getMaterialDecalLocalUv(0.5, 0.7, uv)).toEqual([0.5, 0.5]);
    const [u0, v0] = getMaterialDecalLocalUv(0.35, 0.65, uv);
    expect(u0).toBeCloseTo(0);
    expect(v0).toBeCloseTo(0);
    const [u1, v1] = getMaterialDecalLocalUv(0.65, 0.75, uv);
    expect(u1).toBeCloseTo(1);
    expect(v1).toBeCloseTo(1);
  });

  test('turns by the rotation, counter-clockwise: the decal’s u then runs along the mesh’s v', () => {
    // Turned a quarter: a step up the mesh's v is a step along the decal's u
    const [u, v] = getMaterialDecalLocalUv(0.25, 0.35, arrow.uv);
    expect(u).toBeCloseTo(1);
    expect(v).toBeCloseTo(0.5);
    const [, below] = getMaterialDecalLocalUv(0.35, 0.25, arrow.uv);
    expect(below).toBeCloseTo(0);
  });
});

// Runs before any material with decals loads the graph's chunk
describe('before the graph’s code loads', () => {
  test('a material made without ensureMaterialDependencies is built without its decals, warned', () => {
    const mat = createMaterial(props({ decals: [stripe] })) as THREE.MeshStandardNodeMaterial;
    expect(mat.isNodeMaterial).toBe(true);
    expect(mat.colorNode).toBeNull();
    expect(fns.lwarn).toHaveBeenCalledWith(
      expect.stringContaining("its decals' code isn't loaded")
    );
    // Its dependencies are the chunk's: none yet
    expect(getMaterialTextureIds(props({ decals: [stripe] }))).toEqual([]);
  });

  test('ensureMaterialDependencies loads it, then names the slots the type samples', async () => {
    const standard = props({ decals: [stripe] });
    await expect(ensureMaterialDependencies(standard)).resolves.toBe(true);
    expect(getMaterialTextureIds(standard)).toEqual(['signs.albedoAlpha', 'signs.normalRough']);
    expect(getMaterialTextureIds(props({ type: 'BASIC', decals: [stripe] }))).toEqual([
      'signs.albedoAlpha',
    ]);
    const mat = createMaterial(standard) as THREE.MeshStandardNodeMaterial;
    expect(mat.colorNode).not.toBeNull();
  });
});

describe('the decal layer', () => {
  test('without decals (or an empty list) the shader is the one without the layer', () => {
    const params = { color: '#ff0000', roughness: 0.4 };
    const plain = buildShader(createMaterial(props({ params })));
    expect(buildShader(new THREE.MeshStandardMaterial(params))).toBe(plain);
    const empty = createMaterial(props({ params, decals: [] }));
    expect(empty).toBeInstanceOf(THREE.MeshStandardNodeMaterial);
    expect(buildShader(empty)).toBe(plain);
  });

  test('keeps each decal’s placement and values as uniforms, and the slots’ textures', () => {
    const mat = createMaterial(
      props({
        decals: [
          stripe,
          { ...arrow, color: '#ff0000', opacity: 0.5, normalStrength: 2, roughness: 0.3 },
        ],
      })
    );
    const first = getUniforms(mat, 0);
    expect(first.center.value.toArray()).toEqual([0.5, 0.7]);
    expect(first.size.value.toArray()).toEqual([0.3, 0.1]);
    expect(first.rotation.value).toBe(0);
    expect(first.rect?.value.toArray()).toEqual([0, 0, 0.5, 1]);
    expect(first.opacity.value).toBe(1);
    expect(first.normalStrength.value).toBe(1);
    expect(first.color.value.getHexString()).toBe('ffffff');
    expect(first.roughness).toBeUndefined();
    expect(first.emissive).toBeUndefined();
    const second = getUniforms(mat, 1);
    expect(second.rotation.value).toBeCloseTo(Math.PI / 2);
    expect(second.rect?.value.toArray()).toEqual([0.5, 0, 1, 1]);
    expect(second.color.value.getHexString()).toBe('ff0000');
    expect(second.opacity.value).toBe(0.5);
    expect(second.normalStrength.value).toBe(2);
    expect(second.roughness?.value).toBe(0.3);
    const uniforms = mat.userData.uniforms as Record<string, THREE.TextureNode>;
    expect(uniforms['decals_signs.albedoAlpha'].isTextureNode).toBe(true);
    expect(uniforms['decals_signs.normalRough'].isTextureNode).toBe(true);
  });

  test('writes the sockets each type has: basic the colour alone, its emissive only when a decal sets one', () => {
    type Sockets = Record<'colorNode' | 'normalNode' | 'roughnessNode' | 'emissiveNode', unknown>;
    const sockets = (type: string, decal: MaterialDecal = stripe) => {
      const mat = createMaterial(props({ type, decals: [decal] })) as unknown as Sockets;
      return ['colorNode', 'normalNode', 'roughnessNode', 'emissiveNode'].filter(
        (key) => mat[key as keyof Sockets]
      );
    };
    expect(sockets('BASIC')).toEqual(['colorNode']);
    expect(sockets('BASIC', { ...stripe, emissive: '#ff8000' })).toEqual([
      'colorNode',
      'emissiveNode',
    ]);
    expect(sockets('LAMBERT')).toEqual(['colorNode', 'normalNode', 'emissiveNode']);
    expect(sockets('PHONG')).toEqual(['colorNode', 'normalNode', 'emissiveNode']);
    expect(sockets('TOON')).toEqual(['colorNode', 'normalNode', 'emissiveNode']);
    expect(sockets('MATCAP')).toEqual(['colorNode', 'normalNode']);
    expect(sockets('STANDARD')).toEqual([
      'colorNode',
      'normalNode',
      'roughnessNode',
      'emissiveNode',
    ]);
    expect(sockets('PHYSICAL')).toEqual([
      'colorNode',
      'normalNode',
      'roughnessNode',
      'emissiveNode',
    ]);
    expect(
      (createMaterial(props({ decals: [stripe] })) as THREE.MeshStandardNodeMaterial).metalnessNode
    ).not.toBeNull();
  });

  test('builds a shader on every mesh and node type, basic sampling the albedo slot alone', () => {
    // The texture bindings past the type's own (a standard material's BRDF table)
    const added = (fields: Record<string, unknown>, decalList: MaterialDecal[]) =>
      countTextureBindings(buildShader(createMaterial(props({ ...fields, decals: decalList })))) -
      countTextureBindings(buildShader(createMaterial(props(fields))));
    const types = ['BASIC', 'LAMBERT', 'PHONG', 'STANDARD', 'PHYSICAL', 'TOON', 'MATCAP', 'NORMAL'];
    for (const type of types) {
      expect(added({ type }, [stripe]), type).toBe(type === 'BASIC' ? 1 : 2);
    }
    expect(added({ type: 'STANDARDNODEMATERIAL' }, [stripe])).toBe(2);
    // Two decals of one atlas share its two bindings
    expect(added({}, [stripe, arrow])).toBe(2);
  });

  test('takes its normal through the mesh’s tangent frame into view space', () => {
    const params = { normalMap: 'signs.normalRough' };
    const set0 = buildShader(createMaterial(props({ params, decals: [stripe] })));
    // UV set 0: three's TBN, the normal map's own, built once for both
    expect(set0.match(/TBNViewMatrix = /g)).toHaveLength(1);
    expect(set0).toMatch(/normalView = normalize\( mix\( normalize\( \( NORMAL_TBNViewMatrix/);
    // Another set: the same derivative frame of that set's UV
    const geometry = new THREE.BoxGeometry();
    geometry.setAttribute('uv1', geometry.getAttribute('uv').clone());
    const decal = { ...stripe, uv: { ...stripe.uv, set: 1 } };
    const set1 = buildShader(createMaterial(props({ decals: [decal] })), geometry);
    const uv1 = set1.match(/varyings\.(nodeVarying\d+) = uv1;/)?.[1];
    expect(set1).toContain(`dpdx( ${uv1} )`);
    expect(set1).not.toMatch(/TBNViewMatrix/);
  });

  test('wraps a TSL graph’s sockets, after its setup', () => {
    const base = props({ type: 'STANDARDNODEMATERIAL', params: { roughness: 0.2 } });
    const plain = buildShader(createMaterial(base));
    const decorated = buildShader(createMaterial({ ...base, id: `${base.id}d`, decals: [stripe] }));
    expect(decorated).not.toBe(plain);
    expect(decorated).toMatch(/DiffuseColor = vec4<f32>\( mix\(/);
  });

  test('a variant has its base’s decals', () => {
    const base = createMaterial(props({ decals: [stripe] }));
    const variant = getMaterialVariant(base.userData.id as string, { params: { roughness: 1 } });
    expect(getUniforms(variant, 0).center.value.toArray()).toEqual([0.5, 0.7]);
  });

  test('leaves out a decal whose cell isn’t loaded, warned, and builds nothing for none', () => {
    const missing = { ...stripe, source: { ...stripe.source, cell: 'nope' } };
    const mat = createMaterial(props({ decals: [missing, arrow] }));
    expect(fns.lwarn).toHaveBeenCalledWith(expect.stringContaining('no cell "nope"'));
    expect(getUniforms(mat, 0).center).toBeUndefined();
    expect(getUniforms(mat, 1).center.value.toArray()).toEqual([0.25, 0.25]);
    const none = createMaterial(props({ decals: [missing] })) as THREE.MeshStandardNodeMaterial;
    expect(none.colorNode).toBeNull();
  });

  describe('a BAKED decal', () => {
    // UV set 1 in its shaders
    const geometry = new THREE.BoxGeometry();
    geometry.setAttribute('uv1', geometry.getAttribute('uv').clone());

    test('samples its textures, one binding each, and keeps its placement’s uniforms (no rect)', () => {
      const mat = createMaterial(props({ decals: [baked] }));
      const u = getUniforms(mat, 0);
      expect(u.center.value.toArray()).toEqual([0.5, 0.5]);
      expect(u.size.value.toArray()).toEqual([1, 1]);
      expect(u.rect).toBeUndefined();
      expect(u.roughness).toBeUndefined();
      expect(u.emissive).toBeUndefined();
      const uniforms = mat.userData.uniforms as Record<string, THREE.TextureNode>;
      for (const output of ['albedo', 'normalRough', 'emissive']) {
        expect(uniforms[`decals_crateBake_${output}`].isTextureNode, output).toBe(true);
      }
      const added =
        countTextureBindings(buildShader(mat, geometry)) -
        countTextureBindings(buildShader(createMaterial(props({})), geometry));
      expect(added).toBe(3);
    });

    test('writes the sockets its textures give: the emissive with one, basic its colour and glow', () => {
      type Sockets = Record<'colorNode' | 'normalNode' | 'roughnessNode' | 'emissiveNode', unknown>;
      const sockets = (type: string, decal: MaterialDecal) => {
        const mat = createMaterial(props({ type, decals: [decal] })) as unknown as Sockets;
        return ['colorNode', 'normalNode', 'roughnessNode', 'emissiveNode'].filter(
          (key) => mat[key as keyof Sockets]
        );
      };
      expect(sockets('STANDARD', baked)).toEqual([
        'colorNode',
        'normalNode',
        'roughnessNode',
        'emissiveNode',
      ]);
      expect(sockets('BASIC', baked)).toEqual(['colorNode', 'emissiveNode']);
      const albedoOnly = { ...baked, source: { kind: 'BAKED', albedo: 'crateBake_albedo' } };
      expect(sockets('BASIC', albedoOnly as MaterialDecal)).toEqual(['colorNode']);
      // Without normalRough the material's own normal and roughness are read through, uncovered
      const standard = createMaterial(props({ decals: [albedoOnly] }));
      expect(Object.keys(standard.userData.uniforms as object)).not.toContain(
        'decals_crateBake_normalRough'
      );
      // Basic samples neither normalRough nor (with no emissive socket asked) anything else
      const basic = createMaterial(props({ type: 'BASIC', decals: [albedoOnly] }));
      expect(Object.keys(basic.userData.uniforms as object)).toContain('decals_crateBake_albedo');
      expect(Object.keys(basic.userData.uniforms as object)).not.toContain(
        'decals_crateBake_normalRough'
      );
    });

    test('adds its emissive × its scale over the covered emissive, its normal through its set’s frame', () => {
      const wgsl = buildShader(createMaterial(props({ decals: [baked] })), geometry);
      const uv1 = wgsl.match(/varyings\.(nodeVarying\d+) = uv1;/)?.[1];
      expect(uv1).toBeDefined();
      expect(wgsl).toContain(`dpdx( ${uv1} )`);
      // The glow: added after the cover, scaled
      expect(wgsl).toMatch(
        /EmissiveColor = \( mix\([^;]*\+ \( \( \( \w+\.xyz \* vec3<f32>\( 3\.0 \) \)/
      );
    });

    test('leaves out a decal whose texture isn’t registered, warned (no white texel over the mesh)', () => {
      const missing = { ...baked, source: { kind: 'BAKED', albedo: 'nope_albedo' } };
      const mat = createMaterial(props({ decals: [missing as MaterialDecal, stripe] }));
      expect(fns.lwarn).toHaveBeenCalledWith(
        expect.stringContaining('its baked texture "nope_albedo" isn\'t loaded')
      );
      expect(getUniforms(mat, 0).center).toBeUndefined();
      expect(getUniforms(mat, 1).center).toBeDefined();
      fns.lwarn.mockClear();
      // A texture its sockets don't sample isn't needed: basic reads no normalRough
      const noNormal = { ...baked, source: { ...baked.source, normalRough: 'nope_nr' } };
      createMaterial(props({ type: 'BASIC', decals: [noNormal as MaterialDecal] }));
      expect(fns.lwarn).not.toHaveBeenCalled();
      createMaterial(props({ decals: [noNormal as MaterialDecal] }));
      expect(fns.lwarn).toHaveBeenCalledWith(expect.stringContaining('"nope_nr"'));
    });
  });

  test('builds the first 8, warned, and refuses a terrain material’s, warned', () => {
    const many = createMaterial(props({ decals: Array(9).fill(stripe) }));
    expect(getUniforms(many, 7).center).toBeDefined();
    expect(getUniforms(many, 8).center).toBeUndefined();
    expect(fns.lwarn).toHaveBeenCalledWith(expect.stringContaining('has 9 decals'));
    fns.lwarn.mockClear();
    const terrain = createMaterial(
      props({ userData: { terrainDefine: {} }, decals: [stripe] })
    ) as THREE.MeshStandardNodeMaterial;
    expect(terrain.colorNode).toBeNull();
    expect(fns.lwarn).toHaveBeenCalledWith(expect.stringContaining('is a terrain material'));
  });
});
