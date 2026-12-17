// p383 Phase 5 (section 4)
/**
 * The animation editor's blend space, drawn under the UI kit's 2D pad: its triangles, the one the
 * point is in filled, and its points, each as large as its weight. The pad is the editor (its point
 * the value, its keys and its spin buttons), so the figure is decoration.
 */
import type { SoloSpace, SpaceWeights } from './_dbg__SandboxSolo';
import styles from './AnimationEditor.module.scss';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** The figure's box, as the pad's: a square */
const SIZE = 100;
const MIN_RADIUS = 1.2;
const MAX_RADIUS = 4;

const createPart = (tag: string, attr: Record<string, string>) => {
  const part = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attr)) part.setAttribute(key, value);
  return part;
};

/** Creates a 2D space's figure.
 * @returns it and what writes the points' weights */
export const createBlendSpaceFigure = (
  { points, range }: SoloSpace,
  { triangles }: Pick<SpaceWeights, 'triangles'>
): { elem: SVGSVGElement; setWeights: (weights: ArrayLike<number>) => void } => {
  const elem = createPart('svg', {
    class: styles.blendFigure,
    viewBox: `0 0 ${SIZE} ${SIZE}`,
    'aria-hidden': 'true',
  }) as SVGSVGElement;
  const places = points.map(({ x, y }) => ({
    x: ((x - range.x.min) / (range.x.max - range.x.min)) * SIZE,
    y: (1 - (y - range.y.min) / (range.y.max - range.y.min)) * SIZE,
  }));
  const faces: { elem: Element; corners: number[] }[] = [];
  for (let t = 0; t < triangles.length; t += 3) {
    const corners = [triangles[t], triangles[t + 1], triangles[t + 2]];
    const face = createPart('polygon', {
      points: corners.map((i) => `${places[i].x.toFixed(2)},${places[i].y.toFixed(2)}`).join(' '),
    });
    elem.append(face);
    faces.push({ elem: face, corners });
  }
  const dots = places.map(({ x, y }) => {
    const dot = createPart('circle', { cx: x.toFixed(2), cy: y.toFixed(2), r: String(MIN_RADIUS) });
    elem.append(dot);
    return dot;
  });
  return {
    elem,
    setWeights: (weights) => {
      // The first whose corners hold it all: a point on an edge is in two
      const filled = faces.find(
        ({ corners: [a, b, c] }) => weights[a] + weights[b] + weights[c] > 0.999
      );
      for (const face of faces) face.elem.toggleAttribute('data-active', face === filled);
      dots.forEach((dot, i) => {
        dot.setAttribute('r', (MIN_RADIUS + weights[i] * (MAX_RADIUS - MIN_RADIUS)).toFixed(2));
        dot.toggleAttribute('data-active', weights[i] > 0.001);
      });
    },
  };
};
