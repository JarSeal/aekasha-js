// The `SPRING_CHAIN` pose modifier (p405 Phase 1): a line of bones that follows the motion, its
// points (the bones' origins and the tip) a verlet chain in the world at a fixed rate.
// - The attach (`createSpringChainParts`): `CHAIN_IK`'s path, limits and tip (`IkModifiers.ts`'
//   `createChainParts`), its default tip the end's first child's rest place, else the end's own
//   segment continued; the colliders' bones by role or name; the settings written once into the
//   modifier's `solve` (`SPRING_SOLVE`), the app's gravity × its scale among them; the state's size
//   (`SPRING_STATE`: per point its place, its last place and the pose's place last frame, per
//   collider its ends last frame).
// - The frame (`applySpringChain`): the pose's points in the world (the visual's frame,
//   `FootModifiers.ts`' `writeVisualFrame`: the body's motion is the chain's inertia); a teleport
//   (the first point over min(1 m, 25 m/s × dt) in a frame) or no state starts afresh from the pose
//   at rest; else the frame's time (at most `MAX_ADVANCE`) into the accumulator and a fixed step
//   for each `step` of it, the pose's points at each step's time lerped between last frame's and
//   this one's. A step: the first point on the pose's; each other its verlet move (its velocity ×
//   the damping's keep, the gravity and the wind × step²); then from the first out (follow the
//   leader) each pulled by the stiffness toward the point before it + the pose's segment carried
//   by the chain (turned by the rotation from the pose's segments to the simulated ones so far:
//   a bending stiffness, the first segment pulled to the pose's direction; the pull of the moved
//   point is a spring and a damping of its velocity against the point before it, which keeps the
//   chain from fluttering: at 60 steps a second both the stiffness, at another rate the spring ×
//   step² and the damping × step, so the swing is the same, `writePull`), then put at its
//   segment's length (the pose's, in the world) from the point before it; then the colliders (their
//   ends lerped to the step's time like the pose: a sphere at its bone's origin + its offset, a
//   capsule from there to its end's origin), each point, once at its length, out of each to its
//   radius + the chain's with its length kept (onto the circle where its length's sphere meets the
//   collider's), so the bones, which keep their lengths, land on the points outside them. The
//   shown points are the
//   last step advanced by the accumulator's remainder in a step not kept (the chain at the frame's
//   time at any rate), taken into the rig's space, and the path turned onto them by FABRIK's
//   forward pass (`PoseIK.ts`' `alignChainToPoints`: each bone within its limit; the points aren't
//   moved back by the limits). Its weight is its own × its layer's applied weight, the rotations
//   nlerped from the pose's under 1.
// Nothing allocates a frame; no double crosses a call (`numbers`, `solve`, `state`).
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import { getConfig } from '../../../kernel/config/Config';
import { SPRING_CLOCK } from '../JiggleSpring';
import type { AnimationData, AnimationRig } from '../AnimationTypes';
import {
  LAYER_VALUE,
  MODIFIER_VALUE,
  type AnimGraphInstance,
  type AnimModifierInstance,
} from './AnimGraphSeam';
import type { BoneRoleMap } from './AnimGraphTypes';
import { visualFrame, visualInverse, writeVisualFrame } from './FootModifiers';
import {
  blendRotations,
  createChainParts,
  findBone,
  keepRotations,
  type IkRigData,
} from './IkModifiers';
import { alignChainToPoints, IK_SOLVE, MAX_IK_CHAIN } from './PoseIK';
import { MESH_FLOATS, writeChainMesh } from './PoseMath';
import type { CompiledAnimModifier } from './PoseModifierCompile';
import { SYNC_NUMBER, syncNumbers } from './SyncGroups';

const TRS_FLOATS = 10;

/**
 * A `SPRING_CHAIN`'s `solve`: the gravity on its points (m/s² in the world: the app's × its
 * scale), its stiffness and damping (shares of a 1/60 s step), its step (seconds), its radius
 * (metres), its tip (in the end's frame, rig units), its colliders' count, then from `COLLIDER`
 * `COLLIDER_FLOATS` a collider: its bone, its end's bone (-1 a sphere), its radius (metres) and its
 * offset (in its bone's frame, rig units).
 * @internal
 */
export const SPRING_SOLVE = {
  GRAVITY_X: 0,
  GRAVITY_Y: 1,
  GRAVITY_Z: 2,
  STIFFNESS: 3,
  DAMPING: 4,
  STEP: 5,
  RADIUS: 6,
  TIP_X: 7,
  TIP_Y: 8,
  TIP_Z: 9,
  COLLIDERS: 10,
  COLLIDER: 11,
} as const;

/**
 * A collider's slots in a `SPRING_CHAIN`'s `solve` (from its `SPRING_SOLVE.COLLIDER +
 * c × COLLIDER_FLOATS`).
 * @internal
 */
export const SPRING_COLLIDER = { BONE: 0, END: 1, RADIUS: 2, X: 3, Y: 4, Z: 5 } as const;

