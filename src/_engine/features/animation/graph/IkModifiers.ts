// The IK pose modifiers (p401 D2): `TWO_BONE_IK` and `CHAIN_IK`, on `PoseIK.ts`' solvers, and the
// attach of p404's `HAND_IK` (its frame is `HandIk.ts`').
// - The attach (`createIkModifierParts`): the bones the definition names, each a role (one of
//   `BONE_ROLES`, through the instance's role map) or else a bone's name in the rig; a two-bone
//   limb's three each below the one before (a `HAND_IK`'s its side's arm, its tip a rig socket on
//   the hand, `HAND_SOLVE`); a chain's path from `from` down to `to` (at most
//   `MAX_IK_CHAIN` bones), its joint limits in the path's order (the rig's `limits` over the
//   humanoid defaults, `JointLimits.ts`' records, made once per rig, role map and limits), its tip a
//   point in the end's frame or a rig socket's position on the end bone; the solve's settings
//   written once into the modifier's `solve` array.
// - The frame: the target read (`IkTargets.ts`: unset, the modifier does nothing at weight 0), the
//   chain's mesh written, the solve, and at a weight under 1 each solved bone's local rotation
//   nlerped from the pose's toward the solve's: a target moved toward the end by the weight would
//   swing a two-bone limb all the way to its pole at the smallest weight. The weight is the
//   modifier's × its layer's applied weight (an aim's or a hands layer's, as `AIM_YAW`'s).
// Nothing allocates a frame; no double crosses a call (`values`, the solve arrays, `ikTarget`).
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import type {
  AnimationData,
  AnimationRig,
  RigJointLimitDef,
  RigSocketDef,
} from '../AnimationTypes';
import {
  LAYER_VALUE,
  MODIFIER_VALUE,
  type AnimGraphInstance,
  type AnimModifierInstance,
} from './AnimGraphSeam';
import { BONE_ROLES, type BoneRole, type BoneRoleMap } from './AnimGraphTypes';
import { ikTarget, IK_TARGET, readIkTarget } from './IkTargets';
import { getRigJointLimits } from './JointLimits';
import {
  IK_SOLVE,
  IK_SOLVE_FLOATS,
  JOINT_LIMIT_FLOATS,
  MAX_IK_CHAIN,
  solveCcd,
  solveFabrik,
  solveTwoBonePole,
  TWO_BONE,
  TWO_BONE_FLOATS,
} from './PoseIK';
import { writeChainMesh } from './PoseMath';
import { IK_POLE, IK_SOLVER, type CompiledAnimModifier } from './PoseModifierCompile';

const TRS_FLOATS = 10;

// p404 Phase 1
/**
 * A `HAND_IK`'s `solve` past the two-bone solve's (`TWO_BONE`'s, first): its tip, the socket's
 * position and rotation in the hand's frame (the identity without a tip).
 * @internal
 */
export const HAND_SOLVE = {
  TIP_X: TWO_BONE_FLOATS,
  TIP_Y: TWO_BONE_FLOATS + 1,
  TIP_Z: TWO_BONE_FLOATS + 2,
  TIP_QX: TWO_BONE_FLOATS + 3,
  TIP_QY: TWO_BONE_FLOATS + 4,
  TIP_QZ: TWO_BONE_FLOATS + 5,
  TIP_QW: TWO_BONE_FLOATS + 6,
} as const;

/**
 * Doubles a `HAND_IK`'s `solve` has.
 * @internal
 */
export const HAND_SOLVE_FLOATS = TWO_BONE_FLOATS + 7;

/** The bone roles, for an IK modifier's bone that names one */
const ROLES = new Set<string>(BONE_ROLES);

/** The solved bones' local rotations before the solve, for a weight's blend */
const before = new Float64Array(MAX_IK_CHAIN * 4);

/** What an IK modifier's attach makes, or why it can't */
type IkModifierParts = {
  bones: Int16Array;
  solve: Float64Array;
  limits: Float64Array | null;
  /** Why the modifier stays off on this rig (a `HAND_IK`'s tip socket it lacks), undefined: it
   * runs */
  off?: string;
};

