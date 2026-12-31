// The animation graph's pose modifiers (p385 L12, p380 D10): data in a graph's `modifiers`, run in
// their order on the pose the layers made, before the bones are written (`AnimGraphRuntime.ts`'
// `evaluate`). Each names its bones by role; the attach resolves them on the rig
// (`createPoseModifiers`: a missing one refuses the graph) and makes the scratch they share.
// - `STRIDE_WARP`: the share of the body's speed its layer's speed match left over (the layer's
//   `strideRatios`, by its active AnimStates' weights) taken up by the legs: each foot's distance
//   from the hips along the direction its clips travel scaled by it, the pelvis lowered as far as
//   the longer stride needs (each leg's reach its length × `REACH`, or its stretch now if more), the
//   legs bent to their feet (`PoseMath.ts`' two-bone solve), the feet's heights and rotations kept.
// - `ORIENTATION_WARP`: the hips (and so the legs) turned about the root's up toward the move, by
//   the move's angle to the visual (its `direction` is in the body's facing, so less the drift's
//   yaw: a visual a `HOLD`, `CLIP` or `TRAVEL` AnimState turned away from the body) less the
//   clips' (their root motion's directions by their weights), up to its
//   largest turn, × the moving clips' share, the spine bones turned back in even steps so the last
//   keeps its rotation in the root's space: the chest keeps the facing.
// - `FOOT_LOCK` and `FOOT_IK` (p385 L33, L34): `FootModifiers.ts`; a `FOOT_IK`'s casts per foot
//   (p402) `FootCasts.ts`, made here at the attach.
// - `AIM_YAW` (p386 U13): the spine turned about the root's up toward the aim (its value less the
//   drift's yaw, clamped, × its weight and its layer's applied weight) in even shares, so the
//   last spine bone and what hangs from it turn by the whole angle; the hips aren't touched.
// - `TWO_BONE_IK` and `CHAIN_IK` (p401 D2): `IkModifiers.ts`, their bones by role or by name.
// - `LIMB_CLAMP` (p402): `LimbClamp.ts`, its roles all optional (a limb the rig doesn't map whole
//   isn't clamped).
// - `LOOK_AT` (p403): `LookAt.ts`, the head required, the spine, the neck and the eyes optional; its
//   limits and its look's axes made here at the attach.
// - `AIM_IK` (p403): `AimIk.ts`, `AIM_YAW`'s spine, after it: a held item's barrel onto the aim.
// - `HAND_IK` (p404): `HandIk.ts`, an arm by side, made as a `TWO_BONE_IK` with its tip socket
//   (`IkModifiers.ts`): a hand onto a grip, weighted by its AnimStates and its clips' curves.
// - `SPRING_CHAIN` (p405): `SpringChain.ts`, `CHAIN_IK`'s path and limits, its colliders' bones in
//   its chain's mesh: a tail, a tentacle, a strap following the motion, its points a verlet chain
//   in the world at a fixed rate, its bones turned onto them by FABRIK's forward pass.
// - `JIGGLE` (p405 Phase 2): `Jiggle.ts`, one bone by role or name on a damped spring from its pose
//   (`JiggleSpring.ts`): an ear, a pouch, a soft part.
// - Each modifier's applied weight (p403 Phase 3, `applied`): its value eased linearly toward the
//   weight's value at its `weightBlendTime`'s rate (at once without one, after a settle and the
//   first time), so a gate on a Var or a Fact fades it in and out; skipped while it's 0. A
//   `HAND_IK`'s value is its weight × its share (p404 Phase 3), so its AnimStates' switches ease
//   too; skipped, it keeps the share and its gap NaN (the Animation section's reason).
// The direction a `STRIDE_WARP` scales along is the clips' turned by the `ORIENTATION_WARP`s before
// it, so the two go in either order. Nothing allocates, and no double crosses a call (each
// modifier's weight and results go through its `values`).
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import type { AnimationData, AnimationRig } from '../AnimationTypes';
import { AIM_STATE_FLOATS, applyAimIk } from './AimIk';
import { ANIM_YAW } from './AnimGraphCompile';
import {
  ANIM_MODIFIER,
  DRIFT,
  LAYER_VALUE,
  MODIFIER_VALUE,
  MODIFIER_VALUE_COUNT,
  type AnimGraphInstance,
  type AnimModifierInstance,
} from './AnimGraphSeam';
import type { CompiledAnimGraph } from './AnimGraphCompile';
import type { BoneRoleMap } from './AnimGraphTypes';
import { createFootCast } from './FootCasts';
import {
  applyHandIk,
  HAND_STATE,
  HAND_STATE_FLOATS,
  HAND_WALL,
  HAND_WALL_RAYS,
  HAND_WALL_STATE_FLOATS,
  writeHandShare,
} from './HandIk';
import { updateHandWall } from './HandWall';
import { applyFootIk, applyFootLock, createFootModifierState } from './FootModifiers';
import { applyChainIk, applyTwoBoneIk, createIkModifierParts, type IkRigData } from './IkModifiers';
import { applyLimbClamp, LIMB_FLOOR_FLOATS } from './LimbClamp';
import { applyLookAt, createLookAtParts, LOOK_STATE_FLOATS } from './LookAt';
import { applySpringChain, createSpringChainParts } from './SpringChain';
import { applyJiggle, createJiggleParts } from './Jiggle';
import {
  LEG_DROP,
  legDrop,
  lowerBone,
  MESH_FLOATS,
  solveTwoBone,
  writeChainMesh,
  writeLegDrop,
  writeLocalRotation,
} from './PoseMath';
import {
  ANIM_MODIFIER_ROLES,
  FOOT_FLOOR,
  LIMB_BONE,
  LIMB_COUNT,
  LOOK_BONE,
  type CompiledAnimModifier,
} from './PoseModifierCompile';
import { SYNC_NUMBER, syncNumbers } from './SyncGroups';