/**
 * Doubles a collider has in a `SPRING_CHAIN`'s `solve`.
 * @internal
 */
export const COLLIDER_FLOATS = 6;

/**
 * A `SPRING_CHAIN`'s `state`: whether it has one (0: the next frame starts from the pose, at
 * rest), the time the fixed steps haven't taken yet (seconds), then from `POINTS` `POINT_FLOATS` a
 * point (the path's bones' origins, then the tip): its place, its last step's place and the pose's
 * place last frame (the world), then from `colliders(n)` `COLLIDER_END_FLOATS` a collider: its two
 * ends last frame (the world).
 * @internal
 */
export const SPRING_STATE = { HAS_STATE: 0, ACCUMULATOR: 1, POINTS: 2 } as const;

/**
 * A point's slots in a `SPRING_CHAIN`'s `state` (from `SPRING_STATE.POINTS + i × POINT_FLOATS`).
 * @internal
 */
export const SPRING_POINT = { X: 0, PREV_X: 3, POSE_X: 6 } as const;

/**
 * Doubles a point has in a `SPRING_CHAIN`'s `state`.
 * @internal
 */
export const POINT_FLOATS = 9;

/**
 * Doubles a collider's ends last frame take in a `SPRING_CHAIN`'s `state`.
 * @internal
 */
export const COLLIDER_END_FLOATS = 6;

/**
 * Where a `SPRING_CHAIN`'s colliders start in its `state`, for a path of `bones` bones (its points
 * the bones and the tip).
 * @internal
 */
export const getSpringCollidersAt = (bones: number) =>
  SPRING_STATE.POINTS + (bones + 1) * POINT_FLOATS;

/** The default gravity, m/s²: the physics world's default (`AppConfig.physics.gravity`) */
const DEFAULT_GRAVITY = { x: 0, y: -9.81, z: 0 } as const;

/** A tip shorter than this (rig units) has no length */
const MIN_TIP = 1e-6;

/**
 * A bone's default tip in its own frame into `out` at `at` (x, y, z): its first child's rest
 * place, else its own rest offset from its parent taken into its frame (its segment continued);
 * false when that has no length. A `SPRING_CHAIN`'s end's, a `JIGGLE`'s bone's.
 * @internal
 */
export const writeDefaultTip = (rig: AnimationRig, end: number, out: Float64Array, at: number) => {
  const { parents, restTRS } = rig;
  let child = -1;
  for (let b = 0; b < parents.length && child < 0; b++) if (parents[b] === end) child = b;
  const o = (child >= 0 ? child : end) * TRS_FLOATS;
  let x = restTRS[o];
  let y = restTRS[o + 1];
  let z = restTRS[o + 2];
  if (child < 0) {
    // The rest rotation's inverse × the offset (in the parent's frame): the same line, in the
    // end's frame
    const r = end * TRS_FLOATS + 3;
    const qx = -restTRS[r];
    const qy = -restTRS[r + 1];
    const qz = -restTRS[r + 2];
    const qw = restTRS[r + 3];
    const cx = 2 * (qy * z - qz * y);
    const cy = 2 * (qz * x - qx * z);
    const cz = 2 * (qx * y - qy * x);
    const tx = x + qw * cx + qy * cz - qz * cy;
    const ty = y + qw * cy + qz * cx - qx * cz;
    const tz = z + qw * cz + qx * cy - qy * cx;
    x = tx;
    y = ty;
    z = tz;
  }
  out[at] = x;
  out[at + 1] = y;
  out[at + 2] = z;
  return Math.sqrt(x * x + y * y + z * z) > MIN_TIP;
};

/**
 * What a `SPRING_CHAIN`'s attach makes, or why it can't.
 * @internal
 */
export type SpringChainParts = {
  /** Its path, top first. */
  readonly bones: Int16Array;
  /** Its colliders' bones (and ends), for the chain's mesh. */
  readonly colliderBones: Int16Array;
  readonly solve: Float64Array;
  readonly limits: Float64Array;
  readonly state: Float64Array;
};

/**
 * A `SPRING_CHAIN`'s path (top first), its joint limits in the path's order, its settings (its
 * `solve`, `SPRING_SOLVE`) and its empty state, or why the rig can't take it: a bone, a collider's
 * bone or the tip's socket it lacks, a path not from `from` down to `to`, an end without a length.
 * @internal
 */