/**
 * What the IK modifiers' attach reads of the rig beyond its bones and roles: its `*.rig.json`'s
 * limits and sockets.
 * @internal
 */
export type IkRigData = {
  readonly limits?: Readonly<Record<string, Readonly<RigJointLimitDef>>>;
  readonly sockets?: Readonly<Record<string, RigSocketDef>>;
};

/**
 * A bone a definition names (a role, else a name) in the rig, or why not.
 * @internal
 */
export const findBone = (rig: AnimationRig, roles: BoneRoleMap | undefined, key: string) => {
  if (ROLES.has(key)) {
    const name = roles?.[key as BoneRole];
    if (name === undefined) {
      return `needs the bone role ${key}${roles ? '' : ": the instance has no role map (its import's *.rig.json, or the roles option)"}`;
    }
    const bone = rig.names.indexOf(name);
    return bone < 0 ? `needs the bone role ${key} ("${name}" isn't in the rig)` : bone;
  }
  const bone = rig.names.indexOf(key);
  return bone < 0 ? `names the bone "${key}", which the rig hasn't` : bone;
};

/** Whether `bone` is `ancestor` or below it */
const isBelow = (parents: Int16Array, bone: number, ancestor: number) => {
  for (let b = bone; b >= 0; b = parents[b]) if (b === ancestor) return true;
  return false;
};

/** A `TWO_BONE_IK`'s (a `HAND_IK`'s) bones and solve settings, or why not */
const createTwoBoneParts = (
  rig: AnimationRig,
  roles: BoneRoleMap | undefined,
  compiled: CompiledAnimModifier,
  floats = TWO_BONE_FLOATS
): IkModifierParts | string => {
  const found = compiled.boneNames.map((key) => findBone(rig, roles, key));
  const problem = found.find((bone) => typeof bone === 'string');
  if (problem !== undefined) return problem as string;
  const [root, mid, end] = found as number[];
  if (
    mid === root ||
    !isBelow(rig.parents, mid, root) ||
    end === mid ||
    !isBelow(rig.parents, end, mid)
  ) {
    return "its root, mid and end bones aren't each below the one before";
  }
  const solve = new Float64Array(floats);
  solve[TWO_BONE.POLE] = compiled.poleKind;
  if (compiled.poleKind === IK_POLE.DIRECTION) {
    const [x, y, z] = compiled.poleDirection;
    solve[TWO_BONE.POLE_X] = x;
    solve[TWO_BONE.POLE_Y] = y;
    solve[TWO_BONE.POLE_Z] = z;
  }
  solve[TWO_BONE.SOFT] = compiled.softReach;
  solve[TWO_BONE.MATCH] = compiled.matchRotation ? 1 : 0;
  return { bones: Int16Array.of(root, mid, end), solve, limits: null };
};

// p405 Phase 2: a `JIGGLE`'s too
/**
 * A modifier's tip (its compiled `tip`, or its `tipSocket`'s position, which must be on `end`) into
 * `out` at `at` (x, y, z, in `end`'s frame): null, or why not (`what` names `end` in it).
 * @internal
 */
export const writeTip = (
  rig: AnimationRig,
  roles: BoneRoleMap | undefined,
  compiled: CompiledAnimModifier,
  data: IkRigData,
  end: number,
  what: string,
  out: Float64Array,
  at: number
) => {
  let [x, y, z] = compiled.tip;
  if (compiled.tipSocket !== null) {
    const socket = data.sockets?.[compiled.tipSocket];
    if (!socket) {
      return `its tip names the socket "${compiled.tipSocket}", which the rig's sockets haven't (its *.rig.json, or the sockets option)`;
    }
    const name = socket.bone ?? (socket.role && roles?.[socket.role]);
    if (name !== rig.names[end]) {
      return `its tip's socket "${compiled.tipSocket}" is on ${name ? `"${name}"` : socket.role}, not on ${what} "${rig.names[end]}"`;
    }
    x = socket.position?.x ?? 0;
    y = socket.position?.y ?? 0;
    z = socket.position?.z ?? 0;
  }
  out[at] = x;
  out[at + 1] = y;
  out[at + 2] = z;
  return null;
};

