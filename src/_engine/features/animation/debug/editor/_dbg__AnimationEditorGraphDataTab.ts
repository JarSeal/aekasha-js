// p387 Phase 3 (section 2), N5, N7, N8
/**
 * The animation editor's Graph data tab (`animEditorGraphData`, after Graph): an animation graph's
 * document edited in its draft (`editAsset`, one undo entry an edit, a drag one). The graph is the
 * tab's pick, else the sandbox's ("Follow"); its draft's rows; its problems (the compile's, by
 * path), each a link to its field (a row's: the Transition table window's,
 * `_dbg__AnimationEditorTableWindow.ts`); then its parts: the name, description, Facts, Vars, sync
 * groups, masks and drift (`_dbg__GraphDataValueItems.ts`), the layers
 * (`_dbg__GraphDataLayerItems.ts`), the selected layer's AnimStates
 * (`_dbg__GraphDataStateItems.ts`, its motions `_dbg__GraphDataMotionItems.ts`) and the pose
 * modifiers (`_dbg__GraphDataModifierItems.ts`), on the fields of `_dbg__GraphDataFields.ts`. A
 * rename goes through the graph (`_dbg__GraphEdit.ts`). The fields shown follow the document's
 * shape (an AnimState's motion kind, a layer's blend): the tab is built again when it changes,
 * an undo's too.
 */
