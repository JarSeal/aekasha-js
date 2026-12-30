// The `LOOK_AT` pose modifier (p403 Phase 1, p400 D2, D16): the spine, the neck, the head and the
// eyes turned toward a target.
// - The attach (`createLookAtParts`): the chain's joint limit records in `LOOK_BONE`'s order (the
//   rig's `limits` over the humanoid defaults, `JointLimits.ts`' cached records), and the look's
//   axis of the head and each eye in its own frame: the rig's forward at the rest pose
//   (`writeRigForwardIn`), where a rig looks when it stands at rest.
// - The target, its angle and `behind`: the target's direction from the head's origin in the rig's
//   space (the visual's frame: +z forward, +y up, +x left). Past `maxAngle` from the forward,
//   `HOLD` takes the edge of that cone toward it, `RELEASE` lets it go.
// - The eases (the modifier's `state`, `LOOK_STATE`): its own weight moves toward 1 while a target
//   is set and in front (or held), toward 0 otherwise, linearly over `blendTime`; the look's
//   direction turns toward the target's at most `turnRate` a second, and is kept while the weight
//   eases out (a target cleared turns the head back from where it looked, not from the clip's).
//   Both are in the rig's space, so a target fixed in the world turns with the body at that rate.
// - The goal at the frame's weight (the modifier's × its layer's applied weight × the eased one):
//   the head's look now (the pose's) turned toward the eased direction by that share of its yaw
//   about the visual's up and of its pitch, so a half weight looks half way and the head stays
//   upright.
// - The goal's point: the goal at the target's distance from the head as the pose has it; each bone
//   aims at it from where the head is after the bones before (a spine's pitch moves the head).
// - The chain: each mapped bone from `SPINE_1` up to `HEAD` turns by its share of what's left of the
//   turn (its share over the shares of it and the bones after it: the head takes the rest), the
//   yaw about the visual's up, then the pitch about the horizontal across the look; its local
//   rotation then held within its limit, unless the pose had it past the limit already (a clip
//   past a default isn't snapped into it as the weight eases in). What a limit keeps from one bone
//   the next ones take, measured again from where the head looks after it. `keepChest`: the
//   spine's shares × (1 − that layer's applied weight).
// - The eyes (with `eyes` and the roles): each turned from where it looks now to the goal's point
//   (the eased direction at the frame's weight, at the target's distance from the head), whole,
//   within its own limit.
// `values` from `LOOK_ANGLE`: the target's angle from the forward (NaN unset), the eased weight, the
// head's miss (the angle from its look to the goal, after the chain: what its limits or the
// spine's left) and the eyes' larger miss (NaN without eyes). Nothing allocates a frame, and no
// double crosses a call (the module's `numbers`, the quaternion scratch).
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import type { AnimationData, AnimationRig } from '../AnimationTypes';
import {
  LAYER_VALUE,
  MODIFIER_VALUE,
  TARGET,
  TARGET_FLOATS,
  TARGET_SOURCE,
  type AnimGraphInstance,
  type AnimModifierInstance,
} from './AnimGraphSeam';
import type { BoneRoleMap } from './AnimGraphTypes';
import type { IkRigData } from './IkModifiers';
import { ikTarget, IK_TARGET, readIkTarget } from './IkTargets';
import { getRigJointLimits, writeRigForwardIn } from './JointLimits';
import {
  applyHingeLimit,
  applySwingTwistLimit,
  JOINT_KIND,
  JOINT_LIMIT,
  JOINT_LIMIT_FLOATS,
} from './PoseIK';
import { MESH_FLOATS, writeChainMesh, writeLocalRotation } from './PoseMath';
import { LOOK_BEHIND, LOOK_BONE } from './PoseModifierCompile';
import { SYNC_NUMBER, syncNumbers } from './SyncGroups';

const TRS_FLOATS = 10;
/** How many bones a `LOOK_AT` names (`LOOK_BONE`'s) */
const LOOK_BONE_COUNT = 7;
/** A direction shorter than this has none */
const EPSILON = 1e-9;

