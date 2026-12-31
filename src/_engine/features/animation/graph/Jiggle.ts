// The `JIGGLE` pose modifier (p405 Phase 2): one bone on a damped spring from its pose, its origin
// and its tip the two points of `JiggleSpring.ts`' spring in the world.
// - The attach (`createJiggleParts`): the bone by role or name (`IkModifiers.ts`' `findBone`), its
//   tip (a point or a rig socket on it, `writeTip`; default `SpringChain.ts`' `writeDefaultTip`:
//   its first child's rest place, else its segment continued), the settings into its `solve`
//   (`JIGGLE_SOLVE`) and its empty state (`JIGGLE_STATE`). A bone without a tip turns nothing: with
//   `maxOffset` 0 too, nothing jiggles and the graph is refused.
// - The frame (`applyJiggle`): its weight × its layer's applied weight (0: its state cleared); the
//   pose's origin and tip in the world (the visual's frame, `FootModifiers.ts`' `writeVisualFrame`:
//   the body's motion is what drives it); the spring's frame (`updateJiggle`); the shown points
//   back in the rig's space: the origin's offset (× the weight) taken into the parent's frame and
//   added to the bone's translation, the bone turned by the shortest arc from the pose's segment to
//   the shown one (its twist kept; nlerped from none by the weight). Everything under it follows.
// Nothing allocates a frame; no double crosses a call.
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import type { AnimationData, AnimationRig } from '../AnimationTypes';
import {
  JIGGLE_IO,
  JIGGLE_SOLVE,
  JIGGLE_SOLVE_FLOATS,
  JIGGLE_STATE,
  JIGGLE_STATE_FLOATS,
  jiggleIO,
  jigglePose,
  jiggleShown,
  updateJiggle,
  writeJiggleSolve,
} from '../JiggleSpring';
import {
  LAYER_VALUE,
  MODIFIER_VALUE,
  type AnimGraphInstance,
  type AnimModifierInstance,
} from './AnimGraphSeam';
import type { BoneRoleMap } from './AnimGraphTypes';
import { visualFrame, visualInverse, writeVisualFrame } from './FootModifiers';
import { findBone, writeTip, type IkRigData } from './IkModifiers';
import { MESH_FLOATS, multiplyQuat, writeChainMesh, writeLocalRotation } from './PoseMath';
import type { CompiledAnimModifier } from './PoseModifierCompile';
import { writeDefaultTip } from './SpringChain';
import { SYNC_NUMBER, syncNumbers } from './SyncGroups';

const TRS_FLOATS = 10;
/** A vector shorter than this (rig units, squared) has no direction */
const EPSILON = 1e-18;

/**
 * What a `JIGGLE`'s attach makes, or why it can't.
 * @internal
 */
export type JiggleParts = {
  /** Its bone, alone. */
  readonly bones: Int16Array;
  readonly solve: Float64Array;
  readonly state: Float64Array;
};

/**
 * A `JIGGLE`'s bone, its settings (its `solve`, `JIGGLE_SOLVE`) and its empty state, or why the
 * rig can't take it: a bone or the tip's socket it lacks, a bone with no tip and no offset.
 * @internal
 */
export const createJiggleParts = (
  rig: AnimationRig,
  roles: BoneRoleMap | undefined,
  compiled: CompiledAnimModifier,
  data: IkRigData
): JiggleParts | string => {
  const bone = findBone(rig, roles, compiled.boneNames[0]);
  if (typeof bone === 'string') return bone;
  const jiggle = compiled.jiggle!;
  const solve = new Float64Array(JIGGLE_SOLVE_FLOATS);
  writeJiggleSolve(jiggle, solve);
  const hasTip = compiled.tipSocket !== null || compiled.tip.some((value) => value !== 0);
  if (hasTip) {
    const problem = writeTip(
      rig,
      roles,
      compiled,
      data,
      bone,
      'its bone',
      solve,
      JIGGLE_SOLVE.TIP_X
    );
    if (problem) return problem;
  } else if (!writeDefaultTip(rig, bone, solve, JIGGLE_SOLVE.TIP_X) && !(jiggle.maxOffset > 0)) {
    return `its bone "${rig.names[bone]}" has no child and no length of its own, and no maxOffset: give it a tip`;
  }
  return { bones: Int16Array.of(bone), solve, state: new Float64Array(JIGGLE_STATE_FLOATS) };
};

