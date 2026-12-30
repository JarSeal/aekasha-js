// The joint limits of a rig (p401 Phase 2, p400 D4): the humanoid defaults per role, a rig JSON's
// `limits` over them, and the records the IK solvers read (`PoseIK.ts`' `JOINT_LIMIT`), made once
// per rig at the attach. Import-free but for `PoseIK.ts`.
// - A limit's key is a role when it's one of `BONE_ROLES`, else a bone name; a key naming no bone
//   of the rig is skipped (the gather refuses it in a rig JSON).
// - The defaults fill each role the rig maps and its `limits` doesn't name (by the role or by its
//   bone); an empty limit is a free joint, which takes a default off.
// - A swing-twist joint's twist axis is the bone's length (`writeBoneLengthAxis`): measured from the
//   rest pose, so it holds for a rig whose bones lie along any axis. A hinge's axis is the one its
//   limit names.
// - The defaults are measured on the toolkit's humanoids (`devTools/animation/jointLimitsReport.ts`
//   prints how far they move each role's clip keys): Blender-made rigs, each bone along its +y, the
//   knees and elbows bending about +X (positive), the limbs straight at rest (a T- or A-pose). A
//   rig whose rest bends a limb (MPFB's elbows, about 47°) gives that joint's range itself. Every
//   swing-twist default moves under 2 % of the three humanoids' keys more than 2° (the hands and
//   thighs the most). The fingers and toes are swing-twist, not hinges: their clips' curls are up
//   to 25° off any one axis. The knees and elbows are hinges and move 70-100 % of the keys (a median
//   11-21°, up to 178°), all off their axis: on the UAL clips (and MPFB's, made from them) the thighs
//   and upper arms never twist, so the limbs' twist is on the calves and forearms, which a hinge
//   drops when a solver turns them (only a joint a solve turns is limited, and the two-bone solve,
//   the legs' and arms', limits none).
import type { AnimationRig, RigJointLimitDef } from '../AnimationTypes';
import { BONE_ROLES, type BoneRole, type BoneRoleMap } from './AnimGraphTypes';
import { JOINT_LIMIT_FLOATS, writeJointLimit, type JointLimitInput } from './PoseIK';

/**
 * The engine's joint limits per humanoid role, in degrees against each bone's rest rotation: what a
 * rig with roles gets for each role its `*.rig.json`'s `limits` doesn't name. Hinges about +X for
 * the elbows and knees; swing-twist joints for the rest (the spine, neck, head, eyes, shoulders,
 * upper limbs, hands, fingers, feet and toes), the twist bones twisting only. The hips, the root and
 * the jaw are free. An eye's length is where it looks at rest, the rig's forward: its swing turns it
 * 30° up or down and 35° aside.
 * @remarks Made for Blender-made rigs (each bone along its +y, a knee bending about +X, positive)
 * whose limbs are straight at rest; a rig whose rest bends a limb gives that joint's range itself.
 * The swings are symmetric about the rest: a finger may bend back as far as it curls. A hinge keeps
 * no twist about its bone, which clips whose limbs twist at the calves and forearms have.
 * @example
 * ```json
 * {
 *   "importedAsset": "myHero",
 *   "roles": { "LEFT_LOWER_ARM": "forearm.L" },
 *   "limits": { "LEFT_LOWER_ARM": { "hinge": "X", "twist": [-50, 105] }, "HEAD": {} }
 * }
 * ```
 */
export const HUMANOID_JOINT_LIMITS: Readonly<
  Partial<Record<BoneRole, Readonly<RigJointLimitDef>>>