/**
 * A `LOOK_AT`'s `state`: its eased weight (0-1), the look's eased direction in the rig's space (a
 * unit vector), whether it has one yet (1), and the target's last distance from the head (rig
 * units: the eyes' goal point).
 * @internal
 */
export const LOOK_STATE = {
  EASE: 0,
  DIR_X: 1,
  DIR_Y: 2,
  DIR_Z: 3,
  HAS_DIR: 4,
  DISTANCE: 5,
} as const;

/**
 * How many slots a `LOOK_AT`'s `state` has.
 * @internal
 */
export const LOOK_STATE_FLOATS = 6;

/**
 * A `LOOK_AT`'s `rest`: the look's axis (a unit vector in the bone's own frame) of the head, the left
 * eye and the right eye, 3 floats each (zeros for an eye the rig doesn't map).
 * @internal
 */
export const LOOK_REST = { HEAD: 0, LEFT_EYE: 3, RIGHT_EYE: 6 } as const;

/** The doubles the frame passes between its steps */
const NUMBER = {
  /** The goal direction at the frame's weight, from the head: x, y, z */
  GOAL_X: 0,
  GOAL_Y: 1,
  GOAL_Z: 2,
  /** A bone's look now, in the rig's space: x, y, z */
  LOOK_X: 3,
  LOOK_Y: 4,
  LOOK_Z: 5,
  /** The turn a bone takes: its yaw about the up and its pitch, radians */
  YAW: 6,
  PITCH: 7,
  /** The angle between the look and the goal, radians */
  ANGLE: 8,
  /** The eyes' goal point, in the rig's space: x, y, z */
  POINT_X: 9,
  POINT_Y: 10,
  POINT_Z: 11,
  /** A double a helper takes in: an ease's step (radians), a weight, an angle (radians) */
  INPUT: 12,
} as const;
const numbers = new Float64Array(13);
/** A bone's rotation built in the root's space: the yaw, the pitch, their product, the result */
const turn = new Float64Array(16);
/** A bone's local rotation before its turn, and a copy the limit tries */
const local = new Float64Array(8);
/** An axis, for `writeRigForwardIn` at the attach */
const axis: [number, number, number] = [0, 0, 0];

// --- The attach ---

/**
 * A `LOOK_AT`'s joint limit records in `LOOK_BONE`'s order (`JOINT_LIMIT_FLOATS` a bone: the rig's
 * `limits` over the humanoid defaults; a free joint for a bone the rig doesn't map) and its look's
 * axes (`LOOK_REST`) of the head and the eyes, from the rig's rest pose.
 * @internal
 */
export const createLookAtParts = (
  rig: AnimationRig,
  roles: BoneRoleMap | undefined,
  bones: Int16Array,
  data: IkRigData
) => {
  const records = getRigJointLimits(rig, roles, data.limits);
  const limits = new Float64Array(LOOK_BONE_COUNT * JOINT_LIMIT_FLOATS);
  bones.forEach((bone, i) => {
    if (bone < 0) return;
    const from = bone * JOINT_LIMIT_FLOATS;
    limits.set(records.subarray(from, from + JOINT_LIMIT_FLOATS), i * JOINT_LIMIT_FLOATS);
  });
  const rest = new Float64Array(9);
  const looking = [
    [LOOK_BONE.HEAD, LOOK_REST.HEAD],
    [LOOK_BONE.LEFT_EYE, LOOK_REST.LEFT_EYE],
    [LOOK_BONE.RIGHT_EYE, LOOK_REST.RIGHT_EYE],
  ] as const;
  for (const [role, at] of looking) {
    if (bones[role] < 0) continue;
    const [x, y, z] = writeRigForwardIn(rig, bones[role], axis);
    const length = Math.sqrt(x * x + y * y + z * z) || 1;
    rest.set([x / length, y / length, z / length], at);
  }
  return { limits, rest };
};

// --- The frame ---

/** A bone's look now (its mesh rotation on its look's axis, `rest` at `ro`), into `numbers`'
 * `LOOK_*` */
