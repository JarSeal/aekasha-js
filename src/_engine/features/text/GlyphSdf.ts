import type { Contour } from './GlyphOutline';

// The true signed distance field of a glyph (p391 D1's field, p395 D1's faster method): an
// MTSDF's alpha, an SDF's one channel, and a dynamic glyph's four channels. Each pixel centre's
// distance to the nearest outline segment, signed by non-zero winding (inside positive), mapped
// as msdfgen maps its channels (`distance / range + 0.5`, the byte `clamp(256 x)`).
// - The sign from each row's crossings, sorted once a row, instead of every segment per pixel:
//   an edge going up across the row's centre counts +1, down −1 (half-open, so a vertex on the
//   row counts once), and a pixel's winding is that of the crossings right of it.
// - The distance from only the segments that can be within half the range of the pixel (past it
//   the byte saturates): a grid of `CELL` px cells, each listing the segments whose box, grown by
//   that reach, overlaps it.
// Byte-identical to the brute-force field over every segment (p395 Phase 1 step 3b, and
// `devTools/assetPipeline/fonts/glyphSdf.test.ts`), 2.3× (Latin) to 3.8× (CJK) faster. Its
// scratch arrays are module-wide and reused between glyphs: one caller at a time (a worker's job,
// the encoder's loop). Import-free, so the encoder imports it from devTools
// (`devTools/engineImports.test.ts`).

/**
 * Where a glyph's tile is in em space: msdfgen-wasm's `MsdfData` (`scale` px per em, `range` in
 * em): pixel (x, row) samples the em point `((x + 0.5) / scale − xTranslate, (height − row − 0.5)
 * / scale − yTranslate)`.
 * @internal
 */
export type SdfProjection = {
  scale: number;
  xTranslate: number;
  yTranslate: number;
  range: number;
};

/** The grid's cell size in pixels */
const CELL = 8;

/** The segments in pixel space, y up: ax, ay, bx, by each */
let segments = new Float64Array(4096);
/** Each cell's first item in `cellItems` (a prefix sum), and one past the last cell */
let cellStarts = new Int32Array(1024);
/** The fill's next free slot per cell */
let cellFill = new Int32Array(1024);
/** The segment indices per cell */
let cellItems = new Int32Array(16384);
/** A row's crossings: their x, their direction (+1 up, −1 down) and their order by x */
let crossX = new Float64Array(256);
let crossDirection = new Int8Array(256);
let crossOrder = new Int32Array(256);
/** A segment's cells: first column, last column, first row, last row */
const cellRange = new Int32Array(4);

/** The cells a segment's box, grown by `reach`, overlaps, into `cellRange` */
const setCellRange = (
  segment: number,
  reach: number,
  height: number,
  columns: number,
  rows: number
) => {
  const at = segment * 4;
  const ax = segments[at];
  const ay = segments[at + 1];
  const bx = segments[at + 2];
  const by = segments[at + 3];
  cellRange[0] = Math.max(0, Math.floor((Math.min(ax, bx) - reach) / CELL));
  cellRange[1] = Math.min(columns - 1, Math.floor((Math.max(ax, bx) + reach) / CELL));
  // The cells' rows count from the top, the segments' y up
  cellRange[2] = Math.max(0, Math.floor((height - Math.max(ay, by) - reach) / CELL));
  cellRange[3] = Math.min(rows - 1, Math.floor((height - Math.min(ay, by) + reach) / CELL));
};

/** Copies the contours' segments into `segments` in pixel space; returns how many */
const writeSegments = (contours: readonly Contour[], projection: SdfProjection) => {
  const { scale, xTranslate, yTranslate } = projection;
  let count = 0;
  for (const contour of contours) count += contour.length / 2;
  if (segments.length < count * 4) segments = new Float64Array(count * 8);
  let s = 0;
  for (const contour of contours) {
    const n = contour.length;
    let ax = (contour[n - 2] + xTranslate) * scale;
    let ay = (contour[n - 1] + yTranslate) * scale;
    for (let i = 0; i < n; i += 2) {
      const bx = (contour[i] + xTranslate) * scale;
      const by = (contour[i + 1] + yTranslate) * scale;
      segments[s++] = ax;
      segments[s++] = ay;
      segments[s++] = bx;
      segments[s++] = by;
      ax = bx;
      ay = by;
    }
  }
  return count;
};

