// `HAND_IK`'s debug draw (p404 Phase 1, p400 D15), which `drawModifierDebug` calls for its type: the
// arm, its pole (`TWO_BONE_IK`'s), the tip as the frame left it (a small cross; the hand's origin
// without a tip), the target (a cross, and while the rotation is matched the frame the tip takes),
// where the pose had the tip (a small cross and a line to the tip now: how far the hand moved) and
// the miss (from the tip to the target). The tip before and the target are the modifier's `state`
// (`HAND_STATE`, the rig's space): only the arm, the pole and the target when it didn't run (its
// weight 0, the target unset). Nothing allocates.
import type { AnimationData } from '../AnimationTypes';
import type { AnimGraphInstance, AnimModifierInstance } from '../graph/AnimGraphSeam';
import { HAND_STATE } from '../graph/HandIk';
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
  if (!targetPoint(space, instance, compiled.target, 3)) return;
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
