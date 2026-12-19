// p383 Phase 5 (sections 1-3); p387 Phase 1 section 3 (the New… buttons), Phase 3 section 5 (an
// older graph running)
/**
 * The animation editor's Graph tab: the model on an animation graph of the project's in its clip's
 * place (`_dbg__AnimationEditorSandbox.ts`; its status says when the graph running is an older one
 * than its draft, and why), the graph and its clip sets in priority order, each change starting
 * the graph again, the body it runs on (`_dbg__AnimationEditorBodyItems.ts`), and
 * the Facts the game sets with the graph's state (`_dbg__AnimationEditorGraphState.ts`); and
 * "New graph…" and "New clip set…", whose new file the model's setup takes.
 */
import { getNoteItem } from '../../../../debug/_dbg__DebugWindowGrid';
import type { AnyDebuggerTabDef, DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import { CMP } from '../../../../ui/core/CMP';
import { getSvgIcon } from '../../../../ui/core/icons/SvgIcon';
import { createList } from '../../../../ui/data/List';
import { createListReorder } from '../../../../ui/data/Reorder';
import type { AnimationEditorData } from './_dbg__AnimationEditorAssets';
import { type AnimationEditorBodyCtx, getBodyFolder } from './_dbg__AnimationEditorBodyItems';
import {
  type AnimationEditorGraphStateCtx,
  createGraphStatePanel,
} from './_dbg__AnimationEditorGraphState';
import type { EditorSandbox } from './_dbg__AnimationEditorSandbox';
import { isSameSetup, type SandboxSetup } from './_dbg__SandboxData';
import styles from './AnimationEditor.module.scss';

export const ANIMATION_EDITOR_GRAPH_TAB_ID = 'animEditorGraph';
const UI_LS_KEY = 'AEK_debugAnimEditorTabsUI';

export type AnimationEditorGraphCtx = {
  sandbox: Pick<
    EditorSandbox,
    | 'isActive'
    | 'isRunning'
    | 'isHeld'
    | 'isLoading'
    | 'getSetup'
    | 'getDefault'
    | 'getAddableClipSets'
    | 'getProblem'
    | 'getWarnings'
    | 'getStaleReason'
    | 'getCarryNote'
  >;
  getData: () => Pick<AnimationEditorData, 'animGraphs' | 'clipSets'>;
  /** Runs the model's graph, or shows its clip again (saved). */
  setOn: (isOn: boolean) => void;
  /** Changes the model's graph or clip sets (null: its default ones), saved, and starts a running
   * graph again. */
  setSetup: (changes: Partial<SandboxSetup> | null) => void;
  /** The body it runs on. */
  body: AnimationEditorBodyCtx;
  /** The Facts the game sets, and the graph's state. */
  state: AnimationEditorGraphStateCtx;
  /** Opens the graph's or the clip set's Create dialog; the model's setup takes the new file. */
  create: { graph: () => void; clipSet: () => void };
};

/** What the sandbox does, or why it can't */
const getStatus = ({ sandbox }: AnimationEditorGraphCtx) => {
  const setup = sandbox.getSetup();
  if (!setup)
    return 'No graph for this model: no character has it and no character’s clip sets fit.';
  if (!setup.graph) return 'Pick a graph.';
  const problem = sandbox.getProblem();
  if (!sandbox.isActive()) return `Off: the model shows its clip. Ready to run ${setup.graph}.`;
  if (sandbox.isLoading()) return `Loading ${setup.graph}’s clips…`;
  if (problem) return `${setup.graph} doesn’t run: ${problem}`;
  // p387 Phase 3 (section 5)
  const stale = sandbox.getStaleReason();
  const graph = stale ? `${setup.graph} as it was before the last edits` : setup.graph;
  const why = stale ? ` Its draft doesn’t run: ${stale.replace(/\.$/, '')}.` : '';
  const note = sandbox.getCarryNote();
  const carried = note && !stale ? ` The last edit started ${note}.` : '';
  if (sandbox.isHeld()) return `${graph}, held where the instance was until it plays.${why}`;
  return sandbox.isRunning() ? `Runs ${graph}.${why}${carried}` : 'Starting…';
};

const getSetupItems = (ctx: AnimationEditorGraphCtx): DebuggerPaneItem[] => {
  const { sandbox } = ctx;
  return [
    {
      label: 'Status',
      readonly: true,
      multiline: true,
      rows: 3,
      get: () => getStatus(ctx),
    },
    {
      label: 'Warnings',
      hint: 'Clips whose metadata two of the clip sets give differently (the first set’s is used), and markers that make no map of a sync group',
      readonly: true,
      multiline: true,
      rows: 4,
      hidden: () => !sandbox.getWarnings().length,
      get: () => sandbox.getWarnings().join('\n'),
    },
    {
      label: 'Run the graph',
      hint: 'The graph poses the model in its clip’s place; picking a clip turns it off',
      kind: 'switch',
      default: false,
      disabled: () => !sandbox.getSetup()?.graph,
      get: () => sandbox.isActive(),
      set: () => {},
      onChange: (value) => ctx.setOn(value === true),
    },
    {
      label: 'Graph',
      kind: 'select',
      searchable: true,
      placeholder: 'Pick a graph',
      options: () =>
        Object.values(ctx.getData().animGraphs ?? {}).map(({ id, name }) => ({
          label: name ?? id,
          value: id,
        })),
      get: () => sandbox.getSetup()?.graph ?? '',
      set: () => {},
      onChange: (value) => ctx.setSetup({ graph: String(value) }),
    },
    {
      type: 'button',
      title: 'Back to the default',
      disabled: () => {
        const setup = sandbox.getSetup();
        return !setup || isSameSetup(setup, sandbox.getDefault());
      },
      onClick: () => ctx.setSetup(null),
    },
    { type: 'button', title: 'New graph…', onClick: ctx.create.graph },
  ];
};

/** The clip sets: a list to reorder, each with its remove button */
const createClipSetList = (ctx: AnimationEditorGraphCtx) => {
  const getIds = () => ctx.sandbox.getSetup()?.clipSets ?? [];
  const list = createList<string>({
    heading: 'Clip sets',
    headingLevel: 4,
    items: getIds,
    getKey: (id) => id,
    title: (id) => id,
    description: (id) => {
      const set = ctx.getData().clipSets?.[id];
      if (!set) return 'Not in the project’s data';
      const count = Object.keys(set.clips).length;
      return `${count} ${count === 1 ? 'slot' : 'slots'}${set.importId ? ` · ${set.importId}` : ''}`;
    },
    actions: [
      {
        key: 'remove',
        label: (id) => `Take ${id} off`,
        icon: getSvgIcon('x', 'sm'),
        onPress: (id) => ctx.setSetup({ clipSets: getIds().filter((one) => one !== id) }),
      },
    ],
    reorder: createListReorder({
      onReorder: ({ key, to }) => {
        const ids = getIds().filter((id) => id !== key);
        ids.splice(to, 0, key);
        ctx.setSetup({ clipSets: ids });
      },
    }),
    empty: 'None: every slot of the graph needs a clip.',
  });
  const root = CMP({ class: styles.sandboxSets });
  root.add(list.cmp);
  return { root, refresh: list.refresh };
};

/** The Graph tab's definition, its rows read from the context at each refresh. */
export const getGraphTab = (ctx: AnimationEditorGraphCtx): AnyDebuggerTabDef => {
  let refreshList = () => {};
  let refreshState = () => {};
  return {
    id: ANIMATION_EDITOR_GRAPH_TAB_ID,
    title: 'Graph',
    icon: 'personRunning',
    uiLsKey: UI_LS_KEY,
    onRefresh: () => {
      refreshList();
      refreshState();
    },
    content: () => {
      const { root, refresh } = createClipSetList(ctx);
      refreshList = refresh;
      const state = createGraphStatePanel(ctx.state, {
        id: ANIMATION_EDITOR_GRAPH_TAB_ID,
        uiLsKey: UI_LS_KEY,
      });
      refreshState = state.refresh;
      return [
        { pane: true, content: getSetupItems(ctx) },
        root,
        {
          pane: true,
          content: [
            {
              label: 'Add a clip set',
              kind: 'select',
              searchable: true,
              placeholder: 'Pick a clip set',
              options: () =>
                ctx.sandbox.getAddableClipSets().map((id) => ({ label: id, value: id })),
              disabled: () => !ctx.sandbox.getAddableClipSets().length,
              get: () => '',
              set: () => {},
              onChange: (value) => {
                const clipSets = ctx.sandbox.getSetup()?.clipSets ?? [];
                if (value) ctx.setSetup({ clipSets: [...clipSets, String(value)] });
              },
            },
            { type: 'button', title: 'New clip set…', onClick: ctx.create.clipSet },
            getNoteItem(
              'A slot’s clip is the last set’s that fills it. Those offered are the ones whose clips are all in the model’s own or a library that fits its rig.'
            ),
          ],
        },
        { pane: true, content: [getBodyFolder(ctx.body)] },
        state.root,
      ];
    },
    // The list and the state of a tab that's gone
    onOpen: () => () => {
      refreshList = refreshState = () => {};
    },
  };
};
