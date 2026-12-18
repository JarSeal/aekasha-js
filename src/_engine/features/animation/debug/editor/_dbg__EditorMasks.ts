// p387 Phase 3 (section 4)
/**
 * Which Bone mask colours the animation editor's skeleton, and its weights. Two pick one: the
 * Graph tab's Bone masks folder (a mask of the sandbox's graph, for the visit) and the Skeleton
 * tab's Bone mask folder (the Graph data tab's graph's selected mask, else its first), which wins
 * while it shows (open, its tab mounted). The weights are the runtime's (`resolveMask`, which warns
 * of nothing: a mask being edited names a missing bone now and then), made again only when the
 * mask, the rig or its roles is another object, so a drawn array stays the same between edits.
 */
import type {
  AnimGraphDef,
  BoneMaskDef,
  BoneMaskEntry,
  BoneRoleMap,
} from '../../graph/AnimGraphTypes';
import type { AnimationEditorData } from './_dbg__AnimationEditorAssets';
import { editAsset } from './_dbg__AnimationEditorAssetEdits';
import { type MaskRig, resolveMask } from './_dbg__MaskEdit';

/** What the masks read and do through the view. */
export type EditorMasksDeps = {
  /** The project's data, the drafts over it */
  getData: () => AnimationEditorData;
  /** The Graph data tab's graph (its pick, else the sandbox's) */
  getGraphDataGraphId: () => string | null;
  /** The Graph data tab's selections, changed in place (`masks`: its mask list's) */
  getGraphDataSelected: () => Record<string, string>;
  /** Saves the editor's state */
  persist: () => void;
  /** The sandbox's graph as edited */
  getSandboxGraph: () => AnimGraphDef | null;
  /** The shown model's instance: its import and rig */
  getInstance: () => { importId: string; rig: MaskRig } | null;
  /** An import's rig JSON's roles as edited */
  getRoles: (importId: string) => BoneRoleMap | undefined;
  /** Gives the skeleton its colours (null: its own) */
  setSkeletonWeights: (weights: ArrayLike<number> | null) => void;
  /** Refreshes the drawer */
  refresh: () => void;
  /** Tells the user an edit that wasn't made */
  notify: (message: string) => void;
};

/** The editor's masks (see the file comment). */
export const createEditorMasks = (deps: EditorMasksDeps) => {
  /** The Graph tab's pick */
  let graphTabMask: string | null = null;
  let isBoneMaskShown = false;
  let memo: {
    mask: BoneMaskDef;
    rig: MaskRig;
    roles: BoneRoleMap | undefined;
    weights: Float32Array;
  } | null = null;

  const getGraphDataGraph = () => {
    const id = deps.getGraphDataGraphId();
    return (id && (deps.getData().animGraphs?.[id] as AnimGraphDef | undefined)) || null;
  };
  /** The Skeleton tab's mask: the Graph data tab's selected one, else the graph's first */
  const getBoneMaskName = () => {
    const masks = getGraphDataGraph()?.masks;
    const picked = deps.getGraphDataSelected().masks;
    if (!masks) return null;
    return picked && masks[picked] ? picked : Object.keys(masks)[0] ?? null;
  };
  const getGraphTabMask = () =>
    graphTabMask !== null && deps.getSandboxGraph()?.masks?.[graphTabMask] ? graphTabMask : null;
  const getShownMask = () => {
    if (isBoneMaskShown) {
      const name = getBoneMaskName();
      return (name !== null && getGraphDataGraph()?.masks?.[name]) || null;
    }
    const name = getGraphTabMask();
    return (name !== null && deps.getSandboxGraph()?.masks?.[name]) || null;
  };
  const getWeights = () => {
    const instance = deps.getInstance();
    const mask = getShownMask();
    if (!instance || !mask) return null;
    const { rig } = instance;
    const roles = deps.getRoles(instance.importId);
    if (memo?.mask !== mask || memo.rig !== rig || memo.roles !== roles) {
      memo = { mask, rig, roles, weights: resolveMask(mask, rig, roles).weights };
    }
    return memo.weights;
  };
  /** The skeleton's colours again: a mask, its graph, the model or a folder changed */
  const refresh = () => deps.setSkeletonWeights(getWeights());

  return {
    getWeights,
    refresh,
    /** The Graph tab's Bone masks folder */
    graphTab: {
      getMask: getGraphTabMask,
      setMask: (name: string | null) => {
        graphTabMask = name;
        refresh();
        deps.refresh();
      },
      getWeights,
    },
    /** The Skeleton tab's Bone mask folder: its graph, mask, edit and shown state */
    boneMask: {
      getGraphId: deps.getGraphDataGraphId,
      getGraph: getGraphDataGraph,
      getMaskName: getBoneMaskName,
      selectMask: (name: string) => {
        deps.getGraphDataSelected().masks = name;
        deps.persist();
        refresh();
        deps.refresh();
      },
      editMask: (name: string, mask: BoneMaskEntry[], label: string, coalesceKey?: string) => {
        const id = deps.getGraphDataGraphId();
        if (!id) return false;
        const path = ['masks', name];
        const error = editAsset({ type: 'animGraphs', id, path, value: mask, label, coalesceKey });
        if (error) deps.notify(error);
        return error === null;
      },
      getWeights: () => (isBoneMaskShown ? getWeights() : null),
      setShown: (isShown: boolean) => {
        if (isShown === isBoneMaskShown) return;
        isBoneMaskShown = isShown;
        refresh();
        // The tree's weights and the legend
        deps.refresh();
      },
    },
  };
};

/** What `createEditorMasks` gives: the weights, their refresh and the two folders' contexts. */
export type EditorMasks = ReturnType<typeof createEditorMasks>;
