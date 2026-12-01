// Text decals' geometry (p397 D2, the flat path): the text's size in its box by its fit, whether
// the surface's patch under the box is flat (one plane that covers the whole box), and the glyph
// quads on that plane, one per glyph, clipped to the box, written over the patch. Pure: no three,
// no ECS; the decal patch's arrays in and out.
import type { TextAlign } from '../text/TextTypes';
import type { DecalPatchArrays, DecalPatchCounts } from './DecalPatch';
import type { TextDecalFit } from './TextDecalSource';

/**
 * A text laid out in em, its box's centre wherever the layout put it: what the glyph quads are
 * placed from.
 * @internal
 */
export type TextDecalGlyphs = {
  /** Inked glyphs. */
  count: number;
  /** Four per glyph: the quad's `x, y, width, height` in em, y up. */
  planeRects: Float32Array;
  /** Four per glyph: the atlas tile's `u, v, width, height`, `v` from the top. */
  atlasRects: Float32Array;
  /** The box (the lines' advances, ascender to descender), em. */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

/**
 * The text's metres per em in a box of `width` × `height` metres by its fit: `CONTAIN` as large as
 * fits both ways, `WIDTH` across the width, `NONE` its `fontSize`. A box without width or height
 * takes the other way's fit.
 * @internal
 */
export const getTextDecalScale = (
  glyphs: Pick<TextDecalGlyphs, 'minX' | 'minY' | 'maxX' | 'maxY'>,
  fit: TextDecalFit,
  width: number,
  height: number,
  fontSize: number
) => {
  if (fit === 'NONE') return fontSize;
  const textWidth = glyphs.maxX - glyphs.minX;
  const textHeight = glyphs.maxY - glyphs.minY;
  const across = textWidth > 0 ? width / textWidth : Infinity;
  if (fit === 'WIDTH') return Number.isFinite(across) ? across : fontSize;
  const scale = Math.min(across, textHeight > 0 ? height / textHeight : Infinity);
  return Number.isFinite(scale) ? scale : fontSize;
};

/**
 * A flat patch's plane: its unit normal and the largest `position · normal` of its vertices (so
 * nothing of the surface pokes through quads laid there).
 * @internal
 */
export type TextDecalPlane = { nx: number; ny: number; nz: number; d: number };

/** Faces within this angle of the patch's mean normal are one plane: cos 2° */
const FLAT_COS = Math.cos((2 * Math.PI) / 180);
/** Vertices within this many metres along the normal are on one plane */
const FLAT_DISTANCE = 0.002;
/** The share of the box the patch's faces must cover (the surface's clipping rounds it) */
const FLAT_COVERAGE = 0.995;
/** A face smaller than this (m², or of the box) has no reliable normal: left out */
const TINY_AREA = 1e-10;

/**
 * Whether the patch a surface wrote is flat under the decal's whole box: its faces turned toward
 * `hint` (a thin mesh's back faces left out) within 2° of their mean normal, their vertices within
 * 2 mm of one plane, and covering the box (their area in the decal's 0..1, `uv1`, at least 0.995).
 * Writes the plane into `out` when it is.
 * @internal
 * @param hint the decal's normal (none: the faces' summed normal)
 */
export const findTextDecalPlane = (
  arrays: Pick<DecalPatchArrays, 'positions' | 'decalUvs' | 'indices'>,
  counts: Pick<DecalPatchCounts, 'indexCount'>,
  hint: { x: number; y: number; z: number } | undefined,
  out: TextDecalPlane
) => {
  const { positions: p, decalUvs: t, indices } = arrays;
  const triangles = Math.floor(counts.indexCount / 3);
  let hx = hint?.x ?? 0;
  let hy = hint?.y ?? 0;
  let hz = hint?.z ?? 0;
  if (!hint) {
    for (let i = 0; i < triangles; i++) {
      faceNormal(p, indices, i);
      hx += face.x;
      hy += face.y;
      hz += face.z;
    }
  }
  // The faces turned toward the hint: their area-weighted normal and their area in the box
  let mx = 0;
  let my = 0;
  let mz = 0;
  let coverage = 0;
  for (let i = 0; i < triangles; i++) {
    faceNormal(p, indices, i);
    if (face.x * hx + face.y * hy + face.z * hz <= 0) continue;
    mx += face.x;
    my += face.y;
    mz += face.z;
    const a = indices[i * 3] * 2;
    const b = indices[i * 3 + 1] * 2;
    const c = indices[i * 3 + 2] * 2;
    coverage +=
      Math.abs((t[b] - t[a]) * (t[c + 1] - t[a + 1]) - (t[c] - t[a]) * (t[b + 1] - t[a + 1])) / 2;
  }
  const length = Math.hypot(mx, my, mz);
  if (!(length > TINY_AREA) || coverage < FLAT_COVERAGE) return false;
  mx /= length;
  my /= length;
  mz /= length;
  let dMin = Infinity;
  let dMax = -Infinity;
  for (let i = 0; i < triangles; i++) {
    faceNormal(p, indices, i);
    if (face.x * hx + face.y * hy + face.z * hz <= 0) continue;
    const area = Math.hypot(face.x, face.y, face.z);
    if (area > TINY_AREA && (face.x * mx + face.y * my + face.z * mz) / area < FLAT_COS) {
      return false;
    }
    for (let k = 0; k < 3; k++) {
      const v = indices[i * 3 + k] * 3;
      const d = p[v] * mx + p[v + 1] * my + p[v + 2] * mz;
      if (d < dMin) dMin = d;
      if (d > dMax) dMax = d;
    }
  }
  if (dMax - dMin > FLAT_DISTANCE) return false;
  out.nx = mx;
  out.ny = my;
  out.nz = mz;
  out.d = dMax;
  return true;
};

/** A face's normal, its length twice its area (written by `faceNormal`) */
const face = { x: 0, y: 0, z: 0 };

const faceNormal = (p: Float32Array, indices: Uint16Array, triangle: number) => {
  const a = indices[triangle * 3] * 3;
  const b = indices[triangle * 3 + 1] * 3;
  const c = indices[triangle * 3 + 2] * 3;
  const ux = p[b] - p[a];
  const uy = p[b + 1] - p[a + 1];
  const uz = p[b + 2] - p[a + 2];
  const vx = p[c] - p[a];
  const vy = p[c + 1] - p[a + 1];
  const vz = p[c + 2] - p[a + 2];
  face.x = uy * vz - uz * vy;
  face.y = uz * vx - ux * vz;
  face.z = ux * vy - uy * vx;
};

/**
 * Where the glyph quads go: the box's centre on the plane and its axes (unit, on the plane: u
 * along the box's width, v up its height, the plane's normal n), its size and the text's scale.
 * @internal
 */
export type TextDecalPlacement = {
  origin: { x: number; y: number; z: number };
  u: { x: number; y: number; z: number };
  v: { x: number; y: number; z: number };
  n: { x: number; y: number; z: number };
  /** The box, metres. */
  width: number;
  height: number;
  /** Metres per em. */
  scale: number;
  /** Each line's place across the box: the text's box at the box's left, centre or right. */
  align: TextAlign;
};

/**
 * Where the text's box goes in the decal's box, metres from its centre: centred up and down, by
 * `align` across. Writes `out.x` and `out.y` (the em origin's place) and returns `out`.
 * @internal
 */
export const getTextDecalOffset = (
  glyphs: Pick<TextDecalGlyphs, 'minX' | 'minY' | 'maxX' | 'maxY'>,
  box: Pick<TextDecalPlacement, 'width' | 'scale' | 'align'>,
  out: { x: number; y: number }
) => {
  const { width, scale, align } = box;
  const halfW = width / 2;
  out.x =
    align === 'LEFT'
      ? -halfW - glyphs.minX * scale
      : align === 'RIGHT'
        ? halfW - glyphs.maxX * scale
        : -((glyphs.minX + glyphs.maxX) / 2) * scale;
  out.y = -((glyphs.minY + glyphs.maxY) / 2) * scale;
  return out;
};

const offset = { x: 0, y: 0 };

/**
 * The most glyph quads a text has: 4 vertices each.
 * @internal
 */
export const getTextDecalVertexCount = (glyphs: Pick<TextDecalGlyphs, 'count'>) => glyphs.count * 4;

/**
 * Writes a quad per glyph into the patch's arrays: on the placement's plane, the text's box
 * centred up and down and placed across by `align`, each quad clipped to the box (its atlas UVs
 * with it) and left out when nothing of it is inside; `uv` the atlas's, `uv1` 0..1 over the box,
 * the normals the plane's, the extra attribute `row` (when the arrays have it) `rowValue`. The
 * arrays hold `getTextDecalVertexCount` vertices.
 * @internal
 * @returns the counts written into `out` (`indexCount` 0: no glyph in the box)
 */
export const writeTextDecalQuads = (
  glyphs: TextDecalGlyphs,
  placement: TextDecalPlacement,
  arrays: DecalPatchArrays,
  row: { name: string; value: number } | undefined,
  out: DecalPatchCounts
) => {
  const { origin, u, v, n, width, height, scale } = placement;
  const { positions, normals, uvs, decalUvs, indices } = arrays;
  const rows = row && arrays.attributes?.[row.name];
  const halfW = width / 2;
  const halfH = height / 2;
  const { x: offsetX, y: offsetY } = getTextDecalOffset(glyphs, placement, offset);
  let vertex = 0;
  let index = 0;
  for (let g = 0; g < glyphs.count; g++) {
    const o = g * 4;
    const x0 = glyphs.planeRects[o] * scale + offsetX;
    const y0 = glyphs.planeRects[o + 1] * scale + offsetY;
    const x1 = x0 + glyphs.planeRects[o + 2] * scale;
    const y1 = y0 + glyphs.planeRects[o + 3] * scale;
    const cx0 = Math.max(x0, -halfW);
    const cy0 = Math.max(y0, -halfH);
    const cx1 = Math.min(x1, halfW);
    const cy1 = Math.min(y1, halfH);
    if (!(cx1 > cx0) || !(cy1 > cy0)) continue;
    const au = glyphs.atlasRects[o];
    const av = glyphs.atlasRects[o + 1];
    const aw = glyphs.atlasRects[o + 2];
    const ah = glyphs.atlasRects[o + 3];
    for (let k = 0; k < 4; k++) {
      const x = k & 1 ? cx1 : cx0;
      const y = k & 2 ? cy1 : cy0;
      const i3 = (vertex + k) * 3;
      const i2 = (vertex + k) * 2;
      positions[i3] = origin.x + u.x * x + v.x * y;
      positions[i3 + 1] = origin.y + u.y * x + v.y * y;
      positions[i3 + 2] = origin.z + u.z * x + v.z * y;
      normals[i3] = n.x;
      normals[i3 + 1] = n.y;
      normals[i3 + 2] = n.z;
      // The tile's v is from the top: the quad's bottom at v + height
      uvs[i2] = au + ((x - x0) / (x1 - x0)) * aw;
      uvs[i2 + 1] = av + ((y1 - y) / (y1 - y0)) * ah;
      decalUvs[i2] = (x + halfW) / width;
      decalUvs[i2 + 1] = (y + halfH) / height;
      if (rows) rows[vertex + k] = row.value;
    }
    // Counter-clockwise seen from the normal's tip (u × v = n)
    indices[index] = vertex;
    indices[index + 1] = vertex + 1;
    indices[index + 2] = vertex + 2;
    indices[index + 3] = vertex + 2;
    indices[index + 4] = vertex + 1;
    indices[index + 5] = vertex + 3;
    vertex += 4;
    index += 6;
  }
  out.vertexCount = vertex;
  out.indexCount = index;
  out.stride = 1;
  return out;
};
