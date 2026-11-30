// Text decals' glyph grid (p397 D2, Phase 2: curved targets): a decal on a surface that isn't flat
// keeps its surface's patch, its `uv` 0..1 over the decal's box, and the fragment finds the glyphs
// under a pixel through a grid over the box: a cell lists the glyphs overlapping it (at most
// `TEXT_DECAL_CELL_GLYPHS`), so a pixel samples one or two glyphs, not the whole text. The build is
// pure (`buildTextDecalGrid`: the glyphs' rects in the box's 0..1, the cells' lists); a pool's
// `TextDecalGridStore` keeps each place's span in an RGBA32F texture the material reads with
// `textureLoad`. The grid is in box space, so a rebuild on a moving target writes the same floats
// and uploads nothing.
//
// A span: 2 texels a glyph (its rect in the box `x, y, width, height`, y up; its atlas tile `u, v,
// width, height`, v from the top), then a texel a cell, row by row from the box's bottom left (four
// glyph indices into the span, -1 past the cell's last).
import * as THREE from 'three/webgpu';
import { int, ivec2, textureLoad } from 'three/tsl';
import type { Node } from 'three/webgpu';
import {
  getTextDecalOffset,
  type TextDecalGlyphs,
  type TextDecalPlacement,
} from './TextDecalLayout';

/**
 * The most glyphs a cell lists (one texel of indices): a pixel samples at most these.
 * @internal
 */
export const TEXT_DECAL_CELL_GLYPHS = 4;
/**
 * The most cells a decal's grid has.
 * @internal
 */
export const TEXT_DECAL_GRID_MAX_CELLS = 4096;
/**
 * The store texture's width in texels (a power of two: the graph splits an index with a shift).
 * @internal
 */
export const TEXT_DECAL_GRID_WIDTH = 512;
const GRID_WIDTH_SHIFT = 9;
/**
 * The store texture's most lines (WebGL2's smallest 2D size limit is 2048): 2^20 texels.
 * @internal
 */
export const TEXT_DECAL_GRID_MAX_LINES = 2048;
/** Texels a glyph takes in a span */
const GLYPH_TEXELS = 2;
/** How many times a cell over its glyphs doubles the columns before glyphs are dropped */
const MAX_REFINES = 3;

/**
 * A decal's grid as `buildTextDecalGrid` wrote it: the span's floats and what the material's row
 * names.
 * @internal
 */
export class TextDecalGridBuffer {
  /** The span's floats, 4 a texel; grows by doubling. */
  floats = new Float32Array(256);
  /** Glyphs in the span (those with something inside the box). */
  glyphCount = 0;
  /** The grid's columns across the box. */
  cols = 0;
  /** The grid's rows up the box. */
  rows = 0;
  /** The span's texels: 2 a glyph, then 1 a cell. */
  texels = 0;
  /** Glyph entries left out of cells already listing `TEXT_DECAL_CELL_GLYPHS`. */
  dropped = 0;
  /** The atlas UV per box unit across (the same for every glyph of a font): the material's
   * derivatives. */
  atlasScaleU = 0;
  /** The atlas UV per box unit up, as `atlasScaleU`. */
  atlasScaleV = 0;

  /** An empty buffer, room for 64 texels. */
  constructor() {}

  /** Room for `texels` texels, the floats kept. */
  reserve(texels: number) {
    if (this.floats.length >= texels * 4) return;
    let length = this.floats.length;
    while (length < texels * 4) length *= 2;
    const floats = new Float32Array(length);
    floats.set(this.floats);
    this.floats = floats;
  }
}

/** Glyphs listed per cell while building, reused */
const cellCounts = new Uint8Array(TEXT_DECAL_GRID_MAX_CELLS);
const offset = { x: 0, y: 0 };

