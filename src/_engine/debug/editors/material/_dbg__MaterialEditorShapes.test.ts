import type * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import {
  createPreviewShapeGeometry,
  MATERIAL_EDITOR_PREVIEW_SHAPES,
} from './_dbg__MaterialEditorShapes';

/** Each triangle's three `uv1` points */
const getUv1Triangles = (geometry: THREE.BufferGeometry) => {
  const uv1 = geometry.getAttribute('uv1');
  const index = geometry.getIndex();
  const count = index ? index.count : uv1.count;
  const at = (k: number) => {
    const i = index ? index.getX(k) : k;
    return [uv1.getX(i), uv1.getY(i)] as const;
  };
  const triangles: (readonly [number, number])[][] = [];
  for (let k = 0; k < count; k += 3) triangles.push([at(k), at(k + 1), at(k + 2)]);
  return triangles;
};

const signedArea = ([a, b, c]: (readonly [number, number])[]) =>
  ((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;

/** How many triangles cover each centre of an n × n grid over the UV square, at most */
const getMostCoverage = (triangles: (readonly [number, number])[][], n: number) => {
  const hits = new Uint8Array(n * n);
  let most = 0;
  for (const tri of triangles) {
    const area = signedArea(tri);
    if (Math.abs(area) < 1e-12) continue;
    const [a, b, c] = tri;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]) * n));
    const x1 = Math.min(n - 1, Math.ceil(Math.max(a[0], b[0], c[0]) * n));
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]) * n));
    const y1 = Math.min(n - 1, Math.ceil(Math.max(a[1], b[1], c[1]) * n));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const p = [(x + 0.5) / n, (y + 0.5) / n] as const;
        // Strictly inside: a centre on a shared edge isn't counted twice
        const w0 = signedArea([b, c, p]) / area;
        const w1 = signedArea([c, a, p]) / area;
        const w2 = 1 - w0 - w1;
        if (w0 > 1e-9 && w1 > 1e-9 && w2 > 1e-9) {
          most = Math.max(most, ++hits[y * n + x]);
        }
      }
    }
  }
  return most;
};

describe('the material editor’s preview shapes (p398 D1)', () => {
  it.each(MATERIAL_EDITOR_PREVIEW_SHAPES)(
    '%s: uv1 inside the square, no overlaps, no mirrored triangle',
    (shape) => {
      const geometry = createPreviewShapeGeometry(shape);
      expect(geometry.getAttribute('uv')).toBeDefined();
      const triangles = getUv1Triangles(geometry);
      // Within float32's rounding of the positions they're made from
      for (const point of triangles.flat()) {
        expect(point[0]).toBeGreaterThanOrEqual(-1e-6);
        expect(point[0]).toBeLessThanOrEqual(1 + 1e-6);
        expect(point[1]).toBeGreaterThanOrEqual(-1e-6);
        expect(point[1]).toBeLessThanOrEqual(1 + 1e-6);
      }
      // Counter-clockwise, as each front face is seen from outside (a collapsed one aside)
      const mirrored = triangles.filter((tri) => signedArea(tri) < -1e-12);
      expect(mirrored).toHaveLength(0);
      expect(getMostCoverage(triangles, 512)).toBe(1);
    }
  );

  it('the box’s and the cylinder’s own uv overlap, as a real mesh’s often do', () => {
    for (const shape of ['ROUNDED_BOX', 'CYLINDER'] as const) {
      const geometry = createPreviewShapeGeometry(shape);
      geometry.setAttribute('uv1', geometry.getAttribute('uv'));
      expect(getMostCoverage(getUv1Triangles(geometry), 64)).toBeGreaterThan(1);
    }
  });
});
