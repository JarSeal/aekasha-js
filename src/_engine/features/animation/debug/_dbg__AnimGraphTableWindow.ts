// The Transition table window (p384 G8's graph view): an animated instance's graph, a layer at a
// time, its rows as the UI kit's table, read-only and live: the table's own rows in its order,
// then the Phrases' generated ones (muted, "generated"), each row's From, To, When, Kind,
// Duration, Priority, Min time and Exit phase; the rows the current AnimState tries (its own and
// the any-state ones) plain with whether each would fire now (Holds), the others muted; the row
// that fired last highlighted, flashing when another fires. One per instance, opened from its
// Animation section, closed on a scene change; refreshed every REFRESH_MS. The animation editor has
// one of its own, of the graph its sandbox runs (p383). Editing is p387's.
import { getECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { createEmptyState } from '../../../ui/components/EmptyState';
import { CMP } from '../../../ui/core/CMP';
import type { CMPHandle } from '../../../ui/core/CMPTypes';
import { createTable } from '../../../ui/data/Table';
import type { Table, TableColumn, TableTone } from '../../../ui/data/TableTypes';
import { createFlash } from '../../../ui/forms/binding/BindingScheduler';
import { createSegmentedControl } from '../../../ui/forms/RadioGroup';
import {
  getKindWindowId,
  registerDraggableWindowKind,
  toggleDraggableWindow,
} from '../../../ui/overlays/windows/DraggableWindow';
import { llog } from '../../../utils/Logger';
import { evaluateCondition } from '../graph/AnimCondition';
import {
  ANIM_TRANSITION_KIND,
  type CompiledAnimLayer,
  type CompiledAnimTransition,
} from '../graph/AnimGraphCompile';
import { LAYER_VALUE, type AnimGraphInstance } from '../graph/AnimGraphSeam';
import { getSyncMarker } from '../graph/SyncGroups';
import { formatStateName } from './_dbg__AnimationSectionView';
import styles from './AnimationSection.module.scss';

/**
 * The windows' kind.
 * @internal
 */
export const ANIM_GRAPH_TABLE_WIN_KIND = 'animGraphTableWindow';
const REFRESH_MS = 100;
const KIND_NAMES = Object.keys(ANIM_TRANSITION_KIND) as (keyof typeof ANIM_TRANSITION_KIND)[];

/**
 * A row of the table: a compiled row with its texts (made once per layer).
 * @internal
 */
export type TransitionTableRow = {
  readonly key: string;
  readonly row: CompiledAnimTransition;
  /** A Phrase's own row (numbered after the table's) */
  readonly isGenerated: boolean;
  readonly from: string;
  readonly to: string;
  readonly when: string;
  readonly kind: string;
};

/** Where a row goes: an AnimState, or a Phrase's choice (named by the Phrase) */
const formatTarget = (layer: CompiledAnimLayer, row: CompiledAnimTransition) => {
  if (row.to >= 0) return formatStateName(layer, row.to);
  const first = layer.choices[row.choice]?.candidates[0]?.to ?? -1;
  return first >= 0 ? `${layer.states[first].name} (choice)` : '(choice)';
};

/**
 * A layer's rows in their table's order (the table's own, then the Phrases'), each once: an
 * any-state row is in every AnimState's list, a row from a Phrase in each part's.
 * @internal
 */
export const getTransitionTableRows = (
  layer: CompiledAnimLayer,
  tableRowCount: number
): TransitionTableRow[] => {
  const byIndex = new Map<number, CompiledAnimTransition>();
  for (const rows of layer.rows) for (const row of rows) byIndex.set(row.index, row);
  return [...byIndex.values()]
    .sort((a, b) => a.index - b.index)
    .map((row) => {
      const isGenerated = row.index >= tableRowCount;
      const from =
        row.from < 0
          ? '*'
          : isGenerated
            ? formatStateName(layer, row.from)
            : layer.states[row.from].name;
      return {
        key: String(row.index),
        row,
        isGenerated,
        from,
        to: formatTarget(layer, row),
        when: row.condition?.source ?? '—',
        kind: KIND_NAMES[row.kind],
      };
    });
};

/**
 * A layer's live state as the table reads it: the rows its current AnimState tries, the last one
 * fired, and each tried row's state now.
 * @internal
 */
export type TransitionTableState = {
  /** The indexes of the rows the current AnimState tries */
  tried: Set<number>;
  lastRow: number;
  /** Whether a tried row would fire now ('yes', 'no', 'waits: min time', 'waits: exit phase'),
   * by its index */
  holds: Map<number, string>;
};

/**
 * Reads a layer's state into `state`: its current AnimState's rows, each evaluated on a copy of the
 * values with the layer's built-ins (`values` and `stack`, the caller's scratch).
 * @internal
 */
export const readTransitionTableState = (
  graph: AnimGraphInstance,
  layerIndex: number,
  state: TransitionTableState,
  values: Float64Array,
  stack: Float64Array
) => {
  const layer = graph.layers[layerIndex];
  const compiled = graph.graph;
  const top = layer.activeCount - 1;
  state.tried.clear();
  state.holds.clear();
  state.lastRow = layer.lastRow;
  // Attached, not evaluated yet: no AnimState
  if (top < 0) return;
  const timeInState = layer.values[LAYER_VALUE.TIME_IN_STATE];
  const phase = layer.activePhases[top];
  values.set(graph.values);
  values[compiled.timeInStateSlot] = timeInState;
  values[compiled.phaseSlot] = phase;
  values[compiled.syncMarkerSlot] = getSyncMarker(layer, compiled.syncGroups);
  const isHeld = layer.values[LAYER_VALUE.HELD] > 0;
  for (const row of layer.layer.rows[layer.activeStates[top]]) {
    state.tried.add(row.index);
    let text: string;
    if (isHeld) text = 'held';
    else if (timeInState < row.minTimeInState) text = 'waits: min time';
    else if (row.exitPhase >= 0 && phase < row.exitPhase) text = 'waits: exit phase';
    else text = !row.condition || evaluateCondition(row.condition, values, stack) ? 'yes' : 'no';
    state.holds.set(row.index, text);
  }
};

/** The layer the window shows, its table and its live state */
type TableWindow = {
  getGraph: () => AnimGraphInstance | null;
  graph: AnimGraphInstance | null;
  layerIndex: number;
  root: CMPHandle;
  /** Holds the layers' switch, made again with another graph */
  layers: CMPHandle;
  body: CMPHandle;
  table: Table<TransitionTableRow> | null;
  state: TransitionTableState;
  values: Float64Array;
  stack: Float64Array;
  /** The row last flashed as fired */
  shownLastRow: number;
};

/** A row's cells: `muted` for one its current AnimState doesn't try */
const toneOf = (win: TableWindow, row: TransitionTableRow): TableTone | null =>
  win.state.tried.has(row.row.index) ? null : 'muted';

const getColumns = (win: TableWindow): TableColumn<TransitionTableRow>[] => {
  const tone = (row: TransitionTableRow) => toneOf(win, row);
  // The last fired row: `info` on its index alone (a tone marks each cell it's on)
  const indexTone = (row: TransitionTableRow) =>
    row.row.index === win.state.lastRow ? 'info' : toneOf(win, row);
  const seconds = (value: number) => (value > 0 ? `${value} s` : '—');
  return [
    { key: 'index', label: '#', value: (r) => r.row.index, align: 'end', tone: indexTone },
    {
      key: 'from',
      label: 'From',
      value: (r) => (r.isGenerated ? `${r.from} (generated)` : r.from),
      rowHeader: true,
      tone,
    },
    { key: 'to', label: 'To', value: (r) => r.to, tone },
    { key: 'when', label: 'When', value: (r) => r.when, tone },
    { key: 'kind', label: 'Kind', value: (r) => r.kind, tone },
    { key: 'duration', label: 'Duration', value: (r) => `${r.row.duration} s`, align: 'end', tone },
    { key: 'priority', label: 'Priority', value: (r) => r.row.priority, align: 'end', tone },
    {
      key: 'minTime',
      label: 'Min time',
      value: (r) => seconds(r.row.minTimeInState),
      align: 'end',
      tone,
    },
    {
      key: 'exitPhase',
      label: 'Exit phase',
      value: (r) => (r.row.exitPhase >= 0 ? r.row.exitPhase : '—'),
      align: 'end',
      tone,
    },
    {
      key: 'holds',
      label: 'Holds',
      value: (r) => win.state.holds.get(r.row.index) ?? '—',
      headerTooltip:
        'Whether a row the current AnimState tries would fire now (the first that does)',
      tone,
    },
  ];
};

/** Builds (or builds again) the shown layer's table */
const buildTable = (win: TableWindow) => {
  win.table?.cmp.remove();
  win.table = null;
  win.body.elem.replaceChildren();
  const graph = win.graph;
  if (!graph) {
    win.body.add(createEmptyState({ title: 'No animation graph on this instance' }).cmp);
    return;
  }
  const layer = graph.layers[win.layerIndex].layer;
  const tableRowCount = graph.graph.def.layers[win.layerIndex].transitions?.length ?? 0;
  const rows = getTransitionTableRows(layer, tableRowCount);
  readTransitionTableState(graph, win.layerIndex, win.state, win.values, win.stack);
  win.shownLastRow = win.state.lastRow;
  win.table = createTable({
    caption: `Transition table: ${layer.name}`,
    columns: getColumns(win),
    rows,
    getKey: (row) => row.key,
    sticky: { header: true },
    empty: 'The layer has no rows.',
    // p387 edits a row: meanwhile its compiled form in the console
    onRowActivate: (row) => llog(`[Animation] Transition row ${row.key}:`, row.row),
    class: styles.table,
  });
  win.body.add(win.table.cmp);
};

/** Takes a graph: its layers' switch (two or more) and its table. The layer shown is kept when the
 * new graph has one of its name (the same graph started again) */
const showGraph = (win: TableWindow, graph: AnimGraphInstance | null) => {
  const shownLayer = win.graph?.layers[win.layerIndex].layer.name;
  win.graph = graph;
  const layers = graph?.layers ?? [];
  win.layerIndex = Math.max(
    0,
    layers.findIndex(({ layer }) => layer.name === shownLayer)
  );
  win.values = new Float64Array(graph?.values.length ?? 0);
  win.stack = new Float64Array(Math.max(1, graph?.graph.stackSize ?? 0));
  win.layers.removeChildren();
  if (layers.length > 1) {
    const layerSwitch = createSegmentedControl({
      label: 'Layer',
      value: String(win.layerIndex),
      options: layers.map(({ layer }, l) => ({ label: layer.name, value: String(l) })),
      onChange: (value) => {
        win.layerIndex = Number(value);
        buildTable(win);
      },
    });
    win.layers.add(layerSwitch.cmp);
  }
  buildTable(win);
};

/** Reads the layer's state and writes what changed; a new fired row flashes */
const refresh = (win: TableWindow) => {
  const graph = win.getGraph();
  if (graph !== win.graph) {
    showGraph(win, graph);
    return;
  }
  if (!graph || !win.table) return;
  readTransitionTableState(graph, win.layerIndex, win.state, win.values, win.stack);
  win.table.refresh();
  if (win.state.lastRow !== win.shownLastRow) {
    win.shownLastRow = win.state.lastRow;
    const row = win.table.cmp.elem.querySelector<HTMLElement>(
      `tr[data-key="${win.state.lastRow}"]`
    );
    if (row) createFlash(row).flash();
  }
};

/**
 * A Transition table window's content: the layers' switch, then the table, of the graph `getGraph`
 * answers, followed when it's another one.
 * @internal
 */
export const createAnimGraphTableContent = (getGraph: () => AnimGraphInstance | null) => {
  let interval = 0;
  const win: TableWindow = {
    getGraph,
    graph: null,
    layerIndex: 0,
    root: CMP({ class: styles.tableRoot, onRemoveCmp: () => window.clearInterval(interval) }),
    layers: CMP({ class: styles.tableLayers }),
    body: CMP({ class: styles.tableBody }),
    table: null,
    state: { tried: new Set(), lastRow: -1, holds: new Map() },
    values: new Float64Array(0),
    stack: new Float64Array(0),
    shownLastRow: -1,
  };
  win.root.add(win.layers);
  win.root.add(win.body);
  showGraph(win, getGraph());
  interval = window.setInterval(() => refresh(win), REFRESH_MS);
  return win.root;
};

/**
 * The window's content for `winData.entityId`'s instance (the default world's).
 * @internal
 */
export const _createAnimGraphTableWindowContent = (winData?: { [key: string]: unknown }) => {
  const entityId = Number(winData?.entityId);
  const world = getECSWorld();
  return createAnimGraphTableContent(
    () => world.getComponent(entityId, ComponentType.ANIMATION)?.graph ?? null
  );
};

/**
 * Opens an instance's Transition table window, brings it to the front, or closes it when it's on
 * top.
 * @internal
 */
export const toggleAnimGraphTableWindow = (entityId: number, title: string) => {
  toggleDraggableWindow({
    id: getKindWindowId(ANIM_GRAPH_TABLE_WIN_KIND, String(entityId)),
    kind: ANIM_GRAPH_TABLE_WIN_KIND,
    position: { x: 200, y: 140 },
    size: { w: 820, h: 420 },
    title: `Transition table: ${title}`,
    isDebugWindow: true,
    data: { entityId },
    closeOnSceneChange: true,
  });
};

/**
 * Registers the window's kind (the animation feature's debug hook).
 * @internal
 */
export const registerAnimGraphTableWindow = () => {
  registerDraggableWindowKind(ANIM_GRAPH_TABLE_WIN_KIND, {
    content: _createAnimGraphTableWindowContent,
  });
};
