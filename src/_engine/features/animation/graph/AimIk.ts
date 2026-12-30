// The `AIM_IK` pose modifier (p403 Phase 2, p400 D2): a held item's barrel put on the aim point
// after `AIM_YAW` and an additive aim layer brought it close.
// - The reads (`IkTargets.ts`): the aim point (any target's position) once, and the barrel (a
//   `TRANSFORM` target: its position the muzzle, its rotation's +z the barrel) each time the spine
//   has turned. The barrel turns with the spine only when it hangs from a bone of this instance at
//   or below `SPINE_1` (an item attached by `attachToBone`, or a socket of the rig): an item on
//   the hips (a holster), not attached to a bone or a world place gives no correction (weight 0).
// - The error: the yaw about the visual's up and the pitch from the barrel's direction to the
//   direction from the muzzle to the point (`values`' `AIM_ERROR*`, before the turn).
// - The turn: the shortest arc from the barrel's direction to that one (its axis the barrel × the
//   direction to the point: a turn split into a yaw about the up and a pitch would swing a barrel
//   aimed steeply down or up about the spine by the yaw's large angle, and the passes overshoot,
//   p403 Phase 2's measurement), split evenly over the mapped spine bones about one axis in the
//   root's space, so the shares add and the last spine bone, the arms and the item under it turn
//   by the whole of it, the hips and legs not at all (`AIM_YAW`'s way: each bone's local rotation
//   against its parent's from before the pass).
//   The muzzle moves as the spine turns, so the barrel is read again and the turn repeated, at
//   most `MAX_PASSES` times, until it's within `TOLERANCE`; the turns together at most the
//   modifier's `maxAngle` (its `maxCorrection`).
// - The weight (the modifier's × its layer's applied weight, so it eases with the aim layer): under
//   1 each spine bone's local rotation nlerped from the pose's toward the solve's, as the IK
//   modifiers do.
// - Its `state` keeps the barrel as the frame left it, and its direction before the turn (the
//   draw's: `AIM_STATE`).
// Nothing allocates a frame, and no double crosses a call (the module's `numbers`, `values`).
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import type { AnimationData } from '../AnimationTypes';
import {
  LAYER_VALUE,
  MODIFIER_VALUE,
  type AnimGraphInstance,
  type AnimModifierInstance,
} from './AnimGraphSeam';
import { blendRotations, keepRotations } from './IkModifiers';
import { ikTarget, IK_TARGET, readIkTarget } from './IkTargets';
import { MESH_FLOATS, writeChainMesh, writeLocalRotation } from './PoseMath';

/** The most passes a frame: the muzzle's move with the spine leaves the next pass a fraction of the
 * last one's error (its distance from the spine over the point's), so two land a far point */
const MAX_PASSES = 4;
/** An error under this (radians, about 0.0006°) is on the point */
const TOLERANCE = 1e-5;
/** A direction shorter than this has none */
const EPSILON = 1e-9;

/**
 * An `AIM_IK`'s `state`: the barrel as the last frame left it, in the rig's space (its muzzle, its
 * direction, a unit vector), its direction before the turn, and whether it was read (1); the
 * draw's.
 * @internal
 */
export const AIM_STATE = {
  MUZZLE_X: 0,
  MUZZLE_Y: 1,
  MUZZLE_Z: 2,
  DIR_X: 3,
  DIR_Y: 4,
  DIR_Z: 5,
  START_X: 6,
  START_Y: 7,
  START_Z: 8,
  HAS_BARREL: 9,
} as const;

/**
 * How many slots an `AIM_IK`'s `state` has.
 * @internal
 */
export const AIM_STATE_FLOATS = 10;

