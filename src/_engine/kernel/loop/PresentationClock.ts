// The presentation clock (p380 D4, p382 Phase 2 step 4): how far the poses shown this frame
// advanced, so what's drawn with them (animation) moves on the same time as the bodies it rides
// on. `physics()` sets its source (its render interpolation's clock: a frame's advance doesn't
// depend on the frame rate, so a verify run's still frame doesn't either); without one, or while
// the source has none, readers use the frame's delta. Set like the mesh physics handler: the
// kernel imports nothing of the feature. Read every frame, so its figures go through an out
// array, not a return value: a double a function V8 doesn't inline returns is boxed (p382 Phase
// 5's bench found these two).
import type { ECSWorld } from '../ecs/ECS';

/**
 * Writes how far the poses `world` shows advanced this frame, in seconds, into `out[0]`, or
 * returns false (nothing written) when the source has none this frame (the frame's delta is used
 * then).
 * @internal
 */
export type PresentationClockSource = (world: ECSWorld, out: Float64Array) => boolean;

let source: PresentationClockSource | null = null;

/**
 * Sets the presentation clock's source (`physics()`' install), or null for the frame's delta.
 * @internal
 */
export const setPresentationClockSource = (clock: PresentationClockSource | null) => {
  source = clock;
};

/**
 * Writes how far the poses `world` shows advanced this frame, in seconds, into `out[0]`: the
 * source's. Read in `APP_RENDER_SYNC` after `POSE_PRODUCERS` (the source's frame is done).
 * @internal
 * @returns false (nothing written) without a source or while it has none: the reader uses the
 * frame's delta
 */
export const readPresentationAdvance = (world: ECSWorld, out: Float64Array) =>
  source?.(world, out) ?? false;

// p382 Phase 4
/**
 * Writes the step clock `world`'s poses are shown at this frame, in fixed steps (a snapshot
 * stamped `n` describes the world after `n` steps), into `out[0]`, and a step's length in seconds
 * into `out[1]` when `out` has room, or returns false (nothing written) when the source has none.
 * @internal
 */
export type PresentationStepSource = (world: ECSWorld, out: Float64Array) => boolean;

let stepSource: PresentationStepSource | null = null;

/**
 * Sets the shown step clock's source (`physics()`' install: its render interpolation's clock), or
 * null for none.
 * @internal
 */
export const setPresentationStepSource = (clock: PresentationStepSource | null) => {
  stepSource = clock;
};

/**
 * Writes the step clock `world`'s bodies are shown at this frame, in fixed steps, fractional
 * between two snapshots, into `out[0]`: what a pose kept per step blends to so it stays on the
 * bodies. With room in `out`, a step's length in seconds into `out[1]` (a time from a step count).
 * Read in `APP_RENDER_SYNC` after `POSE_PRODUCERS`.
 * @internal
 * @returns false (nothing written) without a source, or while it has none (physics not stepping)
 */
export const readPresentationStep = (world: ECSWorld, out: Float64Array) =>
  stepSource?.(world, out) ?? false;
