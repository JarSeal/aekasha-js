// The node graph (p387 N12): nodes as HTML boxes with their edges as one SVG under them, panned
// and zoomed by one transform, operated by the keys as an `application` whose active node or edge
// is its `aria-activedescendant`. It shows and reports; its owner edits (a move is shown at once,
// an edge drawn or an item deleted only when the owner's `setGraph` says so). The pan and zoom are
// NodeGraphView.ts', the elements NodeGraphItems.ts', the layout NodeGraphLayout.ts', the keys
// NodeGraphKeys.ts', the pointer NodeGraphPointer.ts', the geometry NodeGraphMath.ts'.
import { announce } from '../../components/Announcer';
import { CMP, classes } from '../../core/CMP';
import { pushOverlay } from '../../overlays/OverlayStack';
import { createElem, writeAttr } from '../CollectionParts';
import { createNodeGraphItems } from './NodeGraphItems';
import { listenNodeGraphKeys } from './NodeGraphKeys';
import { listenNodeGraphPointer } from './NodeGraphPointer';
import type { NodeGraph, NodeGraphItemRef, NodeGraphPoint, NodeGraphProps } from './NodeGraphTypes';
import { getBounds } from './NodeGraphMath';
import { createNodeGraphView } from './NodeGraphView';
import './NodeGraph.scss';
import '../../styles/kit.scss';

const DEFAULT_GRID = 16;
const SVG_NS = 'http://www.w3.org/2000/svg';

const copyRef = (ref: NodeGraphItemRef): NodeGraphItemRef => ({ kind: ref.kind, id: ref.id });
const isSameRef = (a: NodeGraphItemRef | null, b: NodeGraphItemRef | null) =>
  a === b || (a !== null && b !== null && a.kind === b.kind && a.id === b.id);

/** What the keys do, said once with the graph (its description) */
const getHintText = (props: NodeGraphProps) => {
  let text =
    'Arrow keys: the nearest node that way. [ and ]: its edges. Enter: open it. Space: select it.';
  if (props.onNodeMove) text += ' Alt and the arrow keys: move the node.';
  if (props.onConnect) text += ' C: draw an edge from the node.';
  if (props.onDelete) text += ' Delete: delete the selected item.';
  return `${text} Plus, minus and 0: zoom and show all.`;
};