/** Clips whose directions' weighted sum is shorter than this have no direction (an idle) */
const MIN_SHARE = 1e-3;
/** A move slower than this (m/s) has no direction */
const MIN_MOVE = 0.05;
/** A clip turning this much (radians, 1°) in a `CLIP` AnimState turns the visual, not its travel:
 * the drift's own threshold (`RootDrift.ts`) */
const MIN_CLIP_TURN = Math.PI / 180;

/** The doubles the modifiers pass between their steps */
const NUMBER = {
  /** The clips' travel direction, weighted: x, z */
  DIR_X: 0,
  DIR_Z: 1,
  /** The yaw the `ORIENTATION_WARP`s turned the hips by this frame */
  APPLIED_YAW: 2,
  /** The stride's direction on the ground, a unit vector: x, z */
  STRIDE_X: 3,
  STRIDE_Z: 4,
} as const;
const numbers = new Float64Array(5);
/** The feet's targets, the left's then the right's */
const targets = new Float64Array(6);
/** A bone's rotation turned about the root's up (the angle in at `[3]`) */
const turned = new Float64Array(4);

// --- The attach ---

/** Whether `bone` is `ancestor` or below it */
const isBelow = (parents: Int16Array, bone: number, ancestor: number) => {
  for (let b = bone; b >= 0; b = parents[b]) if (b === ancestor) return true;
  return false;
};

/** Each modifier's bones and their ancestors, parents first (a rig's order) */
const listChain = (parents: Int16Array, bones: Int16Array) => {
  const inChain = new Uint8Array(parents.length);
  for (const bone of bones)
    for (let b = bone; b >= 0 && !inChain[b]; b = parents[b]) inChain[b] = 1;
  const chain: number[] = [];
  inChain.forEach((isIn, b) => isIn && chain.push(b));
  return Int16Array.from(chain);
};

// p402 Phase 3
/** The names of a `LIMB_CLAMP`'s limbs, the hands' then the feet's (`LIMB`'s order from 1) */
const LIMB_NAMES = ['left arm', 'right arm', 'left leg', 'right leg'];

/** What's wrong with a `LIMB_CLAMP`'s bones' order: the head not below the neck, or a limb mapped
 * whole whose upper, lower and end bones (and a foot's toes) aren't each below the one before */
const getLimbOrderProblem = (parents: Int16Array, bones: Int16Array) => {
  const neck = bones[LIMB_BONE.NECK];
  const head = bones[LIMB_BONE.HEAD];
  if (neck >= 0 && head >= 0 && (head === neck || !isBelow(parents, head, neck))) {
    return "the head isn't below the neck";
  }
  for (let i = 0; i < LIMB_NAMES.length; i++) {
    const [upper, lower, end] = bones.subarray(LIMB_BONE.LIMB_UPPER + i * 3);
    if (upper < 0 || lower < 0 || end < 0) continue;
    const toes = i >= 2 ? bones[LIMB_BONE.LEFT_TOES + i - 2] : -1;
    if (
      lower === upper ||
      end === lower ||
      !isBelow(parents, lower, upper) ||
      !isBelow(parents, end, lower) ||
      (toes >= 0 && (toes === end || !isBelow(parents, toes, end)))
    ) {
      return `the ${LIMB_NAMES[i]}'s bones aren't each below the one before`;
    }
  }
  return null;
};

// p403 Phase 1
/** What's wrong with a `LOOK_AT`'s bones' order: the spine, the neck and the head not each below
 * the one before (those mapped), or an eye not below the head */