> = {
  SPINE_1: { swing: [60, 35], twist: [-40, 40] },
  SPINE_2: { swing: [60, 35], twist: [-40, 40] },
  SPINE_3: { swing: [60, 35], twist: [-40, 40] },
  NECK: { swing: [60, 35], twist: [-50, 50] },
  HEAD: { swing: [65, 35], twist: [-65, 65] },
  // p403: an eye looks along the rig's forward at rest (its length, `writeBoneLengthAxis`), up and
  // down about its x, aside about its z, and doesn't roll
  LEFT_EYE: { swing: [30, 35], twist: [-5, 5] },
  RIGHT_EYE: { swing: [30, 35], twist: [-5, 5] },
  LEFT_SHOULDER: { swing: 35, twist: [-20, 20] },
  LEFT_UPPER_ARM: { swing: 120, twist: [-90, 90] },
  LEFT_UPPER_ARM_TWIST: { swing: 0, twist: [-90, 90] },
  LEFT_LOWER_ARM: { hinge: 'X', twist: [-15, 155] },
  LEFT_LOWER_ARM_TWIST: { swing: 0, twist: [-90, 90] },
  LEFT_HAND: { swing: 80, twist: [-110, 110] },
  LEFT_THUMB_1: { swing: 50, twist: [-30, 30] },
  LEFT_THUMB_2: { swing: 45, twist: [-35, 35] },
  LEFT_THUMB_3: { swing: [95, 30], twist: [-20, 20] },
  LEFT_INDEX_1: { swing: [110, 30], twist: [-25, 25] },
  LEFT_INDEX_2: { swing: [110, 30], twist: [-25, 25] },
  LEFT_INDEX_3: { swing: [110, 30], twist: [-25, 25] },
  LEFT_MIDDLE_1: { swing: [110, 30], twist: [-25, 25] },
  LEFT_MIDDLE_2: { swing: [110, 30], twist: [-25, 25] },
  LEFT_MIDDLE_3: { swing: [110, 30], twist: [-25, 25] },
  LEFT_RING_1: { swing: [110, 30], twist: [-25, 25] },
  LEFT_RING_2: { swing: [110, 30], twist: [-25, 25] },
  LEFT_RING_3: { swing: [110, 30], twist: [-25, 25] },
  LEFT_PINKY_1: { swing: [110, 30], twist: [-25, 25] },
  LEFT_PINKY_2: { swing: [110, 30], twist: [-25, 25] },
  LEFT_PINKY_3: { swing: [110, 30], twist: [-25, 25] },
  LEFT_UPPER_LEG: { swing: [130, 90], twist: [-45, 45] },
  LEFT_UPPER_LEG_TWIST: { swing: 0, twist: [-60, 60] },
  LEFT_LOWER_LEG: { hinge: 'X', twist: [-10, 160] },
  LEFT_LOWER_LEG_TWIST: { swing: 0, twist: [-60, 60] },
  LEFT_FOOT: { swing: [95, 55], twist: [-50, 50] },
  LEFT_TOES: { swing: [80, 35], twist: [-20, 20] },
  RIGHT_SHOULDER: { swing: 35, twist: [-20, 20] },
  RIGHT_UPPER_ARM: { swing: 120, twist: [-90, 90] },
  RIGHT_UPPER_ARM_TWIST: { swing: 0, twist: [-90, 90] },
  RIGHT_LOWER_ARM: { hinge: 'X', twist: [-15, 155] },
  RIGHT_LOWER_ARM_TWIST: { swing: 0, twist: [-90, 90] },
  RIGHT_HAND: { swing: 80, twist: [-110, 110] },
  RIGHT_THUMB_1: { swing: 50, twist: [-30, 30] },
  RIGHT_THUMB_2: { swing: 45, twist: [-35, 35] },
  RIGHT_THUMB_3: { swing: [95, 30], twist: [-20, 20] },
  RIGHT_INDEX_1: { swing: [110, 30], twist: [-25, 25] },
  RIGHT_INDEX_2: { swing: [110, 30], twist: [-25, 25] },
  RIGHT_INDEX_3: { swing: [110, 30], twist: [-25, 25] },
  RIGHT_MIDDLE_1: { swing: [110, 30], twist: [-25, 25] },
  RIGHT_MIDDLE_2: { swing: [110, 30], twist: [-25, 25] },
  RIGHT_MIDDLE_3: { swing: [110, 30], twist: [-25, 25] },
  RIGHT_RING_1: { swing: [110, 30], twist: [-25, 25] },
  RIGHT_RING_2: { swing: [110, 30], twist: [-25, 25] },
  RIGHT_RING_3: { swing: [110, 30], twist: [-25, 25] },
  RIGHT_PINKY_1: { swing: [110, 30], twist: [-25, 25] },
  RIGHT_PINKY_2: { swing: [110, 30], twist: [-25, 25] },
  RIGHT_PINKY_3: { swing: [110, 30], twist: [-25, 25] },
  RIGHT_UPPER_LEG: { swing: [130, 90], twist: [-45, 45] },
  RIGHT_UPPER_LEG_TWIST: { swing: 0, twist: [-60, 60] },
  RIGHT_LOWER_LEG: { hinge: 'X', twist: [-10, 160] },
  RIGHT_LOWER_LEG_TWIST: { swing: 0, twist: [-60, 60] },
  RIGHT_FOOT: { swing: [95, 55], twist: [-50, 50] },
  RIGHT_TOES: { swing: [80, 35], twist: [-20, 20] },
};

