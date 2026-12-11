// Distance matching (p385 L19, L2): an AnimState whose `match` is a distance plays its one clip at
// the time where its root's ground path (× the visual's scale) has gone as far as the instance's
// root (a character's body) has, so a start's or a stop's feet land where the body goes, though the
// capsule starts and stops 3-10× quicker than the clips do.
// - The root's path: an odometer on the instance (`TRAVEL`), the root's world position on the
//   ground each frame (its shown pose: physics' interpolation writes the root's Object3D before the
//   animation system runs).
// - `START`: the path since the AnimState's entry. `STOP`: the clip's path left to the end of its
//   travel is the `remaining` value (the character's `stopDistance`); once the clip's time is past
//   its travel's end, it plays on by its time (the settle). `PIVOT`: `STOP` to the clip's turning
//   point, then `START` from it once the root turns back (the distance left under PIVOT_TURNED, or
//   grown PIVOT_GROWN past the least seen).
// - The time: the AnimState's first advance jumps to its distance (a seek: its phase before is set
//   too, so the notifies it skips aren't told); after it, the time goes on toward its distance at
//   a rate within the match's clamp × the AnimState's speed (a body that doesn't move still plays
//   its start, slowly; a body that outruns the clip leaves its feet behind).
// It runs in the layer's advance, after the phases advance and before their clips' events are
// queued, and overrides the phase of each active distance-matched AnimState (ONCE: its phase is
// its clip's time over its duration). Doubles stay in the instance's and layer's arrays and
// `rootValue` (V8 boxes a double argument or result of a call it doesn't inline).
import { PLAYBACK } from '../AnimationPlayer';
import type { AnimationData } from '../AnimationTypes';
import { findRootDistanceTime, rootValue } from '../RootMotion';
import { ANIM_DISTANCE } from './AnimGraphCompile';
import {
  DISTANCE_MATCH,
  DISTANCE_MATCH_COUNT,
  TRAVEL,
  type AnimGraphInstance,
  type AnimLayerInstance,
} from './AnimGraphSeam';
import { SYNC_NUMBER, syncNumbers } from './SyncGroups';

/** A pivot's distance left under this (metres) has turned */
const PIVOT_TURNED = 0.02;
/** A pivot's distance left grown this much (metres) past the least seen has turned: the body
 * turned back, its new speed's distance growing */
const PIVOT_GROWN = 0.05;

/**
 * The odometer from 0, the root's position unread: a settle.
 * @internal
 */
export const resetTravel = (instance: AnimGraphInstance) => {
  instance.travel.fill(0);
};

/**
 * The root's ground path since the last frame onto the odometer (before the layers advance).
 * @internal
 */
export const updateTravel = (data: AnimationData, instance: AnimGraphInstance) => {
  const { travel } = instance;
  const { root } = data;
  root.updateWorldMatrix(true, false);
  const e = root.matrixWorld.elements;
  const x = e[12];
  const z = e[14];
  if (travel[TRAVEL.HAS] === 1) {
    const dx = x - travel[TRAVEL.X];
    const dz = z - travel[TRAVEL.Z];
    travel[TRAVEL.PATH] += Math.sqrt(dx * dx + dz * dz);
  } else travel[TRAVEL.HAS] = 1;
  travel[TRAVEL.X] = x;
  travel[TRAVEL.Z] = z;
};

/**
 * An AnimState entered afresh: a distance-matched one measures from the odometer now, and its next
 * advance jumps to its distance.
 * @internal
 */
export const startDistanceMatch = (
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  stateIndex: number
) => {
  const matches = layer.distanceMatches;
  if (!matches || layer.layer.states[stateIndex].matchDistance === ANIM_DISTANCE.NONE) return;
  const o = stateIndex * DISTANCE_MATCH_COUNT;
  matches[o + DISTANCE_MATCH.ENTRY] = instance.travel[TRAVEL.PATH];
  matches[o + DISTANCE_MATCH.STAGE] = 0;
  matches[o + DISTANCE_MATCH.LEAST] = Infinity;
};

/**
 * Each active distance-matched AnimState's phase from its distance, after the layer's phases
 * advanced (`phasesBefore`: theirs before; an AnimState's first advance sets its own, a seek).
 * @internal
 */
export const advanceDistanceMatches = (
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  phasesBefore: Float64Array
) => {
  const matches = layer.distanceMatches!;
  const { values } = instance;
  const { states } = layer.layer;
  const dt = syncNumbers[SYNC_NUMBER.DT];
  const path = instance.travel[TRAVEL.PATH];
  const scale = instance.visualScale > 0 ? instance.visualScale : 1;
  for (let k = 0; k < layer.activeCount; k++) {
    const stateIndex = layer.activeStates[k];
    const state = states[stateIndex];
    const kind = state.matchDistance;
    if (kind === ANIM_DISTANCE.NONE) continue;
    const playback = layer.playbacks[stateIndex][0];
    const motion = playback.rootMotion;
    const duration = playback.values[PLAYBACK.DURATION];
    // A clip without a path plays by its time
    if (!motion || !(motion.distance > 0) || !(duration > 0)) continue;
    const o = stateIndex * DISTANCE_MATCH_COUNT;
    let stage = matches[o + DISTANCE_MATCH.STAGE];

    // Where its distance puts its time; the latest time it may go on to by its distance
    let target = 0;
    let travelEnd = duration;
    if (kind === ANIM_DISTANCE.START) {
      rootValue[0] = (path - matches[o + DISTANCE_MATCH.ENTRY]) / scale;
      findRootDistanceTime(motion);
      target = rootValue[0];
    } else {
      const left = values[state.remainingSlot];
      const remaining = left > 0 ? left / scale : 0;
      const isPivot = kind === ANIM_DISTANCE.PIVOT;
      if (isPivot && stage < 2) {
        const least = matches[o + DISTANCE_MATCH.LEAST];
        if (stage === 1 && (remaining <= PIVOT_TURNED || remaining > least + PIVOT_GROWN)) {
          stage = 2;
          matches[o + DISTANCE_MATCH.STAGE] = 2;
          matches[o + DISTANCE_MATCH.ENTRY] = path;
        } else if (remaining < least) matches[o + DISTANCE_MATCH.LEAST] = remaining;
      }
      if (stage === 2) {
        rootValue[0] = motion.turnDistance + (path - matches[o + DISTANCE_MATCH.ENTRY]) / scale;
        findRootDistanceTime(motion);
        target = rootValue[0];
      } else {
        travelEnd = isPivot ? motion.turnTime : motion.travelEndTime;
        rootValue[0] = (isPivot ? motion.turnDistance : motion.distance) - remaining;
        findRootDistanceTime(motion);
        target = rootValue[0] < travelEnd ? rootValue[0] : travelEnd;
      }
    }

    let time: number;
    if (stage === 0) {
      // The entry: a seek to its distance, its skipped notifies untold
      time = target;
      matches[o + DISTANCE_MATCH.STAGE] = 1;
      phasesBefore[k] = time / duration;
    } else {
      const before = phasesBefore[k] * duration;
      const speed = state.speedSlot >= 0 ? values[state.speedSlot] : state.speed;
      if (kind === ANIM_DISTANCE.STOP && before >= travelEnd) {
        // Past its travel: the settle, by its time
        time = before + speed * dt;
      } else {
        const least = before + state.matchMin * speed * dt;
        const most = before + state.matchMax * speed * dt;
        time = target < least ? least : target > most ? most : target;
      }
    }
    const phase = time / duration;
    layer.activePhases[k] = phase < 0 ? 0 : phase > 1 ? 1 : phase;
  }
};
