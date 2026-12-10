// Sync groups at run time (p384 Phase 3, G15), in the graph runtime's chunk: an active AnimState's
// position in its group, the group's advance, a target landing on the source's foot, and
// `syncMarker`.
// - A synced looping AnimState's phase is its group position (cycles from its first marker):
//   each clip's time comes through its map (`SyncMarkers.ts`), and its rate is the
//   blend-weighted mean of its clips' rates at that position (positions a second), so a blend's
//   clips keep their feet together whatever their markers' spacing.
// - A synced `ONCE` AnimState (a Phrase's start or stop) keeps its clip's 0-1 phase; its position
//   is its heaviest clip's at that time.
// - While several AnimStates of one group are active in a layer (a crossfade), the heaviest leads:
//   its position advances at their weight-blended rate and the others are set to the nearest
//   position of the same point of the cycle, so the feet stay together through the fade.
// - A row into an AnimState of the source's group lands it at the source's point of the cycle:
//   a loop in its first cycle, a `ONCE` clip within its first cycle from its start.
// A clip without a map (no markers, or not making one: warned at its playback's making) counts
// as one cycle over its length. Nothing allocates.
import { PLAYBACK } from '../AnimationPlayer';
import type { ClipPlayback } from '../AnimationTypes';
import type { CompiledAnimState, CompiledSyncGroup } from './AnimGraphCompile';
import type { AnimLayerInstance } from './AnimGraphSeam';
import { getSyncPosition, getSyncRate, getSyncTime } from './SyncMarkers';

/**
 * How {@link setStatePosition} places an AnimState: at the position (`EXACT`: a group's leader),
 * at the nearest position of the same point of the cycle (`NEAR`: a follower), or at that point
 * in its first cycle from its start (`LAND`: a transition's target).
 * @internal
 */
export const SYNC_PLACE = { EXACT: 0, NEAR: 1, LAND: 2 } as const;

const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value);

/**
 * A clip's own phase (1 its length, counting on) at its AnimState's phase: through its map in a
 * synced loop, else the same.
 * @internal
 */
export const getClipPhase = (state: CompiledAnimState, playback: ClipPlayback, phase: number) => {
  const map = playback.syncMap;
  if (state.syncGroup < 0 || state.loop === 'ONCE' || !map) return phase;
  return getSyncTime(map, phase) / map.duration;
};

/** The clip position of an AnimState with the most blend weight */
const getMainClip = (layer: AnimLayerInstance, stateIndex: number) => {
  const weights = layer.pointWeights[stateIndex];
  let main = 0;
  for (let i = 1; i < weights.length; i++) if (weights[i] > weights[main]) main = i;
  return main;
};

/** An AnimState's speed factor */
const getSpeed = (state: CompiledAnimState, values: Float64Array) =>
  state.speedSlot >= 0 ? values[state.speedSlot] : state.speed;

/**
 * An AnimState's phase rate (a second) without sync: its clips' rates (1 / duration) by their
 * blend weights × its speed.
 * @internal
 */
export const getPhaseRate = (
  layer: AnimLayerInstance,
  stateIndex: number,
  values: Float64Array
) => {
  const playbacks = layer.playbacks[stateIndex];
  const weights = layer.pointWeights[stateIndex];
  let rate = 0;
  for (let i = 0; i < playbacks.length; i++) {
    const duration = playbacks[i].values[PLAYBACK.DURATION];
    if (duration > 0) rate += weights[i] / duration;
  }
  return rate * getSpeed(layer.layer.states[stateIndex], values);
};

/**
 * The group position of the active AnimState at `k` of a synced layer.
 * @internal
 */
export const getStatePosition = (layer: AnimLayerInstance, k: number) => {
  const stateIndex = layer.activeStates[k];
  const phase = layer.activePhases[k];
  if (layer.layer.states[stateIndex].loop !== 'ONCE') return phase;
  const map = layer.playbacks[stateIndex][getMainClip(layer, stateIndex)].syncMap;
  return map ? getSyncPosition(map, phase * map.duration) : phase;
};

