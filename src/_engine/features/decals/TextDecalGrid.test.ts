import { int } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import {
  buildTextDecalGrid,
  TEXT_DECAL_CELL_GLYPHS,
  TEXT_DECAL_GRID_MAX_CELLS,
  TEXT_DECAL_GRID_MAX_LINES,
  TEXT_DECAL_GRID_WIDTH,
  TextDecalGridBuffer,
  TextDecalGridStore,
} from './TextDecalGrid';
import type { TextDecalGlyphs, TextDecalPlacement } from './TextDecalLayout';

/** `count` glyphs of 1 × 1 em, each `advance` em after the last, the box their advances' */
const createGlyphs = (count: number, advance = 1): TextDecalGlyphs => {
  const planeRects = new Float32Array(count * 4);
  const atlasRects = new Float32Array(count * 4);
  for (let g = 0; g < count; g++) {
    planeRects.set([g * advance, 0, 1, 1], g * 4);
    // Tiles of 0.01 × 0.02 of the atlas: 0.01 across and 0.02 up per em
    atlasRects.set([g * 0.01, 0.5, 0.01, 0.02], g * 4);
  }
  return {
    count,
    planeRects,
    atlasRects,
    minX: 0,
    minY: 0,
    maxX: (count - 1) * advance + 1,
    maxY: 1,
  };
};

type Box = Pick<TextDecalPlacement, 'width' | 'height' | 'scale' | 'align'>;
const build = (glyphs: TextDecalGlyphs, box: Partial<Box> = {}) =>
  buildTextDecalGrid(
    glyphs,
    { width: 2, height: 1, scale: 1, align: 'CENTER', ...box },
    new TextDecalGridBuffer()
  );

/** The glyph indices a cell lists */
const cellOf = (grid: TextDecalGridBuffer, col: number, row: number) => {
  const o = (grid.glyphCount * 2 + row * grid.cols + col) * 4;
  return [...grid.floats.subarray(o, o + TEXT_DECAL_CELL_GLYPHS)].filter((i) => i >= 0);
};

describe('buildTextDecalGrid', () => {
  it('writes each glyph’s rect in the box’s 0..1 and its tile, then the cells listing them', () => {
    const grid = build(createGlyphs(2));
    expect(grid.glyphCount).toBe(2);
    // The second glyph: the box's right half
    expect(grid.floats.subarray(8, 16)).toEqual(
      new Float32Array([0.5, 0, 0.5, 1, 0.01, 0.5, 0.01, 0.02])
    );
    // Cells half a glyph each way: 4 × 2, each in one glyph
    expect([grid.cols, grid.rows, grid.texels]).toEqual([4, 2, 4 + 8]);
    expect(cellOf(grid, 0, 0)).toEqual([0]);
    expect(cellOf(grid, 3, 1)).toEqual([1]);
    expect(grid.dropped).toBe(0);
    // The atlas UV per box unit: 0.01 per half box across, 0.02 per box up
    expect(grid.atlasScaleU).toBeCloseTo(0.02, 6);
    expect(grid.atlasScaleV).toBeCloseTo(0.02, 6);
  });

  it('places the text as the flat path does, and leaves out a glyph outside the box', () => {
    const left = build(createGlyphs(2), { width: 4, height: 2, align: 'LEFT' });
    expect([...left.floats.subarray(0, 4)]).toEqual([0, 0.25, 0.25, 0.5]);
    // At 1 m per em in a 1 m box, left aligned: the second glyph starts at the box's right edge
    const cut = build(createGlyphs(2), { width: 1, align: 'LEFT' });
    expect(cut.glyphCount).toBe(1);
    expect(build(createGlyphs(0)).glyphCount).toBe(0);
    expect(build(createGlyphs(2), { width: 0 }).glyphCount).toBe(0);
  });

  it('lists a glyph in every cell it overlaps', () => {
    // Glyphs a half em apart: each overlaps its neighbours
    const grid = build(createGlyphs(3, 0.5));
    for (let c = 0; c < grid.cols; c++) {
      const listed = cellOf(grid, c, 0);
      const x0 = c / grid.cols;
      const x1 = (c + 1) / grid.cols;
      // The text is 2 em in a 2 m box: glyph g covers [g / 4, g / 4 + 1 / 2]
      const expected = [0, 1, 2].filter((g) => g / 4 < x1 && g / 4 + 0.5 > x0);
      expect(listed).toEqual(expected);
    }
  });

  it('doubles the columns for a cell over its glyphs, then drops the rest', () => {
    // Six glyphs a tenth of an em apart: all six overlap the middle, so no column count helps
    const refined = build(createGlyphs(6, 0.1));
    expect(refined.dropped).toBeGreaterThan(0);
    // 4 columns doubled three times
    expect(refined.cols).toBe(32);
    for (let c = 0; c < refined.cols; c++) {
      expect(cellOf(refined, c, 0).length).toBeLessThanOrEqual(TEXT_DECAL_CELL_GLYPHS);
    }
    // Four overlapping at most: refined until no cell lists more, nothing dropped
    const fits = build(createGlyphs(4, 0.3));
    expect(fits.dropped).toBe(0);
  });

  it('keeps a long text within the most cells', () => {
    const grid = build(createGlyphs(3000), { width: 3000 });
    expect(grid.glyphCount).toBe(3000);
    expect(grid.cols * grid.rows).toBeLessThanOrEqual(TEXT_DECAL_GRID_MAX_CELLS);
    expect(grid.texels).toBe(6000 + grid.cols * grid.rows);
  });
});

