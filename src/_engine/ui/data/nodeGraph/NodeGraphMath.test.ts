import { describe, expect, it } from 'vitest';
import {
  clampZoom,
  clipToBox,
  findBoxAt,
  findNearestInDirection,
  getBounds,
  getEdgeBows,
  getEdgeShape,
  getFitView,
  getStartView,
  snapToGrid,
  stepToGridLine,
} from './NodeGraphMath';

const box = (x: number, y: number, width = 100, height = 40) => ({ x, y, width, height });

describe('clipToBox', () => {
  it('leaves through the side the line crosses', () => {
    expect(clipToBox(box(0, 0), { x: 200, y: 0 })).toEqual({ x: 50, y: 0 });
    expect(clipToBox(box(0, 0), { x: 0, y: -100 })).toEqual({ x: 0, y: -20 });
    // A shallow diagonal leaves through the side, a steep one through the top
    expect(clipToBox(box(0, 0), { x: 100, y: 20 })).toEqual({ x: 50, y: 10 });
    expect(clipToBox(box(0, 0), { x: 10, y: 100 })).toEqual({ x: 2, y: 20 });
  });

  it('stays at the centre toward the centre', () => {
    expect(clipToBox(box(5, 5), { x: 5, y: 5 })).toEqual({ x: 5, y: 5 });
  });
});

describe('getEdgeShape', () => {
  it('draws a straight edge between the borders, the head at the target', () => {
    const shape = getEdgeShape(box(0, 0), box(300, 0), 0);
    expect(shape.line).toBe('M50 0L241 0');
    expect(shape.head).toBe('M250 0L241 4.5L241 -4.5Z');
    expect(shape.mid).toEqual({ x: 150, y: 0 });
  });

  it('bows a curved edge to its own left, its middle off the line', () => {
    const right = getEdgeShape(box(0, 0), box(300, 0), 28);
    const back = getEdgeShape(box(300, 0), box(0, 0), 28);
    expect(right.line).toMatch(/^M\S+ \S+Q150 -28 /);
    // The other way, the other side
    expect(back.line).toMatch(/Q150 28 /);
    expect(right.mid.y).toBeLessThan(0);
    expect(back.mid.y).toBeGreaterThan(0);
  });

  it('draws a loop over its node', () => {
    const node = box(0, 0);
    const shape = getEdgeShape(node, node, 0);
    expect(shape.line.startsWith('M-24 -20C')).toBe(true);
    expect(shape.mid.x).toBe(0);
    expect(shape.mid.y).toBeLessThan(-20);
  });
});

describe('getEdgeBows', () => {
  it('keeps a lone edge straight, parts two opposite ones and spreads parallel ones', () => {
    const bows = getEdgeBows([
      { id: 'ab', from: 'a', to: 'b' },
      { id: 'ba', from: 'b', to: 'a' },
      { id: 'bc', from: 'b', to: 'c' },
      { id: 'cd', from: 'c', to: 'd' },
      { id: 'cd2', from: 'c', to: 'd' },
      { id: 'aa', from: 'a', to: 'a' },
    ]);
    expect(Object.fromEntries(bows)).toEqual({ ab: 28, ba: 28, bc: 0, cd: 0, cd2: 28, aa: 0 });
  });
});

describe('findNearestInDirection', () => {
  const points = [
    { id: 'right', x: 100, y: 10 },
    { id: 'farRight', x: 300, y: 0 },
    { id: 'down', x: 0, y: 100 },
    { id: 'downRight', x: 90, y: 200 },
  ];
  const from = { x: 0, y: 0 };

  it('takes the nearest in the cone that way', () => {
    expect(findNearestInDirection(from, points, 'right')?.id).toBe('right');
    expect(findNearestInDirection(from, points, 'down')?.id).toBe('down');
  });

  it('falls back to the nearest ahead outside the cone, and null with none ahead', () => {
    expect(findNearestInDirection({ x: 0, y: 150 }, points, 'right')?.id).toBe('downRight');
    expect(findNearestInDirection(from, points, 'left')).toBeNull();
    expect(findNearestInDirection(from, points, 'up')).toBeNull();
  });

  it('prefers one in the cone over a nearer one outside it', () => {
    const near = [
      { id: 'aside', x: 20, y: 60 },
      { id: 'ahead', x: 120, y: 30 },
    ];
    expect(findNearestInDirection(from, near, 'right')?.id).toBe('ahead');
  });
});

