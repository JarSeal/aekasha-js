// p392 D4: a batch: every text of one font, variant, depth test and render order drawn as one
// instanced mesh, a glyph per instance. A text's glyphs are a contiguous range of the glyph
// buffers with some room to grow (`getGlyphCapacity`); a text whose glyphs outgrow its range
// moves to the end, and a freed range is compacted away in the same frame (the tail moved down,
// one upload of the moved span). The buffers grow by doubling; each attribute uploads only the
// span written since its last upload.
import * as THREE from 'three/webgpu';
import type { FontData } from './Fonts';
import type { TextLayoutBuffer } from './TextLayout';
import { TEXT_RECT_FLOATS } from './TextLayout';
import {
  TEXT_ATLAS_ATTRIBUTE,
  TEXT_PLANE_ATTRIBUTE,
  TEXT_ROW_ATTRIBUTE,
  TextNodeMaterial,
} from './TextMaterial';
import type { TextObject } from './TextObject';
import { TextTable } from './TextTable';

/** The template quad: corners 0..1, y up, facing +z (counter-clockwise from the front) */
const QUAD_POSITIONS = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0];
const QUAD_INDEX = [0, 1, 2, 2, 1, 3];

/** The first glyph buffers' size */
const INITIAL_GLYPHS = 64;

/**
 * The range a text of `count` glyphs gets: a quarter more, in fours, so a counter or a typed
 * string grows in place most of the time; none for no glyphs.
 * @internal
 */
export const getGlyphCapacity = (count: number) =>
  count === 0 ? 0 : (count + (count >> 2) + 3) & ~3;

/**
 * A text's place in its batch: its table row and its glyph range.
 * @internal
 */
export class TextBatchSlot {
  /** The text, or null once it left the batch. */
  text: TextObject | null;
  /** The batch it's drawn by. */
  readonly batch: TextBatch;
  /** Its row in the batch's table. */
  readonly row: number;
  /** Its first glyph instance. */
  start = 0;
  /** Its range's length (glyphs past `count` are empty quads). */
  capacity = 0;
  /** Its glyphs drawn. */
  count = 0;
  /** Its index in the batch's glyph-ordered list, -1 without a range. */
  listIndex = -1;
  /** Its index in the system's followers (an attached text), -1 when not one. */
  followerIndex = -1;
  /** The text's own transform as a matrix (relative to its attachment). */
  readonly local = new THREE.Matrix4();
  /** The system's pass its row was last written in from the queue (its follower write skipped
   * then). */
  writtenPass = -1;
  /** The attachment whose gone target was warned about (a new one warns again). */
  warnedAttachment: object | null = null;

  /** A slot for `text` at `row` of `batch`'s table, without a glyph range yet. */
  constructor(text: TextObject, batch: TextBatch, row: number) {
    this.text = text;
    this.batch = batch;
    this.row = row;
  }
}

/**
 * The mesh a batch draws with: never picked by a raycast (a text's bounds are its own).
 * @internal
 */
export class TextBatchMesh extends THREE.Mesh<THREE.InstancedBufferGeometry, TextNodeMaterial> {
  /** Marks a text batch's mesh, for checks without `instanceof`. */
  readonly isTextBatchMesh = true;

  /** Not pickable: scene-wide raycasts skip it. */
  raycast() {}
}

/**
 * What makes a batch besides its font.
 * @internal
 */
export type TextBatchOptions = {
  /** Its key among its font's batches. */
  key: string;
  /** The graph's variant bits (TextVariants.ts). */
  variant: number;
  /** Whether what's in front hides its texts. */
  depthTest: boolean;
  /** Its mesh's render order. */
  renderOrder: number;
};

/** An update range per attribute, reused: a pending one (not uploaded yet) is widened */
type PendingRange = { start: number; count: number };

/**
 * One font, variant, depth test and render order's texts as one instanced draw.
 * @internal
 */
export class TextBatch {
  /** The batch's key among its font's (TextSystem.ts). */
  readonly key: string;
  /** The font drawn. */
  readonly font: FontData;
  /** The graph's variant bits. */
  readonly variant: number;
  /** The texts' depth test. */
  readonly depthTest: boolean;
  /** The texts' render order. */
  readonly renderOrder: number;
  /** The texts' rows. */
  readonly table: TextTable;
  /** The draw: add it to a scene to show the batch. */
  readonly mesh: TextBatchMesh;
  /** Texts in the batch. */
  textCount = 0;
  /** Instances in use: the glyph ranges, their room and the holes (the draw's count). */
  glyphEnd = 0;
  /** Glyphs freed but not compacted away yet. */
  holes = 0;
  /** The main loop frame the batch became empty in, -1 while it has texts. */
  emptySince = -1;
  /** Compactions run, for the debugger. */
  compactions = 0;

