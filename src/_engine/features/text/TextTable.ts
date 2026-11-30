// p392 D4: a text batch's table: one row per text (its world matrix' three rows, then its colour
// and opacity, then p393's effect values) in an RGBA32F texture the batch's graph reads with
// `textureLoad`, as merging's palette table (`packMergeMaterialTable`). A text's move or colour
// change is its row's write.
//
// A row is `TEXT_TABLE_BASE_TEXELS` texels plus its variant's effect texels (TextEffectLayout.ts:
// a table without effects keeps 4). The texture is `TEXT_TABLE_ROWS_PER_LINE` rows a line wide and
// grows in height by doubling, so 2^16 rows fit in 1,024 lines (under every backend's 2D size
// limit). three r187 ignores a texture's `updateRanges` on both backends (WebGPU's
// `updateTexture` and the WebGL2 fallback's write the whole image), so a frame with a changed row
// uploads the whole table once: 16 bytes a texel of every row in use or reserved.
import * as THREE from 'three/webgpu';
import { int, ivec2, textureLoad } from 'three/tsl';
import type { Node } from 'three/webgpu';

/** Every row's first texels: the matrix' rows 0-2 (x, y, z, translation each), then colour and
 * opacity */
export const TEXT_TABLE_BASE_TEXELS = 4;
/** Every row's first floats (the effect values follow) */
export const TEXT_TABLE_BASE_FLOATS = TEXT_TABLE_BASE_TEXELS * 4;
/** Rows per texture line (a power of two: the graph splits a row index with a shift) */
export const TEXT_TABLE_ROWS_PER_LINE = 64;
const ROWS_PER_LINE_SHIFT = 6;
/** The most rows a table holds (texts per batch) */
export const TEXT_TABLE_MAX_ROWS = 1 << 16;

/**
 * The rows of one batch: their CPU copy, the texture and the graph's reads of it.
 * @internal
 */
export class TextTable {
  /** Texels a row: `TEXT_TABLE_BASE_TEXELS` and the effects'. */
  readonly texelsPerRow: number;
  /** Floats a row. */
  readonly rowFloats: number;
  /** The texture's width in texels. */
  readonly width: number;
  /** The rows, `rowFloats` floats each; its length is the texture's. */
  data: Float32Array;
  /** The texture the graph reads (replaced when the table grows). */
  texture: THREE.DataTexture;
  /** Rows in use or freed below the high-water mark. */
  rowCount = 0;
  /** Changed since the last `flush`. */
  isDirty = false;

  /** Freed rows, reused last-freed first */
  private readonly freeRows: number[] = [];
  /** The graph's texture nodes: re-pointed at a grown texture */
  private readonly nodes: { value: THREE.Texture }[] = [];

  /**
   * An empty table.
   * @param texelsPerRow `TEXT_TABLE_BASE_TEXELS` and the variant's effect texels
   * @param lines the texture's height at first (`TEXT_TABLE_ROWS_PER_LINE` rows each)
   */
  constructor(texelsPerRow = TEXT_TABLE_BASE_TEXELS, lines = 1) {
    this.texelsPerRow = texelsPerRow;
    this.rowFloats = texelsPerRow * 4;
    this.width = TEXT_TABLE_ROWS_PER_LINE * texelsPerRow;
    this.data = new Float32Array(this.width * lines * 4);
    this.texture = createTableTexture(this.data, this.width, lines);
  }

  /** Rows the texture has room for. */
  get capacity() {
    return (this.data.length / this.rowFloats) | 0;
  }

  /** Rows in use. */
  get usedRows() {
    return this.rowCount - this.freeRows.length;
  }

  /** A row for a new text (a freed one, else the next, the texture grown when full); -1 when the
   * table is at `TEXT_TABLE_MAX_ROWS`. */
  allocateRow() {
    const freed = this.freeRows.pop();
    if (freed !== undefined) return freed;
    if (this.rowCount >= TEXT_TABLE_MAX_ROWS) return -1;
    if (this.rowCount >= this.capacity) this.grow();
    return this.rowCount++;
  }

