import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { initEnvironment } from '../../../kernel/config/Config';
import { createFeatureHost } from '../../../kernel/init/Features';
import { createMaterial, type MatProps } from '../../../kernel/assets/Material';
import { ensureMaterialDependencies } from '../../../kernel/assets/MaterialDependencies';
import { saveTexture } from '../../../kernel/assets/Texture';
import type { TextureAtlasInfo } from '../../../kernel/assets/TextureAtlas';
import type { FontData } from '../../text/Fonts';
import { decalState } from '../DecalState';
import { decals } from '../DecalsFeature';
import {
  createAtlasDecal,
  moveDecal,
  setDecalField,
  updateMaterialDecalUniforms,
  type DecalAtlasEntry,
  type MaterialDecalJSON,
} from './_dbg__MaterialDecalEdits';

// p398 D1: the Decals tab's list edits, and which of them a copy takes as uniform writes

/** Two fonts of three glyphs (space, ?, A), loaded as a scene's: a text decal's */
const fonts = vi.hoisted(() => new Map<string, unknown>());
vi.mock(import('../../text/Fonts'), async (importOriginal) => ({
  ...(await importOriginal()),
  getFont: ((id: string) => fonts.get(id)) as never,
  loadFontAsync: ((id: string) => Promise.resolve(fonts.get(id))) as never,
}));

const createTestFont = (id: string): FontData => {
  const codePoints = [0x20, 0x3f, 0x41];
  const planeRects = new Float32Array(12);
  const atlasRects = new Float32Array(12);
  for (let i = 1; i < 3; i++) {
    planeRects.set([0, -0.2, 0.5, 1], i * 4);
    atlasRects.set([i / 4, 0, 0.25, 0.25], i * 4);
  }
  return {
    id,
    type: 'MTSDF',
    atlas: new THREE.DataTexture(new Uint8Array(16 * 16 * 4), 16, 16),
    atlasWidth: 16,
    atlasHeight: 16,
    size: 48,
    pxRange: 8,
    metrics: {
      ascender: 0.8,
      descender: -0.2,
      lineHeight: 1.2,
      underlineY: -0.1,
      underlineThickness: 0.05,
    },
    glyphCount: 3,
    staticGlyphCount: 3,
    codePoints: new Uint32Array(codePoints),
    advances: new Float32Array([0.25, 0.5, 0.5]),
    planeRects,
    atlasRects,
    glyphIndices: new Map(codePoints.map((codePoint, i) => [codePoint, i])),
    fallbackIndex: 1,
    kerning: new Map(),
  };
};

/** A `DECAL` atlas `signs` with two cells, each slot one texel (MaterialDecalLayer.test.ts') */
const saveSlot = (slot: string) => {
  const tex = saveTexture(
    new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1),
    `editSigns.${slot}`
  );
  tex.userData.textureAtlas = {
    id: 'editSigns',
    slot,
    cells: {
      stripe: { uv: [0, 0, 0.5, 1], size: [256, 256] },
      arrow: { uv: [0.5, 0, 1, 1], size: [256, 256] },
    },
    width: 512,
    height: 256,
  } as Partial<TextureAtlasInfo>;
};

const ATLASES: DecalAtlasEntry[] = [
  { id: 'editSigns', cells: { stripe: { size: [256, 64] }, arrow: { size: [256, 256] } } },
  { id: 'other', cells: { arrow: { size: [64, 64] }, crack: { size: [64, 64] } } },
];

const stripe: MaterialDecalJSON = {
  source: { kind: 'ATLAS', atlas: 'editSigns', cell: 'stripe' },
  uv: { center: [0.5, 0.7], size: [0.3, 0.1] },
};
const arrow: MaterialDecalJSON = {
  source: { kind: 'ATLAS', atlas: 'editSigns', cell: 'arrow' },
  uv: { center: [0.25, 0.25], size: [0.2, 0.2], rotation: 1 },
  roughness: 0.4,
};

let nextId = 0;
const createCopyAsync = async (list: MaterialDecalJSON[], type = 'STANDARD') => {
  const props = { id: `decalEditTest${nextId++}`, type, decals: list } as unknown as MatProps;
  await ensureMaterialDependencies(props);
  return createMaterial(props);
};

const uniform = <T>(material: THREE.Material, index: number, name: string) =>
  (material.userData.uniforms as Record<string, { value: T }>)[`decal${index}_${name}`];