// p387 N12
/**
 * Creates a node graph: boxes joined by arrows, laid out in columns from its roots or placed where
 * the app says, panned, zoomed and fitted, with live states (the node that runs, the ones beside it
 * with their weights, an edge being taken). It shows a graph and reports what the user does; its
 * owner changes the graph (`setGraph`). Keep the same data in a table or a list beside it: the
 * graph is a picture of it, the table the way to read it in order.
 * - Pointer: a press on a node or an edge selects it, a click beside everything selects nothing, a
 *   double click opens it (`onActivate`). A drag beside the nodes pans, Ctrl or ⌘ + the wheel (a
 *   trackpad's pinch) zooms about the pointer, the wheel pans. With `onNodeMove` a drag moves a
 *   node on the grid (Alt: free); with `onConnect` a drag from a node's port (the dot on its right)
 *   to another node draws an edge. The zoom out, zoom in and fit buttons sit in its corner.
 * - View: it starts showing all of it, refitting on resizes until the user pans or zooms; with
 *   `minStartZoom` a graph smaller than that at its fit starts at that zoom on its roots. A column
 *   of the layout taller than the graph's share of rows wraps into several. `reveal` pans the
 *   least that shows an item (what runs now) without selecting it.
 * - Keys (one tab stop): the arrows go to the nearest node that way, each selecting it; `[` and
 *   `]` go through the node's edges (its exits, then its entries) and back; Space selects, Enter
 *   opens; `+` and `-` zoom, `0` shows all. With `onNodeMove`, Alt + the arrows move the node a
 *   grid step, each keyup ending the gesture; with `onConnect`, `c` starts an edge from the node,
 *   the arrows pick its end (itself: a loop), Enter draws it and Escape or Tab cancels; with
 *   `onDelete`, Delete or Backspace deletes the selection. The keys it uses reach no key binding.
 * - Parts: `.aekNodeGraph` holding `.aekNodeGraph__canvas` (the focus, `data-connecting`) with
 *   `.aekNodeGraph__world` (the transform) holding `svg.aekNodeGraph__edges` (each edge a
 *   `g.aekNodeGraph__edge` with `__edgeHit`, `__edgeLine`, `__edgeHead`; the edge being drawn
 *   `__pending`), `.aekNodeGraph__labels` (each edge's `.aekNodeGraph__edgeLabel` with its
 *   `__edgeText`) and `.aekNodeGraph__nodes` (each a `.aekNodeGraph__node` with `__nodeLabel`,
 *   `__nodeDetail`, `__nodeMark`, `__nodeWeight` and, with `onConnect`, `__port`), then
 *   `.aekNodeGraph__tools` with three `__tool` buttons. States: a node's `data-state` (`current`,
 *   `active`, `disabled`), `data-kind="any"`, `data-problem`, `data-selected`, `data-active`, `data-flash`,
 *   `data-connect` (`from`, `to`); an edge's `data-state` (`firing`, `muted`), `data-problem`,
 *   `data-selected`, `data-active`, `data-flash`, a label's `data-empty`.
 * - Custom properties (read on any ancestor, the token as the fallback):
 *   `--aek-node-graph-height` (the canvas's, default 320 px at the default size),
 *   `--aek-node-graph-bg` (default the surface), `--aek-node-graph-node-bg` (default the raised
 *   surface), `--aek-node-graph-edge-color` (default the muted text), `--aek-node-graph-accent`
 *   (the current node, a firing edge, the selection; default the accent).
 * - ARIA: the canvas is an `application` (`aria-roledescription="node graph"`) named by `label`,
 *   described by the keys it takes, its active node or edge its `aria-activedescendant`. A node is
 *   a `group` named by its label, detail and state ("walk, current, selected"), described by its
 *   problem, its exits and entries and, while it runs, its weight in tens of percent. An edge's
 *   label is a `group` named by its ends, label, count, state and problem. The lines and marks are
 *   `aria-hidden`. A key's move, an edge drawn or cancelled and the edge walk's end are announced.
 *   A state is never the colour alone: its word is in the name, and a problem has a `!` mark.
 * - Motion: a flash fades out over `--aek-motion-slow` (under reduced motion it's shown and gone).
 * @example
 * ```ts
 * const graph = createNodeGraph({
 *   label: 'Base layer',
 *   nodes: [
 *     { id: 'idle', label: 'idle', state: 'current' },
 *     { id: 'walk', label: 'walk' },
 *   ],
 *   edges: [
 *     { id: 'idle>walk', from: 'idle', to: 'walk', count: 2 },
 *     { id: 'walk>idle', from: 'walk', to: 'idle' },
 *   ],
 *   roots: ['idle'],
 *   onSelectionChange: (selected) => table.setSelected(selected ? [selected.id] : []),
 *   onConnect: ({ from, to }) => addRow(from, to),
 * });
 * panel.add(graph.cmp);
 * // Every frame
 * graph.setNodeState('walk', 'active', 0.4);
 * ```
 */
