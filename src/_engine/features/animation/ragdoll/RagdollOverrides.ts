// A rig's ragdoll overrides (p406 Phase 2 section 3): the rig JSON's `ragdoll`, its checks and its
// merge over the humanoid segments' defaults. The checks are one list for the gather
// (`getRigErrors`), the animation editor's saves and `createRagdollPlan`, so a plan never meets
// what the gather would refuse. Import-free but for types and the segment table.
import type { BoneRoleMap } from '../graph/AnimGraphTypes';
import {
  HUMANOID_RAGDOLL_SEGMENTS,
  RAGDOLL_SEGMENT_IDS,
  type RagdollJointDefault,
  type RagdollSegmentDefault,
  type RagdollSegmentId,
} from './RagdollSegments';

/**
 * A ragdoll joint's ranges over its segment's defaults, degrees, as the segment's table writes
 * them (each side its own: the right side's aren't mirrored from the left's): a ball joint's per
 * axis, or a hinge's. An axis left out keeps its default.
 */
export type RigRagdollJointDef = {
  /** A ball joint's twist about the bone, [min, max]. */
  AngX?: readonly [number, number];
  /** A ball joint's swing about the figure's left, [min, max] (a limb back, the spine forward,
   * the foot down for positive). */
  AngY?: readonly [number, number];
  /** A ball joint's swing toward the figure's left, [min, max]. */
  AngZ?: readonly [number, number];
  /** A hinge's range about its axis, [min, max] (flexion positive). */
  hinge?: readonly [number, number];
};

/** A ragdoll segment's overrides in a rig: each key over its default, the fitted capsule's too. */
export type RigRagdollSegmentDef = {
  /** Whether the ragdoll has it: the hands' default off (carried by the forearms), a foot or the
   * abdomen may be turned off (carried by the shin, the chest on the pelvis); a required segment
   * can't be. */
  enabled?: boolean;
  /** Its capsule along its axis, or across the body (the figure's left to right). */
  capsule?: 'ALONG' | 'ACROSS';
  /** Its capsule's radius, metres, over the one fitted to its vertices. */
  radius?: number;
  /** Its capsule's half height (its cylinder's), metres, over the fitted one. */
  halfHeight?: number;
  /** The capsule's move in its body's frame (its length along y), metres. */
  offset?: { x: number; y: number; z: number };
  /** Its share of the total mass, % (the shares are made to sum to the whole). */
  massPercent?: number;
  /** Its joint's ranges to its parent, over the defaults. */
  joint?: RigRagdollJointDef;
};

/**
 * A rig's ragdoll (a `*.rig.json`'s `ragdoll`): its mass, and its segments' overrides over the
 * humanoid defaults ({@link HUMANOID_RAGDOLL_SEGMENTS}).
 */
export type RigRagdollDef = {
  /** The whole ragdoll's mass, kg. Default 70. */
  totalMass?: number;
  /** Its segments' overrides, by segment. */
  segments?: Readonly<Partial<Record<RagdollSegmentId, Readonly<RigRagdollSegmentDef>>>>;
};

/**
 * A segment as a rig's ragdoll makes it: its defaults with the overrides applied, and the capsule's
 * sizes and move when the rig gives them.
 * @internal
 */
export type RagdollSegmentResolved = RagdollSegmentDefault & {
  /** The capsule's radius over the fitted one, metres. */
  radius?: number;
  /** The capsule's half height over the fitted one, metres. */
  halfHeight?: number;
  /** The capsule's move in its body's frame, metres. */
  offset?: readonly [number, number, number];
};

/**
 * The segments a rig's ragdoll makes, by segment.
 * @internal
 */
export type RagdollSegmentTable = Readonly<
  Record<RagdollSegmentId, Readonly<RagdollSegmentResolved>>
>;

const SEGMENT_IDS = new Set<string>(RAGDOLL_SEGMENT_IDS);
const BALL_AXES = ['AngX', 'AngY', 'AngZ'] as const;

/** A range's problem: not two finite numbers in order within -180..180 */
const getRangeProblem = (range: readonly number[]) =>
  range.length !== 2 || !range.every((v) => Number.isFinite(v) && Math.abs(v) <= 180)
    ? 'a range is [min, max], degrees -180 to 180'
    : range[0] > range[1]
      ? 'a range is [min, max]: min ≤ max'
      : undefined;

/** A joint override's problems against its segment's kind of joint */
const getJointProblems = (
  id: RagdollSegmentId,
  joint: Readonly<RigRagdollJointDef>,
  path: string
) => {
  const def = HUMANOID_RAGDOLL_SEGMENTS[id];
  if (!def.joint) return [`${path}: ${id} has no joint (it's the root)`];
  const problems: string[] = [];
  const isHinge = def.joint.type === 'REVOLUTE';
  for (const key of [...BALL_AXES, 'hinge'] as const) {
    const range = joint[key];
    if (range === undefined) continue;
    if ((key === 'hinge') !== isHinge) {
      problems.push(
        `${path}.${key}: ${id}'s joint is ${isHinge ? 'a hinge: give hinge' : 'a ball joint: give AngX, AngY or AngZ'}`
      );
      continue;
    }
    const problem = getRangeProblem(range);
    if (problem) problems.push(`${path}.${key}: ${problem}`);
  }
  return problems;
};

