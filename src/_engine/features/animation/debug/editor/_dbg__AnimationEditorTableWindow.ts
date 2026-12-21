// p387 Phase 3 (section 3), Phase 4 (section 2), N1, N7, N8, N13
/**
 * The animation editor's Transition table window (`animationEditorGraphTable`, kept over the
 * view, closed with it): the Graph data tab's graph (its pick, else the sandbox's) edited in its
 * draft, a layer at a time (the Graph data tab's selected layer: the switch picks it there too).
 * The table is the entity windows' (`../_dbg__AnimGraphTableWindow.ts`' rows and columns) over the
 * draft's rows, in their order, then a compiling draft's Phrases' generated rows, read-only. Its
 * live columns (the rows the current AnimState tries, Holds, the last fired) show while the
 * sandbox runs that draft (the running graph's definition is the draft overlay's entry, so the
 * compiled rows' indices are the definition's); else a line says why not. A row's problems mark
 * its `#` cell. A toolbar (Add, Duplicate, Delete, Move up, Move down) and Alt + ArrowUp /
 * ArrowDown on a row edit the layer's whole `transitions` array (N1: one undo entry each); the
 * selected row's fields (from, to, `when` in the condition field, duration, kind, priority, min
 * time, exit phase) are a pane beside the table, on the Graph data tab's fields
 * (`_dbg__GraphDataFields.ts`), each edit one entry. The selection is the Graph data tab's state
 * (`selected.transitions`, `_dbg__TransitionRows.ts`), so a problem's link there opens the window
 * at its row (`showEditorGraphTableRow`). A Table / Machine switch (saved, `isMachineView`) shows
 * the layer as a node graph in the table's place (`_dbg__AnimationEditorMachineView.ts`): an edge
 * selects one of its rows (the pane then has a Row select over the edge's), a node its AnimState
 * (a note in the pane); its edits (an edge drawn, an edge's or an AnimState's Delete, a node moved,
 * "Lay out again") are this window's, one entry each.
 */