/**
 * Builds a decal's grid into `out`: each glyph with something inside the box as its rect in the
 * box's 0..1 and its atlas tile, and the cells over the box (about half the glyphs' mean size each
 * way, at most `TEXT_DECAL_GRID_MAX_CELLS`), each listing the glyphs overlapping it. A cell over
 * `TEXT_DECAL_CELL_GLYPHS` doubles the columns (a few times, within the most cells), then lists the
 * first ones and counts the rest in `dropped`. The text placed as the flat path's
 * (`getTextDecalOffset`).
 * @internal
 * @returns `out` (`glyphCount` 0: no glyph in the box)
 */
export const buildTextDecalGrid = (
  glyphs: TextDecalGlyphs,
  box: Pick<TextDecalPlacement, 'width' | 'height' | 'scale' | 'align'>,
  out: TextDecalGridBuffer
) => {
  const { width, height, scale } = box;
  const { x: offsetX, y: offsetY } = getTextDecalOffset(glyphs, box, offset);
  out.glyphCount = 0;
  out.cols = 0;
  out.rows = 0;
  out.texels = 0;
  out.dropped = 0;
  out.atlasScaleU = 0;
  out.atlasScaleV = 0;
  if (!(width > 0) || !(height > 0)) return out;
  out.reserve(glyphs.count * GLYPH_TEXELS);
  let floats = out.floats;
  let count = 0;
  let sumW = 0;
  let sumH = 0;
  let widest = 0;
  for (let g = 0; g < glyphs.count; g++) {
    const o = g * 4;
    const pw = (glyphs.planeRects[o + 2] * scale) / width;
    const ph = (glyphs.planeRects[o + 3] * scale) / height;
    const x0 = (glyphs.planeRects[o] * scale + offsetX) / width + 0.5;
    const y0 = (glyphs.planeRects[o + 1] * scale + offsetY) / height + 0.5;
    if (!(pw > 0) || !(ph > 0) || x0 >= 1 || y0 >= 1 || x0 + pw <= 0 || y0 + ph <= 0) continue;
    const f = count * GLYPH_TEXELS * 4;
    floats[f] = x0;
    floats[f + 1] = y0;
    floats[f + 2] = pw;
    floats[f + 3] = ph;
    floats[f + 4] = glyphs.atlasRects[o];
    floats[f + 5] = glyphs.atlasRects[o + 1];
    floats[f + 6] = glyphs.atlasRects[o + 2];
    floats[f + 7] = glyphs.atlasRects[o + 3];
    // The widest glyph's ratio: the least rounding
    if (pw > widest) {
      widest = pw;
      out.atlasScaleU = glyphs.atlasRects[o + 2] / pw;
      out.atlasScaleV = glyphs.atlasRects[o + 3] / ph;
    }
    sumW += pw;
    sumH += ph;
    count++;
  }
  if (!count) return out;
  out.glyphCount = count;
  // Cells about half the mean glyph each way, within the most cells
  let cols = Math.max(1, Math.ceil((2 * count) / sumW));
  let rows = Math.max(1, Math.ceil((2 * count) / sumH));
  if (cols * rows > TEXT_DECAL_GRID_MAX_CELLS) {
    const shrink = Math.sqrt(TEXT_DECAL_GRID_MAX_CELLS / (cols * rows));
    cols = Math.max(1, Math.floor(cols * shrink));
    rows = Math.max(1, Math.floor(TEXT_DECAL_GRID_MAX_CELLS / cols));
  }
  for (let refine = 0; ; refine++) {
    if (countCells(floats, count, cols, rows) <= TEXT_DECAL_CELL_GLYPHS) break;
    if (refine === MAX_REFINES || cols * 2 * rows > TEXT_DECAL_GRID_MAX_CELLS) break;
    cols *= 2;
  }
  const cellStart = count * GLYPH_TEXELS;
  out.reserve(cellStart + cols * rows);
  floats = out.floats;
  floats.fill(-1, cellStart * 4, (cellStart + cols * rows) * 4);
  cellCounts.fill(0, 0, cols * rows);
  let dropped = 0;
  for (let i = 0; i < count; i++) {
    const f = i * GLYPH_TEXELS * 4;
    const c0 = Math.max(0, Math.floor(floats[f] * cols));
    const c1 = Math.min(cols - 1, Math.ceil((floats[f] + floats[f + 2]) * cols) - 1);
    const r0 = Math.max(0, Math.floor(floats[f + 1] * rows));
    const r1 = Math.min(rows - 1, Math.ceil((floats[f + 1] + floats[f + 3]) * rows) - 1);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const cell = r * cols + c;
        const listed = cellCounts[cell];
        if (listed === TEXT_DECAL_CELL_GLYPHS) {
          dropped++;
          continue;
        }
        floats[(cellStart + cell) * 4 + listed] = i;
        cellCounts[cell] = listed + 1;
      }
    }
  }
  out.cols = cols;
  out.rows = rows;
  out.texels = cellStart + cols * rows;
  out.dropped = dropped;
  return out;
};

