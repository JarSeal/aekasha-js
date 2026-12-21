// p387 Phase 3 (section 3), Phase 4 (section 2), N1, N13
/**
 * The animation editor's Transition table window's edits (`_dbg__AnimationEditorTableWindow.ts`,
 * moved out of it for its size): the selected row as the Graph data tab's state keeps it, the
 * row tools' edits (each a layer's whole `transitions` array, N1: one undo entry), the Machine
 * view's (an edge drawn a new row, an edge's rows or an AnimState deleted, the layer's places in
 * `__layout`, N13) and the selected row's field specs.
 */
import type { AnimGraphDef, AnimLayerDef, AnimTransitionDef } from '../../graph/AnimGraphTypes';
import type { TransitionTableRow } from '../_dbg__AnimGraphTableWindow';
import type { AnimationEditorGraphDataCtx } from './_dbg__AnimationEditorGraphDataTab';
import type { FieldSpec, GraphDataHost } from './_dbg__GraphDataFields';
import { TRANSITION_KIND_OPTIONS } from './_dbg__GraphDataMotionItems';
import { moveItem, removeState } from './_dbg__GraphEdit';
import { getLayoutEdit } from './_dbg__MachineGraph';
import {
  createEdgeRow,
  createTransitionRow,
  formatRowSelection,
  getEdgeRowIndex,
  insertTransitionRow,
  readRowSelection,
  removeTransitionRow,
  removeTransitionRows,
  TRANSITION_LABELS,
  TRANSITION_SELECTION,
} from './_dbg__TransitionRows';

/** The graph shown: its id, its definition (the draft overlay's entry), the layer */
export type Shown = { id: string; def: AnimGraphDef; layerIndex: number; layer: AnimLayerDef };

/** What the edits read and write of the window */
export type TableEditWin = {
  ctx: { graphData: AnimationEditorGraphDataCtx };
  host: GraphDataHost;
  shown: Shown | null;
  /** The rows shown: the layer's own, then its Phrases' generated ones */
  rows: readonly TransitionTableRow[];
  /** The AnimState the Machine view's selection is (no row selected then), null for none */
  selectedNode: string | null;
};

/** The selected row's index among the rows shown, else -1 */
export const getSelectedIndex = (win: TableEditWin) => {
  if (!win.shown) return -1;
  const selection = win.ctx.graphData.getState().selected[TRANSITION_SELECTION];
  const index = readRowSelection(selection, win.shown.layer.name);
  return index < win.rows.length ? index : -1;
};

/** The layer's own rows (the generated ones after them aren't the definition's) */
export const getOwnRows = (win: TableEditWin) => win.shown?.layer.transitions ?? [];

/** Selects a row by its index (-1 none; a row drops the Machine view's node), saved */
export const setSelectedIndex = (win: TableEditWin, index: number) => {
  if (index >= 0) win.selectedNode = null;
  const { selected } = win.ctx.graphData.getState();
  if (win.shown && index >= 0)
    selected[TRANSITION_SELECTION] = formatRowSelection(win.shown.layer.name, index);
  else delete selected[TRANSITION_SELECTION];
  win.ctx.graphData.persist();
};

/** Puts a selection back (an edit refused) */
const restoreSelection = (win: TableEditWin, selection: string | undefined) => {
  const { selected } = win.ctx.graphData.getState();
  if (selection === undefined) delete selected[TRANSITION_SELECTION];
  else selected[TRANSITION_SELECTION] = selection;
  win.ctx.graphData.persist();
};

// --- Edits: a layer's whole `transitions` array each (N1) ---

/** Writes the layer's rows, `select` the row selected after (put back when it's refused) */
export const writeRows = (
  win: TableEditWin,
  next: AnimTransitionDef[],
  label: string,
  select: number
) => {
  const { shown } = win;
  if (!shown) return;
  const path = ['layers', shown.layerIndex, 'transitions'];
  // The last row removed takes the key out
  const value = next.length ? next : undefined;
  // The selection first: the host reads the table again after the edit
  const before = win.ctx.graphData.getState().selected[TRANSITION_SELECTION];
  setSelectedIndex(win, select);
  if (win.host.edit(path, value, `${shown.layer.name}: ${label}`)) return;
  restoreSelection(win, before);
};

/** A row after the selected one (from its AnimState), else last */
export const addRow = (win: TableEditWin) => {
  if (!win.shown) return;
  const at = getSelectedIndex(win);
  const own = getOwnRows(win);
  const near = at >= 0 && at < own.length ? own[at] : undefined;
  const index = near ? at + 1 : own.length;
  const row = createTransitionRow(win.shown.layer, near);
  writeRows(win, insertTransitionRow(own, index, row), `add row ${index}`, index);
};

/** A copy of the selected row after it */
export const duplicateRow = (win: TableEditWin) => {
  const at = getSelectedIndex(win);
  const own = getOwnRows(win);
  if (at < 0 || at >= own.length) return;
  writeRows(win, insertTransitionRow(own, at + 1, own[at]), `duplicate row ${at}`, at + 1);
};

