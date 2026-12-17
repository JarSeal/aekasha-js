// p383 Phase 5 (section 3)
/**
 * The animation editor's Graph tab, the graph's state: the Facts the game sets
 * (`_dbg__AnimationEditorFactItems.ts`), then the Animation section itself on the sandbox's
 * instance, without its playback controls (the transport and the Skeleton tab have them), its last
 * events the sink's. A panel of its own in the tab: it reads the instance every REFRESH_MS, and
 * builds its rows again when the model's graph, or the running one, is another. Beside it the
 * editor's Transition table, a window kept over the view that follows the running graph.
 */
import { getNoteItem } from '../../../../debug/_dbg__DebugWindowGrid';
import {
  _buildDebuggerPane,
  type BuiltDebuggerPane,
} from '../../../../debug/_dbg__DebuggerPaneBuilder';
import type { DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import type { EntityWindowSectionHandle } from '../../../../debug/EntityWindowSections';
import type { ECSWorld } from '../../../../kernel/ecs/ECS';
import { CMP } from '../../../../ui/core/CMP';
import type { CMPHandle } from '../../../../ui/core/CMPTypes';
import type { PropertyGridItem } from '../../../../ui/forms/PropertyGridItems';
import {
  closeDraggableWindow,
  registerDraggableWindow,
  toggleDraggableWindow,
} from '../../../../ui/overlays/windows/DraggableWindow';
import type { AnimationData } from '../../AnimationTypes';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import { createAnimGraphTableContent } from '../_dbg__AnimGraphTableWindow';
import {
  ANIMATION_SECTION_ID,
  type AnimationSectionOptions,
  buildAnimationSection,
} from '../_dbg__AnimationSection';
import { type AnimationEditorFactsCtx, getFactsFolder } from './_dbg__AnimationEditorFactItems';

const REFRESH_MS = 100;

/** The running graph's instance, in its own world. */
export type SandboxInstance = { world: ECSWorld; entityId: number; data: AnimationData };

export type AnimationEditorGraphStateCtx = {
  /** The model's graph, running or not */
  getGraphDef: () => Pick<AnimGraphDef, 'facts' | 'layers'> | null;
  /** Null while no graph runs */
  getInstance: () => SandboxInstance | null;
  createRecorder: AnimationSectionOptions['createRecorder'];
  facts: AnimationEditorFactsCtx;
};

/** The folders open at first: a graph has a dozen layers and Facts by the fifties */
const isOpenAtFirst = (id: string | undefined, baseLayer: string | undefined) =>
  !id?.startsWith(`${ANIMATION_SECTION_ID}.`) ||
  id === `${ANIMATION_SECTION_ID}.layer.${baseLayer}` ||
  id === `${ANIMATION_SECTION_ID}.actions`;

/** The kit's grid items as a tab's pane takes them, which saves their folders' states */
const toPaneItems = (
  items: readonly PropertyGridItem[],
  baseLayer: string | undefined
): DebuggerPaneItem[] =>
  items.map((item) => {
    if (item.type !== 'folder') return item as DebuggerPaneItem;
    const { items: content, ...folder } = item;
    return {
      ...folder,
      expanded: isOpenAtFirst(item.id, baseLayer),
      content: toPaneItems(content, baseLayer),
    };
  });

/**
 * Creates the panel (see the file comment), stopped when its CMP is removed.
 * @param ctx what it reads and sets
 * @param owner the tab's id and where its folders' states are saved
 */
export const createGraphStatePanel = (
  ctx: AnimationEditorGraphStateCtx,
  owner: { id: string; uiLsKey: string }
): { root: CMPHandle; refresh: () => void } => {
  let pane: BuiltDebuggerPane | null = null;
  let section: EntityWindowSectionHandle | null = null;
  /** What the rows are made for */
  let shownDef: ReturnType<AnimationEditorGraphStateCtx['getGraphDef']> = null;
  let shownGraph: AnimationData['graph'] = null;

  const clear = () => {
    section?.dispose?.();
    section = null;
    pane?.cmp.remove();
    pane = null;
  };

  const build = () => {
    clear();
    shownDef = ctx.getGraphDef();
    const instance = ctx.getInstance();
    shownGraph = instance?.data.graph ?? null;
    if (instance) {
      const { world, entityId } = instance;
      section = buildAnimationSection(
        { world, entityId, windowId: owner.id, isFrozen: () => false, requestRebuild: build },
        {
          isPlaybackHidden: true,
          createRecorder: ctx.createRecorder,
          openTable: toggleEditorGraphTable,
        }
      );
      section.update?.();
    }
    const state: PropertyGridItem = {
      type: 'folder',
      id: ANIMATION_SECTION_ID,
      title: 'State',
      items: section?.items ?? [getNoteItem('No graph runs.')],
    };
    const items = [getFactsFolder(ctx.facts, shownDef), state];
    const content = toPaneItems(items, shownGraph?.layers[0].layer.name);
    pane = _buildDebuggerPane(owner, { pane: true, content });
    root.add(pane.cmp);
  };

  const refresh = () => {
    const graph = ctx.getInstance()?.data.graph ?? null;
    if (graph !== shownGraph || ctx.getGraphDef() !== shownDef) {
      build();
      return;
    }
    section?.update?.();
    pane?.refresh();
  };

  const interval = window.setInterval(() => {
    // Nothing is read while the drawer is shut or the view left
    if (root.elem.offsetParent !== null) refresh();
  }, REFRESH_MS);
  const root = CMP({
    onRemoveCmp: () => {
      window.clearInterval(interval);
      section?.dispose?.();
    },
  });
  build();
  return { root, refresh };
};

const TABLE_WINDOW_ID = 'animationEditorGraphTable';

/** Opens the editor's Transition table, brings it to the front, or closes it when it's on top. */
const toggleEditorGraphTable = () =>
  toggleDraggableWindow({
    id: TABLE_WINDOW_ID,
    title: 'Transition table: the animation editor',
    // Over the stage's empty top left
    position: { x: 16, y: 66 },
    size: { w: 560, h: 260 },
    isDebugWindow: true,
  });

/** Closes it with the view. */
export const closeEditorGraphTable = () => closeDraggableWindow(TABLE_WINDOW_ID);

/** Registers the editor's Transition table window: the graph that runs now, whichever it is. */
export const registerEditorGraphTable = (getInstance: () => SandboxInstance | null) =>
  registerDraggableWindow(TABLE_WINDOW_ID, {
    content: () => createAnimGraphTableContent(() => getInstance()?.data.graph ?? null),
    keepInViews: true,
  });