const getLookOrderProblem = (parents: Int16Array, bones: Int16Array) => {
  const head = bones[LOOK_BONE.HEAD];
  let last = -1;
  for (let i = LOOK_BONE.SPINE_1; i <= LOOK_BONE.NECK; i++) {
    const bone = bones[i];
    if (bone < 0) continue;
    if (last >= 0 && (bone === last || !isBelow(parents, bone, last))) {
      return "the spine's and neck's bones aren't each below the one before";
    }
    last = bone;
  }
  if (last >= 0 && (head === last || !isBelow(parents, head, last))) {
    return "the head isn't below the spine and the neck";
  }
  for (const eye of [LOOK_BONE.LEFT_EYE, LOOK_BONE.RIGHT_EYE]) {
    if (bones[eye] >= 0 && (bones[eye] === head || !isBelow(parents, bones[eye], head))) {
      return "an eye isn't below the head";
    }
  }
  return null;
};

/** What's wrong with a modifier's bones' order: a leg's or the spine's bones not each below the
 * one before */
const getOrderProblem = (typeName: string, parents: Int16Array, bones: Int16Array) => {
  const below = (bone: number, ancestor: number) => bone < 0 || isBelow(parents, bone, ancestor);
  if (typeName === 'LIMB_CLAMP') return getLimbOrderProblem(parents, bones);
  if (typeName === 'LOOK_AT') return getLookOrderProblem(parents, bones);
  if (typeName === 'STRIDE_WARP' || typeName === 'FOOT_LOCK' || typeName === 'FOOT_IK') {
    for (let side = 0; side < 2; side++) {
      const [upper, lower, foot] = bones.subarray(1 + side * 3, 4 + side * 3);
      // A `FOOT_IK`'s toes after the legs, when the rig has them
      const toes = bones.length > 7 ? bones[7 + side] : -1;
      if (
        !below(upper, bones[0]) ||
        !below(lower, upper) ||
        !below(foot, lower) ||
        !below(toes, foot)
      ) {
        return `the ${side ? 'right' : 'left'} leg's upper leg, lower leg, foot and toes aren't each below the one before (from the hips)`;
      }
    }
  } else {
    let last = bones[0];
    for (let i = 1; i < bones.length; i++) {
      if (bones[i] < 0) continue;
      if (!below(bones[i], last)) return "the spine's bones aren't each below the one before";
      last = bones[i];
    }
  }
  return null;
};

/** A casting modifier's casts: a `FOOT_IK`'s per foot, a `LIMB_CLAMP`'s per end (`LIMB`'s
 * order); null for another type or floor */
const createModifierCasts = (modifier: CompiledAnimModifier) => {
  if (modifier.floor !== FOOT_FLOOR.CASTS) return null;
  const count =
    modifier.type === ANIM_MODIFIER.FOOT_IK
      ? 2
      : modifier.type === ANIM_MODIFIER.LIMB_CLAMP
        ? LIMB_COUNT
        : 0;
  return count
    ? Array.from({ length: count }, () => createFootCast(modifier.castUp, modifier.castDown))
    : null;
};

/** An IK modifier on the rig (`IkModifiers.ts`' parts), its problem told to `problems`, why it's
 * off on the rig to `warnings` */
const createIkModifier = (
  modifier: CompiledAnimModifier,
  where: string,
  rig: AnimationRig,
  roles: BoneRoleMap | undefined,
  ikData: IkRigData,
  problems: string[],
  warnings: string[]
): AnimModifierInstance => {
  const parts = createIkModifierParts(rig, roles, modifier, ikData);
  if (typeof parts === 'string') problems.push(`${where} ${parts}`);
  else if (parts.off !== undefined) warnings.push(`${where} ${parts.off}`);
  const bones = typeof parts === 'string' ? new Int16Array(0) : parts.bones;
  return {
    modifier,
    bones,
    chain: listChain(rig.parents, bones),
    values: new Float64Array(MODIFIER_VALUE_COUNT),
    applied: new Float64Array([NaN]),
    // p404: a `HAND_IK`'s tip's target and its place before the solve, the draw's; with a wall
    // (Phase 4) its plane and contact after them, and its rays' casts (each ray's reach set in
    // the frame from the arm's length, the attach's `rest`)
    state:
      modifier.type !== ANIM_MODIFIER.HAND_IK
        ? null
        : new Float64Array(modifier.wall ? HAND_WALL_STATE_FLOATS : HAND_STATE_FLOATS),
    rest: null,
    solve: typeof parts === 'string' ? null : parts.solve,
    limits: typeof parts === 'string' ? null : parts.limits,
    casts: modifier.wall
      ? Array.from({ length: HAND_WALL_RAYS }, () => createFootCast(modifier.wall!.castBack, 0))
      : null,
    ...(typeof parts !== 'string' && parts.off !== undefined && { off: parts.off }),
  };
};

