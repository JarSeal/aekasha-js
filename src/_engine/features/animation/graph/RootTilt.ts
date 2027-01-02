// The drift's tilt (p385 L26): a rotation about the root's origin and a move, in the root's space,
// by the base layer's current AnimState's tilt mode (`ANIM_TILT`), blended in over the switch
// into it and out over the switch out of it (the base layer's last switch's rate, `DRIFT.TILT_RATE`,
// toward 1 or 0; the target kept while it blends out):
// - `UPRIGHT`: the root's tilt taken out by the shortest rotation that rights it (R, in the world):
//   the tilt is Q⁻¹ R Q (Q the root's rotation), so the visual stands upright facing the yaw the
//   root has once righted that way. Its origin goes to the ground under the root: the capsule's
//   lowest point at its tilt, (half height - radius) |cos tilt| + radius under its centre (a
//   character's; without one the mount's height, no radius). The current clip's root path is
//   played into that place, so its end lands on the root: the clip's ground offset now less its
//   end's, turned and scaled as the visual.
// - `GROUND`: the visual's up turned to the ground's normal (a character's `groundNormal`, in the
//   root's space), its origin where a capsule resting on that slope touches it: its bottom sphere's
//   centre less the radius along the normal.
// - `LEAN` (p405 Phase 4): no target of its own (it blends the others out as `BODY` does, so a
//   get-up cut by a move doesn't pop); the lean, a rotation of its own about the visual's origin
//   (the ground under the root: the feet's line), composed over the blended tilt. Its up is tilted
//   toward the body's sideways acceleration, its ground velocity's own turn rate × (up × that
//   velocity): the path's curve, so a body turning on the spot or into a start while its velocity
//   goes straight doesn't lean. The turn rate is the angle from the velocity last seen to the new
//   one over the time between them, at most `TURN_WINDOW_MAX`, held for that time (the velocity
//   changes at the physics steps: a step's turn is held until the next, and a turn after a
//   straight stretch counts whole, spread over at most `TURN_WINDOW_MAX`), then 0; none under
//   `LEAN_MIN_SPEED`. Tracked every frame (`DRIFT.VELOCITY_X`-`TURN_WINDOW`). The target is the graph's gain × that, taken into the root's
//   space; the lean is kept there (`DRIFT.LEAN_X`, `LEAN_Z`: the direction × the angle), so a
//   steady turn's target holds still as the body turns with it, eased with its half-life (toward
//   that in a `LEAN` AnimState, toward 0 in any other, snapped to 0 under 1e-5 rad), then clamped to
//   its most: a path turning in steps (a corner a step) averages out in the ease, where a clamped
//   target lost what a step's turn had past the clamp. So a reversed turn goes through upright and
//   the lean eases out after a move whatever the switch's length.
// The move written is the place's (blended from the mount's) less the tilt × the mount's place,
// since the presentation turns the mount's place by the tilt (`AnimationEvaluate.ts`'
// `writePresentation`), kept in the drift's `MOVE_X`-`MOVE_Z`: the presentation's move is it + the
// drift's height's (`RootHeight.ts`). Runs after the base layer's rows and sample (the AnimState they left, its
// clip's time as sampled), so a get-up's row tilts the visual in its own frame; `UPRIGHT`'s righting,
// ground and path are `UprightFrame.ts`' (shared with the ragdoll's hand-over); the drift's yaw
// (`updateDrift`) brought the root's world matrix up to date before. No double crosses a call: the
// maths goes through this module's scratch arrays.
import { PLAYBACK } from '../AnimationPlayer';
import { PRESENTATION, type AnimationData } from '../AnimationTypes';
import { readRootOffsetX, readRootOffsetZ, rootValue } from '../RootMotion';
import { ANIM_TILT } from './AnimGraphCompile';
import { CHARACTER_FACT_NUMBER, DRIFT, type AnimGraphInstance } from './AnimGraphSeam';
import { multiplyQuat } from './PoseMath';
import { getMainClip, SYNC_NUMBER, syncNumbers } from './SyncGroups';
import {
  addUprightPath,
  normalize,
  readRoot,
  rotate,
  UPRIGHT_SCRATCH as q,
  UPRIGHT_SLOT,
  writeFromUp,
  writeUprightGround,
} from './UprightFrame';

