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
// - `FOOT_LOCK` (p385 L32, L33): a foot its layer's clips have down (their contacts, by the
//   AnimStates' and blend weights: the planted share) held where it was shown in the world when the
//   share reached 0.5, the leg solved to it each frame as `STRIDE_WARP` solves its feet (the pelvis
//   lowered past the leg's reach); released when the share falls under 0.5 or the pose's foot gets
//   `maxDistance` from it (then it waits for the share to fall), blending back to the pose over
//   `blendTime`. Its locks are in the world, the visual's world transform composed from the root's
//   world matrix and the presentation (written after the pose: `writePresentationTransform`), so a
//   held foot stays put while the body moves on or the drift turns the visual. The one modifier
//   with memory (`AnimModifierInstance.state`): a settle, weight 0 or a teleport drops it.
// The direction a `STRIDE_WARP` scales along is the clips' turned by the `ORIENTATION_WARP`s before
// it, so the two go in either order. Nothing allocates, and no double crosses a call (each
// modifier's weight and results go through its `values`).
import { presentationTransform, writePresentationTransform } from '../AnimationEvaluate';
import { PLAYBACK } from '../AnimationPlayer';
import type { AnimationData, AnimationRig } from '../AnimationTypes';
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
import { SYNC_NUMBER, syncNumbers } from './SyncGroups';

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
/** A foot's planted share it locks at (and lets go under) */
const LOCK_SHARE = 0.5;
/** A root moving farther in a frame (metres) teleported: the locks dropped */
const TELEPORT = 1;

/** A `FOOT_LOCK`'s `state`: per foot (the left's, then the right's at `SIDE`) its lock in the
 * world, its weight (1 held, falling as it blends back), whether it's held (1) and whether it
 * waits for the share to fall before it locks again (1: let go past `maxDistance`); then the
 * root's world position last frame and whether there was one */
const LOCK = { X: 0, Y: 1, Z: 2, WEIGHT: 3, HELD: 4, WAITS: 5, SIDE: 6 } as const;
const LOCK_ROOT = 12;
const LOCK_HAS_ROOT = 15;
const LOCK_STATE_COUNT = 16;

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
/** The visual's transform in the world (the root's world matrix × the presentation), a 3 × 3
 * column-major then its translation, and its inverse */
