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
// The direction a `STRIDE_WARP` scales along is the clips' turned by the `ORIENTATION_WARP`s before
// it, so the two go in either order. Stateless from frame to frame; nothing allocates, and no
// double crosses a call (each modifier's weight and results go through its `values`).
import type { AnimationRig } from '../AnimationTypes';
import { ANIM_YAW } from './AnimGraphCompile';
import {
  DRIFT,
  MODIFIER_VALUE,
  MODIFIER_VALUE_COUNT,
  type AnimGraphInstance,
  type AnimModifierInstance,
} from './AnimGraphSeam';
import type { CompiledAnimGraph } from './AnimGraphCompile';
import type { BoneRoleMap } from './AnimGraphTypes';
import { MESH_FLOATS, solveTwoBone, writeChainMesh, writeLocalRotation } from './PoseMath';
import { ANIM_MODIFIER, ANIM_MODIFIER_ROLES } from './PoseModifierCompile';

const TRS_FLOATS = 10;
/** How far a warped leg may straighten, of its length, before the pelvis lowers */
const REACH = 0.98;
/** The pelvis lowers at most this much of the shorter leg's length */
const MAX_PELVIS_DROP = 0.2;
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
  /** How far the pelvis lowers */
  DROP: 5,
} as const;
const numbers = new Float64Array(6);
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

/** What's wrong with a modifier's bones' order: a leg's or the spine's bones not each below the
 * one before */