/** The fingers, each with its three joints */
const FINGERS = ['THUMB', 'INDEX', 'MIDDLE', 'RING', 'PINKY'] as const;

/** The next roles' table, made on first use (nothing runs at module load) */
let nextRoles: Partial<Record<BoneRole, readonly BoneRole[]>> | undefined;

/**
 * The roles a role's bone points at, first mapped first: the next joint of its chain (the lower
 * leg's the foot, through a twist bone). An empty list ends a chain (the head, the toes, a finger's
 * tip): its length continues the line from its parent. Undefined for a role off the chains (the
 * root).
 */
const getNextRoles = (role: BoneRole) => {
  if (!nextRoles) {
    const table: Partial<Record<BoneRole, readonly BoneRole[]>> = {
      HIPS: ['SPINE_1', 'SPINE_2', 'SPINE_3', 'NECK'],
      SPINE_1: ['SPINE_2', 'SPINE_3', 'NECK'],
      SPINE_2: ['SPINE_3', 'NECK'],
      SPINE_3: ['NECK', 'HEAD'],
      NECK: ['HEAD'],
      HEAD: [],
    };
    for (const side of ['LEFT', 'RIGHT'] as const) {
      const sided = (name: string) => `${side}_${name}` as BoneRole;
      const chain = (from: string, ...to: string[]) => (table[sided(from)] = to.map(sided));
      chain('SHOULDER', 'UPPER_ARM');
      chain('UPPER_ARM', 'LOWER_ARM');
      chain('UPPER_ARM_TWIST', 'LOWER_ARM');
      chain('LOWER_ARM', 'HAND');
      chain('LOWER_ARM_TWIST', 'HAND');
      chain('HAND', 'MIDDLE_1', 'INDEX_1', 'RING_1');
      for (const finger of FINGERS) {
        chain(`${finger}_1`, `${finger}_2`);
        chain(`${finger}_2`, `${finger}_3`);
        chain(`${finger}_3`);
      }
      chain('UPPER_LEG', 'LOWER_LEG');
      chain('UPPER_LEG_TWIST', 'LOWER_LEG');
      chain('LOWER_LEG', 'FOOT');
      chain('LOWER_LEG_TWIST', 'FOOT');
      chain('FOOT', 'TOES');
      chain('TOES');
    }
    nextRoles = table;
  }
  return nextRoles[role];
};

/** The bone roles, for a limit's key that names one */
const ROLES = new Set<string>(BONE_ROLES);

const TRS_FLOATS = 10;
const DEGREES = Math.PI / 180;

