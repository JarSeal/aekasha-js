// The node graph's pan and zoom (NodeGraph.ts): one transform on the world element (the edges'
// SVG, the nodes and the edges' labels in it), so a pan or a zoom writes one property. The view is
// the point at the box's middle and the zoom, so a resize keeps what's in the middle; a view that
// is still a fit (nothing moved it since) fits again on a resize, the same kind of fit (all of it,
// or the start's, `minZoom`).
import type { NodeGraphPoint, NodeGraphView } from './NodeGraphTypes';
import { clampZoom, getBounds, getStartView, MIN_ZOOM, type NodeGraphBox } from './NodeGraphMath';

/** The box's size until it's measured (and where nothing measures it), px */
const UNMEASURED_WIDTH = 600;
const UNMEASURED_HEIGHT = 360;
/** Around the nodes a fit shows, and the least a reveal leaves to the edge, px */
const FIT_PADDING = 24;
const REVEAL_MARGIN = 16;
/** A wheel's line in px (`deltaMode` 1) */
const LINE_PX = 16;

/**
 * What a node graph's view moves and asks.
 * @internal
 */
export type NodeGraphViewProps = {
  /** The box the graph is seen through: its size is measured, its corner is the view's */
  canvas: HTMLElement;
  /** What the transform moves */
  world: HTMLElement;
  /** The nodes' boxes, for a fit */
  getBoxes: () => Iterable<NodeGraphBox>;
  /** The start's box (the roots'), for a fit with a `minZoom` the graph doesn't fit at */
  getStartBox: () => NodeGraphBox | null;
  /** The view changed (not the first write) */
  onChange: (view: NodeGraphView) => void;
};

/**
 * Makes a node graph's view.
 * @internal
 */
export const createNodeGraphView = (props: NodeGraphViewProps) => {
  const { canvas, world } = props;
  let width = UNMEASURED_WIDTH;
  let height = UNMEASURED_HEIGHT;
  let view: NodeGraphView = { x: 0, y: 0, zoom: 1 };
  /** The last fit's least zoom while the view is still its (null: moved since) */
  let fittedZoom: number | null = null;

  const write = () => {
    const left = width / 2 - view.x * view.zoom;
    const top = height / 2 - view.y * view.zoom;
    world.style.transform = `translate(${left}px, ${top}px) scale(${view.zoom})`;
  };

  const set = (next: NodeGraphView, options: { fitZoom?: number; isQuiet?: boolean } = {}) => {
    view = { x: next.x, y: next.y, zoom: clampZoom(next.zoom) };
    fittedZoom = options.fitZoom ?? null;
    write();
    if (!options.isQuiet) props.onChange({ ...view });
  };

  /** Shows all of it, or, with a `minZoom` it doesn't fit at, its start at that zoom */
  const fit = (options: { isQuiet?: boolean; minZoom?: number } = {}) => {
    const minZoom = options.minZoom ?? MIN_ZOOM;
    const bounds = getBounds(props.getBoxes());
    const start = minZoom > MIN_ZOOM ? props.getStartBox() : null;
    set(getStartView(bounds, start, width, height, FIT_PADDING, minZoom), {
      fitZoom: minZoom,
      isQuiet: options.isQuiet,
    });
  };

  /** The last fit again (a resize, the nodes measured), while nothing moved the view since */
  const refit = () => {
    if (fittedZoom === null) return false;
    fit({ minZoom: fittedZoom });
    return true;
  };

  /** The graph's point under a pointer */
  const toWorld = (clientX: number, clientY: number): NodeGraphPoint => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: view.x + (clientX - rect.left - width / 2) / view.zoom,
      y: view.y + (clientY - rect.top - height / 2) / view.zoom,
    };
  };

  /** Zooms, the point `about` staying where it's drawn */
  const zoomAbout = (about: NodeGraphPoint, factor: number) => {
    const zoom = clampZoom(view.zoom * factor);
    if (zoom === view.zoom) return;
    const keep = view.zoom / zoom;
    set({ x: about.x - (about.x - view.x) * keep, y: about.y - (about.y - view.y) * keep, zoom });
  };

  /** Moves the view by screen pixels (a drag's: the graph follows the pointer) */
  const panBy = (dx: number, dy: number) => {
    if (dx === 0 && dy === 0) return;
    set({ x: view.x - dx / view.zoom, y: view.y - dy / view.zoom, zoom: view.zoom });
  };

  /** Pans the least that brings a box (or a point) into view */
  const reveal = (box: NodeGraphBox) => {
    const halfW = width / 2 / view.zoom;
    const halfH = height / 2 / view.zoom;
    const margin = REVEAL_MARGIN / view.zoom;
    const fitAxis = (centre: number, half: number, size: number, at: number) => {
      const low = at - size / 2 - margin;
      const high = at + size / 2 + margin;
      if (high - low > 2 * half) return at;
      if (low < centre - half) return low + half;
      if (high > centre + half) return high - half;
      return centre;
    };
    const x = fitAxis(view.x, halfW, box.width, box.x);
    const y = fitAxis(view.y, halfH, box.height, box.y);
    if (x !== view.x || y !== view.y) set({ x, y, zoom: view.zoom });
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const scale = e.deltaMode === 1 ? LINE_PX : 1;
    // A trackpad's pinch comes with ctrlKey; without it the wheel pans (Shift: sideways)
    if (e.ctrlKey || e.metaKey) {
      const delta = Math.max(-50, Math.min(50, e.deltaY * scale));
      zoomAbout(toWorld(e.clientX, e.clientY), Math.exp(-delta * 0.01));
    } else if (e.shiftKey && e.deltaX === 0) {
      panBy(-e.deltaY * scale, 0);
    } else {
      panBy(-e.deltaX * scale, -e.deltaY * scale);
    }
  };

  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver((entries) => {
      const rect = entries[entries.length - 1].contentRect;
      // Hidden, it has no size: the last one stays
      if (rect.width <= 0 || rect.height <= 0) return;
      if (Math.abs(rect.width - width) < 0.5 && Math.abs(rect.height - height) < 0.5) return;
      width = rect.width;
      height = rect.height;
      if (!refit()) {
        write();
        props.onChange({ ...view });
      }
    });
    observer.observe(canvas);
  }
  canvas.addEventListener('wheel', onWheel, { passive: false });

  return {
    get: (): NodeGraphView => ({ ...view }),
    getZoom: () => view.zoom,
    /** Whether the view is still the last fit's (nothing moved it since) */
    isFitted: () => fittedZoom !== null,
    set,
    fit,
    refit,
    toWorld,
    zoomAbout,
    /** Zooms about the middle */
    zoomBy: (factor: number) => zoomAbout(view, factor),
    panBy,
    reveal,
    dispose: () => {
      observer?.disconnect();
      observer = null;
      canvas.removeEventListener('wheel', onWheel);
    },
  };
};

/**
 * A view `createNodeGraphView` made.
 * @internal
 */
export type NodeGraphViewControl = ReturnType<typeof createNodeGraphView>;
