// The pose modifiers on the feet (p385 L33, L34), run by `PoseModifiers.ts`' `applyPoseModifiers`
// in the graph's order; both work in the visual's world: the root's world matrix × the
// presentation's transform in the root (`writePresentationTransform`; the evaluator writes it into
// the meshes only after the pose), a general 3 × 4 and its inverse.
// - `FOOT_LOCK`: a foot its layer's clips have down (their contacts, by the AnimStates' and blend
//   weights: the planted share) held where it was shown in the world when the share reached 0.5,
//   the leg solved to it each frame as `STRIDE_WARP` solves its feet (the pelvis lowered past the
//   leg's reach); released when the share falls under 0.5 or the pose's foot gets `maxDistance`
//   from it (then it waits for the share to fall), blending back to the pose over `blendTime`. A
//   held foot stays put while the body moves on or the drift turns the visual. The first modifier
//   with memory (`AnimModifierInstance.state`): a settle, weight 0 or a teleport drops it.
// - `FOOT_IK`: the feet on the floor a character's floor ray sees (the plane through its hit
//   along the ground's normal, from the character source's numbers), each at its height over the
//   visual's ground in the pose but never under its rest height (and its toes' over theirs: a
//   foot the pose sinks into the ground, an air pose's hanging toe at a landing, is lifted onto
//   it), the pelvis lowered as far as a leg needs (at most `maxDrop`, eased with `dropHalfLife`:
//   its `state`), the legs solved, each foot turned toward the normal by its planted share.
// Nothing allocates, and no double crosses a call: the weights and results go through the
// modifier's `values`, the drop through `PoseMath.ts`' `legDrop`, the rest through this module's
// scratch.
import { presentationTransform, writePresentationTransform } from '../AnimationEvaluate';
import { PLAYBACK } from '../AnimationPlayer';
import type { AnimationData } from '../AnimationTypes';
import {
  ANIM_MODIFIER,
  MODIFIER_VALUE,
  type AnimGraphInstance,
  type AnimModifierInstance,
} from './AnimGraphSeam';
import { CHARACTER_FACT_NUMBER } from './CharacterFacts';
import {
  LEG_DROP,
  legDrop,
  lowerBone,
  MESH_FLOATS,
  multiplyQuat,
  solveTwoBone,
  writeChainMesh,
  writeLegDrop,
} from './PoseMath';
import { SYNC_NUMBER, syncNumbers } from './SyncGroups';

/** A foot's planted share it locks at (and lets go under) */
const LOCK_SHARE = 0.5;
/** A root moving farther in a frame (metres), or faster (m/s: twice a 12 m/s dash; a fast fall
 * holds no lock anyway), teleported: the locks dropped */
const TELEPORT = 1;
const TELEPORT_SPEED = 25;
/**
 * A `FOOT_LOCK`'s `state`: per foot (the left's, then the right's at `SIDE`) its lock in the
 * world, its weight (1 held, falling as it blends back), whether it's held (1) and whether it
 * waits for the share to fall before it locks again (1: let go past `maxDistance`); then the
 * root's world position last frame and whether there was one.
 * @internal
 */
export const LOCK = { X: 0, Y: 1, Z: 2, WEIGHT: 3, HELD: 4, WAITS: 5, SIDE: 6 } as const;
const LOCK_ROOT = 12;
const LOCK_HAS_ROOT = 15;
const LOCK_STATE_COUNT = 16;
/** A `FOOT_IK`'s `state`: its pelvis drop (metres in the world, eased) and whether it was set; its
 * `rest`: the feet's heights in the rig's rest pose, then the toes' (NaN without them), rig units */
const IK_DROP = 0;
const IK_HAS_DROP = 1;
const IK_STATE_COUNT = 2;
/** A floor normal flatter than this (its up component) gives no height under a point */
const MIN_NORMAL_Y = 1e-3;

/** The feet's targets, the left's then the right's, in the root's space */
const targets = new Float64Array(6);
/** A `FOOT_IK`'s turn from the visual's up to the floor's normal, its share's, and a foot's turned
 * rotation */
