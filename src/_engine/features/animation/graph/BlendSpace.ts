// Blend spaces (p384 Phase 2): the weights of an AnimState's clips from one or two parameters.
// 1D: the two points around the value. 2D: the points triangulated once (Delaunay, by
// Bowyer-Watson: a blend space has a handful of points), the value's barycentric weights in its
// triangle, and outside the hull the nearest point on a hull edge, split between its two ends.
// The weights go into a preallocated array, nothing allocated per frame. Import-free.

/**
 * A 1D blend space, compiled: its points sorted by `at`.
 * @internal
 */
export type Blend1D = {
  /** The points' positions, ascending. */
  readonly ats: Float64Array;
  /** Each sorted position's point index (the definition's order). */
  readonly order: Int16Array;
};

/**
 * A 2D blend space, compiled: its points, its triangles and its hull's edges.
 * @internal
 */
export type Blend2D = {
  /** x, y per point. */
  readonly points: Float64Array;
  /** Three point indices per triangle (counter-clockwise). */
  readonly triangles: Int16Array;
  /** Two point indices per hull edge (every edge for points on one line). */
  readonly edges: Int16Array;
};

/**
 * Compiles a 1D blend space's positions (each a point's, in the definition's order).
 * @internal
 * @returns the blend space, or the index of a position another point has too
 */
export const createBlend1D = (ats: readonly number[]): Blend1D | number => {
  const order = Int16Array.from(ats.keys()).sort((a, b) => ats[a] - ats[b]);
  for (let i = 1; i < order.length; i++) {
    if (ats[order[i]] === ats[order[i - 1]]) return order[i];
  }
  return { ats: Float64Array.from(order, (i) => ats[i]), order };
};

/**
 * Writes a 1D blend space's weights for `values[slot]` into `out` (a weight per point, the
 * definition's order, summing to 1): the two points around it by their distance to it, the end
 * point alone past either end.
 * @internal
 */
export const writeBlend1DWeights = (
  space: Blend1D,
  values: Float64Array,
  slot: number,
  out: Float32Array
) => {
  const { ats, order } = space;
  const x = values[slot];
  const last = ats.length - 1;
  for (let i = 0; i <= last; i++) out[i] = 0;
  if (!(x > ats[0])) {
    out[order[0]] = 1;
    return;
  }
  if (x >= ats[last]) {
    out[order[last]] = 1;
    return;
  }
  let i = 1;
  while (ats[i] < x) i++;
  const t = (x - ats[i - 1]) / (ats[i] - ats[i - 1]);
  out[order[i - 1]] = 1 - t;
  out[order[i]] = t;
};