const getOrderProblem = (typeName: string, parents: Int16Array, bones: Int16Array) => {
  const below = (bone: number, ancestor: number) => bone < 0 || isBelow(parents, bone, ancestor);
  if (typeName === 'STRIDE_WARP') {
    for (let side = 0; side < 2; side++) {
      const [upper, lower, foot] = bones.subarray(1 + side * 3, 4 + side * 3);
      if (!below(upper, bones[0]) || !below(lower, upper) || !below(foot, lower)) {
        return `the ${side ? 'right' : 'left'} leg's upper leg, lower leg and foot aren't each below the one before (from the hips)`;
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

/**
 * A graph's pose modifiers on an instance's rig, by its role map, and the scratch they share; or
 * why not (a role the role map or the rig lacks, bones out of order).
 * @internal
 */
export const createPoseModifiers = (
  graph: CompiledAnimGraph,
  rig: AnimationRig,
  roles: BoneRoleMap | undefined
): { modifiers: AnimModifierInstance[]; mesh: Float64Array | null } | string => {
  const problems: string[] = [];
  const { names, parents } = rig;
  const modifiers = graph.modifiers.map((modifier, m): AnimModifierInstance => {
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
    };
  });
  if (problems.length) return problems.join('; ');
  const mesh = modifiers.length ? new Float64Array(parents.length * MESH_FLOATS) : null;
  return { modifiers, mesh };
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
 * distance from the hips along it) into `targets` at `to`, and the pelvis' drop it needs to reach
 * it into `numbers[DROP]` (the larger of it and what's there) */
const writeLegTarget = (
  mesh: Float64Array,
  bones: Int16Array,
  side: number,
  values: Float64Array,
  to: number
) => {
  const h = bones[0] * MESH_FLOATS + 4;
  const a = bones[1 + side * 3] * MESH_FLOATS + 4;
  const b = bones[2 + side * 3] * MESH_FLOATS + 4;
  const c = bones[3 + side * 3] * MESH_FLOATS + 4;
  const dx = numbers[NUMBER.STRIDE_X];
  const dz = numbers[NUMBER.STRIDE_Z];
  const cx = mesh[c];
  const cy = mesh[c + 1];
  const cz = mesh[c + 2];
  const along =
    ((cx - mesh[h]) * dx + (cz - mesh[h + 2]) * dz) * (values[MODIFIER_VALUE.STRIDE] - 1);
  const tx = cx + along * dx;
  const tz = cz + along * dz;
  targets[to] = tx;
  targets[to + 1] = cy;
  targets[to + 2] = tz;
  const abx = mesh[b] - mesh[a];
  const aby = mesh[b + 1] - mesh[a + 1];
  const abz = mesh[b + 2] - mesh[a + 2];
  const bcx = cx - mesh[b];
  const bcy = cy - mesh[b + 1];
  const bcz = cz - mesh[b + 2];
  const acx = cx - mesh[a];
  const acy = cy - mesh[a + 1];
  const acz = cz - mesh[a + 2];
  const length =
    Math.sqrt(abx * abx + aby * aby + abz * abz) + Math.sqrt(bcx * bcx + bcy * bcy + bcz * bcz);
  const stretch = Math.sqrt(acx * acx + acy * acy + acz * acz);
  const reach = stretch > length * REACH ? stretch : length * REACH;
  const vx = tx - mesh[a];
  const vy = cy - mesh[a + 1];
  const vz = tz - mesh[a + 2];
  const ground = vx * vx + vz * vz;
  if (ground + vy * vy <= reach * reach) return;
  // The hip lowered until the target is at its reach (to the target's height past its reach)
  let drop = ground < reach * reach ? -vy - Math.sqrt(reach * reach - ground) : -vy;
  const limit = length * MAX_PELVIS_DROP;
  if (drop > limit) drop = limit;
  if (drop > numbers[NUMBER.DROP]) numbers[NUMBER.DROP] = drop;
};

/** Lowers a bone by `values[PELVIS_DROP]` in the root's space (its local translation through its
 * parent's rotation and scale) */
const lowerBone = (
  pose: Float32Array,
  parents: Int16Array,
  mesh: Float64Array,
  bone: number,
  values: Float64Array
) => {
  const drop = values[MODIFIER_VALUE.PELVIS_DROP];
  const p = bone * TRS_FLOATS;
  const parent = parents[bone];
  if (parent < 0) {
    pose[p + 1] -= drop;
    return;
  }
  // (0, -drop, 0) turned by the parent's rotation's inverse, over its scale
  const o = parent * MESH_FLOATS;
  const qx = -mesh[o];
  const qy = -mesh[o + 1];
  const qz = -mesh[o + 2];
  const qw = mesh[o + 3];
  const ty = -drop / mesh[o + 7];
  const cx = 2 * (-qz * ty);
  const cz = 2 * (qx * ty);
  pose[p] += qw * cx + qy * cz;
  pose[p + 1] += ty + qz * cx - qx * cz;
  pose[p + 2] += qw * cz - qy * cx;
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
  numbers[NUMBER.DROP] = 0;
  writeLegTarget(mesh, bones, 0, values, 0);
  writeLegTarget(mesh, bones, 1, values, 3);
  const drop = numbers[NUMBER.DROP];
  if (drop > 0) {
    values[MODIFIER_VALUE.PELVIS_DROP] = drop;
    lowerBone(pose, parents, mesh, bones[0], values);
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

/**
 * Runs an instance's pose modifiers on its pose (the layers' combined), in their order, each at its
 * weight (a number, or its Fact's or Var's value, 0-1; skipped at 0), into `values` what each did.
 * @internal
 */
export const applyPoseModifiers = (
  instance: AnimGraphInstance,
  pose: Float32Array,
  parents: Int16Array
) => {
  const mesh = instance.modifierMesh;
  if (!mesh) return;
  numbers[NUMBER.APPLIED_YAW] = 0;
  const { modifiers } = instance;
  for (let m = 0; m < modifiers.length; m++) {
    const modifier = modifiers[m];
    const { weight, weightSlot, type } = modifier.modifier;
    const { values } = modifier;
    const value = weightSlot >= 0 ? instance.values[weightSlot] : weight;
    values[MODIFIER_VALUE.WEIGHT] = value > 1 ? 1 : value > 0 ? value : 0;
    if (!(values[MODIFIER_VALUE.WEIGHT] > 0)) {
      for (let v = 1; v < MODIFIER_VALUE_COUNT; v++) values[v] = 0;
      continue;
    }
    if (type === ANIM_MODIFIER.STRIDE_WARP) {
      applyStrideWarp(instance, modifier, pose, parents, mesh);
    } else if (type === ANIM_MODIFIER.ORIENTATION_WARP) {
      applyOrientationWarp(instance, modifier, pose, parents, mesh);
    }
  }
};
