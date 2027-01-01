// p406 Phase 2 (section 4)
/**
 * The animation editor's edits of a rig's ragdoll, pure: the segment a bone is in (the one it
 * starts, else the body carrying it), a segment's values as the plan made them and as the rig
 * overrides them, and the rig's `ragdoll` with one value changed. The Skeleton tab's Ragdoll folder
 * writes them through `editAsset`, the rig's whole `ragdoll` an edit.
 *
 * A value equal to its default is left out, and an emptied segment, `segments` and `ragdoll` are
 * taken out (a rig without `ragdoll` has the defaults). The segments are written in the table's
 * order and their keys in the schema's, so the file reads the same whatever order they were set in.
 */
import type { BoneRoleMap } from '../../graph/AnimGraphTypes';
import type { RagdollBodyPlan, RagdollJointPlan, RagdollPlan } from '../../ragdoll/RagdollPlan';
import {
  mergeRagdollSegments,
  type RagdollSegmentResolved,
  type RigRagdollDef,
  type RigRagdollJointDef,
  type RigRagdollSegmentDef,
} from '../../ragdoll/RagdollOverrides';
import {
  HUMANOID_RAGDOLL_SEGMENTS,
  RAGDOLL_SEGMENT_IDS,
  type RagdollJointDefault,
  type RagdollSegmentId,
} from '../../ragdoll/RagdollSegments';

/** A ragdoll's mass without the rig's or the options' (kg). */
export const DEFAULT_RAGDOLL_MASS = 70;

/** A segment override's keys in the schema's order. */
const SEGMENT_KEYS = [
  'enabled',
  'capsule',
  'radius',
  'halfHeight',
  'offset',
  'massPercent',
  'joint',
] as const satisfies readonly (keyof RigRagdollSegmentDef)[];

/** A joint override's keys: a ball joint's axes, a hinge's range. */
export type RagdollRangeKey = keyof RigRagdollJointDef;
const RANGE_KEYS = ['AngX', 'AngY', 'AngZ', 'hinge'] as const satisfies readonly RagdollRangeKey[];

/** Where a bone is in a ragdoll. */
export type BoneRagdollSegment = {
  /** The segment the Ragdoll folder edits: the one the bone starts, else the one whose body carries
   * it; null for none (a bone above the pelvis) */
  segment: RagdollSegmentId | null;
  /** That segment's body in the plan, -1 without one (off, no bone for it, no plan) */
  body: number;
  /** The body carrying the bone, -1 for none */
  carrier: number;
};

/**
 * The segment a bone starts: the first of the table's whose first mapped role (one the rig has a
 * bone for) is the bone, a required one over another (one spine bone starts the chest, not the
 * abdomen). Null for none.
 */
export const getStartedSegment = (
  bone: string,
  roles: BoneRoleMap | undefined,
  boneNames: readonly string[]
): RagdollSegmentId | null => {
  let found: RagdollSegmentId | null = null;
  for (const id of RAGDOLL_SEGMENT_IDS) {
    const def = HUMANOID_RAGDOLL_SEGMENTS[id];
    let first: string | undefined;
    for (const role of def.bone) {
      const name = roles?.[role];
      if (name !== undefined && boneNames.includes(name)) {
        first = name;
        break;
      }
    }
    if (first !== bone) continue;
    if (def.required) return id;
    found ??= id;
  }
  return found;
};

/** Where a bone (its index and name) is in a rig's ragdoll plan (see `BoneRagdollSegment`). */
export const getBoneRagdollSegment = (
  bone: { index: number; name: string },
  roles: BoneRoleMap | undefined,
  boneNames: readonly string[],
  plan: RagdollPlan | undefined
): BoneRagdollSegment => {
  const started = getStartedSegment(bone.name, roles, boneNames);
  const carrier = plan?.bodies.findIndex((body) => body.bones.includes(bone.index)) ?? -1;
  const segment = started ?? plan?.bodies[carrier]?.segment ?? null;
  const body = segment && plan ? plan.bodies.findIndex((b) => b.segment === segment) : -1;
  return { segment, body, carrier };
};

/** A segment as the Ragdoll folder shows it. */
export type RagdollSegmentView = {
  id: RagdollSegmentId;
  /** Its defaults with the rig's overrides over them */
  def: Readonly<RagdollSegmentResolved>;
  /** The rig's overrides of it, undefined for none */
  override: Readonly<RigRagdollSegmentDef> | undefined;
  /** Its body in the plan, undefined without one */
  body: RagdollBodyPlan | undefined;
  /** Its joint to its parent in the plan, undefined without one */
  joint: RagdollJointPlan | undefined;
  /** The joint that applies, with the overrides: the plan's (the chest's whole spine's on the
   * pelvis), else its default's; undefined for the pelvis */
  jointDef: RagdollJointDefault | undefined;
  /** The chest on the pelvis (no abdomen): its one joint holds the whole spine's range */
  isWholeSpine: boolean;
};