import { getNoteItem } from '../../../../debug/_dbg__DebugWindowGrid';
import {
  _buildDebuggerPane,
  type BuiltDebuggerPane,
} from '../../../../debug/_dbg__DebuggerPaneBuilder';
import type { DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import { createButton, type Button } from '../../../../ui/components/Button';
import { createButtonGroup } from '../../../../ui/components/ButtonGroup';
import { createEmptyState } from '../../../../ui/components/EmptyState';
import { CMP } from '../../../../ui/core/CMP';
import type { CMPHandle } from '../../../../ui/core/CMPTypes';
import { createTable } from '../../../../ui/data/Table';
import type { Table } from '../../../../ui/data/TableTypes';
import { createFlash } from '../../../../ui/forms/binding/BindingScheduler';
import { createSegmentedControl } from '../../../../ui/forms/RadioGroup';
import { swallowNextKeyUp } from '../../../../ui/overlays/OverlayStack';
import {
  bringDraggableWindowToFront,
  closeDraggableWindow,
  getDraggableWindow,
  openDraggableWindow,
  registerDraggableWindow,
  toggleDraggableWindow,
} from '../../../../ui/overlays/windows/DraggableWindow';
import type { OpenDraggableWindowProps } from '../../../../ui/overlays/windows/DraggableWindowTypes';
import {
  compileAnimGraph,
  getAnimGraphProblems,
  type AnimGraphPath,
  type AnimGraphProblem,
} from '../../graph/AnimGraphCompile';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import {
  getTransitionTableColumns,
  getTransitionTableRows,
  readTransitionTableState,
  type TransitionTableRow,
  type TransitionTableState,
} from '../_dbg__AnimGraphTableWindow';
import sectionStyles from '../AnimationSection.module.scss';
import type { SandboxInstance } from './_dbg__AnimationEditorGraphState';
import {
  createGraphDataHost,
  findPathElement,
  focusPathField,
  getGraphDataTabGraphId,
  type AnimationEditorGraphDataCtx,
} from './_dbg__AnimationEditorGraphDataTab';
import { getSpecItems, type GraphDataHost } from './_dbg__GraphDataFields';
import { getSelectedLayer } from './_dbg__GraphDataLayerItems';
import {
  createMachineView,
  type MachineSelection,
  type MachineView,
} from './_dbg__AnimationEditorMachineView';
import {
  addEdgeRow,
  addRow,
  deleteEdgeRows,
  deleteRow,
  deleteState,
  duplicateRow,
  getOwnRows,
  getRowSpecs,
  getSelectedIndex,
  isMachine,
  moveRow,
  setSelectedIndex,
  writePlaces,
  type Shown,
  type TableEditWin,
} from './_dbg__AnimationEditorTableEdits';
import type { GraphDoc } from './_dbg__GraphEdit';
import { getRowProblems, toTransitionTableRow } from './_dbg__TransitionRows';
import styles from './AnimationEditor.module.scss';

const TABLE_WINDOW_ID = 'animationEditorGraphTable';
const UI_LS_KEY = 'AEK_debugAnimEditorTabsUI';
const REFRESH_MS = 100;

/** What the window reads and edits through. */
export type AnimationEditorTableCtx = {
  /** The Graph data tab's: the graph, the project's data with the drafts, the selections */
  graphData: AnimationEditorGraphDataCtx;
  /** The sandbox's running graph, null while none runs */
  getInstance: () => SandboxInstance | null;
  /** Why the running graph isn't the graph shown, its draft as edited ("the Graph tab runs it as it
   * was before the last edits: …"); without it, another graph or an older one */
  describeNotLive?: (graphId: string) => string;
};

/** The mounted content, for a problem's link */
let mounted: { showRow: (path: AnimGraphPath) => void } | null = null;

/** The draft's compiled graph when it compiles (the compile's cache), else null */
const getCompiled = (def: AnimGraphDef) =>
  getAnimGraphProblems(def).length ? null : compileAnimGraph(def);

/** The table's rows: the definition's, then the generated ones of a draft that compiles */
const getRows = (def: AnimGraphDef, layerIndex: number): TransitionTableRow[] => {
  const own = (def.layers[layerIndex].transitions ?? []).map(toTransitionTableRow);
  const compiled = getCompiled(def)?.layers[layerIndex];
  const generated = compiled
    ? getTransitionTableRows(compiled, own.length).filter(({ isGenerated }) => isGenerated)
    : [];
  return [...own, ...generated];
};

/** The toolbar's buttons, each with the reason it's off that it shows (to write only a change) */
type Tools = { buttons: Record<'add' | 'duplicate' | 'remove' | 'up' | 'down', Button> };

/** A window's content and what it shows */
type TableWin = TableEditWin & {
  ctx: AnimationEditorTableCtx;
  root: CMPHandle;
  layersBox: CMPHandle;
  status: CMPHandle;
  tableBox: CMPHandle;
  paneBox: CMPHandle;
  /** The Machine view, in the table's place while it's on */
  machine: MachineView;
  /** Its "Lay out again" button, shown with it */
  layOut: Button;
  tools: Tools | null;
  reasons: Map<Button, string | null>;
  shownDef: AnimGraphDef | null;
  /** The graph and layer the table is built for (null: built at the first sync) */
  shownLayerKey: string | null;
  rows: TransitionTableRow[];
  /** The draft's problems, and by row of the layer shown */
  allProblems: readonly AnimGraphProblem[];
  problems: Map<number, AnimGraphProblem[]>;
  table: Table<TransitionTableRow> | null;
  pane: BuiltDebuggerPane | null;
  paneKey: string | null;
  layersKey: string | null;
  statusText: string;
  live: TransitionTableState;
  isLive: boolean;
  values: Float64Array;
  stack: Float64Array;
  shownLastRow: number;
};

const getShown = (win: TableWin): Shown | null => {
  const id = getGraphDataTabGraphId(win.ctx.graphData);
  const graphs = win.ctx.graphData.getData().animGraphs;
  const def = id ? (graphs?.[id] as AnimGraphDef | undefined) : undefined;
  const found = def && getSelectedLayer(win.host);
  return id && def && found && def.layers[found.index]
    ? { id, def, layerIndex: found.index, layer: def.layers[found.index] }
    : null;
};

/** The selection the graph reports: a row, an AnimState or none */
const onMachineSelect = (win: TableWin, selection: MachineSelection) => {
  if (selection && 'node' in selection) {
    setSelectedIndex(win, -1);
    win.selectedNode = selection.node;
  } else {
    win.selectedNode = null;
    setSelectedIndex(win, selection ? selection.row : -1);
  }
  refreshTable(win);
  syncPane(win);
  syncTools(win);
};

/** Enter on an edge: its row selected and its When focused */
const activateRow = (win: TableWin, row: number) => {
  if (!win.shown) return;
  setSelectedIndex(win, row);
  syncPane(win);
  syncTools(win);
  const path = ['layers', win.shown.layerIndex, 'transitions', row, 'when'];
  const elem = findPathElement(win.paneBox.elem, path);
  if (elem) focusPathField(elem);
};

const createMachine = (win: TableWin) =>
  createMachineView({
    onSelect: (selection) => onMachineSelect(win, selection),
    addRow: (from, to) => addEdgeRow(win, from, to),
    deleteRows: (rows, what) => deleteEdgeRows(win, rows, what),
    deleteState: (name) => deleteState(win, name),
    writePlaces: (places, label) => writePlaces(win, places, label),
    activateRow: (row) => activateRow(win, row),
    activateNode: (name) => win.host.select('states', name),
    notify: (message, isError) => win.host.notify(message, isError),
  });

// --- The toolbar, the layer's switch, the table and the pane ---

const createTools = (win: TableWin, box: CMPHandle): Tools => {
  const tool = (label: string, onClick: () => void) =>
    createButton({ label, size: 'sm', variant: 'ghost', focusableWhenDisabled: true, onClick });
  const buttons = {
    add: tool('Add', () => addRow(win)),
    duplicate: tool('Duplicate', () => duplicateRow(win)),
    remove: tool('Delete', () => deleteRow(win)),
    up: tool('Move up', () => moveRow(win, -1)),
    down: tool('Move down', () => moveRow(win, 1)),
  };
  box.add(createButtonGroup({ label: 'Rows', toolbar: true, buttons: Object.values(buttons) }).cmp);
  return { buttons };
};

/** Each button on or off, with why */
const syncTools = (win: TableWin) => {
  if (!win.tools) return;
  const set = (button: Button, reason: string | null) => {
    if (win.reasons.has(button) && win.reasons.get(button) === reason) return;
    win.reasons.set(button, reason);
    button.setDisabled(reason !== null, reason ?? undefined);
  };
  const { buttons } = win.tools;
  const at = getSelectedIndex(win);
  const count = getOwnRows(win).length;
  const none = !win.shown
    ? 'No graph'
    : at < 0
      ? 'Select a row first'
      : at >= count
        ? 'A Phrase’s row: its Phrase’s fields make it'
        : null;
  set(buttons.add, win.shown ? null : 'No graph');
  set(buttons.duplicate, none);
  set(buttons.remove, none);
  set(buttons.up, none ?? (at === 0 ? 'It’s the first row' : null));
  set(buttons.down, none ?? (at === count - 1 ? 'It’s the last row' : null));
};

/** The layers' switch (two or more): the Graph data tab's selected layer */
const syncLayers = (win: TableWin) => {
  const names = win.shown ? win.shown.def.layers.map(({ name }) => name) : [];
  const key = names.join('\n');
  if (key === win.layersKey) return;
  win.layersKey = key;
  win.layersBox.removeChildren();
  if (names.length < 2) return;
  const layerSwitch = createSegmentedControl({
    label: 'Layer',
    get: () => String(win.shown?.layerIndex ?? 0),
    set: () => {},
    options: names.map((name, i) => ({ label: name, value: String(i) })),
    onChange: (value) => {
      const name = names[Number(value)];
      if (name !== undefined) win.host.select('layers', name);
      sync(win);
    },
  });
  win.layersBox.add(layerSwitch.cmp);
};

/** The Table / Machine switch, saved with the Graph data tab's state */
const createViewSwitch = (win: TableWin) =>
  createSegmentedControl({
    label: 'View',
    get: () => (isMachine(win) ? 'MACHINE' : 'TABLE'),
    set: () => {},
    options: [
      { label: 'Table', value: 'TABLE' },
      { label: 'Machine', value: 'MACHINE' },
    ],
    onChange: (value) => {
      const state = win.ctx.graphData.getState();
      if (value === 'MACHINE') state.isMachineView = true;
      else delete state.isMachineView;
      // A node's selection is the Machine view's alone
      win.selectedNode = null;
      win.ctx.graphData.persist();
      sync(win);
      syncPane(win);
    },
  }).cmp;

const buildTable = (win: TableWin) => {
  win.table?.cmp.remove();
  win.table = null;
  win.tableBox.elem.replaceChildren();
  const { shown } = win;
  if (!shown) {
    const title = 'No graph: pick one in the Graph data tab, or run one in the Graph tab';
    win.tableBox.add(createEmptyState({ title }).cmp);
    return;
  }
  const selected = getSelectedIndex(win);
  win.table = createTable({
    caption: `Transition table: ${shown.id} · ${shown.layer.name}`,
    columns: getTransitionTableColumns({
      getState: () => (win.isLive ? win.live : null),
      getProblemCount: (row) => (row.isGenerated ? 0 : win.problems.get(row.index)?.length ?? 0),
    }),
    rows: () => win.rows,
    getKey: (row) => row.key,
    sticky: { header: true },
    selection: 'single',
    selected: selected >= 0 ? [String(selected)] : [],
    onSelectionChange: ([key]) => {
      setSelectedIndex(win, key === undefined ? -1 : Number(key));
      syncPane(win);
      syncTools(win);
    },
    empty: 'The layer has no rows: Add makes one.',
    class: sectionStyles.table,
  });
  win.tableBox.add(win.table.cmp);
};

/** The pane's items: the selected row's fields and problems, or a note */
const getPaneItems = (win: TableWin): DebuggerPaneItem[] => {
  const at = getSelectedIndex(win);
  const { shown, host } = win;
  if (shown && win.selectedNode !== null && isMachine(win)) return getNodePaneItems(win);
  if (!shown || at < 0) {
    const what = isMachine(win) ? 'an edge or an AnimState' : 'a row';
    return [getNoteItem(`Select ${what}: its fields show here.`)];
  }
  const edgeItems = isMachine(win) ? getEdgeRowItems(win) : [];
  if (at >= getOwnRows(win).length) {
    return [
      ...edgeItems,
      getNoteItem(
        `Row ${at} is made from a Phrase (${win.rows[at].from}): its stops, loop and Then are ` +
          'the Graph data tab’s AnimStates folder’s.'
      ),
    ];
  }
  const { layerIndex } = shown;
  const getPath = () =>
    getSelectedIndex(win) === at && at < getOwnRows(win).length
      ? ['layers', layerIndex, 'transitions', at]
      : null;
  const what = () => `${win.shown?.layer.name ?? ''} row ${at}`;
  const specs = getRowSpecs(() => win.shown?.layer ?? null);
  return [
    ...edgeItems,
    ...getSpecItems(host, getPath, specs, what),
    getNoteItem(() =>
      (win.problems.get(getSelectedIndex(win)) ?? [])
        .map(({ message }) => `Problem: ${message}`)
        .join('\n')
    ),
  ];
};

/** A row's text in the edge's Row select: its index, its condition cut to fit */
const formatEdgeRow = (row: TransitionTableRow | undefined, index: number) => {
  const when = row?.when ?? '';
  const cut = when.length > 48 ? `${when.slice(0, 47)}…` : when;
  return `${index}${row?.isGenerated ? ' (generated)' : ''}: ${cut}`;
};

/** An edge's rows (the selected row's, in the Machine view): which one the fields edit */
const getEdgeRowItems = (win: TableWin): DebuggerPaneItem[] => {
  const rows = win.machine.getEdgeRows(getSelectedIndex(win));
  if (rows.length < 2) return [];
  return [
    {
      label: 'Row',
      hint: `The edge's ${rows.length} rows, tried in the table's order: the fields below are this one's`,
      kind: 'select',
      options: () =>
        rows.map((index) => ({
          label: formatEdgeRow(win.rows[index], index),
          value: String(index),
        })),
      get: () => String(getSelectedIndex(win)),
      set: () => {},
      onChange: (value) => {
        setSelectedIndex(win, Number(value));
        refreshTable(win);
        syncPane(win);
        syncTools(win);
      },
    },
  ];
};

/** A node selected in the Machine view: what it has and what the keys do */
const getNodePaneItems = (win: TableWin): DebuggerPaneItem[] => {
  const name = win.selectedNode ?? '';
  const links = win.machine.getLinks(name);
  const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
  const has = links ? `${count(links.exits, 'row')} out, ${links.entries} in` : 'not in the layer';
  return [
    getNoteItem(
      `${name}: ${has}. Its fields are the Graph data tab’s AnimStates’ (Enter, or the button). ` +
        'C, the arrow keys and Enter (or a drag from its port): a new row from it. Alt and the ' +
        'arrow keys (or a drag): move it. Delete: remove it with its rows.'
    ),
    {
      type: 'button',
      title: 'Pick it in the Graph data tab',
      onClick: () => win.host.select('states', name),
    },
  ];
};

/** Builds the pane again when the row it's for changed, else refreshes it on a new document */
const syncPane = (win: TableWin, isNewDoc = false) => {
  const at = getSelectedIndex(win);
  const { shown } = win;
  const isOwn = at < getOwnRows(win).length;
  const edge = isMachine(win) ? win.machine.getEdgeRows(at).join() : '';
  const key = shown
    ? `${shown.id}|${shown.layerIndex}|${at}|${isOwn}|${win.selectedNode ?? ''}|${edge}`
    : 'none';
  if (key !== win.paneKey) {
    win.paneKey = key;
    win.pane?.cmp.remove();
    win.pane = _buildDebuggerPane(
      { id: TABLE_WINDOW_ID, uiLsKey: UI_LS_KEY },
      { pane: true, content: getPaneItems(win) }
    );
    win.paneBox.add(win.pane.cmp);
  } else if (isNewDoc) win.pane?.refresh();
};

/** Reads the running graph's state when it runs the draft shown; the status says which */
const readLive = (win: TableWin) => {
  const graph = win.ctx.getInstance()?.data.graph ?? null;
  const { shown } = win;
  win.isLive = Boolean(shown && graph && graph.graph.def === shown.def);
  const text = !shown
    ? ''
    : !graph
      ? 'Not live: no graph runs in the Graph tab.'
      : win.isLive
        ? 'Live: the Graph tab runs this draft.'
        : `Not live: ${win.ctx.describeNotLive?.(shown.id) ?? 'the Graph tab runs another graph, or this one before its last edits'}.`;
  if (text !== win.statusText) {
    win.statusText = text;
    win.status.updateText(text);
  }
  if (!win.isLive || !graph || !shown) {
    if (isMachine(win)) win.machine.syncLive(null, null);
    return;
  }
  if (win.values.length !== graph.values.length) win.values = new Float64Array(graph.values.length);
  if (win.stack.length < graph.graph.stackSize) win.stack = new Float64Array(graph.graph.stackSize);
  readTransitionTableState(graph, shown.layerIndex, win.live, win.values, win.stack);
  if (isMachine(win)) win.machine.syncLive(graph.layers[shown.layerIndex] ?? null, win.live);
};

/** The Table / Machine switch's boxes, the Machine view's graph and its button */
const syncMachine = (win: TableWin) => {
  const isOn = isMachine(win);
  win.tableBox.elem.toggleAttribute('hidden', isOn);
  win.machine.cmp.elem.toggleAttribute('hidden', !isOn);
  win.layOut.cmp.elem.toggleAttribute('hidden', !isOn);
  const { shown } = win;
  if (!isOn || !shown) {
    // Made again when it's shown: it fits the layer then
    win.machine.sync(null);
    return;
  }
  const compiled = getCompiled(shown.def)?.layers[shown.layerIndex] ?? null;
  win.machine.sync({
    id: shown.id,
    doc: shown.def as GraphDoc,
    layerIndex: shown.layerIndex,
    compiled,
    problems: win.allProblems,
  });
  const at = getSelectedIndex(win);
  win.machine.showSelection(
    win.selectedNode !== null ? { node: win.selectedNode } : at >= 0 ? { row: at } : null
  );
  const reason = win.machine.hasPlaces() ? null : 'Its places are the layout’s already';
  if (!win.reasons.has(win.layOut) || win.reasons.get(win.layOut) !== reason) {
    win.reasons.set(win.layOut, reason);
    win.layOut.setDisabled(reason !== null, reason ?? undefined);
  }
};

/** The table's live part: its selection, its cells, a newly fired row flashed */
const refreshTable = (win: TableWin) => {
  const { table } = win;
  if (!table) return;
  table.refresh();
  const at = getSelectedIndex(win);
  const keys = at >= 0 ? [String(at)] : [];
  if (table.getSelected().join() !== keys.join()) table.setSelected(keys);
  const lastRow = win.isLive ? win.live.lastRow : -1;
  if (lastRow === win.shownLastRow) return;
  win.shownLastRow = lastRow;
  const tr = table.cmp.elem.querySelector<HTMLElement>(`tr[data-key="${lastRow}"]`);
  if (tr && lastRow >= 0) createFlash(tr).flash();
};

/** Reads the graph, the layer and the live state; writes what changed */
const sync = (win: TableWin) => {
  const shown = (win.shown = getShown(win));
  const layerKey = shown ? `${shown.id}|${shown.layerIndex}` : '';
  const isNewDoc = shown?.def !== win.shownDef;
  if (isNewDoc || layerKey !== win.shownLayerKey) {
    win.shownDef = shown?.def ?? null;
    win.rows = shown ? getRows(shown.def, shown.layerIndex) : [];
    win.allProblems = shown ? getAnimGraphProblems(shown.def) : [];
    win.problems = shown ? getRowProblems(win.allProblems, shown.layerIndex) : new Map();
  }
  syncLayers(win);
  if (layerKey !== win.shownLayerKey) {
    win.shownLayerKey = layerKey;
    win.selectedNode = null;
    buildTable(win);
  }
  if (win.selectedNode !== null && !shown?.layer.states.some((s) => s.name === win.selectedNode)) {
    win.selectedNode = null;
  }
  syncMachine(win);
  readLive(win);
  refreshTable(win);
  syncTools(win);
  syncPane(win, isNewDoc);
};

/** Alt + ArrowUp / ArrowDown on a row moves it, the focus with it */
const onTableKeyDown = (win: TableWin, e: KeyboardEvent) => {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
  const key = win.table?.getKeyAt(e.target as Element);
  if (key === null || key === undefined) return;
  const cell = (e.target as Element).closest('td, th');
  const column = cell?.parentElement ? [...cell.parentElement.children].indexOf(cell) : 0;
  e.preventDefault();
  e.stopPropagation();
  swallowNextKeyUp(e.key);
  setSelectedIndex(win, Number(key));
  if (!moveRow(win, e.key === 'ArrowUp' ? -1 : 1)) return;
  const tr = win.table?.cmp.elem.querySelector(`tr[data-key="${getSelectedIndex(win)}"]`);
  (tr?.children[Math.max(0, column)] as HTMLElement | undefined)?.focus();
};

/** Shows a row (a problem's path) and focuses its field: its selections already made */
const showRow = (win: TableWin, path: AnimGraphPath) => {
  sync(win);
  const at = getSelectedIndex(win);
  if (at >= 0) win.table?.scrollToKey(String(at));
  const elem = path.length > 4 ? findPathElement(win.paneBox.elem, path) : null;
  if (elem) focusPathField(elem);
};

/** The Graph data tab's host, the table read again right after each of its edits */
const createTableHost = (ctx: AnimationEditorTableCtx, sync: () => void): GraphDataHost => {
  const host = createGraphDataHost(ctx.graphData);
  return {
    ...host,
    edit: (...args) => {
      const isDone = host.edit(...args);
      if (isDone) sync();
      return isDone;
    },
    editDoc: (next, label) => {
      const isDone = host.editDoc(next, label);
      if (isDone) sync();
      return isDone;
    },
  };
};

/**
 * The window's content (see the file comment), stopped when its CMP is removed.
 * @param ctx what it reads and edits through
 */
export const createEditorTableContent = (ctx: AnimationEditorTableCtx): CMPHandle => {
  let interval = 0;
  const onKeyDown = (e: KeyboardEvent) => onTableKeyDown(win, e);
  const api = { showRow: (path: AnimGraphPath) => showRow(win, path) };
  const root = CMP({
    class: [sectionStyles.tableRoot, styles.graphTable],
    onRemoveCmp: () => {
      window.clearInterval(interval);
      win.tableBox.elem.removeEventListener('keydown', onKeyDown, true);
      win.table?.cmp.remove();
      win.pane?.cmp.remove();
      win.machine.cmp.remove();
      win.layOut.cmp.remove();
      if (mounted === api) mounted = null;
    },
  });
  const head = root.add(CMP({ class: styles.graphTableHead }));
  const body = root.add(CMP({ class: styles.graphTableBody }));
  const win: TableWin = {
    ctx,
    host: createTableHost(ctx, () => sync(win)),
    root,
    layersBox: head.add(CMP({ class: styles.graphTableLayers })),
    status: CMP({ tag: 'p', class: styles.graphTableStatus, text: '' }),
    tableBox: body.add(CMP({ class: [sectionStyles.tableBody, styles.graphTableRows] })),
    // The Machine view and the pane after it: made right below, once `win` exists
    machine: null as unknown as MachineView,
    paneBox: null as unknown as CMPHandle,
    layOut: createButton({
      label: 'Lay out again',
      size: 'sm',
      variant: 'ghost',
      focusableWhenDisabled: true,
      onClick: () => writePlaces(win, null, 'lay out again'),
    }),
    selectedNode: null,
    tools: null,
    reasons: new Map(),
    shown: null,
    shownDef: null,
    shownLayerKey: null,
    rows: [],
    allProblems: [],
    problems: new Map(),
    table: null,
    pane: null,
    paneKey: null,
    layersKey: null,
    statusText: '',
    live: { tried: new Set(), lastRow: -1, holds: new Map() },
    isLive: false,
    values: new Float64Array(0),
    stack: new Float64Array(1),
    shownLastRow: -1,
  };
  win.machine = createMachine(win);
  body.add(win.machine.cmp);
  win.paneBox = body.add(CMP({ class: styles.graphTablePane }));
  head.add(createViewSwitch(win));
  win.tools = createTools(win, head.add(CMP({ class: styles.graphTableTools })));
  head.add(win.layOut.cmp);
  head.add(win.status);
  win.tableBox.elem.addEventListener('keydown', onKeyDown, true);
  mounted = api;
  sync(win);
  interval = window.setInterval(() => {
    // Nothing is read while the window is collapsed or the view left
    if (root.elem.offsetParent !== null) sync(win);
  }, REFRESH_MS);
  return root;
};

const WINDOW_PROPS: OpenDraggableWindowProps = {
  id: TABLE_WINDOW_ID,
  title: 'Transition table: the animation editor',
  // Over the stage's top left; wide enough for the table and its row's fields, and tall enough
  // for the Machine view to show a wrapped column of six nodes whole at its start's zoom (the
  // toolkit graph's base layer: at 360 high, two rows of it showed)
  position: { x: 16, y: 66 },
  size: { w: 920, h: 480 },
  isDebugWindow: true,
};

/** Opens the editor's Transition table, brings it to the front, or closes it when it's on top. */
export const toggleEditorGraphTable = () => toggleDraggableWindow(WINDOW_PROPS);

/** Closes it with the view. */
export const closeEditorGraphTable = () => closeDraggableWindow(TABLE_WINDOW_ID);

/**
 * Opens it (or brings it to the front) at a row, its field focused: a problem's link. The
 * selections (`getPathSelections`) are made first.
 */
export const showEditorGraphTableRow = (path: AnimGraphPath) => {
  if (getDraggableWindow(TABLE_WINDOW_ID)?.isOpen) bringDraggableWindowToFront(TABLE_WINDOW_ID);
  else openDraggableWindow({ ...WINDOW_PROPS, focusFirstElement: false });
  mounted?.showRow(path);
};

/** Registers the editor's Transition table window. */
export const registerEditorGraphTable = (ctx: AnimationEditorTableCtx) =>
  registerDraggableWindow(TABLE_WINDOW_ID, {
    content: () => createEditorTableContent(ctx),
    keepInViews: true,
  });
