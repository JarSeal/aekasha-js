// The node graph's public types (NodeGraph.ts).
import type { CMPAttr, CMPHandle } from '../../core/CMPTypes';

/** A place in a node graph, in its own pixels (at zoom 1): x to the right, y down. */
export type NodeGraphPoint = {
  /** Its x, px at zoom 1. */
  x: number;
  /** Its y, px at zoom 1. */
  y: number;
};

/** What a node is doing now, shown on it in words and in the accent: `'current'` (the one that
 * runs), `'active'` (one that runs beside it, with a `weight`), `'disabled'` (one that can't run,
 * dimmed). */
export type NodeGraphNodeState = 'current' | 'active' | 'disabled';

/** A box of a node graph. */
export type NodeGraphNode = {
  /** Its key: a node with the same id keeps its element, its focus and the selection. */
  id: string;
  /** Its name, shown in it. */
  label: string;
  /** A second line under the name, smaller (what kind of node it is, the part that runs). */
  detail?: string;
  /** Its centre's x. A node without both `x` and `y` is laid out: in columns from `roots` along
   * its edges. */
  x?: number;
  /** Its centre's y. */
  y?: number;
  /** `'any'` stands for every node (a state machine's "from any state"): drawn as a pill, in a
   * column of its own before the layout's first and above it, its edges left out of the layout. Default
   * `'node'`. */
  kind?: 'node' | 'any';
  /** What it's doing now (default none). `setNodeState` changes it live. */
  state?: NodeGraphNodeState;
  /** How much of it runs, 0-1, a bar along its bottom while it's `'current'` or `'active'`. */
  weight?: number;
  /** What's wrong with it: the node is marked, and this is said with it. */
  problem?: string;
};

/** What an edge is doing now: `'firing'` (it's being taken, in the accent), `'muted'` (it can't
 * be taken, dimmed). */
export type NodeGraphEdgeState = 'firing' | 'muted';

/** An arrow from one node of a node graph to another, or to itself. */
export type NodeGraphEdge = {
  /** Its key: an edge with the same id keeps its elements and the selection. */
  id: string;
  /** The node it starts at. */
  from: string;
  /** The node it goes to (the same as `from`: a loop on the node). */
  to: string;
  /** A short text on it (a condition's name, a key). */
  label?: string;
  /** A figure on it, after its label (how many rows, how many times). */
  count?: number;
  /** What it's doing now (default none). `setEdgeState` changes it live. */
  state?: NodeGraphEdgeState;
  /** What's wrong with it: the edge is marked, and this is said with it. */
  problem?: string;
};

/** A node or an edge of a node graph. */
export type NodeGraphItemRef = {
  /** Which it is. */
  kind: 'node' | 'edge';
  /** Its id. */
  id: string;
};

/** What a node graph shows: its nodes, their edges, and where its layout starts. */
export type NodeGraphData = {
  /** The boxes, in their reading order. */
  nodes: readonly NodeGraphNode[];
  /** The arrows between them; one whose `from` or `to` names no node isn't drawn. */
  edges?: readonly NodeGraphEdge[];
  /** The nodes the layout starts from, in its first column (a state machine's entry; default
   * the first node). Only the nodes without a position are laid out. */
  roots?: readonly string[];
};

/** The part of a node graph in view: the point at its middle and the zoom. */
export type NodeGraphView = {
  /** The x at the view's middle. */
  x: number;
  /** The y at the view's middle. */
  y: number;
  /** Its scale: 1 is a pixel a pixel, kept between 0.2 and 2. */
  zoom: number;
};

/** How a node's move came, as a field's change. */
export type NodeGraphMoveChange = {
  /** Whether it ends the gesture: false for a drag's moves and a held key's repeats, true once at
   * the release. An undo step or a save waits for it. */
  last: boolean;
  /** Where the node was when the gesture began. */
  from: NodeGraphPoint;
};

/** An edge the user drew: from one node to another, or to itself. */
export type NodeGraphConnection = {
  /** The node it starts at. */
  from: string;
  /** The node it goes to. */
  to: string;
};

