// The animation bench's workload (p382 Phase 0): which clips each character plays at a time and at
// what weights, the same for every path. Pure: an instance's inputs come from its index and the
// frame clock, no randomness, so a run poses every character the same way.
//
// - Two 2D blend spaces, walk and jog: the eight directions on a ring, Idle at the centre (shared by
//   both). The point circles at a radius between 0.5 and 1, so it's in the triangle of the centre
//   and two neighbouring directions: two or three clips weigh.
// - A crossfade between the two spaces on a 4 s cycle (1.5 s each, 0.5 s fades).
// - An upper-body layer (`Pistol_Idle_Loop`) on the spine and above.

/** The clips the bench plays, by name in `ualHumanoid`: Idle, then the walk ring, then the jog
 * ring (each from forward, clockwise seen from above), then the layer */
export const BENCH_CLIP_NAMES = [
  'Idle_Loop',
  'Walk_Fwd_Loop',
  'Walk_Fwd_R_Loop',
  'Walk_R_Loop',
  'Walk_Bwd_R_Loop',
  'Walk_Bwd_Loop',
  'Walk_Bwd_L_Loop',
  'Walk_L_Loop',
  'Walk_Fwd_L_Loop',
  'Jog_Fwd_Loop',
  'Jog_Fwd_R_Loop',
  'Jog_Right_Loop',
  'Jog_Bwd_R_Loop',
  'Jog_Bwd_Loop',
  'Jog_Bwd_L_Loop',
  'Jog_Left_Loop',
  'Jog_Fwd_L_Loop',
  'Pistol_Idle_Loop',
] as const;

export const IDLE_CLIP = 0;
/** The rings' first clips and their size */
export const WALK_RING = 1;
export const JOG_RING = 9;
export const RING_SIZE = 8;
/** The upper-body layer's clip */
export const LAYER_CLIP = 17;
/** The base clips: every clip but the layer's */
export const BASE_CLIP_COUNT = 17;

/**
 * `FULL` the whole graph (both spaces, the crossfade, the layer), `BLEND` the walk space alone,
 * `SINGLE` `Walk_Fwd_Loop` alone.
 */
export type BenchWorkload = 'FULL' | 'BLEND' | 'SINGLE';

/** The root bone's name: its tracks (root motion) are left out on every path, so the characters
 * walk in place */
export const ROOT_BONE_NAME = 'root';
/** The upper-body layer's bone: it and every bone below it in the hierarchy */
export const LAYER_TOP_BONE_NAME = 'spine_01';
/** The mixer's layer weight: its normalized sum makes the layer 100 / 101 of the pose on the
 * layer's bones, nearly an override (the mixer has no per-bone weight, p380 D1) */
export const MIXER_LAYER_WEIGHT = 100;

const CROSSFADE_CYCLE = 4;
const CROSSFADE_HOLD = 1.5;
const CROSSFADE_FADE = 0.5;
/** Radians a second the blend point turns, and its radius' own speed */
const TURN_SPEED = 0.7;
const RADIUS_SPEED = 1.3;

/** One instance's clip weights and the shared time offset of its clips, and the clock they're for.
 * The clock travels in the fields, not as arguments: a double argument of a function V8 doesn't
 * inline is boxed (an allocation), and the bench measures what the animation allocates. */
export type BenchWeights = {
  /** A weight per clip (`BENCH_CLIP_NAMES`' order); the base clips' sum to 1 */
  weights: Float32Array;
  /** Seconds added to the clock before each clip's time wraps */
  timeOffset: number;
  /** The clock (seconds): what `computeBenchWeights` reads, the callers set */
  time: number;
  /** The frame's delta (seconds), for the mixer's update */
  dt: number;
};

// Doubles in the fields from the start (V8 keeps a field's double in place once it's one)
export const createBenchWeights = (): BenchWeights => ({
  weights: new Float32Array(BENCH_CLIP_NAMES.length),
  timeOffset: 0.5,
  time: 0.5,
  dt: 0.5,
});

/** addBlendSpace's point and share: radius, angle, scale (a typed array, not double arguments) */
const blendPoint = new Float64Array(3);

/** Adds a blend space's weights at the point (`blendPoint`'s radius, angle) to `weights`, times
 * its scale */
