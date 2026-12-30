// The `HAND_IK` pose modifier (p404 Phase 1, p400 D2): an arm's hand, or a socket on it (its tip),
// put on a `TRANSFORM` target by `TWO_BONE_IK`'s solve (`PoseIK.ts`' `solveTwoBonePole`), its
// attach `IkModifiers.ts`' (`createHandParts`: the arm, and the tip in `solve` at `HAND_SOLVE`).
// - The share (`HAND_SHARE`): over its layer's active AnimStates, each one's weight in the blend
//   when its `states` names it (all without `states`), × with a `curve` the curves of that name of
//   its clips (`ClipPlayback.ik`, the clip set's `ik`) at their times, by the clips' blend weights
//   (a clip without one counts 0): each curve 0 before `from`, a smoothstep up to 1 at `peak` and
//   back down to 0 at `to`, a clip's curves of one name added up to 1. 1 without either.
// - The weight: the modifier's × the share, eased together by its `weightBlendTime` (p404 Phase 3,
//   `applyPoseModifiers`: an `INERTIALIZE` switch in or out of its `states` puts the share at 1 or
//   0 at once), × its layer's applied weight; 0, or its target unset, it does nothing.
// - The hand's goal: the target's rotation × the tip's inverse (the hand turned so its tip takes
//   the target's rotation), or the pose's own with `matchRotation` off; its position the target's
//   less the tip's offset turned by that rotation and scaled by the hand's scale (the socket's
//   position is in the bone's units). `HAND_GAP` is how far the pose's tip was from the target.
// - The solve, toward the pole (none: the plane the pose bends the elbow in) and the soft reach;
//   at a weight under 1 each bone's local rotation nlerped from the pose's toward the solve's (the
//   IK modifiers' `keepRotations` / `blendRotations`).
// A target hanging from this arm's own hand (an item at its socket) is where the tip is already:
// the gap 0, nothing moves (but a straight arm, which the solve bends to `MAX_EXTENSION`). Nothing allocates a frame, and no double crosses a call (`values`, the
// solve array, the module's scratch).
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import { PLAYBACK } from '../AnimationPlayer';
import type { AnimationData } from '../AnimationTypes';
import {
  LAYER_VALUE,
  MODIFIER_VALUE,
  type AnimGraphInstance,
  type AnimModifierInstance,
} from './AnimGraphSeam';
import { blendRotations, HAND_SOLVE, keepRotations } from './IkModifiers';
import { ikTarget, IK_TARGET, readIkTarget } from './IkTargets';
import { solveTwoBonePole, TWO_BONE } from './PoseIK';
import { MESH, MESH_FLOATS, multiplyQuat, writeChainMesh } from './PoseMath';
import { IK_POLE } from './PoseModifierCompile';

/**
 * A `HAND_IK`'s `state`: where its tip went (the target's position, in the rig's space) and where
 * the pose had it before the solve, and whether it ran (1); the draw's.
 * @internal
 */
export const HAND_STATE = {
  TARGET_X: 0,
  TARGET_Y: 1,
  TARGET_Z: 2,
  BEFORE_X: 3,
  BEFORE_Y: 4,
  BEFORE_Z: 5,
  HAS_RUN: 6,
} as const;

/**
 * Doubles a `HAND_IK`'s `state` has.
 * @internal
 */
export const HAND_STATE_FLOATS = 7;

// p404 Phase 4
/**
 * A `HAND_IK` with a `wall`: its `state` after `HAND_STATE`'s, the wall's plane as last eased (its
 * point and normal in the world, and whether it has one: 1), the hand's contact (0 or 1, the
 * weight's factor), the hand's target this frame (its tip's place and rotation in the rig's
 * space, `HandWall.ts`' from the plane), and the ray the wall was found by (0 forward, 1 out at
 * 45°, 2 out to the side; -1 none this frame).
 * @internal
 */
export const HAND_WALL_STATE = {
  HAS: 7,
  X: 8,
  Y: 9,
  Z: 10,
  NX: 11,
  NY: 12,
  NZ: 13,
  CONTACT: 14,
  TARGET_X: 15,
  TARGET_Y: 16,
  TARGET_Z: 17,
  TARGET_QX: 18,
  TARGET_QY: 19,
  TARGET_QZ: 20,
  TARGET_QW: 21,
  RAY: 22,
} as const;

/**
 * Doubles a `HAND_IK` with a `wall` has in its `state`.
 * @internal
 */
export const HAND_WALL_STATE_FLOATS = 23;

/**
 * A `HAND_IK` with a `wall`: where it is against the wall (`MODIFIER_VALUE.HAND_WALL`): not cast
 * (its weight 0, no physics body), no wall facing its shoulder within its reach (the rays missed,
 * a wall grazed), the wall out of its reach or too near, or on it (its contact 1).
 * @internal
 */
