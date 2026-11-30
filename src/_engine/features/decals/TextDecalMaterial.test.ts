import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { buildShader } from '../../kernel/render/testing/BuildShader';
import { TextTable } from '../text/TextTable';
import { TextDecalGridStore } from './TextDecalGrid';
import { createTextDecalMaterial, TEXT_DECAL_ROW_ATTRIBUTE } from './TextDecalMaterial';
import {
  getTextDecalRowLayout,
  TEXT_DECAL_BASE_TEXELS,
  TEXT_DECAL_EFFECT_BITS,
} from './TextDecalRow';

/** Linear filtered, as a font's atlas (a nearest one is read with `textureLoad`) */
const atlas = new THREE.DataTexture(new Uint8Array(64 * 64 * 4), 64, 64);
atlas.minFilter = THREE.LinearFilter;
atlas.magFilter = THREE.LinearFilter;

const font = {
  id: 'testSans',
  type: 'MTSDF' as const,
  atlas,
  atlasWidth: 64,
  atlasHeight: 64,
  size: 48,
  pxRange: 8,
};

/** A quad as a pool's patch: its atlas UVs, its box UVs and its row */
const createQuad = () => {
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.setAttribute('uv1', geometry.getAttribute('uv').clone());
  geometry.setAttribute(
    TEXT_DECAL_ROW_ATTRIBUTE,
    new THREE.BufferAttribute(new Float32Array(4), 1)
  );
  return geometry;
};

const createMaterial = (
  blend: 'BLEND' | 'CUTOUT',
  effects = 0,
  table = new TextTable(getTextDecalRowLayout(effects).texels)
) => createTextDecalMaterial(font, table, new TextDecalGridStore(), blend, effects);