/** Twice the signed area of a, b, c (positive counter-clockwise) */
const cross = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
  (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

/**
 * Compiles a 2D blend space's positions: the Delaunay triangles (degenerate ones dropped) and the
 * hull's edges, or for points on one line the segments between neighbours.
 * @internal
 * @returns the blend space, or the index of a position another point has too
 */
export const createBlend2D = (ats: readonly (readonly [number, number])[]): Blend2D | number => {
  const count = ats.length;
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < i; j++) {
      if (ats[i][0] === ats[j][0] && ats[i][1] === ats[j][1]) return i;
    }
  }
  const points = Float64Array.from(ats.flat());
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ats) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const extent = Math.max(maxX - minX, maxY - minY, 1e-6);
  const epsilon = 1e-9 * extent * extent;

  // Bowyer-Watson in a super triangle far around the points (its corners `count` to `count + 2`)
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const far = extent * 1e3;
  const all = [...ats, [cx - far, cy - far], [cx + far, cy - far], [cx, cy + far]];
  let triangles: number[][] = [[count, count + 1, count + 2]];
  const isInCircle = ([a, b, c]: number[], px: number, py: number) => {
    const [ax, ay] = all[a];
    const [bx, by] = all[b];
    const [ccx, ccy] = all[c];
    const dax = ax - px;
    const day = ay - py;
    const dbx = bx - px;
    const dby = by - py;
    const dcx = ccx - px;
    const dcy = ccy - py;
    const det =
      (dax * dax + day * day) * (dbx * dcy - dcx * dby) -
      (dbx * dbx + dby * dby) * (dax * dcy - dcx * day) +
      (dcx * dcx + dcy * dcy) * (dax * dby - dbx * day);
    // Counter-clockwise triangles: positive inside; co-circular points stay out
    return det > epsilon * extent * extent;
  };
  for (let p = 0; p < count; p++) {
    const [px, py] = ats[p];
    const bad = triangles.filter((t) => isInCircle(t, px, py));
    const edges: [number, number][] = [];
    for (const t of bad) {
      for (let e = 0; e < 3; e++) {
        const a = t[e];
        const b = t[(e + 1) % 3];
        const shared = bad.some((other) => other !== t && other.includes(a) && other.includes(b));
        if (!shared) edges.push([a, b]);
      }
    }
    triangles = triangles.filter((t) => !bad.includes(t));
    for (const [a, b] of edges) triangles.push([a, b, p]);
  }
  const kept = triangles.filter(([a, b, c]) => {
    if (a >= count || b >= count || c >= count) return false;
    const [ax, ay] = ats[a];
    const [bx, by] = ats[b];
    const [ccx, ccy] = ats[c];
    return Math.abs(cross(ax, ay, bx, by, ccx, ccy)) > epsilon;
  });

  // The hull's edges: those of one triangle only
  const edgeCounts = new Map<string, [number, number, number]>();
  for (const t of kept) {
    for (let e = 0; e < 3; e++) {
      const a = Math.min(t[e], t[(e + 1) % 3]);
      const b = Math.max(t[e], t[(e + 1) % 3]);
      const key = `${a},${b}`;
      const found = edgeCounts.get(key);
      if (found) found[2]++;
      else edgeCounts.set(key, [a, b, 1]);
    }
  }
  let edges = [...edgeCounts.values()].filter(([, , n]) => n === 1).flatMap(([a, b]) => [a, b]);
  if (!kept.length && count > 1) {
    // On one line: the segments between neighbours along it
    const dx = maxX - minX;
    const dy = maxY - minY;
    const along = (i: number) => ats[i][0] * dx + ats[i][1] * dy;
    const order = [...ats.keys()].sort((a, b) => along(a) - along(b));
    edges = order.slice(1).flatMap((point, i) => [order[i], point]);
  }
  return {
    points,
    triangles: Int16Array.from(kept.flat()),
    edges: Int16Array.from(edges),
  };
};

/**
 * Writes a 2D blend space's weights for `values[xSlot]`, `values[ySlot]` into `out` (a weight per
 * point, the definition's order, summing to 1): barycentric in the triangle holding the value,
 * else split between the two ends of the hull edge nearest to it.
 * @internal
 */
export const writeBlend2DWeights = (
  space: Blend2D,
  values: Float64Array,
  xSlot: number,
  ySlot: number,
  out: Float32Array
) => {
  const { points, triangles, edges } = space;
  const x = values[xSlot];
  const y = values[ySlot];
  const count = points.length / 2;
  for (let i = 0; i < count; i++) out[i] = 0;
  if (count === 1) {
    out[0] = 1;
    return;
  }
  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t];
    const b = triangles[t + 1];
    const c = triangles[t + 2];
    const ax = points[a * 2];
    const ay = points[a * 2 + 1];
    const bx = points[b * 2];
    const by = points[b * 2 + 1];
    const cx = points[c * 2];
    const cy = points[c * 2 + 1];
    // `cross` written out: its six doubles would be boxed where V8 doesn't inline it
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const wa = ((cx - bx) * (y - by) - (cy - by) * (x - bx)) / area;
    const wb = ((ax - cx) * (y - cy) - (ay - cy) * (x - cx)) / area;
    const wc = 1 - wa - wb;
    const tolerance = -1e-9;
    if (wa >= tolerance && wb >= tolerance && wc >= tolerance) {
      // Clamped onto the triangle (a value on an edge, within the rounding)
      const fa = wa > 0 ? wa : 0;
      const fb = wb > 0 ? wb : 0;
      const fc = wc > 0 ? wc : 0;
      const sum = fa + fb + fc;
      out[a] = fa / sum;
      out[b] = fb / sum;
      out[c] = fc / sum;
      return;
    }
  }
  // Outside: the nearest point on a hull edge
  let best = Infinity;
  let bestA = 0;
  let bestB = 0;
  let bestT = 0;
  for (let e = 0; e < edges.length; e += 2) {
    const a = edges[e];
    const b = edges[e + 1];
    const ax = points[a * 2];
    const ay = points[a * 2 + 1];
    const dx = points[b * 2] - ax;
    const dy = points[b * 2 + 1] - ay;
    let t = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = ax + dx * t - x;
    const ey = ay + dy * t - y;
    const distance = ex * ex + ey * ey;
    if (distance < best) {
      best = distance;
      bestA = a;
      bestB = b;
      bestT = t;
    }
  }
  out[bestA] = 1 - bestT;
  out[bestB] = bestT;
};
