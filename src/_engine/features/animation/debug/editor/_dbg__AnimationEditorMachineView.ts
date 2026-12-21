// p387 Phase 4 (section 2), N8, N12, N13
/**
 * The Transition table window's Machine view: the shown layer of the graph's draft as the kit's
 * node graph (`_dbg__MachineGraph.ts`' data): a node per AnimState (a Phrase one, its running part
 * named in it), an "Any" node for the any-state rows, an edge per from and to pair with its rows'
 * count. Live while the sandbox runs the draft (the window says when): the current AnimState and
 * the active ones with their weights, the edges the current AnimState doesn't try muted, the last
 * fired row's edge `firing`, flashed when another fires. Its edits go through the window (one
 * entry each): an edge drawn a new row (`when: 'false'`, 0.2 s, `CROSSFADE`), Delete an edge's
 * rows (the layer's own; a Phrase's are its fields') or an AnimState with its rows, a node moved
 * the layer's every place in the draft's `__layout` (N13: so a row added doesn't move the nodes
 * nobody moved), "Lay out again" the layer's places out. Its selection is the window's: an edge
 * selects one of its rows (the one selected when it's on the edge, else its first), a node the
 * AnimState (the pane's note); Enter on an edge focuses the row's When, on a node picks it in the
 * Graph data tab. It starts at a readable zoom on the layer's entry when its whole machine is
 * smaller (Fit and `0` show all), and follows the current AnimState into view as it changes.
 */
import { CMP } from '../../../../ui/core/CMP';
import type { CMPHandle } from '../../../../ui/core/CMPTypes';
import { createNodeGraph } from '../../../../ui/data/nodeGraph/NodeGraph';
import type { NodeGraph, NodeGraphItemRef } from '../../../../ui/data/nodeGraph/NodeGraphTypes';
import type { AnimGraphProblem, CompiledAnimLayer } from '../../graph/AnimGraphCompile';
import type { AnimLayerInstance } from '../../graph/AnimGraphSeam';
import type { TransitionTableState } from '../_dbg__AnimGraphTableWindow';
import type { GraphDoc } from './_dbg__GraphEdit';
import {
  ANY_NODE_ID,
  getLayerPlaces,
  getMachineGraph,
  type MachineGraph,
} from './_dbg__MachineGraph';
import styles from './AnimationEditor.module.scss';

/** The least zoom the view starts at: the debugger's 11 px names drawn at 10 px. A layer whose
 * machine doesn't fit at it (the toolkit graph's base: 36 nodes) starts at its entry, Fit showing
 * all of it. */
const START_ZOOM = 0.9;

/** What the view shows: the graph's draft and the layer */
export type MachineShown = {
  id: string;
  doc: GraphDoc;
  layerIndex: number;
  /** The draft's compiled layer while it compiles (its generated rows), else null */
  compiled: CompiledAnimLayer | null;
  problems: readonly AnimGraphProblem[];
};

/** The window's selection as the view shows it: a row (its edge), an AnimState, or none */
export type MachineSelection = { row: number } | { node: string } | null;

/** What the view edits and selects through: the window's */
export type MachineViewCtx = {
  onSelect: (selection: MachineSelection) => void;
  /** A new row from an AnimState (or the any-state node) to another */
  addRow: (from: string, to: string) => void;
  /** The layer's own rows out, by index */
  deleteRows: (rows: number[], what: string) => void;
  /** An AnimState out with its rows */
  deleteState: (name: string) => void;
  /** The layer's places written (null: out); false when the edit wasn't made */
  writePlaces: (places: Record<string, [number, number]> | null, label: string) => boolean;
  /** Enter on an edge: its row's When focused */
  activateRow: (row: number) => void;
  /** Enter on a node: the AnimState picked in the Graph data tab */
  activateNode: (name: string) => void;
  /** Tells the user: an edit refused */
  notify: (message: string, isError: boolean) => void;
};