/**
 * A `CHAIN_IK`'s path (its `from` and `to` in `boneNames`, top first), limits and solve settings
 * (its tip, a point or a socket's position on the end, at `IK_SOLVE.TIP_*`), or why not: a
 * `SPRING_CHAIN`'s too.
 * @internal
 */
export const createChainParts = (
  rig: AnimationRig,
  roles: BoneRoleMap | undefined,
  compiled: CompiledAnimModifier,
  data: IkRigData
): IkModifierParts | string => {
  const from = findBone(rig, roles, compiled.boneNames[0]);
  if (typeof from === 'string') return from;
  const to = findBone(rig, roles, compiled.boneNames[1]);
  if (typeof to === 'string') return to;
  const path: number[] = [];
  for (let b = to; b >= 0; b = rig.parents[b]) {
    path.unshift(b);
    if (b === from) break;
  }
  if (path[0] !== from) return `its to bone isn't from or below it`;
  if (path.length > MAX_IK_CHAIN) {
    return `its chain is ${path.length} bones, past the ${MAX_IK_CHAIN} a chain takes`;
  }
  const solve = new Float64Array(IK_SOLVE_FLOATS);
  solve[IK_SOLVE.ITERATIONS] = compiled.iterations;
  solve[IK_SOLVE.TOLERANCE] = compiled.tolerance;
  solve[IK_SOLVE.MAX_STEP] = compiled.maxStep;
  const tipProblem = writeTip(
    rig,
    roles,
    compiled,
    data,
    to,
    "the chain's end",
    solve,
    IK_SOLVE.TIP_X
  );
  if (tipProblem) return tipProblem;
  // The rig's records by bone, copied into the path's order (the solvers read a link's at its
  // place in the path)
  const records = getRigJointLimits(rig, roles, data.limits);
  const limits = new Float64Array(path.length * JOINT_LIMIT_FLOATS);
  path.forEach((bone, i) =>
    limits.set(
      records.subarray(bone * JOINT_LIMIT_FLOATS, (bone + 1) * JOINT_LIMIT_FLOATS),
      i * JOINT_LIMIT_FLOATS
    )
  );
  return { bones: Int16Array.from(path), solve, limits };
};

// p404 Phase 1
/** A rig socket's rotation (Euler XYZ, degrees) as a quaternion into `out` at `o` */
const writeSocketRotation = (socket: RigSocketDef, out: Float64Array, o: number) => {
  const toHalf = Math.PI / 360;
  const x = (socket.rotation?.x ?? 0) * toHalf;
  const y = (socket.rotation?.y ?? 0) * toHalf;
  const z = (socket.rotation?.z ?? 0) * toHalf;
  const c1 = Math.cos(x);
  const c2 = Math.cos(y);
  const c3 = Math.cos(z);
  const s1 = Math.sin(x);
  const s2 = Math.sin(y);
  const s3 = Math.sin(z);
  out[o] = s1 * c2 * c3 + c1 * s2 * s3;
  out[o + 1] = c1 * s2 * c3 - s1 * c2 * s3;
  out[o + 2] = c1 * c2 * s3 + s1 * s2 * c3;
  out[o + 3] = c1 * c2 * c3 - s1 * s2 * s3;
};

// p404 Phase 2: a tip the rig's sockets lack leaves the hand off, not the graph refused: the
// toolkit graph's hands name sockets a rig of an app's own may not have
/** A `HAND_IK`'s arm and solve settings with its tip (a rig socket on the hand), or why not; a
 * tip the rig's sockets lack leaves it off (`off`) */
