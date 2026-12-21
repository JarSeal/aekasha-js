// The node graph's geometry (NodeGraph.ts), pure: an edge's path between two boxes, the bows that
// keep two edges between the same nodes apart, the nearest node in a direction (the arrows'), the
// box under a point, and the bounds and the zoom that fit them.
import type { NodeGraphPoint, NodeGraphView } from './NodeGraphTypes';

/**
 * A node's box: its centre and its size, px at zoom 1.
 * @internal
 */
export type NodeGraphBox = { x: number; y: number; width: number; height: number };

/**
 * An edge as drawn: its line's path, its arrowhead's, and where its label goes.
 * @internal
 */
export type NodeGraphEdgeShape = { line: string; head: string; mid: NodeGraphPoint };

/**
 * A direction the arrows move in.
 * @internal
 */
export type NodeGraphDirection = 'left' | 'right' | 'up' | 'down';

/**
 * The farthest a node graph zooms out.
 * @internal
 */
export const MIN_ZOOM = 0.2;
/**
 * The farthest a node graph zooms in.
 * @internal
 */
export const MAX_ZOOM = 2;
/** How far a bowed edge's middle is from the straight line, px */
const BOW = 28;
/** An arrowhead's length and half its width, px */
const HEAD_LENGTH = 9;
const HEAD_HALF_WIDTH = 4.5;
/** A loop's height over its node, px */
const LOOP_HEIGHT = 44;

/** A number in a path: a tenth of a pixel is enough */
const n = (value: number) => String(Math.round(value * 10) / 10);

/**
 * Where the line from a box's centre toward `toward` leaves the box.
 * @internal
 */
export const clipToBox = (box: NodeGraphBox, toward: NodeGraphPoint): NodeGraphPoint => {
  const dx = toward.x - box.x;
  const dy = toward.y - box.y;
  if (dx === 0 && dy === 0) return { x: box.x, y: box.y };
  const halfW = box.width / 2;
  const halfH = box.height / 2;
  const t = Math.min(
    dx !== 0 ? halfW / Math.abs(dx) : Infinity,
    dy !== 0 ? halfH / Math.abs(dy) : Infinity
  );
  return { x: box.x + dx * t, y: box.y + dy * t };
};

/** The arrowhead at `tip` pointing away from `from`, and where the line stops under it */
const getHead = (from: NodeGraphPoint, tip: NodeGraphPoint) => {
  const dx = tip.x - from.x;
  const dy = tip.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  const base = { x: tip.x - ux * HEAD_LENGTH, y: tip.y - uy * HEAD_LENGTH };
  const head =
    `M${n(tip.x)} ${n(tip.y)}` +
    `L${n(base.x - uy * HEAD_HALF_WIDTH)} ${n(base.y + ux * HEAD_HALF_WIDTH)}` +
    `L${n(base.x + uy * HEAD_HALF_WIDTH)} ${n(base.y - ux * HEAD_HALF_WIDTH)}Z`;
  return { head, base };
};

/** A loop from a node's top back onto it */
const getLoopShape = (box: NodeGraphBox): NodeGraphEdgeShape => {
  const top = box.y - box.height / 2;
  const spread = Math.min(box.width / 4, 24);
  const start = { x: box.x - spread, y: top };
  const end = { x: box.x + spread, y: top };
  const c1 = { x: start.x - 16, y: top - LOOP_HEIGHT };
  const c2 = { x: end.x + 16, y: top - LOOP_HEIGHT };
  const { head, base } = getHead(c2, end);
  return {
    line: `M${n(start.x)} ${n(start.y)}C${n(c1.x)} ${n(c1.y)} ${n(c2.x)} ${n(c2.y)} ${n(base.x)} ${n(base.y)}`,
    head,
    // A cubic's middle: (p0 + 3 c1 + 3 c2 + p3) / 8
    mid: { x: box.x, y: top - (LOOP_HEIGHT * 3) / 4 },
  };
};