/**
 * A rig's bones as its limits read them: their names, parents and rest transforms.
 * @internal
 */
export type JointLimitRig = Pick<AnimationRig, 'names' | 'parents' | 'restTRS'>;

/**
 * A bone's limit as the rig resolves it: the limit, the key that gave it (a role or the bone's
 * name) and whether it's the humanoid default.
 * @internal
 */
export type ResolvedJointLimit = {
  readonly limit: Readonly<RigJointLimitDef>;
  readonly key: string;
  readonly isDefault: boolean;
};

/**
 * Each bone's limit (by the rig's index; undefined for a free joint): the defaults for the roles
 * the rig maps, then its `limits` by role or bone name over them (a key naming no bone skipped).
 * @internal
 */
export const resolveRigJointLimits = (
  rig: Pick<JointLimitRig, 'names'>,
  roles: BoneRoleMap | undefined,
  limits: Readonly<Record<string, Readonly<RigJointLimitDef>>> | undefined,
  defaults: Readonly<Partial<Record<BoneRole, Readonly<RigJointLimitDef>>>> = HUMANOID_JOINT_LIMITS
) => {
  const resolved: (ResolvedJointLimit | undefined)[] = new Array(rig.names.length);
  const indexOf = new Map(rig.names.map((name, i) => [name, i]));
  for (const [role, limit] of Object.entries(defaults) as [BoneRole, RigJointLimitDef][]) {
    const name = roles?.[role];
    const bone = name === undefined ? undefined : indexOf.get(name);
    if (bone !== undefined) resolved[bone] = { limit, key: role, isDefault: true };
  }
  for (const [key, limit] of Object.entries(limits ?? {})) {
    const name = ROLES.has(key) ? roles?.[key as BoneRole] : key;
    const bone = name === undefined ? undefined : indexOf.get(name);
    if (bone !== undefined) resolved[bone] = { limit, key, isDefault: false };
  }
  return resolved;
};

/** `out` = the rest translation of `bone` in `ancestor`'s frame (`bone` below it), false when it
 * isn't below it */
const writeRestPositionIn = (
  rig: JointLimitRig,
  bone: number,
  ancestor: number,
  out: [number, number, number]
) => {
  const trs = rig.restTRS;
  let o = bone * TRS_FLOATS;
  let x = trs[o];
  let y = trs[o + 1];
  let z = trs[o + 2];
  for (let n = rig.parents[bone]; n !== ancestor; n = rig.parents[n]) {
    if (n < 0) return false;
    // Into the parent's frame: its scale, its rotation, its translation
    o = n * TRS_FLOATS;
    const sx = x * trs[o + 7];
    const sy = y * trs[o + 8];
    const sz = z * trs[o + 9];
    const qx = trs[o + 3];
    const qy = trs[o + 4];
    const qz = trs[o + 5];
    const qw = trs[o + 6];
    // v + 2 q × (q × v + w v)
    const cx = qy * sz - qz * sy + qw * sx;
    const cy = qz * sx - qx * sz + qw * sy;
    const cz = qx * sy - qy * sx + qw * sz;
    x = sx + 2 * (qy * cz - qz * cy) + trs[o];
    y = sy + 2 * (qz * cx - qx * cz) + trs[o + 1];
    z = sz + 2 * (qx * cy - qy * cx) + trs[o + 2];
  }
  out[0] = x;
  out[1] = y;
  out[2] = z;
  return true;
};

/** `out` = the line from `bone`'s parent to it, in its own frame (its rest rotation's inverse on its
 * rest translation) */
