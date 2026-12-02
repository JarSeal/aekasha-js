import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { saveTexture } from '../../kernel/assets/Texture';
import { initEnvironment } from '../../kernel/config/Config';
import { createFeatureHost } from '../../kernel/init/Features';
import { getInputTexture } from '../../kernel/assets/MaterialTsl';
import { ensureMaterialDependencies } from '../../kernel/assets/MaterialDependencies';
import type { MatProps } from '../../kernel/assets/Material';
import { buildShader } from '../../kernel/render/testing/BuildShader';
import { createBakeMaterial } from '../../kernel/render/TextureBaker';
import type { FontData } from '../text/Fonts';
import {
  bakeMaterialDecalsAsync,
  getBakeMaterialDecalsError,
  type BakeMaterialDecalsOpts,
} from './BakeMaterialDecals';
import { decalState } from './DecalState';
import type { MaterialDecal, MaterialTextDecalSource } from './DecalTypes';
import { decals } from './DecalsFeature';
import {
  buildMaterialDecalBakeNodes,
  getMaterialTypeDecalSockets,
  type MaterialDecalBakeNodes,
} from './MaterialDecalLayer';

// p398 D3: the decal bake's options and graph, its outputs' shaders built by three's
// WGSLNodeBuilder in Node (buildShader) on the bake's own material; the GPU render isn't run (the
// fonts and atlas are MaterialTextDecals.test.ts' stand-ins)

const fns = vi.hoisted(() => ({
  lwarn: vi.fn(),
  lerror: vi.fn(),
  fonts: new Map<string, unknown>(),
  /** Each loadFontAsync call: its font and the owner scope it ran in */
  loads: [] as { id: string; scope: string | null | undefined }[],
  getScope: undefined as undefined | (() => string | null | undefined),
}));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: fns.lwarn,
  lerror: fns.lerror,
}));
vi.mock(import('../text/Fonts'), async (importOriginal) => ({
  ...(await importOriginal()),
  getFont: ((id: string) => fns.fonts.get(id)) as never,
  loadFontAsync: ((id: string) => {
    fns.loads.push({ id, scope: fns.getScope?.() });
    const font = fns.fonts.get(id);
    return font
      ? Promise.resolve(font)
      : Promise.reject(new Error(`loadFontAsync: no data has the font "${id}".`));
  }) as never,
}));

/** A font of four glyphs (space, ?, A, B), its atlas linear filtered as a loaded one's */
const createTestFont = (id: string): FontData => {
  const codePoints = [0x20, 0x3f, 0x41, 0x42];
  const planeRects = new Float32Array(16);
  const atlasRects = new Float32Array(16);
  for (let i = 1; i < 4; i++) {
    planeRects.set([0, -0.2, 0.5, 1], i * 4);
    atlasRects.set([i / 4, 0, 0.25, 0.25], i * 4);
  }
  const atlas = new THREE.DataTexture(new Uint8Array(64 * 64 * 4), 64, 64);
  atlas.minFilter = THREE.LinearFilter;
  atlas.magFilter = THREE.LinearFilter;
  return {
    id,
    type: 'MTSDF',
    atlas,
    atlasWidth: 64,
    atlasHeight: 64,
    size: 48,
    pxRange: 8,
    metrics: {
      ascender: 0.8,
      descender: -0.2,
      lineHeight: 1.2,
      underlineY: -0.1,
      underlineThickness: 0.05,
    },
    glyphCount: 4,
    staticGlyphCount: 4,
    codePoints: new Uint32Array(codePoints),
    advances: new Float32Array([0.25, 0.5, 0.5, 0.5]),
    planeRects,
    atlasRects,
    glyphIndices: new Map(codePoints.map((codePoint, i) => [codePoint, i])),
    fallbackIndex: 1,
    kerning: new Map(),
  };
};

/** A `DECAL` atlas `signs` with one cell, each slot one texel (an `ATLAS` decal beside the text) */
const saveSlot = (slot: string) => {
  const tex = saveTexture(
    new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1),
    `signs.${slot}`
  );
  tex.userData.textureAtlas = {
    id: 'signs',
    slot,
    cells: { stripe: { uv: [0, 0, 1, 1], size: [256, 256] } },
    width: 256,
    height: 256,
  };
};

