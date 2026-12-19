// The node graph's nodes and edges (NodeGraph.ts): their elements kept by id, their names and
// descriptions (a node names its exits and entries), where each node is (its own position, the
// user's move, else the layout's), their sizes as measured, the edges drawn between them, and the
// live states. Nodes are HTML, absolutely placed by their centre; the edges' lines and arrowheads
// are one SVG under them, each edge's label an HTML chip between them (under the nodes, so a long
// edge's middle never hides one; the focus target, and what a click picks besides the line's wide
// hit path).
import { createFlash } from '../../forms/binding/BindingScheduler';
import { createElem, placeElems, writeAttr } from '../CollectionParts';
import { layoutNodeGraph } from './NodeGraphLayout';
import { getEdgeBows, getEdgeShape, type NodeGraphBox } from './NodeGraphMath';
import type {
  NodeGraphData,
  NodeGraphEdge,
  NodeGraphEdgeState,
  NodeGraphItemRef,
  NodeGraphNode,
  NodeGraphNodeState,
  NodeGraphPoint,
} from './NodeGraphTypes';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** A node's size until it's measured, px */
const UNMEASURED_WIDTH = 120;
const UNMEASURED_HEIGHT = 36;

type Flash = ReturnType<typeof createFlash>;

/**
 * A node as drawn.
 * @internal
 */
export type NodeGraphNodeView = {
  node: NodeGraphNode;
  elem: HTMLElement;
  labelText: Text;
  detailElem: HTMLElement;
  descElem: HTMLElement;
  weightElem: HTMLElement;
  box: NodeGraphBox;
  /** The user's move, shown until the app gives the node another position */
  moved: NodeGraphPoint | null;
  isMeasured: boolean;
  state: NodeGraphNodeState | null;
  weight: number;
  /** The tenth of the weight the description says */
  saidWeight: number;
  /** The exits' and entries' text of the description */
  linksText: string;
  flash: Flash;
};

/**
 * An edge as drawn.
 * @internal
 */
export type NodeGraphEdgeView = {
  edge: NodeGraphEdge;
  group: SVGGElement;
  hit: SVGPathElement;
  line: SVGPathElement;
  head: SVGPathElement;
  chip: HTMLElement;
  chipText: Text;
  state: NodeGraphEdgeState | null;
  mid: NodeGraphPoint;
  isShown: boolean;
  flashes: [Flash, Flash];
};

/**
 * What a node graph's items are drawn into and told.
 * @internal
 */
export type NodeGraphItemsProps = {
  /** The id the items' ids start with */
  idPrefix: string;
  edgesLayer: SVGSVGElement;
  nodesLayer: HTMLElement;
  labelsLayer: HTMLElement;
  /** Whether a node gets a port to drag an edge from */
  hasPorts: boolean;
  /** Sizes were measured and the nodes placed again */
  onRelayout: () => void;
};

const createSvg = <K extends keyof SVGElementTagNameMap>(tag: K, className: string) => {
  const elem = document.createElementNS(SVG_NS, tag);
  elem.setAttribute('class', className);
  return elem;
};

const STATE_WORDS: Record<NodeGraphNodeState, string> = {
  current: 'current',
  active: 'active',
  disabled: 'disabled',
};

/** A weight kept in 0-1 */
const readWeight = (weight: number | undefined) =>
  weight === undefined || !Number.isFinite(weight) ? 1 : Math.min(1, Math.max(0, weight));

/** The labels of the nodes at the other end, each once, in the edges' order */
const listOthers = (ids: string[], labelOf: (id: string) => string) =>
  [...new Set(ids)].map(labelOf).join(', ');

/**
 * Makes a node graph's items.
 * @internal
 */
