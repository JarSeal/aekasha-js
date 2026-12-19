// The node graph's keys (NodeGraph.ts): the arrows to the nearest node that way, Alt + the arrows
// moving a node a grid step (a gesture its keyup ends, as a slider's), `[` and `]` along a node's
// edges, `c` drawing an edge whose end the arrows pick, Enter, Space, Delete, and the zoom keys.
// Every key it uses is stopped, its keyup swallowed.
import { listenStepKeys } from '../../forms/NumberSteps';
import { useCollectionKey } from '../CollectionParts';
import { findNearestInDirection, stepToGridLine, type NodeGraphDirection } from './NodeGraphMath';
import type { NodeGraphItems } from './NodeGraphItems';
import type { NodeGraphItemRef, NodeGraphPoint } from './NodeGraphTypes';

/** A zoom key's step */
const ZOOM_STEP = 1.25;

const ARROWS: Record<string, NodeGraphDirection> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

const STEPS: Record<NodeGraphDirection, NodeGraphPoint> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
};

/**
 * What a node graph's keys read and call.
 * @internal
 */
export type NodeGraphKeysHost = {
  /** The focusable element (the `application`) */
  canvas: HTMLElement;
  items: NodeGraphItems;
  getGrid: () => number;
  getActive: () => NodeGraphItemRef | null;
  /** Makes an item the active one, selected and in view (the user's) */
  goTo: (ref: NodeGraphItemRef) => void;
  /** The user's selection */
  select: (ref: NodeGraphItemRef | null) => void;
  getSelected: () => NodeGraphItemRef | null;
  activate: (ref: NodeGraphItemRef) => void;
  /** A user's move of a node; `endMove` ends its gesture */
  canMove: () => boolean;
  moveNode: (id: string, at: NodeGraphPoint) => void;
  endMove: () => void;
  canConnect: () => boolean;
  /** The edge being drawn: its source, or null */
  getConnectFrom: () => string | null;
  getConnectTo: () => string | null;
  startConnect: (from: string) => void;
  setConnectTo: (to: string) => void;
  finishConnect: () => void;
  cancelConnect: () => void;
  canDelete: () => boolean;
  delete: (ref: NodeGraphItemRef) => void;
  zoomBy: (factor: number, about: NodeGraphPoint | null) => void;
  fit: () => void;
  announce: (text: string) => void;
};

/**
 * Listens to a node graph's keys on its canvas.
 * @internal
 */