export const createSpringChainParts = (
  rig: AnimationRig,
  roles: BoneRoleMap | undefined,
  compiled: CompiledAnimModifier,
  data: IkRigData
): SpringChainParts | string => {
  const chain = createChainParts(rig, roles, compiled, data);
  if (typeof chain === 'string') return chain;
  const spring = compiled.spring!;
  const { bones, limits } = chain;
  const solve = new Float64Array(SPRING_SOLVE.COLLIDER + spring.colliders.length * COLLIDER_FLOATS);
  const gravity = getConfig().physics?.gravity ?? DEFAULT_GRAVITY;
  solve[SPRING_SOLVE.GRAVITY_X] = gravity.x * spring.gravity;
  solve[SPRING_SOLVE.GRAVITY_Y] = gravity.y * spring.gravity;
  solve[SPRING_SOLVE.GRAVITY_Z] = gravity.z * spring.gravity;
  solve[SPRING_SOLVE.STIFFNESS] = spring.stiffness;
  solve[SPRING_SOLVE.DAMPING] = spring.damping;
  solve[SPRING_SOLVE.STEP] = spring.step;
  solve[SPRING_SOLVE.RADIUS] = spring.radius;
  const end = bones[bones.length - 1];
  const hasTip = compiled.tipSocket !== null || compiled.tip.some((value) => value !== 0);
  if (hasTip) {
    solve[SPRING_SOLVE.TIP_X] = chain.solve[IK_SOLVE.TIP_X];
    solve[SPRING_SOLVE.TIP_Y] = chain.solve[IK_SOLVE.TIP_Y];
    solve[SPRING_SOLVE.TIP_Z] = chain.solve[IK_SOLVE.TIP_Z];
  } else if (!writeDefaultTip(rig, end, solve, SPRING_SOLVE.TIP_X)) {
    return `its end "${rig.names[end]}" has no child and no length of its own: give it a tip`;
  }
  solve[SPRING_SOLVE.COLLIDERS] = spring.colliders.length;
  const colliderBones: number[] = [];
  for (let c = 0; c < spring.colliders.length; c++) {
    const collider = spring.colliders[c];
    const bone = findBone(rig, roles, collider.bone);
    if (typeof bone === 'string') return `its colliders[${c}] ${bone}`;
    const colliderEnd = collider.end === null ? -1 : findBone(rig, roles, collider.end);
    if (typeof colliderEnd === 'string') return `its colliders[${c}]'s end ${colliderEnd}`;
    const o = SPRING_SOLVE.COLLIDER + c * COLLIDER_FLOATS;
    solve[o + SPRING_COLLIDER.BONE] = bone;
    solve[o + SPRING_COLLIDER.END] = colliderEnd;
    solve[o + SPRING_COLLIDER.RADIUS] = collider.radius;
    solve[o + SPRING_COLLIDER.X] = collider.offset[0];
    solve[o + SPRING_COLLIDER.Y] = collider.offset[1];
    solve[o + SPRING_COLLIDER.Z] = collider.offset[2];
    colliderBones.push(bone);
    if (colliderEnd >= 0) colliderBones.push(colliderEnd);
  }
  const state = new Float64Array(
    getSpringCollidersAt(bones.length) + spring.colliders.length * COLLIDER_END_FLOATS
  );
  // The frame's scratch for this many colliders
  const ends = spring.colliders.length * COLLIDER_END_FLOATS;
  if (ends > colliderEnds.length) {
    colliderEnds = new Float64Array(ends);
    stepEnds = new Float64Array(ends);
  }
  return { bones, colliderBones: Int16Array.from(colliderBones), solve, limits: limits!, state };
};

// --- The frame ---

// p405 Phase 2: shared with the jiggle
/** The springs' clock (`JiggleSpring.ts`' `SPRING_CLOCK`, a jiggle's too): the
 * teleport (`FOOT_LOCK`'s rule: the chain starts afresh from the pose), the most of a frame's time
 * stepped through (15 steps at 60 Hz), the step the stiffness and damping are shares of, the
 * accumulator's rounding */
const { TELEPORT, TELEPORT_SPEED, MAX_ADVANCE, SHARE_STEP, STEP_EPSILON, MAX_PULL } = SPRING_CLOCK;
/** A vector shorter than this (metres, squared) has no direction */
const EPSILON = 1e-18;

/** The most points a chain has: its bones and the tip */
const MAX_POINTS = MAX_IK_CHAIN + 1;
/** This frame's pose's points in the world (3 a point: the path's bones' origins, then the tip) */
const posePoints = new Float64Array(MAX_POINTS * 3);
/** A step's pose's points: lerped from last frame's to this one's at its time */
const stepPose = new Float64Array(MAX_POINTS * 3);
/** Each segment's length in the world, this frame's pose's */
const lengths = new Float64Array(MAX_IK_CHAIN);
/** A step's points (the world) */
const next = new Float64Array(MAX_POINTS * 3);
/** The shown points in the rig's space, for the rotations */
const wanted = new Float64Array(MAX_POINTS * 3);
/** The colliders' ends this frame and at a step (lerped from last frame's), in the world:
 * `COLLIDER_END_FLOATS` a collider (a sphere's two its centre), grown at an attach for more */
let colliderEnds = new Float64Array(8 * COLLIDER_END_FLOATS);
let stepEnds = new Float64Array(8 * COLLIDER_END_FLOATS);

/** The doubles a step reads (none crosses a call): the pose's share of this frame's (0 last
 * frame's, 1 this one's), the share of a whole step it moves, its velocities' keep, the
 * stiffness's pull of each moved point and its spring's rest from the state's places, its
 * acceleration × step² */