/** The most glyphs a cell of a `cols` × `rows` grid overlaps */
const countCells = (floats: Float32Array, count: number, cols: number, rows: number) => {
  cellCounts.fill(0, 0, cols * rows);
  let most = 0;
  for (let i = 0; i < count; i++) {
    const f = i * GLYPH_TEXELS * 4;
    const c0 = Math.max(0, Math.floor(floats[f] * cols));
    const c1 = Math.min(cols - 1, Math.ceil((floats[f] + floats[f + 2]) * cols) - 1);
    const r0 = Math.max(0, Math.floor(floats[f + 1] * rows));
    const r1 = Math.min(rows - 1, Math.ceil((floats[f + 1] + floats[f + 3]) * rows) - 1);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const listed = ++cellCounts[r * cols + c];
        if (listed > most) most = listed;
      }
    }
  }
  return most;
};

/**
 * A pool's grids: a span per place in an RGBA32F texture `TEXT_DECAL_GRID_WIDTH` texels wide,
 * growing in height by doubling. A place keeps its span while its grid fits in it; a larger one
 * frees it (merged with its free neighbours) and takes the first free run that fits, else the end.
 * The texture uploads whole when a write changed it (three r187 ignores `updateRanges`, as the
 * text table's header says).
 * @internal
 */
export class TextDecalGridStore {
  /** The texels' floats; its length is the texture's. */
  data: Float32Array;
  /** The texture the graph reads (replaced when the store grows). */
  texture: THREE.DataTexture;
  /** Texels below the last span's end. */
  end = 0;
  /** Changed since the last `flush`. */
  isDirty = false;

  /** Each place's span, by place index (length 0: none) */
  private readonly spanStarts: number[] = [];
  private readonly spanLengths: number[] = [];
  /** Free runs below `end`, by start, none adjacent */
  private readonly freeStarts: number[] = [];
  private readonly freeLengths: number[] = [];
  /** The graph's texture nodes: re-pointed at a grown texture */
  private readonly nodes: { value: THREE.Texture }[] = [];

  /** An empty store of `lines` lines. */
  constructor(lines = 1) {
    this.data = new Float32Array(TEXT_DECAL_GRID_WIDTH * lines * 4);
    this.texture = createGridTexture(this.data, lines);
  }

  /** Texels the texture has room for. */
  get capacity() {
    return this.data.length / 4;
  }

  /** A place's span start, or -1 without one. */
  getSpanStart(place: number) {
    return this.spanLengths[place] ? this.spanStarts[place] : -1;
  }

  /**
   * A span of at least `texels` (1 or more) for a place: its own when it fits, else a new one (its
   * old freed).
   * @returns the span's start, or -1 when the store is at `TEXT_DECAL_GRID_MAX_LINES` (the place's
   * old span kept) or `texels` is under 1
   */
  allocate(place: number, texels: number) {
    if (!(texels >= 1)) return -1;
    if ((this.spanLengths[place] ?? 0) >= texels) return this.spanStarts[place];
    const start = this.take(texels);
    if (start < 0) return -1;
    this.release(place);
    this.spanStarts[place] = start;
    this.spanLengths[place] = texels;
    return start;
  }

  /** Frees a place's span. */
  release(place: number) {
    const length = this.spanLengths[place] ?? 0;
    if (!length) return;
    this.spanLengths[place] = 0;
    this.free(this.spanStarts[place], length);
  }