const writeParentLine = (rig: JointLimitRig, bone: number, out: [number, number, number]) => {
  const o = bone * TRS_FLOATS;
  const x = rig.restTRS[o];
  const y = rig.restTRS[o + 1];
  const z = rig.restTRS[o + 2];
  const qx = -rig.restTRS[o + 3];
  const qy = -rig.restTRS[o + 4];
  const qz = -rig.restTRS[o + 5];
  const qw = rig.restTRS[o + 6];
  const cx = qy * z - qz * y + qw * x;
  const cy = qz * x - qx * z + qw * y;
  const cz = qx * y - qy * x + qw * z;
  out[0] = x + 2 * (qy * cz - qz * cy);
  out[1] = y + 2 * (qz * cx - qx * cz);
  out[2] = z + 2 * (qx * cy - qy * cx);
};

// p403
/**
 * Writes the rig's forward (+z in the root's space, where a rig faces) in a bone's own frame at the
 * rest pose into `out` (its rest rotations composed up to the top, inverted; scales left out): where
 * an eye looks at rest, the look's axis of a `LOOK_AT`'s head and eyes.
 * @internal
 */
export const writeRigForwardIn = (
  rig: JointLimitRig,
  bone: number,
  out: [number, number, number]
) => {
  out[0] = 0;
  out[1] = 0;
  out[2] = 1;
  // Down the chain from the top: each rotation's inverse in turn, the top's first
  const path: number[] = [];
  for (let n = bone; n >= 0; n = rig.parents[n]) path.push(n);
  for (let i = path.length - 1; i >= 0; i--) {
    const o = path[i] * TRS_FLOATS;
    const qx = -rig.restTRS[o + 3];
    const qy = -rig.restTRS[o + 4];
    const qz = -rig.restTRS[o + 5];
    const qw = rig.restTRS[o + 6];
    const [x, y, z] = out;
    const cx = qy * z - qz * y + qw * x;
    const cy = qz * x - qx * z + qw * y;
    const cz = qx * y - qy * x + qw * z;
    out[0] = x + 2 * (qy * cz - qz * cy);
    out[1] = y + 2 * (qz * cx - qx * cz);
    out[2] = z + 2 * (qx * cy - qy * cx);
  }
  return out;
};

/** Normalizes `v` in place; false (left alone) when it has no length */
const normalize = (v: [number, number, number]) => {
  const length = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  if (length < 1e-9) return false;
  v[0] /= length;
  v[1] /= length;
  v[2] /= length;
  return true;
};

/**
 * Writes a bone's length into `out` (a unit vector in its own frame, its rest pose's): a role's,
 * the direction to the first of its next roles' bones the rig maps below it (the lower leg's to the
 * foot); a role ending a chain (the head, the toes, a finger's tip), the line from its parent
 * continued; an eye, the rig's forward (where it looks at rest); else the direction to its child,
 * to the mean of its children, the line from its parent continued, else +y. A swing-twist limit's
 * twist axis.
 * @internal
 */
export const writeBoneLengthAxis = (
  rig: JointLimitRig,
  roles: BoneRoleMap | undefined,
  bone: number,
  out: [number, number, number]
) => {
  const name = rig.names[bone];
  if (roles && (roles.LEFT_EYE === name || roles.RIGHT_EYE === name)) {
    if (normalize(writeRigForwardIn(rig, bone, out))) return out;
  }
  const role = roles && BONE_ROLES.find((r) => roles[r] === name && getNextRoles(r) !== undefined);
  const next = role ? getNextRoles(role) : undefined;
  if (next) {
    for (const nextRole of next) {
      const nextName = roles![nextRole];
      const target = nextName === undefined ? -1 : rig.names.indexOf(nextName);
      if (target >= 0 && writeRestPositionIn(rig, target, bone, out) && normalize(out)) return out;
    }
    if (!next.length) {
      writeParentLine(rig, bone, out);
      if (normalize(out)) return out;
    }
  }
  let x = 0;
  let y = 0;
  let z = 0;
  let children = 0;
  for (let child = 0; child < rig.parents.length; child++) {
    if (rig.parents[child] !== bone) continue;
    x += rig.restTRS[child * TRS_FLOATS];
    y += rig.restTRS[child * TRS_FLOATS + 1];
    z += rig.restTRS[child * TRS_FLOATS + 2];
    children++;
  }
  out[0] = x;
  out[1] = y;
  out[2] = z;
  if (children && normalize(out)) return out;
  writeParentLine(rig, bone, out);
  if (normalize(out)) return out;
  out[0] = 0;
  out[1] = 1;
  out[2] = 0;
  return out;
};