const addBlendSpace = (weights: Float32Array, ring: number) => {
  const radius = blendPoint[0];
  const angle = blendPoint[1];
  const scale = blendPoint[2];
  if (scale <= 0) return;
  const sector = (Math.PI * 2) / RING_SIZE;
  const wrapped = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const k = Math.min(RING_SIZE - 1, Math.floor(wrapped / sector));
  // p = a·α + b·β, the centre takes the rest (a, b: the two directions' unit vectors)
  const a = k * sector;
  const b = a + sector;
  const px = radius * Math.cos(wrapped);
  const py = radius * Math.sin(wrapped);
  const det = Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b);
  let alpha = (px * Math.sin(b) - py * Math.cos(b)) / det;
  let beta = (Math.cos(a) * py - Math.sin(a) * px) / det;
  alpha = Math.max(0, alpha);
  beta = Math.max(0, beta);
  // Past the chord between the two directions: on it, the centre at 0
  const sum = alpha + beta;
  if (sum > 1) {
    alpha /= sum;
    beta /= sum;
  }
  weights[ring + k] += alpha * scale;
  weights[ring + ((k + 1) % RING_SIZE)] += beta * scale;
  weights[IDLE_CLIP] += (1 - alpha - beta) * scale;
};

/** An instance's phase, 0-1 (spread by the golden ratio, so neighbours differ) */
const getInstancePhase = (instance: number) => (instance * 0.618034) % 1;

/** `blendPoint`'s radius and angle for an instance's phase at a clock time */
const setBlendPoint = (phase: number, time: number) => {
  blendPoint[0] = 0.75 + 0.25 * Math.sin(phase * 11 + time * RADIUS_SPEED);
  blendPoint[1] = phase * Math.PI * 2 + time * TURN_SPEED;
};

/** An instance's time of the crossfade's cycle */
const getCycleTime = (phase: number, time: number) =>
  (time + phase * CROSSFADE_CYCLE) % CROSSFADE_CYCLE;

/** Writes an instance's weights at the clock time `out.time` into `out`. No allocation. */
export const computeBenchWeights = (
  workload: BenchWorkload,
  instance: number,
  out: BenchWeights
) => {
  const { weights } = out;
  const time = out.time;
  const phase = getInstancePhase(instance);
  weights.fill(0);
  out.timeOffset = phase * 7;
  if (workload === 'SINGLE') {
    weights[WALK_RING] = 1;
    return;
  }
  setBlendPoint(phase, time);
  if (workload === 'BLEND') {
    blendPoint[2] = 1;
    addBlendSpace(weights, WALK_RING);
    return;
  }
  // The crossfade's share of the jog space at this instance's time of its cycle
  const cycleTime = getCycleTime(phase, time);
  let jog = 1;
  if (cycleTime < CROSSFADE_HOLD) jog = 0;
  else if (cycleTime < CROSSFADE_HOLD + CROSSFADE_FADE) {
    jog = (cycleTime - CROSSFADE_HOLD) / CROSSFADE_FADE;
  } else if (cycleTime >= CROSSFADE_HOLD * 2 + CROSSFADE_FADE) {
    jog = 1 - (cycleTime - CROSSFADE_HOLD * 2 - CROSSFADE_FADE) / CROSSFADE_FADE;
  }
  blendPoint[2] = 1 - jog;
  addBlendSpace(weights, WALK_RING);
  blendPoint[2] = jog;
  addBlendSpace(weights, JOG_RING);
  weights[LAYER_CLIP] = 1;
};

/** A clip's time at a clock time: looping from the instance's offset (an instance's phase is
 * spread by the golden ratio, so neighbours differ) */
export const getBenchClipTime = (duration: number, time: number, timeOffset: number) =>
  duration > 0 ? (time + timeOffset) % duration : 0;

/** A graph's Facts for an instance (the GRAPH path, p384), and the clock they're for: the blend
 * point on the rings' plane (a ring's directions at their angles, Idle at the centre) and whether
 * the jog space is the one held or fading in (the graph's 0.5 s crossfade then follows the
 * weights' fade). In the fields, as `BenchWeights`' clock. */
export type BenchFacts = { time: number; x: number; y: number; isJog: boolean };

// Doubles in the fields from the start (V8 keeps a field's double in place once it's one)
export const createBenchFacts = (): BenchFacts => ({ time: 0.5, x: 0.5, y: 0.5, isJog: false });

/** Writes an instance's Facts at the clock time `out.time` into `out` (`SINGLE` has none). No
 * allocation. */
export const computeBenchFacts = (instance: number, out: BenchFacts) => {
  const time = out.time;
  const phase = getInstancePhase(instance);
  setBlendPoint(phase, time);
  out.x = blendPoint[0] * Math.cos(blendPoint[1]);
  out.y = blendPoint[0] * Math.sin(blendPoint[1]);
  const cycleTime = getCycleTime(phase, time);
  out.isJog = cycleTime >= CROSSFADE_HOLD && cycleTime < CROSSFADE_HOLD * 2 + CROSSFADE_FADE;
};
