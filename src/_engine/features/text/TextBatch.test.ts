import { describe, expect, test } from 'vitest';
import * as THREE from 'three/webgpu';
import { float, int, vec2, vec3, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { buildShader } from '../../kernel/render/testing/BuildShader';
import { setDynamicFontHandle, type FontData } from './Fonts';
import {
  getGlyphCapacity,
  getTextCell,
  getTextCellKey,
  TEXT_CELL_SIZE,
  TEXT_DYNAMIC_CELL,
  TextBatch,
  type TextBatchSlot,
} from './TextBatch';
import { TextBatchTable } from './TextBatchTable';
import { getTextEffectLayout } from './TextEffectLayout';
import {
  applyTextEdgeEffects,
  applyTextMotion,
  getTextDistanceFade,
  getTextPlateCoverage,
  growTextShadowQuad,
  TextEffectReads,
} from './TextEffects';
import { TextLayoutBuffer } from './TextLayout';
import { TEXT_ATLAS_ATTRIBUTE, TEXT_PLANE_ATTRIBUTE, TEXT_ROW_ATTRIBUTE } from './TextMaterial';
import type { TextObject } from './TextObject';
import {
  TEXT_TABLE_BASE_FLOATS,
  TEXT_TABLE_BASE_TEXELS,
  TEXT_TABLE_MAX_ROWS,
  TEXT_TABLE_ROWS_PER_LINE,
  TextTable,
} from './TextTable';
import {
  describeTextVariant,
  getTextVariant,
  resolveTextBlend,
  TEXT_EFFECT_BITS,
  TEXT_VARIANT_BLEND,
  TEXT_VARIANT_EFFECTS_MASK,
  TEXT_VARIANT_SCREEN,
} from './TextVariants';

const font = {
  id: 'sans',
  type: 'MTSDF',
  atlas: new THREE.Texture(),
  atlasWidth: 64,
  atlasHeight: 64,
  pxRange: 8,
} as FontData;

/** A layout of `count` glyphs, glyph i's plane x and atlas u both `base + i` */
const layoutOf = (count: number, base = 0) => {
  const out = new TextLayoutBuffer(count);
  for (let i = 0; i < count; i++) {
    out.planeRects.set([base + i, 0, 1, 1], i * 4);
    out.atlasRects.set([base + i, 0, 0.1, 0.1], i * 4);
  }
  out.glyphCount = count;
  return out;
};

const fakeText = (id: string) => ({ id }) as TextObject;

const newTable = (variant = 0, depthTest = true, renderOrder = 0, isDynamic = true) =>
  new TextBatchTable(font, { key: 'k', variant, depthTest, renderOrder, isDynamic });

/** A batch of a table of its own: the dynamic one, or a cell's */
const newBatch = (variant = 0, depthTest = true, renderOrder = 0, cellKey = TEXT_DYNAMIC_CELL) =>
  new TextBatch(newTable(variant, depthTest, renderOrder, cellKey === TEXT_DYNAMIC_CELL), cellKey);

/** A batch's glyph attribute */
const attributeOf = (batch: TextBatch, name: string) =>
  batch.mesh.geometry.getAttribute(name) as THREE.InstancedBufferAttribute;

/** The plane x of each instance up to the draw's count */
const planeXs = (batch: TextBatch) => {
  const attribute = batch.mesh.geometry.getAttribute(
    TEXT_PLANE_ATTRIBUTE
  ) as THREE.InstancedBufferAttribute;
  return Array.from({ length: batch.glyphEnd }, (_, i) => attribute.array[i * 4]);
};

const rowsOf = (batch: TextBatch) => {
  const attribute = batch.mesh.geometry.getAttribute(
    TEXT_ROW_ATTRIBUTE
  ) as THREE.InstancedBufferAttribute;
  return Array.from(attribute.array.subarray(0, batch.glyphEnd));
};

const add = (batch: TextBatch, id: string, count: number, base: number) => {
  const slot = batch.addText(fakeText(id)) as TextBatchSlot;
  batch.writeGlyphs(slot, layoutOf(count, base));
  return slot;
};

describe('the cells', () => {
  test('a point’s cell on x and z, round trip, negatives and a NaN', () => {
    expect(getTextCell(getTextCellKey(0, 0))).toEqual({ x: 0, z: 0 });
    expect(getTextCell(getTextCellKey(TEXT_CELL_SIZE - 0.01, -0.01))).toEqual({ x: 0, z: -1 });
    expect(getTextCell(getTextCellKey(-100, 70))).toEqual({ x: -4, z: 2 });
    expect(getTextCell(getTextCellKey(NaN, 0))).toEqual({ x: 0, z: 0 });
    expect(getTextCellKey(5, 5)).toBe(getTextCellKey(20, 30));
    expect(getTextCellKey(5, 5)).not.toBe(getTextCellKey(5, 40));
    expect(getTextCell(TEXT_DYNAMIC_CELL)).toBeNull();
  });
});

describe('getGlyphCapacity', () => {
  test('a quarter more, in fours; none for no glyphs', () => {
    expect([0, 1, 3, 4, 5, 12, 13, 100].map(getGlyphCapacity)).toEqual([
      0, 4, 4, 8, 8, 16, 16, 128,
    ]);
  });
});

describe('TextBatch', () => {
  test('a text’s glyphs in its range, the room after them empty quads of its row', () => {
    const batch = newBatch();
    const slot = add(batch, 'a', 3, 10);
    expect([slot.start, slot.capacity, slot.count, slot.row]).toEqual([0, 4, 3, 0]);
    expect(batch.glyphEnd).toBe(4);
    expect(planeXs(batch)).toEqual([10, 11, 12, 0]);
    const planes = attributeOf(batch, TEXT_PLANE_ATTRIBUTE).array;
    expect(Array.from(planes.subarray(12, 16))).toEqual([0, 0, 0, 0]);
    const tiles = attributeOf(batch, TEXT_ATLAS_ATTRIBUTE).array;
    expect(Array.from(tiles.subarray(4, 8))).toEqual([
      11,
      0,
      expect.closeTo(0.1),
      expect.closeTo(0.1),
    ]);
    expect(rowsOf(batch)).toEqual([0, 0, 0, 0]);
  });

  test('flush: the written span’s upload range, the draw’s count, shown only with glyphs', () => {
    const batch = newBatch();
    batch.flush();
    expect(batch.mesh.visible).toBe(false);
    add(batch, 'a', 3, 0);
    add(batch, 'b', 2, 0);
    batch.flush();
    const planes = attributeOf(batch, TEXT_PLANE_ATTRIBUTE);
    const rows = attributeOf(batch, TEXT_ROW_ATTRIBUTE);
    expect(planes.updateRanges).toEqual([{ start: 0, count: 32 }]);
    expect(rows.updateRanges).toEqual([{ start: 0, count: 8 }]);
    expect(batch.mesh.geometry.instanceCount).toBe(8);
    expect(batch.mesh.visible).toBe(true);
  });

  test('a range not uploaded yet is widened, an uploaded one replaced', () => {
    const batch = newBatch();
    const a = add(batch, 'a', 3, 0);
    const b = add(batch, 'b', 3, 0);
    batch.writeGlyphs(b, layoutOf(2, 5));
    batch.flush();
    batch.writeGlyphs(a, layoutOf(1, 5));
    batch.flush();
    const rows = attributeOf(batch, TEXT_ROW_ATTRIBUTE);
    // The renderer skipped a frame: both writes go up together
    expect(rows.updateRanges).toEqual([{ start: 0, count: 8 }]);
    rows.clearUpdateRanges();
    batch.writeGlyphs(b, layoutOf(1, 5));
    batch.flush();
    expect(rows.updateRanges).toEqual([{ start: 4, count: 4 }]);
  });

  test('a text outgrowing its range moves to the end; the compaction moves the tail down', () => {
    const batch = newBatch();
    const a = add(batch, 'a', 3, 10);
    const b = add(batch, 'b', 3, 20);
    const c = add(batch, 'c', 3, 30);
    batch.writeGlyphs(a, layoutOf(5, 40));
    expect([a.start, a.capacity, batch.holes, batch.glyphEnd]).toEqual([12, 8, 4, 20]);
    batch.compact();
    expect([b.start, c.start, a.start, batch.glyphEnd, batch.holes]).toEqual([0, 4, 8, 16, 0]);
    expect(planeXs(batch)).toEqual([20, 21, 22, 0, 30, 31, 32, 0, 40, 41, 42, 43, 44, 0, 0, 0]);
    expect(rowsOf(batch)).toEqual([1, 1, 1, 1, 2, 2, 2, 2, 0, 0, 0, 0, 0, 0, 0, 0]);
    batch.flush();
    expect(attributeOf(batch, TEXT_ROW_ATTRIBUTE).updateRanges).toEqual([{ start: 0, count: 20 }]);
    expect(batch.compactions).toBe(1);
  });

  test('a removed text: its row reused, its range compacted away, the batch empty', () => {
    const batch = newBatch();
    const a = add(batch, 'a', 3, 10);
    add(batch, 'b', 3, 20);
    batch.removeText(a);
    batch.removeText(a);
    expect([batch.textCount, batch.holes]).toEqual([1, 4]);
    batch.compact();
    expect(planeXs(batch)).toEqual([20, 21, 22, 0]);
    expect(batch.addText(fakeText('c'))?.row).toBe(0);
    expect(batch.textCount).toBe(2);
  });

  test('a reserved slot (a pool’s): its own row and fixed range, its quads of its row from the start', () => {
    const batch = newBatch();
    const a = batch.reserveSlot(4) as TextBatchSlot;
    const b = batch.reserveSlot(4) as TextBatchSlot;
    expect([a.text, a.row, a.start, a.capacity, b.row, b.start]).toEqual([null, 0, 0, 4, 1, 4]);
    expect([batch.textCount, batch.glyphEnd]).toEqual([0, 8]);
    expect(rowsOf(batch)).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    // Written within its capacity, it never moves; fewer glyphs leave empty quads
    batch.writeGlyphs(a, layoutOf(4, 10));
    batch.writeGlyphs(a, layoutOf(2, 20));
    expect([a.start, a.count, batch.glyphEnd]).toEqual([0, 2, 8]);
    expect(planeXs(batch).slice(0, 4)).toEqual([20, 21, 0, 0]);
  });

  test('an immediate batch (the debug text’s): glyphs appended with their row, within a limit, reset', () => {
    const batch = newBatch();
    expect(batch.appendGlyphs(3, layoutOf(2, 10), 8)).toBe(2);
    expect(batch.appendGlyphs(5, layoutOf(3, 20), 8)).toBe(3);
    expect([batch.glyphEnd, batch.textCount]).toEqual([5, 0]);
    expect(rowsOf(batch)).toEqual([3, 3, 5, 5, 5]);
    expect(planeXs(batch).slice(0, 5)).toEqual([10, 11, 20, 21, 22]);
    // A layout that doesn't fit whole is dropped whole; an empty one writes nothing
    expect(batch.appendGlyphs(7, layoutOf(4, 30), 8)).toBe(0);
    expect(batch.appendGlyphs(7, layoutOf(0), 8)).toBe(0);
    expect(batch.glyphEnd).toBe(5);
    batch.flush();
    expect([batch.mesh.geometry.instanceCount, batch.mesh.visible]).toEqual([5, true]);
    // The next frame's: from the start again
    batch.resetGlyphs();
    expect(batch.appendGlyphs(9, layoutOf(1, 40), 8)).toBe(1);
    batch.flush();
    expect(batch.mesh.geometry.instanceCount).toBe(1);
    expect([rowsOf(batch)[0], planeXs(batch)[0]]).toEqual([9, 40]);
    // Past the buffers' room: grown, the glyphs kept
    batch.resetGlyphs();
    batch.appendGlyphs(1, layoutOf(40, 0), 200);
    batch.appendGlyphs(2, layoutOf(40, 100), 200);
    expect(batch.glyphCapacity).toBe(128);
    expect(planeXs(batch).slice(38, 42)).toEqual([38, 39, 100, 101]);
    batch.resetGlyphs();
    batch.flush();
    expect(batch.mesh.visible).toBe(false);
  });

  test('an empty text has no range; it gets one with its first glyphs', () => {
    const batch = newBatch();
    const empty = add(batch, 'a', 0, 0);
    expect([empty.capacity, empty.listIndex, batch.glyphEnd]).toEqual([0, -1, 0]);
    batch.writeGlyphs(empty, layoutOf(2, 7));
    expect([empty.start, empty.capacity, empty.listIndex]).toEqual([0, 4, 0]);
  });

  test('the buffers double past their room, keeping the glyphs, on new attributes', () => {
    const batch = newBatch();
    const before = attributeOf(batch, TEXT_PLANE_ATTRIBUTE);
    add(batch, 'a', 40, 0);
    add(batch, 'b', 40, 100);
    expect(batch.glyphCapacity).toBe(128);
    const after = attributeOf(batch, TEXT_PLANE_ATTRIBUTE);
    expect(after).not.toBe(before);
    expect(planeXs(batch).slice(0, 2)).toEqual([0, 1]);
    expect(planeXs(batch)[54]).toBe(102);
  });

  test('dispose takes the mesh out of its parent; the table and material go with its last batch', () => {
    const table = newTable(0, true, 0, false);
    const first = new TextBatch(table, getTextCellKey(0, 0));
    const second = new TextBatch(table, getTextCellKey(40, 0));
    expect([first.table, second.table, second.mesh.material]).toEqual([
      table.table,
      table.table,
      first.mesh.material,
    ]);
    const scene = new THREE.Scene();
    scene.add(first.mesh);
    let tableDisposed = false;
    let materialDisposed = false;
    table.table.texture.addEventListener('dispose', () => (tableDisposed = true));
    table.material.addEventListener('dispose', () => (materialDisposed = true));
    first.dispose();
    expect(first.mesh.parent).toBeNull();
    expect([tableDisposed, materialDisposed, table.batches.size]).toEqual([false, false, 1]);
    second.dispose();
    expect([tableDisposed, materialDisposed, table.batches.size]).toEqual([true, true, 0]);
  });

  test('rows come from the shared table: two cells’ texts never share one', () => {
    const table = newTable(0, true, 0, false);
    const a = new TextBatch(table, getTextCellKey(0, 0)).addText(fakeText('a'))!;
    const b = new TextBatch(table, getTextCellKey(40, 0)).addText(fakeText('b'))!;
    expect([a.row, b.row, table.table.usedRows]).toEqual([0, 1, 2]);
  });

  test('a cell’s bound: the union of its texts’ spheres, kept as they change, frustum culled', () => {
    const batch = newBatch(0, true, 0, getTextCellKey(0, 0));
    expect(batch.cell).toEqual({ x: 0, z: 0 });
    expect(batch.mesh.frustumCulled).toBe(true);
    const a = add(batch, 'a', 2, 0);
    const b = add(batch, 'b', 2, 0);
    batch.setSphere(a, 0, 1, 0, 1);
    batch.setSphere(b, 10, 1, 0, 2);
    batch.flush();
    const sphere = batch.mesh.geometry.boundingSphere!;
    // The box -1..12 on x: its centre 5.5, reaching b's far side (4.5 + 2)
    expect([sphere.center.x, sphere.center.y, sphere.center.z]).toEqual([5.5, 1, 0]);
    expect(sphere.radius).toBeCloseTo(6.5);
    batch.removeText(b);
    batch.compact();
    batch.flush();
    expect([sphere.center.x, sphere.radius]).toEqual([0, 1]);
    batch.removeText(a);
    batch.flush();
    expect(sphere.radius).toBe(-1);
  });

  test('a dynamic batch keeps no bound: drawn whole', () => {
    const batch = newBatch();
    expect([batch.cell, batch.mesh.frustumCulled]).toEqual([null, false]);
    const slot = add(batch, 'a', 2, 0);
    batch.setSphere(slot, 5, 5, 5, 5);
    batch.flush();
    expect(batch.mesh.geometry.boundingSphere!.radius).toBe(-1);
    expect(slot.sphereRadius).toBeNaN();
  });

  test('the material: its variant’s blend state, depth test and side', () => {
    const plane = newBatch(getTextVariant('PLANE', 'WORLD', 'ALPHA_TO_COVERAGE'), false, 3);
    const material = plane.mesh.material;
    expect([material.transparent, material.alphaToCoverage, material.depthWrite]).toEqual([
      false,
      true,
      true,
    ]);
    expect([material.depthTest, material.side, plane.mesh.renderOrder]).toEqual([
      false,
      THREE.FrontSide,
      3,
    ]);
    const billboard = newBatch(getTextVariant('BILLBOARD', 'SCREEN', 'BLEND'), true, 0);
    const blended = billboard.mesh.material;
    expect([blended.transparent, blended.premultipliedAlpha, blended.depthWrite]).toEqual([
      true,
      true,
      false,
    ]);
    expect([blended.alphaToCoverage, blended.side]).toEqual([false, THREE.DoubleSide]);
    expect(billboard.mesh.frustumCulled).toBe(false);
  });
});

describe('the effects’ graph', () => {
  test('every effect set builds its vertex stage; its table as wide as its layout', () => {
    for (let bits = 0; bits <= TEXT_VARIANT_EFFECTS_MASK; bits += TEXT_EFFECT_BITS.outline) {
      const table = newTable(TEXT_VARIANT_BLEND | bits);
      expect(table.table.texelsPerRow).toBe(4 + getTextEffectLayout(bits).texels);
      table.dispose();
    }
  });

  test('the edge: every read each effect set needs is in its layout', () => {
    const f = (value: number) => float(value) as unknown as Node<'float'>;
    for (let bits = 0; bits <= TEXT_VARIANT_EFFECTS_MASK; bits += TEXT_EFFECT_BITS.outline) {
      const layout = getTextEffectLayout(bits);
      const table = new TextTable(4 + layout.texels);
      const reads = new TextEffectReads(table, int(0) as unknown as Node<'int'>, layout);
      const edge = applyTextEdgeEffects(
        bits,
        reads,
        { distance: f(0.6), trueDistance: f(0.6), shadowDistance: f(0.4) },
        f(4),
        vec3(1, 1, 1) as unknown as Node<'vec3'>
      );
      expect(edge.coverage).toBeTruthy();
      expect(edge.rgb).toBeTruthy();
      if (bits & TEXT_EFFECT_BITS.shadow) {
        const v4 = (x: number) => vec4(x, x, 1, 1) as unknown as Node<'vec4'>;
        const quad = growTextShadowQuad(
          reads,
          v4(0),
          v4(0.5),
          vec2(1, 0) as unknown as Node<'vec2'>
        );
        expect([quad.local, quad.uv, quad.shadowUv].every(Boolean)).toBe(true);
      }
    }
    // A value the variant doesn't have is a build error, named
    const outline = getTextEffectLayout(TEXT_EFFECT_BITS.outline);
    const reads = new TextEffectReads(
      new TextTable(4 + outline.texels),
      int(0) as unknown as Node<'int'>,
      outline
    );
    expect(() => reads.fragment('pulseMix')).toThrow(/pulseMix/);
    expect(() => reads.vertex('shadowOffsetX')).toThrow(/shadowOffsetX/);
  });

  test('the plate’s coverage and the distance fade build from their reads', () => {
    const layout = getTextEffectLayout(TEXT_EFFECT_BITS.plate | TEXT_EFFECT_BITS.distanceFade);
    const reads = new TextEffectReads(
      new TextTable(4 + layout.texels),
      int(0) as unknown as Node<'int'>,
      layout
    );
    const fade = getTextDistanceFade(reads, vec3(0, 0, 0) as unknown as Node<'vec3'>);
    const coverage = getTextPlateCoverage(
      vec2(0.5, 0.2) as unknown as Node<'vec2'>,
      vec4(1, 0.5, 0.25, 1) as unknown as Node<'vec4'>
    );
    expect([fade, coverage].every(Boolean)).toBe(true);
    expect(() => reads.vertex('fadeNear')).not.toThrow();
    expect(() => reads.vertex('plateRadius')).not.toThrow();
  });

  test('a pool’s motion builds from its reads; the motion variant’s material with every effect', () => {
    const layout = getTextEffectLayout(TEXT_EFFECT_BITS.motion);
    const reads = new TextEffectReads(
      new TextTable(4 + layout.texels),
      int(0) as unknown as Node<'int'>,
      layout
    );
    const motion = applyTextMotion(reads, vec2(1, 2) as unknown as Node<'vec2'>);
    expect([motion.local, motion.opacity].every(Boolean)).toBe(true);
    expect(() => reads.vertex('fadeNear')).toThrow(/fadeNear/);
    const all = TEXT_VARIANT_BLEND | TEXT_VARIANT_SCREEN | 1 | TEXT_VARIANT_EFFECTS_MASK;
    const table = newTable(all);
    expect(table.table.texelsPerRow).toBe(4 + 12);
    table.dispose();
  });

  test('the fragment stage loads its values from the table, not a varying per texel', () => {
    const layout = getTextEffectLayout(TEXT_VARIANT_EFFECTS_MASK);
    const reads = new TextEffectReads(
      new TextTable(4 + layout.texels),
      int(0) as unknown as Node<'int'>,
      layout
    );
    type Swizzle = { node: { isTextureNode?: boolean; isVaryingNode?: boolean } };
    const glow = reads.fragmentColor('glowColor') as unknown as Swizzle;
    const shadow = reads.fragment('shadowSoftness') as unknown as Swizzle;
    expect(glow.node.isTextureNode).toBe(true);
    expect(shadow.node.isTextureNode).toBe(true);
    expect(glow.node.isVaryingNode).toBeUndefined();
    // One load per texel and stage: a second read of the texel reuses it
    expect((reads.fragmentColor('glowColor') as unknown as Swizzle).node).toBe(glow.node);
  });
});

describe('TextTable', () => {
  const identity = new THREE.Matrix4();

  test('rows: reused last freed first, a write only when it differs', () => {
    const table = new TextTable();
    expect([table.allocateRow(), table.allocateRow(), table.allocateRow()]).toEqual([0, 1, 2]);
    table.freeRow(1);
    table.freeRow(0);
    expect(table.usedRows).toBe(1);
    expect(table.allocateRow()).toBe(0);
    const matrix = new THREE.Matrix4().makeTranslation(1, 2, 3);
    expect(table.writeRow(2, matrix, 1, 0.5, 0, 1)).toBe(true);
    table.flush();
    expect(table.isDirty).toBe(false);
    expect(table.writeRow(2, matrix, 1, 0.5, 0, 1)).toBe(false);
    expect(table.isDirty).toBe(false);
    const o = 2 * TEXT_TABLE_BASE_FLOATS;
    // Row-major: x row, y row, z row (translation last), then the colour
    expect(Array.from(table.data.subarray(o, o + 16))).toEqual([
      1, 0, 0, 1, 0, 1, 0, 2, 0, 0, 1, 3, 1, 0.5, 0, 1,
    ]);
  });

  test('flush marks the texture for upload only after a change', () => {
    const table = new TextTable();
    const version = table.texture.version;
    table.flush();
    expect(table.texture.version).toBe(version);
    table.writeRow(table.allocateRow(), identity, 1, 1, 1, 1);
    table.flush();
    expect(table.texture.version).toBe(version + 1);
  });

  test('grows by doubling its lines, the rows kept and the graph’s nodes re-pointed', () => {
    const table = new TextTable();
    const node = table.readTexel(int(0) as unknown as Node<'int'>, 3) as unknown as {
      value: THREE.Texture;
    };
    const first = table.texture;
    expect([first.image.width, first.image.height]).toEqual([
      TEXT_TABLE_ROWS_PER_LINE * TEXT_TABLE_BASE_TEXELS,
      1,
    ]);
    for (let i = 0; i < TEXT_TABLE_ROWS_PER_LINE; i++) table.allocateRow();
    table.writeRow(5, identity, 0.25, 0, 0, 1);
    expect(table.allocateRow()).toBe(TEXT_TABLE_ROWS_PER_LINE);
    expect(table.texture).not.toBe(first);
    expect(table.texture.image.height).toBe(2);
    expect(node.value).toBe(table.texture);
    expect(table.data[5 * TEXT_TABLE_BASE_FLOATS + 12]).toBe(0.25);
    expect(table.capacity).toBe(2 * TEXT_TABLE_ROWS_PER_LINE);
  });

  test('refuses a row past the maximum', () => {
    const table = new TextTable(
      TEXT_TABLE_BASE_TEXELS,
      TEXT_TABLE_MAX_ROWS / TEXT_TABLE_ROWS_PER_LINE
    );
    table.rowCount = TEXT_TABLE_MAX_ROWS;
    expect(table.allocateRow()).toBe(-1);
  });
});

describe('the variants', () => {
  test('AUTO blends (alpha to coverage only when asked)', () => {
    expect(resolveTextBlend('AUTO')).toBe('BLEND');
    expect(resolveTextBlend('ALPHA_TO_COVERAGE')).toBe('ALPHA_TO_COVERAGE');
    expect(resolveTextBlend('BLEND')).toBe('BLEND');
  });

  test('the bits and their words', () => {
    const variant = getTextVariant('BILLBOARD_Y', 'SCREEN', 'BLEND');
    expect(variant).toBe(2 | TEXT_VARIANT_SCREEN | TEXT_VARIANT_BLEND);
    expect(describeTextVariant(variant)).toBe('BILLBOARD_Y · SCREEN · BLEND');
    expect(describeTextVariant(0)).toBe('PLANE · WORLD · ALPHA_TO_COVERAGE');
  });
});

// p395 Phase 2 step 5: a dynamic font's tables draw from its pages
describe("a dynamic font's pages", () => {
  /** Linear filtered, as the pages are (`GlyphPageGpu.ts`): a nearest one builds a load */
  const createPages = () => {
    const pages = new THREE.DataArrayTexture(null, 2048, 2048, 1);
    pages.minFilter = THREE.LinearFilter;
    pages.magFilter = THREE.LinearFilter;
    return pages;
  };

  /** A font of a 512² atlas whose pages are `pages`; the growth listeners kept */
  const createPagedFont = (pages: THREE.DataArrayTexture) => {
    const listeners = new Set<(texture: THREE.DataArrayTexture) => void>();
    const paged = { ...font, id: 'paged', atlasWidth: 512, atlasHeight: 512 } as FontData;
    setDynamicFontHandle(paged, {
      getPages: () => ({
        texture: pages,
        pageSize: 2048,
        onTexture: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      }),
      requestGlyph: () => false,
      useGlyphs: () => {},
      dispose: () => {},
    });
    return { paged, listeners };
  };

  const shaderOf = (table: TextBatchTable) =>
    buildShader(table.material, new TextBatch(table, TEXT_DYNAMIC_CELL).mesh.geometry);

  test('samples the array texture at a flat layer, the tile decoded in the vertex stage', () => {
    const { paged } = createPagedFont(createPages());
    const shader = shaderOf(
      new TextBatchTable(paged, {
        key: 'k',
        variant: TEXT_VARIANT_BLEND,
        depthTest: true,
        renderOrder: 0,
        isDynamic: true,
      })
    );
    expect(shader).toMatch(/texture_2d_array<f32>/);
    expect(shader).toMatch(/@interpolate\( flat \) vTextLayer : f32/);
    expect(shader).toMatch(/textureSample\( \w+, \w+_sampler, vTextUv, i32\( vTextLayer \) \)/);
    // The page from u ÷ 2, a runtime glyph's u less it; an atlas glyph's tile scaled into page
    // 0's corner (512 of 2048); the layer the page less 1
    expect(shader).toMatch(/floor\( \( textAtlas\.x \/ 2\.0 \) \)/);
    expect(shader).toMatch(/textAtlas\.xy \* vec2<f32>\( 0\.25, 0\.25 \)/);
    expect(shader).toMatch(/vTextLayer = max\( \( \w+ - 1\.0 \), 0\.0 \)/);
    // The screen range in page pixels: pxRange 8 of 2048
    expect(shader).toMatch(/vec2<f32>\( 0\.00390625, 0\.00390625 \)/);
  });

  test("a shadow's samples are clamped into the decoded tile, both on the glyph's layer", () => {
    const { paged } = createPagedFont(createPages());
    const shader = shaderOf(
      new TextBatchTable(paged, {
        key: 'k',
        variant: TEXT_VARIANT_BLEND | TEXT_EFFECT_BITS.shadow,
        depthTest: true,
        renderOrder: 0,
        isDynamic: true,
      })
    );
    const samples = shader.match(/textureSample\([^;]*vTextTile[^;]*i32\( vTextLayer \) \)/g);
    expect(samples).toHaveLength(2);
    // Half a texel of a page
    expect(samples![0]).toMatch(/0\.000244140625/);
  });

  test("a static font's graph samples its atlas: no array, no layer", () => {
    const shader = shaderOf(newTable(TEXT_VARIANT_BLEND));
    expect(shader).toMatch(/texture_2d<f32>/);
    expect(shader).not.toMatch(/texture_2d_array|vTextLayer|textAtlas\.x \/ 2\.0/);
  });

  test('a growth re-points the material at the new texture; the table’s dispose stops listening', () => {
    const pages = createPages();
    const { paged, listeners } = createPagedFont(pages);
    const table = new TextBatchTable(paged, {
      key: 'k',
      variant: TEXT_VARIANT_BLEND,
      depthTest: true,
      renderOrder: 0,
      isDynamic: true,
    });
    const pagesNode = (table.material as unknown as { pagesNode: { value: THREE.Texture } })
      .pagesNode;
    expect(pagesNode.value).toBe(pages);
    const grown = createPages();
    for (const listener of listeners) listener(grown);
    expect(pagesNode.value).toBe(grown);
    table.dispose();
    expect(listeners.size).toBe(0);
  });
});