/** `UPRIGHT_SCRATCH`'s offsets (`UprightFrame.ts`) */
const { ROOT, TILT, SCRATCH, V, W, LEAN, LEANED } = UPRIGHT_SLOT;

/** A lean under this (radians), easing toward none, is none */
const LEAN_EPSILON = 1e-5;
/** Under this ground speed (m/s), before or after a change, the velocity's turn is none: its
 * direction at a standstill is noise */
const LEAN_MIN_SPEED = 0.5;
/** The longest time a velocity's turn is spread over and held for (s; a frame longer than it, the
 * whole time since the last change): a turn after a straight stretch longer than this is shown
 * over this long */
const TURN_WINDOW_MAX = 0.1;

/** `UPRIGHT`'s target into the drift: the tilt and the place (before the mount's place is taken
 * off) */
const writeUprightTarget = (data: AnimationData, instance: AnimGraphInstance) => {
  writeUprightGround(data, instance);
  // The clip's root path from its end, turned as the visual (tilt × its yaw) and scaled
  const base = instance.layers[0];
  const stateIndex = base.activeStates[base.activeCount - 1];
  const playbacks = base.playbacks[stateIndex];
  const playback = playbacks[playbacks.length > 1 ? getMainClip(base, stateIndex) : 0];
  const motion = playback.rootMotion;
  const count = motion ? motion.offsetsX.length : 0;
  if (!motion || !count) return;
  rootValue[0] = playback.values[PLAYBACK.TIME];
  readRootOffsetX(motion);
  q[V] = rootValue[0] - motion.offsetsX[count - 1];
  rootValue[0] = playback.values[PLAYBACK.TIME];
  readRootOffsetZ(motion);
  q[V + 2] = rootValue[0] - motion.offsetsZ[count - 1];
  addUprightPath(data, instance);
};

/** `GROUND`'s target into the drift: the tilt up to the ground's normal and the place where the
 * capsule touches it */
const writeGroundTarget = (data: AnimationData, instance: AnimGraphInstance) => {
  const { drift } = instance;
  const numbers = instance.character?.numbers;
  const values = data.presentation!.values;
  q[V] = numbers ? numbers[CHARACTER_FACT_NUMBER.NORMAL_X] : 0;
  q[V + 1] = numbers ? numbers[CHARACTER_FACT_NUMBER.NORMAL_Y] : 1;
  q[V + 2] = numbers ? numbers[CHARACTER_FACT_NUMBER.NORMAL_Z] : 0;
  rotate(ROOT, V, true);
  writeFromUp(V, TILT);
  drift[DRIFT.TILT_X] = q[TILT];
  drift[DRIFT.TILT_Y] = q[TILT + 1];
  drift[DRIFT.TILT_Z] = q[TILT + 2];
  drift[DRIFT.TILT_W] = q[TILT + 3];
  const half =
    numbers && numbers[CHARACTER_FACT_NUMBER.HALF_HEIGHT] > 0
      ? numbers[CHARACTER_FACT_NUMBER.HALF_HEIGHT]
      : -values[PRESENTATION.Y];
  const radius = numbers ? numbers[CHARACTER_FACT_NUMBER.RADIUS] : 0;
  const scale = q[W + 3];
  drift[DRIFT.PLACE_X] = (-radius * q[V]) / scale;
  drift[DRIFT.PLACE_Y] = (-(half - radius) - radius * q[V + 1]) / scale;
  drift[DRIFT.PLACE_Z] = (-radius * q[V + 2]) / scale;
};

// p405 Phase 4
/** The character's ground velocity's turn rate (rad/s, positive left) into `DRIFT.TURN`: when it
 * changed, the angle from the velocity last seen to this one over the time since (at most
 * `TURN_WINDOW_MAX`), held for that time (`DRIFT.TURN_WINDOW`), then 0 */