export const createNodeGraph = (props: NodeGraphProps): NodeGraph => {
  const grid = props.grid ?? DEFAULT_GRID;
  let selected: NodeGraphItemRef | null = null;
  let active: NodeGraphItemRef | null = null;
  /** The node move under way: its node and where it was at the start */
  let moving: { id: string; from: NodeGraphPoint; at: NodeGraphPoint } | null = null;
  let connectFrom: string | null = null;
  let connectTo: string | null = null;
  let removeConnectEntry: ((returnFocus?: boolean) => void) | null = null;
  /** The nodes the layout starts from: the start view's */
  let roots: readonly string[] = [];

  const cmp = CMP({
    id: props.id,
    idAttr: props.id !== undefined,
    class: classes('aekNodeGraph', props.class),
    attr: props.attr,
    onRemoveCmp: () => {
      endConnect();
      keys.dispose();
      pointer.dispose();
      view.dispose();
      items.dispose();
      canvas.removeEventListener('focus', onFocus);
      for (const [tool, fn] of toolListeners) tool.removeEventListener('click', fn);
    },
  });

  // --- The parts ---

  const canvas = createElem('div', 'aekNodeGraph__canvas');
  canvas.id = `${cmp.id}-canvas`;
  const hint = createElem('p', 'aekVisuallyHidden');
  hint.id = `${cmp.id}-hint`;
  hint.textContent = getHintText(props);
  for (const [name, value] of [
    ['role', 'application'],
    ['aria-roledescription', 'node graph'],
    ['aria-label', props.label],
    ['aria-describedby', hint.id],
    ['tabindex', '0'],
  ]) {
    canvas.setAttribute(name, value);
  }
  const world = createElem('div', 'aekNodeGraph__world');
  const edgesLayer = document.createElementNS(SVG_NS, 'svg');
  edgesLayer.setAttribute('class', 'aekNodeGraph__edges');
  edgesLayer.setAttribute('aria-hidden', 'true');
  const nodesLayer = createElem('div', 'aekNodeGraph__nodes');
  const labelsLayer = createElem('div', 'aekNodeGraph__labels');
  // The edges' labels under the nodes: a long edge's middle may fall on one
  world.append(edgesLayer, labelsLayer, nodesLayer);
  canvas.append(world);

  const tools = createElem('div', 'aekNodeGraph__tools');
  const toolListeners: [HTMLElement, () => void][] = [];
  const addTool = (text: string, label: string, onClick: () => void) => {
    const tool = createElem('button', 'aekNodeGraph__tool');
    tool.setAttribute('type', 'button');
    tool.setAttribute('aria-label', label);
    tool.textContent = text;
    tool.addEventListener('click', onClick);
    toolListeners.push([tool, onClick]);
    tools.append(tool);
  };
  addTool('−', 'Zoom out', () => view.zoomBy(1 / 1.25));
  addTool('+', 'Zoom in', () => view.zoomBy(1.25));
  // Its name holds its text (WCAG 2.5.3)
  addTool('Fit', 'Fit: show all', () => view.fit());
  cmp.elem.append(canvas, tools, hint);

  const say = (text: string) => announce(cmp.elem, text);

  const items = createNodeGraphItems({
    idPrefix: cmp.id,
    edgesLayer,
    nodesLayer,
    labelsLayer,
    hasPorts: Boolean(props.onConnect),
    onRelayout: () => {
      view.refit();
      if (connectFrom) items.setPending(connectFrom, connectTo);
    },
  });

  const view = createNodeGraphView({
    canvas,
    world,
    getBoxes: () => items.getNodes().map((node) => node.box),
    getStartBox: () => {
      const boxes = roots.flatMap((id) => items.getNode(id)?.box ?? []);
      const first = items.getNodes()[0]?.box;
      const bounds = getBounds(boxes.length ? boxes : first ? [first] : []);
      if (!bounds) return null;
      const { left, top, right, bottom } = bounds;
      return {
        x: (left + right) / 2,
        y: (top + bottom) / 2,
        width: right - left,
        height: bottom - top,
      };
    },
    onChange: (next) => props.onViewChange?.(next),
  });

  // --- The selection and the active item ---

  const writeActive = (ref: NodeGraphItemRef | null) => {
    active = ref;
    items.setActive(ref);
    writeAttr(canvas, 'aria-activedescendant', items.getElem(ref)?.id ?? null);
  };

  const writeSelected = (ref: NodeGraphItemRef | null) => {
    selected = ref;
    items.setSelected(ref);
  };

  /** The user's selection */
  const select = (ref: NodeGraphItemRef | null) => {
    if (isSameRef(ref, selected)) return;
    writeSelected(ref && copyRef(ref));
    props.onSelectionChange?.(selected && copyRef(selected));
  };

  const reveal = (ref: NodeGraphItemRef) => {
    const box = items.getBox(ref);
    if (box) view.reveal(box);
  };

  /** A key's move to an item: active, selected and in view */
  const goTo = (ref: NodeGraphItemRef) => {
    writeActive(copyRef(ref));
    select(ref);
    reveal(ref);
  };

  const onFocus = () => {
    if (active && items.has(active)) return;
    if (selected && items.has(selected)) {
      writeActive(copyRef(selected));
      return;
    }
    const first = items.getNodes()[0];
    writeActive(first ? { kind: 'node', id: first.node.id } : null);
  };
  canvas.addEventListener('focus', onFocus);

  // --- A node's move ---

  const moveNode = (id: string, at: NodeGraphPoint) => {
    const node = items.getNode(id);
    if (!node || !props.onNodeMove) return;
    if (node.box.x === at.x && node.box.y === at.y) return;
    if (moving?.id !== id) moving = { id, from: { x: node.box.x, y: node.box.y }, at };
    moving.at = { x: at.x, y: at.y };
    items.moveNode(id, at);
    props.onNodeMove(id, { x: at.x, y: at.y }, { last: false, from: { ...moving.from } });
  };

  const endMove = () => {
    const ended = moving;
    moving = null;
    if (!ended || !items.getNode(ended.id)) return;
    props.onNodeMove?.(ended.id, { ...ended.at }, { last: true, from: { ...ended.from } });
  };

  // --- The edge being drawn ---

  function endConnect() {
    connectFrom = null;
    connectTo = null;
    removeConnectEntry?.(false);
    removeConnectEntry = null;
    canvas.removeAttribute('data-connecting');
    items.setPending(null, null);
  }

  const startConnect = (from: string) => {
    endConnect();
    connectFrom = from;
    canvas.setAttribute('data-connecting', '');
    items.setPending(from, null);
    // Escape goes to it before a window or a dialog around the graph
    removeConnectEntry = pushOverlay({ elem: canvas, close: () => cancelConnect() });
  };

  const setConnectTo = (to: string | null, at?: NodeGraphPoint) => {
    if (!connectFrom) return;
    connectTo = to;
    items.setPending(connectFrom, to ?? at ?? null);
  };

  const getLabel = (id: string) => items.getNode(id)?.node.label ?? id;

  const finishConnect = () => {
    const from = connectFrom;
    const to = connectTo;
    endConnect();
    if (!from || !to) {
      say('No end picked: the edge is cancelled');
      return;
    }
    say(`Edge drawn from ${getLabel(from)} to ${getLabel(to)}`);
    props.onConnect?.({ from, to });
  };

  const cancelConnect = () => {
    if (!connectFrom) return;
    endConnect();
    say('Edge cancelled');
  };

  // --- The keys and the pointer ---

  const activate = (ref: NodeGraphItemRef) => props.onActivate?.(copyRef(ref));
  const zoomBy = (factor: number, about: NodeGraphPoint | null) => {
    if (about) view.zoomAbout(about, factor);
    else view.zoomBy(factor);
  };

  const keys = listenNodeGraphKeys({
    canvas,
    items,
    getGrid: () => grid,
    getActive: () => active,
    goTo,
    select,
    getSelected: () => selected,
    activate,
    canMove: () => Boolean(props.onNodeMove),
    moveNode,
    endMove,
    canConnect: () => Boolean(props.onConnect),
    getConnectFrom: () => connectFrom,
    getConnectTo: () => connectTo,
    startConnect,
    setConnectTo: (to) => {
      setConnectTo(to);
      if (to) reveal({ kind: 'node', id: to });
    },
    finishConnect,
    cancelConnect,
    canDelete: () => Boolean(props.onDelete),
    delete: (ref) => props.onDelete?.(copyRef(ref)),
    zoomBy,
    fit: () => view.fit(),
    announce: say,
  });

  const pointer = listenNodeGraphPointer({
    canvas,
    items,
    view,
    getGrid: () => grid,
    press: (ref) => {
      if (connectFrom) cancelConnect();
      if (ref) writeActive(copyRef(ref));
      select(ref);
    },
    activate,
    canMove: () => Boolean(props.onNodeMove),
    moveNode,
    endMove,
    canConnect: () => Boolean(props.onConnect),
    startConnect,
    setConnectTo,
    finishConnect,
    cancelConnect: () => {
      // A drag let go beside the nodes: nothing to say
      endConnect();
    },
  });

  // --- The data ---

  const setGraph: NodeGraph['setGraph'] = (data) => {
    // Read before the edge may go: where the keys' place falls back to
    const activeSource = active?.kind === 'edge' ? items.getEdge(active.id)?.edge.from : null;
    roots = data.roots ?? [];
    items.set(data);
    keys.reset();
    if (moving && !items.getNode(moving.id)) moving = null;
    if (connectFrom && !items.getNode(connectFrom)) endConnect();
    else if (connectFrom && connectTo && !items.getNode(connectTo)) setConnectTo(null);
    if (selected && !items.has(selected)) {
      writeSelected(null);
      props.onSelectionChange?.(null);
    }
    if (active && !items.has(active)) {
      // An edge gone: its source, when it's still there
      const from = activeSource && items.getNode(activeSource) ? activeSource : null;
      writeActive(from ? { kind: 'node', id: from } : null);
    } else {
      writeActive(active);
    }
  };

  setGraph(props);
  if (props.selected) writeSelected(copyRef(props.selected));
  if (props.view) view.set(props.view, { isQuiet: true });
  else view.fit({ isQuiet: true, minZoom: props.minStartZoom });

  return {
    cmp,
    setGraph,
    setNodeState: items.setNodeState,
    setEdgeState: items.setEdgeState,
    flash: items.flash,
    setSelected: (ref) => {
      writeSelected(ref && items.has(ref) ? copyRef(ref) : null);
      if (selected) {
        writeActive(selected);
        reveal(selected);
      }
    },
    getSelected: () => selected && copyRef(selected),
    reveal: (ref) => {
      // Not under a gesture: the view would move under the pointer
      if (!moving && !connectFrom && items.has(ref)) reveal(ref);
    },
    getNodePosition: (id) => {
      const box = items.getNode(id)?.box;
      return box ? { x: box.x, y: box.y } : null;
    },
    fit: () => view.fit(),
    setView: (next) => view.set(next),
    getView: view.get,
  };
};
