import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createPreviewShapeGeometry } from '../../../debug/editors/material/_dbg__MaterialEditorShapes';
import { getUvOverlapShare, padUvIslands, rasterizeUvCoverage } from './_dbg__DecalUvCoverage';

/** A geometry of triangles given by their UVs alone (in `uv`), not indexed */
const fromUvTriangles = (triangles: number[][]) => {
  const geometry = new THREE.BufferGeometry();
  const uvs = triangles.flat();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(new Array((uvs.length / 2) * 3).fill(0), 3)
  );
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geometry;
};

describe('rasterizeUvCoverage', () => {
  it('counts a square of two triangles once everywhere, its diagonal through texel centres', () => {
    // The diagonal (0, 0)–(1, 1) runs through every (i + 0.5, i + 0.5) centre of a 4 × 4 grid
    const square = fromUvTriangles([
      [0, 0, 1, 0, 1, 1],
      [0, 0, 1, 1, 0, 1],
    ]);
    const coverage = rasterizeUvCoverage(square, 0, 4)!;
    expect([...coverage.counts]).toEqual(new Array(16).fill(1));
    expect(coverage.covered).toBe(16);
    expect(coverage.overlapped).toBe(0);
    // Indexed the same: a shared edge counts once
    const indexed = new THREE.PlaneGeometry(1, 1, 3, 5);
    const plane = rasterizeUvCoverage(indexed, 0, 12, 10)!;
    expect(plane.covered).toBe(120);
    expect(plane.overlapped).toBe(0);
  });

  it('counts both windings, an overlap twice, and nothing for a degenerate triangle', () => {
    const coverage = rasterizeUvCoverage(
      fromUvTriangles([
        [0, 0, 0.5, 0, 0, 0.5],
        // Mirrored over the first
        [0, 0, 0, 0.5, 0.5, 0],
        [0.6, 0.6, 0.8, 0.8, 0.7, 0.7],
      ]),
      0,
      8
    )!;
    expect(coverage.covered).toBeGreaterThan(0);
    expect(coverage.overlapped).toBe(coverage.covered);
    expect(getUvOverlapShare(coverage)).toBe(1);
  });

  it('lays row 0 at v = 0 and counts the triangles past the square', () => {
    const coverage = rasterizeUvCoverage(
      fromUvTriangles([
        [0, 0, 1, 0, 0, 0.25],
        [0, 0.9, 1.5, 0.9, 0, 1.2],
      ]),
      0,
      4
    )!;
    // The bottom triangle: row 0's first texels, nothing in row 3 but the second's
    expect(coverage.counts[0]).toBe(1);
    expect(coverage.counts[3 * 4 + 3]).toBe(0);
    expect(coverage.outsideTriangles).toBe(1);
  });

  it('reads the UV set asked for, null without it', () => {
    const box = new THREE.BoxGeometry();
    expect(rasterizeUvCoverage(box, 1, 8)).toBeNull();
    box.setAttribute('uv1', box.getAttribute('uv').clone());
    expect(rasterizeUvCoverage(box, 1, 8)?.covered).toBe(64);
  });

  it("finds the editor shapes' uv overlapping on the box and the cylinder, their uv1 not", () => {
    const share = (shape: Parameters<typeof createPreviewShapeGeometry>[0], set: number) =>
      getUvOverlapShare(rasterizeUvCoverage(createPreviewShapeGeometry(shape), set, 256)!);
    expect(share('ROUNDED_BOX', 0)).toBeGreaterThan(0.9);
    expect(share('CYLINDER', 0)).toBeGreaterThan(0.1);
    expect(share('BALL', 0)).toBe(0);
    expect(share('PLANE', 0)).toBe(0);
    for (const shape of ['ROUNDED_BOX', 'CYLINDER', 'PLANE', 'BALL'] as const) {
      expect(share(shape, 1), shape).toBe(0);
    }
  });
});

describe('padUvIslands', () => {
  it('fills rings round the covered texels with their neighbours’ mean, the rest kept', () => {
    // A 6 × 1 row: texels 2 and 3 covered
    const coverage = {
      width: 6,
      height: 1,
      counts: new Uint8Array([0, 0, 1, 1, 0, 0]),
      covered: 2,
      overlapped: 0,
      outsideTriangles: 0,
    };
    const data = new Uint8Array(6 * 4);
    data.set([10, 20, 30, 40], 2 * 4);
    data.set([50, 60, 70, 80], 3 * 4);
    expect(padUvIslands(data, coverage, 1)).toBe(2);
    expect([...data.slice(4, 8)]).toEqual([10, 20, 30, 40]);
    expect([...data.slice(16, 20)]).toEqual([50, 60, 70, 80]);
    expect([...data.slice(0, 4)]).toEqual([0, 0, 0, 0]);
    // Two more rings reach the ends, and stop when nothing is left
    expect(padUvIslands(data, coverage, 3)).toBe(4);
    expect([...data.slice(0, 4)]).toEqual([10, 20, 30, 40]);
  });

  it('averages the sides it meets, and refuses data of another size', () => {
    const coverage = {
      width: 3,
      height: 3,
      counts: new Uint8Array([0, 1, 0, 1, 0, 0, 0, 0, 0]),
      covered: 2,
      overlapped: 0,
      outsideTriangles: 0,
    };
    const data = new Uint8Array(9 * 4);
    data.set([100, 0, 0, 255], 1 * 4);
    data.set([0, 100, 0, 255], 3 * 4);
    padUvIslands(data, coverage, 1);
    // The corner meets both
    expect([...data.slice(0, 4)]).toEqual([50, 50, 0, 255]);
    expect(() => padUvIslands(new Uint8Array(4), coverage, 1)).toThrow(/1 texels, the coverage 9/);
  });
});