const writeLook = (mesh: Float64Array, bone: number, rest: Float64Array, ro: number) => {
  const o = bone * MESH_FLOATS;
  const qx = mesh[o];
  const qy = mesh[o + 1];
  const qz = mesh[o + 2];
  const qw = mesh[o + 3];
  const vx = rest[ro];
  const vy = rest[ro + 1];
  const vz = rest[ro + 2];
  // v + 2w(u × v) + 2u × (u × v)
  const cx = 2 * (qy * vz - qz * vy);
  const cy = 2 * (qz * vx - qx * vz);
  const cz = 2 * (qx * vy - qy * vx);
  numbers[NUMBER.LOOK_X] = vx + qw * cx + qy * cz - qz * cy;
  numbers[NUMBER.LOOK_Y] = vy + qw * cy + qz * cx - qx * cz;
  numbers[NUMBER.LOOK_Z] = vz + qw * cz + qx * cy - qy * cx;
};

/** The yaw (about the up, positive left) and the pitch (positive up) from the look to the goal into
 * `numbers`' `YAW` and `PITCH`, each × the share at `numbers[ANGLE]` (taken in, written over with
 * the whole angle between them) */
const writeTurnToGoal = () => {
  const lx = numbers[NUMBER.LOOK_X];
  const ly = numbers[NUMBER.LOOK_Y];
  const lz = numbers[NUMBER.LOOK_Z];
  const gx = numbers[NUMBER.GOAL_X];
  const gy = numbers[NUMBER.GOAL_Y];
  const gz = numbers[NUMBER.GOAL_Z];
  const share = numbers[NUMBER.ANGLE];
  let yaw = Math.atan2(gx, gz) - Math.atan2(lx, lz);
  yaw -= 2 * Math.PI * Math.floor((yaw + Math.PI) / (2 * Math.PI));
  const pitch =
    Math.atan2(gy, Math.sqrt(gx * gx + gz * gz)) - Math.atan2(ly, Math.sqrt(lx * lx + lz * lz));
  numbers[NUMBER.YAW] = yaw * share;
  numbers[NUMBER.PITCH] = pitch * share;
  const dot = (lx * gx + ly * gy + lz * gz) / Math.sqrt(lx * lx + ly * ly + lz * lz);
  numbers[NUMBER.ANGLE] = Math.acos(dot > 1 ? 1 : dot < -1 ? -1 : dot);
};

/** The angle (radians) between the look and the goal into `numbers[ANGLE]` */
const writeAngleToGoal = () => {
  const lx = numbers[NUMBER.LOOK_X];
  const ly = numbers[NUMBER.LOOK_Y];
  const lz = numbers[NUMBER.LOOK_Z];
  const length = Math.sqrt(lx * lx + ly * ly + lz * lz);
  const dot =
    length > EPSILON
      ? (lx * numbers[NUMBER.GOAL_X] + ly * numbers[NUMBER.GOAL_Y] + lz * numbers[NUMBER.GOAL_Z]) /
        length
      : 1;
  numbers[NUMBER.ANGLE] = Math.acos(dot > 1 ? 1 : dot < -1 ? -1 : dot);
};

/** The local rotation at `q[qo]` held within its record (`limits` at `l`); whether it changed */
const applyLimit = (
  q: Float64Array,
  qo: number,
  rest: Float32Array,
  bone: number,
  limits: Float64Array,
  l: number
) => {
  const kind = limits[l + JOINT_LIMIT.KIND];
  if (kind === JOINT_KIND.SWING_TWIST) return applySwingTwistLimit(q, qo, rest, bone, limits, l);
  if (kind === JOINT_KIND.HINGE) return applyHingeLimit(q, qo, rest, bone, limits, l);
  return false;
};

/**
 * A bone turned by `numbers`' `YAW` about the up and then `PITCH` about the horizontal across its
 * look (`LOOK_*`, which it turns), in the root's space; its local rotation held within its limit
 * (record `i` of `limits`) unless the pose had it past it already. The mesh isn't written again.
 */