beforeAll(() => {
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  const { ctx } = createFeatureHost({});
  decals().install(ctx);
  saveSlot('albedoAlpha');
  saveSlot('normalRough');
  // As decals() does when text() is installed before it
  decalState.sourceLoaders.set('TEXT', () => Promise.resolve());
  fonts.set('editSans', createTestFont('editSans'));
  fonts.set('editMono', createTestFont('editMono'));
});

describe('the Decals tab’s list edits (p398 D1)', () => {
  it('a new decal: centred, the cell’s aspect', () => {
    expect(createAtlasDecal(ATLASES[0], 'stripe')).toEqual({
      source: { kind: 'ATLAS', atlas: 'editSigns', cell: 'stripe' },
      uv: { center: [0.5, 0.5], size: [0.3, 0.075] },
    });
  });

  it('sets a field on a copy, its defaults left out of the JSON', () => {
    const list = [stripe, arrow];
    const moved = setDecalField(list, 1, 'center', [0.1, 0.2]);
    expect(moved[1].uv.center).toEqual([0.1, 0.2]);
    expect(list[1].uv.center).toEqual([0.25, 0.25]);
    expect(setDecalField(list, 1, 'rotation', 0)[1].uv).not.toHaveProperty('rotation');
    expect(setDecalField(list, 1, 'set', 1)[1].uv.set).toBe(1);
    expect(setDecalField(list, 1, 'set', 0)[1].uv).not.toHaveProperty('set');
    expect(setDecalField(list, 1, 'roughness', null)[1]).not.toHaveProperty('roughness');
    expect(setDecalField(list, 0, 'emissive', '#ff0000')[0].emissive).toBe('#ff0000');
  });

  it('an atlas change keeps the cell the new atlas has, else takes its first', () => {
    expect(setDecalField([arrow], 0, 'atlas', 'other', ATLASES)[0].source).toEqual({
      kind: 'ATLAS',
      atlas: 'other',
      cell: 'arrow',
    });
    expect(setDecalField([stripe], 0, 'atlas', 'other', ATLASES)[0].source).toMatchObject({
      cell: 'arrow',
    });
  });

  it('moves a decal by places, clamped; none past an end', () => {
    expect(moveDecal([stripe, arrow], 0, 1)).toEqual([arrow, stripe]);
    expect(moveDecal([stripe, arrow], 1, 5)).toBeNull();
    expect(moveDecal([stripe, arrow], 0, -1)).toBeNull();
  });
});