const stripe: MaterialDecal = {
  source: { kind: 'ATLAS', atlas: 'signs', cell: 'stripe' },
  uv: { center: [0.5, 0.2], size: [0.5, 0.1] },
};

/** A box with a uv1 (the editor's shapes have one) */
const createBox = () => {
  const geometry = new THREE.BoxGeometry();
  geometry.setAttribute('uv1', geometry.getAttribute('uv').clone());
  return geometry;
};

const ctx = {
  materialId: 'bakeTest',
  getTexture: (id: string) => getInputTexture(id, 'test', 'bakeTest'),
};

/** The bake graphs of decals on a material type, their layer's code and fonts loaded first */
const buildBakeNodes = async (list: MaterialDecal[], type = 'STANDARD', bakeSet = 0) => {
  await ensureMaterialDependencies({ id: 'bakeTest', type, decals: list } as MatProps);
  const owner = new THREE.Material();
  const nodes = buildMaterialDecalBakeNodes(
    owner,
    list,
    ctx,
    getMaterialTypeDecalSockets(type, list),
    bakeSet
  );
  return { owner, nodes };
};

/** An output's fragment shader, drawn as the bake draws it: the mesh at its UVs in `set` */
const buildOutputShader = (node: THREE.Node, set = 0) =>
  buildShader(createBakeMaterial('bakeTest', node, set), createBox());

const opts = (fields: Partial<BakeMaterialDecalsOpts> = {}): BakeMaterialDecalsOpts => ({
  id: 'crateBake',
  decals: [stripe],
  geometry: createBox(),
  ...fields,
});

beforeAll(() => {
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  decals().install(createFeatureHost({}).ctx);
  saveSlot('albedoAlpha');
  saveSlot('normalRough');
  fns.fonts.set('testSans', createTestFont('testSans'));
  decalState.sourceLoaders.set('TEXT', () => Promise.resolve());
});

afterEach(() => {
  fns.lwarn.mockClear();
});

describe('getBakeMaterialDecalsError', () => {
  test('takes 1 to 8 decals on a decal material type, in UV sets the geometry has', () => {
    expect(getBakeMaterialDecalsError(opts())).toBeNull();
    expect(getBakeMaterialDecalsError(opts({ uvSet: 1, type: 'BASICNODEMATERIAL' }))).toBeNull();
    const refused: [Partial<BakeMaterialDecalsOpts>, RegExp][] = [
      [{ id: '' }, /needs an id/],
      [{ decals: [] }, /has 0 decals; it bakes 1 to 8/],
      [{ decals: Array(9).fill(stripe) }, /has 9 decals/],
      [{ type: 'LINEBASIC' }, /a LINEBASIC material takes no decals/],
      [{ uvSet: 4 }, /UV set 4; it takes 0 to 3/],
      [{ uvSet: 2 }, /no uv2 attribute/],
      [{ decals: [{ ...stripe, uv: { ...stripe.uv, set: 3 } }] }, /no uv3 attribute/],
      [
        {
          decals: [
            { source: { kind: 'BAKED', albedo: 'a' }, uv: { center: [0.5, 0.5], size: [1, 1] } },
          ],
        },
        /can't be baked again: bake the decals it was baked from/,
      ],
    ];
    for (const [fields, message] of refused) {
      expect(getBakeMaterialDecalsError(opts(fields)), String(message)).toMatch(message);
    }
  });
});