const turnBone = (
  data: AnimationData,
  mesh: Float64Array,
  bone: number,
  limits: Float64Array,
  i: number
) => {
  const { pose } = data;
  const { parents, restTRS } = data.rig;
  const p = bone * TRS_FLOATS + 3;
  const l = i * JOINT_LIMIT_FLOATS;
  for (let c = 0; c < 4; c++) local[c] = local[4 + c] = pose[p + c];
  const wasPast = applyLimit(local, 4, restTRS, bone, limits, l);
  // The yaw about the up: (0, sin, 0, cos)
  const half = numbers[NUMBER.YAW] * 0.5;
  const ys = Math.sin(half);
  const yc = Math.cos(half);
  // The look yawed, and the horizontal across it: up × look
  const lx = numbers[NUMBER.LOOK_X];
  const lz = numbers[NUMBER.LOOK_Z];
  const cos = yc * yc - ys * ys;
  const sin = 2 * ys * yc;
  const yx = lx * cos + lz * sin;
  const yz = lz * cos - lx * sin;
  const across = Math.sqrt(yx * yx + yz * yz);
  // Up by the pitch is a turn of −pitch about up × look = (z, 0, −x)
  const ph = across > EPSILON ? -numbers[NUMBER.PITCH] * 0.5 : 0;
  const ps = Math.sin(ph) / (across > EPSILON ? across : 1);
  const pc = Math.cos(ph);
  const px = yz * ps;
  const pz = -yx * ps;
  // pitch × yaw: (px, 0, pz, pc) × (0, ys, 0, yc)
  const tx = px * yc - pz * ys;
  const ty = pc * ys;
  const tz = pz * yc + px * ys;
  const tw = pc * yc;
  // × the bone's mesh rotation
  const o = bone * MESH_FLOATS;
  const bx = mesh[o];
  const by = mesh[o + 1];
  const bz = mesh[o + 2];
  const bw = mesh[o + 3];
  turn[0] = tw * bx + tx * bw + ty * bz - tz * by;
  turn[1] = tw * by - tx * bz + ty * bw + tz * bx;
  turn[2] = tw * bz + tx * by - ty * bx + tz * bw;
  turn[3] = tw * bw - tx * bx - ty * by - tz * bz;
  writeLocalRotation(pose, bone, parents, mesh, turn, 0);
  if (wasPast) return;
  for (let c = 0; c < 4; c++) local[c] = pose[p + c];
  if (applyLimit(local, 0, restTRS, bone, limits, l)) {
    for (let c = 0; c < 4; c++) pose[p + c] = local[c];
  }
};

/** The target's direction from the head (the mesh's) into `numbers`' `GOAL_*` and its distance into
 * `numbers[ANGLE]`; false (nothing written) at the head itself */
const writeTargetDirection = (mesh: Float64Array, head: number) => {
  const o = head * MESH_FLOATS + 4;
  const dx = ikTarget[IK_TARGET.X] - mesh[o];
  const dy = ikTarget[IK_TARGET.Y] - mesh[o + 1];
  const dz = ikTarget[IK_TARGET.Z] - mesh[o + 2];
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (!(distance > EPSILON)) return false;
  numbers[NUMBER.GOAL_X] = dx / distance;
  numbers[NUMBER.GOAL_Y] = dy / distance;
  numbers[NUMBER.GOAL_Z] = dz / distance;
  numbers[NUMBER.ANGLE] = distance;
  return true;
};

/** `GOAL_*` past the angle at `numbers[INPUT]` from the forward (+z) brought onto that cone's edge
 * toward it (straight behind, toward the side the eased direction is on, else the left) */
const holdAtEdge = (state: Float64Array) => {
  const maxAngle = numbers[NUMBER.INPUT];
  let ex = numbers[NUMBER.GOAL_X];
  let ey = numbers[NUMBER.GOAL_Y];
  let length = Math.sqrt(ex * ex + ey * ey);
  if (!(length > 1e-6)) {
    ex = state[LOOK_STATE.DIR_X] < 0 ? -1 : 1;
    ey = 0;
    length = 1;
  }
  const s = Math.sin(maxAngle) / length;
  numbers[NUMBER.GOAL_X] = ex * s;
  numbers[NUMBER.GOAL_Y] = ey * s;
  numbers[NUMBER.GOAL_Z] = Math.cos(maxAngle);
};

/** The eased direction (`state`) turned toward `GOAL_*` by at most `numbers[INPUT]` radians (a whole
 * turn about the up when they're opposite) */
