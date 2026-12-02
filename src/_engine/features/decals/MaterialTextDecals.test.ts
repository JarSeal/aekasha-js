import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { getAssetOwnerScope, runInAssetOwnerScope } from '../../kernel/assets/AssetOwners';
import { createMaterial, type MatProps } from '../../kernel/assets/Material';
import { ensureMaterialDependencies } from '../../kernel/assets/MaterialDependencies';
import { saveTexture } from '../../kernel/assets/Texture';
import { initEnvironment } from '../../kernel/config/Config';
import { createFeatureHost } from '../../kernel/init/Features';
import { buildShader } from '../../kernel/render/testing/BuildShader';
import type { FontData } from '../text/Fonts';
import { decalState } from './DecalState';
import type { MaterialDecal, MaterialTextDecalSource } from './DecalTypes';
import { decals } from './DecalsFeature';
import { prepareMaterialTextDecalUpdate } from './MaterialTextDecalUpdates';
import { TEXT_DECAL_GRID_WIDTH } from './TextDecalGrid';
import { TEXT_DECAL_EFFECT_BITS, getTextDecalRowLayout } from './TextDecalRow';

// p397 Phase 4: a material's text decals through createMaterial, their shaders built by three's
// WGSLNodeBuilder in Node (buildShader); the fonts the test's own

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

const text = (fields: Partial<MaterialTextDecalSource> = {}): MaterialDecal => ({
  source: { kind: 'TEXT', text: 'AB', font: 'testSans', ...fields },
  uv: { center: [0.5, 0.5], size: [0.8, 0.4] },
});
const stripe: MaterialDecal = {
  source: { kind: 'ATLAS', atlas: 'signs', cell: 'stripe' },
  uv: { center: [0.5, 0.2], size: [0.5, 0.1] },
};

let nextId = 0;
const props = (fields: Record<string, unknown>) =>
  ({ id: `textDecalLayerTest${nextId++}`, type: 'STANDARD', ...fields }) as unknown as MatProps;

/** A material made as a scene load makes it: its layers' code and fonts first */
const createLoadedMaterial = async (fields: Record<string, unknown>) => {
  const matProps = props(fields);
  await ensureMaterialDependencies(matProps);
  return createMaterial(matProps) as THREE.MeshStandardNodeMaterial;
};

const getUniform = (material: THREE.Material, key: string) =>
  (material.userData.uniforms as Record<string, unknown>)[key] as
    | { value: THREE.Vector4 | THREE.Texture }
    | undefined;

/** A material's fragment `main` (its shader built on a box) */
const getMain = (material: THREE.Material) => {
  const wgsl = buildShader(material, new THREE.BoxGeometry());
  return wgsl.slice(wgsl.lastIndexOf('fn main('));
};

