// p392 D4: a batch: the texts of one table (`TextBatchTable.ts`: a font, variant, depth test,
// render order and dynamic flag) in one cell drawn as one instanced mesh, a glyph per instance. A
// text's glyphs are a contiguous range of the glyph buffers with some room to grow
// (`getGlyphCapacity`); a text whose glyphs outgrow its range moves to the end, and a freed range is
// compacted away in the same frame (the tail moved down, one upload of the moved span). The buffers
// grow by doubling; each attribute uploads only the span written since its last upload.
//
// Cells (p392 Phase 5 step 4): a static text (a world one in metres) is in the batch of its
// position's cell on x and z (`TEXT_CELL_SIZE`), whose mesh has the bounding sphere of its texts and
// is frustum culled by three, so a cell out of view costs no vertex work. A dynamic table's one
// batch (followers, screen-sized texts) is drawn whole.
import * as THREE from 'three/webgpu';
import type { FontData } from './Fonts';
import type { TextBatchTable } from './TextBatchTable';
import type { TextLayoutBuffer } from './TextLayout';
import { TEXT_RECT_FLOATS } from './TextLayout';
import { TEXT_ATLAS_ATTRIBUTE, TEXT_PLANE_ATTRIBUTE, TEXT_ROW_ATTRIBUTE } from './TextMaterial';
import type { TextNodeMaterial } from './TextMaterial';
import type { TextObject } from './TextObject';
import type { TextTable } from './TextTable';

/** The template quad: corners 0..1, y up, facing +z (counter-clockwise from the front) */
const QUAD_POSITIONS = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0];
const QUAD_INDEX = [0, 1, 2, 2, 1, 3];

/** The first glyph buffers' size */
const INITIAL_GLYPHS = 64;

/**
 * A cell's side in metres: a static text's batch is its position's cell on x and z.
 * @internal
 */
export const TEXT_CELL_SIZE = 32;
/**
 * The cell key of a dynamic table's one batch.
 * @internal
 */
export const TEXT_DYNAMIC_CELL = -1;
/** Cells either way from 0 a key holds (2^20 × 32 m): two 21-bit fields in a safe integer */
const CELL_OFFSET = 1 << 20;
const CELL_SPAN = 1 << 21;

const toCellIndex = (metres: number) => {
  const index = Math.floor(metres / TEXT_CELL_SIZE);
  if (!Number.isFinite(index)) return CELL_OFFSET;
  return Math.min(Math.max(index, -CELL_OFFSET), CELL_OFFSET - 1) + CELL_OFFSET;
};

/**
 * The key of the cell a point on x and z is in (a number: no allocation for a moving text).
 * @internal
 */
export const getTextCellKey = (x: number, z: number) => toCellIndex(x) * CELL_SPAN + toCellIndex(z);

/**
 * A cell key's cell indices, null for the dynamic batch's.
 * @internal
 */
