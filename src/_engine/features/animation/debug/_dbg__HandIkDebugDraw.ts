// `HAND_IK`'s debug draw (p404 Phase 1, p400 D15), which `drawModifierDebug` calls for its type: the
// arm, its pole (`TWO_BONE_IK`'s), the tip as the frame left it (a small cross; the hand's origin
// without a tip), the target (a cross, and while the rotation is matched the frame the tip takes),
// where the pose had the tip (a small cross and a line to the tip now: how far the hand moved) and
// the miss (from the tip to the target). The tip before and the target are the modifier's `state`
// (`HAND_STATE`, the rig's space): only the arm, the pole and the target when it didn't run (its
// weight 0, the target unset). A hand on a wall (p404 Phase 4) draws its three rays (to their hits,
// a cross at each, or to their reach), the wall's plane as last eased (a square at the shoulder's
// foot on it: the foot's colour while the hand is on it, the floor's otherwise) and its target
// from its state. Nothing allocates.
import type { AnimationData } from '../AnimationTypes';
import type { AnimGraphInstance, AnimModifierInstance } from '../graph/AnimGraphSeam';
import { HAND_STATE, HAND_WALL_RAYS, HAND_WALL_STATE } from '../graph/HandIk';
import { HAND_SOLVE } from '../graph/IkModifiers';
import { TWO_BONE } from '../graph/PoseIK';
import { multiplyQuat } from '../graph/PoseMath';
import type { ModifierDebugWriters } from './_dbg__ModifierDebugDraw';
import {
  DRAW_SIZE,
  rigToSpace,
  segment,
  targetPoint,
  transform,
  writeBones,
  writeCross,
  writeFrameAxes,
  writeMiss,
  writeTwoBonePole,
  type ModifierDebugSpace,
} from './_dbg__ModifierDebugShapes';

const { CROSS } = DRAW_SIZE;
/** Half the wall's square's side (m in the world) */
const WALL_HALF = 0.15;
/** The tip's rotation the target gives it: the hand's goal × the tip's */
const tipRotation = new Float64Array(4);

/** The tip on the hand as the frame left it (the hand's matrix × the tip's position, the rig's
 * space) in the drawing's space into `p` at `o` */
const tipPoint = (data: AnimationData, hand: number, solve: Float64Array, o: number) => {
  const w = data.worldMatrices;
  const b = hand * 16;
  const x = solve[HAND_SOLVE.TIP_X];
  const y = solve[HAND_SOLVE.TIP_Y];
  const z = solve[HAND_SOLVE.TIP_Z];
  transform(
    rigToSpace,
    w[b] * x + w[b + 4] * y + w[b + 8] * z + w[b + 12],
    w[b + 1] * x + w[b + 5] * y + w[b + 9] * z + w[b + 13],
    w[b + 2] * x + w[b + 6] * y + w[b + 10] * z + w[b + 14],
    o
  );
};

/** A wall hand's rays, their hits and the wall's plane (`writers.floor`, `writers.foot`) */
const drawWall = (
  writers: ModifierDebugWriters,
  modifier: AnimModifierInstance,
  space: ModifierDebugSpace
) => {
  const casts = modifier.casts!;
  const m = space.worldToSpace;
  for (let r = 0; r < HAND_WALL_RAYS; r++) {
    const cast = casts[r];
    if (cast.pointCount === 0) continue;
    const { points, direction: d } = cast;
    const back = cast.castUp;
    transform(m, points[0] - d.x * back, points[1] - d.y * back, points[2] - d.z * back, 0);
    if (cast.isHit) {
      transform(m, cast.point.x, cast.point.y, cast.point.z, 3);
      writeCross(writers.floor, 3, CROSS * 0.4);
    } else {
      const reach = cast.castDown;
      transform(m, points[0] + d.x * reach, points[1] + d.y * reach, points[2] + d.z * reach, 3);
    }
    segment(writers.floor, 0, 3);
  }
  const state = modifier.state!;
  const W = HAND_WALL_STATE;
  if (state[W.HAS] !== 1) return;
  // The square's axes on the plane: the wall's up, and across it
  const nx = state[W.NX];
  const ny = state[W.NY];
  const nz = state[W.NZ];
  let ux = -ny * nx;
  let uy = 1 - ny * ny;
  let uz = -ny * nz;
  const length = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1;
  ux /= length;
  uy /= length;
  uz /= length;
  const ax = ny * uz - nz * uy;
  const ay = nz * ux - nx * uz;
  const az = nx * uy - ny * ux;
  const writer = state[W.CONTACT] === 1 ? writers.foot : writers.floor;
  for (let c = 0; c < 4; c++) {
    const su = c === 0 || c === 3 ? -WALL_HALF : WALL_HALF;
    const sa = c < 2 ? -WALL_HALF : WALL_HALF;
    const o = c * 3;
    transform(
      m,
      state[W.X] + ux * su + ax * sa,
      state[W.Y] + uy * su + ay * sa,
      state[W.Z] + uz * su + az * sa,
      o
    );
  }
  for (let c = 0; c < 4; c++) segment(writer, c * 3, ((c + 1) % 4) * 3);
};

/** A wall hand's target from its state into `p` at 3: false without a plane */
const wallTargetPoint = (modifier: AnimModifierInstance) => {
  const state = modifier.state!;
  if (state[HAND_WALL_STATE.HAS] !== 1) return false;
  transform(
    rigToSpace,
    state[HAND_WALL_STATE.TARGET_X],
    state[HAND_WALL_STATE.TARGET_Y],
    state[HAND_WALL_STATE.TARGET_Z],
    3
  );
  return true;
};

/**
 * Appends a `HAND_IK`'s draw (the file comment) to the writers, in the drawing's space that
 * `setDrawSpace` set.
 * @internal
 */
export const drawHandIk = (
  writers: ModifierDebugWriters,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  space: ModifierDebugSpace
) => {
  const { bones } = modifier;
  const compiled = modifier.modifier;
  const solve = modifier.solve!;
  const state = modifier.state!;
  writeBones(writers.chain, data, bones);
  writeTwoBonePole(writers.pole, data, instance, modifier, space);
  if (compiled.wall) {
    drawWall(writers, modifier, space);
    if (!wallTargetPoint(modifier)) return;
  } else if (!targetPoint(space, instance, compiled.target, 3)) return;
  writeCross(writers.target, 3, CROSS);
  if (!(state[HAND_STATE.HAS_RUN] > 0)) return;
  if (compiled.matchRotation) {
    multiplyQuat(solve, TWO_BONE.END_QX, solve, HAND_SOLVE.TIP_QX, tipRotation, 0);
    writeFrameAxes(writers.target, tipRotation, 0);
  }
  tipPoint(data, bones[2], solve, 0);
  writeCross(writers.chain, 0, CROSS * 0.4);
  // Where the pose had the tip, and the hand's move from it
  transform(
    rigToSpace,
    state[HAND_STATE.BEFORE_X],
    state[HAND_STATE.BEFORE_Y],
    state[HAND_STATE.BEFORE_Z],
    6
  );
  writeCross(writers.turn, 6, CROSS * 0.4);
  segment(writers.turn, 0, 6);
  writeMiss(writers.miss, 0, 3);
};