export const listenNodeGraphKeys = (host: NodeGraphKeysHost) => {
  const { canvas, items } = host;
  /** The node whose edges `[` and `]` walk */
  let walkNode: string | null = null;

  const getLabel = (id: string) => items.getNode(id)?.node.label ?? id;

  /** The first node: where the keys start with nothing active */
  const goToFirst = () => {
    const first = items.getNodes()[0];
    if (first) host.goTo({ kind: 'node', id: first.node.id });
  };

  const goInDirection = (direction: NodeGraphDirection) => {
    const active = host.getActive();
    const from = active && items.getPoint(active);
    if (!active || !from) {
      goToFirst();
      return;
    }
    const candidates = items
      .getNodes()
      .filter((view) => active.kind !== 'node' || view.node.id !== active.id)
      .map((view) => ({ id: view.node.id, x: view.box.x, y: view.box.y }));
    const next = findNearestInDirection(from, candidates, direction);
    if (next) host.goTo({ kind: 'node', id: next.id });
  };

  const pickConnectEnd = (direction: NodeGraphDirection) => {
    const at = host.getConnectTo() ?? host.getConnectFrom();
    const from = at ? items.getNode(at)?.box : null;
    if (!from) return;
    // An edge goes to a node, never to the "any" one; back to its source is a loop
    const candidates = items
      .getNodes()
      .filter((view) => view.node.kind !== 'any' && view.node.id !== at)
      .map((view) => ({ id: view.node.id, x: view.box.x, y: view.box.y }));
    const next = findNearestInDirection(from, candidates, direction);
    if (!next) return;
    host.setConnectTo(next.id);
    host.announce(`To ${getLabel(next.id)}`);
  };

  /** A node's edges in walking order: its exits, then its entries */
  const getWalk = (id: string) => {
    const exits: string[] = [];
    const entries: string[] = [];
    for (const { edge, isShown } of items.getEdges()) {
      if (!isShown) continue;
      if (edge.from === id) exits.push(edge.id);
      else if (edge.to === id) entries.push(edge.id);
    }
    return [...exits, ...entries];
  };

  const walkEdges = (step: 1 | -1) => {
    const active = host.getActive();
    if (!active) {
      goToFirst();
      return;
    }
    if (active.kind === 'node') walkNode = active.id;
    else {
      const edge = items.getEdge(active.id)?.edge;
      if (edge && walkNode !== edge.from && walkNode !== edge.to) walkNode = edge.from;
    }
    if (!walkNode) return;
    const walk = getWalk(walkNode);
    if (!walk.length) {
      host.announce(`${getLabel(walkNode)} has no edges`);
      return;
    }
    const at = active.kind === 'edge' ? walk.indexOf(active.id) : -1;
    const next =
      at === -1 ? (step === 1 ? 0 : walk.length - 1) : (at + step + walk.length) % walk.length;
    host.goTo({ kind: 'edge', id: walk[next] });
  };

  // --- Alt + the arrows: a node's move, one gesture per held key ---

  const steps = listenStepKeys(canvas, {
    isDisabled: () => !host.canMove() || host.getConnectFrom() !== null,
    getStep: (e) => {
      const direction = ARROWS[e.key];
      const active = host.getActive();
      if (!direction || !e.altKey || active?.kind !== 'node') return null;
      const view = items.getNode(active.id);
      if (!view) return null;
      const id = active.id;
      return () => {
        const step = STEPS[direction];
        host.moveNode(id, {
          x: stepToGridLine(view.box.x, step.x, host.getGrid()),
          y: stepToGridLine(view.box.y, step.y, host.getGrid()),
        });
        host.announce(`${getLabel(id)} moved ${direction}`);
      };
    },
    commit: () => host.endMove(),
  });

  const onKeyDown = (e: KeyboardEvent) => {
    // Alt + the arrows were the steps' (a stopped event still reaches this listener)
    if (e.defaultPrevented || e.ctrlKey || e.metaKey) return;
    const active = host.getActive();
    const direction = ARROWS[e.key];
    const isConnecting = host.getConnectFrom() !== null;
    if (direction) {
      if (e.altKey) return;
      if (isConnecting) pickConnectEnd(direction);
      else goInDirection(direction);
    } else if (e.key === 'Enter') {
      if (isConnecting) host.finishConnect();
      else if (active) host.activate(active);
      else return;
    } else if (e.key === ' ') {
      if (!active || isConnecting) return;
      host.select(active);
    } else if (e.key === ']' || e.key === '[') {
      if (isConnecting) return;
      walkEdges(e.key === ']' ? 1 : -1);
    } else if (e.key === 'c' || e.key === 'C') {
      if (e.altKey || !host.canConnect() || active?.kind !== 'node' || isConnecting) return;
      if (items.getNode(active.id)?.node.kind === 'any') {
        host.announce('An edge from any node is drawn by the app');
        useCollectionKey(e);
        return;
      }
      host.startConnect(active.id);
      host.announce(
        `Drawing an edge from ${getLabel(active.id)}: the arrows pick its end, ` +
          'Enter draws it, Escape cancels'
      );
    } else if (e.key === 'Escape') {
      // Outside a HUD root (an overlay stack entry takes it first inside one)
      if (!isConnecting) return;
      host.cancelConnect();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      const selected = host.getSelected();
      if (!host.canDelete() || !selected || isConnecting) return;
      host.delete(selected);
    } else if (e.key === '+' || e.key === '=') {
      host.zoomBy(ZOOM_STEP, active && items.getPoint(active));
    } else if (e.key === '-') {
      host.zoomBy(1 / ZOOM_STEP, active && items.getPoint(active));
    } else if (e.key === '0') {
      host.fit();
    } else {
      return;
    }
    useCollectionKey(e);
  };

  const onBlur = () => {
    if (host.getConnectFrom() !== null) host.cancelConnect();
  };

  canvas.addEventListener('keydown', onKeyDown);
  canvas.addEventListener('blur', onBlur);

  return {
    /** Forgets the edge walk's node (the graph changed) */
    reset: () => {
      walkNode = null;
    },
    dispose: () => {
      steps.dispose();
      canvas.removeEventListener('keydown', onKeyDown);
      canvas.removeEventListener('blur', onBlur);
    },
  };
};
