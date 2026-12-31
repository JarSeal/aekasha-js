// `SPRING_CHAIN`'s debug draw (p405 Phase 1, p400 D15), which `drawModifierDebug` calls for its type:
// the chain as shown (its bones to its tip), the pose's chain (where the clip put it this frame),
// the simulated points (its last kept step's, a small cross each but the first: with a joint at
// its limit the bones hold back from them), the colliders where they stop the points (at their
// radius + the chain's: a sphere's three circles, a capsule's two rings, four sides and its caps)
// and the tip's offset from the pose's (the miss). All but the shown chain are the modifier's
// `state` (the world): nothing of them while it has none (at weight 0). Nothing allocates.
import type { LineWriter } from '../../lines/LineWriter';
import type { AnimationData } from '../AnimationTypes';
import type { AnimModifierInstance } from '../graph/AnimGraphSeam';
import {
  COLLIDER_END_FLOATS,
  COLLIDER_FLOATS,
  getSpringCollidersAt,
  POINT_FLOATS,
  SPRING_COLLIDER,
  SPRING_POINT,
  SPRING_SOLVE,
  SPRING_STATE,
} from '../graph/SpringChain';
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

const { CROSS, ARC_SEGMENTS } = DRAW_SIZE;
/** A simulated point's cross, a share of a target's */
const POINT_CROSS = CROSS * 0.3;
/** A capsule shorter than this (metres, squared) is a sphere */
const MIN_AXIS = 1e-12;

/** A circle's centre, its two axes (unit, across each other) and its radius, in the world */
const circle = new Float64Array(10);
const C = { X: 0, U: 3, V: 6, R: 9 } as const;

/**
 * The circle's point at `angle` (radians) in the drawing's space into `p` at `o` (the jiggle's draw
 * too).
 * @internal
 */
export const writeCirclePoint = (space: ModifierDebugSpace, angle: number, o: number) => {
  const c = Math.cos(angle) * circle[C.R];
  const s = Math.sin(angle) * circle[C.R];
  transform(
    space.worldToSpace,
    circle[C.X] + circle[C.U] * c + circle[C.V] * s,
    circle[C.X + 1] + circle[C.U + 1] * c + circle[C.V + 1] * s,
    circle[C.X + 2] + circle[C.U + 2] * c + circle[C.V + 2] * s,
    o
  );
};

/**
 * The circle from `from` to `to` (radians) in `segments` segments (`p` 0 to 5 its scratch).
 * @internal
 */
export const writeArc = (
  writer: LineWriter,
  space: ModifierDebugSpace,
  from: number,
  to: number,
  segments: number
) => {
  writeCirclePoint(space, from, 0);
  for (let s = 1; s <= segments; s++) {
    writeCirclePoint(space, from + ((to - from) * s) / segments, 3);
    segment(writer, 0, 3);
    p[0] = p[3];
    p[1] = p[4];
    p[2] = p[5];
  }
};

/**
 * The circle's centre and axes: from the state at `o` (its centre), `u` and `v` by component.
 * @internal
 */
export const setCircle = (
  state: Float64Array,
  o: number,
  radius: number,
  ux: number,
  uy: number,
  uz: number,
  vx: number,
  vy: number,
  vz: number
) => {
  circle[C.X] = state[o];
  circle[C.X + 1] = state[o + 1];
  circle[C.X + 2] = state[o + 2];
  circle[C.U] = ux;
  circle[C.U + 1] = uy;
  circle[C.U + 2] = uz;
  circle[C.V] = vx;
  circle[C.V + 1] = vy;
  circle[C.V + 2] = vz;
  circle[C.R] = radius;
};

/** A collider at `o` in the state (its two ends) with its radius: a sphere's three circles, or a
 * capsule's rings at its ends, its four sides and a half circle each way over each end */