/**
 * An edge from one box to another (the same box: a loop over it), bowed to its left by `bow`
 * (px; 0 straight), its arrowhead at the target's border.
 * @internal
 */
export const getEdgeShape = (
  from: NodeGraphBox,
  to: NodeGraphBox,
  bow: number,
  isLoop = from === to
): NodeGraphEdgeShape => {
  if (isLoop) return getLoopShape(from);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  // The left of the direction, on screen (y down): (dy, -dx)
  const control = {
    x: (from.x + to.x) / 2 + (dy / length) * bow,
    y: (from.y + to.y) / 2 - (dx / length) * bow,
  };
  const start = clipToBox(from, control);
  const end = clipToBox(to, control);
  const { head, base } = getHead(bow === 0 ? start : control, end);
  const line =
    bow === 0
      ? `M${n(start.x)} ${n(start.y)}L${n(base.x)} ${n(base.y)}`
      : `M${n(start.x)} ${n(start.y)}Q${n(control.x)} ${n(control.y)} ${n(base.x)} ${n(base.y)}`;
  // A quadratic's middle: (p0 + 2 c + p2) / 4
  const mid =
    bow === 0
      ? { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
      : { x: (start.x + 2 * control.x + end.x) / 4, y: (start.y + 2 * control.y + end.y) / 4 };
  return { line, head, mid };
};

/**
 * Each edge's bow: an edge alone between two nodes is straight; with one the other way, each
 * bows to its own left (so they part); more the same way, each further out.
 * @internal
 */
export const getEdgeBows = (
  edges: readonly { id: string; from: string; to: string }[]
): Map<string, number> => {
  const byPair = new Map<string, number>();
  for (const edge of edges) {
    const key = `${edge.from}\n${edge.to}`;
    byPair.set(key, (byPair.get(key) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  const bows = new Map<string, number>();
  for (const edge of edges) {
    const key = `${edge.from}\n${edge.to}`;
    const index = seen.get(key) ?? 0;
    seen.set(key, index + 1);
    const hasOpposite = edge.from !== edge.to && byPair.has(`${edge.to}\n${edge.from}`);
    bows.set(edge.id, (index + (hasOpposite ? 1 : 0)) * BOW);
  }
  return bows;
};

const DIRECTIONS: Record<NodeGraphDirection, NodeGraphPoint> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
};

/**
 * The nearest point that way from `from`: inside the 90° cone around the direction the nearest,
 * else the nearest ahead weighing the sideways distance twice; null when none is ahead.
 * @internal
 */
export const findNearestInDirection = <T extends NodeGraphPoint>(
  from: NodeGraphPoint,
  candidates: Iterable<T>,
  direction: NodeGraphDirection
): T | null => {
  const { x: ux, y: uy } = DIRECTIONS[direction];
  let best: T | null = null;
  let bestScore = Infinity;
  let isBestInCone = false;
  for (const candidate of candidates) {
    const dx = candidate.x - from.x;
    const dy = candidate.y - from.y;
    const ahead = dx * ux + dy * uy;
    if (ahead <= 0.5) continue;
    const aside = Math.abs(dx * uy - dy * ux);
    const isInCone = aside <= ahead;
    if (isBestInCone && !isInCone) continue;
    const score = isInCone ? Math.hypot(dx, dy) : ahead + 2 * aside;
    if ((isInCone && !isBestInCone) || score < bestScore) {
      best = candidate;
      bestScore = score;
      isBestInCone = isInCone;
    }
  }
  return best;
};

/**
 * The last box (the topmost drawn) holding a point, or null.
 * @internal
 */
export const findBoxAt = <T extends NodeGraphBox>(
  point: NodeGraphPoint,
  boxes: readonly T[]
): T | null => {
  for (let i = boxes.length - 1; i >= 0; i--) {
    const box = boxes[i];
    if (Math.abs(point.x - box.x) <= box.width / 2 && Math.abs(point.y - box.y) <= box.height / 2) {
      return box;
    }
  }
  return null;
};

/**
 * The boxes' bounds, or null for none.
 * @internal
 */
export const getBounds = (boxes: Iterable<NodeGraphBox>) => {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const box of boxes) {
    left = Math.min(left, box.x - box.width / 2);
    top = Math.min(top, box.y - box.height / 2);
    right = Math.max(right, box.x + box.width / 2);
    bottom = Math.max(bottom, box.y + box.height / 2);
  }
  return left === Infinity ? null : { left, top, right, bottom };
};

/**
 * A zoom kept in its limits.
 * @internal
 */
export const clampZoom = (zoom: number) =>
  Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number.isFinite(zoom) ? zoom : 1));

