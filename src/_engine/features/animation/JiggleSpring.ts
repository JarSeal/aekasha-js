// A jiggle's spring (p405 Phase 2): two points, the root (a bone's origin, an item's pivot) and the
// tip (the point whose lag turns it), simulated in the world at a fixed rate, lagging their places
// in the pose. Shared by the graph's `JIGGLE` modifier (`graph/Jiggle.ts`) and `attachToBone`'s
// `jiggle` (`BoneSockets.ts`), so it imports nothing: the socket writer takes it without the
// graph's code. Its settings and state are the callers' `Float64Array`s (`JIGGLE_SOLVE`,
// `JIGGLE_STATE`); a frame's pose, time and results go through the module's arrays (`jigglePose`,
// `jiggleIO`, `jiggleShown`), so no double crosses a call.
// - The clock (`SPRING_CLOCK`, `SpringChain.ts`' too): the frame's time (at most `MAX_ADVANCE`)
//   into an accumulator, a fixed step per `step` of it, the pose at each step's time lerped between
//   last frame's and this one's; the shown points the last step advanced by the remainder in a step
//   not kept (the spring at the frame's time at any rate). A teleport (the root over min(1 m, 25 m/s
//   × dt) in a frame) or no state starts afresh from the pose, at rest.
// - A step: a spring on each point toward its place (verlet: its velocity × the damping's keep,
//   `(1 − damping)^(step × 60)`, plus its distance from its place × `stiffness × (step × 60)²`, an
//   acceleration: the same swing at any rate, about 9.5 × √stiffness Hz, the damping its own); the
//   root's place the pose's, kept within `maxOffset` of it; the tip's the root + the pose's segment,
//   then put at the segment's length from the root and within `maxAngle` of its direction. Not
//   `SPRING_CHAIN`'s pull of the position: that damps as it pulls (p405 Phase 2's measure: at 0.2
//   it overshot a third and was still in 0.23 s) and its swing changes with the rate.
import type { CompiledJiggle } from './graph/JiggleCompile';

/**
 * A jiggle's settings (its `solve`): its stiffness and damping (a 1/60 s step's), its step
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
 * The springs' clock (a jiggle's and a `SPRING_CHAIN`'s): a first point moving farther in a frame
 * (`TELEPORT`, metres) or faster (`TELEPORT_SPEED`, m/s) teleported, starting afresh from the pose;
 * the most of a frame's time stepped through (`MAX_ADVANCE`, seconds: a hitch's or an animation
 * LOD's held frames, the rest dropped); the step the stiffness and damping are given for
 * (`SHARE_STEP`, seconds); a step's time short of a whole one by less than `STEP_EPSILON` (seconds)
 * a whole one (the accumulator's rounding); the largest pull a step (`MAX_PULL`: the spring's
 * acceleration × the step's time², its swing then at most a quarter turn a step: past 4 it grows).
 * @internal
 */
export const SPRING_CLOCK = {
  TELEPORT: 1,
  TELEPORT_SPEED: 25,
  MAX_ADVANCE: 0.25,
  SHARE_STEP: 1 / 60,
  STEP_EPSILON: 1e-9,
  MAX_PULL: 2,
} as const;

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

// --- The frame ---

/**
 * `jiggleIO`'s slots: the frame's time in (seconds: the instance's advance), the fixed steps it
 * took out and whether it started afresh (1) out.
 * @internal
 */
export const JIGGLE_IO = { DT: 0, STEPS: 1, RESET: 2 } as const;

/**
 * A frame's time in and its steps out (`JIGGLE_IO`).
 * @internal
 */
export const jiggleIO = new Float64Array(3);

/**
 * This frame's pose's root and tip in the world, in (x, y, z each).
 * @internal
 */
export const jigglePose = new Float64Array(6);

/**
 * The shown root and tip in the world, out (x, y, z each).
 * @internal
 */
export const jiggleShown = new Float64Array(6);

const { MAX_PULL } = SPRING_CLOCK;
/** A vector shorter than this (metres, squared) has no direction */
const EPSILON = 1e-18;