export const HAND_WALL = { NONE: 0, CLEAR: 1, FAR: 2, NEAR: 3, ON: 4 } as const;

/**
 * The rays a `HAND_IK` with a `wall` casts from its shoulder, each a cast of its own: forward, 45°
 * out to the hand's side, out to its side.
 * @internal
 */
export const HAND_WALL_RAYS = 3;

/** The scratch: the tip's inverse rotation, the hand's goal rotation */
const quats = new Float64Array(8);
const TIP_INVERSE = 0;
const GOAL = 4;

/** A curve's value at a clip's time: 0 out of `from`-`to`, a smoothstep up to 1 at `peak` and
 * down from it (`from` at `peak`, or `peak` at `to`: 1 there) */
const curveAt = (time: number, from: number, peak: number, to: number) => {
  if (time < from || time > to) return 0;
  let x: number;
  if (time <= peak) x = peak > from ? (time - from) / (peak - from) : 1;
  else x = to > peak ? (to - time) / (to - peak) : 1;
  return x * x * (3 - 2 * x);
};

/**
 * A `HAND_IK`'s share into its `values` (`HAND_SHARE`): its states' weights in its layer's blend,
 * each × its clips' curves of its `curve` by their blend weights (1 without a curve), before its
 * weight's ease.
 * @internal
 */
export const writeHandShare = (instance: AnimGraphInstance, modifier: AnimModifierInstance) => {
  const { values } = modifier;
  const { stateMask, curve } = modifier.modifier;
  values[MODIFIER_VALUE.HAND_SHARE] = 1;
  if (stateMask === null && curve < 0) return;
  const layer = instance.layers[modifier.modifier.layer];
  values[MODIFIER_VALUE.HAND_SHARE] = 0;
  for (let k = 0; k < layer.activeCount; k++) {
    const state = layer.activeStates[k];
    if (stateMask !== null && !stateMask[state]) continue;
    if (curve < 0) {
      values[MODIFIER_VALUE.HAND_SHARE] += layer.activeWeights[k];
      continue;
    }
    const playbacks = layer.playbacks[state];
    const pointWeights = layer.pointWeights[state];
    for (let i = 0; i < playbacks.length; i++) {
      const ik = playbacks[i].ik;
      if (!ik) continue;
      const time = playbacks[i].values[PLAYBACK.TIME];
      let sum = 0;
      for (let c = 0; c < ik.curves.length; c++) {
        if (ik.curves[c] === curve) sum += curveAt(time, ik.froms[c], ik.peaks[c], ik.tos[c]);
      }
      values[MODIFIER_VALUE.HAND_SHARE] +=
        layer.activeWeights[k] * pointWeights[i] * (sum > 1 ? 1 : sum);
    }
  }
  if (values[MODIFIER_VALUE.HAND_SHARE] > 1) values[MODIFIER_VALUE.HAND_SHARE] = 1;
};

/** `v` (in `solve` at `o`, scaled by `scale`) turned by the quaternion in `q` at `qo`, written into
 * `out` at `oo` */
const writeTurned = (
  q: Float64Array,
  qo: number,
  solve: Float64Array,
  o: number,
  scale: number,
  out: Float64Array,
  oo: number
) => {
  const vx = solve[o] * scale;
  const vy = solve[o + 1] * scale;
  const vz = solve[o + 2] * scale;
  const qx = q[qo];
  const qy = q[qo + 1];
  const qz = q[qo + 2];
  const qw = q[qo + 3];
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out[oo] = vx + qw * tx + qy * tz - qz * ty;
  out[oo + 1] = vy + qw * ty + qz * tx - qx * tz;
  out[oo + 2] = vz + qw * tz + qx * ty - qy * tx;
};

/** The hand's target into `ikTarget`: a wall hand's from its state (while it has a plane), else
 * its target's; whether it has one */
const readHandTarget = (
  world: ECSWorld,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance
) => {
  const compiled = modifier.modifier;
  if (!compiled.wall) return readIkTarget(world, data, instance, compiled.target);
  const state = modifier.state!;
  if (state[HAND_WALL_STATE.HAS] !== 1) return false;
  for (let c = 0; c < 7; c++) ikTarget[IK_TARGET.X + c] = state[HAND_WALL_STATE.TARGET_X + c];
  ikTarget[IK_TARGET.BONE] = -1;
  return true;
};

/**
 * A `HAND_IK` for the frame, its weight (its own × its share, `writeHandShare`'s) eased already:
 * × its layer's, its target read, the hand's goal from the target and the tip, the arm solved to
 * it toward its pole, blended by the weight; `values` its weight, the solve's miss and the pose's
 * gap.
 * @internal
 */