// p405 Phase 1
/** A `SPRING_CHAIN` on the rig (`SpringChain.ts`' parts), its problem told to `problems` */
const createSpringChain = (
  modifier: CompiledAnimModifier,
  where: string,
  rig: AnimationRig,
  roles: BoneRoleMap | undefined,
  ikData: IkRigData,
  problems: string[]
): AnimModifierInstance => {
  const parts = createSpringChainParts(rig, roles, modifier, ikData);
  if (typeof parts === 'string') problems.push(`${where} ${parts}`);
  const isMade = typeof parts !== 'string';
  const bones = isMade ? parts.bones : new Int16Array(0);
  return {
    modifier,
    bones,
    // The path's and the colliders' bones, whose transforms its frame reads
    chain: listChain(rig.parents, isMade ? Int16Array.of(...bones, ...parts.colliderBones) : bones),
    values: new Float64Array(MODIFIER_VALUE_COUNT),
    applied: new Float64Array([NaN]),
    state: isMade ? parts.state : null,
    rest: null,
    solve: isMade ? parts.solve : null,
    limits: isMade ? parts.limits : null,
    casts: null,
  };
};

// p405 Phase 2
/** A `JIGGLE` on the rig (`Jiggle.ts`' parts), its problem told to `problems` */
const createJiggle = (
  modifier: CompiledAnimModifier,
  where: string,
  rig: AnimationRig,
  roles: BoneRoleMap | undefined,
  ikData: IkRigData,
  problems: string[]
): AnimModifierInstance => {
  const parts = createJiggleParts(rig, roles, modifier, ikData);
  if (typeof parts === 'string') problems.push(`${where} ${parts}`);
  const isMade = typeof parts !== 'string';
  const bones = isMade ? parts.bones : new Int16Array(0);
  return {
    modifier,
    bones,
    chain: listChain(rig.parents, bones),
    values: new Float64Array(MODIFIER_VALUE_COUNT),
    applied: new Float64Array([NaN]),
    state: isMade ? parts.state : null,
    rest: null,
    solve: isMade ? parts.solve : null,
    limits: null,
    casts: null,
  };
};

/**
 * A graph's pose modifiers on an instance's rig, by its role map (an IK modifier's bones by role
 * or name, a chain's limits and tip socket from `ikData`), and the scratch they share; or why not
 * (a role the role map or the rig lacks, a bone the rig lacks, bones out of order), and why a
 * modifier the rig can take only in part stays off (`warnings`: a `HAND_IK`'s tip socket it
 * lacks).
 * @internal
 */