  /** Gives a row back (its glyphs gone with it). */
  freeRow(row: number) {
    this.freeRows.push(row);
  }

  /**
   * Writes a row's base texels from a world matrix, a linear colour and an opacity, when they
   * differ from what's there; marks the table dirty then.
   * @returns whether the row changed
   */
  writeRow(row: number, matrix: THREE.Matrix4, r: number, g: number, b: number, opacity: number) {
    const e = matrix.elements;
    const data = this.data;
    const o = row * this.rowFloats;
    // Row-major rows of the affine part: e is column-major
    if (
      data[o] === e[0] &&
      data[o + 1] === e[4] &&
      data[o + 2] === e[8] &&
      data[o + 3] === e[12] &&
      data[o + 4] === e[1] &&
      data[o + 5] === e[5] &&
      data[o + 6] === e[9] &&
      data[o + 7] === e[13] &&
      data[o + 8] === e[2] &&
      data[o + 9] === e[6] &&
      data[o + 10] === e[10] &&
      data[o + 11] === e[14] &&
      data[o + 12] === r &&
      data[o + 13] === g &&
      data[o + 14] === b &&
      data[o + 15] === opacity
    ) {
      return false;
    }
    data[o] = e[0];
    data[o + 1] = e[4];
    data[o + 2] = e[8];
    data[o + 3] = e[12];
    data[o + 4] = e[1];
    data[o + 5] = e[5];
    data[o + 6] = e[9];
    data[o + 7] = e[13];
    data[o + 8] = e[2];
    data[o + 9] = e[6];
    data[o + 10] = e[10];
    data[o + 11] = e[14];
    data[o + 12] = r;
    data[o + 13] = g;
    data[o + 14] = b;
    data[o + 15] = opacity;
    this.isDirty = true;
    return true;
  }

  /**
   * Writes `count` floats of `values` into a row from its float `offset` (the effect values,
   * from `TEXT_TABLE_BASE_FLOATS`), when they differ from what's there; marks the table dirty then.
   * @returns whether the row changed
   */
  writeFloats(row: number, offset: number, values: ArrayLike<number>, count: number) {
    const data = this.data;
    const o = row * this.rowFloats + offset;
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

  /**
   * The row's texel `texel` (0 to `texelsPerRow` - 1) of the row index `row` (an int node) as a
   * graph read. The node follows the table when it grows.
   */
  readTexel(row: Node<'int'>, texel: number): Node<'vec4'> {
    const x = row
      .bitAnd(int(TEXT_TABLE_ROWS_PER_LINE - 1))
      .mul(int(this.texelsPerRow))
      .add(int(texel));
    const y = row.shiftRight(int(ROWS_PER_LINE_SHIFT));
    const node = textureLoad(this.texture, ivec2(x, y));
    this.nodes.push(node as unknown as { value: THREE.Texture });
    return node as unknown as Node<'vec4'>;
  }

  /** Uploads the rows when they changed (the whole texture: see the file's header). */
  flush() {
    if (!this.isDirty) return;
    this.texture.needsUpdate = true;
    this.isDirty = false;
  }

  /** Frees the texture. */
  dispose() {
    this.texture.dispose();
  }

  /** Doubles the lines, keeping the rows; the graph's nodes read the new texture */
  private grow() {
    const lines = (this.data.length / (this.width * 4)) * 2;
    const data = new Float32Array(this.width * lines * 4);
    data.set(this.data);
    this.data = data;
    this.texture.dispose();
    this.texture = createTableTexture(data, this.width, lines);
    for (const node of this.nodes) node.value = this.texture;
    this.isDirty = true;
  }
}

const createTableTexture = (data: Float32Array, width: number, lines: number) => {
  const texture = new THREE.DataTexture(data, width, lines, THREE.RGBAFormat, THREE.FloatType);
  texture.name = 'textTable';
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
};