/** An active synced AnimState's position rate (positions a second) */
const getPositionRate = (layer: AnimLayerInstance, k: number, values: Float64Array) => {
  const stateIndex = layer.activeStates[k];
  const state = layer.layer.states[stateIndex];
  const playbacks = layer.playbacks[stateIndex];
  if (state.loop === 'ONCE') {
    const playback = playbacks[getMainClip(layer, stateIndex)];
    const { syncMap } = playback;
    const duration = playback.values[PLAYBACK.DURATION];
    const rate = syncMap
      ? getSyncRate(syncMap, getStatePosition(layer, k))
      : duration > 0
        ? 1 / duration
        : 0;
    return rate * getSpeed(state, values);
  }
  const phase = layer.activePhases[k];
  const weights = layer.pointWeights[stateIndex];
  let rate = 0;
  for (let i = 0; i < playbacks.length; i++) {
    const { syncMap } = playbacks[i];
    const duration = playbacks[i].values[PLAYBACK.DURATION];
    if (syncMap) rate += weights[i] * getSyncRate(syncMap, phase);
    else if (duration > 0) rate += weights[i] / duration;
  }
  return rate * getSpeed(state, values);
};

/**
 * Places the active AnimState at `k` at a group position (see {@link SYNC_PLACE}); a `ONCE` one's
 * phase clamped to its clip.
 * @internal
 */
export const setStatePosition = (
  layer: AnimLayerInstance,
  k: number,
  position: number,
  place: number
) => {
  const stateIndex = layer.activeStates[k];
  let target = position;
  if (place === SYNC_PLACE.NEAR) {
    const current = getStatePosition(layer, k);
    const delta = position - current;
    target = current + delta - Math.round(delta);
  }
  if (layer.layer.states[stateIndex].loop !== 'ONCE') {
    layer.activePhases[k] = place === SYNC_PLACE.LAND ? target - Math.floor(target) : target;
    return;
  }
  const map = layer.playbacks[stateIndex][getMainClip(layer, stateIndex)].syncMap;
  if (place === SYNC_PLACE.LAND) {
    const start = map ? getSyncPosition(map, 0) : 0;
    target = start + (position - start) - Math.floor(position - start);
  }
  layer.activePhases[k] = clamp01(map ? getSyncTime(map, target) / map.duration : target);
};

/**
 * Advances the active AnimStates of the group of the one at `first` (none before it of the
 * group) by `dt`: the heaviest's position at their weight-blended rate, the others to the same
 * point of the cycle; a lone `ONCE` one by its clip's time.
 * @internal
 * @returns the members' bits (1 << k)
 */
export const advanceSyncGroup = (
  layer: AnimLayerInstance,
  first: number,
  values: Float64Array,
  dt: number
) => {
  const { activeStates, activeWeights, activeCount } = layer;
  const { states } = layer.layer;
  const group = states[activeStates[first]].syncGroup;
  let members = 0;
  let leader = first;
  let rate = 0;
  let weight = 0;
  for (let j = first; j < activeCount; j++) {
    if (states[activeStates[j]].syncGroup !== group) continue;
    members |= 1 << j;
    const w = activeWeights[j];
    if (w > activeWeights[leader]) leader = j;
    rate += w * getPositionRate(layer, j, values);
    weight += w;
  }
  if (members === 1 << first && states[activeStates[first]].loop === 'ONCE') {
    layer.activePhases[first] += getPhaseRate(layer, activeStates[first], values) * dt;
    return members;
  }
  const next = getStatePosition(layer, leader) + (weight > 0 ? rate / weight : 0) * dt;
  for (let j = first; j < activeCount; j++) {
    if (!(members & (1 << j))) continue;
    setStatePosition(layer, j, next, j === leader ? SYNC_PLACE.EXACT : SYNC_PLACE.NEAR);
  }
  return members;
};

/**
 * The last marker of its group the layer's current AnimState passed (an index into the graph's
 * `markerNames`), -1 when it isn't synced.
 * @internal
 */
export const getSyncMarker = (layer: AnimLayerInstance, groups: readonly CompiledSyncGroup[]) => {
  const top = layer.activeCount - 1;
  const group = layer.layer.states[layer.activeStates[top]].syncGroup;
  if (group < 0) return -1;
  const { markerIds } = groups[group];
  const count = markerIds.length;
  const index = Math.floor(getStatePosition(layer, top) * count + 1e-9);
  return markerIds[index - count * Math.floor(index / count)];
};
