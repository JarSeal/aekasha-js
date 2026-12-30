// The pose modifiers' debug draw (p401 Phase 4, p400 D15): `drawModifierDebug` draws what a modifier
// of an instance's graph read and did in the last frame, by its type, into a line per colour
// (`createModifierDebugLines`). The in-game overlay draws the modifiers its windows' toggles turn on
// (`_dbg__ModifierDebugOverlay.ts`), the animation editor its sandbox's on its stage. By type:
// - `STRIDE_WARP`: the legs (the hips to each foot) and the pelvis' drop (a tick up from the hips).
// - `ORIENTATION_WARP`: the hips and the spine, and at the hips on the visual's ground the move's
//   direction, the clips' and the hips' turn (an arc from the facing).
// - `FOOT_LOCK`: the legs, each lock (a cross, larger held) and the stretch from the foot to it.
// - `FOOT_IK`: the legs, the floor under each foot (a square on the plane the floor ray saw, or
//   with casts on the foot's own, its support a cross, a foot's predicted landing another) and the
//   gap from the foot to it.
// - `AIM_YAW`: the spine, and at its last bone the aim's direction, the turn (an arc) and the
//   largest turn either way.
// - `TWO_BONE_IK`: the limb, its target (a cross; its frame when the end takes its rotation), the
//   pole (a point's cross and a line from the middle joint, or a direction's arrow) and the miss.
// - `CHAIN_IK`: the path, the tip, the target, the miss and each joint's limit
//   (`_dbg__JointLimitLines.ts`).
// - `LIMB_CLAMP` (p402): each clamped end's limb (the neck to the head), its cast's support (a
//   cross), the floor under the end (a square, the gap to it) and its lift (a line down from the
//   end to where the pose had it).
// The rig's space (the bones' `worldMatrices`) goes into the world through the skin frame's world
// matrix, the world into the drawing's space through the caller's matrix: the scene's world for the
// overlay, the editor's stage for its preview. Nothing allocates: the points go through module
// arrays.
import { createLines } from '../../lines/Lines';
import type { LineObject } from '../../lines/LineObject';
import type { LineAttachment } from '../../lines/LineTypes';
import type { LineWriter } from '../../lines/LineWriter';
import type { AnimationData } from '../AnimationTypes';
import {
  ANIM_MODIFIER,
  MODIFIER_VALUE,
  TARGET,
  TARGET_FLOATS,
  TARGET_SOURCE,
  type AnimGraphInstance,
  type AnimModifierInstance,
} from '../graph/AnimGraphSeam';
import { CHARACTER_FACT_NUMBER } from '../graph/CharacterFacts';
import { IK_PLANE, LOCK } from '../graph/FootModifiers';
import { LIMB_FLOOR, LIMB_FLOOR_FLOATS, LIMB_FLOOR_KIND } from '../graph/LimbClamp';
import { IK_SOLVE, JOINT_LIMIT_FLOATS, TWO_BONE, TWO_BONE_POLE } from '../graph/PoseIK';
import { LIMB, LIMB_BONE, LIMB_COUNT } from '../graph/PoseModifierCompile';
import { JOINT_FRAME_FLOATS, writeJointFrame, writeJointLimitShape } from './_dbg__JointLimitLines';

// Drawn after the opaque scene, so a line without the depth test is on top of it
const RENDER_ORDER = 999;

/**
 * The draw's lines by what they draw (a line has one colour).
 * @internal
 */
export type ModifierDebugLineId =
  | 'chain'
  | 'target'
  | 'miss'
  | 'limit'
  | 'pole'
  | 'foot'
  | 'floor'
  | 'turn';

/**
 * Each line's colour.
 * @internal
 */
export const MODIFIER_DEBUG_COLORS: Readonly<Record<ModifierDebugLineId, number>> = {
  chain: 0xffd54a,
  target: 0xff4dff,
  miss: 0xff4040,
  limit: 0x4dd0e1,
  pole: 0x9b8cff,
  foot: 0x3ddc84,
  floor: 0x9fb4b8,
  turn: 0xffa040,
};
const LINE_IDS = Object.keys(MODIFIER_DEBUG_COLORS) as ModifierDebugLineId[];

/**
 * A writer per line, as `drawModifierDebug` fills them.
 * @internal
 */
export type ModifierDebugWriters = Record<ModifierDebugLineId, LineWriter>;

