// Sync groups at run time (p384 Phase 3, G15), in the graph runtime's chunk: an active AnimState's
// position in its group, its clips' times and its phase's advance (with or without a group), the
// group's advance, a target landing on the source's foot, and `syncMarker`.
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
// as one cycle over its length. Nothing allocates: the doubles passed between these calls and the
// runtime's go through `syncNumbers`, and the map lookups' through `SyncMarkers.ts`' `syncValue`
// (V8 boxes a double argument or result of a call it doesn't inline).
import { PLAYBACK } from '../AnimationPlayer';
import type { ClipPlayback } from '../AnimationTypes';
import type { CompiledAnimState, CompiledSyncGroup } from './AnimGraphCompile';
import type { AnimLayerInstance } from './AnimGraphSeam';
import { syncValue, toSyncPosition, toSyncRate, toSyncTime } from './SyncMarkers';

/**
 * How {@link setStatePosition} places an AnimState: at the position (`EXACT`: a group's leader),
 * at the nearest position of the same point of the cycle (`NEAR`: a follower), or at that point
 * in its first cycle from its start (`LAND`: a transition's target).
 * @internal
 */
export const SYNC_PLACE = { EXACT: 0, NEAR: 1, LAND: 2 } as const;

/**
 * {@link syncNumbers}' slots: a phase or position in and out of a call (`PHASE`: the AnimState's
 * phase in, its clip's out; `POSITION`: a group position), the frame's advance (`DT`, seconds,
 * the runtime's to write), and a sum of rates (`RATE`).
 * @internal
 */
export const SYNC_NUMBER = { PHASE: 0, POSITION: 1, DT: 2, RATE: 3 } as const;

/**
 * The doubles this module's calls take and give (see {@link SYNC_NUMBER}).
 * @internal
 */
export const syncNumbers = new Float64Array(4);

/**
 * A clip's own phase (1 its length, counting on) at its AnimState's phase, `syncNumbers[PHASE]`
 * in and out: through its map in a synced loop, else the same.
 * @internal
 */
export const toClipPhase = (state: CompiledAnimState, playback: ClipPlayback) => {
  const map = playback.syncMap;
  if (state.syncGroup < 0 || state.loop === 'ONCE' || !map) return;
  syncValue[0] = syncNumbers[SYNC_NUMBER.PHASE];
  toSyncTime(map);
  syncNumbers[SYNC_NUMBER.PHASE] = syncValue[0] / map.duration;
};

/**
 * Sets a playback's time from its AnimState's phase (`syncNumbers[PHASE]`, its clip's phase
 * after): through its map in a synced loop, then by its loop mode.
 * @internal
 */
export const setPlaybackTime = (state: CompiledAnimState, playback: ClipPlayback) => {
  toClipPhase(state, playback);
  const { loop, values } = playback;
  const phase = syncNumbers[SYNC_NUMBER.PHASE];
  const duration = values[PLAYBACK.DURATION];
  const p = loop === 'LOOP' ? phase - Math.floor(phase) : phase - 2 * Math.floor(phase / 2);
  values[PLAYBACK.TIME] =
    loop === 'ONCE'
      ? (phase < 0 ? 0 : phase > 1 ? 1 : phase) * duration
      : (p <= 1 ? p : 2 - p) * duration;
};

/**
 * The clip position of an AnimState with the most blend weight (the first of equals): a synced
 * `ONCE` AnimState's position, and the clip whose notifies a blend tells.
 * @internal
 */
export const getMainClip = (layer: AnimLayerInstance, stateIndex: number) => {
  const weights = layer.pointWeights[stateIndex];
  let main = 0;
  for (let i = 1; i < weights.length; i++) if (weights[i] > weights[main]) main = i;
  return main;
};

/**
 * Advances the active AnimState at `k` without sync by `syncNumbers[DT]`: its phase at its clips'
 * rates (1 / duration) by their blend weights × its speed × its speed match's rate.
 * @internal
 */
export const advanceStatePhase = (layer: AnimLayerInstance, k: number, values: Float64Array) => {
  const stateIndex = layer.activeStates[k];
  const playbacks = layer.playbacks[stateIndex];
  const weights = layer.pointWeights[stateIndex];
  let rate = 0;
  for (let i = 0; i < playbacks.length; i++) {
    const duration = playbacks[i].values[PLAYBACK.DURATION];
    if (duration > 0) rate += weights[i] / duration;
  }
  // The AnimState's speed factor and its match's rate (written out in each: a double it would
  // return is boxed)
  const state = layer.layer.states[stateIndex];
  const speed = state.speedSlot >= 0 ? values[state.speedSlot] : state.speed;
  layer.activePhases[k] +=
    rate * speed * layer.stateRates[stateIndex] * syncNumbers[SYNC_NUMBER.DT];
};

/**
 * The group position of the active AnimState at `k` of a synced layer, into
 * `syncNumbers[POSITION]`.
 * @internal
 */
export const readStatePosition = (layer: AnimLayerInstance, k: number) => {
  const stateIndex = layer.activeStates[k];
  const phase = layer.activePhases[k];
  const map =
    layer.layer.states[stateIndex].loop === 'ONCE'
      ? layer.playbacks[stateIndex][getMainClip(layer, stateIndex)].syncMap
      : null;
  syncValue[0] = map ? phase * map.duration : phase;
  if (map) toSyncPosition(map);
  syncNumbers[SYNC_NUMBER.POSITION] = syncValue[0];
};

