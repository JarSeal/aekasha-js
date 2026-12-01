import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import {
  float,
  materialColor,
  materialEmissive,
  materialNormal,
  materialRoughness,
  mix,
  normalize,
  step,
  uv,
  vec3,
  vec4,
} from 'three/tsl';
import { initEnvironment } from '../config/Config';
import { createFeatureHost } from '../init/Features';
import { createMaterial, getMaterialVariant, type MatProps } from './Material';
import { ensureMaterialDependencies, getMaterialTextureIds } from './MaterialDependencies';
import {
  type MaterialLayer,
  type MaterialLayerProps,
  registerMaterialLayer,
} from './MaterialLayers';
import { registerTslMaterial } from './MaterialTsl';
import { saveTexture } from './Texture';
import { buildShader } from '../render/testing/BuildShader';
import { loadSceneAssetsAsync } from '../scene/SceneDataLoader';

// The warning log is a stand-in
const fns = vi.hoisted(() => ({ lwarn: vi.fn(), lerror: vi.fn() }));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: fns.lwarn,
  lerror: fns.lerror,
}));

type StampValue = { amount: number };

/** What each apply saw: the material, the value and its colour socket then */
const applied: { material: THREE.NodeMaterial; value: StampValue; colorNode: unknown }[] = [];

// A layer that records its calls and sets the colour (each test's materials have their own ids)
const stampLayer: MaterialLayer<StampValue> = {
  key: 'layerTest.stamp',
  apply: (material, value) => {
    applied.push({ material, value, colorNode: material.colorNode });
    material.colorNode = float(value.amount);
  },
  dependencies: (value) => [{ type: 'texture', id: `layerTestStamp${value.amount}` }],
};

/** What the lazy layer's loads and dependencies saw, and whether its code is "loaded" */
const lazy = { loads: [] as number[], props: [] as MaterialLayerProps[], isLoaded: false };

// A layer whose code loads on demand: apply records whether the load came first
const lazyLayer: MaterialLayer<number> = {
  key: 'layerTest.lazy',
  apply: (material) => {
    material.userData.lazyLoaded = lazy.isLoaded;
  },
  dependencies: (_value, props) => {
    lazy.props.push(props);
    return [];
  },
  loadAsync: async (value) => {
    lazy.loads.push(value);
    if (value < 0) throw new Error('no code');
    await Promise.resolve();
    lazy.isLoaded = true;
  },
};

/** Props with the stamp layer's key (MatProps doesn't type a layer's) */
const withStamp = (props: MatProps, amount: number) =>
  ({ ...props, 'layerTest.stamp': { amount } }) as unknown as MatProps;

// Each socket set to what three's build reads when it's empty: the shader it builds is the one
// without the layer when the defaults are exact
const identityLayer: MaterialLayer<true> = {
  key: 'layerTest.identity',
  apply: (material) => {
    material.colorNode = material.colorNode ?? materialColor;
    material.normalNode = material.normalNode ?? materialNormal;
    material.roughnessNode = material.roughnessNode ?? materialRoughness;
    // A material without an emissive (basic) has none by default: materialEmissive would add one
    if ((material as { emissive?: THREE.Color }).emissive) {
      material.emissiveNode = material.emissiveNode ?? materialEmissive;
    }
  },
};

// A decal's shape over the sockets: a UV band stamped into the colour, the normal and the
// roughness (p396 Phase 1's probe; the real node is the decals feature's)
const bandLayer: MaterialLayer<true> = {
  key: 'layerTest.band',
  apply: (material) => {
    // three types uv() loosely (as the terrain nodes cast it)
    const u = (uv() as unknown as THREE.Node<'vec2'>).x;
    const inside = step(0.4, u).mul(step(u, 0.6));
    // vec4() as three's build reads the socket: a graph's vec3 colour gets alpha 1
    const base = vec4((material.colorNode ?? materialColor) as THREE.Node<'vec4'>);
    material.colorNode = vec4(mix(base.rgb, vec3(1, 1, 0), inside), base.a);
    const normal = (material.normalNode ?? materialNormal) as THREE.Node<'vec3'>;
    material.normalNode = normalize(mix(normal, vec3(0, 0, 1), inside));
    const roughness = (material.roughnessNode ?? materialRoughness) as THREE.Node<'float'>;
    material.roughnessNode = mix(roughness, float(0.9), inside);
  },
};