describe('bakeMaterialDecalsAsync', () => {
  test('throws without decals(), for options it refuses, and (in Node) at the renderer', async () => {
    decalState.isInstalled = false;
    await expect(bakeMaterialDecalsAsync(opts())).rejects.toThrow(/decals feature isn't installed/);
    decalState.isInstalled = true;
    await expect(bakeMaterialDecalsAsync(opts({ uvSet: 2 }))).rejects.toThrow(
      /bakeMaterialDecalsAsync: the geometry of "crateBake" has no uv2 attribute/
    );
    // The graph is built, then the bake asks for the renderer: none before InitEngine
    await expect(bakeMaterialDecalsAsync(opts())).rejects.toThrow(/the renderer isn't initialized/);
  });
});

describe('the bake’s graph (buildMaterialDecalBakeNodes)', () => {
  const outputs = (nodes: MaterialDecalBakeNodes | null) =>
    Object.keys(nodes ?? {}).filter((key) => nodes?.[key as keyof MaterialDecalBakeNodes]);

  test('writes the outputs the type reads: basic the albedo, the others normalRough, emissive only when a decal emits', async () => {
    expect(outputs((await buildBakeNodes([stripe], 'BASIC')).nodes)).toEqual(['albedo']);
    expect(outputs((await buildBakeNodes([stripe], 'LAMBERT')).nodes)).toEqual([
      'albedo',
      'normalRough',
    ]);
    expect(outputs((await buildBakeNodes([stripe])).nodes)).toEqual(['albedo', 'normalRough']);
    const glowing = { ...stripe, emissive: '#ff8000' };
    expect(outputs((await buildBakeNodes([glowing, stripe])).nodes)).toEqual([
      'albedo',
      'normalRough',
      'emissive',
    ]);
    expect(getMaterialTypeDecalSockets('PHYSICALNODEMATERIAL', [stripe])).toEqual({
      normal: true,
      surface: true,
      emissive: false,
    });
  });

  test('keeps its uniforms on the owner, and builds shaders laid out in the bake’s set', async () => {
    const { owner, nodes } = await buildBakeNodes(
      [stripe, { ...stripe, opacity: 0.5 }],
      'STANDARD',
      1
    );
    const uniforms = owner.userData.uniforms as Record<string, { value: unknown }>;
    expect(uniforms.decal1_opacity.value).toBe(0.5);
    expect(uniforms['decals_signs.albedoAlpha']).toBeDefined();
    const albedo = buildOutputShader(nodes!.albedo, 1);
    // The vertex at its uv1: the bake's set
    expect(albedo).toMatch(/uv1\.x \* 2\.0/);
    // Premultiplied: the sums as they are, not over the coverage
    expect(albedo.slice(albedo.lastIndexOf('fn main('))).not.toMatch(/ \/ max\(/);
  });

  test('a decal in the bake’s set keeps its tangent normal; another goes through both frames', async () => {
    const same = (await buildBakeNodes([stripe], 'STANDARD', 0)).nodes!;
    expect(buildOutputShader(same.normalRough!, 0)).not.toMatch(/transpose\(/);
    const other = (await buildBakeNodes([stripe], 'STANDARD', 1)).nodes!;
    expect(buildOutputShader(other.normalRough!, 1)).toMatch(/transpose\(/);
  });

  test('bakes a text decal: its grid store goes with the owner', async () => {
    const text: MaterialDecal = {
      source: {
        kind: 'TEXT',
        text: 'AB',
        font: 'testSans',
        paint: { thickness: 0.4 },
      } as MaterialTextDecalSource,
      uv: { center: [0.5, 0.5], size: [0.8, 0.4] },
    };
    const { owner, nodes } = await buildBakeNodes([text, stripe]);
    expect(outputs(nodes)).toEqual(['albedo', 'normalRough']);
    expect(
      (owner.userData.uniforms as Record<string, unknown>)['decals_font:testSans']
    ).toBeDefined();
    expect(buildOutputShader(nodes!.normalRough!)).toContain('decal0Distance');
    expect((owner.userData.uniforms as Record<string, unknown>).decal0_row0).toBeDefined();
    // Its grid store's float texture is disposed with the owner
    const dispose = vi.spyOn(THREE.Texture.prototype, 'dispose');
    owner.dispose();
    const disposed = dispose.mock.contexts as THREE.Texture[];
    expect(disposed.some((tex) => tex.type === THREE.FloatType)).toBe(true);
    dispose.mockRestore();
  });

  test('is null when no decal builds, each warned', async () => {
    const missing = { ...stripe, source: { ...stripe.source, cell: 'nope' } } as MaterialDecal;
    expect((await buildBakeNodes([missing])).nodes).toBeNull();
    expect(fns.lwarn).toHaveBeenCalledWith(expect.stringContaining('The decal bake "bakeTest"'));
  });
});