  /**
   * Writes `texels` texels of `values` from texel `start`, when they differ from what's there;
   * marks the store dirty then.
   * @returns whether the store changed
   */
  write(start: number, values: Float32Array, texels: number) {
    const data = this.data;
    const o = start * 4;
    const count = texels * 4;
    let isChanged = false;
    for (let i = 0; i < count; i++) {
      if (data[o + i] !== values[i]) {
        data[o + i] = values[i];
        isChanged = true;
      }
    }
    if (isChanged) this.isDirty = true;
    return isChanged;
  }

  /** Texel `index` (an int node) as a graph read; the node follows the store when it grows. */
  readTexel(index: Node<'int'>): Node<'vec4'> {
    const x = index.bitAnd(int(TEXT_DECAL_GRID_WIDTH - 1));
    const y = index.shiftRight(int(GRID_WIDTH_SHIFT));
    const node = textureLoad(this.texture, ivec2(x, y));
    this.nodes.push(node as unknown as { value: THREE.Texture });
    return node as unknown as Node<'vec4'>;
  }

  /** Uploads the texels when they changed (the whole texture). */
  flush() {
    if (!this.isDirty) return;
    this.texture.needsUpdate = true;
    this.isDirty = false;
  }

  /** Frees the texture. */
  dispose() {
    this.texture.dispose();
  }

  /** The first free run of `texels`, else the end (grown as needed); -1 past the most lines */
  private take(texels: number) {
    const starts = this.freeStarts;
    const lengths = this.freeLengths;
    for (let i = 0; i < starts.length; i++) {
      if (lengths[i] < texels) continue;
      const start = starts[i];
      if (lengths[i] === texels) {
        starts.splice(i, 1);
        lengths.splice(i, 1);
      } else {
        starts[i] += texels;
        lengths[i] -= texels;
      }
      return start;
    }
    // No free run ends at `end` (`free` lowers it past one)
    const start = this.end;
    const needed = start + texels;
    if (needed > TEXT_DECAL_GRID_WIDTH * TEXT_DECAL_GRID_MAX_LINES) return -1;
    while (needed > this.capacity) this.grow();
    this.end = needed;
    return start;
  }

  /** Gives a run back, merged with its free neighbours; one ending at `end` lowers it */
  private free(start: number, length: number) {
    const starts = this.freeStarts;
    const lengths = this.freeLengths;
    let i = 0;
    while (i < starts.length && starts[i] < start) i++;
    starts.splice(i, 0, start);
    lengths.splice(i, 0, length);
    if (i + 1 < starts.length && starts[i] + lengths[i] === starts[i + 1]) {
      lengths[i] += lengths[i + 1];
      starts.splice(i + 1, 1);
      lengths.splice(i + 1, 1);
    }
    if (i > 0 && starts[i - 1] + lengths[i - 1] === starts[i]) {
      lengths[i - 1] += lengths[i];
      starts.splice(i, 1);
      lengths.splice(i, 1);
      i--;
    }
    if (starts[i] + lengths[i] === this.end) {
      this.end = starts[i];
      starts.splice(i, 1);
      lengths.splice(i, 1);
    }
  }

  /** Doubles the lines, keeping the texels; the graph's nodes read the new texture */
  private grow() {
    const lines = (this.capacity / TEXT_DECAL_GRID_WIDTH) * 2;
    const data = new Float32Array(TEXT_DECAL_GRID_WIDTH * lines * 4);
    data.set(this.data);
    this.data = data;
    this.texture.dispose();
    this.texture = createGridTexture(data, lines);
    for (const node of this.nodes) node.value = this.texture;
    this.isDirty = true;
  }
}

const createGridTexture = (data: Float32Array, lines: number) => {
  const texture = new THREE.DataTexture(
    data,
    TEXT_DECAL_GRID_WIDTH,
    lines,
    THREE.RGBAFormat,
    THREE.FloatType
  );
  texture.name = 'textDecalGrid';
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
};