const NORMAL_TEXTURE_ID = 'layerTestNormal';
const normalTexture = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);

/** Each mesh type's params with a normal map, an emissive and a roughness where it has them */
const SHADER_TYPES = {
  BASIC: { classic: THREE.MeshBasicMaterial, params: { color: '#ff0000' } },
  LAMBERT: {
    classic: THREE.MeshLambertMaterial,
    params: { color: '#ff0000', emissive: '#101010', normalMap: NORMAL_TEXTURE_ID },
  },
  PHONG: {
    classic: THREE.MeshPhongMaterial,
    params: { color: '#ff0000', emissive: '#101010', normalMap: NORMAL_TEXTURE_ID },
  },
  STANDARD: {
    classic: THREE.MeshStandardMaterial,
    params: {
      color: '#ff0000',
      emissive: '#101010',
      roughness: 0.4,
      normalMap: NORMAL_TEXTURE_ID,
    },
  },
  PHYSICAL: {
    classic: THREE.MeshPhysicalMaterial,
    params: {
      color: '#ff0000',
      emissive: '#101010',
      roughness: 0.4,
      normalMap: NORMAL_TEXTURE_ID,
    },
  },
} as const;

/** The classic material of a type, its params' texture id as the registered texture */
const createClassic = (type: keyof typeof SHADER_TYPES) => {
  const { classic: Classic, params } = SHADER_TYPES[type];
  const resolved: Record<string, unknown> = { ...params };
  if ('normalMap' in params) resolved.normalMap = normalTexture;
  return new Classic(resolved);
};

beforeAll(() => {
  // The debug env: its warnings (a key registered again with other functions)
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  registerMaterialLayer(stampLayer);
  registerMaterialLayer(identityLayer);
  registerMaterialLayer(bandLayer);
  registerMaterialLayer(lazyLayer);
  saveTexture(normalTexture, NORMAL_TEXTURE_ID, true);
});

afterEach(() => {
  applied.length = 0;
  fns.lwarn.mockClear();
  fns.lerror.mockClear();
  lazy.loads.length = 0;
  lazy.props.length = 0;
  lazy.isLoaded = false;
});

