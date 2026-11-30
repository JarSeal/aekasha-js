import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { float } from 'three/tsl';
import { initEnvironment } from '../config/Config';
import { createFeatureHost } from '../init/Features';
import { createMaterial, getMaterialVariant, type MatProps } from './Material';
import { getMaterialTextureIds } from './MaterialDependencies';
import { type MaterialLayer, registerMaterialLayer } from './MaterialLayers';
import { registerTslMaterial } from './MaterialTsl';

// The warning log is a stand-in
const fns = vi.hoisted(() => ({ lwarn: vi.fn() }));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: fns.lwarn,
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

/** Props with the stamp layer's key (MatProps doesn't type a layer's) */
const withStamp = (props: MatProps, amount: number) =>
  ({ ...props, 'layerTest.stamp': { amount } }) as unknown as MatProps;

beforeAll(() => {
  // The debug env: its warnings (a key registered again with other functions)
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  registerMaterialLayer(stampLayer);
});

afterEach(() => {
  applied.length = 0;
  fns.lwarn.mockClear();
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