describe('createTextDecalMaterial', () => {
  it('builds the glyphs’ fill and outline from the atlas, each decal’s values read by its row', () => {
    const material = createMaterial('BLEND');
    expect([material.transparent, material.depthWrite, material.alphaTest]).toEqual([
      true,
      false,
      0,
    ]);
    expect([
      material.polygonOffset,
      material.polygonOffsetFactor,
      material.polygonOffsetUnits,
    ]).toEqual([true, -1, -4]);
    const shader = buildShader(material, createQuad());
    // The row a flat varying of the vertex attribute; its four texels loaded from the table
    expect(shader).toMatch(/@interpolate\( flat[^)]*\) vTextDecalRow/);
    expect(shader.match(/textureLoad\(/g)?.length).toBeGreaterThanOrEqual(4);
    // The median of the atlas's RGB for the fill, its A for the outline
    expect(shader).toMatch(/max\( min\(/);
  });

  it('finds a grid decal’s glyphs in its cell, each sampled at level 0 in the branch', () => {
    const shader = buildShader(createMaterial('BLEND'), createQuad());
    const main = shader.slice(shader.lastIndexOf('fn main('));
    const branch = main.indexOf('if (');
    // The flat decal's sample before the branch, implicit derivatives
    expect(main.slice(0, branch)).toMatch(/textureSample\(/);
    // A grid decal's: the cell's four glyphs, one level-0 sample each, nested
    expect(main.match(/textureSampleLevel\(/g)?.length).toBe(4);
    // The screen range's derivatives after them, at main's top level
    const derivative = main.search(/dpdx\(/);
    expect(derivative).toBeGreaterThan(main.lastIndexOf('textureSampleLevel('));
    const before = main.slice(0, derivative);
    expect(before.split('{').length - before.split('}').length).toBe(1);
  });

  it('alpha-tests a CUTOUT material in the opaque pass', () => {
    const material = createMaterial('CUTOUT');
    expect([material.transparent, material.depthWrite, material.alphaTest]).toEqual([
      false,
      true,
      0.5,
    ]);
    expect(buildShader(material, createQuad())).toMatch(/discard/);
  });

  it('reads the paint’s roughness and metalness from the row, and names its effects', () => {
    const material = createMaterial('BLEND');
    expect(material.name).toBe('textDecal:testSans:BLEND');
    // Each decal's from its row, not a constant of the material
    for (const node of [material.roughnessNode, material.metalnessNode]) {
      expect(node).not.toBeNull();
      expect((node as unknown as { isConstNode?: boolean }).isConstNode).not.toBe(true);
    }
    const { wear, emissive } = TEXT_DECAL_EFFECT_BITS;
    expect(createMaterial('CUTOUT', wear | emissive).name).toBe(
      'textDecal:testSans:CUTOUT:wear+emissive'
    );
  });

  it('builds an effect’s part only into a variant with its bit', () => {
    const { wear, thickness, stencil, emissive } = TEXT_DECAL_EFFECT_BITS;
    const plainMaterial = createMaterial('BLEND');
    const plain = buildShader(plainMaterial, createQuad());
    expect(plain).not.toMatch(/aekTextDecalNoise|vTextDecalBoxUv|fract\(/);
    expect(plainMaterial.emissiveNode).toBeNull();
    expect(plainMaterial.normalNode).toBeNull();
    // Wear: the noise over the box's em; it reads the box and wear texels
    const worn = buildShader(createMaterial('BLEND', wear), createQuad());
    expect(worn).toMatch(/fn aekTextDecalNoise ?\(/);
    expect(worn).toMatch(/vTextDecalBoxUv/);
    expect(worn.match(/textureLoad\(/g)!.length).toBe(plain.match(/textureLoad\(/g)!.length + 2);
    // Stencil: the gaps' distance across the box, no noise
    const cut = buildShader(createMaterial('BLEND', stencil), createQuad());
    expect(cut).toMatch(/fract\(/);
    expect(cut).not.toMatch(/aekTextDecalNoise/);
    // Emissive: the emissive node, the box not read
    const glowing = createMaterial('BLEND', emissive);
    expect(glowing.emissiveNode).not.toBeNull();
    expect(buildShader(glowing, createQuad())).not.toMatch(/vTextDecalBoxUv/);
    // Thickness: the paint's normal, from the height's and the view position's derivatives
    const thick = createMaterial('BLEND', thickness);
    expect(thick.normalNode).not.toBeNull();
    const thickMain = buildShader(thick, createQuad());
    expect(thickMain.match(/dpdx\( v_positionView \)/g)).toHaveLength(1);
    // Wear and thickness both read the box texel: one read of it (one more than plain's)
    const wornThick = buildShader(createMaterial('BLEND', wear | thickness), createQuad());
    expect(wornThick.match(/textureLoad\(/g)!.length).toBe(
      plain.match(/textureLoad\(/g)!.length + 2
    );
    // All of them: every derivative after the grid's samples, at main's top level
    const all = buildShader(
      createMaterial('CUTOUT', wear | thickness | stencil | emissive),
      createQuad()
    );
    const main = all.slice(all.lastIndexOf('fn main('));
    const lastSample = main.lastIndexOf('textureSampleLevel(');
    const derivatives = [...main.matchAll(/dpdx\(|dpdy\(|fwidth\(/g)].map((match) => match.index);
    expect(derivatives.length).toBeGreaterThanOrEqual(7);
    for (const at of derivatives) {
      expect(at).toBeGreaterThan(lastSample);
      const before = main.slice(0, at);
      expect(before.split('{').length - before.split('}').length).toBe(1);
    }
  });

  it('disposes its table and grids with it', () => {
    const table = new TextTable(TEXT_DECAL_BASE_TEXELS);
    const grid = new TextDecalGridStore();
    const material = createTextDecalMaterial(font, table, grid, 'BLEND');
    let disposed = 0;
    table.texture.addEventListener('dispose', () => disposed++);
    grid.texture.addEventListener('dispose', () => disposed++);
    material.dispose();
    expect(disposed).toBe(2);
  });
});