const writeCollider = (
  writer: LineWriter,
  space: ModifierDebugSpace,
  state: Float64Array,
  o: number,
  radius: number
) => {
  const ax = state[o + 3] - state[o];
  const ay = state[o + 4] - state[o + 1];
  const az = state[o + 5] - state[o + 2];
  const a2 = ax * ax + ay * ay + az * az;
  if (a2 < MIN_AXIS) {
    setCircle(state, o, radius, 1, 0, 0, 0, 1, 0);
    writeArc(writer, space, 0, 2 * Math.PI, ARC_SEGMENTS);
    setCircle(state, o, radius, 0, 1, 0, 0, 0, 1);
    writeArc(writer, space, 0, 2 * Math.PI, ARC_SEGMENTS);
    setCircle(state, o, radius, 1, 0, 0, 0, 0, 1);
    writeArc(writer, space, 0, 2 * Math.PI, ARC_SEGMENTS);
    return;
  }
  const length = Math.sqrt(a2);
  const nx = ax / length;
  const ny = ay / length;
  const nz = az / length;
  // u across the axis (from x, or from y when the axis is near x), v across both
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
  const half = ARC_SEGMENTS / 2;
  for (let end = 0; end < 2; end++) {
    const e = o + end * 3;
    // Outward: back along the axis at the start, on along it at the end
    const out = end === 0 ? -1 : 1;
    setCircle(state, e, radius, ux, uy, uz, vx, vy, vz);
    writeArc(writer, space, 0, 2 * Math.PI, ARC_SEGMENTS);
    setCircle(state, e, radius, ux, uy, uz, nx * out, ny * out, nz * out);
    writeArc(writer, space, 0, Math.PI, half);
    setCircle(state, e, radius, vx, vy, vz, nx * out, ny * out, nz * out);
    writeArc(writer, space, 0, Math.PI, half);
  }
  // The sides: from each ring's quarter to the other's
  for (let k = 0; k < 4; k++) {
    const angle = (k * Math.PI) / 2;
    setCircle(state, o, radius, ux, uy, uz, vx, vy, vz);
    writeCirclePoint(space, angle, 6);
    setCircle(state, o + 3, radius, ux, uy, uz, vx, vy, vz);
    writeCirclePoint(space, angle, 9);
    segment(writer, 6, 9);
  }
};

/**
 * Appends a `SPRING_CHAIN`'s draw (the file comment) to the writers, in the drawing's space that
 * `setDrawSpace` set.
 * @internal
 */
export const drawSpringChain = (
  writers: ModifierDebugWriters,
  data: AnimationData,
  modifier: AnimModifierInstance,
  space: ModifierDebugSpace
) => {
  const { bones } = modifier;
  const solve = modifier.solve!;
  const state = modifier.state!;
  const count = bones.length;
  if (!count) return;
  // The chain as shown: each bone to the next, the end to its tip
  bonePoint(data, bones[0], 0);
  for (let i = 1; i < count; i++) {
    bonePoint(data, bones[i], 3);
    segment(writers.chain, 0, 3);
    p[0] = p[3];
    p[1] = p[4];
    p[2] = p[5];
  }
  const m = data.worldMatrices;
  const o = bones[count - 1] * 16;
  const tx = solve[SPRING_SOLVE.TIP_X];
  const ty = solve[SPRING_SOLVE.TIP_Y];
  const tz = solve[SPRING_SOLVE.TIP_Z];
  transform(
    rigToSpace,
    m[o] * tx + m[o + 4] * ty + m[o + 8] * tz + m[o + 12],
    m[o + 1] * tx + m[o + 5] * ty + m[o + 9] * tz + m[o + 13],
    m[o + 2] * tx + m[o + 6] * ty + m[o + 10] * tz + m[o + 14],
    3
  );
  segment(writers.chain, 0, 3);
  // The shown tip kept at 9 for the miss
  p[9] = p[3];
  p[10] = p[4];
  p[11] = p[5];
  if (!(state[SPRING_STATE.HAS_STATE] > 0)) return;

  // The pose's chain and the simulated points (the world)
  const w = space.worldToSpace;
  for (let i = 0; i <= count; i++) {
    const s = SPRING_STATE.POINTS + i * POINT_FLOATS;
    transform(
      w,
      state[s + SPRING_POINT.POSE_X],
      state[s + SPRING_POINT.POSE_X + 1],
      state[s + SPRING_POINT.POSE_X + 2],
      3
    );
    if (i > 0) {
      segment(writers.pole, 0, 3);
      transform(
        w,
        state[s + SPRING_POINT.X],
        state[s + SPRING_POINT.X + 1],
        state[s + SPRING_POINT.X + 2],
        6
      );
      writeCross(writers.target, 6, POINT_CROSS);
    }
    p[0] = p[3];
    p[1] = p[4];
    p[2] = p[5];
  }
  // The tip's offset: from the pose's (at 0 now) to the shown one
  writeMiss(writers.miss, 0, 9);

  // The colliders, where they stop the points
  const colliders = solve[SPRING_SOLVE.COLLIDERS];
  const at = getSpringCollidersAt(count);
  for (let c = 0; c < colliders; c++) {
    const radius =
      solve[SPRING_SOLVE.COLLIDER + c * COLLIDER_FLOATS + SPRING_COLLIDER.RADIUS] +
      solve[SPRING_SOLVE.RADIUS];
    writeCollider(writers.limit, space, state, at + c * COLLIDER_END_FLOATS, radius);
  }
};
