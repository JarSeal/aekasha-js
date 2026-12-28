// p401 Phase 4 (from Phase 2: the Skeleton tab's limits)
/**
 * The animation editor's edits of a rig's joint limits, pure: a bone's limit as the rig resolves it
 * (`JointLimits.ts`' rule: the humanoid default for a role it maps, the rig's own `limits` entry by
 * role or bone name over it), where it comes from, its kind, and the rig's `limits` with one
 * bone's entry changed. The Skeleton tab's limit items write them through `editAsset`.
 *
 * A bone's entry is kept under the key that names it already; a new one goes under its role when it
 * has one (so it follows the role onto another rig's bone), else its name. `DEFAULT` takes the entry
 * out, so the role's default applies again; `FREE` is the empty limit `{}`, which takes a default
 * off.
 */
import type { RigJointLimitDef } from '../../AnimationTypes';
import type { BoneRole, BoneRoleMap } from '../../graph/AnimGraphTypes';
import { HUMANOID_JOINT_LIMITS } from '../../graph/JointLimits';
import { getBoneRoles } from './_dbg__RigEdit';

/** A rig's joint limits by role or bone name. */
export type RigLimits = Readonly<Record<string, Readonly<RigJointLimitDef>>>;

/** A limit's kind as the Skeleton tab picks it. */
export type LimitKind = 'DEFAULT' | 'FREE' | 'SWING_TWIST' | 'HINGE';

/** A bone's limit and where it comes from. */
export type BoneLimit = {
  /** The limit that applies, undefined for a free joint without an entry or a default */
  limit: Readonly<RigJointLimitDef> | undefined;
  /** The rig's own entry's key, null without one */
  ownKey: string | null;
  /** The role whose default it has, or would have without its own entry; null for none */
  defaultRole: BoneRole | null;
  /** Where a new entry of its goes: its own entry's key, else its role, else its name */
  key: string;
};

/** The kinds a bone can take (`DEFAULT` only with a role's default). */
export const getLimitKinds = (bone: BoneLimit): LimitKind[] =>
  bone.defaultRole ? ['DEFAULT', 'FREE', 'SWING_TWIST', 'HINGE'] : ['FREE', 'SWING_TWIST', 'HINGE'];

/** A limit's kind: an empty one is free, one with a `hinge` a hinge. */
export const getKindOf = (limit: Readonly<RigJointLimitDef> | undefined): LimitKind =>
  !limit || (limit.swing === undefined && !limit.twist && !limit.hinge)
    ? 'FREE'
    : limit.hinge
      ? 'HINGE'
      : 'SWING_TWIST';

/** The kind the Skeleton tab shows: `DEFAULT` without an entry of its own over a default. */
export const getShownKind = (bone: BoneLimit): LimitKind =>
  !bone.ownKey && bone.defaultRole ? 'DEFAULT' : getKindOf(bone.limit);

/**
 * A bone's limit in a rig: its own entry (by its name, or a role it has) over its role's default.
 * @param roles the rig's roles (the bone's roles found in them)
 */
export const getBoneLimit = (
  bone: string,
  roles: BoneRoleMap | undefined,
  limits: RigLimits | undefined,
  defaults: Readonly<Partial<Record<BoneRole, Readonly<RigJointLimitDef>>>> = HUMANOID_JOINT_LIMITS
): BoneLimit => {
  const boneRoles = getBoneRoles(roles, bone);
  const defaultRole = boneRoles.find((role) => defaults[role]) ?? null;
  // A role's entry over its bone's name's (the gather refuses a bone two keys name)
  const ownKey = boneRoles.find((role) => limits?.[role]) ?? (limits?.[bone] ? bone : null);
  const limit = ownKey ? limits![ownKey] : defaultRole ? defaults[defaultRole] : undefined;
  return { limit, ownKey, defaultRole, key: ownKey ?? boneRoles[0] ?? bone };
};

/** "60° × 35°" or "45°" */
const formatSwing = (swing: RigJointLimitDef['swing']) =>
  swing === undefined
    ? 'any swing'
    : typeof swing === 'number'
      ? `swing ${swing}°`
      : `swing ${swing[0]}° × ${swing[1]}°`;

const formatRange = ([min, max]: readonly [number, number]) =>
  min === -max ? `±${max}°` : `${min}° to ${max}°`;

/**
 * A limit in a line: "hinge about X, -10° to 160°", "swing 60° × 35°, twist ±40°", "free".
 */
export const formatLimit = (limit: Readonly<RigJointLimitDef> | undefined) => {
  const kind = getKindOf(limit);
  if (kind === 'FREE') return 'free';
  if (kind === 'HINGE') {
    return `hinge about ${limit!.hinge}, ${limit!.twist ? formatRange(limit!.twist) : 'any angle'}`;
  }
  const twist = limit!.twist ? `twist ${formatRange(limit!.twist)}` : 'any twist';
  return `${formatSwing(limit!.swing)}, ${twist}`;
};

/** Where a bone's limit comes from: "the humanoid default for LEFT_LOWER_LEG", "the rig's, by
 * thigh_l", "none" */
export const formatLimitSource = (bone: BoneLimit) => {
  if (bone.ownKey) return `the rig's, by ${bone.ownKey}`;
  if (bone.defaultRole) return `the humanoid default for ${bone.defaultRole}`;
  return 'none: a free joint';
};

const DEFAULT_SWING = 45;
const DEFAULT_TWIST: readonly [number, number] = [-45, 45];
const DEFAULT_HINGE: readonly [number, number] = [-90, 90];

/** A limit of another kind, from the one shown: its ranges kept where they mean the same */
export const toKind = (
  kind: Exclude<LimitKind, 'DEFAULT'>,
  from: Readonly<RigJointLimitDef> | undefined
): RigJointLimitDef => {
  if (kind === 'FREE') return {};
  if (kind === 'HINGE') {
    return { hinge: from?.hinge ?? 'X', twist: [...(from?.twist ?? DEFAULT_HINGE)] };
  }
  const swing = from?.swing ?? DEFAULT_SWING;
  return {
    swing: typeof swing === 'number' ? swing : [swing[0], swing[1]],
    twist: [...(from?.twist ?? DEFAULT_TWIST)],
  };
};

/**
 * A rig's limits with one bone's entry set (`undefined` takes it out: its default applies), the
 * others kept in their order; undefined when none is left (the rig's `limits` key taken out).
 */
export const setBoneLimit = (
  limits: RigLimits | undefined,
  key: string,
  limit: RigJointLimitDef | undefined
): RigLimits | undefined => {
  const next: Record<string, RigJointLimitDef> = {};
  let isSet = false;
  for (const [name, entry] of Object.entries(limits ?? {})) {
    if (name !== key) next[name] = entry;
    else if (limit) {
      next[name] = limit;
      isSet = true;
    }
  }
  if (limit && !isSet) next[key] = limit;
  return Object.keys(next).length ? next : undefined;
};

/** A swing as the field shows it: about x and about z (a cone's both its one) */
export const getSwingPair = (limit: Readonly<RigJointLimitDef> | undefined) => {
  const swing = limit?.swing ?? 180;
  return typeof swing === 'number' ? { x: swing, y: swing } : { x: swing[0], y: swing[1] };
};

/** A swing from the field: one half-angle when both are the same (a cone), each 0-180 */
export const toSwing = ({ x, y }: { x: number; y: number }): RigJointLimitDef['swing'] => {
  const clamp = (n: number) => Math.min(180, Math.max(0, Math.round(n * 10) / 10));
  return clamp(x) === clamp(y) ? clamp(x) : [clamp(x), clamp(y)];
};