  /** `planeRect` per glyph: x, y, width, height in the text's space */
  private planes: Float32Array;
  /** `atlasRect` per glyph: u, v, width, height */
  private tiles: Float32Array;
  /** The text's row per glyph */
  private rows: Float32Array;
  private planeAttribute!: THREE.InstancedBufferAttribute;
  private tileAttribute!: THREE.InstancedBufferAttribute;
  private rowAttribute!: THREE.InstancedBufferAttribute;
  private readonly planeRange: PendingRange = { start: 0, count: 0 };
  private readonly tileRange: PendingRange = { start: 0, count: 0 };
  private readonly rowRange: PendingRange = { start: 0, count: 0 };
  /** The glyphs written since the last flush: [dirtyStart, dirtyEnd) */
  private dirtyStart = Infinity;
  private dirtyEnd = 0;
  /** The texts with a range, in glyph order; null where one left */
  private readonly list: (TextBatchSlot | null)[] = [];

  /** An empty batch: its mesh hidden until a text's glyphs are written (add it to a scene). */
  constructor(font: FontData, opts: TextBatchOptions) {
    const { key, variant, depthTest, renderOrder } = opts;
    this.key = key;
    this.font = font;
    this.variant = variant;
    this.depthTest = depthTest;
    this.renderOrder = renderOrder;
    this.table = new TextTable();
    this.planes = new Float32Array(INITIAL_GLYPHS * TEXT_RECT_FLOATS);
    this.tiles = new Float32Array(INITIAL_GLYPHS * TEXT_RECT_FLOATS);
    this.rows = new Float32Array(INITIAL_GLYPHS);

    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(QUAD_INDEX);
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(QUAD_POSITIONS, 3));
    geometry.instanceCount = 0;
    const material = new TextNodeMaterial(
      this.table,
      {
        texture: font.atlas,
        width: font.atlasWidth,
        height: font.atlasHeight,
        pxRange: font.pxRange,
        type: font.type,
      },
      variant,
      depthTest
    );
    this.mesh = new TextBatchMesh(geometry, material);
    this.bindAttributes();
    this.mesh.name = `text batch: ${font.id}`;
    this.mesh.renderOrder = renderOrder;
    // Texts are spread over the world: the batch is drawn whole (p392 D4's culling note)
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
  }

  /** The glyph instances the buffers have room for. */
  get glyphCapacity() {
    return this.rows.length;
  }

  /**
   * Adds a text: a table row, no glyphs yet (`writeGlyphs` gives it its range).
   * @returns its slot, or null when the table is full
   */
  addText(text: TextObject): TextBatchSlot | null {
    const row = this.table.allocateRow();
    if (row < 0) return null;
    this.textCount++;
    this.emptySince = -1;
    return new TextBatchSlot(text, this, row);
  }

  /** Takes a text out: its row freed, its range a hole until the next compaction. */
  removeText(slot: TextBatchSlot) {
    if (!slot.text) return;
    slot.text = null;
    this.textCount--;
    this.table.freeRow(slot.row);
    if (slot.listIndex >= 0) {
      this.list[slot.listIndex] = null;
      this.holes += slot.capacity;
      slot.listIndex = -1;
    }
  }

  /**
   * Writes a text's laid-out glyphs into its range, moving it to the end when they outgrow it;
   * the room past them is empty quads.
   */
  writeGlyphs(slot: TextBatchSlot, layout: TextLayoutBuffer) {
    const count = layout.glyphCount;
    if (count > slot.capacity) this.moveToEnd(slot, getGlyphCapacity(count));
    const { start, capacity } = slot;
    if (capacity === 0) {
      slot.count = 0;
      return;
    }
    const offset = start * TEXT_RECT_FLOATS;
    const floats = count * TEXT_RECT_FLOATS;
    this.planes.set(layout.planeRects.subarray(0, floats), offset);
    this.tiles.set(layout.atlasRects.subarray(0, floats), offset);
    // The room past the glyphs: zero-size quads (rasterize nothing)
    this.planes.fill(0, offset + floats, offset + capacity * TEXT_RECT_FLOATS);
    this.rows.fill(slot.row, start, start + capacity);
    slot.count = count;
    this.markDirty(start, start + capacity);
  }

  /** Moves the ranges after the holes down over them (one upload of the moved span), when there
   * are holes. */
  compact() {
    if (this.holes === 0) return;
    const list = this.list;
    let write = 0;
    let cursor = 0;
    for (let i = 0; i < list.length; i++) {
      const slot = list[i];
      if (!slot) continue;
      if (slot.start !== cursor) {
        const from = slot.start;
        const end = from + slot.capacity;
        this.planes.copyWithin(
          cursor * TEXT_RECT_FLOATS,
          from * TEXT_RECT_FLOATS,
          end * TEXT_RECT_FLOATS
        );
        this.tiles.copyWithin(
          cursor * TEXT_RECT_FLOATS,
          from * TEXT_RECT_FLOATS,
          end * TEXT_RECT_FLOATS
        );
        this.rows.copyWithin(cursor, from, end);
        slot.start = cursor;
        this.markDirty(cursor, cursor + slot.capacity);
      }
      list[write] = slot;
      slot.listIndex = write++;
      cursor += slot.capacity;
    }
    list.length = write;
    this.glyphEnd = cursor;
    this.holes = 0;
    this.compactions++;
  }

  /** Hands this frame's writes to the renderer: the glyph span written, the table, the draw's
   * count. */
  flush() {
    if (this.dirtyEnd > this.dirtyStart) {
      const start = this.dirtyStart;
      const count = this.dirtyEnd - start;
      requestRange(
        this.planeAttribute,
        this.planeRange,
        start * TEXT_RECT_FLOATS,
        count * TEXT_RECT_FLOATS
      );
      requestRange(
        this.tileAttribute,
        this.tileRange,
        start * TEXT_RECT_FLOATS,
        count * TEXT_RECT_FLOATS
      );
      requestRange(this.rowAttribute, this.rowRange, start, count);
      this.dirtyStart = Infinity;
      this.dirtyEnd = 0;
    }
    this.table.flush();
    this.mesh.geometry.instanceCount = this.glyphEnd;
    // An empty draw still reaches the GPU (WebGPU warns on a 0-instance draw)
    this.mesh.visible = this.glyphEnd > 0;
  }

  /** Frees the mesh's geometry, material and table (the font's atlas is the font's). */
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.table.dispose();
  }

  /** Gives the slot a new range of `capacity` at the end; its old one is a hole */
  private moveToEnd(slot: TextBatchSlot, capacity: number) {
    if (slot.listIndex >= 0) {
      this.list[slot.listIndex] = null;
      this.holes += slot.capacity;
    }
    this.reserveGlyphs(this.glyphEnd + capacity);
    slot.start = this.glyphEnd;
    slot.capacity = capacity;
    slot.listIndex = this.list.length;
    this.list.push(slot);
    this.glyphEnd += capacity;
  }

  /** Room for `count` glyph instances: the buffers doubled, the old GPU buffers freed */
  private reserveGlyphs(count: number) {
    if (count <= this.rows.length) return;
    let next = this.rows.length;
    while (next < count) next *= 2;
    this.planes = growFloats(this.planes, next * TEXT_RECT_FLOATS);
    this.tiles = growFloats(this.tiles, next * TEXT_RECT_FLOATS);
    this.rows = growFloats(this.rows, next);
    // Only disposing the geometry frees the old attributes' GPU buffers (lines' way)
    this.mesh.geometry.dispose();
    this.bindAttributes();
    // New attributes upload whole: nothing pending
    this.dirtyStart = Infinity;
    this.dirtyEnd = 0;
  }

  private bindAttributes() {
    const geometry = this.mesh.geometry;
    this.planeAttribute = new THREE.InstancedBufferAttribute(this.planes, 4);
    this.tileAttribute = new THREE.InstancedBufferAttribute(this.tiles, 4);
    this.rowAttribute = new THREE.InstancedBufferAttribute(this.rows, 1);
    for (const attribute of [this.planeAttribute, this.tileAttribute, this.rowAttribute]) {
      attribute.setUsage(THREE.DynamicDrawUsage);
    }
    geometry.setAttribute(TEXT_PLANE_ATTRIBUTE, this.planeAttribute);
    geometry.setAttribute(TEXT_ATLAS_ATTRIBUTE, this.tileAttribute);
    geometry.setAttribute(TEXT_ROW_ATTRIBUTE, this.rowAttribute);
  }

  private markDirty(start: number, end: number) {
    if (start < this.dirtyStart) this.dirtyStart = start;
    if (end > this.dirtyEnd) this.dirtyEnd = end;
  }
}

/** A copy of `array` `length` long */
const growFloats = (array: Float32Array, length: number) => {
  const grown = new Float32Array(length);
  grown.set(array);
  return grown;
};

/** Asks for `[start, start + count)` (floats) of an attribute's upload: widens the range still
 * pending (the renderer clears a range when it uploads it; a frame it skipped keeps it) */
const requestRange = (
  attribute: THREE.InstancedBufferAttribute,
  range: PendingRange,
  start: number,
  count: number
) => {
  if (attribute.updateRanges.length > 0) {
    const end = Math.max(range.start + range.count, start + count);
    range.start = Math.min(range.start, start);
    range.count = end - range.start;
  } else {
    range.start = start;
    range.count = count;
    attribute.updateRanges.push(range);
  }
  attribute.needsUpdate = true;
};
