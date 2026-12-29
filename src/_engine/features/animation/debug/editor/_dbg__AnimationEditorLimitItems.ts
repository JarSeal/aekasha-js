// p401 Phase 4 (from Phase 2)
/**
 * The Skeleton tab's joint limit of the selected bone, edited into the rig's draft (`editAsset`):
 * the limit that applies and where it comes from (the humanoid default for its role, or the rig's
 * own entry by role or name), its kind (back to the default, free, swing and twist, a hinge), and
 * its ranges: the swing about the bone's x and z, the twist (a hinge's range), the hinge's axis. A
 * default shows its values, read-only until another kind is picked (which starts from them). The
 * stage's skeleton draws the selected bone's limit at the bone. The pure part is
 * `_dbg__LimitEdit.ts`.
 */
import type { DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import type { RigJointLimitDef } from '../../AnimationTypes';
import { editAsset } from './_dbg__AnimationEditorAssetEdits';
import type { RigItemsCtx } from './_dbg__AnimationEditorRigItems';
import {
  type BoneLimit,
  formatLimit,
  formatLimitSource,
  getBoneLimit,
  getLimitKinds,
  getShownKind,
  getSwingPair,
  type LimitKind,
  setBoneLimit,
  toKind,
  toSwing,
} from './_dbg__LimitEdit';

const KIND_LABELS: Record<LimitKind, string> = {
  DEFAULT: 'The humanoid default',
  FREE: 'Free',
  SWING_TWIST: 'Swing and twist',
  HINGE: 'Hinge',
};
const HINGE_AXES = ['X', 'Y', 'Z'] as const;
const ANY = { min: -180, max: 180 };

/** The selected bone's limit in the rig as edited, null without a rig or a bone */
const readBone = (ctx: RigItemsCtx): BoneLimit | null => {
  const rig = ctx.getRig();
  const bone = ctx.getSelectedBone();
  return rig && bone ? getBoneLimit(bone.name, rig.roles, rig.limits) : null;
};

/** Writes the rig's limits with the bone's entry as given (undefined: its default again) */
const writeLimit = (
  ctx: RigItemsCtx,
  bone: BoneLimit,
  limit: RigJointLimitDef | undefined,
  label: string,
  coalesceKey?: string
) => {
  const rig = ctx.getRig();
  if (!rig) return;
  const key = limit === undefined ? bone.ownKey : bone.key;
  if (!key) return;
  const value = setBoneLimit(rig.limits, key, limit);
  const error = editAsset({
    type: 'rigs',
    id: rig.id,
    path: ['limits'],
    value,
    label,
    coalesceKey,
  });
  if (error) ctx.notify(error, true);
};

/** The selected bone's Joint limit folder. */
export const getLimitFolder = (ctx: RigItemsCtx): DebuggerPaneItem => {
  /** Its kind as shown, '' without a rig or a bone */
  const getKind = () => {
    const bone = readBone(ctx);
    return bone ? getShownKind(bone) : '';
  };
  const isFixed = () => {
    const kind = getKind();
    return kind === '' || kind === 'DEFAULT';
  };
  /** Changes the bone's own entry: its limit as shown with `changes` over it */
  const change = (changes: RigJointLimitDef, label: string, part: string, last: boolean) => {
    const bone = readBone(ctx);
    if (!bone || !bone.ownKey) return;
    writeLimit(ctx, bone, { ...bone.limit, ...changes }, label, last ? undefined : `limit:${part}`);
  };
  return {
    type: 'folder',
    title: 'Joint limit',
    content: [
      {
        label: 'Limit',
        hint: 'What the IK solvers (a CHAIN_IK) hold this joint to, against its rest rotation: the stage draws it at the bone',
        readonly: true,
        interval: 'refresh',
        multiline: true,
        rows: 2,
        get: () => {
          const bone = readBone(ctx);
          if (!ctx.getRig()) return 'The model has no rig JSON';
          if (!bone) return 'No bone selected';
          return `${formatLimit(bone.limit)}\n${formatLimitSource(bone)}`;
        },
      },
      {
        label: 'Kind',
        hint: "The default: its role's (the rig's entry taken out). Free: none, a default taken off ({}). Another kind starts from the limit shown",
        kind: 'select',
        options: () => {
          const bone = readBone(ctx);
          return (bone ? getLimitKinds(bone) : []).map((kind) => ({
            label: KIND_LABELS[kind],
            value: kind,
          }));
        },
        disabled: () => !readBone(ctx),
        get: getKind,
        set: () => {},
        onChange: (value) => {
          const bone = readBone(ctx);
          const kind = value as LimitKind;
          if (!bone || kind === getShownKind(bone)) return;
          const name = ctx.getSelectedBone()!.name;
          if (kind === 'DEFAULT') writeLimit(ctx, bone, undefined, `${name}'s default limit`);
          else writeLimit(ctx, bone, toKind(kind, bone.limit), `${name}'s limit ${kind}`);
        },
      },
      {
        // No unit after each axis: the drawer's control column is too narrow
        label: 'Swing (°)',
        kind: 'vector',
        hint: "The largest swing about the bone's x and about its z (both alike: a cone), 0-180, 180 any",
        precision: 1,
        step: 1,
        hidden: () => {
          const bone = readBone(ctx);
          return !bone || bone.limit?.hinge !== undefined || getKind() === 'FREE';
        },
        disabled: isFixed,
        get: () => getSwingPair(readBone(ctx)?.limit),
        set: () => {},
        onChange: (value, { last }) =>
          change({ swing: toSwing(value as { x: number; y: number }) }, 'swing', 'swing', last),
      },
      {
        label: 'Twist (°)',
        kind: 'range',
        hint: "The twist about the bone's length, or a hinge's turn about its axis: the range against the rest",
        min: -180,
        max: 180,
        step: 1,
        hidden: () => !readBone(ctx) || getKind() === 'FREE',
        disabled: isFixed,
        get: () => {
          const twist = readBone(ctx)?.limit?.twist;
          return twist ? { min: twist[0], max: twist[1] } : ANY;
        },
        set: () => {},
        onChange: (value, { last }) => {
          const { min, max } = value as typeof ANY;
          change({ twist: [Math.round(min), Math.round(max)] }, 'twist', 'twist', last);
        },
      },
      {
        label: 'Hinge axis',
        kind: 'segmented',
        hint: "The axis of the bone's own frame it turns about",
        options: HINGE_AXES.map((axis) => ({ text: axis, value: axis })),
        hidden: () => readBone(ctx)?.limit?.hinge === undefined || getKind() === 'FREE',
        disabled: isFixed,
        get: () => readBone(ctx)?.limit?.hinge ?? 'X',
        set: () => {},
        onChange: (value) =>
          change(
            { hinge: value as (typeof HINGE_AXES)[number] },
            `hinge about ${value}`,
            'hinge',
            true
          ),
      },
    ],
  };
};