const STEP_NUMBER = {
  POSE_SHARE: 0,
  SHARE: 1,
  KEEP: 2,
  PULL: 3,
  SPRING: 4,
  AX: 5,
  AY: 6,
  AZ: 7,
} as const;
const numbers = new Float64Array(8);

/**
 * The stiffness over `seconds` (`shares` of a 1/60 s step) into `numbers`: its pull of each moved
 * point toward its target, `stiffness × shares` (at most 1), and the rest of its spring, from the
 * state's places, `stiffness × shares²` (at most `MAX_PULL`) less the pull. The pull of a moved
 * point is a spring (its share of the point's distance from its target) and a damping of its
 * velocity against the point before it (its share of their difference, which the target carries):
 * at 60 steps a second both are the stiffness, and the spring's rest is 0. At another rate the
 * spring grows with the step's time² and the damping with its time, so the swing's frequency and
 * its decay are the same at every rate.
 */
const writePull = (solve: Float64Array, shares: number) => {
  const stiffness = solve[SPRING_SOLVE.STIFFNESS];
  const pull = stiffness * shares;
  const spring = stiffness * shares * shares;
  const kept = pull > 1 ? 1 : pull;
  numbers[STEP_NUMBER.PULL] = kept;
  numbers[STEP_NUMBER.SPRING] = (spring > MAX_PULL ? MAX_PULL : spring) - kept;
};

/** The pose's points in the world into `posePoints` (the bones' origins from the chain's mesh,
 * the tip in the end's frame), and its segments' lengths into `lengths` */
