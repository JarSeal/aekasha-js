// The node graph's layout (NodeGraph.ts), pure: the nodes in columns by their distance from the
// roots along the edges (breadth first, so a cycle's way back points left), each column's order
// swept by its neighbours' places to reduce crossings, then placed by the columns' widths. A column
// taller than the graph's share of rows wraps into several side by side (a state machine's entry
// reaches most of its states in one step: one column of them was the whole graph's height, so a
// fit in a wide box drew it too small to read). An `'any'` node is in a column of its own before
// the first, above the others' tops, its edges out of the layout: they go to everything, and would
// pull every column together.
import type { NodeGraphPoint } from './NodeGraphTypes';

/**
 * What the layout reads of a node: its id, its kind and its size.
 * @internal
 */
export type NodeGraphLayoutNode = {
  id: string;
  kind?: 'node' | 'any';
  width: number;
  height: number;
};

/** Between two columns, and two nodes of a column, px */
const COLUMN_GAP = 72;
const ROW_GAP = 28;
/** The ordering's sweeps, each one down the columns and one back */
const SWEEPS = 4;
/** The fewest nodes a column holds before it wraps (with more nodes: the root of their count) */
const MIN_WRAP_ROWS = 6;

/**
 * The most nodes a column of a graph of `count` nodes holds: past it, the column wraps.
 * @internal
 */
export const getNodeGraphWrapRows = (count: number) =>
  Math.max(MIN_WRAP_ROWS, Math.ceil(Math.sqrt(count)));

/** A column's nodes in columns of at most `rows`, of even lengths, in their order (top to bottom,
 * then the next one) */
const wrapColumn = (ids: string[], rows: number): string[][] => {
  if (ids.length <= rows) return [ids];
  const count = Math.ceil(ids.length / rows);
  const wrapped: string[][] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    const size = Math.ceil((ids.length - at) / (count - i));
    wrapped.push(ids.slice(at, at + size));
    at += size;
  }
  return wrapped;
};

/** Each node's column, from the roots, then from each node no root reaches (in order) */
const getColumns = (
  nodes: readonly NodeGraphLayoutNode[],
  exits: Map<string, string[]>,
  roots: readonly string[]
) => {
  const column = new Map<string, number>();
  const queue: string[] = [];
  const visitFrom = (starts: readonly string[]) => {
    for (const id of starts) {
      if (!column.has(id) && exits.has(id)) {
        column.set(id, 0);
        queue.push(id);
      }
    }
    while (queue.length) {
      const id = queue.shift()!;
      const next = column.get(id)! + 1;
      for (const to of exits.get(id)!) {
        if (column.has(to)) continue;
        column.set(to, next);
        queue.push(to);
      }
    }
  };
  visitFrom(roots.length ? roots : nodes.slice(0, 1).map((node) => node.id));
  for (const node of nodes) if (exits.has(node.id) && !column.has(node.id)) visitFrom([node.id]);
  return column;
};

/** A column's height: its nodes and the gaps between them */
const getColumnHeight = (ids: readonly string[], sizes: Map<string, NodeGraphLayoutNode>) => {
  let height = -ROW_GAP;
  for (const id of ids) height += sizes.get(id)!.height + ROW_GAP;
  return Math.max(0, height);
};

/** Where each node is in its column, as a share of it (0 the top, 1 the bottom) */
const getShares = (columns: string[][]) => {
  const share = new Map<string, number>();
  for (const ids of columns) {
    ids.forEach((id, i) => share.set(id, ids.length > 1 ? i / (ids.length - 1) : 0.5));
  }
  return share;
};

/** Orders a column by its neighbours' average place in the column beside it (else in any column) */
const orderColumn = (
  ids: string[],
  neighbours: Map<string, string[]>,
  column: Map<string, number>,
  besideColumn: number,
  share: Map<string, number>
) => {
  const keys = new Map<string, number>();
  ids.forEach((id, i) => {
    const all = neighbours.get(id) ?? [];
    const beside = all.filter((other) => column.get(other) === besideColumn);
    const used = beside.length ? beside : all;
    let sum = 0;
    for (const other of used) sum += share.get(other) ?? 0.5;
    // Without a neighbour it keeps its place
    keys.set(id, used.length ? sum / used.length : share.get(id) ?? i / Math.max(1, ids.length));
  });
  ids.sort((a, b) => keys.get(a)! - keys.get(b)!);
};

/**
 * Lays out nodes: each one's centre, in columns from left to right, every column centred on y 0, one
 * of more than `getNodeGraphWrapRows` nodes wrapped into several side by side.
 * @internal
 */
export const layoutNodeGraph = (
  nodes: readonly NodeGraphLayoutNode[],
  edges: readonly { from: string; to: string }[],
  roots: readonly string[] = []
): Map<string, NodeGraphPoint> => {
  const anyIds = new Set(nodes.filter((node) => node.kind === 'any').map((node) => node.id));
  const exits = new Map<string, string[]>();
  const neighbours = new Map<string, string[]>();
  for (const node of nodes) {
    if (anyIds.has(node.id)) continue;
    exits.set(node.id, []);
    neighbours.set(node.id, []);
  }
  for (const { from, to } of edges) {
    if (from === to || !exits.has(from) || !exits.has(to)) continue;
    exits.get(from)!.push(to);
    neighbours.get(from)!.push(to);
    neighbours.get(to)!.push(from);
  }

  const column = getColumns(nodes, exits, roots);
  let count = 0;
  for (const at of column.values()) count = Math.max(count, at + 1);
  const columns: string[][] = Array.from({ length: count }, () => []);
  for (const node of nodes) {
    const at = column.get(node.id);
    if (at !== undefined) columns[at].push(node.id);
  }
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    for (let at = 1; at < count; at++) {
      orderColumn(columns[at], neighbours, column, at - 1, getShares(columns));
    }
    for (let at = count - 2; at >= 0; at--) {
      orderColumn(columns[at], neighbours, column, at + 1, getShares(columns));
    }
  }

  const sizes = new Map(nodes.map((node) => [node.id, node]));
  const rows = getNodeGraphWrapRows(nodes.length);
  const wrapped = columns.flatMap((ids) => wrapColumn(ids, rows));
  const placed = [...(anyIds.size ? [[...anyIds]] : []), ...wrapped];
  const positions = new Map<string, NodeGraphPoint>();
  /** The highest top of the other columns: the "any" column starts a row above it */
  let graphTop = 0;
  for (const ids of wrapped) graphTop = Math.min(graphTop, -getColumnHeight(ids, sizes) / 2);
  let left = 0;
  for (const ids of placed) {
    let width = 0;
    for (const id of ids) width = Math.max(width, sizes.get(id)!.width);
    const height = getColumnHeight(ids, sizes);
    // Above the others, so its edges come down onto their ends rather than through the entry
    let top = ids === placed[0] && anyIds.size ? graphTop - ROW_GAP - height : -height / 2;
    for (const id of ids) {
      const size = sizes.get(id)!;
      positions.set(id, { x: left + width / 2, y: top + size.height / 2 });
      top += size.height + ROW_GAP;
    }
    left += width + COLUMN_GAP;
  }
  return positions;
};