const frame = new Float64Array(12);
const inverse = new Float64Array(12);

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
  if (typeName === 'STRIDE_WARP' || typeName === 'FOOT_LOCK') {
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
      state: modifier.type === ANIM_MODIFIER.FOOT_LOCK ? new Float64Array(LOCK_STATE_COUNT) : null,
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

/** The pelvis' drop a leg needs to reach its target (at `targets[to]`) into `numbers[DROP]`, the
 * larger of it and what's there: its reach its length × `REACH`, or its stretch now if more */
const writeLegDrop = (mesh: Float64Array, bones: Int16Array, side: number, to: number) => {
  const a = bones[1 + side * 3] * MESH_FLOATS + 4;
  const b = bones[2 + side * 3] * MESH_FLOATS + 4;
  const c = bones[3 + side * 3] * MESH_FLOATS + 4;
  const cx = mesh[c];
  const cy = mesh[c + 1];
  const cz = mesh[c + 2];
  const tx = targets[to];
  const ty = targets[to + 1];
  const tz = targets[to + 2];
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
  const vy = ty - mesh[a + 1];
  const vz = tz - mesh[a + 2];
  const ground = vx * vx + vz * vz;
  if (ground + vy * vy <= reach * reach) return;
  // The hip lowered until the target is at its reach (to the target's height past its reach)
  let drop = ground < reach * reach ? -vy - Math.sqrt(reach * reach - ground) : -vy;
  const limit = length * MAX_PELVIS_DROP;
  if (drop > limit) drop = limit;
  if (drop > numbers[NUMBER.DROP]) numbers[NUMBER.DROP] = drop;
};

/** Lowers a bone by `numbers[DROP]` in the root's space (its local translation through its
 * parent's rotation and scale) */
const lowerBone = (pose: Float32Array, parents: Int16Array, mesh: Float64Array, bone: number) => {
  const drop = numbers[NUMBER.DROP];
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
  writeLegDrop(mesh, bones, 0, 0);
  writeLegDrop(mesh, bones, 1, 3);
  const drop = numbers[NUMBER.DROP];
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

/** The visual's transform in the world into `frame` (the root's world matrix × the presentation's
 * transform in the root, the root's alone without one) and its inverse into `inverse` */
const writeVisualFrame = (data: AnimationData) => {
  const { root, presentation } = data;
  root.updateWorldMatrix(true, false);
  const e = root.matrixWorld.elements;
  if (presentation) {
    writePresentationTransform(presentation.values);
    const p = presentationTransform;
    const qx = p[3];
    const qy = p[4];
    const qz = p[5];
    const qw = p[6];
    const s = p[7];
    // The presentation's rotation × its scale, column by column
    const r0 = (1 - 2 * (qy * qy + qz * qz)) * s;
    const r1 = 2 * (qx * qy + qw * qz) * s;
    const r2 = 2 * (qx * qz - qw * qy) * s;
    const r3 = 2 * (qx * qy - qw * qz) * s;
    const r4 = (1 - 2 * (qx * qx + qz * qz)) * s;
    const r5 = 2 * (qy * qz + qw * qx) * s;
    const r6 = 2 * (qx * qz + qw * qy) * s;
    const r7 = 2 * (qy * qz - qw * qx) * s;
    const r8 = (1 - 2 * (qx * qx + qy * qy)) * s;
    for (let row = 0; row < 3; row++) {
      const a = e[row];
      const b = e[row + 4];
      const c = e[row + 8];
      frame[row] = a * r0 + b * r1 + c * r2;
      frame[row + 3] = a * r3 + b * r4 + c * r5;
      frame[row + 6] = a * r6 + b * r7 + c * r8;
      frame[row + 9] = a * p[0] + b * p[1] + c * p[2] + e[row + 12];
    }
  } else {
    for (let row = 0; row < 3; row++) {
      frame[row] = e[row];
      frame[row + 3] = e[row + 4];
      frame[row + 6] = e[row + 8];
      frame[row + 9] = e[row + 12];
    }
  }
  // The 3 × 3's inverse by its cofactors, then the translation taken back through it
  // Row by row: a b c / d f g / h i j
  const a = frame[0];
  const b = frame[3];
  const c = frame[6];
  const d = frame[1];
  const f = frame[4];
  const g = frame[7];
  const h = frame[2];
  const i = frame[5];
  const j = frame[8];
  const c00 = f * j - g * i;
  const c01 = g * h - d * j;
  const c02 = d * i - f * h;
  const det = a * c00 + b * c01 + c * c02;
  const k = det !== 0 ? 1 / det : 0;
  inverse[0] = c00 * k;
  inverse[1] = c01 * k;
  inverse[2] = c02 * k;
  inverse[3] = (c * i - b * j) * k;
  inverse[4] = (a * j - c * h) * k;
  inverse[5] = (b * h - a * i) * k;
  inverse[6] = (b * g - c * f) * k;
  inverse[7] = (c * d - a * g) * k;
  inverse[8] = (a * f - b * d) * k;
  const tx = frame[9];
  const ty = frame[10];
  const tz = frame[11];
  for (let row = 0; row < 3; row++) {
    inverse[row + 9] = -(inverse[row] * tx + inverse[row + 3] * ty + inverse[row + 6] * tz);
  }
};

/** Whether a clip time is inside a contact (a loop's across its end when it ends before it
 * starts) */
const isInContact = (time: number, start: number, end: number) =>
  start <= end ? time >= start && time <= end : time >= start || time <= end;

/** Each foot's planted share into the modifier's `values`: the weights (AnimState × blend) of the
 * layer's active clips whose time is inside one of the foot's contacts, each clip once a foot */
const writeFootShares = (instance: AnimGraphInstance, modifier: AnimModifierInstance) => {
  const { values, bones } = modifier;
  const layer = instance.layers[modifier.modifier.layer];
  const footL = bones[3];
  const footR = bones[6];
  let left = 0;
  let right = 0;
  for (let k = 0; k < layer.activeCount; k++) {
    const state = layer.activeStates[k];
    const weight = layer.activeWeights[k];
    const playbacks = layer.playbacks[state];
    const pointWeights = layer.pointWeights[state];
    for (let i = 0; i < playbacks.length; i++) {
      const contacts = playbacks[i].contacts;
      if (!contacts) continue;
      const time = playbacks[i].values[PLAYBACK.TIME];
      const { bones: feet, starts, ends } = contacts;
      let isLeft = false;
      let isRight = false;
      for (let c = 0; c < feet.length; c++) {
        if (!isInContact(time, starts[c], ends[c])) continue;
        if (feet[c] === footL) isLeft = true;
        else if (feet[c] === footR) isRight = true;
      }
      const share = weight * pointWeights[i];
      if (isLeft) left += share;
      if (isRight) right += share;
    }
  }
  values[MODIFIER_VALUE.FOOT_SHARE] = left;
  values[MODIFIER_VALUE.FOOT_SHARE + MODIFIER_VALUE.FOOT_SIDE] = right;
};

/** A foot's lock this frame: held, let go or locked (in `state` at `o`), and its target in the
 * root's space into `targets` at `to` (the pose's foot, or toward the lock by its weight × the
 * modifier's); whether its leg needs a solve */
const updateFootLock = (
  modifier: AnimModifierInstance,
  mesh: Float64Array,
  side: number,
  dt: number
) => {
  const { values, bones } = modifier;
  const state = modifier.state!;
  const o = side * LOCK.SIDE;
  const v = side * MODIFIER_VALUE.FOOT_SIDE;
  const c = bones[3 + side * 3] * MESH_FLOATS + 4;
  const px = mesh[c];
  const py = mesh[c + 1];
  const pz = mesh[c + 2];
  // The pose's foot in the world
  const wx = frame[0] * px + frame[3] * py + frame[6] * pz + frame[9];
  const wy = frame[1] * px + frame[4] * py + frame[7] * pz + frame[10];
  const wz = frame[2] * px + frame[5] * py + frame[8] * pz + frame[11];
  const share = values[MODIFIER_VALUE.FOOT_SHARE + v];
  const weight = values[MODIFIER_VALUE.WEIGHT];
  let dx = state[o + LOCK.X] - wx;
  let dy = state[o + LOCK.Y] - wy;
  let dz = state[o + LOCK.Z] - wz;
  if (state[o + LOCK.HELD]) {
    if (share < LOCK_SHARE) {
      state[o + LOCK.HELD] = 0;
    } else if (dx * dx + dy * dy + dz * dz > modifier.modifier.maxDistance ** 2) {
      state[o + LOCK.HELD] = 0;
      state[o + LOCK.WAITS] = 1;
    }
  }
  if (!state[o + LOCK.HELD]) {
    if (state[o + LOCK.WAITS] && share < LOCK_SHARE) state[o + LOCK.WAITS] = 0;
    if (!state[o + LOCK.WAITS] && share >= LOCK_SHARE) {
      // Locked where the foot shows: the pose's, or toward a lock still blending back
      const shown = state[o + LOCK.WEIGHT] * weight;
      state[o + LOCK.X] = wx + dx * shown;
      state[o + LOCK.Y] = wy + dy * shown;
      state[o + LOCK.Z] = wz + dz * shown;
      state[o + LOCK.WEIGHT] = 1;
      state[o + LOCK.HELD] = 1;
      dx *= shown;
      dy *= shown;
      dz *= shown;
    } else {
      const blendTime = modifier.modifier.blendTime;
      const fall = blendTime > 0 ? dt / blendTime : 1;
      const left = state[o + LOCK.WEIGHT] - fall;
      state[o + LOCK.WEIGHT] = left > 0 ? left : 0;
    }
  }
  const lockWeight = state[o + LOCK.WEIGHT];
  values[MODIFIER_VALUE.FOOT_LOCK + v] = lockWeight;
  values[MODIFIER_VALUE.FOOT_STRETCH + v] = state[o + LOCK.HELD]
    ? Math.sqrt(dx * dx + dy * dy + dz * dz)
    : 0;
  const to = side * 3;
  const applied = lockWeight * weight;
  if (!(applied > 0)) {
    targets[to] = px;
    targets[to + 1] = py;
    targets[to + 2] = pz;
    return false;
  }
  // Toward the lock, back in the root's space
  const tx = wx + (state[o + LOCK.X] - wx) * applied;
  const ty = wy + (state[o + LOCK.Y] - wy) * applied;
  const tz = wz + (state[o + LOCK.Z] - wz) * applied;
  targets[to] = inverse[0] * tx + inverse[3] * ty + inverse[6] * tz + inverse[9];
  targets[to + 1] = inverse[1] * tx + inverse[4] * ty + inverse[7] * tz + inverse[10];
  targets[to + 2] = inverse[2] * tx + inverse[5] * ty + inverse[8] * tz + inverse[11];
  return true;
};

const applyFootLock = (
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  mesh: Float64Array
) => {
  const { values, bones, chain } = modifier;
  const state = modifier.state!;
  const { pose } = data;
  const { parents } = data.rig;
  writeVisualFrame(data);
  // A teleport (the root over TELEPORT in a frame) drops the locks
  const e = data.root.matrixWorld.elements;
  const mx = e[12] - state[LOCK_ROOT];
  const my = e[13] - state[LOCK_ROOT + 1];
  const mz = e[14] - state[LOCK_ROOT + 2];
  if (state[LOCK_HAS_ROOT] && mx * mx + my * my + mz * mz > TELEPORT * TELEPORT) state.fill(0);
  state[LOCK_ROOT] = e[12];
  state[LOCK_ROOT + 1] = e[13];
  state[LOCK_ROOT + 2] = e[14];
  state[LOCK_HAS_ROOT] = 1;

  writeFootShares(instance, modifier);
  writeChainMesh(pose, parents, chain, mesh);
  const dt = syncNumbers[SYNC_NUMBER.DT];
  const isLeftSolved = updateFootLock(modifier, mesh, 0, dt);
  const isRightSolved = updateFootLock(modifier, mesh, 1, dt);
  values[MODIFIER_VALUE.LOCK_DROP] = 0;
  if (!isLeftSolved && !isRightSolved) return;
  // The pelvis lowered as far as a held leg needs; a free leg then solved back to its pose's foot
  numbers[NUMBER.DROP] = 0;
  if (isLeftSolved) writeLegDrop(mesh, bones, 0, 0);
  if (isRightSolved) writeLegDrop(mesh, bones, 1, 3);
  const drop = numbers[NUMBER.DROP];
  const isDropped = drop > 0;
  if (isDropped) {
    values[MODIFIER_VALUE.LOCK_DROP] = drop;
    lowerBone(pose, parents, mesh, bones[0]);
    writeChainMesh(pose, parents, chain, mesh);
  }
  if (isLeftSolved || isDropped) {
    solveTwoBone(pose, parents, mesh, bones[1], bones[2], bones[3], targets, 0);
  }
  if (isRightSolved || isDropped) {
    solveTwoBone(pose, parents, mesh, bones[4], bones[5], bones[6], targets, 3);
  }
};

/**
 * Forgets what an instance's pose modifiers kept (a `FOOT_LOCK`'s locks): a settle starts afresh.
 * @internal
 */
export const resetPoseModifiers = (instance: AnimGraphInstance) => {
  for (const { state } of instance.modifiers) state?.fill(0);
};

/**
 * Runs an instance's pose modifiers on its pose (the layers' combined), in their order, each at its
 * weight (a number, or its Fact's or Var's value, 0-1; skipped at 0, a `FOOT_LOCK`'s locks
 * dropped), into `values` what each did.
 * @internal
 */
export const applyPoseModifiers = (data: AnimationData, instance: AnimGraphInstance) => {
  const mesh = instance.modifierMesh;
  if (!mesh) return;
  const { pose } = data;
  const { parents } = data.rig;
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
      modifier.state?.fill(0);
      continue;
    }
    if (type === ANIM_MODIFIER.STRIDE_WARP) {
      applyStrideWarp(instance, modifier, pose, parents, mesh);
    } else if (type === ANIM_MODIFIER.ORIENTATION_WARP) {
      applyOrientationWarp(instance, modifier, pose, parents, mesh);
    } else if (type === ANIM_MODIFIER.FOOT_LOCK) {
      applyFootLock(data, instance, modifier, mesh);
    }
  }
};