const writePosePoints = (mesh: Float64Array, bones: Int16Array, solve: Float64Array) => {
  const n = bones.length;
  const f = visualFrame;
  for (let i = 0; i < n; i++) {
    const o = bones[i] * MESH_FLOATS;
    const x = mesh[o + 4];
    const y = mesh[o + 5];
    const z = mesh[o + 6];
    posePoints[i * 3] = f[0] * x + f[3] * y + f[6] * z + f[9];
    posePoints[i * 3 + 1] = f[1] * x + f[4] * y + f[7] * z + f[10];
    posePoints[i * 3 + 2] = f[2] * x + f[5] * y + f[8] * z + f[11];
  }
  // The tip: the end's position + its rotation × its scale × the tip (t + 2w(u × t) + 2u × (u × t))
  const o = bones[n - 1] * MESH_FLOATS;
  const qx = mesh[o];
  const qy = mesh[o + 1];
  const qz = mesh[o + 2];
  const qw = mesh[o + 3];
  const s = mesh[o + 7];
  const tx = solve[SPRING_SOLVE.TIP_X];
  const ty = solve[SPRING_SOLVE.TIP_Y];
  const tz = solve[SPRING_SOLVE.TIP_Z];
  const cx = 2 * (qy * tz - qz * ty);
  const cy = 2 * (qz * tx - qx * tz);
  const cz = 2 * (qx * ty - qy * tx);
  const x = mesh[o + 4] + s * (tx + qw * cx + qy * cz - qz * cy);
  const y = mesh[o + 5] + s * (ty + qw * cy + qz * cx - qx * cz);
  const z = mesh[o + 6] + s * (tz + qw * cz + qx * cy - qy * cx);
  posePoints[n * 3] = f[0] * x + f[3] * y + f[6] * z + f[9];
  posePoints[n * 3 + 1] = f[1] * x + f[4] * y + f[7] * z + f[10];
  posePoints[n * 3 + 2] = f[2] * x + f[5] * y + f[8] * z + f[11];
  for (let i = 0; i < n; i++) {
    const dx = posePoints[i * 3 + 3] - posePoints[i * 3];
    const dy = posePoints[i * 3 + 4] - posePoints[i * 3 + 1];
    const dz = posePoints[i * 3 + 5] - posePoints[i * 3 + 2];
    lengths[i] = Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
};

/** The colliders' ends this frame in the world into `colliderEnds`: a collider's bone's origin +
 * its offset (in its frame, × its scale), and its end's origin (a sphere's the same point) */
const writeColliderEnds = (mesh: Float64Array, solve: Float64Array) => {
  const f = visualFrame;
  const colliders = solve[SPRING_SOLVE.COLLIDERS];
  for (let c = 0; c < colliders; c++) {
    const at = SPRING_SOLVE.COLLIDER + c * COLLIDER_FLOATS;
    const o = solve[at + SPRING_COLLIDER.BONE] * MESH_FLOATS;
    const qx = mesh[o];
    const qy = mesh[o + 1];
    const qz = mesh[o + 2];
    const qw = mesh[o + 3];
    const s = mesh[o + 7];
    const tx = solve[at + SPRING_COLLIDER.X];
    const ty = solve[at + SPRING_COLLIDER.Y];
    const tz = solve[at + SPRING_COLLIDER.Z];
    const cx = 2 * (qy * tz - qz * ty);
    const cy = 2 * (qz * tx - qx * tz);
    const cz = 2 * (qx * ty - qy * tx);
    const x = mesh[o + 4] + s * (tx + qw * cx + qy * cz - qz * cy);
    const y = mesh[o + 5] + s * (ty + qw * cy + qz * cx - qx * cz);
    const z = mesh[o + 6] + s * (tz + qw * cz + qx * cy - qy * cx);
    const e = c * COLLIDER_END_FLOATS;
    colliderEnds[e] = f[0] * x + f[3] * y + f[6] * z + f[9];
    colliderEnds[e + 1] = f[1] * x + f[4] * y + f[7] * z + f[10];
    colliderEnds[e + 2] = f[2] * x + f[5] * y + f[8] * z + f[11];
    const end = solve[at + SPRING_COLLIDER.END];
    if (end < 0) {
      colliderEnds[e + 3] = colliderEnds[e];
      colliderEnds[e + 4] = colliderEnds[e + 1];
      colliderEnds[e + 5] = colliderEnds[e + 2];
      continue;
    }
    const b = end * MESH_FLOATS;
    const bx = mesh[b + 4];
    const by = mesh[b + 5];
    const bz = mesh[b + 6];
    colliderEnds[e + 3] = f[0] * bx + f[3] * by + f[6] * bz + f[9];
    colliderEnds[e + 4] = f[1] * bx + f[4] * by + f[7] * bz + f[10];
    colliderEnds[e + 5] = f[2] * bx + f[5] * by + f[8] * bz + f[11];
  }
};

/** The colliders' ends this frame kept as last frame's */
const keepColliderEnds = (state: Float64Array, count: number, colliders: number) => {
  const at = getSpringCollidersAt(count - 1);
  for (let k = 0; k < colliders * COLLIDER_END_FLOATS; k++) state[at + k] = colliderEnds[k];
};

/** The state's points all at the pose's, at rest, its accumulator empty */
const startAtRest = (state: Float64Array, count: number) => {
  for (let i = 0; i < count; i++) {
    const o = SPRING_STATE.POINTS + i * POINT_FLOATS;
    for (let c = 0; c < 3; c++) {
      const value = posePoints[i * 3 + c];
      state[o + SPRING_POINT.X + c] = value;
      state[o + SPRING_POINT.PREV_X + c] = value;
      state[o + SPRING_POINT.POSE_X + c] = value;
    }
  }
  state[SPRING_STATE.ACCUMULATOR] = 0;
  state[SPRING_STATE.HAS_STATE] = 1;
};

/**
 * Point `i` of `next` out of every collider (`stepEnds`: a capsule's segment, a sphere's point) at
 * its radius + the chain's, its length from the point before it kept: onto the circle where its
 * length's sphere about that point meets the collider's (a capsule's at its core's nearest point),
 * on its own side; the point before it inside the collider, straight out from its core (from the
 * core itself: up). Whether one pushed it (1, else 0).
 */
const collidePoint = (solve: Float64Array, i: number, colliders: number) => {
  const radius = solve[SPRING_SOLVE.RADIUS];
  const length = lengths[i - 1];
  const a = (i - 1) * 3;
  const b = i * 3;
  const sx = next[a];
  const sy = next[a + 1];
  const sz = next[a + 2];
  let px = next[b];
  let py = next[b + 1];
  let pz = next[b + 2];
  let isPushed = 0;
  for (let c = 0; c < colliders; c++) {
    const e = c * COLLIDER_END_FLOATS;
    const ax = stepEnds[e];
    const ay = stepEnds[e + 1];
    const az = stepEnds[e + 2];
    const abx = stepEnds[e + 3] - ax;
    const aby = stepEnds[e + 4] - ay;
    const abz = stepEnds[e + 5] - az;
    const ab2 = abx * abx + aby * aby + abz * abz;
    // The core's nearest point to it
    let t = ab2 > EPSILON ? ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / ab2 : 0;
    t = t > 1 ? 1 : t > 0 ? t : 0;
    const qx = ax + abx * t;
    const qy = ay + aby * t;
    const qz = az + abz * t;
    const r = solve[SPRING_SOLVE.COLLIDER + c * COLLIDER_FLOATS + SPRING_COLLIDER.RADIUS] + radius;
    let dx = px - qx;
    let dy = py - qy;
    let dz = pz - qz;
    let d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= r * r) continue;
    isPushed = 1;
    // From the point before it to the core's point
    const nx0 = qx - sx;
    const ny0 = qy - sy;
    const nz0 = qz - sz;
    const n2 = nx0 * nx0 + ny0 * ny0 + nz0 * nz0;
    if (n2 > r * r) {
      const d = Math.sqrt(n2);
      const nx = nx0 / d;
      const ny = ny0 / d;
      const nz = nz0 / d;
      // The circle: along n at `along` from the point before it, `across` round it
      const along = (length * length - r * r + n2) / (2 * d);
      const h2 = length * length - along * along;
      const across = h2 > 0 ? Math.sqrt(h2) : 0;
      // Its own side: its offset from the point before it, less its part along n
      const vx = px - sx;
      const vy = py - sy;
      const vz = pz - sz;
      const vn = vx * nx + vy * ny + vz * nz;
      let wx = vx - vn * nx;
      let wy = vy - vn * ny;
      let wz = vz - vn * nz;
      let w2 = wx * wx + wy * wy + wz * wz;
      if (w2 < EPSILON) {
        // On the line: any side, across n from x (or from y)
        const isX = nx * nx < 0.5;
        wx = isX ? 0 : -nz;
        wy = isX ? nz : 0;
        wz = isX ? -ny : nx;
        w2 = wx * wx + wy * wy + wz * wz;
      }
      const k = across / Math.sqrt(w2);
      px = sx + nx * along + wx * k;
      py = sy + ny * along + wy * k;
      pz = sz + nz * along + wz * k;
      continue;
    }
    // The point before it inside: straight out
    if (d2 < EPSILON) {
      dx = 0;
      dy = 1;
      dz = 0;
      d2 = 1;
    }
    const k = r / Math.sqrt(d2);
    px = qx + dx * k;
    py = qy + dy * k;
    pz = qz + dz * k;
  }
  next[b] = px;
  next[b + 1] = py;
  next[b + 2] = pz;
  return isPushed;
};