describe('findBoxAt, getBounds, getFitView, snapToGrid', () => {
  it('finds the topmost box under a point', () => {
    const boxes = [
      { ...box(0, 0), id: 'a' },
      { ...box(40, 0), id: 'b' },
    ];
    expect(findBoxAt({ x: 30, y: 0 }, boxes)?.id).toBe('b');
    expect(findBoxAt({ x: -40, y: 10 }, boxes)?.id).toBe('a');
    expect(findBoxAt({ x: 0, y: 30 }, boxes)).toBeNull();
  });

  it('fits the bounds, never zoomed in past 1', () => {
    const bounds = getBounds([box(0, 0), box(400, 200)]);
    expect(bounds).toEqual({ left: -50, top: -20, right: 450, bottom: 220 });
    expect(getFitView(bounds, 600, 360, 24)).toEqual({ x: 200, y: 100, zoom: 1 });
    const half = getFitView(bounds, 274, 360, 12);
    expect(half.zoom).toBeCloseTo(0.5);
    expect(getFitView(null, 600, 360, 24)).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(getBounds([])).toBeNull();
  });

  it('starts at all of it, or at the least zoom on its start, the graph’s ends kept at the view’s', () => {
    // 1,100 wide: all of it at 552 / 1,100 in a 600 × 360 box, padded 24
    const wide = getBounds([box(0, 0), box(1000, 0)]);
    expect(getStartView(wide, box(0, 0), 600, 360, 24, 0.4)).toEqual(
      getFitView(wide, 600, 360, 24)
    );
    // At 1: the left edge 24 px in (-50 - 24 + 300), centred on y
    expect(getStartView(wide, box(0, 0), 600, 360, 24, 1)).toEqual({ x: 226, y: 0, zoom: 1 });
    // A start at the right end stays in view, its right edge 24 px in
    expect(getStartView(wide, box(1000, 0), 600, 360, 24, 1).x).toBe(774);
    // Tall: centred on the start, but no farther than the graph's end
    const tall = getBounds([box(0, -500), box(0, 500)]);
    expect(getStartView(tall, box(0, 500), 600, 360, 24, 1)).toEqual({ x: 0, y: 364, zoom: 1 });
    expect(getStartView(tall, box(0, 0), 600, 360, 24, 1).y).toBe(0);
    // No start: all of it
    expect(getStartView(wide, null, 600, 360, 24, 1)).toEqual(getFitView(wide, 600, 360, 24));
  });

  it('keeps the zoom in its limits and snaps to the grid', () => {
    expect(clampZoom(10)).toBe(2);
    expect(clampZoom(0.01)).toBe(0.2);
    expect(clampZoom(NaN)).toBe(1);
    expect(snapToGrid({ x: 23, y: -9 }, 16)).toEqual({ x: 16, y: -16 });
    expect(snapToGrid({ x: 23, y: -9 }, 0)).toEqual({ x: 23, y: -9 });
  });

  it('steps to the next grid line that way: a whole step from one, to the next between two', () => {
    expect(stepToGridLine(32, 1, 16)).toBe(48);
    expect(stepToGridLine(32, -1, 16)).toBe(16);
    expect(stepToGridLine(40, 1, 16)).toBe(48);
    expect(stepToGridLine(40, -1, 16)).toBe(32);
    expect(stepToGridLine(0.1 * 3 * 160, 1, 16)).toBe(64);
    expect(stepToGridLine(40, 0, 16)).toBe(40);
    expect(stepToGridLine(40, 1, 0)).toBe(41);
  });
});
