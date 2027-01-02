// The drift's yaw (p385 L18, L11's dynamic part): how an instance's visual turns against its root
// (a character's body), by the base layer's current AnimState's yaw mode (`ANIM_YAW`):
// - `BODY`: the drift eases back to 0 at the graph's `driftYawRate`.
// - `HOLD`: the visual keeps its yaw in the world: the body's turn goes into the drift, up to
//   `driftMaxYaw` (past it the visual turns with the body).
// - `CLIP`: its clips' root yaw is out of their pose (the runtime's sample, `readPlaybackYaw`), and
//   each frame the visual closes the share of its gap to the body that the heaviest clip's turn
//   played of what it had left: drift × (1 − share after) / (1 − share before), the shares at the
//   layer's phases before and after the frame's advance. With a still body that's a lerp from
//   where the visual faced to the body by the clip's share; a turning body is chased; it ends on
//   the body at the clip's end whatever the clip's angle. Memoryless: an AnimState back from fading
//   out, or landed mid-clip, goes on from where it is. A clip turning under MIN_TURN counts as
//   `BODY`.
// - `TRAVEL` (p385 L25): eases at `driftYawRate` toward the yaw that lays the heaviest clip's
//   travel (its root's start to end, `ClipRootMotion.directionX` / `Z`, rig space: +z forward)
//   along the character's ground velocity (`CHARACTER_FACT_NUMBER.VELOCITY_X` / `Z`); under
//   MIN_TRAVEL_SPEED it holds, and without a character it's `BODY`. A visual's yaw in the world
//   is the body's + the mount's + the drift's, so the drift is the velocity's yaw (as a turn of +z)
//   less those and the clip's travel's.
// It runs after the base layer's advance and before its rows, so a row reads this frame's
// `yawDrift`, and the AnimState that played the frame's advance turns it (a turn clip reaching its
// end turns the visual onto the body before its row leaves it).
// The body's yaw is its shown one: the root's world matrix (physics' interpolation writes the
// root's Object3D before the animation system runs), not the controller's `charRotation`, which runs
// ahead of the shown body. The drift goes into the presentation (`PRESENTATION.DRIFT_YAW`), which
// the evaluator writes after the graph's pose, and into the built-in `yawDrift`. Doubles stay in
// the instance's `drift`, `rootValue` and `syncNumbers` (V8 boxes a double argument or result of a
// call it doesn't inline).
import { PLAYBACK } from '../AnimationPlayer';
import { PRESENTATION, type AnimationData, type ClipPlayback } from '../AnimationTypes';
import { readRootYaw, rootValue } from '../RootMotion';
import { ANIM_YAW } from './AnimGraphCompile';
import { DRIFT, type AnimGraphInstance } from './AnimGraphSeam';
import { CHARACTER_FACT_NUMBER } from './CharacterFacts';
import { getMainClip, setPlaybackTime, SYNC_NUMBER, syncNumbers } from './SyncGroups';

/** A clip whose root turns less than this (radians, 1°) has no turn to play into the drift */
const MIN_TURN = Math.PI / 180;
/** Under this ground speed (m/s) a `TRAVEL` AnimState's drift holds */
const MIN_TRAVEL_SPEED = 0.5;
const TWO_PI = 2 * Math.PI;

/**
 * A `CLIP` AnimState's playback's root yaw at its time (radians from the clip's start, positive
 * left), into `rootValue[0]`: what its sample takes out of its top bones; 0 for a clip turning
 * under 1° or without root motion.
 * @internal
 */
export const readPlaybackYaw = (playback: ClipPlayback) => {
  const motion = playback.rootMotion;
  if (!motion || !(Math.abs(motion.turn) >= MIN_TURN)) {
    rootValue[0] = 0;
    return;
  }
  rootValue[0] = playback.values[PLAYBACK.TIME];
  readRootYaw(motion);
};

/**
 * The drift back at 0 and the body's yaw unread: a settle (a new graph, or one shown again).
 * @internal
 */
export const resetDrift = (data: AnimationData, instance: AnimGraphInstance) => {
  const { drift } = instance;
  drift.fill(0);
  // The tilt: none, its next switch at once (the settle's own switches are)
  drift[DRIFT.TILT_W] = 1;
  drift[DRIFT.TILT_RATE] = Infinity;
  instance.values[instance.graph.yawDriftSlot] = 0;
  const { presentation } = data;
  if (!presentation) return;
  const { values } = presentation;
  if (
    values[PRESENTATION.DRIFT_YAW] === 0 &&
    values[PRESENTATION.TILT_W] === 1 &&
    values[PRESENTATION.DRIFT_X] === 0 &&
    values[PRESENTATION.DRIFT_Y] === 0 &&
    values[PRESENTATION.DRIFT_Z] === 0
  ) {
    return;
  }
  values[PRESENTATION.DRIFT_YAW] = 0;
  values[PRESENTATION.DRIFT_X] = 0;
  values[PRESENTATION.DRIFT_Y] = 0;
  values[PRESENTATION.DRIFT_Z] = 0;
  values[PRESENTATION.TILT_X] = 0;
  values[PRESENTATION.TILT_Y] = 0;
  values[PRESENTATION.TILT_Z] = 0;
  values[PRESENTATION.TILT_W] = 1;
  presentation.dirty = true;
};

