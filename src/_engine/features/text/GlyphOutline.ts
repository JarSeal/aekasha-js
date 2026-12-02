// A glyph's outline as polygons (p391 D1, moved here by p395 D1): path commands in em units (y
// up), each curve flattened within a tolerance, which the true SDF (`GlyphSdf.ts`) reads. The
// encoder (`devTools/assetPipeline/fonts/outline.ts`, with fontkit's commands) and the dynamic
// atlas's worker job (the `glyf` reader's) share it: one flattening, so a dynamic glyph's field is
// the static atlas's. Import-free, so the encoder imports it from devTools
// (`devTools/engineImports.test.ts`).

/**
 * A path command as fontkit gives it, in font units.
 * @internal
 */
export type OutlineCommand = {
  command: 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'bezierCurveTo' | 'closePath';
  args: number[];
};

/**
 * A closed polygon: x0, y0, x1, y1, … (em units, y up), its last point joined to its first.
 * @internal
 */
export type Contour = Float64Array;

/** Line segments per quadratic curve for a chord error within `tolerance`: |P0 − 2P1 + P2| / (4n²) */
const getQuadraticSteps = (d: number, tolerance: number) =>
  Math.max(1, Math.ceil(Math.sqrt(d / (4 * tolerance))));

/** Line segments per cubic curve for a chord error within `tolerance`: 3·max|ΔΔP| / (4n²) */
const getCubicSteps = (d: number, tolerance: number) =>
  Math.max(1, Math.ceil(Math.sqrt((3 * d) / (4 * tolerance))));

/**
 * A glyph's outline as closed polygons, in em units: font units over `unitsPerEm`, curves split
 * into segments whose chord strays at most `tolerance` em from the curve. A repeated point is
 * dropped, and a contour of fewer than three points.
 * @internal
 */
export const flattenOutline = (
  commands: readonly OutlineCommand[],
  unitsPerEm: number,
  tolerance: number
): Contour[] => {
  const contours: Contour[] = [];
  let points: number[] = [];
  let x = 0;
  let y = 0;
  const s = 1 / unitsPerEm;
  const push = (px: number, py: number) => {
    const n = points.length;
    if (n && points[n - 2] === px && points[n - 1] === py) return;
    points.push(px, py);
  };
  const close = () => {
    const n = points.length;
    if (n >= 4 && points[0] === points[n - 2] && points[1] === points[n - 1]) points.length -= 2;
    if (points.length >= 6) contours.push(Float64Array.from(points));
    points = [];
  };
  for (const { command, args } of commands) {
    const a = args.map((value) => value * s);
    if (command === 'moveTo') {
      close();
      [x, y] = a;
      push(x, y);
    } else if (command === 'lineTo') {
      [x, y] = a;
      push(x, y);
    } else if (command === 'quadraticCurveTo') {
      const [cx, cy, ex, ey] = a;
      const steps = getQuadraticSteps(Math.hypot(x - 2 * cx + ex, y - 2 * cy + ey), tolerance);
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const u = 1 - t;
        push(u * u * x + 2 * u * t * cx + t * t * ex, u * u * y + 2 * u * t * cy + t * t * ey);
      }
      [x, y] = [ex, ey];
    } else if (command === 'bezierCurveTo') {
      const [c1x, c1y, c2x, c2y, ex, ey] = a;
      const d = Math.max(
        Math.hypot(x - 2 * c1x + c2x, y - 2 * c1y + c2y),
        Math.hypot(c1x - 2 * c2x + ex, c1y - 2 * c2y + ey)
      );
      const steps = getCubicSteps(d, tolerance);
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const u = 1 - t;
        const b0 = u * u * u;
        const b1 = 3 * u * u * t;
        const b2 = 3 * u * t * t;
        const b3 = t * t * t;
        push(b0 * x + b1 * c1x + b2 * c2x + b3 * ex, b0 * y + b1 * c1y + b2 * c2y + b3 * ey);
      }
      [x, y] = [ex, ey];
    } else {
      close();
    }
  }
  close();
  return contours;
};