/** Every derivative of `main` after its last level-0 sample (the grid's), at its top level */
const expectDerivativesAfterSamples = (main: string) => {
  const lastSample = main.lastIndexOf('textureSampleLevel(');
  expect(lastSample).toBeGreaterThan(0);
  const derivatives = [...main.matchAll(/dpdx\(|dpdy\(|fwidth\(/g)].map((match) => match.index);
  expect(derivatives.length).toBeGreaterThan(0);
  for (const at of derivatives) {
    expect(at).toBeGreaterThan(lastSample);
    const before = main.slice(0, at);
    expect(before.split('{').length - before.split('}').length).toBe(1);
  }
  return derivatives.length;
};

const warnings = () => fns.lwarn.mock.calls.map((call) => String(call[0]));

beforeAll(() => {
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  decals().install(createFeatureHost({}).ctx);
  saveSlot('albedoAlpha');
  saveSlot('normalRough');
  fns.fonts.set('testSans', createTestFont('testSans'));
  fns.fonts.set('testSerif', createTestFont('testSerif'));
  fns.getScope = getAssetOwnerScope;
});

afterEach(() => {
  fns.lwarn.mockClear();
  fns.lerror.mockClear();
  fns.loads.length = 0;
  decalState.sourceLoaders.delete('TEXT');
});

/** As `decals()` does when `text()` is installed before it */
const installText = () => decalState.sourceLoaders.set('TEXT', () => Promise.resolve());

// Runs first: the text decals' chunk isn't loaded before
describe('without the text() feature', () => {
  test('loads no font and leaves the text decal out, warned, the atlas decal built', async () => {
    const mat = await createLoadedMaterial({ decals: [text(), stripe] });
    expect(fns.loads).toEqual([]);
    expect(mat.colorNode).not.toBeNull();
    expect(warnings().join('\n')).toMatch(
      /decal 0: its text decal's code isn't loaded \(the text\(\) feature/
    );
    expect(getUniform(mat, 'decal1_center')).toBeDefined();
    expect(getUniform(mat, 'decal0_center')).toBeUndefined();
  });
});

describe('the load', () => {
  test('loads the chunk and each font once, in the owner scope the load started in', async () => {
    installText();
    const matProps = props({
      decals: [text(), text({ text: 'BA' }), text({ font: 'testSerif' }), stripe],
    });
    await runInAssetOwnerScope('sceneA', () => ensureMaterialDependencies(matProps));
    expect(fns.loads).toEqual([
      { id: 'testSans', scope: 'sceneA' },
      { id: 'testSerif', scope: 'sceneA' },
    ]);
  });

  test('a font that doesn’t load is logged, and its decal left out when the material is made', async () => {
    installText();
    const mat = await createLoadedMaterial({ decals: [text({ font: 'missing' })] });
    expect(fns.lerror).toHaveBeenCalledWith(
      expect.stringContaining('no data has the font "missing"')
    );
    expect(warnings().join('\n')).toMatch(/its font "missing" isn't loaded/);
    expect(mat.colorNode).toBeNull();
  });
});

describe('a material’s text decal', () => {
  test('keeps its placement and row as uniforms, its font’s atlas, and its grid', async () => {
    installText();
    const mat = await createLoadedMaterial({
      decals: [
        {
          ...text({ color: '#ff0000', outline: { width: 0.05, color: '#0000ff' } }),
          uv: { center: [0.4, 0.6], size: [0.8, 0.4], rotation: 0.5 },
          color: '#00ff00',
        },
      ],
    });
    expect(warnings()).toEqual([]);
    expect(mat.colorNode).not.toBeNull();
    expect((getUniform(mat, 'decal0_center')?.value as unknown as THREE.Vector2).toArray()).toEqual(
      [0.4, 0.6]
    );
    expect(getUniform(mat, 'decal0_rect')).toBeUndefined();
    // Its row: the fill and outline width, the outline and roughness, the grid, the scale
    const row = [0, 1, 2, 3].map(
      (k) => (getUniform(mat, `decal0_row${k}`)?.value as THREE.Vector4).toArray() as number[]
    );
    expect(row[0].slice(0, 3)).toEqual([1, 0, 0]);
    expect(row[0][3]).toBeCloseTo((0.05 * 48) / 8);
    expect(row[1]).toEqual([0, 0, 1, Math.fround(0.6)]);
    // Two glyphs from the store's start, then its cells
    expect(row[2].slice(0, 2)).toEqual([0, 4]);
    expect(row[2][2] * row[2][3]).toBeGreaterThan(0);
    expect(row[3][2]).toBe(0);
    expect(getUniform(mat, 'decal0_row4')).toBeUndefined();
    // The font's atlas node: what a release finds
    expect(getUniform(mat, 'decals_font:testSans')?.value).toBe(
      (fns.fonts.get('testSans') as FontData).atlas
    );
    // The paint's roughness and metalness over a standard material's
    expect(mat.roughnessNode).not.toBeNull();
    expect(mat.metalnessNode).not.toBeNull();
  });

  test('looks its glyphs up in its grid inside its rect, the derivatives after, at main’s top level', async () => {
    installText();
    const mat = await createLoadedMaterial({ decals: [text()] });
    const main = getMain(mat);
    // The grid's reads and the glyphs' level-0 samples, inside the rect's branch
    expect(main).toMatch(/textureLoad\(/);
    expectDerivativesAfterSamples(main);
  });

  test('shares the store and the font’s atlas between decals, each its own span', async () => {
    installText();
    const mat = await createLoadedMaterial({
      type: 'BASIC',
      decals: [text(), stripe, text({ text: 'BAB' })],
    });
    expect(warnings()).toEqual([]);
    const first = (getUniform(mat, 'decal0_row2')?.value as THREE.Vector4).x;
    const second = (getUniform(mat, 'decal2_row2')?.value as THREE.Vector4).x;
    expect(first).toBe(0);
    expect(second).toBeGreaterThan(0);
    const wgsl = buildShader(mat, new THREE.BoxGeometry());
    // The atlas, the grid store and the stripe's albedo slot; basic: no normal or roughness slot
    expect(wgsl.match(/: texture_2d<f32>;/g)).toHaveLength(3);
    expect(mat.roughnessNode).toBeFalsy();
  });

  test('its row has its effects’ texels', async () => {
    installText();
    const mat = await createLoadedMaterial({
      decals: [text({ wear: { amount: 0.5 }, emissive: { intensity: 2 } })],
    });
    const layout = getTextDecalRowLayout(
      TEXT_DECAL_EFFECT_BITS.wear | TEXT_DECAL_EFFECT_BITS.emissive
    );
    expect(getUniform(mat, `decal0_row${layout.texels - 1}`)).toBeDefined();
    expect(getUniform(mat, `decal0_row${layout.texels}`)).toBeUndefined();
    const wear = (getUniform(mat, `decal0_row${layout.wear}`)?.value as THREE.Vector4).toArray();
    expect(wear).toEqual([0.5, 6, Math.fround(0.6), 0]);
    // The box in em: its rect over the text's size (CONTAIN: the height's), the bevel's none
    const box = (getUniform(mat, `decal0_row${layout.box}`)?.value as THREE.Vector4).toArray();
    expect(box[2]).toBe(0);
    expect(box[1]).toBeCloseTo(1);
    expect(box[0]).toBeCloseTo(2);
  });

  test('builds each effect’s part only for a decal with it', async () => {
    installText();
    const plain = await createLoadedMaterial({ decals: [text()] });
    const plainMain = getMain(plain);
    // (A standard material's normal and emissive sockets are written back whatever its decals)
    expect(plainMain).not.toMatch(/aekTextDecalNoise|fract\(/);
    // A basic material has no emissive: a plain text writes none
    const basicPlain = await createLoadedMaterial({ type: 'BASIC', decals: [text()] });
    expect(basicPlain.emissiveNode).toBeFalsy();
    // Wear: the noise over the box's em
    expect(getMain(await createLoadedMaterial({ decals: [text({ wear: {} })] }))).toMatch(
      /aekTextDecalNoise/
    );
    // Stencil: the gaps across the box, no noise
    const cut = getMain(await createLoadedMaterial({ decals: [text({ stencil: {} })] }));
    expect(cut).toMatch(/fract\(/);
    expect(cut).not.toMatch(/aekTextDecalNoise/);
    // Emissive: the glow on a material without an emissive of its own, and on a basic one
    const glowing = await createLoadedMaterial({ decals: [text({ emissive: { intensity: 3 } })] });
    expect(glowing.emissiveNode).not.toBeNull();
    const basicGlow = await createLoadedMaterial({
      type: 'BASIC',
      decals: [text({ emissive: {} })],
    });
    expect(basicGlow.emissiveNode).not.toBeNull();
    // Thickness: the bevel's normal, not on a basic material (it reads no normal)
    const thick = await createLoadedMaterial({ decals: [text({ paint: { thickness: 0.5 } })] });
    expect(thick.normalNode).not.toBeNull();
    const plainCount = expectDerivativesAfterSamples(plainMain);
    expect(expectDerivativesAfterSamples(getMain(thick))).toBeGreaterThan(plainCount);
    const basicThick = await createLoadedMaterial({
      type: 'BASIC',
      decals: [text({ paint: { thickness: 0.5 } })],
    });
    expect(basicThick.normalNode).toBeFalsy();
    expect(warnings()).toEqual([]);
  });

  test('with every effect and on a second UV set, every derivative after the grid’s samples', async () => {
    installText();
    const mat = await createLoadedMaterial({
      decals: [
        {
          ...text({
            wear: { seed: 4 },
            paint: { thickness: 0.8, metalness: 0.2 },
            stencil: { offset: 0.3 },
            emissive: { color: '#ffaa00' },
          }),
          uv: { set: 1, center: [0.5, 0.5], size: [0.6, 0.3], rotation: 0.4 },
          normalStrength: 0.5,
        },
      ],
    });
    const geometry = new THREE.BoxGeometry();
    geometry.setAttribute('uv1', geometry.getAttribute('uv').clone());
    const wgsl = buildShader(mat, geometry);
    expectDerivativesAfterSamples(wgsl.slice(wgsl.lastIndexOf('fn main(')));
    expect(mat.normalNode).not.toBeNull();
    expect(mat.emissiveNode).not.toBeNull();
  });

  test('its grid store goes with the material', async () => {
    installText();
    const mat = await createLoadedMaterial({ decals: [text()] });
    const dispose = vi.spyOn(THREE.Texture.prototype, 'dispose');
    try {
      mat.dispose();
      const grids = dispose.mock.contexts.filter(
        (texture) => (texture as THREE.Texture).name === 'textDecalGrid'
      );
      expect(grids).toHaveLength(1);
      expect((grids[0] as THREE.DataTexture).image.width).toBe(TEXT_DECAL_GRID_WIDTH);
    } finally {
      dispose.mockRestore();
    }
  });

  test('is left out, warned, for values that don’t check or a text without glyphs', async () => {
    installText();
    const mat = await createLoadedMaterial({
      decals: [
        text({ stencil: { width: 0.6, spacing: 0.5 } }),
        text({ text: '' }),
        text({ fit: 'NONE', fontSize: 0.01, text: 'A' }),
      ],
    });
    const all = warnings().join('\n');
    expect(all).toMatch(/decal 0: a text decal's stencil gap of 0.6 em isn't narrower .* left out/);
    expect(all).toMatch(/decal 1: its text "" has no glyph in its rect/);
    // A small text is drawn: it's inside its rect
    expect(getUniform(mat, 'decal2_row0')).toBeDefined();
    expect(mat.colorNode).not.toBeNull();
  });
});

// p398 Phase 2: the material editor's in-place change of a text decal
describe('a material’s text decal changed in place', () => {
  const row = (material: THREE.Material, index: number, k: number) =>
    (getUniform(material, `decal${index}_row${k}`)?.value as THREE.Vector4).toArray() as number[];

  test('writes its row and grid only when the prepared write runs', async () => {
    installText();
    const mat = await createLoadedMaterial({ decals: [stripe, text({ color: '#ff0000' })] });
    const update = prepareMaterialTextDecalUpdate(mat, 1, text({ color: '#00ff00', text: 'BAB' }));
    expect(update).toBeTypeOf('function');
    expect(row(mat, 1, 0).slice(0, 3)).toEqual([1, 0, 0]);
    const glyphsBefore = row(mat, 1, 2)[1];
    update?.();
    expect(row(mat, 1, 0).slice(0, 3)).toEqual([0, 1, 0]);
    // Its grid's cells start past three glyphs now (2 texels each)
    expect(row(mat, 1, 2)[1] - row(mat, 1, 2)[0]).toBe(6);
    expect(glyphsBefore).toBe(4);
    expect(warnings()).toEqual([]);
  });

  test('lays its text out again in a new size', async () => {
    installText();
    const decal = text({ wear: { amount: 0.5 } });
    const mat = await createLoadedMaterial({ decals: [decal] });
    const { box } = getTextDecalRowLayout(TEXT_DECAL_EFFECT_BITS.wear);
    expect(row(mat, 0, box)[0]).toBeCloseTo(2);
    // Half as high: CONTAIN fits the text's height, so the box is twice as many em across
    prepareMaterialTextDecalUpdate(mat, 0, { ...decal, uv: { ...decal.uv, size: [0.8, 0.2] } })?.();
    expect(row(mat, 0, box)[0]).toBeCloseTo(4);
    expect(row(mat, 0, box)[1]).toBeCloseTo(1);
  });

  test.each([
    ['another font', text({ font: 'testSerif' })],
    ['an effect turned on', text({ stencil: {} })],
    ['values that don’t check', text({ outline: { width: -1 } })],
    ['a text without a glyph in its rect', text({ text: '' })],
  ])('needs a new build for %s, and writes nothing', async (_case, next) => {
    installText();
    const mat = await createLoadedMaterial({ decals: [text()] });
    const before = row(mat, 0, 0);
    expect(prepareMaterialTextDecalUpdate(mat, 0, next)).toBeNull();
    expect(row(mat, 0, 0)).toEqual(before);
  });

  test('none for a decal the build left out, an atlas decal or a material without text decals', async () => {
    installText();
    const mat = await createLoadedMaterial({ decals: [text({ text: '' }), stripe, text()] });
    expect(prepareMaterialTextDecalUpdate(mat, 0, text())).toBeNull();
    expect(prepareMaterialTextDecalUpdate(mat, 1, text())).toBeNull();
    expect(prepareMaterialTextDecalUpdate(mat, 2, text({ text: 'A' }))).toBeTypeOf('function');
    const atlasOnly = await createLoadedMaterial({ decals: [stripe] });
    expect(prepareMaterialTextDecalUpdate(atlasOnly, 0, text())).toBeNull();
  });
});