describe('updateMaterialDecalUniforms', () => {
  it('writes the placement, look and another cell of the atlas into the uniforms', async () => {
    const copy = await createCopyAsync([stripe, arrow]);
    let next = setDecalField([stripe, arrow], 1, 'center', [0.6, 0.4]);
    next = setDecalField(next, 1, 'size', [0.5, 0.25]);
    next = setDecalField(next, 1, 'rotation', 0.5);
    next = setDecalField(next, 1, 'color', '#ff0000');
    next = setDecalField(next, 1, 'opacity', 0.5);
    next = setDecalField(next, 1, 'normalStrength', 2);
    next = setDecalField(next, 1, 'roughness', 0.9);
    next = setDecalField(next, 0, 'cell', 'arrow');
    expect(updateMaterialDecalUniforms(copy, [stripe, arrow], next)).toBe(true);
    expect(uniform<THREE.Vector2>(copy, 1, 'center').value.toArray()).toEqual([0.6, 0.4]);
    expect(uniform<THREE.Vector2>(copy, 1, 'size').value.toArray()).toEqual([0.5, 0.25]);
    expect(uniform<number>(copy, 1, 'rotation').value).toBe(0.5);
    expect(uniform<THREE.Color>(copy, 1, 'color').value.getHex()).toBe(0xff0000);
    expect(uniform<number>(copy, 1, 'opacity').value).toBe(0.5);
    expect(uniform<number>(copy, 1, 'normalStrength').value).toBe(2);
    expect(uniform<number>(copy, 1, 'roughness').value).toBe(0.9);
    expect(uniform<THREE.Vector4>(copy, 0, 'rect').value.toArray()).toEqual([0.5, 0, 1, 1]);
    // The first decal's own placement unchanged
    expect(uniform<THREE.Vector2>(copy, 0, 'center').value.toArray()).toEqual([0.5, 0.7]);
  });

  it.each([
    ['a decal added', [stripe, arrow, stripe]],
    ['a decal removed', [stripe]],
    ['the order', [arrow, stripe]],
    ['the UV set', setDecalField([stripe, arrow], 0, 'set', 1)],
    ['the atlas', setDecalField([stripe, arrow], 0, 'atlas', 'other', ATLASES)],
    ['a roughness turned on', setDecalField([stripe, arrow], 0, 'roughness', 0.3)],
    ['a roughness turned off', setDecalField([stripe, arrow], 1, 'roughness', null)],
    ['an emissive turned on', setDecalField([stripe, arrow], 0, 'emissive', '#ff8000')],
  ])('needs a new copy for %s, and writes nothing', async (_case, next) => {
    const copy = await createCopyAsync([stripe, arrow]);
    const centerBefore = uniform<THREE.Vector2>(copy, 0, 'center').value.toArray();
    const changed = setDecalField(next, 0, 'center', [0.9, 0.9]);
    expect(updateMaterialDecalUniforms(copy, [stripe, arrow], changed)).toBe(false);
    expect(uniform<THREE.Vector2>(copy, 0, 'center').value.toArray()).toEqual(centerBefore);
  });

  it('a decal the build left out (an unknown cell) needs a new copy', async () => {
    const missing = { ...stripe, source: { ...stripe.source, cell: 'gone' } };
    const copy = await createCopyAsync([missing]);
    expect(updateMaterialDecalUniforms(copy, [missing], [{ ...missing, opacity: 0.5 }])).toBe(
      false
    );
  });

  it('a basic material’s decal has no roughness uniform: its value is kept in the JSON alone', async () => {
    const copy = await createCopyAsync([arrow], 'BASIC');
    const next = setDecalField([arrow], 0, 'roughness', 0.1);
    expect(updateMaterialDecalUniforms(copy, [arrow], next)).toBe(true);
    expect(uniform(copy, 0, 'roughness')).toBeUndefined();
  });

  it('no change writes nothing and needs nothing', async () => {
    const copy = await createCopyAsync([stripe]);
    expect(updateMaterialDecalUniforms(copy, [stripe], [structuredClone(stripe)])).toBe(true);
    expect(updateMaterialDecalUniforms(copy, undefined, [])).toBe(true);
  });
});

describe('updateMaterialDecalUniforms on a text decal (p398 Phase 2)', () => {
  const lot: MaterialDecalJSON = {
    source: { kind: 'TEXT', text: 'AA', font: 'editSans', wear: { amount: 0.4 } },
    uv: { center: [0.5, 0.5], size: [0.6, 0.2] },
  };
  const withSource = (fields: Record<string, unknown>): MaterialDecalJSON[] => [
    stripe,
    { ...lot, source: { ...lot.source, ...fields } },
  ];
  const row = (material: THREE.Material, k: number) =>
    uniform<THREE.Vector4>(material, 1, `row${k}`).value.toArray();

  it('writes its text, colours and effect values, and its size, into its grid and row', async () => {
    const copy = await createCopyAsync([stripe, lot]);
    const next = withSource({ text: 'A A', color: '#ff0000', wear: { amount: 0.9 } });
    expect(updateMaterialDecalUniforms(copy, [stripe, lot], next)).toBe(true);
    expect(row(copy, 0).slice(0, 3)).toEqual([1, 0, 0]);
    // A new size: the size uniform and the text laid out again in it
    const before = row(copy, 4);
    const resized = setDecalField(next, 1, 'size', [0.6, 0.4]);
    expect(updateMaterialDecalUniforms(copy, next, resized)).toBe(true);
    expect(uniform<THREE.Vector2>(copy, 1, 'size').value.toArray()).toEqual([0.6, 0.4]);
    expect(row(copy, 4)).not.toEqual(before);
  });

  it.each([
    ['another font', withSource({ font: 'editMono' })],
    ['an effect turned on', withSource({ stencil: {} })],
    ['an effect turned off', withSource({ wear: null })],
    ['the source kind', [stripe, stripe]],
  ])('needs a new copy for %s, and writes nothing', async (_case, next) => {
    const copy = await createCopyAsync([stripe, lot]);
    const before = row(copy, 0);
    const moved = setDecalField(next, 0, 'center', [0.9, 0.9]);
    expect(updateMaterialDecalUniforms(copy, [stripe, lot], moved)).toBe(false);
    expect(row(copy, 0)).toEqual(before);
    expect(uniform<THREE.Vector2>(copy, 0, 'center').value.toArray()).toEqual([0.5, 0.7]);
  });
});