/**
 * Where the draw puts what it draws: the rig's space into the world (the skin frame's world
 * matrix), and the world into the drawing's space (the identity for the scene's world). Both 4 × 4
 * column-major affine.
 * @internal
 */
export type ModifierDebugSpace = {
  rigToWorld: ArrayLike<number>;
  worldToSpace: ArrayLike<number>;
};

// The sizes, in metres in the world
const CROSS = 0.05;
const HELD_CROSS = 0.08;
const RAY = 0.5;
const AIM_RAY = 0.6;
const FLOOR_HALF = 0.12;
const FRAME_AXIS = 0.12;
const POLE_ARROW = 0.3;
/** A miss under this (metres in the drawing's space) isn't drawn */
const MIN_MISS = 1e-3;
/** A joint limit's size against its bone's length, and at least this */
const LIMIT_SHARE = 0.6;
const MIN_LIMIT = 0.03;
const ARC_SEGMENTS = 24;

/** The rig's space into the drawing's: `worldToSpace` × `rigToWorld` */
const rigToSpace = new Float64Array(16);
/** The rig's space's scale in the drawing's (its first column's length) */
let rigScale = 1;
/** Points in the drawing's space: `a` and `b` at 0 and 3, more after */
const p = new Float64Array(12);
const frame = new Float64Array(JOINT_FRAME_FLOATS);
/** A chain's bones' points in the drawing's space, grown for a longer one */
let chainPoints = new Float64Array(3 * 66);

const multiply = (a: ArrayLike<number>, b: ArrayLike<number>, out: Float64Array) => {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[r] * b[c * 4] +
        a[4 + r] * b[c * 4 + 1] +
        a[8 + r] * b[c * 4 + 2] +
        a[12 + r] * b[c * 4 + 3];
    }
  }
};