export const createPoseModifiers = (
  graph: CompiledAnimGraph,
  rig: AnimationRig,
  roles: BoneRoleMap | undefined,
  ikData: IkRigData = {}
):
  | { modifiers: AnimModifierInstance[]; mesh: Float64Array | null; warnings: string[] }
  | string => {
  const problems: string[] = [];
  const warnings: string[] = [];
  const { names, parents } = rig;
  const modifiers = graph.modifiers.map((modifier, m): AnimModifierInstance => {
    if (
      modifier.type === ANIM_MODIFIER.TWO_BONE_IK ||
      modifier.type === ANIM_MODIFIER.CHAIN_IK ||
      modifier.type === ANIM_MODIFIER.HAND_IK
    ) {
      const where = `modifiers[${m}] (${modifier.typeName})`;
      return createIkModifier(modifier, where, rig, roles, ikData, problems, warnings);
    }
    if (modifier.type === ANIM_MODIFIER.SPRING_CHAIN) {
      const where = `modifiers[${m}] (${modifier.typeName})`;
      return createSpringChain(modifier, where, rig, roles, ikData, problems);
    }
    if (modifier.type === ANIM_MODIFIER.JIGGLE) {
      const where = `modifiers[${m}] (${modifier.typeName})`;
      return createJiggle(modifier, where, rig, roles, ikData, problems);
    }
    const { required, optional } = ANIM_MODIFIER_ROLES[modifier.typeName];
    const lacking: string[] = [];
    const find = (role: string, isRequired: boolean) => {
      const name = roles?.[role as keyof BoneRoleMap];
      const bone = name === undefined ? -1 : names.indexOf(name);
      if (bone < 0 && isRequired) {
        lacking.push(name === undefined ? role : `${role} ("${name}" isn't in the rig)`);
      }
      return bone;
    };
    const bones = Int16Array.from([
      ...required.map((role) => find(role, true)),
      ...optional.map((role) => find(role, false)),
    ]);
    const where = `modifiers[${m}] (${modifier.typeName})`;
    if (lacking.length) {
      problems.push(
        `${where} needs the bone role(s) ${lacking.join(', ')}${roles ? '' : ": the instance has no role map (its import's *.rig.json, or the roles option)"}`
      );
    } else {
      const order = getOrderProblem(modifier.typeName, parents, bones);
      if (order) problems.push(`${where}: ${order}`);
    }
    return {
      modifier,
      bones,
      chain: listChain(parents, bones),
      values: new Float64Array(MODIFIER_VALUE_COUNT),
      applied: new Float64Array([NaN]),
      state:
        modifier.type === ANIM_MODIFIER.LIMB_CLAMP
          ? new Float64Array(LIMB_COUNT * LIMB_FLOOR_FLOATS)
          : modifier.type === ANIM_MODIFIER.LOOK_AT
            ? new Float64Array(LOOK_STATE_FLOATS)
            : modifier.type === ANIM_MODIFIER.AIM_IK
              ? new Float64Array(AIM_STATE_FLOATS)
              : createFootModifierState(modifier.type),
      rest: null,
      solve: null,
      limits: null,
      casts: createModifierCasts(modifier),
      // p403: a `LOOK_AT`'s limits and look's axes, once its bones are known
      ...(modifier.type === ANIM_MODIFIER.LOOK_AT && !lacking.length
        ? createLookAtParts(rig, roles, bones, ikData)
        : null),
    };
  });
  if (problems.length) return problems.join('; ');
  // A `FOOT_IK`'s feet's and toes' heights in the rest pose, then its legs' lengths (its casts'
  // reach down by default); a `LIMB_CLAMP`'s feet's and toes' heights
  const restMesh = new Float64Array(parents.length * MESH_FLOATS);
  for (let m = 0; m < modifiers.length; m++) {
    const { modifier, bones, chain } = modifiers[m];
    const height = (bone: number) => (bone < 0 ? NaN : restMesh[bone * MESH_FLOATS + 5]);
    if (modifier.type === ANIM_MODIFIER.LIMB_CLAMP) {
      writeChainMesh(rig.restTRS, parents, chain, restMesh);
      const foot = LIMB_BONE.LIMB_UPPER + 2 * 3 + 2;
      modifiers[m] = {
        ...modifiers[m],
        rest: Float64Array.of(
          height(bones[foot]),
          height(bones[foot + 3]),
          height(bones[LIMB_BONE.LEFT_TOES]),
          height(bones[LIMB_BONE.RIGHT_TOES])
        ),
      };
      continue;
    }
    const distance = (a: number, b: number) =>
      Math.hypot(
        restMesh[a * MESH_FLOATS + 4] - restMesh[b * MESH_FLOATS + 4],
        restMesh[a * MESH_FLOATS + 5] - restMesh[b * MESH_FLOATS + 5],
        restMesh[a * MESH_FLOATS + 6] - restMesh[b * MESH_FLOATS + 6]
      );
    // p404 Phase 4: a wall hand's arm's length in the rest pose (rig units), its reach's measure
    if (modifier.type === ANIM_MODIFIER.HAND_IK && modifier.wall && bones.length === 3) {
      writeChainMesh(rig.restTRS, parents, chain, restMesh);
      modifiers[m] = {
        ...modifiers[m],
        rest: Float64Array.of(distance(bones[0], bones[1]) + distance(bones[1], bones[2])),
      };
      continue;
    }
    if (modifier.type !== ANIM_MODIFIER.FOOT_IK) continue;
    writeChainMesh(rig.restTRS, parents, chain, restMesh);
    const length = (side: number) =>
      distance(bones[1 + side * 3], bones[2 + side * 3]) +
      distance(bones[2 + side * 3], bones[3 + side * 3]);
    modifiers[m] = {
      ...modifiers[m],
      rest: Float64Array.of(
        height(bones[3]),
        height(bones[6]),
        height(bones[7]),
        height(bones[8]),
        length(0),
        length(1)
      ),
    };
  }
  const mesh = modifiers.length ? new Float64Array(parents.length * MESH_FLOATS) : null;
  return { modifiers, mesh, warnings };
};

// --- The frame ---

/** The direction the layer's active clips travel (their root motion's, by their weights) into
 * `numbers[DIR_X]`, `[DIR_Z]`: as long as the share of the pose that moves, at most. A clip whose
 * turn a `CLIP` AnimState takes into the drift (a start at an angle, a pivot) doesn't
 * count: its net travel turns with it, not with the visual. */
const writeClipsDirection = (instance: AnimGraphInstance, l: number) => {
  const layer = instance.layers[l];
  const { states } = layer.layer;
  let x = 0;
  let z = 0;
  for (let k = 0; k < layer.activeCount; k++) {
    const state = layer.activeStates[k];
    const weight = layer.activeWeights[k];
    const playbacks = layer.playbacks[state];
    const pointWeights = layer.pointWeights[state];
    const isClipYaw = states[state].yaw === ANIM_YAW.CLIP;
    for (let i = 0; i < playbacks.length; i++) {
      const motion = playbacks[i].rootMotion;
      if (!motion) continue;
      if (isClipYaw && Math.abs(motion.turn) >= MIN_CLIP_TURN) continue;
      const share = weight * pointWeights[i];
      x += share * motion.directionX;
      z += share * motion.directionZ;
    }
  }
  numbers[NUMBER.DIR_X] = x;
  numbers[NUMBER.DIR_Z] = z;
};