/** The doubles the frame passes between its steps */
const NUMBER = {
  /** The aim point, in the rig's space */
  POINT_X: 0,
  POINT_Y: 1,
  POINT_Z: 2,
  /** The muzzle, in the rig's space */
  MUZZLE_X: 3,
  MUZZLE_Y: 4,
  MUZZLE_Z: 5,
  /** The barrel's direction, a unit vector in the rig's space */
  DIR_X: 6,
  DIR_Y: 7,
  DIR_Z: 8,
  /** The barrel's direction before the turn */
  START_X: 9,
  START_Y: 10,
  START_Z: 11,
  /** The error: its yaw (positive left) and pitch (positive up), and its whole angle, radians */
  YAW: 12,
  PITCH: 13,
  ANGLE: 14,
  /** The turns' angles so far this frame, radians */
  APPLIED: 15,
  /** The direction from the muzzle to the point, a unit vector in the rig's space */
  TO_X: 16,
  TO_Y: 17,
  TO_Z: 18,
} as const;
const numbers = new Float64Array(19);
/** One spine bone's share of the turn, a quaternion in the root's space */
const share = new Float64Array(4);
/** A bone's rotation in the root's space turned by its share */
const turned = new Float64Array(4);

/** Whether `bone` is `ancestor` or below it */
const isBelow = (parents: Int16Array, bone: number, ancestor: number) => {
  for (let b = bone; b >= 0; b = parents[b]) if (b === ancestor) return true;
  return false;
};

/** The barrel read into `numbers`' `MUZZLE_*` and `DIR_*`: false while it's unset, or not on a bone
 * of this instance the spine turns (`SPINE_1` or below it) */
const readBarrel = (
  world: ECSWorld,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance
) => {
  if (!readIkTarget(world, data, instance, modifier.modifier.barrelTarget)) return false;
  const bone = ikTarget[IK_TARGET.BONE];
  if (bone < 0 || !isBelow(data.rig.parents, bone, modifier.bones[0])) return false;
  numbers[NUMBER.MUZZLE_X] = ikTarget[IK_TARGET.X];
  numbers[NUMBER.MUZZLE_Y] = ikTarget[IK_TARGET.Y];
  numbers[NUMBER.MUZZLE_Z] = ikTarget[IK_TARGET.Z];
  // The rotation's +z
  const x = ikTarget[IK_TARGET.QX];
  const y = ikTarget[IK_TARGET.QY];
  const z = ikTarget[IK_TARGET.QZ];
  const w = ikTarget[IK_TARGET.QW];
  numbers[NUMBER.DIR_X] = 2 * (x * z + w * y);
  numbers[NUMBER.DIR_Y] = 2 * (y * z - w * x);
  numbers[NUMBER.DIR_Z] = 1 - 2 * (x * x + y * y);
  return true;
};

/** The error from the barrel to the point into `numbers`' `YAW`, `PITCH` and `ANGLE`, and the
 * direction to the point into `TO_*`: false (none written) with the point at the muzzle */
const writeError = () => {
  const dx = numbers[NUMBER.DIR_X];
  const dy = numbers[NUMBER.DIR_Y];
  const dz = numbers[NUMBER.DIR_Z];
  let vx = numbers[NUMBER.POINT_X] - numbers[NUMBER.MUZZLE_X];
  let vy = numbers[NUMBER.POINT_Y] - numbers[NUMBER.MUZZLE_Y];
  let vz = numbers[NUMBER.POINT_Z] - numbers[NUMBER.MUZZLE_Z];
  const distance = Math.sqrt(vx * vx + vy * vy + vz * vz);
  const flat = Math.sqrt(dx * dx + dz * dz);
  if (!(distance > EPSILON)) return false;
  vx /= distance;
  vy /= distance;
  vz /= distance;
  numbers[NUMBER.TO_X] = vx;
  numbers[NUMBER.TO_Y] = vy;
  numbers[NUMBER.TO_Z] = vz;
  let yaw = Math.atan2(vx, vz) - Math.atan2(dx, dz);
  yaw -= 2 * Math.PI * Math.floor((yaw + Math.PI) / (2 * Math.PI));
  numbers[NUMBER.YAW] = yaw;
  numbers[NUMBER.PITCH] = Math.atan2(vy, Math.sqrt(vx * vx + vz * vz)) - Math.atan2(dy, flat);
  const dot = vx * dx + vy * dy + vz * dz;
  numbers[NUMBER.ANGLE] = Math.acos(dot > 1 ? 1 : dot < -1 ? -1 : dot);
  return true;
};

