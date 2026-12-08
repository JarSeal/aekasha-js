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