/** A leg's target (its foot moved along the stride's direction by the stride's change × its
 * distance from the hips along it) into `targets` at `to` */
const writeLegTarget = (
  mesh: Float64Array,
  bones: Int16Array,
  side: number,
  values: Float64Array,
  to: number
) => {
  const h = bones[0] * MESH_FLOATS + 4;
  const c = bones[3 + side * 3] * MESH_FLOATS + 4;
  const dx = numbers[NUMBER.STRIDE_X];
  const dz = numbers[NUMBER.STRIDE_Z];
  const along =
    ((mesh[c] - mesh[h]) * dx + (mesh[c + 2] - mesh[h + 2]) * dz) *
    (values[MODIFIER_VALUE.STRIDE] - 1);
  targets[to] = mesh[c] + along * dx;
  targets[to + 1] = mesh[c + 1];
  targets[to + 2] = mesh[c + 2] + along * dz;
};

const applyStrideWarp = (
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  pose: Float32Array,
  parents: Int16Array,
  mesh: Float64Array
) => {
  const { values, bones, chain } = modifier;
  const layer = instance.layers[modifier.modifier.layer];
  let stride = 0;
  for (let k = 0; k < layer.activeCount; k++) {
    stride += layer.activeWeights[k] * layer.strideRatios[layer.activeStates[k]];
  }
  stride = 1 + (stride - 1) * values[MODIFIER_VALUE.WEIGHT];
  values[MODIFIER_VALUE.STRIDE] = 1;
  values[MODIFIER_VALUE.PELVIS_DROP] = 0;
  writeClipsDirection(instance, modifier.modifier.layer);
  const dx = numbers[NUMBER.DIR_X];
  const dz = numbers[NUMBER.DIR_Z];
  const share = Math.sqrt(dx * dx + dz * dz);
  if (share < MIN_SHARE || !(Math.abs(stride - 1) > 1e-4)) return;
  values[MODIFIER_VALUE.STRIDE] = stride;
  // Along the clips' direction, turned as the orientation warps turned the hips
  const yaw = numbers[NUMBER.APPLIED_YAW];
  const cos = Math.cos(yaw) / share;
  const sin = Math.sin(yaw) / share;
  numbers[NUMBER.STRIDE_X] = dx * cos + dz * sin;
  numbers[NUMBER.STRIDE_Z] = dz * cos - dx * sin;

  writeChainMesh(pose, parents, chain, mesh);
  legDrop[LEG_DROP.DROP] = 0;
  legDrop[LEG_DROP.CAP] = 0;
  writeLegTarget(mesh, bones, 0, values, 0);
  writeLegTarget(mesh, bones, 1, values, 3);
  writeLegDrop(mesh, bones, 0, targets, 0);
  writeLegDrop(mesh, bones, 1, targets, 3);
  const drop = legDrop[LEG_DROP.DROP];
  if (drop > 0) {
    values[MODIFIER_VALUE.PELVIS_DROP] = drop;
    lowerBone(pose, parents, mesh, bones[0]);
    writeChainMesh(pose, parents, chain, mesh);
  }
  solveTwoBone(pose, parents, mesh, bones[1], bones[2], bones[3], targets, 0);
  solveTwoBone(pose, parents, mesh, bones[4], bones[5], bones[6], targets, 3);
};

/** The bone's rotation in the root's space turned about the root's up by the angle in `turned[3]`,
 * into `turned` */
const writeYawed = (mesh: Float64Array, bone: number) => {
  const half = turned[3] * 0.5;
  const s = Math.sin(half);
  const c = Math.cos(half);
  const o = bone * MESH_FLOATS;
  const bx = mesh[o];
  const by = mesh[o + 1];
  const bz = mesh[o + 2];
  const bw = mesh[o + 3];
  // (0, s, 0, c) × b
  turned[0] = c * bx + s * bz;
  turned[1] = c * by + s * bw;
  turned[2] = c * bz - s * bx;
  turned[3] = c * bw - s * by;
};

