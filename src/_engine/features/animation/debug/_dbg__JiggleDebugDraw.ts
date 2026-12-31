// `JIGGLE`'s debug draw (p405 Phase 2), which `drawModifierDebug` calls for its type: the bone as
// shown (its origin to its tip), the pose's (where the clip put it this frame), the simulated root
// and tip (its last kept step's, a small cross each), the tip's offset from the pose's (the miss),
// the `maxAngle` cone about the pose's direction (a ring at its edge, four lines to it) and, with a
// `maxOffset`, its sphere about the pose's origin (three circles). All but the shown bone are the
// modifier's `state` (the world): nothing of them while it has none (at weight 0). Nothing
// allocates.
import type { AnimationData } from '../AnimationTypes';
import type { AnimModifierInstance } from '../graph/AnimGraphSeam';
import { JIGGLE_POINT, JIGGLE_POINT_FLOATS, JIGGLE_SOLVE, JIGGLE_STATE } from '../JiggleSpring';
import type { ModifierDebugWriters } from './_dbg__ModifierDebugDraw';
import {
  bonePoint,
  DRAW_SIZE,
  p,
  rigToSpace,
  segment,
  transform,
  writeCross,
  writeMiss,
  type ModifierDebugSpace,
} from './_dbg__ModifierDebugShapes';
import { setCircle, writeArc, writeCirclePoint } from './_dbg__SpringChainDebugDraw';

const { CROSS, ARC_SEGMENTS } = DRAW_SIZE;
/** A simulated point's cross, a share of a target's */
const POINT_CROSS = CROSS * 0.3;
/** Below this a segment (metres, squared) has no direction */
const NO_LENGTH = 1e-18;

const ROOT = JIGGLE_STATE.POINTS;
const TIP = ROOT + JIGGLE_POINT_FLOATS;

/** The cone's ring centre (the world) */
const centre = new Float64Array(3);

/** The point of the state at `o` (the world) in the drawing's space into `p` at `at` */
const statePoint = (space: ModifierDebugSpace, state: Float64Array, o: number, at: number) =>
  transform(space.worldToSpace, state[o], state[o + 1], state[o + 2], at);

/** The `maxAngle` cone about the pose's segment (the world, from the state): a ring at its edge at
 * the segment's length, four lines from the origin to it */
const writeCone = (
  writers: ModifierDebugWriters,
  space: ModifierDebugSpace,
  state: Float64Array,
  maxAngle: number
) => {
  const ax = state[TIP + JIGGLE_POINT.POSE_X] - state[ROOT + JIGGLE_POINT.POSE_X];
  const ay = state[TIP + JIGGLE_POINT.POSE_X + 1] - state[ROOT + JIGGLE_POINT.POSE_X + 1];
  const az = state[TIP + JIGGLE_POINT.POSE_X + 2] - state[ROOT + JIGGLE_POINT.POSE_X + 2];
  const a2 = ax * ax + ay * ay + az * az;
  if (a2 < NO_LENGTH) return;
  const length = Math.sqrt(a2);
  const nx = ax / length;
  const ny = ay / length;
  const nz = az / length;
  // u across the segment (from x, or from y when it's near x), v across both
  const isX = nx * nx < 0.5;
  let ux = isX ? 0 : -nz;
  let uy = isX ? nz : 0;
  let uz = isX ? -ny : nx;
  const ul = Math.sqrt(ux * ux + uy * uy + uz * uz);
  ux /= ul;
  uy /= ul;
  uz /= ul;
  const vx = ny * uz - nz * uy;
  const vy = nz * ux - nx * uz;
  const vz = nx * uy - ny * ux;
  const along = length * Math.cos(maxAngle);
  for (let c = 0; c < 3; c++) {
    const n = c === 0 ? nx : c === 1 ? ny : nz;
    centre[c] = state[ROOT + JIGGLE_POINT.POSE_X + c] + n * along;
  }
  setCircle(centre, 0, length * Math.sin(maxAngle), ux, uy, uz, vx, vy, vz);
  writeArc(writers.limit, space, 0, 2 * Math.PI, ARC_SEGMENTS);
  statePoint(space, state, ROOT + JIGGLE_POINT.POSE_X, 6);
  for (let k = 0; k < 4; k++) {
    writeCirclePoint(space, (k * Math.PI) / 2, 9);
    segment(writers.limit, 6, 9);
  }
};

/**
 * Appends a `JIGGLE`'s draw (the file comment) to the writers, in the drawing's space that
 * `setDrawSpace` set.
 * @internal
 */
export const drawJiggle = (
  writers: ModifierDebugWriters,
  data: AnimationData,
  modifier: AnimModifierInstance,
  space: ModifierDebugSpace
) => {
  const bone = modifier.bones[0];
  const solve = modifier.solve!;
  const state = modifier.state!;
  // The bone as shown: its origin to its tip
  bonePoint(data, bone, 0);
  const m = data.worldMatrices;
  const o = bone * 16;
  const tx = solve[JIGGLE_SOLVE.TIP_X];
  const ty = solve[JIGGLE_SOLVE.TIP_Y];
  const tz = solve[JIGGLE_SOLVE.TIP_Z];
  transform(
    rigToSpace,
    m[o] * tx + m[o + 4] * ty + m[o + 8] * tz + m[o + 12],
    m[o + 1] * tx + m[o + 5] * ty + m[o + 9] * tz + m[o + 13],
    m[o + 2] * tx + m[o + 6] * ty + m[o + 10] * tz + m[o + 14],
    3
  );
  segment(writers.chain, 0, 3);
  if (!(state[JIGGLE_STATE.HAS_STATE] > 0)) return;
  // The shown tip kept at 9 for the miss
  p[9] = p[3];
  p[10] = p[4];
  p[11] = p[5];
  // The pose's bone, and the tip's offset from its tip
  statePoint(space, state, ROOT + JIGGLE_POINT.POSE_X, 0);
  statePoint(space, state, TIP + JIGGLE_POINT.POSE_X, 3);
  segment(writers.pole, 0, 3);
  writeMiss(writers.miss, 3, 9);
  // The simulated points
  statePoint(space, state, ROOT + JIGGLE_POINT.X, 6);
  writeCross(writers.target, 6, POINT_CROSS);
  statePoint(space, state, TIP + JIGGLE_POINT.X, 6);
  writeCross(writers.target, 6, POINT_CROSS);
  // Its limits: the cone, and the origin's sphere
  writeCone(writers, space, state, solve[JIGGLE_SOLVE.MAX_ANGLE]);
  const maxOffset = solve[JIGGLE_SOLVE.MAX_OFFSET];
  if (maxOffset > 0) {
    const at = ROOT + JIGGLE_POINT.POSE_X;
    setCircle(state, at, maxOffset, 1, 0, 0, 0, 1, 0);
    writeArc(writers.limit, space, 0, 2 * Math.PI, ARC_SEGMENTS);
    setCircle(state, at, maxOffset, 0, 1, 0, 0, 0, 1);
    writeArc(writers.limit, space, 0, 2 * Math.PI, ARC_SEGMENTS);
    setCircle(state, at, maxOffset, 1, 0, 0, 0, 0, 1);
    writeArc(writers.limit, space, 0, 2 * Math.PI, ARC_SEGMENTS);
  }
};
