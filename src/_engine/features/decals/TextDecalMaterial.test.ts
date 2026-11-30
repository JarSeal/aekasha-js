import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { buildShader } from '../../kernel/render/testing/BuildShader';
import { TextTable } from '../text/TextTable';
import { buildTextDecalGrid, TextDecalGridBuffer, TextDecalGridStore } from './TextDecalGrid';
import {
  createTextDecalMaterial,
  TEXT_DECAL_ROW_ATTRIBUTE,
  TEXT_DECAL_ROW_TEXELS,
  writeTextDecalRow,
} from './TextDecalMaterial';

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
  pxRange: 8,
};

/** A quad as a pool's patch: its atlas UVs and its row */
const createQuad = () => {
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.setAttribute(
    TEXT_DECAL_ROW_ATTRIBUTE,
    new THREE.BufferAttribute(new Float32Array(4), 1)
  );
  return geometry;
};

const createMaterial = (blend: 'BLEND' | 'CUTOUT', table = new TextTable(TEXT_DECAL_ROW_TEXELS)) =>
  createTextDecalMaterial(font, table, new TextDecalGridStore(), blend);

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

  it('writes a row’s colours, outline width and grid, and disposes its table and grids with it', () => {
    const table = new TextTable(TEXT_DECAL_ROW_TEXELS);
    const grid = new TextDecalGridStore();
    const material = createTextDecalMaterial(font, table, grid, 'BLEND');
    const values = {
      fill: new THREE.Color(1, 0.5, 0),
      outline: new THREE.Color(0, 0, 1),
      outlineWidth: 0.3,
      grid: null,
      gridStart: -1,
    };
    writeTextDecalRow(table, 1, values);
    expect([...table.data.subarray(16, 32)]).toEqual(
      [1, 0.5, 0, 0.3, 0, 0, 1, 0, -1, 0, 0, 0, 0, 0, 0, 0].map(Math.fround)
    );
    // A grid decal's: its glyphs from its span's start, its cells after them
    const built = buildTextDecalGrid(
      {
        count: 2,
        planeRects: new Float32Array([0, 0, 1, 1, 1, 0, 1, 1]),
        atlasRects: new Float32Array([0, 0, 0.5, 0.5, 0.5, 0, 0.5, 0.5]),
        minX: 0,
        minY: 0,
        maxX: 2,
        maxY: 1,
      },
      { width: 2, height: 1, scale: 1, align: 'CENTER' },
      new TextDecalGridBuffer()
    );
    writeTextDecalRow(table, 1, { ...values, grid: built, gridStart: 40 });
    expect([...table.data.subarray(24, 32)]).toEqual([40, 44, 4, 2, 1, 0.5, 0, 0]);
    let disposed = 0;
    table.texture.addEventListener('dispose', () => disposed++);
    grid.texture.addEventListener('dispose', () => disposed++);
    material.dispose();
    expect(disposed).toBe(2);
  });
});
