// The `AIM_IK` pose modifier (p403 Phase 2, p400 D2): a held item's barrel put on the aim point
// after `AIM_YAW` and an additive aim layer brought it close.
// - The reads (`IkTargets.ts`): the aim point (any target's position) once, and the barrel (a
//   `TRANSFORM` target: its position the muzzle, its rotation's +z the barrel) each time the spine
//   has turned. The barrel turns with the spine only when it hangs from a bone of this instance at
//   or below `SPINE_1` (an item attached by `attachToBone`, or a socket of the rig): an item on
//   the hips (a holster), not attached to a bone or a world place gives no correction (weight 0).
// - The error: the yaw about the visual's up and the pitch from the barrel's direction to the
//   direction from the muzzle to the point (`values`' `AIM_ERROR*`, before the turn).
// - The turn: the rotation that takes the barrel's direction onto that one (the pitch about the
//   horizontal across the barrel, then the yaw about the up: the item stays upright), split evenly
//   over the mapped spine bones about one axis in the root's space, so the shares add and the last
//   spine bone, the arms and the item under it turn by the whole of it, the hips and legs not at
//   all (`AIM_YAW`'s way: each bone's local rotation against its parent's from before the pass).
//   The muzzle moves as the spine turns, so the barrel is read again and the turn repeated, at
//   most `MAX_PASSES` times, until it's within `TOLERANCE`; the turns together at most the
//   modifier's `maxAngle` (its `maxCorrection`).
// - The weight (the modifier's × its layer's applied weight, so it eases with the aim layer): under
//   1 each spine bone's local rotation nlerped from the pose's toward the solve's, as the IK
//   modifiers do.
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
} as const;
const numbers = new Float64Array(16);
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

/** The error from the barrel to the point into `numbers`' `YAW`, `PITCH` and `ANGLE`: false (none
 * written) with the point at the muzzle or the barrel straight up or down (no yaw to take) */
const writeError = () => {
  const dx = numbers[NUMBER.DIR_X];
  const dy = numbers[NUMBER.DIR_Y];
  const dz = numbers[NUMBER.DIR_Z];
  let vx = numbers[NUMBER.POINT_X] - numbers[NUMBER.MUZZLE_X];
  let vy = numbers[NUMBER.POINT_Y] - numbers[NUMBER.MUZZLE_Y];
  let vz = numbers[NUMBER.POINT_Z] - numbers[NUMBER.MUZZLE_Z];
  const distance = Math.sqrt(vx * vx + vy * vy + vz * vz);
  const flat = Math.sqrt(dx * dx + dz * dz);
  if (!(distance > EPSILON) || !(flat > 1e-6)) return false;
  vx /= distance;
  vy /= distance;
  vz /= distance;
  let yaw = Math.atan2(vx, vz) - Math.atan2(dx, dz);
  yaw -= 2 * Math.PI * Math.floor((yaw + Math.PI) / (2 * Math.PI));
  numbers[NUMBER.YAW] = yaw;
  numbers[NUMBER.PITCH] = Math.atan2(vy, Math.sqrt(vx * vx + vz * vz)) - Math.atan2(dy, flat);
  const dot = vx * dx + vy * dy + vz * dz;
  numbers[NUMBER.ANGLE] = Math.acos(dot > 1 ? 1 : dot < -1 ? -1 : dot);
  return true;
};

/** One spine bone's share (of `count`) of the turn that takes the barrel onto the point (the pitch
 * about the horizontal across it, then the yaw about the up), its angle within what's left of the
 * modifier's largest correction, into `share`; false when there's none to take */
const writeShare = (modifier: AnimModifierInstance, count: number) => {
  const dx = numbers[NUMBER.DIR_X];
  const dz = numbers[NUMBER.DIR_Z];
  const flat = Math.sqrt(dx * dx + dz * dz);
  // Up by the pitch is a turn of −pitch about up × barrel = (z, 0, −x)
  const ph = -numbers[NUMBER.PITCH] * 0.5;
  const ps = Math.sin(ph) / flat;
  const pc = Math.cos(ph);
  const px = dz * ps;
  const pz = -dx * ps;
  const yh = numbers[NUMBER.YAW] * 0.5;
  const ys = Math.sin(yh);
  const yc = Math.cos(yh);
  // yaw × pitch: (0, ys, 0, yc) × (px, 0, pz, pc)
  let rx = yc * px + ys * pz;
  let ry = pc * ys;
  let rz = yc * pz - ys * px;
  let rw = yc * pc;
  if (rw < 0) {
    rx = -rx;
    ry = -ry;
    rz = -rz;
    rw = -rw;
  }
  const sin = Math.sqrt(rx * rx + ry * ry + rz * rz);
  if (!(sin > 1e-12)) return false;
  let angle = 2 * Math.atan2(sin, rw);
  const left = modifier.modifier.maxAngle - numbers[NUMBER.APPLIED];
  if (angle > left) angle = left;
  if (!(angle > 0)) return false;
  numbers[NUMBER.APPLIED] += angle;
  const half = (angle / count) * 0.5;
  const k = Math.sin(half) / sin;
  share[0] = rx * k;
  share[1] = ry * k;
  share[2] = rz * k;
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
  if (isBlended) blendRotations(pose, bones, values);
};