/**
 * A step from the state's points into `next` (`numbers`' shares, keep, pull and acceleration; the
 * pose and the colliders at its share of this frame's), kept into the state (`isKept`: its last
 * place the place it was) or not (the shown remainder's); the points a collider pushed.
 */
const stepPoints = (state: Float64Array, solve: Float64Array, count: number, isKept: boolean) => {
  const u = numbers[STEP_NUMBER.POSE_SHARE];
  const share = numbers[STEP_NUMBER.SHARE];
  const keep = numbers[STEP_NUMBER.KEEP];
  const pull = numbers[STEP_NUMBER.PULL];
  const spring = numbers[STEP_NUMBER.SPRING];
  const ax = numbers[STEP_NUMBER.AX] * share;
  const ay = numbers[STEP_NUMBER.AY] * share;
  const az = numbers[STEP_NUMBER.AZ] * share;
  for (let i = 0; i < count; i++) {
    const o = SPRING_STATE.POINTS + i * POINT_FLOATS;
    for (let c = 0; c < 3; c++) {
      const last = state[o + SPRING_POINT.POSE_X + c];
      stepPose[i * 3 + c] = last + (posePoints[i * 3 + c] - last) * u;
    }
  }
  // The first point on the pose's; the others their verlet move
  next[0] = stepPose[0];
  next[1] = stepPose[1];
  next[2] = stepPose[2];
  for (let i = 1; i < count; i++) {
    const o = SPRING_STATE.POINTS + i * POINT_FLOATS;
    const x = state[o + SPRING_POINT.X];
    const y = state[o + SPRING_POINT.X + 1];
    const z = state[o + SPRING_POINT.X + 2];
    next[i * 3] = x + (x - state[o + SPRING_POINT.PREV_X]) * keep * share + ax;
    next[i * 3 + 1] = y + (y - state[o + SPRING_POINT.PREV_X + 1]) * keep * share + ay;
    next[i * 3 + 2] = z + (z - state[o + SPRING_POINT.PREV_X + 2]) * keep * share + az;
  }
  // The colliders at the step's time, lerped as the pose
  const colliders = solve[SPRING_SOLVE.COLLIDERS];
  let hits = 0;
  if (colliders > 0) {
    const at = getSpringCollidersAt(count - 1);
    for (let k = 0; k < colliders * COLLIDER_END_FLOATS; k++) {
      const last = state[at + k];
      stepEnds[k] = last + (colliderEnds[k] - last) * u;
    }
  }
  // Follow the leader: each toward the point before it + the pose's segment carried by the chain
  // (the rotation r from the pose's segments to the simulated ones so far), then at its length,
  // then out of the colliders at that length
  let rx = 0;
  let ry = 0;
  let rz = 0;
  let rw = 1;
  for (let i = 1; i < count; i++) {
    const a = (i - 1) * 3;
    const b = i * 3;
    const sx = stepPose[b] - stepPose[a];
    const sy = stepPose[b + 1] - stepPose[a + 1];
    const sz = stepPose[b + 2] - stepPose[a + 2];
    // r × s
    const kx = 2 * (ry * sz - rz * sy);
    const ky = 2 * (rz * sx - rx * sz);
    const kz = 2 * (rx * sy - ry * sx);
    const cx = sx + rw * kx + ry * kz - rz * ky;
    const cy = sy + rw * ky + rz * kx - rx * kz;
    const cz = sz + rw * kz + rx * ky - ry * kx;
    // The pull of the moved point, then the rest of the spring from the state's places
    const o = SPRING_STATE.POINTS + i * POINT_FLOATS + SPRING_POINT.X;
    const ob = o - POINT_FLOATS;
    next[b] += (next[a] + cx - next[b]) * pull + (state[ob] + cx - state[o]) * spring;
    next[b + 1] +=
      (next[a + 1] + cy - next[b + 1]) * pull + (state[ob + 1] + cy - state[o + 1]) * spring;
    next[b + 2] +=
      (next[a + 2] + cz - next[b + 2]) * pull + (state[ob + 2] + cz - state[o + 2]) * spring;
    let dx = next[b] - next[a];
    let dy = next[b + 1] - next[a + 1];
    let dz = next[b + 2] - next[a + 2];
    let d2 = dx * dx + dy * dy + dz * dz;
    // On the point before it (no direction): along the carried segment
    if (d2 < EPSILON) {
      dx = cx;
      dy = cy;
      dz = cz;
      d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < EPSILON) continue;
    }
    const k = lengths[i - 1] / Math.sqrt(d2);
    dx *= k;
    dy *= k;
    dz *= k;
    next[b] = next[a] + dx;
    next[b + 1] = next[a + 1] + dy;
    next[b + 2] = next[a + 2] + dz;
    if (colliders > 0 && collidePoint(solve, i, colliders)) {
      hits++;
      dx = next[b] - next[a];
      dy = next[b + 1] - next[a + 1];
      dz = next[b + 2] - next[a + 2];
    }
    // r turned on by the shortest arc from the carried segment to the simulated one
    const c2 = cx * cx + cy * cy + cz * cz;
    if (c2 < EPSILON) continue;
    const scale = Math.sqrt(c2 * (dx * dx + dy * dy + dz * dz));
    let qx = cy * dz - cz * dy;
    let qy = cz * dx - cx * dz;
    let qz = cx * dy - cy * dx;
    let qw = scale + cx * dx + cy * dy + cz * dz;
    const q2 = qx * qx + qy * qy + qz * qz + qw * qw;
    // Opposite: no shortest arc, r kept
    if (q2 < EPSILON * scale * scale) continue;
    const ql = 1 / Math.sqrt(q2);
    qx *= ql;
    qy *= ql;
    qz *= ql;
    qw *= ql;
    const nx = qw * rx + qx * rw + qy * rz - qz * ry;
    const ny = qw * ry - qx * rz + qy * rw + qz * rx;
    const nz = qw * rz + qx * ry - qy * rx + qz * rw;
    const nw = qw * rw - qx * rx - qy * ry - qz * rz;
    rx = nx;
    ry = ny;
    rz = nz;
    rw = nw;
  }
  if (isKept) {
    for (let i = 0; i < count; i++) {
      const o = SPRING_STATE.POINTS + i * POINT_FLOATS;
      for (let c = 0; c < 3; c++) {
        state[o + SPRING_POINT.PREV_X + c] = state[o + SPRING_POINT.X + c];
        state[o + SPRING_POINT.X + c] = next[i * 3 + c];
      }
    }
  }
  return hits;
};

