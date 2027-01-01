// p406 Phase 2 (section 4)
/**
 * The Skeleton tab's Ragdoll folder: the model's ragdoll body plan as its rig JSON makes it, and
 * the rig's `ragdoll` edited in its draft (`editAsset`, the whole `ragdoll` an edit, a drag one
 * entry): the total mass; the selected bone's segment (the one it starts, else the body carrying
 * it; a select of the segments picks its bone), its body (the mass, the capsule, the bones it
 * carries, or why it has none), whether it's on, its capsule's shape, size and move ("Fit again"
 * takes the rig's size out), its share of the mass, its joint's ranges, and its reset. While the
 * folder shows, the stage draws the plan at the pose (`_dbg__RagdollLines.ts`: the capsules, each
 * joint's frame, the selected segment's ranges). The plan is the engine's own
 * (`getRigRagdollPlan`, cached by the rig's objects, so a drag makes one a frame at most); the pure
 * part is `_dbg__RagdollEdit.ts`.
 */
import { getNoteItem } from '../../../../debug/_dbg__DebugWindowGrid';
import type { DebuggerPaneFolder, DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import type { SceneRigDef } from '../../AnimationSchema';
import type { AnimationData } from '../../AnimationTypes';
import type { RigRagdollDef } from '../../ragdoll/RagdollOverrides';
import type { RagdollPlan, RagdollPlanMesh } from '../../ragdoll/RagdollPlan';
import { getRigRagdollPlan } from '../../ragdoll/RagdollPlanCache';
import { readInstanceRagdollMeshes } from '../../ragdoll/RagdollMeshes';
import {
  HUMANOID_RAGDOLL_SEGMENTS,
  RAGDOLL_SEGMENT_IDS,
  type RagdollSegmentId,
} from '../../ragdoll/RagdollSegments';
import { editAsset } from './_dbg__AnimationEditorAssetEdits';
import type { EditorBone } from './_dbg__AnimationEditorBones';
import type { AnimationPreview } from './_dbg__AnimationEditorPreview';
import {
  DEFAULT_RAGDOLL_MASS,
  describeRagdollSegment,
  fitRagdollSegment,
  formatRagdollJoint,
  getBoneRagdollSegment,
  getJointRange,
  getRagdollSegmentView,
  getSegmentBone,
  hasRigSize,
  type RagdollRangeKey,
  type RagdollSegmentView,
  resetRagdollSegment,
  setRagdollJointRange,
  setRagdollMass,
  setRagdollSegmentValue,
} from './_dbg__RagdollEdit';

/** A rig's ragdoll plan, or why it has none. */
export type EditorRagdollPlan =
  | { plan: RagdollPlan; error?: undefined }
  | { plan?: undefined; error: string };

/** What the Ragdoll folder reads of the view. */
export type RagdollItemsCtx = {
  /** The model's rig as edited (its draft over its file), undefined without one */
  getRig: () => SceneRigDef | undefined;
  /** The shown model's plan as its rig is edited, null without a model or a rig JSON */
  getPlan: () => EditorRagdollPlan | null;
  /** The model's bone names, in its rig's order */
  getBoneNames: () => readonly string[];
  /** The bone selected in the tree or on the stage */
  getSelectedBone: () => EditorBone | null;
  /** Selects a bone by its index, -1 for none */
  selectBone: (index: number) => void;
  /** Tells the user: an edit that wasn't made */
  notify: (message: string, isError: boolean) => void;
};

/** What the stage draws: the plan and the selected segment's body (-1 for none). */
export type RagdollDraw = { plan: RagdollPlan; selected: number };

const NO_MESHES: readonly RagdollPlanMesh[] = [];

/**
 * The shown model's plan as its rig JSON makes it: the engine's cache by the instance's rig and the
 * rig JSON's roles and `ragdoll` objects (a draft's edit is a new object, so a new plan), its
 * meshes read once per instance.
 */
export const createRagdollPlanSource = (getPreview: () => AnimationPreview | null) => {
  const meshes = new WeakMap<AnimationData, readonly RagdollPlanMesh[]>();
  return (rig: SceneRigDef | undefined): EditorRagdollPlan | null => {
    const preview = getPreview();
    const data = preview?.getInstance();
    if (!preview || !data || !rig) return null;
    const readMeshes = () => {
      let read = meshes.get(data);
      if (!read) meshes.set(data, (read = readInstanceRagdollMeshes(data, preview.world)));
      return read ?? NO_MESHES;
    };
    return getRigRagdollPlan(data.rig, rig.roles, rig.ragdoll, readMeshes);
  };
};

/** The last draw asked for, kept while its plan and bone are the same */
let lastDraw: RagdollDraw | null = null;
let lastBone = -1;

/** What the stage draws of the plan (see `RagdollDraw`), null without one. */
export const getRagdollDraw = (ctx: RagdollItemsCtx): RagdollDraw | null => {
  const plan = ctx.getPlan()?.plan;
  if (!plan) return null;
  const bone = ctx.getSelectedBone();
  const index = bone?.index ?? -1;
  if (lastDraw?.plan === plan && lastBone === index) return lastDraw;
  const selected = bone
    ? getBoneRagdollSegment(bone, ctx.getRig()?.roles, ctx.getBoneNames(), plan).body
    : -1;
  lastBone = index;
  return (lastDraw = { plan, selected });
};

const SEGMENT_LABELS: Record<RagdollRangeKey, string> = {
  AngX: 'Twist (°)',
  AngY: 'Swing Y (°)',
  AngZ: 'Swing Z (°)',
  hinge: 'Hinge (°)',
};
const RANGE_HINTS: Record<RagdollRangeKey, string> = {
  AngX: 'AngX: the twist about the bone, against the standing posture (the arms down)',
  AngY: "AngY: the swing about the figure's left (a limb hanging down back for positive, the spine and the neck forward, the foot down)",
  AngZ: "AngZ: the swing toward the figure's left for positive",
  hinge: 'The range about its axis, flexion positive',
};
const CAPSULES = [
  { text: 'Along', value: 'ALONG' },
  { text: 'Across', value: 'ACROSS' },
];
const ANY = { min: -180, max: 180 };
const ZERO = { x: 0, y: 0, z: 0 };

/** The folder's reads, once per call of each field */
const createReader = (ctx: RagdollItemsCtx) => {
  const getResult = () => ctx.getPlan();
  const getSegment = (): RagdollSegmentId | null => {
    const bone = ctx.getSelectedBone();
    if (!bone) return null;
    return getBoneRagdollSegment(bone, ctx.getRig()?.roles, ctx.getBoneNames(), getResult()?.plan)
      .segment;
  };
  const getView = (): RagdollSegmentView | null => {
    const id = getSegment();
    return id ? getRagdollSegmentView(id, ctx.getRig()?.ragdoll, getResult()?.plan) : null;
  };
  return { getResult, getSegment, getView };
};

/** Writes the rig's `ragdoll` as given, telling why when it can't */
const write = (
  ctx: RagdollItemsCtx,
  value: RigRagdollDef | undefined,
  label: string,
  coalesceKey?: string
) => {
  const rig = ctx.getRig();
  if (!rig) return;
  const error = editAsset({
    type: 'rigs',
    id: rig.id,
    path: ['ragdoll'],
    value,
    label,
    coalesceKey,
  });
  if (error) ctx.notify(error, true);
};

/** The segment's capsule fields: its shape, size, move and "Fit again" */
const getCapsuleItems = (
  ctx: RagdollItemsCtx,
  read: ReturnType<typeof createReader>
): DebuggerPaneItem[] => {
  const hasNoBody = () => !read.getView()?.body;
  /** A capsule key's edit, a drag one entry */
  const set = (key: 'radius' | 'halfHeight' | 'offset', value: unknown, last: boolean) => {
    const id = read.getSegment();
    if (!id) return;
    const next = setRagdollSegmentValue(ctx.getRig()?.ragdoll, id, key, value as never);
    write(ctx, next, `${id} ${key}`, last ? undefined : `ragdoll:${id}:${key}`);
  };
  return [
    {
      label: 'Capsule',
      kind: 'segmented',
      hint: "Along its bones, or across the body (the figure's left to right): the pelvis's, the abdomen's and the chest's default",
      options: CAPSULES,
      hidden: () => !read.getSegment(),
      get: () => read.getView()?.def.capsule ?? 'ALONG',
      set: () => {},
      onChange: (value) => {
        const id = read.getSegment();
        if (!id) return;
        const next = setRagdollSegmentValue(
          ctx.getRig()?.ragdoll,
          id,
          'capsule',
          value as 'ALONG' | 'ACROSS'
        );
        write(ctx, next, `${id} capsule ${String(value).toLowerCase()}`);
      },
    },
    {
      label: 'Radius (m)',
      kind: 'number',
      hint: "Its capsule's radius: the fitted one until it's set",
      min: 0.005,
      step: 0.001,
      precision: 3,
      hidden: () => !read.getSegment(),
      disabled: hasNoBody,
      get: () => read.getView()?.body?.radius ?? 0,
      set: () => {},
      onChange: (value, { last }) => set('radius', Number(value), last),
    },
    {
      label: 'Half height (m)',
      kind: 'number',
      hint: "Its capsule's half height (its cylinder's, the caps not counted): the fitted one until it's set",
      min: 0,
      step: 0.001,
      precision: 3,
      hidden: () => !read.getSegment(),
      disabled: hasNoBody,
      get: () => read.getView()?.body?.halfHeight ?? 0,
      set: () => {},
      onChange: (value, { last }) => set('halfHeight', Number(value), last),
    },
    {
      // No unit after each axis: the drawer's control column is too narrow for three
      label: 'Offset (m)',
      kind: 'vector',
      hint: 'The capsule moved in its body’s frame (its length along y); its joints stay where they are',
      precision: 3,
      step: 0.001,
      hidden: () => !read.getSegment(),
      disabled: hasNoBody,
      get: () => read.getView()?.override?.offset ?? ZERO,
      set: () => {},
      onChange: (value, { last }) => set('offset', { ...(value as typeof ZERO) }, last),
    },
    {
      type: 'button',
      title: 'Fit again',
      hidden: () => !read.getSegment(),
      disabled: () => !hasRigSize(read.getView()?.override),
      onClick: () => {
        const id = read.getSegment();
        if (id) write(ctx, fitRagdollSegment(ctx.getRig()?.ragdoll, id), `${id} fitted again`);
      },
    },
  ];
};

/** The segment's joint: its ranges, a ball joint's per axis or a hinge's */
const getJointItems = (
  ctx: RagdollItemsCtx,
  read: ReturnType<typeof createReader>
): DebuggerPaneItem[] => {
  const getRangeItem = (key: RagdollRangeKey): DebuggerPaneItem => ({
    label: SEGMENT_LABELS[key],
    kind: 'range',
    hint: RANGE_HINTS[key],
    min: -180,
    max: 180,
    step: 1,
    hidden: () => !getJointRange(read.getView()?.jointDef, key),
    get: () => {
      const range = getJointRange(read.getView()?.jointDef, key);
      return range ? { min: range[0], max: range[1] } : ANY;
    },
    set: () => {},
    onChange: (value, { last }) => {
      const view = read.getView();
      if (!view) return;
      const { min, max } = value as typeof ANY;
      const next = setRagdollJointRange(
        ctx.getRig()?.ragdoll,
        view.id,
        key,
        [min, max],
        view.isWholeSpine
      );
      write(ctx, next, `${view.id} ${key}`, last ? undefined : `ragdoll:${view.id}:${key}`);
    },
  });
  return [
    {
      label: 'Joint',
      hint: "Its joint to its parent: the ranges about the standing posture (the arms down), each side its own. The chest's go on both its joints (on the abdomen, and the whole spine's on the pelvis)",
      readonly: true,
      interval: 'refresh',
      multiline: true,
      rows: 2,
      hidden: () => !read.getSegment(),
      get: () => {
        const view = read.getView();
        if (!view) return '';
        const joint = formatRagdollJoint(view.jointDef);
        return view.isWholeSpine ? `${joint}\nthe whole spine's: no abdomen` : joint;
      },
    },
    getRangeItem('AngX'),
    getRangeItem('AngY'),
    getRangeItem('AngZ'),
    getRangeItem('hinge'),
  ];
};

/** The selected bone's segment's items */
const getSegmentItems = (
  ctx: RagdollItemsCtx,
  read: ReturnType<typeof createReader>
): DebuggerPaneItem[] => [
  {
    label: 'Segment',
    kind: 'select',
    hint: 'The selected bone’s: the one it starts, else the body carrying it. Picking one selects its bone',
    options: () =>
      RAGDOLL_SEGMENT_IDS.map((id) => ({
        label: HUMANOID_RAGDOLL_SEGMENTS[id].required ? id : `${id} (optional)`,
        value: id,
      })),
    disabled: () => !read.getResult(),
    get: () => read.getSegment() ?? '',
    set: () => {},
    onChange: (value) => {
      const id = value as RagdollSegmentId;
      const bone = getSegmentBone(id, ctx.getRig()?.roles, ctx.getBoneNames());
      if (bone < 0) {
        ctx.notify(
          `The rig has no bone for ${id} (${HUMANOID_RAGDOLL_SEGMENTS[id].bone.join(' or ')})`,
          true
        );
        return;
      }
      ctx.selectBone(bone);
    },
  },
  {
    label: 'Body',
    readonly: true,
    interval: 'refresh',
    multiline: true,
    rows: 2,
    hidden: () => !read.getSegment(),
    get: () => {
      const view = read.getView();
      const result = read.getResult();
      if (!view) return '';
      const rig = { roles: ctx.getRig()?.roles, boneNames: ctx.getBoneNames() };
      return describeRagdollSegment(view, result?.plan, rig, result?.error);
    },
  },
  {
    label: 'On',
    hint: "Whether the ragdoll has it: off, its bones go in its parent's body (the hands' default: in the forearms). A required one can't be off",
    hidden: () => !read.getSegment(),
    disabled: () => {
      const id = read.getSegment();
      return !id || HUMANOID_RAGDOLL_SEGMENTS[id].required;
    },
    get: () => read.getView()?.def.enabled ?? false,
    set: () => {},
    onChange: (value) => {
      const id = read.getSegment();
      if (!id) return;
      const isOn = value === true;
      const next = setRagdollSegmentValue(ctx.getRig()?.ragdoll, id, 'enabled', isOn);
      write(ctx, next, `${id} ${isOn ? 'on' : 'off'}`);
    },
  },
  ...getCapsuleItems(ctx, read),
  {
    label: 'Mass share (%)',
    kind: 'number',
    hint: "Its share of the total mass (de Leva's fraction until it's set); the shares are made to sum to the whole, then a quarter of the way to all alike",
    min: 0.01,
    step: 0.01,
    precision: 2,
    hidden: () => !read.getSegment(),
    get: () => read.getView()?.def.massPercent ?? 0,
    set: () => {},
    onChange: (value, { last }) => {
      const id = read.getSegment();
      if (!id) return;
      const next = setRagdollSegmentValue(ctx.getRig()?.ragdoll, id, 'massPercent', Number(value));
      write(ctx, next, `${id} mass share`, last ? undefined : `ragdoll:${id}:massPercent`);
    },
  },
  ...getJointItems(ctx, read),
  {
    type: 'button',
    title: 'Reset the segment',
    hidden: () => !read.getSegment(),
    disabled: () => !read.getView()?.override,
    onClick: () => {
      const id = read.getSegment();
      if (id) write(ctx, resetRagdollSegment(ctx.getRig()?.ragdoll, id), `${id} reset`);
    },
  },
];

/**
 * The Skeleton tab's Ragdoll folder (see the file comment).
 * @param onExpandedChange hears whether it's open: the stage draws the plan meanwhile
 */
export const getRagdollFolder = (
  ctx: RagdollItemsCtx,
  onExpandedChange: (isOpen: boolean) => void
): DebuggerPaneFolder => {
  const read = createReader(ctx);
  return {
    type: 'folder',
    id: 'ragdoll',
    title: 'Ragdoll',
    expanded: false,
    onExpandedChange,
    content: [
      getNoteItem(() => {
        if (!ctx.getRig()) return 'The model has no rig JSON: a ragdoll is made from its roles.';
        const result = read.getResult();
        if (result?.error !== undefined) return `No plan: ${result.error}`;
        return read.getSegment() ? '' : 'Select a bone, or pick a segment, to edit its body.';
      }),
      {
        label: 'Plan',
        readonly: true,
        interval: 'refresh',
        hidden: () => !read.getResult()?.plan,
        get: () => {
          const plan = read.getResult()?.plan;
          return plan
            ? `${plan.bodies.length} bodies, ${plan.joints.length} joints, ${plan.totalMass.toFixed(1)} kg`
            : '';
        },
      },
      {
        label: 'Total mass (kg)',
        kind: 'number',
        hint: 'The whole ragdoll’s mass (70 kg until it’s set)',
        min: 1,
        step: 0.5,
        precision: 1,
        default: DEFAULT_RAGDOLL_MASS,
        hidden: () => !ctx.getRig(),
        get: () => ctx.getRig()?.ragdoll?.totalMass ?? DEFAULT_RAGDOLL_MASS,
        set: () => {},
        onChange: (value, { last }) =>
          write(
            ctx,
            setRagdollMass(ctx.getRig()?.ragdoll, Number(value)),
            'ragdoll mass',
            last ? undefined : 'ragdoll:totalMass'
          ),
      },
      ...getSegmentItems(ctx, read),
    ],
  };
};