// --- The frame ---

/** The pose's origin and tip in the rig's space (x, y, z each) */
const rigPose = new Float64Array(6);
/** The shown origin and tip in the rig's space */
const rigShown = new Float64Array(6);
/** The bone's turn (a quaternion), then its new rotation in the root's space */
const turn = new Float64Array(8);

/** A point of the rig's space into the world (`visualFrame`) at `to` of `out` */
const toWorld = (from: Float64Array, at: number, out: Float64Array, to: number) => {
  const f = visualFrame;
  const x = from[at];
  const y = from[at + 1];
  const z = from[at + 2];
  out[to] = f[0] * x + f[3] * y + f[6] * z + f[9];
  out[to + 1] = f[1] * x + f[4] * y + f[7] * z + f[10];
  out[to + 2] = f[2] * x + f[5] * y + f[8] * z + f[11];
};

/** A point of the world into the rig's space (`visualInverse`) at `to` of `out` */
const toRig = (from: Float64Array, at: number, out: Float64Array, to: number) => {
  const v = visualInverse;
  const x = from[at];
  const y = from[at + 1];
  const z = from[at + 2];
  out[to] = v[0] * x + v[3] * y + v[6] * z + v[9];
  out[to + 1] = v[1] * x + v[4] * y + v[7] * z + v[10];
  out[to + 2] = v[2] * x + v[5] * y + v[8] * z + v[11];
};

/** The bone's origin and tip (its rotation × its scale × the tip, from its origin) in the rig's
 * space into `rigPose`, and in the world into `jigglePose` */
const writePosePoints = (mesh: Float64Array, bone: number, solve: Float64Array) => {
  const o = bone * MESH_FLOATS;
  const qx = mesh[o];
  const qy = mesh[o + 1];
  const qz = mesh[o + 2];
  const qw = mesh[o + 3];
  const s = mesh[o + 7];
  const tx = solve[JIGGLE_SOLVE.TIP_X];
  const ty = solve[JIGGLE_SOLVE.TIP_Y];
  const tz = solve[JIGGLE_SOLVE.TIP_Z];
  // t + 2w(u × t) + 2u × (u × t)
  const cx = 2 * (qy * tz - qz * ty);
  const cy = 2 * (qz * tx - qx * tz);
  const cz = 2 * (qx * ty - qy * tx);
  rigPose[0] = mesh[o + 4];
  rigPose[1] = mesh[o + 5];
  rigPose[2] = mesh[o + 6];
  rigPose[3] = mesh[o + 4] + s * (tx + qw * cx + qy * cz - qz * cy);
  rigPose[4] = mesh[o + 5] + s * (ty + qw * cy + qz * cx - qx * cz);
  rigPose[5] = mesh[o + 6] + s * (tz + qw * cz + qx * cy - qy * cx);
  toWorld(rigPose, 0, jigglePose, 0);
  toWorld(rigPose, 3, jigglePose, 3);
};

/** The shown origin's offset from the pose's (× the weight, rig units) added to the bone's
 * translation, taken into its parent's frame (its rotation's inverse, over its scale) */
const moveBone = (
  pose: Float32Array,
  parents: Int16Array,
  mesh: Float64Array,
  bone: number,
  values: Float64Array
) => {
  const weight = values[MODIFIER_VALUE.WEIGHT];
  const dx = (rigShown[0] - rigPose[0]) * weight;
  const dy = (rigShown[1] - rigPose[1]) * weight;
  const dz = (rigShown[2] - rigPose[2]) * weight;
  const p = bone * TRS_FLOATS;
  const parent = parents[bone];
  if (parent < 0) {
    pose[p] += dx;
    pose[p + 1] += dy;
    pose[p + 2] += dz;
    return;
  }
  const o = parent * MESH_FLOATS;
  const qx = -mesh[o];
  const qy = -mesh[o + 1];
  const qz = -mesh[o + 2];
  const qw = mesh[o + 3];
  const inv = 1 / mesh[o + 7];
  const cx = 2 * (qy * dz - qz * dy);
  const cy = 2 * (qz * dx - qx * dz);
  const cz = 2 * (qx * dy - qy * dx);
  pose[p] += (dx + qw * cx + qy * cz - qz * cy) * inv;
  pose[p + 1] += (dy + qw * cy + qz * cx - qx * cz) * inv;
  pose[p + 2] += (dz + qw * cz + qx * cy - qy * cx) * inv;
};

