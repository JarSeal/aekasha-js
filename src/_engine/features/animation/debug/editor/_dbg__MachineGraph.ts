// p387 Phase 4 (section 2), N12, N13
/**
 * The machine view's graph, pure: a layer of a graph's draft as the node graph's data (a node per
 * AnimState, a Phrase one node; an "Any" node for the any-state rows; an edge per from and to pair
 * of its rows, the table's and, while the draft compiles, the generated rows that leave a Phrase),
 * each node's and edge's problems, where each node is (the draft's `__layout`, N13: a node placed
 * by hand there, the others laid out), and the layout's edits (a layer's every place written at a
 * move, so the nodes nobody moved stay put when a row changes the layout; the layer's places
 * taken out by "Lay out again").
 */
import type {
  NodeGraphData,
  NodeGraphEdge,
  NodeGraphNode,
  NodeGraphPoint,
} from '../../../../ui/data/nodeGraph/NodeGraphTypes';
import type { AnimGraphProblem, CompiledAnimLayer } from '../../graph/AnimGraphCompile';
import type { AnimLayerDef, AnimStateDef } from '../../graph/AnimGraphTypes';
import { getRowAtPath } from './_dbg__TransitionRows';
import type { GraphDoc, GraphLayout } from './_dbg__GraphEdit';

/** The any-state node's id: a row's `from` for it */
export const ANY_NODE_ID = '*';

/** An edge of the machine: its ends and its rows (the table's, then the generated ones) */
export type MachineEdge = {
  id: string;
  from: string;
  to: string;
  /** Its rows' indices in the table, the layer's own first */
  rows: number[];
};

/** A layer as the machine view shows it */
export type MachineGraph = {
  data: NodeGraphData;
  /** The edges by id */
  edges: Map<string, MachineEdge>;
  /** Each row's edge id, by the row's index */
  rowEdges: Map<number, string>;
  /** The AnimStates' rows out and in, by name */
  links: Map<string, { exits: number; entries: number }>;
};

/** An edge's id: its ends (a name has no line break) */
export const getMachineEdgeId = (from: string, to: string) => `${from}\n${to}`;

/** What a node says under its name: the entry, then its motion's kind */
const getStateDetail = (state: AnimStateDef, isEntry: boolean) => {
  const { motion } = state;
  const kind =
    'slot' in motion
      ? `clip ${motion.slot}`
      : 'blend1D' in motion
        ? `1D blend · ${motion.blend1D.x}`
        : 'blend2D' in motion
          ? '2D blend'
          : 'Phrase';
  return isEntry ? `entry · ${kind}` : kind;
};

/** The first problem of each key, with the count of the rest ("… (and 2 more)") */
const joinProblems = (byKey: Map<string, string[]>) => {
  const joined = new Map<string, string>();
  for (const [key, messages] of byKey) {
    const more = messages.length > 1 ? ` (and ${messages.length - 1} more)` : '';
    joined.set(key, `${messages[0]}${more}`);
  }
  return joined;
};

const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

/** A layer's problems by AnimState name (its `states[i]` paths) */
const getStateProblems = (
  layer: AnimLayerDef,
  layerIndex: number,
  problems: readonly AnimGraphProblem[]
) => {
  const byState = new Map<string, string[]>();
  for (const { path, message } of problems) {
    const [top, l, key, s] = path;
    if (top !== 'layers' || l !== layerIndex || key !== 'states' || typeof s !== 'number') continue;
    const name = layer.states[s]?.name;
    if (name !== undefined) push(byState, name, message);
  }
  return joinProblems(byState);
};

/** The generated rows that leave a Phrase (start to loop and the like stay inside its node) */
const getGeneratedEnds = (compiled: CompiledAnimLayer, ownCount: number) => {
  const ends: { index: number; from: string; to: string }[] = [];
  const seen = new Set<number>();
  for (const rows of compiled.rows) {
    for (const row of rows) {
      if (row.index < ownCount || seen.has(row.index) || row.from < 0) continue;
      seen.add(row.index);
      const from = compiled.states[row.from]?.name;
      const target = row.to >= 0 ? row.to : compiled.choices[row.choice]?.candidates[0]?.to ?? -1;
      const to = compiled.states[target]?.name;
      if (from !== undefined && to !== undefined && from !== to)
        ends.push({ index: row.index, from, to });
    }
  }
  return ends.sort((a, b) => a.index - b.index);
};

/**
 * A layer of a graph's document as the machine view shows it. `compiled` is the draft's compiled
 * layer while it compiles (its generated rows), `currentPart` the running Phrase's part to name in
 * its node.
 */