/** Whether the roles map one of a segment's bone roles */
const hasSegmentRole = (def: Readonly<RagdollSegmentDefault>, roles: BoneRoleMap) =>
  def.bone.some((role) => roles[role] !== undefined);

/**
 * The bone roles a ragdoll's required segments need that a rig lacks, one entry a segment (its
 * candidates, `SPINE_3 or SPINE_2 or SPINE_1`); empty when the rig can have a ragdoll.
 * @internal
 */
export const getRagdollLackingRoles = (roles: BoneRoleMap): string[] =>
  RAGDOLL_SEGMENT_IDS.filter(
    (id) =>
      HUMANOID_RAGDOLL_SEGMENTS[id].required &&
      !hasSegmentRole(HUMANOID_RAGDOLL_SEGMENTS[id], roles)
  ).map((id) => HUMANOID_RAGDOLL_SEGMENTS[id].bone.join(' or '));

/**
 * What's wrong with a rig's ragdoll, as `path: problem` lines (the path from the rig's top,
 * `ragdoll.segments.LEFT_HAND.enabled`): an unknown segment, a required one turned off, one turned
 * on that the rig has no role for, a joint on the pelvis, a ball joint's axis on a hinge or a
 * hinge's range on a ball joint, a range out of order, a size or mass not positive, and the roles
 * a ragdoll needs that the rig lacks.
 * @internal
 */
export const getRagdollDefProblems = (
  ragdoll: Readonly<RigRagdollDef>,
  roles: BoneRoleMap
): string[] => {
  const problems: string[] = [];
  if (ragdoll.totalMass !== undefined && !(ragdoll.totalMass > 0)) {
    problems.push('ragdoll.totalMass: the mass is over 0 kg');
  }
  const lacking = getRagdollLackingRoles(roles);
  if (lacking.length) problems.push(`ragdoll: the rig lacks the roles ${lacking.join(', ')}`);
  for (const [key, segment] of Object.entries(ragdoll.segments ?? {})) {
    const path = `ragdoll.segments.${key}`;
    if (!SEGMENT_IDS.has(key)) {
      problems.push(`${path}: no such segment (${RAGDOLL_SEGMENT_IDS.join(', ')})`);
      continue;
    }
    if (!segment) continue;
    const id = key as RagdollSegmentId;
    const def = HUMANOID_RAGDOLL_SEGMENTS[id];
    if (segment.enabled === false && def.required) {
      problems.push(`${path}.enabled: ${id} can't be off: a ragdoll needs it`);
    }
    if (segment.enabled === true && !hasSegmentRole(def, roles)) {
      problems.push(`${path}.enabled: the rig has no role ${def.bone.join(' or ')}`);
    }
    if (segment.radius !== undefined && !(segment.radius > 0)) {
      problems.push(`${path}.radius: the radius is over 0`);
    }
    if (segment.halfHeight !== undefined && !(segment.halfHeight >= 0)) {
      problems.push(`${path}.halfHeight: the half height is 0 or more`);
    }
    if (segment.massPercent !== undefined && !(segment.massPercent > 0)) {
      problems.push(`${path}.massPercent: the share is over 0`);
    }
    if (segment.joint) problems.push(...getJointProblems(id, segment.joint, `${path}.joint`));
  }
  return problems;
};

/** A joint default with an override's ranges over it */
const mergeJoint = (
  joint: RagdollJointDefault | undefined,
  ranges: Readonly<RigRagdollJointDef> | undefined
): RagdollJointDefault | undefined => {
  if (!joint || !ranges) return joint;
  if (joint.type === 'REVOLUTE') {
    return ranges.hinge ? { ...joint, limits: [ranges.hinge[0], ranges.hinge[1]] } : joint;
  }
  const limits = { ...joint.limits };
  for (const axis of BALL_AXES) {
    const range = ranges[axis];
    if (range) limits[axis] = [range[0], range[1]];
  }
  return { ...joint, limits };
};

/**
 * The humanoid segments with a rig's ragdoll over them: each override's keys over its segment's
 * defaults (a joint's ranges over both of the chest's joints, the one on the abdomen and the one on
 * the pelvis). Check the ragdoll with `getRagdollDefProblems` first: what it refuses is
 * merged as given.
 * @internal
 */
export const mergeRagdollSegments = (
  ragdoll: Readonly<RigRagdollDef> | undefined
): RagdollSegmentTable => {
  const overrides = ragdoll?.segments;
  if (!overrides) return HUMANOID_RAGDOLL_SEGMENTS;
  const table = {} as Record<RagdollSegmentId, RagdollSegmentResolved>;
  for (const id of RAGDOLL_SEGMENT_IDS) {
    const def = HUMANOID_RAGDOLL_SEGMENTS[id];
    const over = overrides[id];
    if (!over) {
      table[id] = def;
      continue;
    }
    const { offset } = over;
    table[id] = {
      ...def,
      enabled: over.enabled ?? def.enabled,
      capsule: over.capsule ?? def.capsule,
      massPercent: over.massPercent ?? def.massPercent,
      joint: mergeJoint(def.joint, over.joint),
      jointOnLastParent: mergeJoint(def.jointOnLastParent, over.joint),
      radius: over.radius,
      halfHeight: over.halfHeight,
      offset: offset ? [offset.x, offset.y, offset.z] : undefined,
    };
  }
  return table;
};