/** The bone turned by the shortest arc from the pose's segment to the shown one, nlerped from none
 * by the weight (its twist kept) */
const turnBone = (
  pose: Float32Array,
  parents: Int16Array,
  mesh: Float64Array,
  bone: number,
  values: Float64Array
) => {
  const weight = values[MODIFIER_VALUE.WEIGHT];
  const ax = rigPose[3] - rigPose[0];
  const ay = rigPose[4] - rigPose[1];
  const az = rigPose[5] - rigPose[2];
  const bx = rigShown[3] - rigShown[0];
  const by = rigShown[4] - rigShown[1];
  const bz = rigShown[5] - rigShown[2];
  const a2 = ax * ax + ay * ay + az * az;
  const b2 = bx * bx + by * by + bz * bz;
  if (a2 < EPSILON || b2 < EPSILON) return;
  const scale = Math.sqrt(a2 * b2);
  // (a × b, |a||b| + a · b), normalized; opposite has no shortest arc (the cone stops short of it)
  let x = ay * bz - az * by;
  let y = az * bx - ax * bz;
  let z = ax * by - ay * bx;
  let w = scale + ax * bx + ay * by + az * bz;
  const q2 = x * x + y * y + z * z + w * w;
  if (q2 < EPSILON * scale * scale) return;
  let k = 1 / Math.sqrt(q2);
  // From none toward it by the weight
  x *= k * weight;
  y *= k * weight;
  z *= k * weight;
  w = 1 + (w * k - 1) * weight;
  k = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
  turn[0] = x * k;
  turn[1] = y * k;
  turn[2] = z * k;
  turn[3] = w * k;
  multiplyQuat(turn, 0, mesh, bone * MESH_FLOATS, turn, 4);
  writeLocalRotation(pose, bone, parents, mesh, turn, 4);
};

/**
 * A `JIGGLE` for the frame (see the header): its spring's steps, its bone moved and turned onto the
 * shown points, at its weight × its layer's applied weight (0: its state cleared).
 * @internal
 */
export const applyJiggle = (
  _world: ECSWorld,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  mesh: Float64Array
) => {
  const { values, bones, chain } = modifier;
  const state = modifier.state!;
  const solve = modifier.solve!;
  const layerWeight = instance.layers[modifier.modifier.layer].values[LAYER_VALUE.WEIGHT];
  values[MODIFIER_VALUE.WEIGHT] *= layerWeight > 1 ? 1 : layerWeight > 0 ? layerWeight : 0;
  values[MODIFIER_VALUE.JIGGLE_STEPS] = 0;
  values[MODIFIER_VALUE.JIGGLE_OFFSET] = 0;
  values[MODIFIER_VALUE.JIGGLE_ANGLE] = 0;
  values[MODIFIER_VALUE.JIGGLE_RESET] = 0;
  if (!(values[MODIFIER_VALUE.WEIGHT] > 0)) {
    values[MODIFIER_VALUE.WEIGHT] = 0;
    state.fill(0);
    return;
  }
  const { pose, rig } = data;
  const bone = bones[0];
  writeVisualFrame(data);
  writeChainMesh(pose, rig.parents, chain, mesh);
  writePosePoints(mesh, bone, solve);
  jiggleIO[JIGGLE_IO.DT] = syncNumbers[SYNC_NUMBER.DT];
  updateJiggle(state, solve);
  values[MODIFIER_VALUE.JIGGLE_STEPS] = jiggleIO[JIGGLE_IO.STEPS];
  values[MODIFIER_VALUE.JIGGLE_RESET] = jiggleIO[JIGGLE_IO.RESET];
  values[MODIFIER_VALUE.JIGGLE_OFFSET] = state[JIGGLE_STATE.OFFSET];
  values[MODIFIER_VALUE.JIGGLE_ANGLE] = state[JIGGLE_STATE.ANGLE];
  toRig(jiggleShown, 0, rigShown, 0);
  toRig(jiggleShown, 3, rigShown, 3);
  if (solve[JIGGLE_SOLVE.MAX_OFFSET] > 0) moveBone(pose, rig.parents, mesh, bone, values);
  turnBone(pose, rig.parents, mesh, bone, values);
};