const trackVelocityTurn = (drift: Float64Array, numbers: Float64Array) => {
  const vx = numbers[CHARACTER_FACT_NUMBER.VELOCITY_X];
  const vz = numbers[CHARACTER_FACT_NUMBER.VELOCITY_Z];
  const time = drift[DRIFT.VELOCITY_TIME] + syncNumbers[SYNC_NUMBER.DT];
  const ox = drift[DRIFT.VELOCITY_X];
  const oz = drift[DRIFT.VELOCITY_Z];
  if (vx === ox && vz === oz) {
    drift[DRIFT.VELOCITY_TIME] = time;
    // Its window's frames counted once each (the frame times' sums within a microsecond)
    if (time >= drift[DRIFT.TURN_WINDOW] - 1e-6) drift[DRIFT.TURN] = 0;
    return;
  }
  const min = LEAN_MIN_SPEED * LEAN_MIN_SPEED;
  // At most `TURN_WINDOW_MAX`, but never under this frame (the ease spans it)
  const dt = syncNumbers[SYNC_NUMBER.DT];
  const window = time < TURN_WINDOW_MAX ? time : dt > TURN_WINDOW_MAX ? time : TURN_WINDOW_MAX;
  // atan2((old × new) · up, old · new): about +y, positive left
  drift[DRIFT.TURN] =
    window > 0 && ox * ox + oz * oz >= min && vx * vx + vz * vz >= min
      ? Math.atan2(oz * vx - ox * vz, ox * vx + oz * vz) / window
      : 0;
  drift[DRIFT.TURN_WINDOW] = window;
  drift[DRIFT.VELOCITY_X] = vx;
  drift[DRIFT.VELOCITY_Z] = vz;
  drift[DRIFT.VELOCITY_TIME] = 0;
};

/** The lean eased this frame toward its target (a `LEAN` AnimState's, with a character; else
 * none) by the graph's half-life, then clamped to its most, into `DRIFT.LEAN_X` / `LEAN_Z` (the
 * root's space). After `readRoot` */
const updateLean = (instance: AnimGraphInstance, isLeaning: boolean) => {
  const { drift, graph } = instance;
  const numbers = instance.character?.numbers;
  let tx = 0;
  let tz = 0;
  if (isLeaning && numbers && drift[DRIFT.TURN] !== 0) {
    // The sideways acceleration ω (up × v) × the gain: radians toward it, into the root's space
    const gain = drift[DRIFT.TURN] * graph.leanGain;
    tx = gain * numbers[CHARACTER_FACT_NUMBER.VELOCITY_Z];
    tz = -gain * numbers[CHARACTER_FACT_NUMBER.VELOCITY_X];
    q[V] = tx;
    q[V + 1] = 0;
    q[V + 2] = tz;
    rotate(ROOT, V, true);
    tx = q[V];
    tz = q[V + 2];
  }
  const halfLife = graph.leanHalfLife;
  const share = halfLife > 0 ? 1 - Math.pow(2, -syncNumbers[SYNC_NUMBER.DT] / halfLife) : 1;
  let x = drift[DRIFT.LEAN_X] + (tx - drift[DRIFT.LEAN_X]) * share;
  let z = drift[DRIFT.LEAN_Z] + (tz - drift[DRIFT.LEAN_Z]) * share;
  const squared = x * x + z * z;
  const max = graph.leanMax;
  if (squared > max * max) {
    const scale = max / Math.sqrt(squared);
    x *= scale;
    z *= scale;
  } else if (tx === 0 && tz === 0 && squared < LEAN_EPSILON * LEAN_EPSILON) x = z = 0;
  drift[DRIFT.LEAN_X] = x;
  drift[DRIFT.LEAN_Z] = z;
};

/** The lean (in the root's space: its direction × its angle) as a rotation, into `q[LEAN]`: about
 * up × its direction by its angle */
const writeLeanRotation = (instance: AnimGraphInstance) => {
  const x = instance.drift[DRIFT.LEAN_X];
  const z = instance.drift[DRIFT.LEAN_Z];
  const angle = Math.sqrt(x * x + z * z);
  // The axis up × (x, 0, z) = (z, 0, -x), its length the angle
  const s = Math.sin(angle / 2) / angle;
  q[LEAN] = z * s;
  q[LEAN + 1] = 0;
  q[LEAN + 2] = -x * s;
  q[LEAN + 3] = Math.cos(angle / 2);
};

/**
 * The drift's tilt this frame by the base layer's current AnimState's tilt mode, blended at the
 * last switch's rate, and the lean over it, eased, into the presentation (dirty when it changed).
 * After `updateDrift`.
 * @internal
 */