/** The selected row out, the next (else the one before) selected */
export const deleteRow = (win: TableEditWin) => {
  const at = getSelectedIndex(win);
  const own = getOwnRows(win);
  if (at < 0 || at >= own.length) return;
  const select = own.length > 1 ? Math.min(at, own.length - 2) : -1;
  writeRows(win, removeTransitionRow(own, at), `delete row ${at}`, select);
};

/** Moves the selected row a place up (-1) or down (1); false when it can't */
export const moveRow = (win: TableEditWin, by: -1 | 1) => {
  const at = getSelectedIndex(win);
  const own = getOwnRows(win);
  const to = at + by;
  if (at < 0 || at >= own.length || to < 0 || to >= own.length) return false;
  writeRows(win, moveItem(own, at, to), `move row ${at} ${by < 0 ? 'up' : 'down'}`, to);
  return true;
};

// --- The Machine view's edits ---

/** Whether the window shows the Machine view */
export const isMachine = (win: TableEditWin) => win.ctx.graphData.getState().isMachineView === true;

/** An edge drawn: a new row after the last from its AnimState, selected */
export const addEdgeRow = (win: TableEditWin, from: string, to: string) => {
  const own = getOwnRows(win);
  const index = getEdgeRowIndex(own, from);
  const label = `add row ${index} (${from === '*' ? 'Any' : from} to ${to})`;
  writeRows(win, insertTransitionRow(own, index, createEdgeRow(from, to)), label, index);
};

/** An edge's own rows out */
export const deleteEdgeRows = (win: TableEditWin, rows: number[], what: string) => {
  const label = rows.length > 1 ? `delete ${what}'s ${rows.length} rows` : `delete row ${rows[0]}`;
  writeRows(win, removeTransitionRows(getOwnRows(win), rows), label, -1);
};

/** An AnimState out with its rows (as the Graph data tab's Remove) */
export const deleteState = (win: TableEditWin, name: string) => {
  const { shown } = win;
  const index = shown?.layer.states.findIndex((state) => state.name === name) ?? -1;
  if (!shown || index < 0) return;
  const label = `${shown.layer.name}: remove ${name} and its rows`;
  setSelectedIndex(win, -1);
  if (win.host.edit(['layers', shown.layerIndex], removeState(shown.layer, index), label)) {
    win.selectedNode = null;
    if (win.host.getSelected('states') === name) win.host.select('states', null);
  }
};

/** The layer's places in `__layout` written, or taken out (null) */
export const writePlaces = (
  win: TableEditWin,
  places: Record<string, [number, number]> | null,
  label: string
) => {
  const doc = win.host.getDoc();
  const { shown } = win;
  const edit = doc && shown ? getLayoutEdit(doc, shown.layer.name, places) : null;
  return Boolean(
    shown && edit && win.host.edit(edit.path, edit.value, `${shown.layer.name}: ${label}`)
  );
};

/** The selected row's fields */
export const getRowSpecs = (getLayer: () => AnimLayerDef | null): FieldSpec[] => {
  const states = () => (getLayer()?.states ?? []).map(({ name }) => ({ label: name, value: name }));
  return [
    {
      key: 'from',
      label: TRANSITION_LABELS.from,
      hint: 'The AnimState it leaves; Any: every one but its target (a Phrase: each of its parts)',
      kind: 'select',
      isRequired: true,
      options: () => [{ label: 'Any (*)', value: '*' }, ...states()],
    },
    {
      key: 'to',
      label: TRANSITION_LABELS.to,
      hint: 'The AnimState it enters',
      kind: 'select',
      isRequired: true,
      options: states,
    },
    {
      key: 'when',
      label: TRANSITION_LABELS.when,
      hint: 'Without one it holds: a row timed by its exit phase alone',
      kind: 'condition',
    },
    {
      key: 'duration',
      label: TRANSITION_LABELS.duration,
      hint: 'Seconds the switch takes',
      kind: 'number',
      min: 0,
      step: 0.05,
      unit: 's',
    },
    {
      key: 'kind',
      label: TRANSITION_LABELS.kind,
      hint: 'CROSSFADE blends the two; INERTIALIZE and FROZEN switch at once and ease the pose shown before away',
      kind: 'select',
      default: 'CROSSFADE',
      options: () => TRANSITION_KIND_OPTIONS,
    },
    {
      key: 'priority',
      label: TRANSITION_LABELS.priority,
      hint: 'Higher rows are tried first; equal ones in the table’s order',
      kind: 'number',
      step: 1,
      default: 0,
    },
    {
      key: 'minTimeInState',
      label: TRANSITION_LABELS.minTimeInState,
      hint: 'Seconds in its AnimState before it can fire',
      kind: 'number',
      min: 0,
      step: 0.05,
      unit: 's',
      default: 0,
    },
    {
      key: 'exitPhase',
      label: TRANSITION_LABELS.exitPhase,
      hint: 'The phase its AnimState must have reached, 0-1 (1: a ONCE clip’s end; 0: none)',
      kind: 'number',
      min: 0,
      max: 1,
      default: 0,
    },
  ];
};