/**
 * The frame's drift by the base layer's current AnimState's yaw mode, after the base layer's
 * advance (`phasesBefore`: its active AnimStates' phases before it), into the instance, the
 * built-in `yawDrift` and the presentation (dirty when it changed).
 * @internal
 */
export const updateDrift = (
  data: AnimationData,
  instance: AnimGraphInstance,
  phasesBefore: Float64Array
) => {
  const { drift, graph } = instance;
  const { root } = data;
  root.updateWorldMatrix(true, false);
  const e = root.matrixWorld.elements;
  // A turn of r about y takes +x to (cos r, 0, -sin r)
  const bodyYaw = Math.atan2(-e[2], e[0]);
  let turned = 0;
  if (drift[DRIFT.HAS_BODY] === 1) {
    // The turn since the last frame, the short way round (wrapped inline: no double crosses a call)
    turned = bodyYaw - drift[DRIFT.BODY];
    turned -= TWO_PI * Math.floor((turned + Math.PI) / TWO_PI);
  } else drift[DRIFT.HAS_BODY] = 1;
  drift[DRIFT.BODY] = bodyYaw;

  const base = instance.layers[0];
  const top = base.activeCount - 1;
  const stateIndex = base.activeStates[top];
  const state = base.layer.states[stateIndex];
  let mode = state.yaw;
  let yaw = drift[DRIFT.YAW];
  if (mode === ANIM_YAW.CLIP) {
    const playbacks = base.playbacks[stateIndex];
    const playback = playbacks[playbacks.length > 1 ? getMainClip(base, stateIndex) : 0];
    const motion = playback.rootMotion;
    if (motion && Math.abs(motion.turn) >= MIN_TURN) {
      // The clip's share of its turn before the advance and after it
      syncNumbers[SYNC_NUMBER.PHASE] = phasesBefore[top];
      setPlaybackTime(state, playback);
      rootValue[0] = playback.values[PLAYBACK.TIME];
      readRootYaw(motion);
      let before = rootValue[0] / motion.turn;
      syncNumbers[SYNC_NUMBER.PHASE] = base.activePhases[top];
      setPlaybackTime(state, playback);
      rootValue[0] = playback.values[PLAYBACK.TIME];
      readRootYaw(motion);
      let after = rootValue[0] / motion.turn;
      after = after < 0 ? 0 : after > 1 ? 1 : after;
      before = before < 0 ? 0 : before > 1 ? 1 : before;
      // A loop come round: from its start
      if (after < before) before = 0;
      yaw = before < 1 ? ((yaw - turned) * (1 - after)) / (1 - before) : 0;
    } else mode = ANIM_YAW.BODY;
  }
  if (mode === ANIM_YAW.TRAVEL) {
    const numbers = instance.character?.numbers;
    if (!numbers) mode = ANIM_YAW.BODY;
    else {
      const vx = numbers[CHARACTER_FACT_NUMBER.VELOCITY_X];
      const vz = numbers[CHARACTER_FACT_NUMBER.VELOCITY_Z];
      if (vx * vx + vz * vz >= MIN_TRAVEL_SPEED * MIN_TRAVEL_SPEED) {
        const playbacks = base.playbacks[stateIndex];
        const motion =
          playbacks[playbacks.length > 1 ? getMainClip(base, stateIndex) : 0].rootMotion;
        const travel = motion ? Math.atan2(motion.directionX, motion.directionZ) : 0;
        const mount = data.presentation ? data.presentation.values[PRESENTATION.YAW] : 0;
        let gap = Math.atan2(vx, vz) - bodyYaw - mount - travel - yaw;
        gap -= TWO_PI * Math.floor((gap + Math.PI) / TWO_PI);
        const step = graph.driftYawRate * syncNumbers[SYNC_NUMBER.DT];
        yaw += gap > step ? step : gap < -step ? -step : gap;
      } else yaw -= turned;
    }
  }
  if (mode === ANIM_YAW.HOLD) {
    yaw -= turned;
    // 180° (or more) clamps nothing: the drift wraps at ±180° below
    const max = graph.driftMaxYaw;
    if (max < Math.PI) yaw = yaw > max ? max : yaw < -max ? -max : yaw;
  } else if (mode === ANIM_YAW.BODY) {
    const step = graph.driftYawRate * syncNumbers[SYNC_NUMBER.DT];
    yaw = yaw > step ? yaw - step : yaw < -step ? yaw + step : 0;
  }
  yaw -= TWO_PI * Math.floor((yaw + Math.PI) / TWO_PI);

  instance.values[graph.yawDriftSlot] = yaw;
  if (yaw === drift[DRIFT.YAW]) return;
  drift[DRIFT.YAW] = yaw;
  const { presentation } = data;
  if (!presentation) return;
  presentation.values[PRESENTATION.DRIFT_YAW] = yaw;
  presentation.dirty = true;
};