/** The fixed steps this frame's time takes (its count into `values`), the pose lerped to each
 * step's time; the accumulator left with the remainder */
const stepFrame = (
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  state: Float64Array,
  count: number
) => {
  const solve = modifier.solve!;
  const spring = modifier.modifier.spring!;
  const step = solve[SPRING_SOLVE.STEP];
  const dt = syncNumbers[SYNC_NUMBER.DT];
  const advance = dt > MAX_ADVANCE ? MAX_ADVANCE : dt > 0 ? dt : 0;
  const before = state[SPRING_STATE.ACCUMULATOR];
  state[SPRING_STATE.ACCUMULATOR] = before + advance;
  const shares = step / SHARE_STEP;
  numbers[STEP_NUMBER.KEEP] = Math.pow(1 - solve[SPRING_SOLVE.DAMPING], shares);
  writePull(solve, shares);
  numbers[STEP_NUMBER.SHARE] = 1;
  // The gravity and the wind (its slots read each frame over its constants), × step²
  const { wind, windSlots } = spring;
  const step2 = step * step;
  numbers[STEP_NUMBER.AX] =
    (solve[SPRING_SOLVE.GRAVITY_X] +
      (windSlots[0] >= 0 ? instance.values[windSlots[0]] : wind[0])) *
    step2;
  numbers[STEP_NUMBER.AY] =
    (solve[SPRING_SOLVE.GRAVITY_Y] +
      (windSlots[1] >= 0 ? instance.values[windSlots[1]] : wind[1])) *
    step2;
  numbers[STEP_NUMBER.AZ] =
    (solve[SPRING_SOLVE.GRAVITY_Z] +
      (windSlots[2] >= 0 ? instance.values[windSlots[2]] : wind[2])) *
    step2;
  let steps = 0;
  while (state[SPRING_STATE.ACCUMULATOR] > step - STEP_EPSILON) {
    steps++;
    // The step's time in this frame's: 0 last frame's, 1 this one's
    const u = advance > 0 ? (steps * step - before) / advance : 1;
    numbers[STEP_NUMBER.POSE_SHARE] = u > 1 ? 1 : u > 0 ? u : 0;
    const hits = stepPoints(state, solve, count, true);
    if (hits > modifier.values[MODIFIER_VALUE.SPRING_HITS]) {
      modifier.values[MODIFIER_VALUE.SPRING_HITS] = hits;
    }
    state[SPRING_STATE.ACCUMULATOR] -= step;
  }
  if (state[SPRING_STATE.ACCUMULATOR] < 0) state[SPRING_STATE.ACCUMULATOR] = 0;
  modifier.values[MODIFIER_VALUE.SPRING_STEPS] = steps;
};