export const getMachineGraph = (
  doc: GraphDoc,
  layerIndex: number,
  compiled: CompiledAnimLayer | null,
  problems: readonly AnimGraphProblem[],
  currentPart: { name: string; part: string } | null = null
): MachineGraph => {
  const layer = doc.layers[layerIndex];
  const places = doc.__layout?.[layer.name] ?? {};
  const own = layer.transitions ?? [];
  const edges = new Map<string, MachineEdge>();
  const rowEdges = new Map<number, string>();
  const addRow = (index: number, from: string, to: string) => {
    const id = getMachineEdgeId(from, to);
    const edge = edges.get(id);
    if (edge) edge.rows.push(index);
    else edges.set(id, { id, from, to, rows: [index] });
    rowEdges.set(index, id);
  };
  own.forEach((row, index) => addRow(index, row.from, row.to));
  if (compiled) {
    for (const { index, from, to } of getGeneratedEnds(compiled, own.length))
      addRow(index, from, to);
  }

  const rowProblems = new Map<string, string[]>();
  for (const { path, message } of problems) {
    const at = getRowAtPath(path);
    const id = at && at.layer === layerIndex ? rowEdges.get(at.row) : undefined;
    if (id !== undefined) push(rowProblems, id, `row ${at!.row}: ${message}`);
  }
  const edgeProblems = joinProblems(rowProblems);
  const stateProblems = getStateProblems(layer, layerIndex, problems);

  const links = new Map(layer.states.map(({ name }) => [name, { exits: 0, entries: 0 }]));
  for (const { from, to, rows } of edges.values()) {
    const exits = links.get(from);
    if (exits) exits.exits += rows.length;
    const entries = links.get(to);
    if (entries) entries.entries += rows.length;
  }

  const place = (node: NodeGraphNode, name: string): NodeGraphNode => {
    const at = places[name];
    return at ? { ...node, x: at[0], y: at[1] } : node;
  };
  const nodes: NodeGraphNode[] = [];
  if (own.some((row) => row.from === ANY_NODE_ID)) {
    nodes.push(place({ id: ANY_NODE_ID, label: 'Any', kind: 'any' }, ANY_NODE_ID));
  }
  for (const state of layer.states) {
    const part = currentPart?.name === state.name ? currentPart.part : null;
    const detail = getStateDetail(state, state.name === layer.entry);
    const problem = stateProblems.get(state.name);
    nodes.push(
      place(
        {
          id: state.name,
          label: state.name,
          detail: part ? `${detail} · ${part}` : detail,
          ...(problem && { problem }),
        },
        state.name
      )
    );
  }
  const edgeList: NodeGraphEdge[] = [...edges.values()].map(({ id, from, to, rows }) => {
    const problem = edgeProblems.get(id);
    return {
      id,
      from,
      to,
      ...(rows.length > 1 && { count: rows.length }),
      ...(problem && { problem }),
    };
  });
  return {
    data: { nodes, edges: edgeList, roots: layer.entry ? [layer.entry] : [] },
    edges,
    rowEdges,
    links,
  };
};

/** A place rounded to whole pixels, as the layout keeps it */
const toPlace = (at: NodeGraphPoint): [number, number] => [Math.round(at.x), Math.round(at.y)];

/**
 * A layer's places as the layout writes them at a move: every node's where it's drawn (`getAt`:
 * the node graph's `getNodePosition`), in the nodes' order, whole pixels; a node it can't place
 * left out.
 */
export const getLayerPlaces = (
  ids: readonly string[],
  getAt: (id: string) => NodeGraphPoint | null
): Record<string, [number, number]> => {
  const places: Record<string, [number, number]> = {};
  for (const id of ids) {
    const at = getAt(id);
    if (at) places[id] = toPlace(at);
  }
  return places;
};

/**
 * The edit that writes a layer's places (null takes them out, and the key with the last layer's):
 * its path and value in the document (`__layout`'s entry when it has one, else `__layout` whole),
 * or null when nothing changes.
 */
export const getLayoutEdit = (
  doc: GraphDoc,
  layer: string,
  places: Record<string, [number, number]> | null
): { path: string[]; value: GraphLayout[string] | GraphLayout | undefined } | null => {
  const layout = doc.__layout;
  if (!places) {
    if (!layout || !(layer in layout)) return null;
    const rest = Object.fromEntries(Object.entries(layout).filter(([name]) => name !== layer));
    return Object.keys(rest).length
      ? { path: ['__layout'], value: rest }
      : { path: ['__layout'], value: undefined };
  }
  if (!layout) return { path: ['__layout'], value: { [layer]: places } };
  if (!(layer in layout)) return { path: ['__layout'], value: { ...layout, [layer]: places } };
  return { path: ['__layout', layer], value: places };
};
