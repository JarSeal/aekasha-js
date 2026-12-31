// A jiggle's spring (p405 Phase 2): two points, the root (a bone's origin, an item's pivot) and the
// tip (the point whose lag turns it), simulated in the world at a fixed rate, lagging their places
// in the pose. Shared by the graph's `JIGGLE` modifier (`graph/Jiggle.ts`) and `attachToBone`'s
// `jiggle` (`BoneSockets.ts`), so it imports nothing: the socket writer takes it without the
// graph's code. Its settings and state are the callers' `Float64Array`s (`JIGGLE_SOLVE`,
// `JIGGLE_STATE`).
import type { CompiledJiggle } from './graph/JiggleCompile';

/**
 * A jiggle's settings (its `solve`): its stiffness and damping (shares of a 1/60 s step), its step
 * (seconds), its largest offset (metres in the world) and turn (radians), its tip (in the bone's or
 * the item's frame, rig units for a bone) and an item's pivot (in its frame; a bone's is its
 * origin).
 * @internal
 */
export const JIGGLE_SOLVE = {
  STIFFNESS: 0,
  DAMPING: 1,
  STEP: 2,
  MAX_OFFSET: 3,
  MAX_ANGLE: 4,
  TIP_X: 5,
  TIP_Y: 6,
  TIP_Z: 7,
  PIVOT_X: 8,
  PIVOT_Y: 9,
  PIVOT_Z: 10,
} as const;

/**
 * Doubles a jiggle's `solve` has.
 * @internal
 */
export const JIGGLE_SOLVE_FLOATS = 11;

/**
 * A jiggle's state: whether it has one (0: the next frame starts from the pose, at rest), the time
 * the fixed steps haven't taken yet (seconds), the shown root's distance from the pose's (metres in
 * the world) and the shown direction's angle from the pose's (radians) as the last frame left them,
 * then from `POINTS` `JIGGLE_POINT_FLOATS` a point (the root, then the tip): its place, its last
 * step's place and the pose's place last frame (the world).
 * @internal
 */
export const JIGGLE_STATE = {
  HAS_STATE: 0,
  ACCUMULATOR: 1,
  OFFSET: 2,
  ANGLE: 3,
  POINTS: 4,
} as const;

/**
 * A point's slots in a jiggle's state (from `JIGGLE_STATE.POINTS + i × JIGGLE_POINT_FLOATS`, the
 * root 0, the tip 1).
 * @internal
 */
export const JIGGLE_POINT = { X: 0, PREV_X: 3, POSE_X: 6 } as const;

/**
 * Doubles a point has in a jiggle's state.
 * @internal
 */
export const JIGGLE_POINT_FLOATS = 9;

/**
 * Doubles a jiggle's state has.
 * @internal
 */
export const JIGGLE_STATE_FLOATS = JIGGLE_STATE.POINTS + 2 * JIGGLE_POINT_FLOATS;

/**
 * A jiggle's compiled spring into its `solve` (the tip and the pivot left as they are).
 * @internal
 */
export const writeJiggleSolve = (jiggle: CompiledJiggle, solve: Float64Array) => {
  solve[JIGGLE_SOLVE.STIFFNESS] = jiggle.stiffness;
  solve[JIGGLE_SOLVE.DAMPING] = jiggle.damping;
  solve[JIGGLE_SOLVE.STEP] = jiggle.step;
  solve[JIGGLE_SOLVE.MAX_OFFSET] = jiggle.maxOffset;
  solve[JIGGLE_SOLVE.MAX_ANGLE] = jiggle.maxAngle;
};
