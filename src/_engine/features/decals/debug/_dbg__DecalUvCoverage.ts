// p398 D3: a UV set's coverage, for the decal bake in the material editor's Decals tab: which
// texels the mesh's triangles cover and how many times (the overlap check: a bake writes each
// texel once, so an overlap shows one point's decals at both), and the padding of the export's
// islands (a texel past an island takes its nearest island texel's value, so the filtered and
// mipmapped samples at a seam don't blend in the bake's transparent clear). Pure: the geometry's
// arrays in, plain arrays out.
//
// A texel counts when its centre is inside a triangle, as the GPU rasterizes: a centre on an edge
// two triangles share counts for one of them (an edge owns its points when it runs down, or
// across to +u: a tie-break that's the other way round for the neighbour, which runs the edge the
// other way), so a mesh's seamless islands count once everywhere.
import type * as THREE from 'three/webgpu';

/** A UV set's coverage of a texture: row 0 is v = 0, the bake's first row (before the export's
 * flip), texel centres at `(x + 0.5) / width`, `(y + 0.5) / height`. */
export type UvCoverage = {
  width: number;
  height: number;
  /** How many triangles cover each texel's centre, up to 255, row by row. */
  counts: Uint8Array;
  /** The texels at least one triangle covers. */
  covered: number;
  /** The texels more than one covers. */
  overlapped: number;
  /** The triangles reaching past the UV square (their part past it isn't counted: the bake
   * clamps). */
  outsideTriangles: number;
};

/** Whether a centre exactly on an edge belongs to the triangle of that (counter-clockwise) edge */
const ownsEdge = (dx: number, dy: number) => dy < 0 || (dy === 0 && dx > 0);

/**
 * Counts how many of a geometry's triangles cover each texel centre of a texture laid out in its
 * UV set (both windings: a mirrored island counts as any). Null when the geometry has no such set.
 * @param set the UV set, 0 to 3 (`uv`, `uv1`, …)
 * @param width texels across (u)
 * @param height texels down (v), default `width`
 */
export const rasterizeUvCoverage = (
  geometry: THREE.BufferGeometry,
  set: number,
  width: number,
  height = width
): UvCoverage | null => {
  const uvs = geometry.getAttribute(set ? `uv${set}` : 'uv');
  if (!uvs) return null;
  const index = geometry.getIndex();
  const count = index ? index.count : uvs.count;
  const counts = new Uint8Array(width * height);
  const p = new Float64Array(6);
  let outsideTriangles = 0;
  for (let k = 0; k + 2 < count; k += 3) {
    let outside = false;
    for (let j = 0; j < 3; j++) {
      const i = index ? index.getX(k + j) : k + j;
      const u = uvs.getX(i);
      const v = uvs.getY(i);
      if (u < 0 || u > 1 || v < 0 || v > 1) outside = true;
      p[j * 2] = u * width;
      p[j * 2 + 1] = v * height;
    }
    if (outside) outsideTriangles++;
    const [ax, ay] = p;
    // Counter-clockwise: the inside is left of each edge (a mirrored triangle's two last swapped)
    const area = (p[2] - ax) * (p[5] - ay) - (p[4] - ax) * (p[3] - ay);
    // Degenerate (a sphere's pole): covers nothing
    if (area === 0 || !Number.isFinite(area)) continue;
    const [bx, by, cx, cy] = area > 0 ? [p[2], p[3], p[4], p[5]] : [p[4], p[5], p[2], p[3]];
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5));
    const x1 = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
    const y1 = Math.min(height - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
    const ownsAB = ownsEdge(bx - ax, by - ay);
    const ownsBC = ownsEdge(cx - bx, cy - by);
    const ownsCA = ownsEdge(ax - cx, ay - cy);
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const ab = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
        if (ab < 0 || (ab === 0 && !ownsAB)) continue;
        const bc = (cx - bx) * (py - by) - (cy - by) * (px - bx);
        if (bc < 0 || (bc === 0 && !ownsBC)) continue;
        const ca = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
        if (ca < 0 || (ca === 0 && !ownsCA)) continue;
        const at = y * width + x;
        if (counts[at] < 255) counts[at]++;
      }
    }
  }
  let covered = 0;
  let overlapped = 0;
  for (const n of counts) {
    if (n) covered++;
    if (n > 1) overlapped++;
  }
  return { width, height, counts, covered, overlapped, outsideTriangles };
};

/**
 * The share of the covered texels more than one triangle covers, 0 to 1 (0 with none covered).
 */
export const getUvOverlapShare = (coverage: UvCoverage) =>
  coverage.covered ? coverage.overlapped / coverage.covered : 0;

/**
 * Pads a texture's islands in place: `texels` rings round the covered texels, each texel of a ring
 * taking the mean of its covered or already padded neighbours (the four sides), all four channels.
 * The texels farther out keep their values.
 * @param data RGBA, 4 values a texel, in the coverage's rows
 * @param coverage the texture's UV set's coverage, of its size
 * @returns the texels padded
 */
export const padUvIslands = (
  data: Uint8Array | Uint8ClampedArray,
  coverage: UvCoverage,
  texels: number
) => {
  const { width, height, counts } = coverage;
  if (data.length !== width * height * 4) {
    throw new Error(
      `padUvIslands: the data has ${data.length / 4} texels, the coverage ${width * height}.`
    );
  }
  // 1: covered or padded
  const filled = new Uint8Array(width * height);
  for (let i = 0; i < counts.length; i++) filled[i] = counts[i] ? 1 : 0;
  const sum = new Float64Array(4);
  let padded = 0;
  for (let ring = 0; ring < texels; ring++) {
    const next: number[] = [];
    const values: number[] = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = y * width + x;
        if (filled[at]) continue;
        sum.fill(0);
        let n = 0;
        const add = (to: number) => {
          if (!filled[to]) return;
          for (let c = 0; c < 4; c++) sum[c] += data[to * 4 + c];
          n++;
        };
        if (x > 0) add(at - 1);
        if (x < width - 1) add(at + 1);
        if (y > 0) add(at - width);
        if (y < height - 1) add(at + width);
        if (!n) continue;
        next.push(at);
        for (let c = 0; c < 4; c++) values.push(Math.round(sum[c] / n));
      }
    }
    if (!next.length) break;
    next.forEach((at, k) => {
      for (let c = 0; c < 4; c++) data[at * 4 + c] = values[k * 4 + c];
      filled[at] = 1;
    });
    padded += next.length;
  }
  return padded;
};
