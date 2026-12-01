import { describe, expect, it } from 'vitest';
import { createDecalPatchArrays } from './DecalPatch';
import type { DecalPatchArrays, DecalPatchCounts } from './DecalPatch';
import {
  findTextDecalPlane,
  getTextDecalScale,
  writeTextDecalQuads,
  type TextDecalGlyphs,
  type TextDecalPlacement,
  type TextDecalPlane,
} from './TextDecalLayout';

type Point = [number, number, number];

/**
 * A patch of triangles (each three points and their 0..1 over a 1 m box at the origin facing +z:
 * x and y + 0.5), not indexed, as a mesh surface writes it
 */
const createPatch = (
  triangles: Point[][]
): { arrays: DecalPatchArrays; counts: DecalPatchCounts } => {
  const arrays = createDecalPatchArrays(Math.max(4, triangles.length * 3));
  let vertex = 0;
  for (const triangle of triangles) {
    for (const [x, y, z] of triangle) {
      arrays.positions.set([x, y, z], vertex * 3);
      arrays.decalUvs.set([x + 0.5, y + 0.5], vertex * 2);
      arrays.indices[vertex] = vertex;
      vertex++;
    }
  }
  return { arrays, counts: { vertexCount: vertex, indexCount: vertex, stride: 1 } };
};

/** The box's two triangles at depth z, counter-clockwise seen from +z */
const square = (z: number, x0 = -0.5, x1 = 0.5): Point[][] => [
  [
    [x0, -0.5, z],
    [x1, -0.5, z],
    [x0, 0.5, z],
  ],
  [
    [x0, 0.5, z],
    [x1, -0.5, z],
    [x1, 0.5, z],
  ],
];

const UP_Z = { x: 0, y: 0, z: 1 };
const findPlane = (triangles: Point[][], hint: typeof UP_Z | undefined = UP_Z) => {
  const { arrays, counts } = createPatch(triangles);
  const plane: TextDecalPlane = { nx: 0, ny: 0, nz: 0, d: 0 };
  return findTextDecalPlane(arrays, counts, hint, plane) ? plane : null;
};

describe('getTextDecalScale', () => {
  // A text 4 em wide and 1 em high
  const box = { minX: -2, maxX: 2, minY: -0.5, maxY: 0.5 };

  it('fits the text in its box by its fit', () => {
    // CONTAIN: the smaller of 2 m ÷ 4 em and 1 m ÷ 1 em
    expect(getTextDecalScale(box, 'CONTAIN', 2, 1, 0.1)).toBe(0.5);
    expect(getTextDecalScale(box, 'CONTAIN', 8, 0.25, 0.1)).toBe(0.25);
    expect(getTextDecalScale(box, 'WIDTH', 8, 0.25, 0.1)).toBe(2);
    expect(getTextDecalScale(box, 'NONE', 8, 0.25, 0.1)).toBe(0.1);
  });

  it('takes the other way, or the font size, for a text without width or height', () => {
    const tall = { minX: 0, maxX: 0, minY: -0.5, maxY: 0.5 };
    expect(getTextDecalScale(tall, 'CONTAIN', 2, 0.5, 0.1)).toBe(0.5);
    expect(getTextDecalScale(tall, 'WIDTH', 2, 0.5, 0.1)).toBe(0.1);
    expect(getTextDecalScale({ minX: 0, maxX: 0, minY: 0, maxY: 0 }, 'CONTAIN', 2, 1, 0.3)).toBe(
      0.3
    );
  });
});

describe('findTextDecalPlane', () => {
  it('finds the plane of a flat patch covering the box', () => {
    expect(findPlane(square(0.25))).toEqual({ nx: 0, ny: 0, nz: 1, d: 0.25 });
    // Without a hint: the faces' own
    expect(findPlane(square(0.25), undefined)).toMatchObject({ nz: 1, d: 0.25 });
    // Split into four, one face tiny: still one plane
    expect(findPlane([...square(0, -0.5, 1e-7), ...square(0, 1e-7, 0.5)])).not.toBeNull();
  });

  it('refuses a step, a fold and a patch that doesn’t cover the box', () => {
    // Two halves 1 cm apart along the normal
    expect(findPlane([...square(0, -0.5, 0), ...square(0.01, 0, 0.5)])).toBeNull();
    // Within 2 mm: one plane, laid at the highest
    expect(findPlane([...square(0, -0.5, 0), ...square(0.001, 0, 0.5)])?.d).toBeCloseTo(0.001, 6);
    // The right half folded back 10° about the y axis (a box's edge, a barrel's facets)
    const t = Math.tan((10 * Math.PI) / 180) * 0.5;
    expect(
      findPlane([
        ...square(0, -0.5, 0),
        [
          [0, -0.5, 0],
          [0.5, -0.5, -t],
          [0, 0.5, 0],
        ],
        [
          [0, 0.5, 0],
          [0.5, -0.5, -t],
          [0.5, 0.5, -t],
        ],
      ])
    ).toBeNull();
    // The box's left half only (the surface ends under it)
    expect(findPlane(square(0, -0.5, 0))).toBeNull();
  });

  it('leaves out the faces turned away from the decal (a thin mesh’s back)', () => {
    const back = square(-0.02).map((triangle) => [triangle[0], triangle[2], triangle[1]]);
    expect(findPlane([...square(0), ...back])).toMatchObject({ nz: 1, d: 0 });
  });
});