/** A step's pose: lerped from last frame's to this one's at its time */
const stepPose = new Float64Array(6);

/** The doubles a step reads (none crosses a call): the pose's share of this frame's (0 last
 * frame's, 1 this one's), the share of a whole step its velocity moves, the velocity's keep, the
 * spring's pull (an acceleration × the step's time²), the largest turn's cosine and sine */
const STEP_NUMBER = { POSE_SHARE: 0, SHARE: 1, KEEP: 2, PULL: 3, COS: 4, SIN: 5 } as const;
const numbers = new Float64Array(6);

/** The spring's pull over `seconds` (an acceleration's: × the time²), at most `MAX_PULL` */
const writePull = (solve: Float64Array, seconds: number) => {
  const shares = seconds / SPRING_CLOCK.SHARE_STEP;
  const pull = solve[JIGGLE_SOLVE.STIFFNESS] * shares * shares;
  numbers[STEP_NUMBER.PULL] = pull > MAX_PULL ? MAX_PULL : pull;
};

/** The state's points all at the pose's, at rest, its accumulator empty */
const startAtRest = (state: Float64Array) => {
  for (let i = 0; i < 2; i++) {
    const o = JIGGLE_STATE.POINTS + i * JIGGLE_POINT_FLOATS;
    for (let c = 0; c < 3; c++) {
      const value = jigglePose[i * 3 + c];
      state[o + JIGGLE_POINT.X + c] = value;
      state[o + JIGGLE_POINT.PREV_X + c] = value;
      state[o + JIGGLE_POINT.POSE_X + c] = value;
    }
  }
  state[JIGGLE_STATE.ACCUMULATOR] = 0;
  state[JIGGLE_STATE.HAS_STATE] = 1;
};

/**
 * A step from the state's points into `jiggleShown` (`numbers`' shares, keep and pull; the pose at
 * its share of this frame's), kept into the state (`isKept`: its last place the place it was) or not
 * (the shown remainder's).
 */