describe('TextDecalGridStore', () => {
  const values = (texels: number, value: number) => new Float32Array(texels * 4).fill(value);

  it('gives a place a span, keeps it while its grid fits and moves it when it doesn’t', () => {
    const store = new TextDecalGridStore();
    expect(store.allocate(0, 10)).toBe(0);
    expect(store.allocate(1, 5)).toBe(10);
    expect(store.allocate(0, 8)).toBe(0);
    expect(store.getSpanStart(0)).toBe(0);
    // Larger: a new span at the end, the old one free for the next that fits
    expect(store.allocate(0, 12)).toBe(15);
    expect(store.allocate(2, 4)).toBe(0);
    expect(store.end).toBe(27);
    expect(store.allocate(3, 0)).toBe(-1);
    expect(store.getSpanStart(4)).toBe(-1);
  });

  it('merges freed runs and lowers its end by a run ending there', () => {
    const store = new TextDecalGridStore();
    store.allocate(0, 4);
    store.allocate(1, 4);
    store.allocate(2, 4);
    store.release(0);
    store.release(1);
    // The two merged: a span of 8 fits at 0
    expect(store.allocate(3, 8)).toBe(0);
    store.release(2);
    expect(store.end).toBe(8);
    // Freed below a span, then that span: back to empty
    store.allocate(4, 2);
    store.release(3);
    store.release(4);
    expect(store.end).toBe(0);
  });

  it('writes only what differs, and uploads on a flush', () => {
    const store = new TextDecalGridStore();
    store.flush();
    const version = store.texture.version;
    expect(store.write(3, values(2, 1), 2)).toBe(true);
    expect([...store.data.subarray(12, 20)]).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    store.flush();
    expect(store.texture.version).toBe(version + 1);
    expect(store.write(3, values(2, 1), 2)).toBe(false);
    expect(store.isDirty).toBe(false);
  });

  it('grows by doubling its lines, its texels kept and its reads re-pointed', () => {
    const store = new TextDecalGridStore();
    const read = store.readTexel(int(0) as unknown as Node<'int'>) as unknown as {
      value: unknown;
    };
    store.allocate(0, 4);
    store.write(0, values(4, 7), 4);
    const first = store.texture;
    expect(store.allocate(1, TEXT_DECAL_GRID_WIDTH * 2)).toBe(4);
    expect(store.capacity).toBe(TEXT_DECAL_GRID_WIDTH * 4);
    expect(store.texture).not.toBe(first);
    expect(store.texture.image.height).toBe(4);
    expect(read.value).toBe(store.texture);
    expect(store.data[15]).toBe(7);
  });

  it('refuses a span past its most lines, the place’s old span kept', () => {
    const store = new TextDecalGridStore();
    store.allocate(0, 4);
    expect(store.allocate(0, TEXT_DECAL_GRID_WIDTH * TEXT_DECAL_GRID_MAX_LINES)).toBe(-1);
    expect(store.getSpanStart(0)).toBe(0);
    expect(store.capacity).toBe(TEXT_DECAL_GRID_WIDTH);
  });
});