/** Adds the active synced AnimState at `k`'s position rate (positions a second) × `weight` to
 * `syncNumbers[RATE]` */
const addPositionRate = (
  layer: AnimLayerInstance,
  k: number,
  values: Float64Array,
  weights: Float64Array
) => {
  const stateIndex = layer.activeStates[k];
  const state = layer.layer.states[stateIndex];
  const playbacks = layer.playbacks[stateIndex];
  let rate = 0;
  if (state.loop === 'ONCE') {
    const playback = playbacks[getMainClip(layer, stateIndex)];
    const { syncMap } = playback;
    const duration = playback.values[PLAYBACK.DURATION];
    if (syncMap) {
      readStatePosition(layer, k);
      syncValue[0] = syncNumbers[SYNC_NUMBER.POSITION];
      toSyncRate(syncMap);
      rate = syncValue[0];
    } else if (duration > 0) rate = 1 / duration;
  } else {
    const phase = layer.activePhases[k];
    const pointWeights = layer.pointWeights[stateIndex];
    for (let i = 0; i < playbacks.length; i++) {
      const { syncMap } = playbacks[i];
      const duration = playbacks[i].values[PLAYBACK.DURATION];
      if (syncMap) {
        syncValue[0] = phase;
        toSyncRate(syncMap);
        rate += pointWeights[i] * syncValue[0];
      } else if (duration > 0) rate += pointWeights[i] / duration;
    }
  }
  const speed = state.speedSlot >= 0 ? values[state.speedSlot] : state.speed;
  syncNumbers[SYNC_NUMBER.RATE] += weights[k] * rate * speed * layer.stateRates[stateIndex];
};

/**
 * Places the active AnimState at `k` at the group position `syncNumbers[POSITION]` (see
 * {@link SYNC_PLACE}); a `ONCE` one's phase clamped to its clip.
 * @internal
 */
export const setStatePosition = (layer: AnimLayerInstance, k: number, place: number) => {
  const stateIndex = layer.activeStates[k];
  const position = syncNumbers[SYNC_NUMBER.POSITION];
  let target = position;
  if (place === SYNC_PLACE.NEAR) {
    readStatePosition(layer, k);
    const current = syncNumbers[SYNC_NUMBER.POSITION];
    const delta = position - current;
    target = current + delta - Math.round(delta);
  }
  if (layer.layer.states[stateIndex].loop !== 'ONCE') {
    layer.activePhases[k] = place === SYNC_PLACE.LAND ? target - Math.floor(target) : target;
    return;
  }
  const map = layer.playbacks[stateIndex][getMainClip(layer, stateIndex)].syncMap;
  if (place === SYNC_PLACE.LAND) {
    syncValue[0] = 0;
    if (map) toSyncPosition(map);
    const start = map ? syncValue[0] : 0;
    target = start + (position - start) - Math.floor(position - start);
  }
  syncValue[0] = target;
  if (map) toSyncTime(map);
  const phase = map ? syncValue[0] / map.duration : target;
  layer.activePhases[k] = phase < 0 ? 0 : phase > 1 ? 1 : phase;
};

/**
 * Advances the active AnimStates of the group of the one at `first` (none before it of the
 * group) by `syncNumbers[DT]`: the heaviest's position at their weight-blended rate, the others
 * to the same point of the cycle; a lone `ONCE` one by its clip's time.
 * @internal
 * @returns the members' bits (1 << k)
 */
export const advanceSyncGroup = (layer: AnimLayerInstance, first: number, values: Float64Array) => {
  const { activeStates, activeWeights, activeCount } = layer;
  const { states } = layer.layer;
  const group = states[activeStates[first]].syncGroup;
  let members = 0;
  let leader = first;
  let weight = 0;
  syncNumbers[SYNC_NUMBER.RATE] = 0;
  for (let j = first; j < activeCount; j++) {
    if (states[activeStates[j]].syncGroup !== group) continue;
    members |= 1 << j;
    if (activeWeights[j] > activeWeights[leader]) leader = j;
    addPositionRate(layer, j, values, activeWeights);
    weight += activeWeights[j];
  }
  if (members === 1 << first && states[activeStates[first]].loop === 'ONCE') {
    advanceStatePhase(layer, first, values);
    return members;
  }
  const rate = weight > 0 ? syncNumbers[SYNC_NUMBER.RATE] / weight : 0;
  readStatePosition(layer, leader);
  const next = syncNumbers[SYNC_NUMBER.POSITION] + rate * syncNumbers[SYNC_NUMBER.DT];
  for (let j = first; j < activeCount; j++) {
    if (!(members & (1 << j))) continue;
    syncNumbers[SYNC_NUMBER.POSITION] = next;
    setStatePosition(layer, j, j === leader ? SYNC_PLACE.EXACT : SYNC_PLACE.NEAR);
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
  readStatePosition(layer, top);
  const index = Math.floor(syncNumbers[SYNC_NUMBER.POSITION] * count + 1e-9);
  return markerIds[index - count * Math.floor(index / count)];
};