/** Lists each segment in the cells within `reach` of it: count, prefix sum, fill */
const writeGrid = (count: number, reach: number, height: number, columns: number, rows: number) => {
  const cells = columns * rows;
  if (cellStarts.length < cells + 1) {
    cellStarts = new Int32Array((cells + 1) * 2);
    cellFill = new Int32Array((cells + 1) * 2);
  }
  cellStarts.fill(0, 0, cells + 1);
  for (let k = 0; k < count; k++) {
    setCellRange(k, reach, height, columns, rows);
    for (let cy = cellRange[2]; cy <= cellRange[3]; cy++) {
      for (let cx = cellRange[0]; cx <= cellRange[1]; cx++) cellStarts[cy * columns + cx + 1]++;
    }
  }
  for (let i = 1; i <= cells; i++) cellStarts[i] += cellStarts[i - 1];
  const total = cellStarts[cells];
  if (cellItems.length < total) cellItems = new Int32Array(total * 2);
  cellFill.set(cellStarts.subarray(0, cells));
  for (let k = 0; k < count; k++) {
    setCellRange(k, reach, height, columns, rows);
    for (let cy = cellRange[2]; cy <= cellRange[3]; cy++) {
      for (let cx = cellRange[0]; cx <= cellRange[1]; cx++) {
        cellItems[cellFill[cy * columns + cx]++] = k;
      }
    }
  }
};

/**
 * Finds the segments crossing the row centre `py` into `crossX` / `crossDirection`, sorted by x
 * through `crossOrder`; returns how many
 */
const writeCrossings = (count: number, py: number) => {
  let crossings = 0;
  for (let k = 0; k < count; k++) {
    const at = k * 4;
    const ay = segments[at + 1];
    const by = segments[at + 3];
    let direction = 0;
    if (ay <= py) {
      if (by > py) direction = 1;
    } else if (by <= py) {
      direction = -1;
    }
    if (!direction) continue;
    const ax = segments[at];
    const bx = segments[at + 2];
    crossX[crossings] = ax + ((py - ay) / (by - ay)) * (bx - ax);
    crossDirection[crossings] = direction;
    crossOrder[crossings] = crossings;
    crossings++;
  }
  // Insertion sort by x: a row has few crossings
  for (let i = 1; i < crossings; i++) {
    const o = crossOrder[i];
    const x = crossX[o];
    let j = i - 1;
    while (j >= 0 && crossX[crossOrder[j]] > x) {
      crossOrder[j + 1] = crossOrder[j];
      j--;
    }
    crossOrder[j + 1] = o;
  }
  return crossings;
};

/**
 * A glyph's true SDF, one byte per pixel, its rows top first (as msdfgen-wasm's bitmaps are), in
 * the projection msdfgen-wasm's `computeGlpyhMsdfData` gives the glyph's tile.
 * @internal
 * @param contours The outline in em units, y up (`flattenOutline`)
 * @param projection where the tile is in em space
 * @param width the tile's width in pixels
 * @param height the tile's height in pixels
 * @returns the field, `width × height` bytes
 */
export const generateGlyphSdf = (
  contours: readonly Contour[],
  projection: SdfProjection,
  width: number,
  height: number
): Uint8Array => {
  const count = writeSegments(contours, projection);
  const rangePx = projection.range * projection.scale;
  // A byte saturates past half the range: a pixel needs only the segments within it (+1 px)
  const reach = rangePx / 2 + 1;
  const reachSq = reach * reach;
  const columns = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  writeGrid(count, reach, height, columns, rows);
  if (crossX.length < count) {
    crossX = new Float64Array(count * 2);
    crossDirection = new Int8Array(count * 2);
    crossOrder = new Int32Array(count * 2);
  }

  // A Uint8ClampedArray rounds as msdfgen-wasm's bitmap does
  const out = new Uint8ClampedArray(width * height);
  for (let row = 0; row < height; row++) {
    const py = height - row - 0.5;
    const crossings = writeCrossings(count, py);
    // Every crossing is right of x = −∞: the winding there is all of them
    let winding = 0;
    for (let i = 0; i < crossings; i++) winding += crossDirection[i];
    let next = 0;
    const cellRow = Math.floor(row / CELL) * columns;
    for (let x = 0; x < width; x++) {
      const px = x + 0.5;
      while (next < crossings && crossX[crossOrder[next]] <= px) {
        winding -= crossDirection[crossOrder[next]];
        next++;
      }
      const cell = cellRow + Math.floor(x / CELL);
      let nearest = reachSq;
      for (let i = cellStarts[cell], end = cellStarts[cell + 1]; i < end; i++) {
        const at = cellItems[i] * 4;
        const ax = segments[at];
        const ay = segments[at + 1];
        const ex = segments[at + 2] - ax;
        const ey = segments[at + 3] - ay;
        const wx = px - ax;
        const wy = py - ay;
        const lengthSq = ex * ex + ey * ey;
        const t = lengthSq ? Math.min(1, Math.max(0, (wx * ex + wy * ey) / lengthSq)) : 0;
        const dx = wx - t * ex;
        const dy = wy - t * ey;
        const distanceSq = dx * dx + dy * dy;
        if (distanceSq < nearest) nearest = distanceSq;
      }
      const distance = Math.sqrt(nearest);
      out[row * width + x] = ((winding !== 0 ? distance : -distance) / rangePx + 0.5) * 256;
    }
  }
  return new Uint8Array(out.buffer);
};
