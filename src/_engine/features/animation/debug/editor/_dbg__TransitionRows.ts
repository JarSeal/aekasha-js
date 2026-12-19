// p387 Phase 3 (section 3), N1, N7, N8
/**
 * The editable Transition table's rows, pure: a layer's definition rows as the table shows them
 * (each key's default filled in, as the compile reads it), a new row, the edits of a layer's
 * whole `transitions` array (a row added, duplicated, removed or moved: N1, an item added,
 * removed or moved is an edit of the whole array), a row's place in a problem's path and the
 * problems by row, and the table's selection as the Graph data tab's state keeps it
 * (`selected.transitions`: the layer's name and the row's index, `base:3`).
 */
import type { AnimGraphPath } from '../../graph/AnimGraphCompile';
import type { AnimLayerDef, AnimTransitionDef } from '../../graph/AnimGraphTypes';
import type { TransitionTableRow } from '../_dbg__AnimGraphTableWindow';

/** The row fields' labels, each key of a row's (the pane's and the history's) */
export const TRANSITION_LABELS = {
  from: 'From',
  to: 'To',
  when: 'When',
  duration: 'Duration',
  kind: 'Kind',
  priority: 'Priority',
  minTimeInState: 'Min time',
  exitPhase: 'Exit phase',
} satisfies Record<keyof AnimTransitionDef, string>;

/** A new row's switch: the machine view's new edge's too */
export const NEW_ROW_DURATION = 0.2;

/** The selection's id in the Graph data tab's `selected` */
export const TRANSITION_SELECTION = 'transitions';

/** A definition row as the table shows it (`index` its place in the layer's `transitions`). */
export const toTransitionTableRow = (
  row: AnimTransitionDef,
  index: number
): TransitionTableRow => ({
  key: String(index),
  index,
  isGenerated: false,
  from: row.from,
  to: row.to,
  when: row.when?.trim() ? row.when : '—',
  kind: row.kind ?? 'CROSSFADE',
  duration: row.duration,
  priority: row.priority ?? 0,
  minTimeInState: row.minTimeInState ?? 0,
  exitPhase: row.exitPhase ?? -1,
});

/**
 * A new row, from `near`'s AnimState (the selected row's) or the layer's entry, to another of the
 * layer's AnimStates, `NEW_ROW_DURATION` long; its `when` is `false`, so it never fires until it's
 * given its condition.
 */
export const createTransitionRow = (
  layer: AnimLayerDef,
  near?: AnimTransitionDef
): AnimTransitionDef => {
  const names = layer.states.map(({ name }) => name);
  const from = near?.from ?? layer.entry ?? names[0] ?? '*';
  const to = names.find((name) => name !== from) ?? names[0] ?? '';
  return { from, to, when: 'false', duration: NEW_ROW_DURATION };
};

/** `rows` with `row` put in at `at` (clamped) */
export const insertTransitionRow = (
  rows: readonly AnimTransitionDef[],
  at: number,
  row: AnimTransitionDef
): AnimTransitionDef[] => {
  const next = [...rows];
  next.splice(Math.max(0, Math.min(at, next.length)), 0, row);
  return next;
};

/** `rows` without the row at `index` */
export const removeTransitionRow = (rows: readonly AnimTransitionDef[], index: number) =>
  rows.filter((_, i) => i !== index);

/** `rows` without the rows at `indices` (an edge's, the machine view's Delete) */
export const removeTransitionRows = (
  rows: readonly AnimTransitionDef[],
  indices: readonly number[]
) => rows.filter((_, i) => !indices.includes(i));

/**
 * Where the machine view puts a new edge's row: after the last row from the same AnimState (its
 * rows kept together), else last.
 */
export const getEdgeRowIndex = (rows: readonly AnimTransitionDef[], from: string) => {
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].from === from) return i + 1;
  return rows.length;
};

/** A new edge's row: `when: 'false'` (it never fires until given one), `NEW_ROW_DURATION` long,
 * a `CROSSFADE` (the default, left out). */
export const createEdgeRow = (from: string, to: string): AnimTransitionDef => ({
  from,
  to,
  when: 'false',
  duration: NEW_ROW_DURATION,
});

/** A row's layer and index in a path (`['layers', 0, 'transitions', 3, 'when']`), else null. */
export const getRowAtPath = (path: AnimGraphPath): { layer: number; row: number } | null => {
  const [top, layer, key, row] = path;
  return top === 'layers' &&
    typeof layer === 'number' &&
    key === 'transitions' &&
    typeof row === 'number'
    ? { layer, row }
    : null;
};

/** The problems of a layer's rows, by the row's index (the rest left out). */
export const getRowProblems = <P extends { path: AnimGraphPath }>(
  problems: readonly P[],
  layer: number
): Map<number, P[]> => {
  const byRow = new Map<number, P[]>();
  for (const problem of problems) {
    const at = getRowAtPath(problem.path);
    if (!at || at.layer !== layer) continue;
    const list = byRow.get(at.row);
    if (list) list.push(problem);
    else byRow.set(at.row, [problem]);
  }
  return byRow;
};

/** The selection's text: the layer's name and the row's index */
export const formatRowSelection = (layer: string, row: number) => `${layer}:${row}`;

/** The selected row's index when the selection is `layer`'s, else -1. */
export const readRowSelection = (selection: string | null | undefined, layer: string) => {
  if (!selection) return -1;
  const at = selection.lastIndexOf(':');
  if (at < 0 || selection.slice(0, at) !== layer) return -1;
  const index = Number(selection.slice(at + 1));
  return Number.isInteger(index) && index >= 0 ? index : -1;
};