/** One spine bone's share (of `count`) of the shortest turn that takes the barrel's direction
 * onto the direction to the point, its angle within what's left of the modifier's largest
 * correction, into `share`; false when there's none to take (or the point is straight behind) */
const writeShare = (modifier: AnimModifierInstance, count: number) => {
  const dx = numbers[NUMBER.DIR_X];
  const dy = numbers[NUMBER.DIR_Y];
  const dz = numbers[NUMBER.DIR_Z];
  const vx = numbers[NUMBER.TO_X];
  const vy = numbers[NUMBER.TO_Y];
  const vz = numbers[NUMBER.TO_Z];
  // The axis: barrel × to the point
  const ax = dy * vz - dz * vy;
  const ay = dz * vx - dx * vz;
  const az = dx * vy - dy * vx;
  const sin = Math.sqrt(ax * ax + ay * ay + az * az);
  if (!(sin > 1e-12)) return false;
  let angle = Math.atan2(sin, dx * vx + dy * vy + dz * vz);
  const left = modifier.modifier.maxAngle - numbers[NUMBER.APPLIED];
  if (angle > left) angle = left;
  if (!(angle > 0)) return false;
  numbers[NUMBER.APPLIED] += angle;
  const half = (angle / count) * 0.5;
  const k = Math.sin(half) / sin;
  share[0] = ax * k;
  share[1] = ay * k;
  share[2] = az * k;
  share[3] = Math.cos(half);
  return true;
};

/** Each mapped spine bone turned by `share` in the root's space, its local rotation against its
 * parent's from before the pass (so the shares add down the spine) */
const turnSpine = (data: AnimationData, modifier: AnimModifierInstance, mesh: Float64Array) => {
  const { bones } = modifier;
  const { pose } = data;
  const { parents } = data.rig;
  const ax = share[0];
  const ay = share[1];
  const az = share[2];
  const aw = share[3];
  for (let i = 0; i < bones.length; i++) {
    const bone = bones[i];
    if (bone < 0) continue;
    const o = bone * MESH_FLOATS;
    const bx = mesh[o];
    const by = mesh[o + 1];
    const bz = mesh[o + 2];
    const bw = mesh[o + 3];
    turned[0] = aw * bx + ax * bw + ay * bz - az * by;
    turned[1] = aw * by - ax * bz + ay * bw + az * bx;
    turned[2] = aw * bz + ax * by - ay * bx + az * bw;
    turned[3] = aw * bw - ax * bx - ay * by - az * bz;
    writeLocalRotation(pose, bone, parents, mesh, turned, 0);
  }
  writeChainMesh(pose, parents, modifier.chain, mesh);
};

/** The angle between the barrel's direction before the turn and now, radians */
const writeCorrection = (values: Float64Array) => {
  const dot =
    numbers[NUMBER.START_X] * numbers[NUMBER.DIR_X] +
    numbers[NUMBER.START_Y] * numbers[NUMBER.DIR_Y] +
    numbers[NUMBER.START_Z] * numbers[NUMBER.DIR_Z];
  values[MODIFIER_VALUE.AIM_CORRECTION] = Math.acos(dot > 1 ? 1 : dot < -1 ? -1 : dot);
};

/** The barrel as the frame left it, and its direction before the turn, into `state` */
const keepBarrel = (state: Float64Array) => {
  state[AIM_STATE.MUZZLE_X] = numbers[NUMBER.MUZZLE_X];
  state[AIM_STATE.MUZZLE_Y] = numbers[NUMBER.MUZZLE_Y];
  state[AIM_STATE.MUZZLE_Z] = numbers[NUMBER.MUZZLE_Z];
  state[AIM_STATE.DIR_X] = numbers[NUMBER.DIR_X];
  state[AIM_STATE.DIR_Y] = numbers[NUMBER.DIR_Y];
  state[AIM_STATE.DIR_Z] = numbers[NUMBER.DIR_Z];
  state[AIM_STATE.START_X] = numbers[NUMBER.START_X];
  state[AIM_STATE.START_Y] = numbers[NUMBER.START_Y];
  state[AIM_STATE.START_Z] = numbers[NUMBER.START_Z];
  state[AIM_STATE.HAS_BARREL] = 1;
};