/** A segment of a rig's ragdoll and its plan (see `RagdollSegmentView`). */
export const getRagdollSegmentView = (
  id: RagdollSegmentId,
  ragdoll: Readonly<RigRagdollDef> | undefined,
  plan: RagdollPlan | undefined
): RagdollSegmentView => {
  const def = mergeRagdollSegments(ragdoll)[id];
  const bodyIndex = plan ? plan.bodies.findIndex((body) => body.segment === id) : -1;
  const body = plan?.bodies[bodyIndex];
  const joint = plan?.joints.find((j) => j.child === bodyIndex);
  const isWholeSpine =
    id === 'CHEST' && body !== undefined && plan!.bodies[body.parent]?.segment === 'PELVIS';
  return {
    id,
    def,
    override: ragdoll?.segments?.[id],
    body,
    joint,
    jointDef: (isWholeSpine && def.jointOnLastParent) || def.joint,
    isWholeSpine,
  };
};

/** A segment override's value is its default: the key can go */
const isDefaultValue = (
  id: RagdollSegmentId,
  key: keyof RigRagdollSegmentDef,
  value: unknown
): boolean => {
  const def = HUMANOID_RAGDOLL_SEGMENTS[id];
  if (key === 'enabled') return value === def.enabled;
  if (key === 'capsule') return value === def.capsule;
  if (key === 'massPercent') return value === def.massPercent;
  if (key === 'offset') {
    const { x, y, z } = value as { x: number; y: number; z: number };
    return x === 0 && y === 0 && z === 0;
  }
  if (key === 'joint') return !Object.keys(value as object).length;
  return false;
};

/** An object with its known keys in order, then any other it has */
const ordered = <T extends object>(value: T, keys: readonly string[]): T => {
  const out: Record<string, unknown> = {};
  const from = value as Record<string, unknown>;
  for (const key of keys) if (from[key] !== undefined) out[key] = from[key];
  for (const key of Object.keys(from))
    if (!(key in out) && from[key] !== undefined) out[key] = from[key];
  return out as T;
};

/** A ragdoll with one segment's overrides replaced (empty: taken out), tidied */
const withSegment = (
  ragdoll: Readonly<RigRagdollDef> | undefined,
  id: RagdollSegmentId,
  segment: RigRagdollSegmentDef
): RigRagdollDef | undefined => {
  const segments: Record<string, RigRagdollSegmentDef> = { ...ragdoll?.segments };
  if (Object.keys(segment).length) segments[id] = ordered(segment, SEGMENT_KEYS);
  else delete segments[id];
  const next: RigRagdollDef = { ...ragdoll };
  if (Object.keys(segments).length) next.segments = ordered(segments, RAGDOLL_SEGMENT_IDS);
  else delete next.segments;
  return Object.keys(next).length ? ordered(next, ['totalMass', 'segments']) : undefined;
};

/**
 * A rig's ragdoll with one key of a segment's overrides set (undefined, or its default, takes it
 * out); undefined when nothing is left (the rig's `ragdoll` key taken out).
 */
export const setRagdollSegmentValue = <K extends keyof RigRagdollSegmentDef>(
  ragdoll: Readonly<RigRagdollDef> | undefined,
  id: RagdollSegmentId,
  key: K,
  value: RigRagdollSegmentDef[K] | undefined
): RigRagdollDef | undefined => {
  const segment: RigRagdollSegmentDef = { ...ragdoll?.segments?.[id] };
  if (value === undefined || isDefaultValue(id, key, value)) delete segment[key];
  else segment[key] = value;
  return withSegment(ragdoll, id, segment);
};

/** The default joint whose range a segment's override is measured against */
const getDefaultJoint = (id: RagdollSegmentId, isWholeSpine: boolean) => {
  const def = HUMANOID_RAGDOLL_SEGMENTS[id];
  return (isWholeSpine && def.jointOnLastParent) || def.joint;
};

/** A joint default's range for a key: a ball joint's axis, a hinge's range */
export const getJointRange = (
  joint: RagdollJointDefault | undefined,
  key: RagdollRangeKey
): readonly [number, number] | undefined => {
  if (!joint) return undefined;
  if (joint.type === 'REVOLUTE') return key === 'hinge' ? joint.limits : undefined;
  return key === 'hinge' ? undefined : joint.limits[key];
};

/**
 * A rig's ragdoll with one of a segment's joint ranges set, degrees rounded to whole ones
 * (undefined, or its default, takes it out).
 * @param isWholeSpine the chest on the pelvis: its default is the whole spine's range
 */
export const setRagdollJointRange = (
  ragdoll: Readonly<RigRagdollDef> | undefined,
  id: RagdollSegmentId,
  key: RagdollRangeKey,
  range: readonly [number, number] | undefined,
  isWholeSpine = false
): RigRagdollDef | undefined => {
  const joint: RigRagdollJointDef = { ...ragdoll?.segments?.[id]?.joint };
  const rounded = range && ([Math.round(range[0]), Math.round(range[1])] as const);
  const fallback = getJointRange(getDefaultJoint(id, isWholeSpine), key);
  if (!rounded || (fallback && rounded[0] === fallback[0] && rounded[1] === fallback[1])) {
    delete joint[key];
  } else joint[key] = rounded;
  const next = ordered(joint, RANGE_KEYS);
  return setRagdollSegmentValue(ragdoll, id, 'joint', Object.keys(next).length ? next : undefined);
};