export const applyHandIk = (
  world: ECSWorld,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  mesh: Float64Array
) => {
  const { values, bones, chain } = modifier;
  const compiled = modifier.modifier;
  const solve = modifier.solve!;
  const state = modifier.state!;
  values[MODIFIER_VALUE.IK_MISS] = NaN;
  values[MODIFIER_VALUE.HAND_GAP] = NaN;
  state[HAND_STATE.HAS_RUN] = 0;
  const layerWeight = instance.layers[compiled.layer].values[LAYER_VALUE.WEIGHT];
  values[MODIFIER_VALUE.WEIGHT] *= layerWeight > 1 ? 1 : layerWeight > 0 ? layerWeight : 0;
  // A hand on a wall (p404 Phase 4): the target `HandWall.ts` put in its state this frame
  if (!(values[MODIFIER_VALUE.WEIGHT] > 0) || !readHandTarget(world, data, instance, modifier)) {
    values[MODIFIER_VALUE.WEIGHT] = 0;
    return;
  }
  const { pose } = data;
  const { parents } = data.rig;
  writeChainMesh(pose, parents, chain, mesh);
  const h = bones[2] * MESH_FLOATS;
  // The hand's goal rotation: the target's × the tip's inverse, or the pose's own
  if (compiled.matchRotation) {
    quats[TIP_INVERSE] = -solve[HAND_SOLVE.TIP_QX];
    quats[TIP_INVERSE + 1] = -solve[HAND_SOLVE.TIP_QY];
    quats[TIP_INVERSE + 2] = -solve[HAND_SOLVE.TIP_QZ];
    quats[TIP_INVERSE + 3] = solve[HAND_SOLVE.TIP_QW];
    multiplyQuat(ikTarget, IK_TARGET.QX, quats, TIP_INVERSE, quats, GOAL);
  } else {
    for (let c = 0; c < 4; c++) quats[GOAL + c] = mesh[h + MESH.QX + c];
  }
  // Where the pose has the tip (the hand's rotation now), then the hand's goal position: the
  // target less the tip's offset turned by the goal rotation
  const scale = mesh[h + MESH.SCALE];
  writeTurned(mesh, h + MESH.QX, solve, HAND_SOLVE.TIP_X, scale, state, HAND_STATE.BEFORE_X);
  state[HAND_STATE.BEFORE_X] += mesh[h + MESH.X];
  state[HAND_STATE.BEFORE_Y] += mesh[h + MESH.Y];
  state[HAND_STATE.BEFORE_Z] += mesh[h + MESH.Z];
  state[HAND_STATE.TARGET_X] = ikTarget[IK_TARGET.X];
  state[HAND_STATE.TARGET_Y] = ikTarget[IK_TARGET.Y];
  state[HAND_STATE.TARGET_Z] = ikTarget[IK_TARGET.Z];
  state[HAND_STATE.HAS_RUN] = 1;
  const gx = state[HAND_STATE.BEFORE_X] - ikTarget[IK_TARGET.X];
  const gy = state[HAND_STATE.BEFORE_Y] - ikTarget[IK_TARGET.Y];
  const gz = state[HAND_STATE.BEFORE_Z] - ikTarget[IK_TARGET.Z];
  values[MODIFIER_VALUE.HAND_GAP] = Math.sqrt(gx * gx + gy * gy + gz * gz);
  writeTurned(quats, GOAL, solve, HAND_SOLVE.TIP_X, scale, solve, TWO_BONE.TARGET_X);
  solve[TWO_BONE.TARGET_X] = ikTarget[IK_TARGET.X] - solve[TWO_BONE.TARGET_X];
  solve[TWO_BONE.TARGET_Y] = ikTarget[IK_TARGET.Y] - solve[TWO_BONE.TARGET_Y];
  solve[TWO_BONE.TARGET_Z] = ikTarget[IK_TARGET.Z] - solve[TWO_BONE.TARGET_Z];
  for (let c = 0; c < 4; c++) solve[TWO_BONE.END_QX + c] = quats[GOAL + c];
  if (compiled.poleKind === IK_POLE.POINT) {
    const hasPole = readIkTarget(world, data, instance, compiled.poleTarget);
    solve[TWO_BONE.POLE] = hasPole ? IK_POLE.POINT : IK_POLE.NONE;
    if (hasPole) {
      solve[TWO_BONE.POLE_X] = ikTarget[IK_TARGET.X];
      solve[TWO_BONE.POLE_Y] = ikTarget[IK_TARGET.Y];
      solve[TWO_BONE.POLE_Z] = ikTarget[IK_TARGET.Z];
    }
  }
  const isBlended = values[MODIFIER_VALUE.WEIGHT] < 1;
  if (isBlended) keepRotations(pose, bones);
  solveTwoBonePole(pose, parents, mesh, bones[0], bones[1], bones[2], solve);
  values[MODIFIER_VALUE.IK_MISS] = solve[TWO_BONE.MISS];
  if (isBlended) blendRotations(pose, bones, values);
};