const stepPoints = (state: Float64Array, solve: Float64Array, isKept: boolean) => {
  const u = numbers[STEP_NUMBER.POSE_SHARE];
  const move = numbers[STEP_NUMBER.KEEP] * numbers[STEP_NUMBER.SHARE];
  const pull = numbers[STEP_NUMBER.PULL];
  const root = JIGGLE_STATE.POINTS;
  const tip = root + JIGGLE_POINT_FLOATS;
  for (let k = 0; k < 6; k++) {
    const last = state[root + (k < 3 ? 0 : JIGGLE_POINT_FLOATS) + JIGGLE_POINT.POSE_X + (k % 3)];
    stepPose[k] = last + (jigglePose[k] - last) * u;
  }
  const out = jiggleShown;
  // The root: its move and its spring toward the pose's, within the largest offset
  for (let c = 0; c < 3; c++) {
    const x = state[root + JIGGLE_POINT.X + c];
    out[c] = x + (x - state[root + JIGGLE_POINT.PREV_X + c]) * move + (stepPose[c] - x) * pull;
  }
  const maxOffset = solve[JIGGLE_SOLVE.MAX_OFFSET];
  let ox = out[0] - stepPose[0];
  let oy = out[1] - stepPose[1];
  let oz = out[2] - stepPose[2];
  const o2 = ox * ox + oy * oy + oz * oz;
  if (o2 > maxOffset * maxOffset) {
    const k = o2 > EPSILON ? maxOffset / Math.sqrt(o2) : 0;
    ox *= k;
    oy *= k;
    oz *= k;
    out[0] = stepPose[0] + ox;
    out[1] = stepPose[1] + oy;
    out[2] = stepPose[2] + oz;
  }
  // The tip: toward the root + the pose's segment (from the root where it is now)
  const sx = stepPose[3] - stepPose[0];
  const sy = stepPose[4] - stepPose[1];
  const sz = stepPose[5] - stepPose[2];
  for (let c = 0; c < 3; c++) {
    const x = state[tip + JIGGLE_POINT.X + c];
    const s = c === 0 ? sx : c === 1 ? sy : sz;
    const target = state[root + JIGGLE_POINT.X + c] + s;
    out[3 + c] = x + (x - state[tip + JIGGLE_POINT.PREV_X + c]) * move + (target - x) * pull;
  }
  // At the segment's length from the root, within the largest turn of its direction
  const s2 = sx * sx + sy * sy + sz * sz;
  let dx = out[3] - out[0];
  let dy = out[4] - out[1];
  let dz = out[5] - out[2];
  let d2 = dx * dx + dy * dy + dz * dz;
  if (s2 < EPSILON) {
    dx = 0;
    dy = 0;
    dz = 0;
  } else {
    const length = Math.sqrt(s2);
    if (d2 < EPSILON) {
      dx = sx;
      dy = sy;
      dz = sz;
      d2 = s2;
    }
    const k = 1 / Math.sqrt(d2);
    dx *= k;
    dy *= k;
    dz *= k;
    const ux = sx / length;
    const uy = sy / length;
    const uz = sz / length;
    const cos = dx * ux + dy * uy + dz * uz;
    if (cos < numbers[STEP_NUMBER.COS]) {
      // Turned back onto the cone's edge, in their plane (opposite: across the segment from x or y)
      let wx = dx - ux * cos;
      let wy = dy - uy * cos;
      let wz = dz - uz * cos;
      let w2 = wx * wx + wy * wy + wz * wz;
      if (w2 < EPSILON) {
        const isX = ux * ux < 0.5;
        wx = isX ? 0 : -uz;
        wy = isX ? uz : 0;
        wz = isX ? -uy : ux;
        w2 = wx * wx + wy * wy + wz * wz;
      }
      const w = 1 / Math.sqrt(w2);
      const c = numbers[STEP_NUMBER.COS];
      const s = numbers[STEP_NUMBER.SIN] * w;
      dx = ux * c + wx * s;
      dy = uy * c + wy * s;
      dz = uz * c + wz * s;
    }
    dx *= length;
    dy *= length;
    dz *= length;
  }
  out[3] = out[0] + dx;
  out[4] = out[1] + dy;
  out[5] = out[2] + dz;
  if (!isKept) return;
  for (let i = 0; i < 2; i++) {
    const o = root + i * JIGGLE_POINT_FLOATS;
    for (let c = 0; c < 3; c++) {
      state[o + JIGGLE_POINT.PREV_X + c] = state[o + JIGGLE_POINT.X + c];
      state[o + JIGGLE_POINT.X + c] = out[i * 3 + c];
    }
  }
};

/** The fixed steps this frame's time takes (their count into `jiggleIO`), the pose lerped to each
 * step's time; the accumulator left with the remainder */
const stepFrame = (state: Float64Array, solve: Float64Array) => {
  const step = solve[JIGGLE_SOLVE.STEP];
  const dt = jiggleIO[JIGGLE_IO.DT];
  const advance = dt > SPRING_CLOCK.MAX_ADVANCE ? SPRING_CLOCK.MAX_ADVANCE : dt > 0 ? dt : 0;
  const before = state[JIGGLE_STATE.ACCUMULATOR];
  state[JIGGLE_STATE.ACCUMULATOR] = before + advance;
  numbers[STEP_NUMBER.SHARE] = 1;
  writePull(solve, step);
  let steps = 0;
  while (state[JIGGLE_STATE.ACCUMULATOR] > step - SPRING_CLOCK.STEP_EPSILON) {
    steps++;
    // The step's time in this frame's: 0 last frame's, 1 this one's
    const u = advance > 0 ? (steps * step - before) / advance : 1;
    numbers[STEP_NUMBER.POSE_SHARE] = u > 1 ? 1 : u > 0 ? u : 0;
    stepPoints(state, solve, true);
    state[JIGGLE_STATE.ACCUMULATOR] -= step;
  }
  if (state[JIGGLE_STATE.ACCUMULATOR] < 0) state[JIGGLE_STATE.ACCUMULATOR] = 0;
  jiggleIO[JIGGLE_IO.STEPS] = steps;
};