/** A rig's ragdoll without a segment's overrides. */
export const resetRagdollSegment = (
  ragdoll: Readonly<RigRagdollDef> | undefined,
  id: RagdollSegmentId
): RigRagdollDef | undefined => withSegment(ragdoll, id, {});

/** A rig's ragdoll with a segment's capsule fitted again: its size and move taken out. */
export const fitRagdollSegment = (
  ragdoll: Readonly<RigRagdollDef> | undefined,
  id: RagdollSegmentId
): RigRagdollDef | undefined => {
  const { radius: _r, halfHeight: _h, offset: _o, ...rest } = ragdoll?.segments?.[id] ?? {};
  return withSegment(ragdoll, id, rest);
};

/** A rig's ragdoll with its total mass set (undefined, or the default 70 kg, takes it out). */
export const setRagdollMass = (
  ragdoll: Readonly<RigRagdollDef> | undefined,
  mass: number | undefined
): RigRagdollDef | undefined => {
  const next: RigRagdollDef = { ...ragdoll };
  if (mass === undefined || mass === DEFAULT_RAGDOLL_MASS) delete next.totalMass;
  else next.totalMass = mass;
  return Object.keys(next).length ? ordered(next, ['totalMass', 'segments']) : undefined;
};

/** Whether a segment's capsule has a size or a move of the rig's. */
export const hasRigSize = (override: Readonly<RigRagdollSegmentDef> | undefined) =>
  override?.radius !== undefined ||
  override?.halfHeight !== undefined ||
  override?.offset !== undefined;

const cm = (metres: number) => `${(metres * 100).toFixed(1)} cm`;

/** The rig's bone a segment starts at: its first role the rig has a bone for, -1 for none. */
export const getSegmentBone = (
  id: RagdollSegmentId,
  roles: BoneRoleMap | undefined,
  boneNames: readonly string[]
) => {
  for (const role of HUMANOID_RAGDOLL_SEGMENTS[id].bone) {
    const name = roles?.[role];
    const index = name === undefined ? -1 : boneNames.indexOf(name);
    if (index >= 0) return index;
  }
  return -1;
};

/**
 * A segment's body in a line or two: its mass and capsule, and the bones it carries; or why it has
 * none: off (its bones in another body), the rig without a bone for it, its bone another segment's,
 * the plan's error.
 * @param error the plan's error, when there's no plan
 */
export const describeRagdollSegment = (
  view: RagdollSegmentView,
  plan: RagdollPlan | undefined,
  rig: { roles: BoneRoleMap | undefined; boneNames: readonly string[] },
  error?: string
): string => {
  const { body, def, override, id } = view;
  if (!plan) return `No plan: ${error ?? 'the model has no rig JSON'}`;
  if (!body) {
    const bone = getSegmentBone(id, rig.roles, rig.boneNames);
    if (bone < 0) return `Not in the plan: the rig has no ${def.bone.join(' or ')}`;
    if (!def.enabled) {
      const carrier = plan.bodies.find((b) => b.bones.includes(bone));
      return `Off: its bones in ${carrier?.segment ?? 'no body'}`;
    }
    const other = getStartedSegment(rig.boneNames[bone], rig.roles, rig.boneNames);
    return `Not in the plan: its bone ${rig.boneNames[bone]} starts ${other ?? 'another segment'}`;
  }
  const shape = def.capsule === 'ACROSS' ? 'across the body' : 'along its bones';
  const size = hasRigSize(override) ? "the rig's size" : `fitted to ${body.vertexCount} vertices`;
  const bones = body.bones.map((b) => rig.boneNames[b] ?? `#${b}`).join(', ');
  return (
    `${body.mass.toFixed(2)} kg, a capsule ${cm(body.radius)} × ${cm(body.halfHeight)} ` +
    `(radius × half height) ${shape}, ${size}\ncarries ${bones}`
  );
};

/** A range in a line: "±60°", "-120° to 45°" */
export const formatRagdollRange = ([min, max]: readonly [number, number]) =>
  min === -max ? `±${max}°` : `${min}° to ${max}°`;

/** A joint in a line: "ball: twist ±60°, swing Y -120° to 45°, swing Z -20° to 90°", "hinge 0°
 * to 145°", "none (the root)". */
export const formatRagdollJoint = (joint: RagdollJointDefault | undefined) => {
  if (!joint) return 'none (the root)';
  if (joint.type === 'REVOLUTE') return `hinge ${formatRagdollRange(joint.limits)}`;
  const { AngX, AngY, AngZ } = joint.limits;
  return `ball: twist ${formatRagdollRange(AngX)}, swing Y ${formatRagdollRange(AngY)}, swing Z ${formatRagdollRange(AngZ)}`;
};