/** A hinge's axis by name */
const HINGE_AXES = {
  X: [1, 0, 0],
  Y: [0, 1, 0],
  Z: [0, 0, 1],
} as const satisfies Record<NonNullable<RigJointLimitDef['hinge']>, readonly number[]>;

/**
 * A limit in degrees as the record's input in radians, its twist axis the bone's length: a hinge
 * about its axis, a swing-twist joint, or (empty) a free one.
 * @internal
 */
export const toJointLimitInput = (
  limit: Readonly<RigJointLimitDef>,
  axis: readonly [number, number, number]
): JointLimitInput => {
  const twist = limit.twist && ([limit.twist[0] * DEGREES, limit.twist[1] * DEGREES] as const);
  if (limit.hinge) return { kind: 'HINGE', axis: HINGE_AXES[limit.hinge], twist };
  if (limit.swing === undefined && !twist) return { kind: 'FREE' };
  const { swing } = limit;
  return {
    kind: 'SWING_TWIST',
    axis,
    swing:
      swing === undefined
        ? undefined
        : typeof swing === 'number'
          ? swing * DEGREES
          : [swing[0] * DEGREES, swing[1] * DEGREES],
    twist,
  };
};

/**
 * A rig's joint limit records (`JOINT_LIMIT_FLOATS` a bone, by the rig's index; a free joint's
 * kind 0): the defaults for the roles it maps and its `limits` over them, each swing-twist joint's
 * twist axis its bone's length. Made once per rig and role map (at the attach).
 * @internal
 */
export const createRigJointLimits = (
  rig: JointLimitRig,
  roles: BoneRoleMap | undefined,
  limits: Readonly<Record<string, Readonly<RigJointLimitDef>>> | undefined,
  defaults?: Readonly<Partial<Record<BoneRole, Readonly<RigJointLimitDef>>>>
) => {
  const records = new Float64Array(rig.names.length * JOINT_LIMIT_FLOATS);
  const axis: [number, number, number] = [0, 1, 0];
  resolveRigJointLimits(rig, roles, limits, defaults).forEach((resolved, bone) => {
    if (!resolved) return;
    writeBoneLengthAxis(rig, roles, bone, axis);
    writeJointLimit(records, bone * JOINT_LIMIT_FLOATS, toJointLimitInput(resolved.limit, axis));
  });
  return records;
};

/** A missing role map's or limits' key in the cache */
const NONE = {};
/** The records by rig, role map and limits (each object's identity: the scene's data's) */
const recordsCache = new WeakMap<JointLimitRig, WeakMap<object, WeakMap<object, Float64Array>>>();

// p401 Phase 3
/**
 * {@link createRigJointLimits} with the humanoid defaults, made once per rig, role map and limits
 * (by their identity: the scene's data gives the same objects on every visit) and shared by every
 * instance on them: the solvers only read them.
 * @internal
 */
export const getRigJointLimits = (
  rig: JointLimitRig,
  roles: BoneRoleMap | undefined,
  limits: Readonly<Record<string, Readonly<RigJointLimitDef>>> | undefined
) => {
  let byRoles = recordsCache.get(rig);
  if (!byRoles) recordsCache.set(rig, (byRoles = new WeakMap()));
  let byLimits = byRoles.get(roles ?? NONE);
  if (!byLimits) byRoles.set(roles ?? NONE, (byLimits = new WeakMap()));
  let records = byLimits.get(limits ?? NONE);
  if (!records) byLimits.set(limits ?? NONE, (records = createRigJointLimits(rig, roles, limits)));
  return records;
};
