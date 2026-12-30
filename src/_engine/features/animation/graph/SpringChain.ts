// The `SPRING_CHAIN` pose modifier (p405 Phase 1): a line of bones that follows the motion, its
// points (the bones' origins and the tip) a verlet chain in the world at a fixed rate.
// - The attach (`createSpringChainParts`): `CHAIN_IK`'s path, limits and tip (`IkModifiers.ts`'
//   `createChainParts`), its default tip the end's first child's rest place, else the end's own
//   segment continued; the colliders' bones by role or name; the settings written once into the
//   modifier's `solve` (`SPRING_SOLVE`), the app's gravity × its scale among them; the state's size
//   (`SPRING_STATE`: per point its place, its last place and the pose's place last frame, per
//   collider its ends last frame).
// Nothing allocates a frame; no double crosses a call.
import { getConfig } from '../../../kernel/config/Config';
import type { AnimationRig } from '../AnimationTypes';
import type { BoneRoleMap } from './AnimGraphTypes';
import { createChainParts, findBone, type IkRigData } from './IkModifiers';
import { IK_SOLVE } from './PoseIK';
import type { CompiledAnimModifier } from './PoseModifierCompile';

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

/** The end's default tip in its own frame into `solve`'s `TIP_*`: its first child's rest place,
 * else its own rest offset from its parent taken into its frame (its segment continued); false
 * when that has no length */
const writeDefaultTip = (rig: AnimationRig, end: number, solve: Float64Array) => {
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
  solve[SPRING_SOLVE.TIP_X] = x;
  solve[SPRING_SOLVE.TIP_Y] = y;
  solve[SPRING_SOLVE.TIP_Z] = z;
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
  } else if (!writeDefaultTip(rig, end, solve)) {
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
  return { bones, colliderBones: Int16Array.from(colliderBones), solve, limits: limits!, state };
};