/**
 * An `AIM_IK` for the frame: the barrel read (on a bone the spine turns; else nothing, at weight
 * 0), its error to the aim point, and the spine turned in even shares by what takes the barrel onto
 * it, passes repeated as the muzzle moves, at most the largest correction; blended by the weight.
 * @internal
 */
export const applyAimIk = (
  world: ECSWorld,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  mesh: Float64Array
) => {
  const { values, bones } = modifier;
  const compiled = modifier.modifier;
  const state = modifier.state!;
  state[AIM_STATE.HAS_BARREL] = 0;
  values[MODIFIER_VALUE.AIM_ERROR] = NaN;
  values[MODIFIER_VALUE.AIM_ERROR_YAW] = NaN;
  values[MODIFIER_VALUE.AIM_ERROR_PITCH] = NaN;
  values[MODIFIER_VALUE.AIM_CORRECTION] = NaN;
  values[MODIFIER_VALUE.AIM_MISS] = NaN;
  const layerWeight = instance.layers[compiled.layer].values[LAYER_VALUE.WEIGHT];
  values[MODIFIER_VALUE.WEIGHT] *= layerWeight > 1 ? 1 : layerWeight > 0 ? layerWeight : 0;
  if (
    !(values[MODIFIER_VALUE.WEIGHT] > 0) ||
    !readIkTarget(world, data, instance, compiled.target)
  ) {
    values[MODIFIER_VALUE.WEIGHT] = 0;
    return;
  }
  numbers[NUMBER.POINT_X] = ikTarget[IK_TARGET.X];
  numbers[NUMBER.POINT_Y] = ikTarget[IK_TARGET.Y];
  numbers[NUMBER.POINT_Z] = ikTarget[IK_TARGET.Z];
  if (!readBarrel(world, data, instance, modifier) || !writeError()) {
    values[MODIFIER_VALUE.WEIGHT] = 0;
    return;
  }
  values[MODIFIER_VALUE.AIM_ERROR] = numbers[NUMBER.ANGLE];
  values[MODIFIER_VALUE.AIM_ERROR_YAW] = numbers[NUMBER.YAW];
  values[MODIFIER_VALUE.AIM_ERROR_PITCH] = numbers[NUMBER.PITCH];
  numbers[NUMBER.START_X] = numbers[NUMBER.DIR_X];
  numbers[NUMBER.START_Y] = numbers[NUMBER.DIR_Y];
  numbers[NUMBER.START_Z] = numbers[NUMBER.DIR_Z];
  numbers[NUMBER.APPLIED] = 0;
  let count = 0;
  for (let i = 0; i < bones.length; i++) if (bones[i] >= 0) count++;
  const { pose } = data;
  writeChainMesh(pose, data.rig.parents, modifier.chain, mesh);
  const isBlended = values[MODIFIER_VALUE.WEIGHT] < 1;
  if (isBlended) keepRotations(pose, bones);
  let isOn = true;
  for (let pass = 0; pass < MAX_PASSES && numbers[NUMBER.ANGLE] > TOLERANCE; pass++) {
    if (!writeShare(modifier, count)) break;
    turnSpine(data, modifier, mesh);
    // The barrel where the turn took it (the muzzle moved with the spine)
    if (!readBarrel(world, data, instance, modifier) || !writeError()) {
      isOn = false;
      break;
    }
  }
  if (isOn) {
    values[MODIFIER_VALUE.AIM_MISS] = numbers[NUMBER.ANGLE];
    writeCorrection(values);
  }
  if (!isBlended) {
    if (isOn) keepBarrel(state);
    return;
  }
  blendRotations(pose, bones, values);
  // The barrel where the blend left it, for the draw
  writeChainMesh(pose, data.rig.parents, modifier.chain, mesh);
  if (isOn && readBarrel(world, data, instance, modifier)) keepBarrel(state);
};