describe('registerMaterialLayer', () => {
  test("a material without the key builds as it would, the layer's apply not called", () => {
    const plain = createMaterial({ id: 'layerTestPlain', type: 'STANDARD' });
    expect(plain).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect((plain as THREE.NodeMaterial).isNodeMaterial).toBeUndefined();

    const node = createMaterial({ id: 'layerTestNode', type: 'STANDARDNODEMATERIAL' });
    expect((node as THREE.NodeMaterial).colorNode).toBeNull();
    expect(applied).toEqual([]);
  });

  test('builds a plain mesh type with the key as its node class, from the same params', () => {
    const mat = createMaterial(
      withStamp(
        { id: 'layerTestStandard', type: 'STANDARD', params: { roughness: 0.3, color: '#ff0000' } },
        0.5
      )
    ) as THREE.MeshStandardNodeMaterial;
    expect(mat).toBeInstanceOf(THREE.MeshStandardNodeMaterial);
    // three's node class copies the classic one's flags, so the type checks still hold
    expect(mat.isMeshStandardMaterial).toBe(true);
    expect(mat.userData.type).toBe('STANDARD');
    expect(mat.roughness).toBe(0.3);
    expect(mat.color.getHexString()).toBe('ff0000');
    expect(applied).toHaveLength(1);
    expect(applied[0].material).toBe(mat);
    expect(applied[0].value).toEqual({ amount: 0.5 });
    expect(applied[0].colorNode).toBeNull();
  });

  test("applies after the TSL graph's setup and socket functions", () => {
    const fromSetup = float(1);
    const fromSocket = float(2);
    registerTslMaterial('layerTest.graph', {
      setup: (_inputs, material) => {
        material.colorNode = fromSetup;
        material.roughnessNode = fromSetup;
      },
      colorNode: () => fromSocket,
    });
    const mat = createMaterial(
      withStamp(
        {
          id: 'layerTestTsl',
          type: 'STANDARDNODEMATERIAL',
          tslMaterialId: 'layerTest.graph',
          nodes: { colorNode: {} },
        },
        0.25
      )
    ) as THREE.MeshStandardNodeMaterial;
    expect(applied).toHaveLength(1);
    expect(applied[0].colorNode).toBe(fromSocket);
    expect(mat.roughnessNode).toBe(fromSetup);
    expect(mat.colorNode).not.toBe(fromSocket);
  });

  test("a variant of a material with the key gets the layer, the base's value", () => {
    createMaterial(withStamp({ id: 'layerTestBase', type: 'STANDARD' }, 0.75));
    const variant = getMaterialVariant('layerTestBase', { params: { roughness: 0.9 } });
    expect(variant).toBeInstanceOf(THREE.MeshStandardNodeMaterial);
    expect(applied.map((call) => call.value)).toEqual([{ amount: 0.75 }, { amount: 0.75 }]);
    expect(applied[1].material).toBe(variant);
  });

  test("leaves the layer out of a type that isn't a mesh or node material, warned", () => {
    const mat = createMaterial(withStamp({ id: 'layerTestLine', type: 'LINEBASIC' }, 1));
    expect(mat).toBeInstanceOf(THREE.LineBasicMaterial);
    expect(applied).toEqual([]);
    expect(fns.lwarn).toHaveBeenCalledWith(expect.stringContaining('layerTestLine'));
  });

  test('names the textures its dependencies name to the material dependencies', () => {
    const props = withStamp({ id: 'layerTestDeps', type: 'STANDARD', params: { map: 'a' } }, 3);
    expect(getMaterialTextureIds(props)).toEqual(['a', 'layerTestStamp3']);
    expect(getMaterialTextureIds({ params: { map: 'a' } })).toEqual(['a']);
  });

  test("throws for a material's own key", () => {
    expect(() => registerMaterialLayer({ ...stampLayer, key: 'params' })).toThrow(/own keys/);
  });

  test('keeps the first functions of a key registered again, warned only for other ones', () => {
    registerMaterialLayer(stampLayer);
    expect(fns.lwarn).not.toHaveBeenCalled();
    registerMaterialLayer({ ...stampLayer, apply: () => {} });
    expect(fns.lwarn).toHaveBeenCalledWith(expect.stringContaining('layerTest.stamp'));
    createMaterial(withStamp({ id: 'layerTestFirstStays', type: 'STANDARD' }, 2));
    expect(applied).toHaveLength(1);
  });

  test("is the feature context's registerMaterialLayer", () => {
    const { ctx } = createFeatureHost({});
    const seen: unknown[] = [];
    ctx.registerMaterialLayer<number>({
      key: 'layerTest.context',
      apply: (_material, value) => void seen.push(value),
    });
    createMaterial({
      id: 'layerTestContext',
      type: 'BASIC',
      'layerTest.context': 7,
    } as unknown as MatProps);
    expect(seen).toEqual([7]);
  });
});