/** What `createNodeGraph` makes a node graph from. */
export type NodeGraphProps = NodeGraphData & {
  /** Its accessible name: what it's a graph of ("Base layer's states"). */
  label: string;
  /** The step a node moves by, a key's and a drag's (Alt: free), px at zoom 1 (default 16). */
  grid?: number;
  /** The part in view at the start (default all of it, `fit`). */
  view?: NodeGraphView;
  /** The least zoom the start's fit goes to (default the least, 0.2: all of it is shown): a graph
   * that doesn't fit at it starts at it on its roots (the left end, the roots in the middle), so
   * its names can be read, and keeps that through resizes until the user pans or zooms. `fit`,
   * `0` and the Fit button still show all of it. */
  minStartZoom?: number;
  /** The item selected at the start. */
  selected?: NodeGraphItemRef | null;
  /** The user selected an item (a click, the keys) or none (a click beside them), or `setGraph`
   * took the selected one away. `setSelected` isn't reported. */
  onSelectionChange?: (selected: NodeGraphItemRef | null) => void;
  /** The user opened an item: Enter, or a double click. */
  onActivate?: (item: NodeGraphItemRef) => void;
  /** The user moves a node (a drag, Alt + the arrows): the graph shows it at once, and
   * `setGraph` with another position takes it back. Without it nodes don't move. */
  onNodeMove?: (id: string, position: NodeGraphPoint, change: NodeGraphMoveChange) => void;
  /** The user drew an edge (`c` and the arrows, or a drag from a node's port). The graph draws
   * nothing by itself: `setGraph` with the edge adds it. Without it no edge is drawn. */
  onConnect?: (connection: NodeGraphConnection) => void;
  /** The user deleted the selected item (Delete, Backspace): `setGraph` without it removes it, and
   * one the app keeps stays. Without it nothing is deleted. */
  onDelete?: (item: NodeGraphItemRef) => void;
  /** The part in view changed: a pan, a zoom, a fit, a resize or `setView`. */
  onViewChange?: (view: NodeGraphView) => void;
  /** Extra classes for the graph's element. */
  class?: string | string[];
  /** Extra attributes for the graph's element. */
  attr?: CMPAttr;
  /** The graph's element id (default: a generated one, not written to the element). */
  id?: string;
};

/** A node graph `createNodeGraph` made: its CMP and its controls. */
export type NodeGraph = {
  /** The graph's element: add it where it goes. */
  cmp: CMPHandle;
  /** Shows other nodes and edges: they're kept by id, only what changed is written, and the nodes
   * without a position are laid out again. A move the user made is shown until this gives the
   * node another position. */
  setGraph: (data: NodeGraphData) => void;
  /** A node's state and weight, live: cheap enough for every frame (written only when it
   * changed). */
  setNodeState: (id: string, state: NodeGraphNodeState | null, weight?: number) => void;
  /** An edge's state, live (written only when it changed). */
  setEdgeState: (id: string, state: NodeGraphEdgeState | null) => void;
  /** Lights an item up for a moment: an edge taken, a node entered. */
  flash: (item: NodeGraphItemRef) => void;
  /** Selects an item, or none, and brings it into view; no `onSelectionChange`. */
  setSelected: (selected: NodeGraphItemRef | null) => void;
  /** The selected item, or null */
  getSelected: () => NodeGraphItemRef | null;
  /** Pans the least that brings an item into view (a live state's node: what runs now), without
   * selecting it; nothing while the user moves a node or draws an edge. */
  reveal: (item: NodeGraphItemRef) => void;
  /** Where a node is drawn (its own position, the user's move or the layout's), or null. */
  getNodePosition: (id: string) => NodeGraphPoint | null;
  /** Shows every node, as near zoom 1 as fits. */
  fit: () => void;
  /** Shows a part of the graph; the zoom is kept between 0.2 and 2. */
  setView: (view: NodeGraphView) => void;
  /** The part in view */
  getView: () => NodeGraphView;
};