/** The view: its CMP and what the window calls on it */
export type MachineView = {
  cmp: CMPHandle;
  /** Shows the layer again when its document, the layer or the running Phrase part changed */
  sync: (shown: MachineShown | null) => void;
  /** The live states (null: not live, every state cleared) */
  syncLive: (layer: AnimLayerInstance | null, live: TransitionTableState | null) => void;
  /** Selects the edge of a row or a node, without reporting it */
  showSelection: (selection: MachineSelection) => void;
  /** The rows on the edge of a row (the row alone when it has no edge) */
  getEdgeRows: (row: number) => number[];
  /** An AnimState's rows out and in, null for a name the layer lacks */
  getLinks: (name: string) => { exits: number; entries: number } | null;
  /** Whether the layer has places of its own in the draft */
  hasPlaces: () => boolean;
};

/**
 * The Machine view's content (see the file comment), its node graph made again for another graph
 * or layer (so it fits it).
 */
export const createMachineView = (ctx: MachineViewCtx): MachineView => {
  let shown: MachineShown | null = null;
  let machine: MachineGraph | null = null;
  let graph: NodeGraph | null = null;
  let graphKey: string | null = null;
  let shownDoc: GraphDoc | null = null;
  /** The running Phrase's part named in its node ("loop") */
  let currentPart: { name: string; part: string } | null = null;
  let selection: MachineSelection = null;
  let lastRow = -1;
  /** The current AnimState shown, followed into view when it changes */
  let shownCurrent: string | null = null;
  /** While the view writes the graph: a selection it loses then is the window's to keep */
  let isWriting = false;
  const weights = new Map<string, number>();

  const cmp = CMP({
    class: styles.graphMachine,
    onRemoveCmp: () => {
      graph?.cmp.remove();
      graph = null;
    },
  });

  const toRef = (selected: MachineSelection): NodeGraphItemRef | null => {
    if (!selected || !machine) return null;
    if ('node' in selected) return { kind: 'node', id: selected.node };
    const id = machine.rowEdges.get(selected.row);
    return id === undefined ? null : { kind: 'edge', id };
  };

  /** The graph's selection as the window's: an edge's row, the selected one when it's on it */
  const fromRef = (ref: NodeGraphItemRef | null): MachineSelection => {
    if (!ref || !machine) return null;
    if (ref.kind === 'node') return ref.id === ANY_NODE_ID ? null : { node: ref.id };
    const rows = machine.edges.get(ref.id)?.rows ?? [];
    if (selection && 'row' in selection && rows.includes(selection.row)) return selection;
    return rows.length ? { row: rows[0] } : null;
  };

  /** The graph's selection, written only on a change: a selection brings its item into view */
  const writeSelected = (ref: NodeGraphItemRef | null) => {
    const at = graph?.getSelected() ?? null;
    if (graph && (ref?.kind !== at?.kind || ref?.id !== at?.id)) graph.setSelected(ref);
  };

  const onDelete = (ref: NodeGraphItemRef) => {
    if (!shown || !machine) return;
    if (ref.kind === 'node') {
      if (ref.id === ANY_NODE_ID) {
        ctx.notify('The Any node is its any-state rows: delete those (its edges).', false);
        return;
      }
      if (shown.doc.layers[shown.layerIndex].states.length < 2) {
        ctx.notify('A layer keeps one AnimState at least.', false);
        return;
      }
      ctx.deleteState(ref.id);
      return;
    }
    const edge = machine.edges.get(ref.id);
    const ownCount = shown.doc.layers[shown.layerIndex].transitions?.length ?? 0;
    const own = edge?.rows.filter((row) => row < ownCount) ?? [];
    if (!edge || !own.length) {
      ctx.notify('Its rows are a Phrase’s: its stops, loop and Then make them.', false);
      return;
    }
    ctx.deleteRows(own, `${edge.from} to ${edge.to}`);
  };

  const onConnect = ({ from, to }: { from: string; to: string }) => {
    if (to === ANY_NODE_ID) {
      ctx.notify('A row goes to an AnimState, not to Any.', false);
      return;
    }
    ctx.addRow(from, to);
  };

  const onNodeMove = (id: string, _at: unknown, { last }: { last: boolean }) => {
    if (!last || !machine || !graph || !shown) return;
    const ids = machine.data.nodes.map((node) => node.id);
    const current = graph;
    ctx.writePlaces(
      getLayerPlaces(ids, (node) => current.getNodePosition(node)),
      `move ${id === ANY_NODE_ID ? 'Any' : id}`
    );
  };

  const makeGraph = (next: MachineShown) => {
    graph?.cmp.remove();
    shownCurrent = null;
    const { layers } = next.doc;
    graph = createNodeGraph({
      label: `Machine: ${next.id} · ${layers[next.layerIndex].name}`,
      ...machine!.data,
      minStartZoom: START_ZOOM,
      selected: toRef(selection),
      onSelectionChange: (ref) => {
        if (isWriting) return;
        selection = fromRef(ref);
        ctx.onSelect(selection);
      },
      onActivate: (ref) => {
        const picked = fromRef(ref);
        if (picked && 'row' in picked) ctx.activateRow(picked.row);
        else if (picked) ctx.activateNode(picked.node);
      },
      onNodeMove,
      onConnect,
      onDelete,
    });
    cmp.add(graph.cmp);
  };

  const rebuild = () => {
    if (!shown) return;
    machine = getMachineGraph(
      shown.doc,
      shown.layerIndex,
      shown.compiled,
      shown.problems,
      currentPart
    );
    const key = `${shown.id}|${shown.layerIndex}`;
    isWriting = true;
    try {
      if (key !== graphKey || !graph) {
        graphKey = key;
        makeGraph(shown);
      } else {
        graph.setGraph(machine.data);
        // The row's edge may be another now (its From or To edited); written only then: a
        // selection is brought into view, which every Phrase part's change would do
        writeSelected(toRef(selection));
      }
    } finally {
      isWriting = false;
    }
  };

  const sync: MachineView['sync'] = (next) => {
    const isOther = !next || !shown || next.id !== shown.id || next.layerIndex !== shown.layerIndex;
    if (!next) {
      shown = null;
      machine = null;
      graphKey = null;
      shownDoc = null;
      graph?.cmp.remove();
      graph = null;
      return;
    }
    if (isOther) currentPart = null;
    if (!isOther && next.doc === shownDoc) return;
    shown = next;
    shownDoc = next.doc;
    rebuild();
  };

  const syncLive: MachineView['syncLive'] = (layer, live) => {
    if (!graph || !machine) return;
    weights.clear();
    let current: string | null = null;
    let part: { name: string; part: string } | null = null;
    if (layer && live) {
      const top = layer.activeCount - 1;
      for (let i = 0; i <= top; i++) {
        const state = layer.layer.states[layer.activeStates[i]];
        if (!state) continue;
        weights.set(state.name, (weights.get(state.name) ?? 0) + layer.activeWeights[i]);
        if (i === top) {
          current = state.name;
          part = state.part ? { name: state.name, part: state.part } : null;
        }
      }
    }
    if (part?.name !== currentPart?.name || part?.part !== currentPart?.part) {
      currentPart = part;
      rebuild();
    }
    for (const node of machine.data.nodes) {
      const weight = weights.get(node.id);
      graph.setNodeState(
        node.id,
        node.id === current ? 'current' : weight !== undefined ? 'active' : null,
        weight
      );
    }
    // Followed: a layer's machine wider than the window shows what runs as it changes
    if (current !== shownCurrent) {
      shownCurrent = current;
      if (current !== null) graph.reveal({ kind: 'node', id: current });
    }
    const fired = live ? machine.rowEdges.get(live.lastRow) : undefined;
    for (const edge of machine.edges.values()) {
      const isTried = live ? edge.rows.some((row) => live.tried.has(row)) : true;
      graph.setEdgeState(edge.id, edge.id === fired ? 'firing' : isTried ? null : 'muted');
    }
    const row = live ? live.lastRow : -1;
    if (row !== lastRow) {
      lastRow = row;
      if (fired !== undefined) graph.flash({ kind: 'edge', id: fired });
    }
  };

  return {
    cmp,
    sync,
    syncLive,
    showSelection: (next) => {
      selection = next;
      writeSelected(toRef(next));
    },
    getEdgeRows: (row) => {
      const id = machine?.rowEdges.get(row);
      return (id !== undefined && machine?.edges.get(id)?.rows) || [row];
    },
    getLinks: (name) => machine?.links.get(name) ?? null,
    hasPlaces: () =>
      Boolean(shown && shown.doc.__layout?.[shown.doc.layers[shown.layerIndex].name]),
  };
};