describe('a layer whose code loads on demand (loadAsync)', () => {
  test('ensureMaterialDependencies loads it before the material is created, and gives dependencies the props', async () => {
    const props = {
      id: 'layerTestLazy',
      type: 'BASIC',
      'layerTest.lazy': 2,
    } as unknown as MatProps;
    await expect(ensureMaterialDependencies(props)).resolves.toBe(true);
    expect(lazy.loads).toEqual([2]);
    expect(lazy.props).toEqual([props]);
    expect(createMaterial(props).userData.lazyLoaded).toBe(true);
  });

  test("a scene's asset load loads it for its materials and its meshes' inline ones", async () => {
    const mat = { id: 'layerTestLazyScene', type: 'BASIC', 'layerTest.lazy': 3 } as MatProps;
    const inline = {
      ...mat,
      id: 'layerTestLazyInline',
      'layerTest.lazy': 4,
    } as unknown as MatProps;
    const assets = await loadSceneAssetsAsync({
      materials: [mat],
      meshes: [{ props: { geo: 'box', mat: inline } }],
    });
    expect(lazy.loads).toEqual([3, 4]);
    expect(assets.materials.layerTestLazyScene.userData.lazyLoaded).toBe(true);
  });

  test('a failed load is logged, naming the layer and the material, and ensureMaterialDependencies says so', async () => {
    const props = { id: 'layerTestLazyFails', type: 'BASIC', 'layerTest.lazy': -1 } as MatProps;
    await expect(ensureMaterialDependencies(props)).resolves.toBe(false);
    expect(fns.lerror).toHaveBeenCalledWith(
      expect.stringContaining('"layerTest.lazy"'),
      expect.any(Error)
    );
  });
});

describe('the built shader', () => {
  const types = Object.keys(SHADER_TYPES) as (keyof typeof SHADER_TYPES)[];

  test("a material without a layer's key builds the shader it builds without layers", () => {
    for (const type of types) {
      const mat = createMaterial({
        id: `layerTestShaderNone${type}`,
        type,
        params: SHADER_TYPES[type].params,
      } as MatProps);
      expect(mat.constructor, type).toBe(SHADER_TYPES[type].classic);
      expect(buildShader(mat), type).toBe(buildShader(createClassic(type)));
    }
  });

  test("a plain type with a layer setting every socket to three's default builds its classic shader", () => {
    for (const type of types) {
      const mat = createMaterial({
        id: `layerTestShaderIdentity${type}`,
        type,
        params: SHADER_TYPES[type].params,
        'layerTest.identity': true,
      } as unknown as MatProps);
      expect((mat as THREE.NodeMaterial).isNodeMaterial, type).toBe(true);
      expect(buildShader(mat), type).toBe(buildShader(createClassic(type)));
    }
  });

  test("a layer wraps the TSL graph's sockets and the normal-mapped normal", () => {
    registerTslMaterial('layerTest.shaderGraph', {
      setup: (_inputs, material) => {
        material.colorNode = vec3(0.125, 0.25, 0.5);
      },
    });
    const props = {
      type: 'STANDARDNODEMATERIAL',
      tslMaterialId: 'layerTest.shaderGraph',
      params: SHADER_TYPES.STANDARD.params,
    } as const;
    const plain = buildShader(createMaterial({ ...props, id: 'layerTestShaderGraph' } as MatProps));
    const banded = buildShader(
      createMaterial({
        ...props,
        id: 'layerTestShaderGraphBand',
        'layerTest.band': true,
      } as unknown as MatProps)
    );
    expect(plain).toContain('vec3<f32>( 0.125, 0.25, 0.5 )');
    expect(banded).not.toBe(plain);
    // The colour mixed over the graph's, the normal over the normal map's, in the view space
    expect(banded).toMatch(
      /DiffuseColor = vec4<f32>\( mix\( nodeConst\d+\.xyz, vec3<f32>\( 1\.0, 1\.0, 0\.0 \)/
    );
    expect(banded).toMatch(/normalView = normalize\( mix\( normalize\( \( NORMAL_TBNViewMatrix/);
    expect(banded).toMatch(/Roughness = .*mix\( object\.nodeUniform\d+, 0\.9/);
  });
});
