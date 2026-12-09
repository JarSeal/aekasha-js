// The presentation clock (p380 D4, p382 Phase 2 step 4): how far the poses shown this frame
// advanced, so what's drawn with them (animation) moves on the same time as the bodies it rides
// on. `physics()` sets its source (its render interpolation's clock: a frame's advance doesn't
// depend on the frame rate, so a verify run's still frame doesn't either); without one, or while
// the source has none, readers use the frame's delta. Set like the mesh physics handler: the
// kernel imports nothing of the feature.
import type { ECSWorld } from '../ecs/ECS';

/**
 * How far the poses `world` shows advanced this frame, in seconds, or null when the source has
 * none this frame (the frame's delta is used then).
 * @internal
 */
export type PresentationClockSource = (world: ECSWorld) => number | null;

let source: PresentationClockSource | null = null;

/**
 * Sets the presentation clock's source (`physics()`' install), or null for the frame's delta.
 * @internal
 */
export const setPresentationClockSource = (clock: PresentationClockSource | null) => {
  source = clock;
};

/**
 * How far the poses `world` shows advanced this frame, in seconds: the source's, else
 * `frameDelta`. Read in `APP_RENDER_SYNC` after `POSE_PRODUCERS` (the source's frame is done).
 * @internal
 * @param frameDelta the system's delta (the app loop's, in seconds)
 */
export const getPresentationAdvance = (world: ECSWorld, frameDelta: number) =>
  source?.(world) ?? frameDelta;

// p382 Phase 4
/**
 * The step clock `world`'s poses are shown at this frame, in fixed steps (a snapshot stamped `n`
 * describes the world after `n` steps), or null when the source has none.
 * @internal
 */
export type PresentationStepSource = (world: ECSWorld) => number | null;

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
 * The step clock `world`'s bodies are shown at this frame, in fixed steps, fractional between two
 * snapshots: what a pose kept per step blends to so it stays on the bodies. NaN without a source,
 * or while it has none (physics not stepping). Read in `APP_RENDER_SYNC` after `POSE_PRODUCERS`.
 * @internal
 */
export const getPresentationStep = (world: ECSWorld) => stepSource?.(world) ?? NaN;