const applyOrientationWarp = (
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  pose: Float32Array,
  parents: Int16Array,
  mesh: Float64Array
) => {
  const { values, bones, chain } = modifier;
  const compiled = modifier.modifier;
  values[MODIFIER_VALUE.YAW] = 0;
  values[MODIFIER_VALUE.MOVE_YAW] = NaN;
  values[MODIFIER_VALUE.CLIPS_YAW] = NaN;
  const left = instance.values[compiled.leftSlot];
  const forward = instance.values[compiled.forwardSlot];
  writeClipsDirection(instance, compiled.layer);
  const dx = numbers[NUMBER.DIR_X];
  const dz = numbers[NUMBER.DIR_Z];
  const share = Math.sqrt(dx * dx + dz * dz);
  if (share < MIN_SHARE || !(left * left + forward * forward >= MIN_MOVE * MIN_MOVE)) return;
  // The move's yaw from the visual's facing: the direction is the body's, the drift turns the visual
  let moveYaw = Math.atan2(left, forward) - instance.drift[DRIFT.YAW];
  moveYaw -= 2 * Math.PI * Math.floor((moveYaw + Math.PI) / (2 * Math.PI));
  const clipsYaw = Math.atan2(dx, dz);
  values[MODIFIER_VALUE.MOVE_YAW] = moveYaw;
  values[MODIFIER_VALUE.CLIPS_YAW] = clipsYaw;
  let yaw = moveYaw - clipsYaw;
  yaw -= 2 * Math.PI * Math.floor((yaw + Math.PI) / (2 * Math.PI));
  const max = compiled.maxAngle;
  yaw = yaw > max ? max : yaw < -max ? -max : yaw;
  yaw *= values[MODIFIER_VALUE.WEIGHT] * (share > 1 ? 1 : share);
  values[MODIFIER_VALUE.YAW] = yaw;
  if (!(Math.abs(yaw) > 1e-6)) return;
  numbers[NUMBER.APPLIED_YAW] += yaw;

  writeChainMesh(pose, parents, chain, mesh);
  turned[3] = yaw;
  writeYawed(mesh, bones[0]);
  writeLocalRotation(pose, bones[0], parents, mesh, turned, 0);
  // The spine turned back in even steps: each by its share less its parent's (the turns are all
  // about the root's up, so they add)
  let spines = 0;
  for (let i = 1; i < bones.length; i++) if (bones[i] >= 0) spines++;
  let before = yaw;
  let step = 0;
  for (let i = 1; i < bones.length; i++) {
    const bone = bones[i];
    if (bone < 0) continue;
    step++;
    const after = yaw * (1 - step / spines);
    turned[3] = after - before;
    writeYawed(mesh, bone);
    writeLocalRotation(pose, bone, parents, mesh, turned, 0);
    before = after;
  }
};

// p386 U13
const applyAimYaw = (
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  pose: Float32Array,
  parents: Int16Array,
  mesh: Float64Array
) => {
  const { values, bones, chain } = modifier;
  const compiled = modifier.modifier;
  // The aim against the visual's facing: the yaw is the body's, the drift turns the visual
  let aim = instance.values[compiled.yawSlot] - instance.drift[DRIFT.YAW];
  aim -= 2 * Math.PI * Math.floor((aim + Math.PI) / (2 * Math.PI));
  values[MODIFIER_VALUE.AIM_ANGLE] = aim;
  const max = compiled.maxAngle;
  let yaw = aim > max ? max : aim < -max ? -max : aim;
  const layerWeight = instance.layers[compiled.layer].values[LAYER_VALUE.WEIGHT];
  yaw *= values[MODIFIER_VALUE.WEIGHT] * (layerWeight > 1 ? 1 : layerWeight > 0 ? layerWeight : 0);
  values[MODIFIER_VALUE.AIM_TURN] = yaw;
  if (!(Math.abs(yaw) > 1e-6)) return;

  writeChainMesh(pose, parents, chain, mesh);
  // Each spine bone by an even share: its local rotation against its parent's mesh rotation from
  // before the turn, so each takes its own share on top of its parents' (the turns are all about
  // the root's up, so they add)
  let spines = 0;
  for (let i = 0; i < bones.length; i++) if (bones[i] >= 0) spines++;
  const share = yaw / spines;
  for (let i = 0; i < bones.length; i++) {
    const bone = bones[i];
    if (bone < 0) continue;
    turned[3] = share;
    writeYawed(mesh, bone);
    writeLocalRotation(pose, bone, parents, mesh, turned, 0);
  }
};

/**
 * Forgets what an instance's pose modifiers kept (a `FOOT_LOCK`'s locks): a settle starts afresh.
 * @internal
 */
export const resetPoseModifiers = (instance: AnimGraphInstance) => {
  for (const { state, applied } of instance.modifiers) {
    state?.fill(0);
    applied[0] = NaN;
  }
};

/**
 * Runs an instance's pose modifiers on its pose (the layers' combined), in their order, each at its
 * applied weight (a number, or its Fact's or Var's value, 0-1, eased by its `weightBlendTime`;
 * skipped at 0, a `FOOT_LOCK`'s locks dropped), into `values` what each did.
 * @internal
 */