const createHandParts = (
  rig: AnimationRig,
  roles: BoneRoleMap | undefined,
  compiled: CompiledAnimModifier,
  data: IkRigData
): IkModifierParts | string => {
  const parts = createTwoBoneParts(rig, roles, compiled, HAND_SOLVE_FLOATS);
  if (typeof parts === 'string') return parts;
  const { solve } = parts;
  solve[HAND_SOLVE.TIP_QW] = 1;
  if (compiled.tipSocket === null) return parts;
  const socket = data.sockets?.[compiled.tipSocket];
  if (!socket) {
    parts.off = `its tip names the socket "${compiled.tipSocket}", which the rig's sockets haven't (its *.rig.json, or the sockets option): it's off`;
    return parts;
  }
  const hand = rig.names[parts.bones[2]];
  const name = socket.bone ?? (socket.role && roles?.[socket.role]);
  if (name !== hand) {
    return `its tip's socket "${compiled.tipSocket}" is on ${name ? `"${name}"` : socket.role}, not on the hand "${hand}"`;
  }
  solve[HAND_SOLVE.TIP_X] = socket.position?.x ?? 0;
  solve[HAND_SOLVE.TIP_Y] = socket.position?.y ?? 0;
  solve[HAND_SOLVE.TIP_Z] = socket.position?.z ?? 0;
  writeSocketRotation(socket, solve, HAND_SOLVE.TIP_QX);
  return parts;
};

/**
 * An IK modifier's bones (a `TWO_BONE_IK`'s root, mid and end, a `HAND_IK`'s arm; a `CHAIN_IK`'s
 * path, top first), its solve array with its settings (a `HAND_IK`'s tip, `HAND_SOLVE`) and a
 * chain's joint limits, or why the rig can't take it.
 * @internal
 */
export const createIkModifierParts = (
  rig: AnimationRig,
  roles: BoneRoleMap | undefined,
  compiled: CompiledAnimModifier,
  data: IkRigData
) =>
  compiled.typeName === 'TWO_BONE_IK'
    ? createTwoBoneParts(rig, roles, compiled)
    : compiled.typeName === 'HAND_IK'
      ? createHandParts(rig, roles, compiled, data)
      : createChainParts(rig, roles, compiled, data);

/** The modifier's weight × its layer's applied weight into `values`; false (its results reset)
 * at 0 or while its target is unset (its target read into `ikTarget` then) */
const readIk = (
  world: ECSWorld,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance
) => {
  const { values } = modifier;
  const compiled = modifier.modifier;
  values[MODIFIER_VALUE.IK_MISS] = NaN;
  values[MODIFIER_VALUE.IK_ITERATIONS] = 0;
  const layerWeight = instance.layers[compiled.layer].values[LAYER_VALUE.WEIGHT];
  const weight =
    values[MODIFIER_VALUE.WEIGHT] * (layerWeight > 1 ? 1 : layerWeight > 0 ? layerWeight : 0);
  values[MODIFIER_VALUE.WEIGHT] = weight;
  if (!(weight > 0) || !readIkTarget(world, data, instance, compiled.target)) {
    values[MODIFIER_VALUE.WEIGHT] = 0;
    return false;
  }
  return true;
};

/**
 * The bones' local rotations into the module's scratch (at most `MAX_IK_CHAIN`; a -1 skipped), for
 * `blendRotations` after a solve.
 * @internal
 */
export const keepRotations = (pose: Float32Array, bones: Int16Array) => {
  for (let i = 0; i < bones.length; i++) {
    if (bones[i] < 0) continue;
    const p = bones[i] * TRS_FLOATS + 3;
    for (let c = 0; c < 4; c++) before[i * 4 + c] = pose[p + c];
  }
};

/**
 * Each bone's local rotation nlerped from what `keepRotations` kept toward the solve's by the
 * weight (`values`; a -1 skipped).
 * @internal
 */
export const blendRotations = (pose: Float32Array, bones: Int16Array, values: Float64Array) => {
  const t = values[MODIFIER_VALUE.WEIGHT];
  for (let i = 0; i < bones.length; i++) {
    if (bones[i] < 0) continue;
    const p = bones[i] * TRS_FLOATS + 3;
    const ax = before[i * 4];
    const ay = before[i * 4 + 1];
    const az = before[i * 4 + 2];
    const aw = before[i * 4 + 3];
    let bx = pose[p];
    let by = pose[p + 1];
    let bz = pose[p + 2];
    let bw = pose[p + 3];
    // The nearer hemisphere
    if (ax * bx + ay * by + az * bz + aw * bw < 0) {
      bx = -bx;
      by = -by;
      bz = -bz;
      bw = -bw;
    }
    const x = ax + (bx - ax) * t;
    const y = ay + (by - ay) * t;
    const z = az + (bz - az) * t;
    const w = aw + (bw - aw) * t;
    const length = Math.sqrt(x * x + y * y + z * z + w * w);
    pose[p] = x / length;
    pose[p + 1] = y / length;
    pose[p + 2] = z / length;
    pose[p + 3] = w / length;
  }
};