export const getTextCell = (cellKey: number): { x: number; z: number } | null =>
  cellKey === TEXT_DYNAMIC_CELL
    ? null
    : {
        x: Math.floor(cellKey / CELL_SPAN) - CELL_OFFSET,
        z: (cellKey % CELL_SPAN) - CELL_OFFSET,
      };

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
  /** Its text's world bounding sphere's centre on x (a celled batch's bound). */
  sphereX = 0;
  /** Its sphere's centre on y. */
  sphereY = 0;
  /** Its sphere's centre on z. */
  sphereZ = 0;
  /** Its sphere's radius, NaN until set (a dynamic batch's texts never get one). */
  sphereRadius = NaN;

  /** A slot for `text` (null: a screen text pool's slot) at `row` of `batch`'s table, without a
   * glyph range yet. */
  constructor(text: TextObject | null, batch: TextBatch, row: number) {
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

/** An update range per attribute, reused: a pending one (not uploaded yet) is widened */
type PendingRange = { start: number; count: number };

/**
 * One table's texts in one cell (or its dynamic texts) as one instanced draw.
 * @internal
 */
export class TextBatch {
  /** The batch's id: its table's key and its cell. */
  readonly key: string;
  /** The table, material and key it shares with its table's other batches. */
  readonly shared: TextBatchTable;
  /** Its cell's key (`getTextCellKey`), `TEXT_DYNAMIC_CELL` for a dynamic table's batch. */
  readonly cellKey: number;
  /** Its cell's indices on x and z (× `TEXT_CELL_SIZE` m), null for a dynamic table's batch. */
  readonly cell: { x: number; z: number } | null;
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
  /** A celled batch's texts' spheres changed since the last flush */
  private isBoundDirty = false;

  /**
   * An empty batch of `shared`'s in a cell (its table's batch for that cell key from now on): its
   * mesh hidden until a text's glyphs are written (add it to a scene).
   */
  constructor(shared: TextBatchTable, cellKey: number) {
    this.shared = shared;
    this.cellKey = cellKey;
    this.cell = getTextCell(cellKey);
    this.key = `${shared.key}|${this.cell ? `${this.cell.x},${this.cell.z}` : 'dynamic'}`;
    shared.batches.set(cellKey, this);
    this.planes = new Float32Array(INITIAL_GLYPHS * TEXT_RECT_FLOATS);
    this.tiles = new Float32Array(INITIAL_GLYPHS * TEXT_RECT_FLOATS);
    this.rows = new Float32Array(INITIAL_GLYPHS);

    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(QUAD_INDEX);
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(QUAD_POSITIONS, 3));
    geometry.instanceCount = 0;
    // The texts' union, kept by `flush` (three would compute it from the template quad)
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), -1);
    this.mesh = new TextBatchMesh(geometry, shared.material);
    this.bindAttributes();
    this.mesh.name = `text batch: ${shared.font.id} (${this.key})`;
    this.mesh.renderOrder = shared.renderOrder;
    // A cell is culled by its bound; a dynamic batch's texts are anywhere: drawn whole
    this.mesh.frustumCulled = this.cell !== null;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
  }

  /** The font drawn. */
  get font(): FontData {
    return this.shared.font;
  }

  /** The graph's variant bits. */
  get variant() {
    return this.shared.variant;
  }

  /** The texts' depth test. */
  get depthTest() {
    return this.shared.depthTest;
  }

  /** The texts' render order. */
  get renderOrder() {
    return this.shared.renderOrder;
  }

  /** The texts' rows (the table's: shared with its other batches). */
  get table(): TextTable {
    return this.shared.table;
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
    const row = this.shared.table.allocateRow();
    if (row < 0) return null;
    this.textCount++;
    this.emptySince = -1;
    return new TextBatchSlot(text, this, row);
  }

  /**
   * A slot of its own row and a fixed glyph range of `capacity` quads at the end, holding no text:
   * a screen text pool's (TextPoolRenderer.ts), its glyphs written by `writeGlyphs`, never more
   * than `capacity`, so it never moves. Not counted in `textCount`.
   * @returns the slot, or null when the table is full
   */
  reserveSlot(capacity: number): TextBatchSlot | null {
    const row = this.shared.table.allocateRow();
    if (row < 0) return null;
    const slot = new TextBatchSlot(null, this, row);
    this.moveToEnd(slot, capacity);
    // Its quads read its row from the start (zero-size until its glyphs are written)
    this.rows.fill(row, slot.start, slot.start + capacity);
    this.markDirty(slot.start, slot.start + capacity);
    return slot;
  }

  /**
   * Sets a text's world bounding sphere, marking a celled batch's bound when it changed (a dynamic
   * batch has none).
   */
  setSphere(slot: TextBatchSlot, x: number, y: number, z: number, radius: number) {
    if (
      this.cell === null ||
      (slot.sphereX === x &&
        slot.sphereY === y &&
        slot.sphereZ === z &&
        slot.sphereRadius === radius)
    ) {
      return;
    }
    slot.sphereX = x;
    slot.sphereY = y;
    slot.sphereZ = z;
    slot.sphereRadius = radius;
    this.isBoundDirty = true;
  }

  /** Takes a text out: its row freed, its range a hole until the next compaction. */
  removeText(slot: TextBatchSlot) {
    if (!slot.text) return;
    slot.text = null;
    this.textCount--;
    this.shared.table.freeRow(slot.row);
    if (this.cell !== null) this.isBoundDirty = true;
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
    // A loop, not `set(subarray(…))`: a view per call is an allocation per relayout and spawn
    const { planes, tiles } = this;
    const { planeRects, atlasRects } = layout;
    for (let i = 0; i < floats; i++) {
      planes[offset + i] = planeRects[i];
      tiles[offset + i] = atlasRects[i];
    }
    // The room past the glyphs: zero-size quads (rasterize nothing)
    this.planes.fill(0, offset + floats, offset + capacity * TEXT_RECT_FLOATS);
    this.rows.fill(slot.row, start, start + capacity);
    slot.count = count;
    this.markDirty(start, start + capacity);
  }

  /**
   * Empties an immediate batch (the debug text's, `_dbg__DebugText.ts`): its glyphs are written
   * again from the start by `appendGlyphs`. Not for a batch of texts or slots: their ranges go.
   */
  resetGlyphs() {
    this.list.length = 0;
    this.holes = 0;
    this.glyphEnd = 0;
  }

  /**
   * Appends a layout's glyphs after the batch's last, each reading `row`, when they all fit within
   * `limit` instances (an immediate batch's: no range, no slot; `resetGlyphs` empties it).
   * @returns the glyphs written: all of them, or 0 when they don't fit
   */
  appendGlyphs(row: number, layout: TextLayoutBuffer, limit: number) {
    const count = layout.glyphCount;
    const start = this.glyphEnd;
    if (count === 0 || start + count > limit) return 0;
    this.reserveGlyphs(start + count);
    const offset = start * TEXT_RECT_FLOATS;
    const floats = count * TEXT_RECT_FLOATS;
    const { planes, tiles } = this;
    const { planeRects, atlasRects } = layout;
    for (let i = 0; i < floats; i++) {
      planes[offset + i] = planeRects[i];
      tiles[offset + i] = atlasRects[i];
    }
    this.rows.fill(row, start, start + count);
    this.glyphEnd = start + count;
    this.markDirty(start, start + count);
    return count;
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
   * count, a celled batch's bound. */
  flush() {
    if (this.isBoundDirty) this.updateBound();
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

  /** Frees the mesh's geometry, and with its table's last batch the table and its material (the
   * font's atlas is the font's). */
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    const { shared } = this;
    if (shared.batches.get(this.cellKey) === this) shared.batches.delete(this.cellKey);
    if (shared.batches.size === 0) shared.dispose();
  }

  /** The union of the texts' spheres into the geometry's bound: the box around them, then the
   * radius reaching each from its centre */
  private updateBound() {
    this.isBoundDirty = false;
    const sphere = this.mesh.geometry.boundingSphere as THREE.Sphere;
    const list = this.list;
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < list.length; i++) {
      const slot = list[i];
      if (!slot || !(slot.sphereRadius >= 0)) continue;
      const r = slot.sphereRadius;
      if (slot.sphereX - r < minX) minX = slot.sphereX - r;
      if (slot.sphereY - r < minY) minY = slot.sphereY - r;
      if (slot.sphereZ - r < minZ) minZ = slot.sphereZ - r;
      if (slot.sphereX + r > maxX) maxX = slot.sphereX + r;
      if (slot.sphereY + r > maxY) maxY = slot.sphereY + r;
      if (slot.sphereZ + r > maxZ) maxZ = slot.sphereZ + r;
    }
    if (minX > maxX) {
      // Nothing with a bound: an empty sphere (three culls it; the mesh is hidden anyway)
      sphere.center.set(0, 0, 0);
      sphere.radius = -1;
      return;
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const cz = (minZ + maxZ) / 2;
    let radius = 0;
    for (let i = 0; i < list.length; i++) {
      const slot = list[i];
      if (!slot || !(slot.sphereRadius >= 0)) continue;
      const dx = slot.sphereX - cx;
      const dy = slot.sphereY - cy;
      const dz = slot.sphereZ - cz;
      const reach = Math.sqrt(dx * dx + dy * dy + dz * dz) + slot.sphereRadius;
      if (reach > radius) radius = reach;
    }
    sphere.center.set(cx, cy, cz);
    sphere.radius = radius;
  }

  /** Gives the slot a new range of `capacity` at the end; its old one is a hole */
  private moveToEnd(slot: TextBatchSlot, capacity: number) {
    if (slot.listIndex >= 0) {
      this.list[slot.listIndex] = null;
      this.holes += slot.capacity;
    } else if (this.cell !== null) {
      // Its first glyphs: its sphere joins the bound
      this.isBoundDirty = true;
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