const easeDirection = (state: Float64Array) => {
  const step = numbers[NUMBER.INPUT];
  const ax = state[LOOK_STATE.DIR_X];
  const ay = state[LOOK_STATE.DIR_Y];
  const az = state[LOOK_STATE.DIR_Z];
  const bx = numbers[NUMBER.GOAL_X];
  const by = numbers[NUMBER.GOAL_Y];
  const bz = numbers[NUMBER.GOAL_Z];
  const dot = ax * bx + ay * by + az * bz;
  const angle = Math.acos(dot > 1 ? 1 : dot < -1 ? -1 : dot);
  if (angle <= step) {
    state[LOOK_STATE.DIR_X] = bx;
    state[LOOK_STATE.DIR_Y] = by;
    state[LOOK_STATE.DIR_Z] = bz;
    return;
  }
  const sinAngle = Math.sin(angle);
  if (sinAngle < 1e-6) {
    // Opposite: about the up
    const c = Math.cos(step);
    const s = Math.sin(step);
    state[LOOK_STATE.DIR_X] = ax * c + az * s;
    state[LOOK_STATE.DIR_Z] = az * c - ax * s;
    return;
  }
  const t = step / angle;
  const wa = Math.sin((1 - t) * angle) / sinAngle;
  const wb = Math.sin(t * angle) / sinAngle;
  const x = ax * wa + bx * wb;
  const y = ay * wa + by * wb;
  const z = az * wa + bz * wb;
  const length = Math.sqrt(x * x + y * y + z * z) || 1;
  state[LOOK_STATE.DIR_X] = x / length;
  state[LOOK_STATE.DIR_Y] = y / length;
  state[LOOK_STATE.DIR_Z] = z / length;
};

/** The target read and the eases: `values`' angle and eased weight, `state` moved on; whether
 * there's a direction to look in */
const updateEases = (
  world: ECSWorld,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  mesh: Float64Array
) => {
  const { values } = modifier;
  const state = modifier.state!;
  const compiled = modifier.modifier;
  const dt = syncNumbers[SYNC_NUMBER.DT];
  const head = modifier.bones[LOOK_BONE.HEAD];
  let isOn = false;
  values[MODIFIER_VALUE.LOOK_ANGLE] = NaN;
  if (readIkTarget(world, data, instance, compiled.target) && writeTargetDirection(mesh, head)) {
    const distance = numbers[NUMBER.ANGLE];
    const z = numbers[NUMBER.GOAL_Z];
    const angle = Math.acos(z > 1 ? 1 : z < -1 ? -1 : z);
    values[MODIFIER_VALUE.LOOK_ANGLE] = angle;
    isOn = angle <= compiled.maxAngle || compiled.behind === LOOK_BEHIND.HOLD;
    if (isOn) {
      // Doubles through `numbers`: an argument V8 doesn't inline is boxed
      if (angle > compiled.maxAngle) {
        numbers[NUMBER.INPUT] = compiled.maxAngle;
        holdAtEdge(state);
      }
      if (state[LOOK_STATE.HAS_DIR] > 0) {
        numbers[NUMBER.INPUT] = compiled.turnRate * (dt > 0 ? dt : 0);
        easeDirection(state);
      } else {
        state[LOOK_STATE.DIR_X] = numbers[NUMBER.GOAL_X];
        state[LOOK_STATE.DIR_Y] = numbers[NUMBER.GOAL_Y];
        state[LOOK_STATE.DIR_Z] = numbers[NUMBER.GOAL_Z];
        state[LOOK_STATE.HAS_DIR] = 1;
      }
      state[LOOK_STATE.DISTANCE] = distance;
    }
  }
  // The ease written once into the state, then read back: a double assigned twice is boxed where
  // the assignments merge
  const step = compiled.blendTime > 0 ? (dt > 0 ? dt : 0) / compiled.blendTime : 1;
  state[LOOK_STATE.EASE] += isOn ? step : -step;
  const ease = state[LOOK_STATE.EASE];
  state[LOOK_STATE.EASE] = ease > 1 ? 1 : ease > 0 ? ease : 0;
  values[MODIFIER_VALUE.LOOK_EASE] = state[LOOK_STATE.EASE];
  return state[LOOK_STATE.EASE] > 0 && state[LOOK_STATE.HAS_DIR] > 0;
};