const tilt = new Float64Array(12);
/**
 * The visual's transform in the world (the root's world matrix × the presentation), a 3 × 3
 * column-major then its translation, as `writeVisualFrame` last wrote it: the rig's space (the
 * modifiers' mesh) in the world.
 * @internal
 */
export const visualFrame = new Float64Array(12);
/**
 * `visualFrame`'s inverse: the world into the rig's space.
 * @internal
 */
export const visualInverse = new Float64Array(12);
/** The floor's plane in the world: a point on it and its normal (`floor[0..2]`, `[3..5]`) */
const floor = new Float64Array(6);

/**
 * A foot modifier's state (a `FOOT_LOCK`'s locks, a `FOOT_IK`'s drop), null for another type.
 * @internal
 */
export const createFootModifierState = (type: number) =>
  type === ANIM_MODIFIER.FOOT_LOCK
    ? new Float64Array(LOCK_STATE_COUNT)
    : type === ANIM_MODIFIER.FOOT_IK
      ? new Float64Array(IK_STATE_COUNT)
      : null;

/**
 * The visual's transform in the world into `visualFrame` (the root's world matrix × the
 * presentation's transform in the root, the root's alone without one) and its inverse into
 * `visualInverse`.
 * @internal
 */
export const writeVisualFrame = (data: AnimationData) => {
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
      visualFrame[row] = a * r0 + b * r1 + c * r2;
      visualFrame[row + 3] = a * r3 + b * r4 + c * r5;
      visualFrame[row + 6] = a * r6 + b * r7 + c * r8;
      visualFrame[row + 9] = a * p[0] + b * p[1] + c * p[2] + e[row + 12];
    }
  } else {
    for (let row = 0; row < 3; row++) {
      visualFrame[row] = e[row];
      visualFrame[row + 3] = e[row + 4];
      visualFrame[row + 6] = e[row + 8];
      visualFrame[row + 9] = e[row + 12];
    }
  }
  // The 3 × 3's inverse by its cofactors, then the translation taken back through it
  // Row by row: a b c / d f g / h i j
  const a = visualFrame[0];
  const b = visualFrame[3];
  const c = visualFrame[6];
  const d = visualFrame[1];
  const f = visualFrame[4];
  const g = visualFrame[7];
  const h = visualFrame[2];
  const i = visualFrame[5];
  const j = visualFrame[8];
  const c00 = f * j - g * i;
  const c01 = g * h - d * j;
  const c02 = d * i - f * h;
  const det = a * c00 + b * c01 + c * c02;
  const k = det !== 0 ? 1 / det : 0;
  visualInverse[0] = c00 * k;
  visualInverse[1] = c01 * k;
  visualInverse[2] = c02 * k;
  visualInverse[3] = (c * i - b * j) * k;
  visualInverse[4] = (a * j - c * h) * k;
  visualInverse[5] = (b * h - a * i) * k;
  visualInverse[6] = (b * g - c * f) * k;
  visualInverse[7] = (c * d - a * g) * k;
  visualInverse[8] = (a * f - b * d) * k;
  const tx = visualFrame[9];
  const ty = visualFrame[10];
  const tz = visualFrame[11];
  for (let row = 0; row < 3; row++) {
    visualInverse[row + 9] = -(
      visualInverse[row] * tx +
      visualInverse[row + 3] * ty +
      visualInverse[row + 6] * tz
    );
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
 * modifier's); whether its leg needs a solve. The frame's `dt` is read here, not passed: a double
 * argument to a call V8 doesn't inline is boxed, an allocation a frame */
const updateFootLock = (modifier: AnimModifierInstance, mesh: Float64Array, side: number) => {
  const { values, bones } = modifier;
  const state = modifier.state!;
  const o = side * LOCK.SIDE;
  const v = side * MODIFIER_VALUE.FOOT_SIDE;
  const c = bones[3 + side * 3] * MESH_FLOATS + 4;
  const px = mesh[c];
  const py = mesh[c + 1];
  const pz = mesh[c + 2];
  // The pose's foot in the world
  const wx = visualFrame[0] * px + visualFrame[3] * py + visualFrame[6] * pz + visualFrame[9];
  const wy = visualFrame[1] * px + visualFrame[4] * py + visualFrame[7] * pz + visualFrame[10];
  const wz = visualFrame[2] * px + visualFrame[5] * py + visualFrame[8] * pz + visualFrame[11];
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
      const fall = blendTime > 0 ? syncNumbers[SYNC_NUMBER.DT] / blendTime : 1;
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
  targets[to] =
    visualInverse[0] * tx + visualInverse[3] * ty + visualInverse[6] * tz + visualInverse[9];
  targets[to + 1] =
    visualInverse[1] * tx + visualInverse[4] * ty + visualInverse[7] * tz + visualInverse[10];
  targets[to + 2] =
    visualInverse[2] * tx + visualInverse[5] * ty + visualInverse[8] * tz + visualInverse[11];
  return true;
};

/**
 * A `FOOT_LOCK` on the instance's pose (see the header).
 * @internal
 */
export const applyFootLock = (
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
  // A teleport drops the locks: the root over TELEPORT_SPEED (physics' interpolation spreads a
  // teleport at a step over the frames shown until the next one), or over TELEPORT in a frame (a
  // hitch's long frame)
  const dt = syncNumbers[SYNC_NUMBER.DT];
  const e = data.root.matrixWorld.elements;
  const mx = e[12] - state[LOCK_ROOT];
  const my = e[13] - state[LOCK_ROOT + 1];
  const mz = e[14] - state[LOCK_ROOT + 2];
  const moved = mx * mx + my * my + mz * mz;
  const teleport = Math.min(TELEPORT, TELEPORT_SPEED * dt);
  if (state[LOCK_HAS_ROOT] && moved > teleport * teleport) state.fill(0);
  state[LOCK_ROOT] = e[12];
  state[LOCK_ROOT + 1] = e[13];
  state[LOCK_ROOT + 2] = e[14];
  state[LOCK_HAS_ROOT] = 1;

  writeFootShares(instance, modifier);
  writeChainMesh(pose, parents, chain, mesh);
  const isLeftSolved = updateFootLock(modifier, mesh, 0);
  const isRightSolved = updateFootLock(modifier, mesh, 1);
  values[MODIFIER_VALUE.LOCK_DROP] = 0;
  if (!isLeftSolved && !isRightSolved) return;
  // The pelvis lowered as far as a held leg needs; a free leg then solved back to its pose's foot
  legDrop[LEG_DROP.DROP] = 0;
  legDrop[LEG_DROP.CAP] = 0;
  if (isLeftSolved) writeLegDrop(mesh, bones, 0, targets, 0);
  if (isRightSolved) writeLegDrop(mesh, bones, 1, targets, 3);
  const drop = legDrop[LEG_DROP.DROP];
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

/** A foot's `FOOT_IK` target into `targets` at `side * 3`: the floor's height under it (in the
 * world) plus its height over the visual's ground in the pose, at least its rest height and its
 * toes' rest height over theirs, by the modifier's weight; its lift into `values` */
const writeFootIkTarget = (
  modifier: AnimModifierInstance,
  mesh: Float64Array,
  floor: Float64Array,
  side: number
) => {
  const { values, bones } = modifier;
  const rest = modifier.rest!;
  const c = bones[3 + side * 3] * MESH_FLOATS + 4;
  const px = mesh[c];
  const py = mesh[c + 1];
  const pz = mesh[c + 2];
  // Its height over the visual's ground, rig units: never under its rest's, nor its toes' under
  // theirs
  let height = py;
  if (height < rest[side]) height = rest[side];
  const toes = bones.length > 7 ? bones[7 + side] : -1;
  if (toes >= 0) {
    const toesUp = py + rest[2 + side] - mesh[toes * MESH_FLOATS + 5];
    if (height < toesUp) height = toesUp;
  }
  // The pose's foot in the world, and the floor's height under it
  const wx = visualFrame[0] * px + visualFrame[3] * py + visualFrame[6] * pz + visualFrame[9];
  const wy = visualFrame[1] * px + visualFrame[4] * py + visualFrame[7] * pz + visualFrame[10];
  const wz = visualFrame[2] * px + visualFrame[5] * py + visualFrame[8] * pz + visualFrame[11];
  const ny = floor[4];
  let ground = floor[1];
  if (ny > MIN_NORMAL_Y) ground -= (floor[3] * (wx - floor[0]) + floor[5] * (wz - floor[2])) / ny;
  // Up the visual's up: its height × the frame's scale along it
  const scale = Math.sqrt(
    visualFrame[3] * visualFrame[3] +
      visualFrame[4] * visualFrame[4] +
      visualFrame[5] * visualFrame[5]
  );
  const lift = (ground + height * scale - wy) * values[MODIFIER_VALUE.WEIGHT];
  values[MODIFIER_VALUE.FOOT_LIFT + side * MODIFIER_VALUE.FOOT_SIDE] = lift;
  const ty = wy + lift;
  const to = side * 3;
  targets[to] =
    visualInverse[0] * wx + visualInverse[3] * ty + visualInverse[6] * wz + visualInverse[9];
  targets[to + 1] =
    visualInverse[1] * wx + visualInverse[4] * ty + visualInverse[7] * wz + visualInverse[10];
  targets[to + 2] =
    visualInverse[2] * wx + visualInverse[5] * ty + visualInverse[8] * wz + visualInverse[11];
};

/** The turn from the rig's up to the floor's normal (its world normal in `floor[3..5]` taken into
 * the rig's space) into `tilt[0..3]` */
const writeFloorTurn = (floor: Float64Array) => {
  const x = visualInverse[0] * floor[3] + visualInverse[3] * floor[4] + visualInverse[6] * floor[5];
  const y = visualInverse[1] * floor[3] + visualInverse[4] * floor[4] + visualInverse[7] * floor[5];
  const z = visualInverse[2] * floor[3] + visualInverse[5] * floor[4] + visualInverse[8] * floor[5];
  const length = Math.sqrt(x * x + y * y + z * z);
  // (up × n, 1 + up · n), normalized; none for a normal facing down
  const w = 1 + y / length;
  if (!(w > 1e-6)) {
    tilt[0] = tilt[1] = tilt[2] = 0;
    tilt[3] = 1;
    return;
  }
  const qx = z / length;
  const qz = -x / length;
  const q = Math.sqrt(qx * qx + qz * qz + w * w);
  tilt[0] = qx / q;
  tilt[1] = 0;
  tilt[2] = qz / q;
  tilt[3] = w / q;
};

/** A foot's rotation in the root's space turned toward the floor by `amount` (0-1) of `tilt[0..3]`
 * (nlerped from none), in `mesh`; the angle into `values` */
const tiltFoot = (
  modifier: AnimModifierInstance,
  mesh: Float64Array,
  side: number,
  amount: number
) => {
  const sign = tilt[3] < 0 ? -amount : amount;
  tilt[4] = tilt[0] * sign;
  tilt[5] = tilt[1] * sign;
  tilt[6] = tilt[2] * sign;
  tilt[7] = 1 - amount + tilt[3] * sign;
  const length = Math.sqrt(tilt[4] ** 2 + tilt[5] ** 2 + tilt[6] ** 2 + tilt[7] ** 2);
  for (let c = 4; c < 8; c++) tilt[c] /= length;
  const w = tilt[7] > 1 ? 1 : tilt[7];
  modifier.values[MODIFIER_VALUE.FOOT_TILT + side * MODIFIER_VALUE.FOOT_SIDE] = 2 * Math.acos(w);
  const o = modifier.bones[3 + side * 3] * MESH_FLOATS;
  multiplyQuat(tilt, 4, mesh, o, tilt, 8);
  for (let c = 0; c < 4; c++) mesh[o + c] = tilt[8 + c];
};

/**
 * A `FOOT_IK` on the instance's pose (see the header).
 * @internal
 */
export const applyFootIk = (
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  mesh: Float64Array
) => {
  const { values, bones, chain } = modifier;
  const state = modifier.state!;
  const compiled = modifier.modifier;
  const { pose } = data;
  const { parents } = data.rig;
  const source = instance.character?.numbers;
  const hasFloor = !!source && source[CHARACTER_FACT_NUMBER.FLOOR_HIT] === 1;
  writeFootShares(instance, modifier);
  writeChainMesh(pose, parents, chain, mesh);
  writeVisualFrame(data);
  const scale = Math.sqrt(
    visualFrame[3] * visualFrame[3] +
      visualFrame[4] * visualFrame[4] +
      visualFrame[5] * visualFrame[5]
  );
  legDrop[LEG_DROP.DROP] = 0;
  if (hasFloor) {
    floor[0] = source[CHARACTER_FACT_NUMBER.FLOOR_X];
    floor[1] = source[CHARACTER_FACT_NUMBER.FLOOR_Y];
    floor[2] = source[CHARACTER_FACT_NUMBER.FLOOR_Z];
    floor[3] = source[CHARACTER_FACT_NUMBER.NORMAL_X];
    floor[4] = source[CHARACTER_FACT_NUMBER.NORMAL_Y];
    floor[5] = source[CHARACTER_FACT_NUMBER.NORMAL_Z];
    writeFootIkTarget(modifier, mesh, floor, 0);
    writeFootIkTarget(modifier, mesh, floor, 1);
    // How far the pelvis must lower for the legs to reach their targets, rig units
    legDrop[LEG_DROP.CAP] = scale > 0 ? compiled.maxDrop / scale : 0;
    if (legDrop[LEG_DROP.CAP] > 0) {
      writeLegDrop(mesh, bones, 0, targets, 0);
      writeLegDrop(mesh, bones, 1, targets, 3);
    }
  } else {
    // No floor: the feet where the pose has them, the drop easing back
    for (let side = 0; side < 2; side++) {
      const v = side * MODIFIER_VALUE.FOOT_SIDE;
      values[MODIFIER_VALUE.FOOT_LIFT + v] = NaN;
      values[MODIFIER_VALUE.FOOT_TILT + v] = 0;
    }
  }
  // The drop eased toward what the legs need (in the world), at once the first time
  const target = legDrop[LEG_DROP.DROP] * scale;
  let drop = state[IK_DROP];
  if (state[IK_HAS_DROP] === 0) {
    state[IK_HAS_DROP] = 1;
    drop = target;
  } else {
    const dt = syncNumbers[SYNC_NUMBER.DT];
    drop += (target - drop) * (dt > 0 ? 1 - Math.pow(2, -dt / compiled.dropHalfLife) : 0);
    if (Math.abs(target - drop) < 1e-5) drop = target;
  }
  state[IK_DROP] = drop;
  values[MODIFIER_VALUE.IK_DROP] = drop;
  if (!hasFloor && !(drop > 0)) return;
  if (drop > 0) {
    legDrop[LEG_DROP.DROP] = drop / scale;
    lowerBone(pose, parents, mesh, bones[0]);
    writeChainMesh(pose, parents, chain, mesh);
  }
  if (!hasFloor) {
    // The pose's feet, back under the lowered pelvis
    for (let side = 0; side < 2; side++) {
      const c = bones[3 + side * 3] * MESH_FLOATS + 4;
      targets[side * 3] = mesh[c];
      targets[side * 3 + 1] = mesh[c + 1] + legDrop[LEG_DROP.DROP];
      targets[side * 3 + 2] = mesh[c + 2];
    }
  } else {
    // Each foot turned toward the floor by its planted share × the weight
    writeFloorTurn(floor);
    const weight = values[MODIFIER_VALUE.WEIGHT];
    for (let side = 0; side < 2; side++) {
      const share = values[MODIFIER_VALUE.FOOT_SHARE + side * MODIFIER_VALUE.FOOT_SIDE];
      tiltFoot(modifier, mesh, side, (share > 1 ? 1 : share) * weight);
    }
  }
  solveTwoBone(pose, parents, mesh, bones[1], bones[2], bones[3], targets, 0);
  solveTwoBone(pose, parents, mesh, bones[4], bones[5], bones[6], targets, 3);
};