/** A point through a matrix into `p` at `o` */
const transform = (m: ArrayLike<number>, x: number, y: number, z: number, o: number) => {
  p[o] = m[0] * x + m[4] * y + m[8] * z + m[12];
  p[o + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
  p[o + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
};

/** A bone's origin (the rig's space) in the drawing's space, into `p` at `o` */
const bonePoint = (data: AnimationData, bone: number, o: number) => {
  const w = data.worldMatrices;
  const b = bone * 16;
  transform(rigToSpace, w[b + 12], w[b + 13], w[b + 14], o);
};

const segment = (writer: LineWriter, a: number, b: number) =>
  writer.segment(p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2]);

/** A cross of three segments `half` each way about `p` at `o` */
const writeCross = (writer: LineWriter, o: number, half: number) => {
  const x = p[o];
  const y = p[o + 1];
  const z = p[o + 2];
  writer.segment(x - half, y, z, x + half, y, z);
  writer.segment(x, y - half, z, x, y + half, z);
  writer.segment(x, y, z - half, x, y, z + half);
};

/** Segments between the bones in order, a -1 one skipped */
const writeBones = (writer: LineWriter, data: AnimationData, bones: ArrayLike<number>) => {
  let last = -1;
  for (let i = 0; i < bones.length; i++) {
    if (bones[i] < 0) continue;
    bonePoint(data, bones[i], 3);
    if (last >= 0) segment(writer, 0, 3);
    p[0] = p[3];
    p[1] = p[4];
    p[2] = p[5];
    last = bones[i];
  }
};

/** The legs of a leg modifier (`bones`: the hips, then each side's upper leg, lower leg and foot):
 * from the hips down each one */
const writeLegs = (writer: LineWriter, data: AnimationData, bones: Int16Array) => {
  for (let side = 0; side < 2; side++) {
    bonePoint(data, bones[0], 0);
    for (let i = 1; i <= 3; i++) {
      bonePoint(data, bones[side * 3 + i], 3);
      segment(writer, 0, 3);
      p[0] = p[3];
      p[1] = p[4];
      p[2] = p[5];
    }
  }
};

/** A ray on the visual's ground plane from `p` at `o`, `angle` from its facing (+z, positive
 * left), `length` metres */
const writeYawRay = (writer: LineWriter, o: number, angle: number, length: number) => {
  const k = length / rigScale;
  const x = Math.sin(angle) * k;
  const z = Math.cos(angle) * k;
  const m = rigToSpace;
  writer.segment(
    p[o],
    p[o + 1],
    p[o + 2],
    p[o] + m[0] * x + m[8] * z,
    p[o + 1] + m[1] * x + m[9] * z,
    p[o + 2] + m[2] * x + m[10] * z
  );
};

/** An arc on the visual's ground plane about `p` at `o`, from the facing turned by `from` to
 * `to` (radians, positive left), `radius` metres */
const writeYawArc = (writer: LineWriter, o: number, from: number, to: number, radius: number) => {
  const count = Math.max(2, Math.ceil((ARC_SEGMENTS * Math.abs(to - from)) / Math.PI));
  const k = radius / rigScale;
  const m = rigToSpace;
  for (let i = 0; i <= count; i++) {
    const angle = from + ((to - from) * i) / count;
    const x = Math.sin(angle) * k;
    const z = Math.cos(angle) * k;
    p[9] = p[o] + m[0] * x + m[8] * z;
    p[10] = p[o + 1] + m[1] * x + m[9] * z;
    p[11] = p[o + 2] + m[2] * x + m[10] * z;
    if (i > 0) segment(writer, 6, 9);
    p[6] = p[9];
    p[7] = p[10];
    p[8] = p[11];
  }
};

/** A target's place in the drawing's space into `p` at `o`: false while unset or not read yet */
const targetPoint = (
  space: ModifierDebugSpace,
  instance: AnimGraphInstance,
  t: number,
  o: number
) => {
  if (t < 0) return false;
  const s = t * TARGET_FLOATS;
  const { targets } = instance;
  if (targets[s + TARGET.SOURCE] === TARGET_SOURCE.NONE) return false;
  const x = targets[s + TARGET.READ_X];
  if (Number.isNaN(x)) return false;
  transform(space.worldToSpace, x, targets[s + TARGET.READ_Y], targets[s + TARGET.READ_Z], o);
  return true;
};

/** The miss from `p` at `a` to the target at `b`, when it's more than `MIN_MISS` */
const writeMiss = (writer: LineWriter, a: number, b: number) => {
  const dx = p[b] - p[a];
  const dy = p[b + 1] - p[a + 1];
  const dz = p[b + 2] - p[a + 2];
  if (dx * dx + dy * dy + dz * dz > MIN_MISS * MIN_MISS) segment(writer, a, b);
};

/** A rotation in the rig's space (a quaternion in `q` at `o`) as three axes from `p` at 3 */
const writeFrameAxes = (writer: LineWriter, q: Float64Array, o: number) => {
  const x = q[o];
  const y = q[o + 1];
  const z = q[o + 2];
  const w = q[o + 3];
  const k = FRAME_AXIS / rigScale;
  const m = rigToSpace;
  for (let c = 0; c < 3; c++) {
    // The rotation's column c
    const ax =
      c === 0 ? 1 - 2 * (y * y + z * z) : c === 1 ? 2 * (x * y - w * z) : 2 * (x * z + w * y);
    const ay =
      c === 0 ? 2 * (x * y + w * z) : c === 1 ? 1 - 2 * (x * x + z * z) : 2 * (y * z - w * x);
    const az =
      c === 0 ? 2 * (x * z - w * y) : c === 1 ? 2 * (y * z + w * x) : 1 - 2 * (x * x + y * y);
    writer.segment(
      p[3],
      p[4],
      p[5],
      p[3] + (m[0] * ax + m[4] * ay + m[8] * az) * k,
      p[4] + (m[1] * ax + m[5] * ay + m[9] * az) * k,
      p[5] + (m[2] * ax + m[6] * ay + m[10] * az) * k
    );
  }
};

const drawStrideWarp = (
  writers: ModifierDebugWriters,
  data: AnimationData,
  modifier: AnimModifierInstance
) => {
  writeLegs(writers.chain, data, modifier.bones);
  const drop = modifier.values[MODIFIER_VALUE.PELVIS_DROP];
  if (drop > 0) {
    // Up from the hips by the drop: where they were
    bonePoint(data, modifier.bones[0], 0);
    const k = drop / rigScale;
    const m = rigToSpace;
    p[3] = p[0] + m[4] * k;
    p[4] = p[1] + m[5] * k;
    p[5] = p[2] + m[6] * k;
    segment(writers.turn, 0, 3);
  }
};

const drawOrientationWarp = (
  writers: ModifierDebugWriters,
  data: AnimationData,
  modifier: AnimModifierInstance
) => {
  const { bones, values } = modifier;
  writeBones(writers.chain, data, bones);
  bonePoint(data, bones[0], 0);
  const move = values[MODIFIER_VALUE.MOVE_YAW];
  if (Number.isNaN(move)) return;
  writeYawRay(writers.target, 0, move, RAY);
  writeYawRay(writers.pole, 0, values[MODIFIER_VALUE.CLIPS_YAW], RAY);
  const yaw = values[MODIFIER_VALUE.YAW];
  writeYawRay(writers.turn, 0, yaw, RAY * 0.8);
  writeYawArc(writers.turn, 0, 0, yaw, RAY * 0.6);
};

const drawFootLock = (
  writers: ModifierDebugWriters,
  data: AnimationData,
  modifier: AnimModifierInstance,
  space: ModifierDebugSpace
) => {
  const { bones } = modifier;
  const state = modifier.state!;
  writeLegs(writers.chain, data, bones);
  for (let side = 0; side < 2; side++) {
    const o = side * LOCK.SIDE;
    if (!(state[o + LOCK.WEIGHT] > 0)) continue;
    transform(space.worldToSpace, state[o + LOCK.X], state[o + LOCK.Y], state[o + LOCK.Z], 3);
    writeCross(writers.foot, 3, state[o + LOCK.HELD] > 0 ? HELD_CROSS : CROSS);
    bonePoint(data, bones[side * 3 + 3], 0);
    writeMiss(writers.miss, 0, 3);
  }
};

/** A foot's floor for the draw (a point and a normal), from `drawFootIk` or `drawLimbClamp` */
const footPlane = new Float64Array(6);
/** A point in the world, for `writeFloorUnder` */
const at = new Float64Array(3);
/** A `LIMB_CLAMP`'s limb's bones for `writeBones` (-1 none) */
const limbBones = new Int16Array(3);

/** The floor under a `FOOT_IK`'s foot into `footPlane`: with casts its own (its state's, eased),
 * else the floor ray's plane; false for none */
const writeFootPlane = (
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  side: number
) => {
  if (modifier.casts) {
    const state = modifier.state!;
    const o = side === 0 ? IK_PLANE.LEFT : IK_PLANE.RIGHT;
    if (state[o + IK_PLANE.HAS] === 0) return false;
    for (let c = 0; c < 6; c++) footPlane[c] = state[o + IK_PLANE.X + c];
    return true;
  }
  const source = instance.character?.numbers;
  if (!source || source[CHARACTER_FACT_NUMBER.FLOOR_HIT] !== 1) return false;
  footPlane[0] = source[CHARACTER_FACT_NUMBER.FLOOR_X];
  footPlane[1] = source[CHARACTER_FACT_NUMBER.FLOOR_Y];
  footPlane[2] = source[CHARACTER_FACT_NUMBER.FLOOR_Z];
  footPlane[3] = source[CHARACTER_FACT_NUMBER.NORMAL_X];
  footPlane[4] = source[CHARACTER_FACT_NUMBER.NORMAL_Y];
  footPlane[5] = source[CHARACTER_FACT_NUMBER.NORMAL_Z];
  return true;
};

const drawFootIk = (
  writers: ModifierDebugWriters,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  space: ModifierDebugSpace
) => {
  const { bones } = modifier;
  writeLegs(writers.chain, data, bones);
  for (let side = 0; side < 2; side++) {
    if (bones[7 + side] >= 0) {
      bonePoint(data, bones[side * 3 + 3], 0);
      bonePoint(data, bones[7 + side], 3);
      segment(writers.chain, 0, 3);
    }
  }
  const w = data.worldMatrices;
  const r = space.rigToWorld;
  for (let side = 0; side < 2; side++) {
    // With casts, the support its rays found (a cross)
    const cast = modifier.casts?.[side];
    if (cast?.isHit) {
      transform(space.worldToSpace, cast.point.x, cast.point.y, cast.point.z, 0);
      writeCross(writers.floor, 0, CROSS);
    }
    // Where a foot in the air will land, when it's predicted: a cross at its second set's first
    // point (the landing's ankle, or its heel with toes)
    if (cast && (cast.pointCount === 2 || cast.pointCount === 6)) {
      const o = (cast.pointCount / 2) * 3;
      const { points } = cast;
      transform(space.worldToSpace, points[o], points[o + 1], points[o + 2], 0);
      writeCross(writers.target, 0, CROSS);
    }
    if (!writeFootPlane(instance, modifier, side)) continue;
    const b = bones[side * 3 + 3] * 16;
    const x = w[b + 12];
    const y = w[b + 13];
    const z = w[b + 14];
    at[0] = r[0] * x + r[4] * y + r[8] * z + r[12];
    at[1] = r[1] * x + r[5] * y + r[9] * z + r[13];
    at[2] = r[2] * x + r[6] * y + r[10] * z + r[14];
    writeFloorUnder(writers, space);
  }
};

/** The floor in `footPlane` under the world point `at`: the gap down its normal onto it (`foot`)
 * and a square on it (`floor`) */
const writeFloorUnder = (writers: ModifierDebugWriters, space: ModifierDebugSpace) => {
  // By index: a typed array's destructuring makes an iterator a frame
  const fx = footPlane[0];
  const fy = footPlane[1];
  const fz = footPlane[2];
  let nx = footPlane[3];
  let ny = footPlane[4];
  let nz = footPlane[5];
  const n = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (!(n > 1e-9)) return;
  nx /= n;
  ny /= n;
  nz /= n;
  // Two directions on the plane: the normal × x (or × z for a normal along x), and the normal × it
  let ux = Math.abs(nx) > 0.9 ? ny : 0;
  let uy = Math.abs(nx) > 0.9 ? -nx : nz;
  let uz = Math.abs(nx) > 0.9 ? 0 : -ny;
  const u = Math.sqrt(ux * ux + uy * uy + uz * uz);
  ux /= u;
  uy /= u;
  uz /= u;
  const vx = ny * uz - nz * uy;
  const vy = nz * ux - nx * uz;
  const vz = nx * uy - ny * ux;
  // The point, then down the normal onto the plane
  const wx = at[0];
  const wy = at[1];
  const wz = at[2];
  const d = (wx - fx) * nx + (wy - fy) * ny + (wz - fz) * nz;
  const cx = wx - d * nx;
  const cy = wy - d * ny;
  const cz = wz - d * nz;
  transform(space.worldToSpace, wx, wy, wz, 0);
  transform(space.worldToSpace, cx, cy, cz, 3);
  segment(writers.foot, 0, 3);
  // The square's corners, round
  for (let c = 0; c <= 4; c++) {
    const a = c % 4 < 2 ? FLOOR_HALF : -FLOOR_HALF;
    const e = c % 4 === 1 || c % 4 === 2 ? FLOOR_HALF : -FLOOR_HALF;
    transform(
      space.worldToSpace,
      cx + ux * a + vx * e,
      cy + uy * a + vy * e,
      cz + uz * a + vz * e,
      9
    );
    if (c > 0) segment(writers.floor, 6, 9);
    p[6] = p[9];
    p[7] = p[10];
    p[8] = p[11];
  }
};

// p402 Phase 3
/** A `LIMB_CLAMP`: each clamped end's limb (the neck to the head; a limb's three bones), its cast's
 * support (a cross), the floor under the end (`writeFloorUnder`, its last frame's from the
 * modifier's `state`) and its lift (a line down from the end to where the pose had it) */
const drawLimbClamp = (
  writers: ModifierDebugWriters,
  data: AnimationData,
  modifier: AnimModifierInstance,
  space: ModifierDebugSpace
) => {
  const { bones, values } = modifier;
  const state = modifier.state!;
  const limbs = modifier.modifier.limbs;
  const { parents } = data.rig;
  const w = data.worldMatrices;
  const r = space.rigToWorld;
  for (let limb = 0; limb < LIMB_COUNT; limb++) {
    if ((limbs & (1 << limb)) === 0) continue;
    let end: number;
    if (limb === LIMB.HEAD) {
      end = bones[LIMB_BONE.HEAD];
      const neck = end >= 0 && bones[LIMB_BONE.NECK] < 0 ? parents[end] : bones[LIMB_BONE.NECK];
      if (end < 0 || neck < 0) continue;
      limbBones[0] = neck;
      limbBones[1] = end;
      limbBones[2] = -1;
    } else {
      const u = LIMB_BONE.LIMB_UPPER + (limb - 1) * 3;
      end = bones[u + 2];
      if (bones[u] < 0 || bones[u + 1] < 0 || end < 0) continue;
      limbBones[0] = bones[u];
      limbBones[1] = bones[u + 1];
      limbBones[2] = end;
    }
    writeBones(writers.chain, data, limbBones);
    const cast = modifier.casts?.[limb];
    if (cast?.isHit) {
      transform(space.worldToSpace, cast.point.x, cast.point.y, cast.point.z, 0);
      writeCross(writers.floor, 0, CROSS);
    }
    const k = limb * LIMB_FLOOR_FLOATS;
    if (state[k + LIMB_FLOOR.KIND] !== LIMB_FLOOR_KIND.PLANE) continue;
    for (let c = 0; c < 6; c++) footPlane[c] = state[k + LIMB_FLOOR.X + c];
    const b = end * 16;
    const x = w[b + 12];
    const y = w[b + 13];
    const z = w[b + 14];
    at[0] = r[0] * x + r[4] * y + r[8] * z + r[12];
    at[1] = r[1] * x + r[5] * y + r[9] * z + r[13];
    at[2] = r[2] * x + r[6] * y + r[10] * z + r[14];
    writeFloorUnder(writers, space);
    // The lift: down from the end to where the pose had it
    const lift = values[MODIFIER_VALUE.LIMB_LIFT + limb];
    if (lift > MIN_MISS) {
      transform(space.worldToSpace, at[0], at[1], at[2], 0);
      transform(space.worldToSpace, at[0], at[1] - lift, at[2], 3);
      segment(writers.turn, 0, 3);
    }
  }
};

const drawAimYaw = (
  writers: ModifierDebugWriters,
  data: AnimationData,
  modifier: AnimModifierInstance
) => {
  const { bones, values } = modifier;
  writeBones(writers.chain, data, bones);
  let last = -1;
  for (let i = 0; i < bones.length; i++) if (bones[i] >= 0) last = bones[i];
  bonePoint(data, last, 0);
  const max = modifier.modifier.maxAngle;
  writeYawRay(writers.limit, 0, max, AIM_RAY * 0.5);
  writeYawRay(writers.limit, 0, -max, AIM_RAY * 0.5);
  writeYawRay(writers.target, 0, values[MODIFIER_VALUE.AIM_ANGLE], AIM_RAY);
  const turn = values[MODIFIER_VALUE.AIM_TURN];
  writeYawRay(writers.turn, 0, turn, AIM_RAY * 0.8);
  writeYawArc(writers.turn, 0, 0, turn, AIM_RAY * 0.5);
};

const drawTwoBoneIk = (
  writers: ModifierDebugWriters,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  space: ModifierDebugSpace
) => {
  const { bones } = modifier;
  const compiled = modifier.modifier;
  const solve = modifier.solve!;
  writeBones(writers.chain, data, bones);
  // The pole: a point's cross and a line to it from the middle joint, or a direction's arrow
  bonePoint(data, bones[1], 0);
  if (compiled.poleKind === TWO_BONE_POLE.POINT) {
    if (targetPoint(space, instance, compiled.poleTarget, 3)) {
      writeCross(writers.pole, 3, CROSS);
      segment(writers.pole, 0, 3);
    }
  } else if (compiled.poleKind === TWO_BONE_POLE.DIRECTION) {
    const [x, y, z] = compiled.poleDirection;
    const length = Math.sqrt(x * x + y * y + z * z);
    const k = POLE_ARROW / rigScale / length;
    const m = rigToSpace;
    p[3] = p[0] + (m[0] * x + m[4] * y + m[8] * z) * k;
    p[4] = p[1] + (m[1] * x + m[5] * y + m[9] * z) * k;
    p[5] = p[2] + (m[2] * x + m[6] * y + m[10] * z) * k;
    segment(writers.pole, 0, 3);
    writeCross(writers.pole, 3, CROSS * 0.4);
  }
  if (!targetPoint(space, instance, compiled.target, 3)) return;
  writeCross(writers.target, 3, CROSS);
  if (compiled.matchRotation) writeFrameAxes(writers.target, solve, TWO_BONE.END_QX);
  bonePoint(data, bones[2], 0);
  writeMiss(writers.miss, 0, 3);
};

/** A chain's bones' points into `chainPoints`, then its tip's after them (the end's origin
 * without one) */
const writeChainPoints = (data: AnimationData, bones: Int16Array, solve: Float64Array) => {
  const count = bones.length;
  if (chainPoints.length < (count + 1) * 3) chainPoints = new Float64Array((count + 1) * 6);
  for (let i = 0; i < count; i++) {
    bonePoint(data, bones[i], 0);
    chainPoints[i * 3] = p[0];
    chainPoints[i * 3 + 1] = p[1];
    chainPoints[i * 3 + 2] = p[2];
  }
  const w = data.worldMatrices;
  const e = bones[count - 1] * 16;
  const tx = solve[IK_SOLVE.TIP_X];
  const ty = solve[IK_SOLVE.TIP_Y];
  const tz = solve[IK_SOLVE.TIP_Z];
  // The tip in the end's frame, into the rig's space, then the drawing's
  transform(
    rigToSpace,
    w[e] * tx + w[e + 4] * ty + w[e + 8] * tz + w[e + 12],
    w[e + 1] * tx + w[e + 5] * ty + w[e + 9] * tz + w[e + 13],
    w[e + 2] * tx + w[e + 6] * ty + w[e + 10] * tz + w[e + 14],
    0
  );
  chainPoints[count * 3] = p[0];
  chainPoints[count * 3 + 1] = p[1];
  chainPoints[count * 3 + 2] = p[2];
};

/** The distance between two of `chainPoints` */
const chainDistance = (a: number, b: number) => {
  const dx = chainPoints[b * 3] - chainPoints[a * 3];
  const dy = chainPoints[b * 3 + 1] - chainPoints[a * 3 + 1];
  const dz = chainPoints[b * 3 + 2] - chainPoints[a * 3 + 2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
};

/** A bone's direction to the next of the path (its rest translation, in its own frame), or to the
 * tip for the last one: a hinge's arc sweeps it */
const lengthAxis = new Float64Array(3);

const writeChainLengthAxis = (
  data: AnimationData,
  bones: Int16Array,
  i: number,
  solve: Float64Array
) => {
  const trs = data.rig.restTRS;
  if (i + 1 < bones.length) {
    const o = bones[i + 1] * 10;
    lengthAxis[0] = trs[o];
    lengthAxis[1] = trs[o + 1];
    lengthAxis[2] = trs[o + 2];
  } else {
    lengthAxis[0] = solve[IK_SOLVE.TIP_X];
    lengthAxis[1] = solve[IK_SOLVE.TIP_Y];
    lengthAxis[2] = solve[IK_SOLVE.TIP_Z];
  }
  const n = Math.sqrt(lengthAxis[0] ** 2 + lengthAxis[1] ** 2 + lengthAxis[2] ** 2);
  if (n > 1e-9) {
    lengthAxis[0] /= n;
    lengthAxis[1] /= n;
    lengthAxis[2] /= n;
  } else {
    lengthAxis[0] = 0;
    lengthAxis[1] = 1;
    lengthAxis[2] = 0;
  }
};

const drawChainIk = (
  writers: ModifierDebugWriters,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  space: ModifierDebugSpace
) => {
  const { bones } = modifier;
  const solve = modifier.solve!;
  const limits = modifier.limits!;
  const count = bones.length;
  writeChainPoints(data, bones, solve);
  const { chain } = writers;
  for (let i = 0; i < count; i++) {
    chain.segment(
      chainPoints[i * 3],
      chainPoints[i * 3 + 1],
      chainPoints[i * 3 + 2],
      chainPoints[i * 3 + 3],
      chainPoints[i * 3 + 4],
      chainPoints[i * 3 + 5]
    );
  }
  // The tip
  p[0] = chainPoints[count * 3];
  p[1] = chainPoints[count * 3 + 1];
  p[2] = chainPoints[count * 3 + 2];
  writeCross(chain, 0, CROSS * 0.4);
  // Each joint's limit, as long as a share of its bone (the last one's of the one before when it
  // has no tip)
  for (let i = 0; i < count; i++) {
    let length = chainDistance(i, i + 1);
    if (length < 1e-6 && i > 0) length = chainDistance(i - 1, i);
    writeJointFrame(
      frame,
      rigToSpace,
      data.worldMatrices,
      data.rig.parents,
      data.rig.restTRS,
      bones[i]
    );
    writeChainLengthAxis(data, bones, i, solve);
    writeJointLimitShape(
      writers.limit,
      limits,
      i * JOINT_LIMIT_FLOATS,
      frame,
      lengthAxis,
      0,
      Math.max(MIN_LIMIT, length * LIMIT_SHARE)
    );
  }
  if (!targetPoint(space, instance, modifier.modifier.target, 3)) return;
  writeCross(writers.target, 3, CROSS);
  writeMiss(writers.miss, 0, 3);
};

/**
 * Appends what an instance's pose modifier `m` read and did in its last evaluation to the writers,
 * in the drawing's space (`space`): its bones, its targets and its results, by its type (the file
 * comment). The instance's graph is `data.graph`.
 * @internal
 */
export const drawModifierDebug = (
  data: AnimationData,
  m: number,
  space: ModifierDebugSpace,
  writers: ModifierDebugWriters
) => {
  const instance = data.graph;
  const modifier = instance?.modifiers[m];
  if (!instance || !modifier) return;
  multiply(space.worldToSpace, space.rigToWorld, rigToSpace);
  // A length k in the rig's space is k × rigScale in the drawing's: the draw's sizes (metres)
  // divided by it are the rig's
  rigScale = Math.sqrt(rigToSpace[0] ** 2 + rigToSpace[1] ** 2 + rigToSpace[2] ** 2) || 1;
  switch (modifier.modifier.type) {
    case ANIM_MODIFIER.STRIDE_WARP:
      return drawStrideWarp(writers, data, modifier);
    case ANIM_MODIFIER.ORIENTATION_WARP:
      return drawOrientationWarp(writers, data, modifier);
    case ANIM_MODIFIER.FOOT_LOCK:
      return drawFootLock(writers, data, modifier, space);
    case ANIM_MODIFIER.FOOT_IK:
      return drawFootIk(writers, data, instance, modifier, space);
    case ANIM_MODIFIER.AIM_YAW:
      return drawAimYaw(writers, data, modifier);
    case ANIM_MODIFIER.TWO_BONE_IK:
      return drawTwoBoneIk(writers, data, instance, modifier, space);
    case ANIM_MODIFIER.CHAIN_IK:
      return drawChainIk(writers, data, instance, modifier, space);
    case ANIM_MODIFIER.LIMB_CLAMP:
      return drawLimbClamp(writers, data, modifier, space);
  }
};

/**
 * What `createModifierDebugLines` makes the lines with.
 * @internal
 */
export type ModifierDebugLinesOpts = {
  /** The lines' names' start. */
  name: string;
  attach: LineAttachment;
};

/**
 * The draw's lines: refilled between `beginWrite` and `endWrite`, drawn over everything.
 * @internal
 */
export type ModifierDebugLines = {
  readonly objects: readonly LineObject[];
  /** Starts a refill: the writers, the same object each time. */
  beginWrite: () => ModifierDebugWriters;
  endWrite: () => void;
  setVisible: (isVisible: boolean) => void;
  dispose: () => void;
};

/**
 * Makes the draw's lines, their maker's to keep: a scene change doesn't dispose them. The lines
 * feature has to be installed (`isLinesInstalledFor`).
 * @internal
 */
export const createModifierDebugLines = (opts: ModifierDebugLinesOpts): ModifierDebugLines => {
  const lines = {} as Record<ModifierDebugLineId, LineObject>;
  const writers = {} as ModifierDebugWriters;
  let isShown = true;
  // An empty one is hidden: WebGPU warns about a draw without vertices
  const syncVisible = () => {
    for (const id of LINE_IDS) lines[id].setVisible(isShown && lines[id].segmentCount > 0);
  };
  for (const id of LINE_IDS) {
    lines[id] = createLines({
      name: `${opts.name}_${id}`,
      backend: 'THIN',
      color: MODIFIER_DEBUG_COLORS[id],
      depthTest: false,
      renderOrder: RENDER_ORDER,
      persistent: true,
      attach: opts.attach,
      visible: false,
    });
  }
  return {
    objects: LINE_IDS.map((id) => lines[id]),
    beginWrite: () => {
      for (const id of LINE_IDS) writers[id] = lines[id].beginWrite();
      return writers;
    },
    endWrite: () => {
      for (const id of LINE_IDS) lines[id].endWrite();
      syncVisible();
    },
    setVisible: (isVisible) => {
      isShown = isVisible;
      syncVisible();
    },
    dispose: () => {
      for (const id of LINE_IDS) lines[id].dispose();
    },
  };
};