/**
 * A `SPRING_CHAIN` for the frame (see the header): its fixed steps, the shown points (the last step
 * advanced by the remainder), its path turned onto them within its limits, at its weight × its
 * layer's applied weight (0: its state cleared).
 * @internal
 */
export const applySpringChain = (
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
  values[MODIFIER_VALUE.SPRING_STEPS] = 0;
  values[MODIFIER_VALUE.SPRING_OFFSET] = 0;
  values[MODIFIER_VALUE.SPRING_HITS] = 0;
  values[MODIFIER_VALUE.SPRING_RESET] = 0;
  if (!(values[MODIFIER_VALUE.WEIGHT] > 0)) {
    values[MODIFIER_VALUE.WEIGHT] = 0;
    state.fill(0);
    return;
  }
  const { pose, rig } = data;
  const count = bones.length + 1;
  writeVisualFrame(data);
  writeChainMesh(pose, rig.parents, chain, mesh);
  writePosePoints(mesh, bones, solve);
  const colliders = solve[SPRING_SOLVE.COLLIDERS];
  if (colliders > 0) writeColliderEnds(mesh, solve);

  // A teleport: the first point moved too far for the frame
  if (state[SPRING_STATE.HAS_STATE]) {
    const o = SPRING_STATE.POINTS + SPRING_POINT.POSE_X;
    const dx = posePoints[0] - state[o];
    const dy = posePoints[1] - state[o + 1];
    const dz = posePoints[2] - state[o + 2];
    const reach = Math.min(TELEPORT, TELEPORT_SPEED * syncNumbers[SYNC_NUMBER.DT]);
    if (dx * dx + dy * dy + dz * dz > reach * reach) state[SPRING_STATE.HAS_STATE] = 0;
  }
  if (!state[SPRING_STATE.HAS_STATE]) {
    startAtRest(state, count);
    keepColliderEnds(state, count, colliders);
    values[MODIFIER_VALUE.SPRING_RESET] = 1;
  } else stepFrame(instance, modifier, state, count);

  // The shown points: the remainder's step, the pose this frame's, not kept (after a reset an
  // empty remainder: the pose); its pull the remainder's share of the stiffness
  const step = solve[SPRING_SOLVE.STEP];
  const remainder = state[SPRING_STATE.ACCUMULATOR];
  numbers[STEP_NUMBER.POSE_SHARE] = 1;
  numbers[STEP_NUMBER.SHARE] = remainder / step;
  writePull(solve, remainder / SHARE_STEP);
  // The most points a step of the frame pushed (a whole step's shown one moves nothing)
  const hits = stepPoints(state, solve, count, false);
  if (hits > values[MODIFIER_VALUE.SPRING_HITS]) values[MODIFIER_VALUE.SPRING_HITS] = hits;
  for (let i = 0; i < count; i++) {
    const o = SPRING_STATE.POINTS + i * POINT_FLOATS + SPRING_POINT.POSE_X;
    for (let c = 0; c < 3; c++) state[o + c] = posePoints[i * 3 + c];
  }
  keepColliderEnds(state, count, colliders);
  const t = (count - 1) * 3;
  const ox = next[t] - posePoints[t];
  const oy = next[t + 1] - posePoints[t + 1];
  const oz = next[t + 2] - posePoints[t + 2];
  values[MODIFIER_VALUE.SPRING_OFFSET] = Math.sqrt(ox * ox + oy * oy + oz * oz);

  // Into the rig's space, the path turned onto them
  const v = visualInverse;
  for (let i = 0; i < count; i++) {
    const x = next[i * 3];
    const y = next[i * 3 + 1];
    const z = next[i * 3 + 2];
    wanted[i * 3] = v[0] * x + v[3] * y + v[6] * z + v[9];
    wanted[i * 3 + 1] = v[1] * x + v[4] * y + v[7] * z + v[10];
    wanted[i * 3 + 2] = v[2] * x + v[5] * y + v[8] * z + v[11];
  }
  const isBlended = values[MODIFIER_VALUE.WEIGHT] < 1;
  if (isBlended) keepRotations(pose, bones);
  alignChainToPoints(
    pose,
    rig.parents,
    rig.restTRS,
    mesh,
    bones,
    modifier.limits!,
    wanted,
    solve,
    SPRING_SOLVE.TIP_X
  );
  if (isBlended) blendRotations(pose, bones, values);
};