export const updateTilt = (data: AnimationData, instance: AnimGraphInstance) => {
  const { drift } = instance;
  const presentation = data.presentation;
  if (!presentation) return;
  const base = instance.layers[0];
  const mode = base.layer.states[base.activeStates[base.activeCount - 1]].tilt;
  const isTilting = mode === ANIM_TILT.UPRIGHT || mode === ANIM_TILT.GROUND;
  const isLeaning = mode === ANIM_TILT.LEAN;
  let weight = drift[DRIFT.TILT_WEIGHT];
  // The velocity's turn, whatever the mode: a lean entered starts from this frame's
  const numbers = instance.character?.numbers;
  if (numbers && instance.graph.usesLean) trackVelocityTurn(drift, numbers);
  // Nothing to show (no tilt, no lean, none coming): the presentation as the last write left it
  const hadLean = drift[DRIFT.LEAN_X] !== 0 || drift[DRIFT.LEAN_Z] !== 0;
  const isTurning = isLeaning && drift[DRIFT.TURN] !== 0;
  if (!isTilting && weight === 0 && !hadLean && !isTurning) return;
  readRoot(data.root.matrixWorld.elements);
  if (isLeaning || hadLean) updateLean(instance, isLeaning);
  if (mode === ANIM_TILT.UPRIGHT) writeUprightTarget(data, instance);
  else if (mode === ANIM_TILT.GROUND) writeGroundTarget(data, instance);
  const goal = isTilting ? 1 : 0;
  const step = drift[DRIFT.TILT_RATE] * syncNumbers[SYNC_NUMBER.DT];
  weight = goal > weight ? Math.min(goal, weight + step) : Math.max(goal, weight - step);
  drift[DRIFT.TILT_WEIGHT] = weight;
  // The tilt nlerped from none (the target the short way round), the place by the weight
  const sign = drift[DRIFT.TILT_W] < 0 ? -weight : weight;
  q[SCRATCH] = drift[DRIFT.TILT_X] * sign;
  q[SCRATCH + 1] = drift[DRIFT.TILT_Y] * sign;
  q[SCRATCH + 2] = drift[DRIFT.TILT_Z] * sign;
  q[SCRATCH + 3] = 1 - weight + drift[DRIFT.TILT_W] * sign;
  normalize(SCRATCH);
  // The lean over it, about the visual's origin (the place blended below)
  if (drift[DRIFT.LEAN_X] !== 0 || drift[DRIFT.LEAN_Z] !== 0) {
    writeLeanRotation(instance);
    multiplyQuat(q, LEAN, q, SCRATCH, q, LEANED);
    q[SCRATCH] = q[LEANED];
    q[SCRATCH + 1] = q[LEANED + 1];
    q[SCRATCH + 2] = q[LEANED + 2];
    q[SCRATCH + 3] = q[LEANED + 3];
  }
  // The place from the mount's (weight 0) to the target's (1), less the tilt (the lean in it) × the
  // mount's place: the presentation turns that by the tilt
  const values = presentation.values;
  const mx = values[PRESENTATION.X];
  const my = values[PRESENTATION.Y];
  const mz = values[PRESENTATION.Z];
  q[V] = mx;
  q[V + 1] = my;
  q[V + 2] = mz;
  rotate(SCRATCH, V, false);
  values[PRESENTATION.TILT_X] = q[SCRATCH];
  values[PRESENTATION.TILT_Y] = q[SCRATCH + 1];
  values[PRESENTATION.TILT_Z] = q[SCRATCH + 2];
  values[PRESENTATION.TILT_W] = q[SCRATCH + 3];
  const rest = 1 - weight;
  drift[DRIFT.MOVE_X] = drift[DRIFT.PLACE_X] * weight + mx * rest - q[V];
  drift[DRIFT.MOVE_Y] = drift[DRIFT.PLACE_Y] * weight + my * rest - q[V + 1];
  drift[DRIFT.MOVE_Z] = drift[DRIFT.PLACE_Z] * weight + mz * rest - q[V + 2];
  values[PRESENTATION.DRIFT_X] = drift[DRIFT.MOVE_X] + drift[DRIFT.HEIGHT_X];
  values[PRESENTATION.DRIFT_Y] = drift[DRIFT.MOVE_Y] + drift[DRIFT.HEIGHT_Y];
  values[PRESENTATION.DRIFT_Z] = drift[DRIFT.MOVE_Z] + drift[DRIFT.HEIGHT_Z];
  presentation.dirty = true;
};