/**
 * A jiggle's frame (see the header): `jigglePose` and `jiggleIO`'s time in, its fixed steps, the
 * shown points (the last step advanced by the remainder) into `jiggleShown`, its steps and whether
 * it started afresh into `jiggleIO`, the shown offset and angle into the state.
 * @internal
 */
export const updateJiggle = (state: Float64Array, solve: Float64Array) => {
  jiggleIO[JIGGLE_IO.STEPS] = 0;
  jiggleIO[JIGGLE_IO.RESET] = 0;
  const step = solve[JIGGLE_SOLVE.STEP];
  const keepShares = step / SPRING_CLOCK.SHARE_STEP;
  numbers[STEP_NUMBER.KEEP] = Math.pow(1 - solve[JIGGLE_SOLVE.DAMPING], keepShares);
  numbers[STEP_NUMBER.COS] = Math.cos(solve[JIGGLE_SOLVE.MAX_ANGLE]);
  numbers[STEP_NUMBER.SIN] = Math.sin(solve[JIGGLE_SOLVE.MAX_ANGLE]);
  // A teleport: the root's pose moved too far for the frame
  if (state[JIGGLE_STATE.HAS_STATE]) {
    const o = JIGGLE_STATE.POINTS + JIGGLE_POINT.POSE_X;
    const dx = jigglePose[0] - state[o];
    const dy = jigglePose[1] - state[o + 1];
    const dz = jigglePose[2] - state[o + 2];
    const reach = Math.min(
      SPRING_CLOCK.TELEPORT,
      SPRING_CLOCK.TELEPORT_SPEED * jiggleIO[JIGGLE_IO.DT]
    );
    // (A NaN, from a pose that was one, starts afresh too: it would never leave the state)
    if (!(dx * dx + dy * dy + dz * dz <= reach * reach)) state[JIGGLE_STATE.HAS_STATE] = 0;
  }
  if (!state[JIGGLE_STATE.HAS_STATE]) {
    startAtRest(state);
    jiggleIO[JIGGLE_IO.RESET] = 1;
  } else stepFrame(state, solve);
  // The shown points: the remainder's step, the pose this frame's, not kept (after a reset an
  // empty remainder: the pose)
  const remainder = state[JIGGLE_STATE.ACCUMULATOR];
  numbers[STEP_NUMBER.POSE_SHARE] = 1;
  numbers[STEP_NUMBER.SHARE] = remainder / step;
  writePull(solve, remainder);
  stepPoints(state, solve, false);
  for (let i = 0; i < 2; i++) {
    const o = JIGGLE_STATE.POINTS + i * JIGGLE_POINT_FLOATS + JIGGLE_POINT.POSE_X;
    for (let c = 0; c < 3; c++) state[o + c] = jigglePose[i * 3 + c];
  }
  // How far the shown is from the pose: the root's distance, the segment's angle
  const ox = jiggleShown[0] - jigglePose[0];
  const oy = jiggleShown[1] - jigglePose[1];
  const oz = jiggleShown[2] - jigglePose[2];
  state[JIGGLE_STATE.OFFSET] = Math.sqrt(ox * ox + oy * oy + oz * oz);
  const ax = jigglePose[3] - jigglePose[0];
  const ay = jigglePose[4] - jigglePose[1];
  const az = jigglePose[5] - jigglePose[2];
  const bx = jiggleShown[3] - jiggleShown[0];
  const by = jiggleShown[4] - jiggleShown[1];
  const bz = jiggleShown[5] - jiggleShown[2];
  const cx = ay * bz - az * by;
  const cy = az * bx - ax * bz;
  const cz = ax * by - ay * bx;
  state[JIGGLE_STATE.ANGLE] = Math.atan2(
    Math.sqrt(cx * cx + cy * cy + cz * cz),
    ax * bx + ay * by + az * bz
  );
};