import type { AnyDebuggerTabDef, DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import { getNoteItem } from '../../../../debug/_dbg__DebugWindowGrid';
import { CMP } from '../../../../ui/core/CMP';
import { createList } from '../../../../ui/data/List';
import { revealFormChild } from '../../../../ui/forms/Field';
import { getFirstFocusable } from '../../../../ui/overlays/FocusTrap';
import {
  formatAnimGraphPath,
  getAnimGraphProblems,
  type AnimGraphPath,
  type AnimGraphProblem,
} from '../../graph/AnimGraphCompile';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import type { AnimationEditorData } from './_dbg__AnimationEditorAssets';
import { editAsset, getAssetJson } from './_dbg__AnimationEditorAssetEdits';
import type { GraphDataTabState } from './_dbg__AnimationEditorStore';
import { getAssetDraftItems } from './_dbg__AssetDraftItems';
import type { JsonPath } from './_dbg__AssetDraft';
import {
  createConditionContext,
  type ConditionContext,
  type ConditionMode,
} from './_dbg__ConditionCompletions';
import { GRAPH_PATH_ATTR, type GraphDataHost } from './_dbg__GraphDataFields';
import { getGraphLayerItems, getLayerShape } from './_dbg__GraphDataLayerItems';
import { getGraphModifierItems, getModifierShape } from './_dbg__GraphDataModifierItems';
import { getGraphStateItems, getStateShape } from './_dbg__GraphDataStateItems';
import { getGraphValueItems } from './_dbg__GraphDataValueItems';
import { getEditRoot, type GraphDoc } from './_dbg__GraphEdit';
import { formatRowSelection, getRowAtPath, TRANSITION_SELECTION } from './_dbg__TransitionRows';
import styles from './AnimationEditor.module.scss';

export const ANIMATION_EDITOR_GRAPH_DATA_TAB_ID = 'animEditorGraphData';
const UI_LS_KEY = 'AEK_debugAnimEditorTabsUI';

export type AnimationEditorGraphDataCtx = {
  /** The project's data, the drafts over it */
  getData: () => AnimationEditorData;
  /** The tab's saved picks, changed in place */
  getState: () => GraphDataTabState;
  /** Saves them */
  persist: () => void;
  /** The graph the tab follows without a pick: the sandbox's */
  getFollowedGraphId: () => string | null;
  /** Tells the user: an edit that wasn't made */
  notify: (message: string, isError: boolean) => void;
  /** Refreshes the drawer */
  refresh: () => void;
  /** Builds the drawer's tabs again */
  rebuild: () => void;
  /** Opens the Transition table window at a path's layer and row, its field focused (its
   * selections made first); without it a row's problem goes to its layer's row count */
  showTableRow?: (path: AnimGraphPath) => void;
};

/** The graph the tab edits: its pick when the data has it, else the one it follows. */
export const getGraphDataTabGraphId = (ctx: AnimationEditorGraphDataCtx) => {
  const { graphId } = ctx.getState();
  const graphs = ctx.getData().animGraphs ?? {};
  if (graphId && graphs[graphId]) return graphId;
  const followed = ctx.getFollowedGraphId();
  return followed && graphs[followed] ? followed : null;
};

/** The graph's problems, the compile's (none without a graph) */
export const getGraphDataProblems = (
  ctx: AnimationEditorGraphDataCtx
): readonly AnimGraphProblem[] => {
  const id = getGraphDataTabGraphId(ctx);
  const def = id ? ctx.getData().animGraphs?.[id] : undefined;
  if (!def) return [];
  try {
    return getAnimGraphProblems(def as AnimGraphDef);
  } catch (error) {
    // A document the compile can't even walk (a draft of the wrong shape)
    return [{ path: [], message: error instanceof Error ? error.message : String(error) }];
  }
};

/**
 * What a problem's link selects for its path to be shown: the Fact, Var, sync group or mask, the
 * layer, AnimState, Phrase part, blend space point, modifier or Transition table row it's in.
 */
export const getPathSelections = (doc: GraphDoc, path: AnimGraphPath) => {
  const selected: Record<string, string> = {};
  const [top, second] = path;
  if (
    (top === 'facts' || top === 'vars' || top === 'syncGroups' || top === 'masks') &&
    typeof second === 'string'
  ) {
    selected[top] = second;
  } else if (top === 'modifiers' && typeof second === 'number') {
    selected.modifiers = String(second);
  } else if (top === 'layers' && typeof second === 'number') {
    const layer = doc.layers[second];
    if (layer) selected.layers = layer.name;
    const stateIndex = path[2] === 'states' ? path[3] : undefined;
    const state = typeof stateIndex === 'number' ? layer?.states[stateIndex] : undefined;
    if (state) selected.states = state.name;
    const row = getRowAtPath(path);
    if (row && layer) selected[TRANSITION_SELECTION] = formatRowSelection(layer.name, row.row);
    for (let i = 4; i < path.length - 1; i++) {
      const index = path[i + 1];
      if (typeof index !== 'number') continue;
      if (path[i] === 'start') selected.starts = String(index);
      else if (path[i] === 'stop') selected.stops = String(index);
      else if (path[i] === 'points') selected.points = String(index);
    }
  }
  return selected;
};

/** Whether a field's path is `path` or holds it */
const isPathPrefix = (field: string, path: string) =>
  path === field ||
  (path.startsWith(field) && (path[field.length] === '.' || path[field.length] === '['));

/**
 * The element of the nearest field to a path among the tab's: the one whose path is the longest
 * prefix of it, null for none.
 */
export const findPathElement = (root: ParentNode, path: AnimGraphPath): HTMLElement | null => {
  const text = formatAnimGraphPath(path);
  let best: HTMLElement | null = null;
  let bestLength = -1;
  for (const elem of root.querySelectorAll<HTMLElement>(`[${GRAPH_PATH_ATTR}]`)) {
    const field = elem.getAttribute(GRAPH_PATH_ATTR) ?? '';
    if (field.length > bestLength && isPathPrefix(field, text)) {
      best = elem;
      bestLength = field.length;
    }
  }
  return best;
};

/**
 * Focuses a field or list found by `findPathElement`: its folder opened, then its first rendered
 * focusable element (a field's hidden reset button, before its control, is no stop), else itself.
 */
export const focusPathField = (elem: HTMLElement) => {
  revealFormChild(elem);
  const target = getFirstFocusable(elem) ?? elem;
  target.focus();
  target.scrollIntoView?.({ block: 'nearest' });
};

/** What decides which fields the tab builds: the graph, its selections' shapes */
const getShape = (ctx: AnimationEditorGraphDataCtx, host: GraphDataHost) =>
  host.getDoc()
    ? [
        getGraphDataTabGraphId(ctx),
        getLayerShape(host),
        getStateShape(host),
        getModifierShape(host),
      ].join('/')
    : 'none';

/** The host the parts read and write the graph's document through */
export const createGraphDataHost = (ctx: AnimationEditorGraphDataCtx): GraphDataHost => {
  const contexts = new WeakMap<object, Map<string, ConditionContext>>();
  let isRebuildQueued = false;
  const getDoc = () => {
    const id = getGraphDataTabGraphId(ctx);
    return id ? (getAssetJson('animGraphs', id) as unknown as GraphDoc | null) : null;
  };
  const edit = (path: JsonPath, value: unknown, label: string, coalesceKey?: string) => {
    const id = getGraphDataTabGraphId(ctx);
    if (!id) return false;
    const error = editAsset({ type: 'animGraphs', id, path, value, label, coalesceKey });
    if (error) ctx.notify(error, true);
    return error === null;
  };
  return {
    getDoc,
    edit,
    editDoc: (next, label) => {
      const doc = getDoc();
      if (!doc) return false;
      const { path, value } = getEditRoot(doc, next);
      return edit(path, value, label);
    },
    getContext: (mode: ConditionMode, allowBool: boolean) => {
      const id = getGraphDataTabGraphId(ctx);
      // The draft overlay's entry: one object per document, so the memo holds between edits
      const def = id ? ctx.getData().animGraphs?.[id] : undefined;
      if (!def) return null;
      let byMode = contexts.get(def);
      if (!byMode) contexts.set(def, (byMode = new Map()));
      const key = `${mode}|${allowBool}`;
      let context = byMode.get(key);
      if (!context) {
        context = createConditionContext(def as AnimGraphDef, { mode, allowBool });
        byMode.set(key, context);
      }
      return context;
    },
    getSelected: (list) => ctx.getState().selected[list] ?? null,
    select: (list, key) => {
      const { selected } = ctx.getState();
      if ((selected[list] ?? null) === key) return;
      if (key === null) delete selected[list];
      else selected[list] = key;
      ctx.persist();
      // After the write in progress (a rename selects its new name before its edit lands)
      if (isRebuildQueued) return;
      isRebuildQueued = true;
      queueMicrotask(() => {
        isRebuildQueued = false;
        ctx.rebuild();
      });
    },
    notify: (message, isError) => ctx.notify(message, isError),
    showTableRow: ctx.showTableRow,
  };
};

/** The graph select and the draft's rows */
const getGraphItems = (ctx: AnimationEditorGraphDataCtx): DebuggerPaneItem[] => [
  {
    label: 'Graph',
    kind: 'select',
    searchable: true,
    options: () => {
      const followed = ctx.getFollowedGraphId();
      return [
        { label: `Follow: ${followed ?? 'the Graph tab’s (none)'}`, value: '' },
        ...Object.values(ctx.getData().animGraphs ?? {}).map(({ id, name }) => ({
          label: name ?? id,
          value: id,
        })),
      ];
    },
    get: () => ctx.getState().graphId ?? '',
    set: () => {},
    onChange: (value) => {
      const state = ctx.getState();
      state.graphId = String(value) || null;
      state.selected = {};
      ctx.persist();
      ctx.rebuild();
    },
  },
  ...getAssetDraftItems(() => {
    const id = getGraphDataTabGraphId(ctx);
    return id ? { type: 'animGraphs', id } : null;
  }),
];

/** Shows a problem's field: its selections made, the tab built again, the field opened */
const goToProblem = (
  ctx: AnimationEditorGraphDataCtx,
  host: GraphDataHost,
  problem: AnimGraphProblem,
  root: HTMLElement
) => {
  const doc = host.getDoc();
  if (!doc) return;
  Object.assign(ctx.getState().selected, getPathSelections(doc, problem.path));
  ctx.persist();
  ctx.rebuild();
  // A row's: the Transition table window's
  if (getRowAtPath(problem.path) && ctx.showTableRow) {
    ctx.showTableRow(problem.path);
    return;
  }
  const elem = findPathElement(root.ownerDocument, problem.path);
  if (elem) focusPathField(elem);
};

/** The problems folder: a list, each row a link to its field */
const getProblemItems = (
  ctx: AnimationEditorGraphDataCtx,
  host: GraphDataHost
): DebuggerPaneItem[] => [
  {
    type: 'custom',
    build: (container) => {
      const box = CMP({ class: styles.sockets });
      type Row = { key: string; problem: AnimGraphProblem };
      const getRows = (): Row[] =>
        getGraphDataProblems(ctx).map((problem, i) => ({ key: String(i), problem }));
      const list = createList<Row>({
        items: getRows,
        getKey: ({ key }) => key,
        title: ({ problem }) => problem.message,
        description: ({ problem }) =>
          problem.path.length ? formatAnimGraphPath(problem.path) : 'the graph',
        label: 'Problems',
        selection: 'single',
        onActivate: ({ problem }) => goToProblem(ctx, host, problem, box.elem),
        empty: 'None: the graph compiles.',
      });
      box.add(list.cmp);
      container.add(box);
      return () => list.refresh();
    },
  },
];

/** The Graph data tab's definition, its rows read from the context at each refresh. */
export const getGraphDataTab = (ctx: AnimationEditorGraphDataCtx): AnyDebuggerTabDef => {
  let host: GraphDataHost | null = null;
  let shape = '';
  return {
    id: ANIMATION_EDITOR_GRAPH_DATA_TAB_ID,
    title: 'Graph data',
    icon: 'fileCode',
    uiLsKey: UI_LS_KEY,
    // An undo or a discard may change what fields there are
    onRefresh: () => {
      if (host && getShape(ctx, host) !== shape) ctx.rebuild();
    },
    content: () => {
      const built = (host = createGraphDataHost(ctx));
      shape = getShape(ctx, built);
      if (!built.getDoc()) {
        return [
          {
            pane: true,
            content: [
              ...getGraphItems(ctx),
              getNoteItem('Pick a graph, or run one in the Graph tab.'),
            ],
          },
        ];
      }
      const count = getGraphDataProblems(ctx).length;
      return [
        {
          pane: true,
          content: [
            ...getGraphItems(ctx),
            {
              type: 'folder',
              title: count ? `Problems (${count})` : 'Problems',
              content: getProblemItems(ctx, built),
            },
            ...getGraphValueItems(built),
            { type: 'folder', title: 'Layers', content: getGraphLayerItems(built) },
            { type: 'folder', title: 'AnimStates', content: getGraphStateItems(built) },
            { type: 'folder', title: 'Pose modifiers', content: getGraphModifierItems(built) },
          ],
        },
      ];
    },
  };
};