export const applyPoseModifiers = (
  world: ECSWorld,
  data: AnimationData,
  instance: AnimGraphInstance
) => {
  const mesh = instance.modifierMesh;
  if (!mesh) return;
  const { pose } = data;
  const { parents } = data.rig;
  numbers[NUMBER.APPLIED_YAW] = 0;
  const { modifiers } = instance;
  for (let m = 0; m < modifiers.length; m++) {
    const modifier = modifiers[m];
    const { weight, weightSlot, weightRate, type } = modifier.modifier;
    const { values, applied } = modifier;
    // Off on this rig (p404 Phase 2: a HAND_IK's tip socket the rig lacks)
    if (modifier.off !== undefined) {
      values.fill(0);
      continue;
    }
    const value = weightSlot >= 0 ? instance.values[weightSlot] : weight;
    values[MODIFIER_VALUE.WEIGHT] = value > 1 ? 1 : value > 0 ? value : 0;
    const isHand = type === ANIM_MODIFIER.HAND_IK;
    if (isHand) {
      writeHandShare(instance, modifier);
      values[MODIFIER_VALUE.WEIGHT] *= values[MODIFIER_VALUE.HAND_SHARE];
      // On a wall (p404 Phase 4): its casts and its contact, × the weight before its ease
      if (modifier.modifier.wall) updateHandWall(world, data, instance, modifier, mesh);
    }
    // The applied weight eased toward it (p403 Phase 3); each double stored, not merged in a local:
    // V8's mid tier boxes a double assigned on two paths where they meet
    if (weightRate === Infinity || !(applied[0] >= 0)) {
      applied[0] = values[MODIFIER_VALUE.WEIGHT];
    } else if (applied[0] < values[MODIFIER_VALUE.WEIGHT]) {
      applied[0] += weightRate * syncNumbers[SYNC_NUMBER.DT];
      if (applied[0] > values[MODIFIER_VALUE.WEIGHT]) applied[0] = values[MODIFIER_VALUE.WEIGHT];
    } else if (applied[0] > values[MODIFIER_VALUE.WEIGHT]) {
      applied[0] -= weightRate * syncNumbers[SYNC_NUMBER.DT];
      if (applied[0] < values[MODIFIER_VALUE.WEIGHT]) applied[0] = values[MODIFIER_VALUE.WEIGHT];
    }
    values[MODIFIER_VALUE.WEIGHT] = applied[0];
    if (!(values[MODIFIER_VALUE.WEIGHT] > 0)) {
      for (let v = 1; v < MODIFIER_VALUE_COUNT; v++) {
        if (!isHand || v < MODIFIER_VALUE.HAND_SHARE) values[v] = 0;
      }
      // Its own weight on: out of its AnimStates or its curve at 0, not skipped
      if (isHand && value > 0) values[MODIFIER_VALUE.HAND_GAP] = NaN;
      // A wall hand that cast keeps its wall's plane (its contact 0: it casts on)
      if (isHand && values[MODIFIER_VALUE.HAND_WALL] !== HAND_WALL.NONE) {
        modifier.state![HAND_STATE.HAS_RUN] = 0;
      } else modifier.state?.fill(0);
      continue;
    }
    if (type === ANIM_MODIFIER.STRIDE_WARP) {
      applyStrideWarp(instance, modifier, pose, parents, mesh);
    } else if (type === ANIM_MODIFIER.ORIENTATION_WARP) {
      applyOrientationWarp(instance, modifier, pose, parents, mesh);
    } else if (type === ANIM_MODIFIER.FOOT_LOCK) {
      applyFootLock(data, instance, modifier, mesh);
    } else if (type === ANIM_MODIFIER.FOOT_IK) {
      applyFootIk(world, data, instance, modifier, mesh);
    } else if (type === ANIM_MODIFIER.AIM_YAW) {
      applyAimYaw(instance, modifier, pose, parents, mesh);
    } else if (type === ANIM_MODIFIER.TWO_BONE_IK) {
      applyTwoBoneIk(world, data, instance, modifier, mesh);
    } else if (type === ANIM_MODIFIER.CHAIN_IK) {
      applyChainIk(world, data, instance, modifier, mesh);
    } else if (type === ANIM_MODIFIER.LIMB_CLAMP) {
      applyLimbClamp(world, data, instance, modifier, mesh);
    } else if (type === ANIM_MODIFIER.LOOK_AT) {
      applyLookAt(world, data, instance, modifier, mesh);
    } else if (type === ANIM_MODIFIER.AIM_IK) {
      applyAimIk(world, data, instance, modifier, mesh);
    } else if (type === ANIM_MODIFIER.HAND_IK) {
      applyHandIk(world, data, instance, modifier, mesh);
    } else if (type === ANIM_MODIFIER.SPRING_CHAIN) {
      applySpringChain(world, data, instance, modifier, mesh);
    } else if (type === ANIM_MODIFIER.JIGGLE) {
      applyJiggle(world, data, instance, modifier, mesh);
    }
  }
};