/**
 * The view that shows the bounds in a box of `width` × `height` px with `padding` around, zoomed
 * in no further than 1.
 * @internal
 */
export const getFitView = (
  bounds: { left: number; top: number; right: number; bottom: number } | null,
  width: number,
  height: number,
  padding: number
): NodeGraphView => {
  if (!bounds) return { x: 0, y: 0, zoom: 1 };
  const spanX = Math.max(1, bounds.right - bounds.left);
  const spanY = Math.max(1, bounds.bottom - bounds.top);
  const zoom = clampZoom(
    Math.min(1, (width - 2 * padding) / spanX, (height - 2 * padding) / spanY)
  );
  return { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2, zoom };
};

/**
 * The view a graph starts at: all of it (`getFitView`), or, when that's under `minZoom`, at
 * `minZoom` on its start (`start`: the roots' box), the graph's left edge at the view's as far as
 * the start stays in view, the start's middle at the view's as far as the graph reaches.
 * @internal
 */
export const getStartView = (
  bounds: { left: number; top: number; right: number; bottom: number } | null,
  start: NodeGraphBox | null,
  width: number,
  height: number,
  padding: number,
  minZoom: number
): NodeGraphView => {
  const fit = getFitView(bounds, width, height, padding);
  if (!bounds || !start || fit.zoom >= minZoom) return fit;
  const zoom = clampZoom(minZoom);
  const halfW = width / 2 / zoom;
  const halfH = height / 2 / zoom;
  const pad = padding / zoom;
  /** Along an axis: the graph's low end at the view's, the start's high end kept in view */
  const place = (low: number, high: number, startHigh: number, half: number) => {
    if (high - low + 2 * pad <= 2 * half) return (low + high) / 2;
    return Math.max(low - pad + half, startHigh + pad - half);
  };
  /** Centred on the start, the graph's ends kept at the view's (no empty side) */
  const centre = (low: number, high: number, at: number, half: number) => {
    if (high - low + 2 * pad <= 2 * half) return (low + high) / 2;
    return Math.min(Math.max(at, low - pad + half), high + pad - half);
  };
  const { left, top, right, bottom } = bounds;
  const x = place(left, right, start.x + start.width / 2, halfW);
  return { x, y: centre(top, bottom, start.y, halfH), zoom };
};

/**
 * A position on the grid (a step of 0 or less: as it is).
 * @internal
 */
export const snapToGrid = (point: NodeGraphPoint, step: number): NodeGraphPoint =>
  step > 0
    ? { x: Math.round(point.x / step) * step, y: Math.round(point.y / step) * step }
    : { x: point.x, y: point.y };

/**
 * A coordinate's next grid line that way (`direction` -1, 0 or 1): one on the grid moves a whole
 * step, one between two lines to the next one (a step of 0 or less: a pixel).
 * @internal
 */
export const stepToGridLine = (value: number, direction: number, step: number) => {
  if (direction === 0) return value;
  if (step <= 0) return value + direction;
  const at = value / step;
  // Float noise aside, a value on a line is on it
  const line = Math.abs(at - Math.round(at)) < 1e-6 ? Math.round(at) : at;
  return (direction > 0 ? Math.floor(line) + 1 : Math.ceil(line) - 1) * step;
};
