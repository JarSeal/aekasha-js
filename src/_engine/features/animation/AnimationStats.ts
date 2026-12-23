// The animation figures (p382 Phase 5): how many instances each frame posed, left idle, held at an
// animation LOD's rate and advanced off screen without a pose (p388 D9, D10), and posed at the
// physics steps, and how long the frame's and the steps' evaluation took. The install's
// systems time the runtime's calls and fold the frame's counts; the evaluators (the lazy runtime)
// count into `animationFrameCounts`. Measured only while held (the profiler's Overview row, the
// feature's debug hook): unheld, the systems check one boolean and zero three counters a frame.
// A read gives the means since the last read, so the reader's rate is the window. Summed over the
// worlds: a frame counts once per world that has animated instances. Nothing allocates.
import { readStatsClock } from '../../utils/StatsClock';

/**
 * Where the evaluators count, in `animationFrameCounts`: an instance the frame posed (a
 * simulated one's body-less parts presented included), one it left idle (nothing playing or
 * paused, nothing changed, or hidden), a simulated instance posed at a sub-step (each
 * sub-step's), one an animation LOD's rate held, and one it advanced off screen without a pose.
 * @internal
 */
export const ANIMATION_COUNT = { POSED: 0, IDLE: 1, STEPS: 2, HELD: 3, ADVANCED: 4 } as const;

/**
 * The frame's counts (`ANIMATION_COUNT`), zeroed by the animation system after each fold.
 * @internal
 */
export const animationFrameCounts = new Int32Array(5);

/**
 * The animation figures' means over the frames since the last read.
 * @internal
 */
export type AnimationStats = {
  /** Frames measured */
  frames: number;
  /** Animated instances a frame */
  instances: number;
  /** Instances posed a frame */
  posed: number;
  /** Instances left idle a frame */
  idle: number;
  /** Simulated instances posed at the sub-steps a frame (summed over the sub-steps) */
  steps: number;
  /** Instances an animation LOD's rate held a frame (their pose kept) */
  held: number;
  /** Instances advanced off screen without a pose a frame */
  advanced: number;
  /** The frame's evaluation (ms a frame): the clips, the poses, the bone, piece and morph writes */
  frameMs: number;
  /** The sub-steps' evaluation (ms a frame, summed over the frame's sub-steps) */
  stepMs: number;
};

const SUM = {
  FRAMES: 0,
  INSTANCES: 1,
  POSED: 2,
  IDLE: 3,
  STEPS: 4,
  FRAME_MS: 5,
  STEP_MS: 6,
  HELD: 7,
  ADVANCED: 8,
} as const;
const sums = new Float64Array(9);
/** The steps' time this frame, folded by the animation system */
const frameStepMs = new Float64Array(1);
/** A timing's start, kept in a typed array (no boxed double between the two calls) */
const started = new Float64Array(1);

let holds = 0;

/**
 * Whether anything holds the figures (the systems measure only then).
 * @internal
 */
export const isAnimationStatsHeld = () => holds > 0;

/**
 * Holds the figures (refcounted): the first hold starts them from zero.
 * @internal
 */
export const acquireAnimationStats = () => {
  if (holds++ === 0) {
    sums.fill(0);
    frameStepMs[0] = 0;
  }
};

/**
 * Releases a hold.
 * @internal
 */
export const releaseAnimationStats = () => {
  if (holds > 0) holds--;
};

/**
 * Starts a timing (the systems, while held).
 * @internal
 */
export const startAnimationTiming = () => {
  started[0] = readStatsClock();
};

/**
 * Ends a sub-step's timing (the step system, while held).
 * @internal
 */
export const endAnimationStepTiming = () => {
  frameStepMs[0] += readStatsClock() - started[0];
};

/**
 * Ends the frame's timing and folds the frame's figures into the sums (the animation system,
 * while held).
 * @internal
 */
export const endAnimationFrameTiming = (instances: number) => {
  sums[SUM.FRAME_MS] += readStatsClock() - started[0];
  sums[SUM.STEP_MS] += frameStepMs[0];
  sums[SUM.FRAMES] += 1;
  sums[SUM.INSTANCES] += instances;
  sums[SUM.POSED] += animationFrameCounts[ANIMATION_COUNT.POSED];
  sums[SUM.IDLE] += animationFrameCounts[ANIMATION_COUNT.IDLE];
  sums[SUM.STEPS] += animationFrameCounts[ANIMATION_COUNT.STEPS];
  sums[SUM.HELD] += animationFrameCounts[ANIMATION_COUNT.HELD];
  sums[SUM.ADVANCED] += animationFrameCounts[ANIMATION_COUNT.ADVANCED];
  frameStepMs[0] = 0;
};

/**
 * Zeroes the frame's counts (the animation system, every frame).
 * @internal
 */
export const resetAnimationFrameCounts = () => {
  animationFrameCounts.fill(0);
};

const result: AnimationStats = {
  frames: 0,
  instances: 0.5,
  posed: 0.5,
  idle: 0.5,
  steps: 0.5,
  held: 0.5,
  advanced: 0.5,
  frameMs: 0.5,
  stepMs: 0.5,
};

/**
 * The means since the last read, then starts again; null when no frame was measured. The result
 * is reused.
 * @internal
 */
export const readAnimationStats = (): Readonly<AnimationStats> | null => {
  const frames = sums[SUM.FRAMES];
  if (frames === 0) return null;
  result.frames = frames;
  result.instances = sums[SUM.INSTANCES] / frames;
  result.posed = sums[SUM.POSED] / frames;
  result.idle = sums[SUM.IDLE] / frames;
  result.steps = sums[SUM.STEPS] / frames;
  result.held = sums[SUM.HELD] / frames;
  result.advanced = sums[SUM.ADVANCED] / frames;
  result.frameMs = sums[SUM.FRAME_MS] / frames;
  result.stepMs = sums[SUM.STEP_MS] / frames;
  sums.fill(0);
  return result;
};
