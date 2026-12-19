// The node graph's pointer (NodeGraph.ts): one drag on the canvas for everything, so a captured
// pointer's events all come to it. A press on a node or an edge selects it; a drag from a node
// moves it (after 3 px, on the grid unless Alt is held), from a node's port draws an edge to the
// node it's let go on, and from anywhere else pans. A click beside everything selects nothing,
// and a double click opens the item the last press was on.
import { createPointerDrag } from '../../forms/PointerDrag';
import { findBoxAt, snapToGrid } from './NodeGraphMath';
import type { NodeGraphItems } from './NodeGraphItems';
import type { NodeGraphItemRef, NodeGraphPoint } from './NodeGraphTypes';
import type { NodeGraphViewControl } from './NodeGraphView';

/** A press moves this far before it's a drag, px */
const DRAG_THRESHOLD = 3;

/**
 * What a node graph's pointer reads and calls.
 * @internal
 */
export type NodeGraphPointerHost = {
  canvas: HTMLElement;
  items: NodeGraphItems;
  view: NodeGraphViewControl;
  getGrid: () => number;
  /** A press on an item, or a click beside them (null): the user's selection */
  press: (ref: NodeGraphItemRef | null) => void;
  activate: (ref: NodeGraphItemRef) => void;
  canMove: () => boolean;
  moveNode: (id: string, at: NodeGraphPoint) => void;
  endMove: () => void;
  canConnect: () => boolean;
  startConnect: (from: string) => void;
  /** The node the pointer is over (null: none), and the point */
  setConnectTo: (to: string | null, at?: NodeGraphPoint) => void;
  finishConnect: () => void;
  cancelConnect: () => void;
};

type Mode = 'pan' | 'node' | 'connect';

/**
 * Listens to a node graph's pointer on its canvas.
 * @internal
 */
export const listenNodeGraphPointer = (host: NodeGraphPointerHost) => {
  const { canvas, items, view } = host;
  let mode: Mode = 'pan';
  let pressed: NodeGraphItemRef | null = null;
  /** The item the last press was on, for a double click */
  let lastPressed: NodeGraphItemRef | null = null;
  let isMoved = false;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  /** The pressed node's centre at the press */
  let nodeStart: NodeGraphPoint = { x: 0, y: 0 };
  let connectTo: string | null = null;

  const onPress = (e: PointerEvent) => {
    canvas.focus({ preventScroll: true });
    startX = lastX = e.clientX;
    startY = lastY = e.clientY;
    isMoved = false;
    connectTo = null;
    const target = e.target as Element | null;
    pressed = items.getItemAt(target);
    lastPressed = pressed;
    const port = target?.closest?.('.aekNodeGraph__port');
    if (port && pressed?.kind === 'node' && host.canConnect()) {
      mode = 'connect';
      host.startConnect(pressed.id);
      return;
    }
    if (pressed) host.press(pressed);
    if (pressed?.kind === 'node' && host.canMove()) {
      mode = 'node';
      const box = items.getNode(pressed.id)?.box;
      nodeStart = box ? { x: box.x, y: box.y } : { x: 0, y: 0 };
    } else {
      mode = 'pan';
    }
  };

  const onMove = (e: PointerEvent) => {
    if (!isMoved) {
      if (Math.hypot(e.clientX - startX, e.clientY - startY) < DRAG_THRESHOLD) return;
      isMoved = true;
    }
    if (mode === 'pan') {
      view.panBy(e.clientX - lastX, e.clientY - lastY);
    } else if (mode === 'node' && pressed) {
      const zoom = view.getZoom();
      const raw = {
        x: nodeStart.x + (e.clientX - startX) / zoom,
        y: nodeStart.y + (e.clientY - startY) / zoom,
      };
      host.moveNode(pressed.id, e.altKey ? raw : snapToGrid(raw, host.getGrid()));
    } else if (mode === 'connect') {
      const at = view.toWorld(e.clientX, e.clientY);
      const boxes = items
        .getNodes()
        .filter((node) => node.node.kind !== 'any')
        .map((node) => ({ ...node.box, id: node.node.id }));
      connectTo = findBoxAt(at, boxes)?.id ?? null;
      host.setConnectTo(connectTo, at);
    }
    lastX = e.clientX;
    lastY = e.clientY;
  };

  const onEnd = () => {
    if (mode === 'connect') {
      if (connectTo) host.finishConnect();
      else host.cancelConnect();
    } else if (mode === 'node') {
      if (isMoved) host.endMove();
    } else if (!isMoved && !pressed) {
      host.press(null);
    }
    pressed = null;
    connectTo = null;
    mode = 'pan';
  };

  const drag = createPointerDrag(canvas, { canPress: () => true, onPress, onMove, onEnd });

  const onDoubleClick = () => {
    if (lastPressed && items.has(lastPressed)) host.activate(lastPressed);
  };
  canvas.addEventListener('dblclick', onDoubleClick);

  return {
    isDragging: drag.isDragging,
    dispose: () => {
      drag.dispose();
      canvas.removeEventListener('dblclick', onDoubleClick);
    },
  };
};