/** The goal at the weight (`numbers[INPUT]`): the head's look now turned toward the eased direction by that
 * share of the yaw and the pitch, into `GOAL_*` */
const writeGoal = (state: Float64Array) => {
  const weight = numbers[NUMBER.INPUT];
  numbers[NUMBER.GOAL_X] = state[LOOK_STATE.DIR_X];
  numbers[NUMBER.GOAL_Y] = state[LOOK_STATE.DIR_Y];
  numbers[NUMBER.GOAL_Z] = state[LOOK_STATE.DIR_Z];
  if (weight >= 1) return;
  const lx = numbers[NUMBER.LOOK_X];
  const ly = numbers[NUMBER.LOOK_Y];
  const lz = numbers[NUMBER.LOOK_Z];
  numbers[NUMBER.ANGLE] = weight;
  writeTurnToGoal();
  const yaw = Math.atan2(lx, lz) + numbers[NUMBER.YAW];
  const pitch = Math.atan2(ly, Math.sqrt(lx * lx + lz * lz)) + numbers[NUMBER.PITCH];
  const flat = Math.cos(pitch);
  numbers[NUMBER.GOAL_X] = Math.sin(yaw) * flat;
  numbers[NUMBER.GOAL_Y] = Math.sin(pitch);
  numbers[NUMBER.GOAL_Z] = Math.cos(yaw) * flat;
};

/** The direction from a bone's origin to the goal's point (`POINT_*`) into `GOAL_*`; false
 * (nothing written) at the point itself */
const writeGoalFromPoint = (mesh: Float64Array, bone: number) => {
  const o = bone * MESH_FLOATS + 4;
  const dx = numbers[NUMBER.POINT_X] - mesh[o];
  const dy = numbers[NUMBER.POINT_Y] - mesh[o + 1];
  const dz = numbers[NUMBER.POINT_Z] - mesh[o + 2];
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (!(distance > EPSILON)) return false;
  numbers[NUMBER.GOAL_X] = dx / distance;
  numbers[NUMBER.GOAL_Y] = dy / distance;
  numbers[NUMBER.GOAL_Z] = dz / distance;
  return true;
};

/** Each eye turned to the goal's point, whole, within its limit; the larger miss into `values` */
const turnEyes = (data: AnimationData, modifier: AnimModifierInstance, mesh: Float64Array) => {
  const { bones, values, chain } = modifier;
  const rest = modifier.rest!;
  const limits = modifier.limits!;
  let miss = NaN;
  // Indices, not an array literal: a literal is an allocation a frame
  for (let eye: number = LOOK_BONE.LEFT_EYE; eye <= LOOK_BONE.RIGHT_EYE; eye++) {
    const bone = bones[eye];
    if (bone < 0 || !writeGoalFromPoint(mesh, bone)) continue;
    const ro = eye === LOOK_BONE.LEFT_EYE ? LOOK_REST.LEFT_EYE : LOOK_REST.RIGHT_EYE;
    writeLook(mesh, bone, rest, ro);
    numbers[NUMBER.ANGLE] = 1;
    writeTurnToGoal();
    turnBone(data, mesh, bone, limits, eye);
    writeChainMesh(data.pose, data.rig.parents, chain, mesh);
    writeLook(mesh, bone, rest, ro);
    writeAngleToGoal();
    if (!(numbers[NUMBER.ANGLE] <= miss)) miss = numbers[NUMBER.ANGLE];
  }
  values[MODIFIER_VALUE.LOOK_EYE_MISS] = miss;
};

/**
 * A `LOOK_AT` for the frame: its target read and its eases moved on (the weight in over its
 * `blendTime` while the target is set and in front or held, out otherwise; the direction at most
 * its `turnRate`), then the spine, the neck and the head turned by their shares toward the eased
 * direction at the frame's weight, each within its limit, and the eyes the rest.
 * @internal
 */