export const createNodeGraphItems = (props: NodeGraphItemsProps) => {
  const nodes = new Map<string, NodeGraphNodeView>();
  const edges = new Map<string, NodeGraphEdgeView>();
  let nodeOrder: NodeGraphNodeView[] = [];
  let edgeOrder: NodeGraphEdgeView[] = [];
  let roots: readonly string[] = [];
  let selected: NodeGraphItemRef | null = null;
  let active: NodeGraphItemRef | null = null;
  let idCount = 0;

  const pending = createSvg('path', 'aekNodeGraph__pending');
  pending.setAttribute('hidden', '');
  props.edgesLayer.append(pending);

  const isSelected = (kind: 'node' | 'edge', id: string) =>
    selected?.kind === kind && selected.id === id;

  // --- Names and descriptions ---

  const writeNodeName = (view: NodeGraphNodeView) => {
    const { node, state } = view;
    let name = node.label;
    if (node.detail) name += `, ${node.detail}`;
    if (state) name += `, ${STATE_WORDS[state]}`;
    if (node.problem) name += ', has a problem';
    if (isSelected('node', node.id)) name += ', selected';
    writeAttr(view.elem, 'aria-label', name);
  };

  const writeNodeDescription = (view: NodeGraphNodeView) => {
    const { node, state } = view;
    let text = node.problem ? `Problem: ${node.problem}. ` : '';
    text += view.linksText;
    if (state === 'current' || state === 'active') {
      text += ` Weight ${view.saidWeight * 10}%.`;
    }
    if (view.descElem.textContent !== text) view.descElem.textContent = text;
  };

  const writeEdgeName = (view: NodeGraphEdgeView) => {
    const { edge, state } = view;
    let name = `${nodes.get(edge.from)?.node.label ?? edge.from} to ${
      nodes.get(edge.to)?.node.label ?? edge.to
    }`;
    if (edge.label) name += `, ${edge.label}`;
    if (edge.count !== undefined) name += `, ${edge.count}`;
    if (state) name += `, ${state}`;
    if (edge.problem) name += `, problem: ${edge.problem}`;
    if (isSelected('edge', edge.id)) name += ', selected';
    writeAttr(view.chip, 'aria-label', name);
  };

  // --- Nodes ---

  const createNodeView = (node: NodeGraphNode): NodeGraphNodeView => {
    const elem = createElem('div', 'aekNodeGraph__node');
    elem.id = `${props.idPrefix}-node-${++idCount}`;
    elem.setAttribute('role', 'group');
    const labelElem = createElem('span', 'aekNodeGraph__nodeLabel');
    const labelText = document.createTextNode('');
    labelElem.append(labelText);
    const detailElem = createElem('span', 'aekNodeGraph__nodeDetail');
    const mark = createElem('span', 'aekNodeGraph__nodeMark');
    // A mark beside the colour, so a problem isn't the colour alone
    mark.textContent = '!';
    const weightElem = createElem('span', 'aekNodeGraph__nodeWeight');
    for (const part of [labelElem, detailElem, mark, weightElem]) {
      part.setAttribute('aria-hidden', 'true');
    }
    const descElem = createElem('span', 'aekVisuallyHidden');
    descElem.id = `${elem.id}-desc`;
    elem.setAttribute('aria-describedby', descElem.id);
    elem.append(labelElem, detailElem, mark, weightElem);
    if (props.hasPorts) {
      const port = createElem('span', 'aekNodeGraph__port');
      port.setAttribute('aria-hidden', 'true');
      elem.append(port);
    }
    elem.append(descElem);
    const view: NodeGraphNodeView = {
      node,
      elem,
      labelText,
      detailElem,
      descElem,
      weightElem,
      box: { x: 0, y: 0, width: UNMEASURED_WIDTH, height: UNMEASURED_HEIGHT },
      moved: null,
      isMeasured: false,
      state: null,
      weight: 1,
      saidWeight: -1,
      linksText: '',
      flash: createFlash(elem),
    };
    elemItems.set(elem, { kind: 'node', id: node.id });
    observer?.observe(elem);
    return view;
  };

  const writeNodeState = (view: NodeGraphNodeView) => {
    writeAttr(view.elem, 'data-state', view.state);
    const isRunning = view.state === 'current' || view.state === 'active';
    view.weightElem.style.transform = isRunning ? `scaleX(${view.weight})` : 'scaleX(0)';
    view.saidWeight = Math.round(view.weight * 10);
  };

  const updateNodeView = (view: NodeGraphNodeView, node: NodeGraphNode) => {
    const prev = view.node;
    const isPlacedAgain = prev.x !== node.x || prev.y !== node.y;
    if (isPlacedAgain) view.moved = null;
    view.node = node;
    if (view.labelText.data !== node.label) view.labelText.data = node.label;
    if (view.detailElem.textContent !== (node.detail ?? '')) {
      view.detailElem.textContent = node.detail ?? '';
    }
    writeAttr(view.elem, 'data-kind', node.kind === 'any' ? 'any' : null);
    writeAttr(view.elem, 'data-problem', node.problem ? '' : null);
    writeAttr(view.elem, 'data-detail', node.detail ? '' : null);
    view.state = node.state ?? null;
    view.weight = readWeight(node.weight);
    writeNodeState(view);
  };

  /** Where a node is drawn: the user's move, its own position, else the layout's */
  const writeNodePosition = (view: NodeGraphNodeView, at: NodeGraphPoint) => {
    view.box.x = at.x;
    view.box.y = at.y;
    view.elem.style.transform = `translate(${at.x}px, ${at.y}px) translate(-50%, -50%)`;
  };

  const hasOwnPosition = (node: NodeGraphNode) => node.x !== undefined && node.y !== undefined;

  /** Places every node, laying out those without a position of their own */
  const placeNodes = () => {
    const isLaidOut = nodeOrder.some((view) => !view.moved && !hasOwnPosition(view.node));
    const laidOut = isLaidOut
      ? layoutNodeGraph(
          nodeOrder.map((view) => ({
            id: view.node.id,
            kind: view.node.kind,
            width: view.box.width,
            height: view.box.height,
          })),
          edgeOrder.map((view) => view.edge),
          roots
        )
      : null;
    for (const view of nodeOrder) {
      const { node } = view;
      const at =
        view.moved ??
        (hasOwnPosition(node) ? { x: node.x!, y: node.y! } : laidOut?.get(node.id)) ??
        view.box;
      writeNodePosition(view, at);
    }
  };

  // --- Edges ---

  const createEdgeView = (edge: NodeGraphEdge): NodeGraphEdgeView => {
    const group = createSvg('g', 'aekNodeGraph__edge');
    const hit = createSvg('path', 'aekNodeGraph__edgeHit');
    const line = createSvg('path', 'aekNodeGraph__edgeLine');
    const head = createSvg('path', 'aekNodeGraph__edgeHead');
    group.append(hit, line, head);
    const chip = createElem('div', 'aekNodeGraph__edgeLabel');
    chip.id = `${props.idPrefix}-edge-${++idCount}`;
    chip.setAttribute('role', 'group');
    const chipText = document.createTextNode('');
    const chipInner = createElem('span', 'aekNodeGraph__edgeText');
    chipInner.setAttribute('aria-hidden', 'true');
    chipInner.append(chipText);
    chip.append(chipInner);
    const ref: NodeGraphItemRef = { kind: 'edge', id: edge.id };
    elemItems.set(chip, ref);
    elemItems.set(hit, ref);
    return {
      edge,
      group,
      hit,
      line,
      head,
      chip,
      chipText,
      state: null,
      mid: { x: 0, y: 0 },
      isShown: true,
      flashes: [createFlash(group as unknown as HTMLElement), createFlash(chip)],
    };
  };

  const writeEdgeState = (view: NodeGraphEdgeView) => {
    writeAttr(view.group, 'data-state', view.state);
    writeAttr(view.chip, 'data-state', view.state);
  };

  const updateEdgeView = (view: NodeGraphEdgeView, edge: NodeGraphEdge) => {
    view.edge = edge;
    const parts: string[] = [];
    if (edge.problem) parts.push('!');
    if (edge.label) parts.push(edge.label);
    if (edge.count !== undefined) parts.push(String(edge.count));
    const text = parts.join(' ');
    if (view.chipText.data !== text) view.chipText.data = text;
    writeAttr(view.chip, 'data-empty', text ? null : '');
    writeAttr(view.group, 'data-problem', edge.problem ? '' : null);
    writeAttr(view.chip, 'data-problem', edge.problem ? '' : null);
    view.state = edge.state ?? null;
    writeEdgeState(view);
  };

  let bows = new Map<string, number>();

  const drawEdge = (view: NodeGraphEdgeView) => {
    const from = nodes.get(view.edge.from);
    const to = nodes.get(view.edge.to);
    const isShown = Boolean(from && to);
    if (isShown !== view.isShown) {
      view.isShown = isShown;
      writeAttr(view.group, 'hidden', isShown ? null : '');
      writeAttr(view.chip, 'hidden', isShown ? null : '');
    }
    if (!from || !to) return;
    const shape = getEdgeShape(from.box, to.box, bows.get(view.edge.id) ?? 0, from === to);
    view.hit.setAttribute('d', shape.line);
    view.line.setAttribute('d', shape.line);
    view.head.setAttribute('d', shape.head);
    view.mid = shape.mid;
    view.chip.style.transform = `translate(${shape.mid.x}px, ${shape.mid.y}px) translate(-50%, -50%)`;
  };

  const drawNodeEdges = (id: string) => {
    for (const view of edgeOrder) {
      if (view.edge.from === id || view.edge.to === id) drawEdge(view);
    }
  };

  /** Each node's exits and entries, said with it */
  const writeLinks = () => {
    const exits = new Map<string, string[]>();
    const entries = new Map<string, string[]>();
    for (const { edge, isShown } of edgeOrder) {
      if (!isShown) continue;
      (exits.get(edge.from) ?? exits.set(edge.from, []).get(edge.from)!).push(edge.to);
      (entries.get(edge.to) ?? entries.set(edge.to, []).get(edge.to)!).push(edge.from);
    }
    const labelOf = (id: string) => nodes.get(id)?.node.label ?? id;
    for (const view of nodeOrder) {
      const out = exits.get(view.node.id);
      const into = entries.get(view.node.id);
      let text = out ? `Exits to ${listOthers(out, labelOf)}.` : 'No exits.';
      if (view.node.kind !== 'any') {
        text += into ? ` Entries from ${listOthers(into, labelOf)}.` : ' No entries.';
      }
      view.linksText = text;
      writeNodeDescription(view);
    }
  };

  // --- Sizes ---

  const elemItems = new WeakMap<Element, NodeGraphItemRef>();
  const observer: ResizeObserver | null =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver((entries) => {
          let isChanged = false;
          for (const entry of entries) {
            const ref = elemItems.get(entry.target);
            const view = ref && nodes.get(ref.id);
            if (!view || view.elem !== entry.target) continue;
            const border = entry.borderBoxSize?.[0];
            const width = border ? border.inlineSize : entry.contentRect.width;
            const height = border ? border.blockSize : entry.contentRect.height;
            // Hidden, it has no size: the last one stays
            if (width <= 0 || height <= 0) continue;
            view.isMeasured = true;
            if (
              Math.abs(width - view.box.width) < 0.5 &&
              Math.abs(height - view.box.height) < 0.5
            ) {
              continue;
            }
            view.box.width = width;
            view.box.height = height;
            isChanged = true;
          }
          if (!isChanged) return;
          placeNodes();
          for (const view of edgeOrder) drawEdge(view);
          props.onRelayout();
        });

  // --- What the graph shows ---

  /** Shows other data; returns whether the selected and the active item are still there */
  const set = (data: NodeGraphData) => {
    roots = data.roots ?? [];
    const nextNodes: NodeGraphNodeView[] = [];
    const seenNodes = new Set<string>();
    for (const node of data.nodes) {
      if (seenNodes.has(node.id)) continue;
      seenNodes.add(node.id);
      let view = nodes.get(node.id);
      if (!view) {
        view = createNodeView(node);
        nodes.set(node.id, view);
      }
      updateNodeView(view, node);
      nextNodes.push(view);
    }
    for (const [id, view] of nodes) {
      if (seenNodes.has(id)) continue;
      observer?.unobserve(view.elem);
      view.flash.dispose();
      view.elem.remove();
      nodes.delete(id);
    }
    nodeOrder = nextNodes;
    placeElems(
      props.nodesLayer,
      nodeOrder.map((view) => view.elem)
    );

    const nextEdges: NodeGraphEdgeView[] = [];
    const seenEdges = new Set<string>();
    for (const edge of data.edges ?? []) {
      if (seenEdges.has(edge.id)) continue;
      seenEdges.add(edge.id);
      let view = edges.get(edge.id);
      if (!view) {
        view = createEdgeView(edge);
        edges.set(edge.id, view);
      }
      updateEdgeView(view, edge);
      nextEdges.push(view);
    }
    for (const [id, view] of edges) {
      if (seenEdges.has(id)) continue;
      for (const flash of view.flashes) flash.dispose();
      view.group.remove();
      view.chip.remove();
      edges.delete(id);
    }
    edgeOrder = nextEdges;
    for (const view of edgeOrder) props.edgesLayer.insertBefore(view.group, pending);
    placeElems(
      props.labelsLayer,
      edgeOrder.map((view) => view.chip)
    );
    bows = getEdgeBows(edgeOrder.map((view) => view.edge));

    placeNodes();
    for (const view of edgeOrder) drawEdge(view);
    writeLinks();
    // A node or an edge made again has lost its marks
    markItem(selected, 'data-selected', true);
    markItem(active, 'data-active', true);
    for (const view of nodeOrder) writeNodeName(view);
    for (const view of edgeOrder) writeEdgeName(view);
  };

  /** Sets or clears a mark on an item's elements: a node's, an edge's chip and line */
  const markItem = (ref: NodeGraphItemRef | null, name: string, isOn: boolean) => {
    const value = isOn ? '' : null;
    if (ref?.kind === 'node') {
      const view = nodes.get(ref.id);
      if (view) writeAttr(view.elem, name, value);
    } else if (ref?.kind === 'edge') {
      const view = edges.get(ref.id);
      if (view) {
        writeAttr(view.chip, name, value);
        writeAttr(view.group, name, value);
      }
    }
  };

  const writeRefName = (ref: NodeGraphItemRef | null) => {
    if (ref?.kind === 'node') {
      const view = nodes.get(ref.id);
      if (view) writeNodeName(view);
    } else if (ref?.kind === 'edge') {
      const view = edges.get(ref.id);
      if (view) writeEdgeName(view);
    }
  };

  /** The element an item is focused and named by */
  const getElem = (ref: NodeGraphItemRef | null): HTMLElement | null => {
    if (ref?.kind === 'node') return nodes.get(ref.id)?.elem ?? null;
    if (ref?.kind === 'edge') {
      const view = edges.get(ref.id);
      return view?.isShown ? view.chip : null;
    }
    return null;
  };

  return {
    set,
    getNodes: () => nodeOrder,
    getEdges: () => edgeOrder,
    getNode: (id: string) => nodes.get(id) ?? null,
    getEdge: (id: string) => edges.get(id) ?? null,
    /** Whether the item is in the graph (an edge: drawn) */
    has: (ref: NodeGraphItemRef | null) => getElem(ref) !== null,
    getElem,
    /** The item an element is part of (a node, an edge's chip or line) */
    getItemAt: (elem: Element | null): NodeGraphItemRef | null => {
      for (let at = elem; at; at = at.parentElement) {
        const ref = elemItems.get(at);
        if (ref) return ref;
        if (at === props.nodesLayer || at === props.labelsLayer) return null;
      }
      return null;
    },
    /** Where an item is: a node's centre, an edge's label */
    getPoint: (ref: NodeGraphItemRef): NodeGraphPoint | null => {
      if (ref.kind === 'node') return nodes.get(ref.id)?.box ?? null;
      const view = edges.get(ref.id);
      return view?.isShown ? view.mid : null;
    },
    /** An item's box, for a reveal: a node's, an edge label's as a small one */
    getBox: (ref: NodeGraphItemRef): NodeGraphBox | null => {
      if (ref.kind === 'node') return nodes.get(ref.id)?.box ?? null;
      const view = edges.get(ref.id);
      return view?.isShown ? { x: view.mid.x, y: view.mid.y, width: 32, height: 24 } : null;
    },
    moveNode: (id: string, at: NodeGraphPoint) => {
      const view = nodes.get(id);
      if (!view) return;
      view.moved = { x: at.x, y: at.y };
      writeNodePosition(view, at);
      drawNodeEdges(id);
    },
    setNodeState: (id: string, state: NodeGraphNodeState | null, weight?: number) => {
      const view = nodes.get(id);
      if (!view) return;
      const nextWeight = readWeight(weight);
      if (view.state === state && view.weight === nextWeight) return;
      const isNamed = view.state !== state;
      const said = view.saidWeight;
      view.state = state;
      view.weight = nextWeight;
      writeNodeState(view);
      if (isNamed) writeNodeName(view);
      if (isNamed || said !== view.saidWeight) writeNodeDescription(view);
    },
    setEdgeState: (id: string, state: NodeGraphEdgeState | null) => {
      const view = edges.get(id);
      if (!view || view.state === state) return;
      view.state = state;
      writeEdgeState(view);
      writeEdgeName(view);
    },
    flash: (ref: NodeGraphItemRef) => {
      if (ref.kind === 'node') nodes.get(ref.id)?.flash.flash();
      else for (const flash of edges.get(ref.id)?.flashes ?? []) flash.flash();
    },
    setSelected: (ref: NodeGraphItemRef | null) => {
      const prev = selected;
      markItem(prev, 'data-selected', false);
      selected = ref;
      markItem(ref, 'data-selected', true);
      writeRefName(prev);
      writeRefName(ref);
    },
    setActive: (ref: NodeGraphItemRef | null) => {
      markItem(active, 'data-active', false);
      active = ref;
      markItem(ref, 'data-active', true);
    },
    /** The edge being drawn: from a node to another (or to a point), or none */
    setPending: (from: string | null, to: NodeGraphPoint | string | null) => {
      for (const view of nodeOrder) {
        writeAttr(view.elem, 'data-connect', null);
      }
      const source = from ? nodes.get(from) : undefined;
      if (!source) {
        pending.setAttribute('hidden', '');
        return;
      }
      source.elem.setAttribute('data-connect', 'from');
      const target = typeof to === 'string' ? nodes.get(to) : undefined;
      if (target && target !== source) target.elem.setAttribute('data-connect', 'to');
      const end: NodeGraphBox | null = target
        ? target.box
        : to && typeof to !== 'string'
          ? { x: to.x, y: to.y, width: 0, height: 0 }
          : null;
      if (!end) {
        pending.setAttribute('hidden', '');
        return;
      }
      pending.removeAttribute('hidden');
      const shape = getEdgeShape(source.box, end, 0, target === source);
      pending.setAttribute('d', `${shape.line}${shape.head}`);
    },
    dispose: () => {
      observer?.disconnect();
      for (const view of nodeOrder) view.flash.dispose();
      for (const view of edgeOrder) for (const flash of view.flashes) flash.dispose();
    },
  };
};

/**
 * The items `createNodeGraphItems` made.
 * @internal
 */
export type NodeGraphItems = ReturnType<typeof createNodeGraphItems>;
