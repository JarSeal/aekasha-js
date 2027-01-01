// p383 Phases 3 and 5; p387 Phase 1 section 3 (the rig), Phase 2 section 2 (its editing), Phase 3
// section 4 (the Bone mask); p401 Phase 4 (the joint limit); p406 Phase 2 (the ragdoll)
/**
 * The animation editor's Skeleton tab: the model's rig ("New rig…", its draft's rows, "Find roles
 * by name"), how the skeleton is drawn, the rig's sockets and their editing
 * (`_dbg__AnimationEditorRigItems.ts`), what the model holds at a socket
 * (`_dbg__AnimationEditorSocketItem.ts`), a Bone mask of the graph painted on the bones
 * (`_dbg__AnimationEditorBoneMaskItems.ts`), the rig's ragdoll body plan and its overrides
 * (`_dbg__AnimationEditorRagdollItems.ts`), the model's bones as a tree with their roles, and
 * the selected bone's role, its joint limit (`_dbg__AnimationEditorLimitItems.ts`) and its
 * transforms as the clip moves it.
 */
import { getNoteItem } from '../../../../debug/_dbg__DebugWindowGrid';
import type { AnyDebuggerTabDef, DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import { CMP } from '../../../../ui/core/CMP';
import { createTree } from '../../../../ui/data/Tree';
import type { Tree } from '../../../../ui/data/TreeTypes';
import {
  type EditorBone,
  getBoneTransform,
  type TransformText,
} from './_dbg__AnimationEditorBones';
import {
  canDrawSkeleton,
  DEFAULT_SKELETON,
  type EditorSkeleton,
  type SkeletonSettings,
} from './_dbg__AnimationEditorSkeleton';
import { getBoneMaskFolder, type BoneMaskItemsCtx } from './_dbg__AnimationEditorBoneMaskItems';
import { getSocketItemFolder, type SocketItemCtx } from './_dbg__AnimationEditorSocketItem';
import {
  getBoneRoleItems,
  getRigDraftItems,
  getSocketsFolder,
  type RigItemsCtx,
} from './_dbg__AnimationEditorRigItems';
import { getLimitFolder } from './_dbg__AnimationEditorLimitItems';
import { getRagdollFolder, type RagdollItemsCtx } from './_dbg__AnimationEditorRagdollItems';
import styles from './AnimationEditor.module.scss';

export const ANIMATION_EDITOR_BONES_TAB_ID = 'animEditorSkeleton';
/** The folders' states */
const UI_LS_KEY = 'AEK_debugAnimEditorTabsUI';
/** How often the transforms are read, in ms */
const TRANSFORM_INTERVAL_MS = 100;
const NONE = '–';
const NO_BONES: readonly EditorBone[] = [];

/** A mask weight in a bone's row: to the hundredth */
const formatMaskWeight = (weight: number) => String(Math.round(weight * 100) / 100);

export type AnimationEditorBonesCtx = {
  getSkeleton: () => EditorSkeleton | null;
  getSettings: () => SkeletonSettings;
  /** `last`: the gesture's end, which saves it. */
  setSettings: (settings: SkeletonSettings, last: boolean) => void;
  selectBone: (bone: EditorBone | null) => void;
  /** The item at a socket. */
  item: SocketItemCtx;
  /** The model's rig JSON. */
  rig: {
    /** Its id, null without one */
    getId: () => string | null;
    /** Why the model can't have a new rig, null when it can */
    getNewOffReason: () => string | null;
    /** Opens the rig's Create dialog for the model */
    create: () => void;
    /** Its editing: its roles and sockets */
    edits: RigItemsCtx;
  };
  /** A Bone mask painted on the bones; `setShown` hears whether its folder shows (open, the tab
   * mounted): the skeleton is in its colours meanwhile */
  boneMask: BoneMaskItemsCtx & { setShown: (isShown: boolean) => void };
  /** The rig's ragdoll; `setShown` hears whether its folder shows: the stage draws the plan
   * meanwhile */
  ragdoll: RagdollItemsCtx & { setShown: (isShown: boolean) => void };
};

/** The model's rig and "New rig…" */
const getRigItems = ({ rig }: AnimationEditorBonesCtx): DebuggerPaneItem[] => [
  {
    label: 'Rig',
    hint: 'Its bone per humanoid role and its sockets (a *.rig.json)',
    readonly: true,
    interval: 'refresh',
    get: () => rig.getId() ?? 'None: no roles, no sockets',
  },
  {
    type: 'button',
    title: 'New rig…',
    disabled: () => rig.getNewOffReason() !== null,
    onClick: rig.create,
  },
  {
    label: 'Off',
    readonly: true,
    interval: 'refresh',
    hidden: () => rig.getNewOffReason() === null,
    get: () => rig.getNewOffReason() ?? '',
  },
];

const getSettingItems = (ctx: AnimationEditorBonesCtx): DebuggerPaneItem[] => {
  const disabled = !canDrawSkeleton();
  const getToggle = (key: 'isShown' | 'isOnTop' | 'hasSockets', label: string, hint?: string) => ({
    label,
    hint,
    disabled,
    default: DEFAULT_SKELETON[key],
    get: () => ctx.getSettings()[key],
    set: () => {},
    onChange: (value: unknown) =>
      ctx.setSettings({ ...ctx.getSettings(), [key]: value === true }, true),
  });
  return [
    ...(disabled ? [getNoteItem('The skeleton needs the lines() feature.')] : []),
    getToggle(
      'isShown',
      'Show the skeleton',
      'Point at a joint for its name, click it to select it'
    ),
    getToggle('isOnTop', 'Over the model'),
    getToggle('hasSockets', 'Sockets'),
    {
      label: 'Axis ticks',
      hint: "Each bone's axes: x red, y green, z blue",
      kind: 'slider',
      min: 0,
      max: 0.2,
      step: 0.005,
      unit: 'm',
      disabled,
      default: DEFAULT_SKELETON.tickLength,
      get: () => ctx.getSettings().tickLength,
      set: () => {},
      onChange: (value, { last }) =>
        ctx.setSettings({ ...ctx.getSettings(), tickLength: Number(value) }, last),
    },
  ];
};

/** The selected bone's figures, read while the tab shows */
const getBoneItems = (ctx: AnimationEditorBonesCtx): DebuggerPaneItem[] => {
  const getRow = (
    label: string,
    read: (bone: EditorBone, skeleton: EditorSkeleton) => string,
    interval: number | 'refresh' = 'refresh'
  ) => ({
    label,
    readonly: true as const,
    interval,
    get: () => {
      const skeleton = ctx.getSkeleton();
      const bone = skeleton?.getSelected();
      return (bone && read(bone, skeleton!)) || NONE;
    },
  });
  const getTransformRows = (space: 'LOCAL' | 'MODEL', title: string) => ({
    type: 'folder' as const,
    title,
    content: (['position', 'rotation', 'scale'] as (keyof TransformText)[]).map((part) =>
      getRow(
        part[0].toUpperCase() + part.slice(1),
        ({ index }, skeleton) => getBoneTransform(skeleton.getModel()!.data, index, space)[part],
        TRANSFORM_INTERVAL_MS
      )
    ),
  });
  return [
    getRow('Bone', ({ name }) => name),
    ...getBoneRoleItems(ctx.rig.edits),
    getRow('Sockets', ({ sockets }) => sockets.join(', ')),
    getLimitFolder(ctx.rig.edits),
    getTransformRows('LOCAL', 'Local (to its parent)'),
    getTransformRows('MODEL', "Model (the rig's root)"),
  ];
};

/** The bone tree and its refresh: made when a model is shown, all of it open, again for another */
const createBoneTree = (ctx: AnimationEditorBonesCtx) => {
  const root = CMP({ class: styles.bones });
  let shownBones: readonly EditorBone[] | null = null;
  let shownSelected: string | undefined;
  let shownWeights: ArrayLike<number> | null = null;
  let tree: Tree<EditorBone> | null = null;

  const makeTree = (bones: readonly EditorBone[]) => {
    const children = new Set(bones.flatMap((bone) => bone.children));
    return createTree<EditorBone>({
      heading: 'Bones',
      headingLevel: 4,
      roots: bones.filter((bone) => !children.has(bone)),
      getChildren: (bone) => bone.children,
      title: ({ name }) => name,
      // While the Bone mask folder shows, its weight after the roles
      suffix: ({ roles, index }) => {
        const weights = ctx.boneMask.getWeights();
        const weight = weights && index < weights.length ? weights[index] : null;
        const parts = weight === null ? roles : [...roles, `mask ${formatMaskWeight(weight)}`];
        return parts.join(', ') || null;
      },
      expanded: bones.map(({ id }) => id),
      selection: 'single',
      onSelectionChange: ([id]) => {
        // What the user picked is in view: no scroll to it
        shownSelected = id;
        ctx.selectBone(bones[Number(id)] ?? null);
      },
      // A click selects, and doesn't also close the bone
      onActivate: () => {},
      filter: {
        field: true,
        fieldLabel: 'Filter the bones by name or role',
        placeholder: 'Filter by name or role',
      },
      empty: 'No model on the stage.',
    });
  };

  const refresh = () => {
    const skeleton = ctx.getSkeleton();
    const bones = skeleton?.getBones() ?? NO_BONES;
    if (bones !== shownBones) {
      tree?.cmp.remove();
      tree = makeTree((shownBones = bones));
      root.add(tree.cmp);
      shownSelected = undefined;
      shownWeights = ctx.boneMask.getWeights();
    }
    const weights = ctx.boneMask.getWeights();
    if (weights !== shownWeights) {
      shownWeights = weights;
      tree!.refresh();
    }
    const id = skeleton?.getSelected()?.id;
    if (id === shownSelected) return;
    shownSelected = id;
    tree!.setSelected(id === undefined ? [] : [id]);
    if (id !== undefined) tree!.scrollToKey(id);
  };
  refresh();
  /** Once the tab is mounted: a tree built before has nothing to scroll */
  const revealSelected = () => {
    if (shownSelected !== undefined) tree!.scrollToKey(shownSelected);
  };
  return { root, refresh, revealSelected };
};

/** The Skeleton tab. */
export const getBonesTab = (ctx: AnimationEditorBonesCtx): AnyDebuggerTabDef => {
  let refreshTree = () => {};
  let revealSelected = () => {};
  let isMounted = false;
  let isMaskOpen = false;
  let isRagdollOpen = false;
  const showMask = () => {
    ctx.boneMask.setShown(isMounted && isMaskOpen);
    ctx.ragdoll.setShown(isMounted && isRagdollOpen);
  };
  return {
    id: ANIMATION_EDITOR_BONES_TAB_ID,
    title: 'Skeleton',
    icon: 'bone',
    uiLsKey: UI_LS_KEY,
    onRefresh: () => refreshTree(),
    content: () => {
      const tree = createBoneTree(ctx);
      refreshTree = tree.refresh;
      revealSelected = tree.revealSelected;
      return [
        {
          pane: true,
          content: [
            ...getRigItems(ctx),
            ...getRigDraftItems(ctx.rig.edits),
            { type: 'folder', title: 'Drawing', content: getSettingItems(ctx) },
            getSocketsFolder(ctx.rig.edits),
            getSocketItemFolder(ctx.item),
            getBoneMaskFolder(ctx.boneMask, (isOpen) => {
              isMaskOpen = isOpen;
              showMask();
            }),
            getRagdollFolder(ctx.ragdoll, (isOpen) => {
              isRagdollOpen = isOpen;
              showMask();
            }),
          ],
        },
        tree.root,
        { pane: true, content: getBoneItems(ctx) },
      ];
    },
    onOpen: () => {
      revealSelected();
      isMounted = true;
      showMask();
      return () => {
        refreshTree = () => {};
        isMounted = false;
        showMask();
      };
    },
  };
};
