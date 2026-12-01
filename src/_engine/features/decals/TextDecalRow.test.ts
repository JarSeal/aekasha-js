import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { TextTable } from '../text/TextTable';
import { buildTextDecalGrid, TextDecalGridBuffer } from './TextDecalGrid';
import {
  describeTextDecalEffects,
  getTextDecalEffectBits,
  getTextDecalRowLayout,
  getTextDecalSourceEffects,
  packTextDecalRow,
  TEXT_DECAL_EFFECT_BITS,
  TEXT_DECAL_ROW_MAX_FLOATS,
  writeTextDecalRow,
  type TextDecalEffectValues,
  type TextDecalRowValues,
} from './TextDecalRow';
import { TEXT_DECAL_EFFECTS } from './TextDecalSource';

const effects: TextDecalEffectValues = {
  roughness: 0.25,
  metalness: 0.5,
  paintHeight: 0.05,
  wearAmount: 0.4,
  wearScale: 6,
  wearEdge: 0.6,
  wearSeed: 3,
  stencilWidth: 0.08,
  stencilSpacing: 0.6,
  stencilOffset: 0.1,
  emissive: new THREE.Color(1, 0.5, 0.25),
  emissiveIntensity: 2,
};

const values = (fields: Partial<TextDecalRowValues> = {}): TextDecalRowValues => ({
  fill: new THREE.Color(1, 0.5, 0),
  outline: new THREE.Color(0, 0, 1),
  outlineWidth: 0.3,
  grid: null,
  gridStart: -1,
  effects,
  boxWidth: 4,
  boxHeight: 2,
  metresPerEm: 0.5,
  ...fields,
});

describe('text decal effects as variant bits', () => {
  it('gives each effect a bit, and a source the bits of the effects it gives', () => {
    expect(getTextDecalEffectBits(TEXT_DECAL_EFFECTS)).toBe(0b1111);
    expect(getTextDecalEffectBits([])).toBe(0);
    expect(getTextDecalSourceEffects({})).toBe(0);
    // null is none; a paint without a thickness has no bit; a thickness of 0 keeps it
    expect(
      getTextDecalSourceEffects({ wear: null, paint: { roughness: 0.2 }, stencil: null })
    ).toBe(0);
    expect(getTextDecalSourceEffects({ paint: { thickness: 0 } })).toBe(
      TEXT_DECAL_EFFECT_BITS.thickness
    );
    expect(getTextDecalSourceEffects({ wear: {}, stencil: {}, emissive: {} })).toBe(0b1101);
    expect(describeTextDecalEffects(0b1101)).toBe('wear+stencil+emissive');
    expect(describeTextDecalEffects(0)).toBe('');
  });

  it('lays a variant’s row out: the base texels, then a texel per effect it has', () => {
    const { wear, thickness, stencil, emissive } = TEXT_DECAL_EFFECT_BITS;
    expect(getTextDecalRowLayout(0)).toMatchObject({
      texels: 4,
      box: -1,
      wear: -1,
      stencil: -1,
      emissive: -1,
    });
    // The box texel for wear, thickness or stencil; the thickness in it
    expect(getTextDecalRowLayout(thickness)).toMatchObject({ texels: 5, box: 4, wear: -1 });
    expect(getTextDecalRowLayout(emissive)).toMatchObject({ texels: 5, box: -1, emissive: 4 });
    expect(getTextDecalRowLayout(wear | stencil)).toMatchObject({
      texels: 7,
      box: 4,
      wear: 5,
      stencil: 6,
    });
    expect(getTextDecalRowLayout(0b1111)).toMatchObject({
      texels: 8,
      box: 4,
      wear: 5,
      stencil: 6,
      emissive: 7,
    });
    // Cached per set
    expect(getTextDecalRowLayout(wear | stencil)).toBe(getTextDecalRowLayout(stencil | wear));
  });
});

describe('writeTextDecalRow', () => {
  it('writes the base texels: colours, outline width, paint surface and grid', () => {
    const table = new TextTable(4);
    writeTextDecalRow(table, getTextDecalRowLayout(0), 1, values());
    expect([...table.data.subarray(16, 32)]).toEqual(
      [1, 0.5, 0, 0.3, 0, 0, 1, 0.25, -1, 0, 0, 0, 0, 0, 0.5, 0].map(Math.fround)
    );
    expect(table.isDirty).toBe(false);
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
    writeTextDecalRow(table, getTextDecalRowLayout(0), 1, values({ grid: built, gridStart: 40 }));
    expect([...table.data.subarray(24, 32)]).toEqual([40, 44, 4, 2, 1, 0.5, 0.5, 0]);
  });

  it('writes each effect’s texel in its variant’s place, the bevel’s height in metres', () => {
    const layout = getTextDecalRowLayout(0b1111);
    const table = new TextTable(layout.texels);
    writeTextDecalRow(table, layout, 0, values());
    expect([...table.data.subarray(16, 32)]).toEqual(
      [4, 2, 0.025, 0, 0.4, 6, 0.6, 3, 0.08, 0.6, 0.1, 0, 1, 0.5, 0.25, 2].map(Math.fround)
    );
    // Only the emissive: its texel right after the base ones
    const glow = getTextDecalRowLayout(TEXT_DECAL_EFFECT_BITS.emissive);
    const glowTable = new TextTable(glow.texels);
    writeTextDecalRow(glowTable, glow, 0, values());
    expect([...glowTable.data.subarray(16, 20)]).toEqual([1, 0.5, 0.25, 2]);
  });

  it('packs the same floats into an array of its own (a material decal’s uniforms)', () => {
    const layout = getTextDecalRowLayout(0b1111);
    const table = new TextTable(layout.texels);
    writeTextDecalRow(table, layout, 0, values());
    const out = new Float32Array(TEXT_DECAL_ROW_MAX_FLOATS).fill(9);
    expect(packTextDecalRow(layout, values(), out)).toBe(out);
    expect([...out]).toEqual([...table.data.subarray(0, layout.texels * 4)]);
    // A smaller variant leaves the floats past its texels alone
    const plain = new Float32Array(TEXT_DECAL_ROW_MAX_FLOATS).fill(9);
    packTextDecalRow(getTextDecalRowLayout(0), values(), plain);
    expect([...plain.subarray(16)].every((value) => value === 9)).toBe(true);
  });
});