export const applyLookAt = (
  world: ECSWorld,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  mesh: Float64Array
) => {
  const { values, bones, chain } = modifier;
  const compiled = modifier.modifier;
  const state = modifier.state!;
  const rest = modifier.rest!;
  const limits = modifier.limits!;
  const { pose } = data;
  const { parents } = data.rig;
  const layerWeight = instance.layers[compiled.layer].values[LAYER_VALUE.WEIGHT];
  const own =
    values[MODIFIER_VALUE.WEIGHT] * (layerWeight > 1 ? 1 : layerWeight > 0 ? layerWeight : 0);
  values[MODIFIER_VALUE.WEIGHT] = 0;
  values[MODIFIER_VALUE.LOOK_MISS] = NaN;
  values[MODIFIER_VALUE.LOOK_EYE_MISS] = NaN;
  // Unset and eased out (p403 Phase 3: the toolkit graph's look on every character until an app
  // sets it): nothing to read nor turn, so not even the chain's transforms
  if (
    instance.targets[compiled.target * TARGET_FLOATS + TARGET.SOURCE] === TARGET_SOURCE.NONE &&
    !(state[LOOK_STATE.EASE] > 0)
  ) {
    values[MODIFIER_VALUE.LOOK_ANGLE] = NaN;
    values[MODIFIER_VALUE.LOOK_EASE] = 0;
    return;
  }
  writeChainMesh(pose, parents, chain, mesh);
  if (!updateEases(world, data, instance, modifier, mesh)) return;
  const weight = own * state[LOOK_STATE.EASE];
  if (!(weight > 0)) return;
  values[MODIFIER_VALUE.WEIGHT] = weight;
  const head = bones[LOOK_BONE.HEAD];
  writeLook(mesh, head, rest, LOOK_REST.HEAD);
  numbers[NUMBER.INPUT] = weight;
  writeGoal(state);
  // The goal's point: the goal at the target's distance from the head as the pose has it. Each
  // bone turns toward it from where the head is then (a spine's pitch moves the head)
  const ho = head * MESH_FLOATS + 4;
  const distance = state[LOOK_STATE.DISTANCE];
  numbers[NUMBER.POINT_X] = mesh[ho] + numbers[NUMBER.GOAL_X] * distance;
  numbers[NUMBER.POINT_Y] = mesh[ho + 1] + numbers[NUMBER.GOAL_Y] * distance;
  numbers[NUMBER.POINT_Z] = mesh[ho + 2] + numbers[NUMBER.GOAL_Z] * distance;

  // The shares: the spine's (less what keepChest keeps), the neck's, the head's the rest
  const chest =
    compiled.chestLayer >= 0 ? instance.layers[compiled.chestLayer].values[LAYER_VALUE.WEIGHT] : 0;
  const spineShare = compiled.spineShare * (1 - (chest > 1 ? 1 : chest > 0 ? chest : 0));
  let left = 1;
  for (let i: number = LOOK_BONE.SPINE_1; i <= LOOK_BONE.NECK; i++) {
    const bone = bones[i];
    if (bone < 0) continue;
    const share = i === LOOK_BONE.NECK ? compiled.neckShare : spineShare;
    if (share > 0 && writeGoalFromPoint(mesh, head)) {
      writeLook(mesh, head, rest, LOOK_REST.HEAD);
      numbers[NUMBER.ANGLE] = left > 1e-9 ? share / left : 1;
      writeTurnToGoal();
      turnBone(data, mesh, bone, limits, i);
      writeChainMesh(pose, parents, chain, mesh);
    }
    left -= share;
  }
  if (writeGoalFromPoint(mesh, head)) {
    writeLook(mesh, head, rest, LOOK_REST.HEAD);
    numbers[NUMBER.ANGLE] = 1;
    writeTurnToGoal();
    turnBone(data, mesh, head, limits, LOOK_BONE.HEAD);
    writeChainMesh(pose, parents, chain, mesh);
    writeLook(mesh, head, rest, LOOK_REST.HEAD);
    writeAngleToGoal();
    values[MODIFIER_VALUE.LOOK_MISS] = numbers[NUMBER.ANGLE];
  }
  if (compiled.hasEyes) turnEyes(data, modifier, mesh);
};