/**
 * A `TWO_BONE_IK` for the frame: its limb bent so its end reaches its target (unset: nothing, at
 * weight 0), toward its pole (a pole target unset: the limb's own plane), its end's rotation kept
 * or the target's.
 * @internal
 */
export const applyTwoBoneIk = (
  world: ECSWorld,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  mesh: Float64Array
) => {
  if (!readIk(world, data, instance, modifier)) return;
  const { pose } = data;
  const { parents } = data.rig;
  const { bones, chain, values } = modifier;
  const compiled = modifier.modifier;
  const solve = modifier.solve!;
  solve[TWO_BONE.TARGET_X] = ikTarget[IK_TARGET.X];
  solve[TWO_BONE.TARGET_Y] = ikTarget[IK_TARGET.Y];
  solve[TWO_BONE.TARGET_Z] = ikTarget[IK_TARGET.Z];
  solve[TWO_BONE.END_QX] = ikTarget[IK_TARGET.QX];
  solve[TWO_BONE.END_QY] = ikTarget[IK_TARGET.QY];
  solve[TWO_BONE.END_QZ] = ikTarget[IK_TARGET.QZ];
  solve[TWO_BONE.END_QW] = ikTarget[IK_TARGET.QW];
  if (compiled.poleKind === IK_POLE.POINT) {
    const hasPole = readIkTarget(world, data, instance, compiled.poleTarget);
    solve[TWO_BONE.POLE] = hasPole ? IK_POLE.POINT : IK_POLE.NONE;
    if (hasPole) {
      solve[TWO_BONE.POLE_X] = ikTarget[IK_TARGET.X];
      solve[TWO_BONE.POLE_Y] = ikTarget[IK_TARGET.Y];
      solve[TWO_BONE.POLE_Z] = ikTarget[IK_TARGET.Z];
    }
  }
  writeChainMesh(pose, parents, chain, mesh);
  const isBlended = values[MODIFIER_VALUE.WEIGHT] < 1;
  if (isBlended) keepRotations(pose, bones);
  solveTwoBonePole(pose, parents, mesh, bones[0], bones[1], bones[2], solve);
  values[MODIFIER_VALUE.IK_MISS] = solve[TWO_BONE.MISS];
  if (isBlended) blendRotations(pose, bones, values);
};

/**
 * A `CHAIN_IK` for the frame: its path turned by its solver so its tip reaches its target (unset:
 * nothing, at weight 0), each joint within its limit.
 * @internal
 */
export const applyChainIk = (
  world: ECSWorld,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  mesh: Float64Array
) => {
  if (!readIk(world, data, instance, modifier)) return;
  const { pose, rig } = data;
  const { bones, chain, values } = modifier;
  const solve = modifier.solve!;
  writeChainMesh(pose, rig.parents, chain, mesh);
  const isBlended = values[MODIFIER_VALUE.WEIGHT] < 1;
  if (isBlended) keepRotations(pose, bones);
  if (modifier.modifier.solver === IK_SOLVER.CCD) {
    solveCcd(pose, rig.parents, rig.restTRS, mesh, bones, modifier.limits!, ikTarget, 0, solve);
  } else {
    solveFabrik(pose, rig.parents, rig.restTRS, mesh, bones, modifier.limits!, ikTarget, 0, solve);
  }
  values[MODIFIER_VALUE.IK_MISS] = solve[IK_SOLVE.MISS];
  values[MODIFIER_VALUE.IK_ITERATIONS] = solve[IK_SOLVE.ITERATIONS_USED];
  if (isBlended) blendRotations(pose, bones, values);
};