describe('writeTextDecalQuads', () => {
  /** Two glyphs of 1 × 1 em side by side, a text box 2 em wide and 1 high centred at (1, 0.5) */
  const glyphs: TextDecalGlyphs = {
    count: 2,
    planeRects: new Float32Array([0, 0, 1, 1, 1, 0, 1, 1]),
    atlasRects: new Float32Array([0, 0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]),
    minX: 0,
    minY: 0,
    maxX: 2,
    maxY: 1,
  };
  const place = (fields: Partial<TextDecalPlacement> = {}): TextDecalPlacement => ({
    origin: { x: 10, y: 0, z: 0 },
    u: { x: 1, y: 0, z: 0 },
    v: { x: 0, y: 1, z: 0 },
    n: { x: 0, y: 0, z: 1 },
    width: 2,
    height: 1,
    scale: 1,
    align: 'CENTER',
    ...fields,
  });
  const write = (placement: TextDecalPlacement) => {
    const arrays = createDecalPatchArrays(8, { row: 1 });
    const out: DecalPatchCounts = { vertexCount: 0, indexCount: 0, stride: 0 };
    writeTextDecalQuads(glyphs, placement, arrays, { name: 'row', value: 7 }, out);
    return { arrays, out };
  };

  it('writes a quad per glyph on the plane, its atlas UVs from the tile’s top, uv1 over the box', () => {
    const { arrays, out } = write(place());
    expect(out).toEqual({ vertexCount: 8, indexCount: 12, stride: 1 });
    // The first glyph's corners: the box's left half, centred on the origin
    expect([...arrays.positions.subarray(0, 12)]).toEqual([
      9, -0.5, 0, 10, -0.5, 0, 9, 0.5, 0, 10, 0.5, 0,
    ]);
    // Its bottom at the tile's v + height (v from the top)
    expect([...arrays.uvs.subarray(0, 8)]).toEqual([0, 0.5, 0.5, 0.5, 0, 0, 0.5, 0]);
    expect([...arrays.decalUvs.subarray(8, 16)]).toEqual([0.5, 0, 1, 0, 0.5, 1, 1, 1]);
    expect([...arrays.normals.subarray(0, 3)]).toEqual([0, 0, 1]);
    expect([...arrays.attributes!.row.subarray(0, 8)]).toEqual([7, 7, 7, 7, 7, 7, 7, 7]);
    // Counter-clockwise seen from the normal's tip
    expect([...arrays.indices.subarray(0, 6)]).toEqual([0, 1, 2, 2, 1, 3]);
  });

  it('places the text across the box by its alignment, centred up and down', () => {
    const left = write(place({ width: 4, height: 2, align: 'LEFT' })).arrays.positions;
    expect([left[0], left[1]]).toEqual([8, -0.5]);
    const right = write(place({ width: 4, height: 2, align: 'RIGHT' })).arrays.positions;
    expect(right[0]).toBe(10);
  });

  it('clips the quads to the box, their UVs with them, and leaves out a glyph outside it', () => {
    // At 1.5 m per em the text is 3 m wide in a 2 m box: each glyph cut by its outer half metre
    const { arrays, out } = write(place({ scale: 1.5 }));
    expect([...arrays.positions.subarray(0, 3)]).toEqual([9, -0.5, 0]);
    // A third of the first glyph's tile cut off its left, a sixth off its top and bottom
    expect(arrays.uvs[0]).toBeCloseTo(0.5 / 3, 6);
    expect(arrays.uvs[1]).toBeCloseTo((0.5 * 5) / 6, 6);
    expect(out.indexCount).toBe(12);
    // The text moved past the box's right edge: only the first glyph's part inside
    const moved = write(place({ width: 1, align: 'LEFT', scale: 1 }));
    expect(moved.out.indexCount).toBe(6);
  });
});
