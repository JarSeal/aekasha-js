// The animation graph's runtime (p384 Phase 2, G3, G10): a lazy chunk `setAnimationGraphAsync`
// loads. `attach` compiles a graph, binds its clip slots, masks and references to an instance and
// makes its state; `evaluate` runs it each frame from the animation system's evaluator:
// 1. Skipped while the root or an ancestor is hidden; shown again (or new), it settles: every
//    layer restarts at its entry AnimState and runs its rows up to SETTLE_ROWS times with no fade,
//    so it shows the current values at once.
// 2. The character's fact source (`CharacterFacts.ts`) writes its Facts; the Vars' timers advance.
// 3. Per layer: its active AnimStates' fades and phases advance (the clips' notifies and events
//    queued as the clip player's), its rows run (the current AnimState's merged with the any-state
//    rows, by priority: the first that holds fires), and its active AnimStates' clips are sampled
//    into its pose, each at its AnimState's weight × its blend weight.
// 4. The triggers clear, read or not.
// 5. The layers go over the base by their masks and weights (`PoseLayers.ts`).
// An AnimState's clips share its normalized phase: each clip's time is the phase × its duration,
// and the phase advances at the weighted mean of the clips' rates (1 / duration), × its speed, so a
// blend space's clips stay in step. A layer keeps ACTIVE_STATES AnimStates: a transition puts its
// target on top at weight 0 (or moves it there from below, its weight and phase kept) and fades it
// in, the others falling in proportion; past ACTIVE_STATES the oldest is dropped, its weight given
// to the next. Nothing allocates per frame: the playbacks, poses and weights are made at the
// attach, the frame's advance comes from `stepDelta`, and the loops are indexed.
import { getClipNotifyList, NOTIFY_SPAN } from '../AnimationNotifies';
import {
  EVENT_END,
  EVENT_LOOP,
  getBoundClip,
  notifySpan,
  queueEvent,
  queueNotifies,
  stepDelta,
} from '../AnimationEvaluate';
import { PLAYBACK } from '../AnimationPlayer';
import { getAnimationRuntime } from '../AnimationSystem';
import type {
  AnimationClipRef,
  AnimationData,
  AnimationLoop,
  ClipPlayback,
} from '../AnimationTypes';
import { readClipDuration } from '../ClipFormat';
import {
  accumulateClip,
  createPoseAccumulator,
  POSE_INPUT,
  resetPoseAccumulator,
  resolvePose,
} from '../PoseBlend';
import type * as THREE from 'three/webgpu';
import { evaluateCondition } from './AnimCondition';
import { ANIM_MOTION, compileAnimGraph, type CompiledAnimGraph } from './AnimGraphCompile';
import {
  ACTIVE_STATES,
  LAYER_VALUE,
  type AnimGraphInstance,
  type AnimGraphRuntime,
  type AnimLayerInstance,
} from './AnimGraphSeam';
import { writeBlend1DWeights, writeBlend2DWeights } from './BlendSpace';
import { getBoneMaskWeights } from './BoneMask';
import {
  CHARACTER_FACT_NUMBER,
  createCharacterFactSource,
  type CharacterFactSource,
  writeCharacterFacts,
} from './CharacterFacts';
import { lwarn } from '../../../utils/Logger';
import { blendLayerPose, createLayerBlendScratch, LAYER_BLEND, LAYER_INPUT } from './PoseLayers';

/** How many rows a settling layer may fire in one frame (an entry state to the current one) */
const SETTLE_ROWS = 4;
/** An AnimState fading out under this weight is dropped */
const MIN_WEIGHT = 1e-4;
const PLAYBACK_SLOTS = PLAYBACK.DURATION + 1;

const acc = createPoseAccumulator();
const layerScratch = createLayerBlendScratch();

// --- The attach ---

const describeRef = (ref: AnimationClipRef) =>
  typeof ref === 'string' ? `"${ref}"` : `"${ref.name}" of "${ref.importId}"`;

/** A playback of a clip slot's clip for an AnimState (not on the player), or why there's none */
const createGraphPlayback = (
  data: AnimationData,
  ref: AnimationClipRef,
  loop: AnimationLoop,
  inPlace: boolean
): ClipPlayback | string => {
  const importId = typeof ref === 'string' ? data.importId : ref.importId;
  const name = typeof ref === 'string' ? ref : ref.name;
  const found = getAnimationRuntime()?.findClip(importId, name);
  if (!found) return `no clip ${describeRef(ref)} (is the import loaded?)`;
  const values = new Float64Array(PLAYBACK_SLOTS);
  values[PLAYBACK.DURATION] = readClipDuration(found.clip.buffer);
  values[PLAYBACK.DIRECTION] = 1;
  values[PLAYBACK.SPEED] = 1;
  return {
    importId,
    animation: found.animation,
    clip: found.clip,
    notifies: getClipNotifyList(importId, name),
    bound: null,
    loop,
    inPlace,
    stopping: false,
    ended: false,
    values,
  };
};

/** An additive layer's reference pose: a clip's pose at a time (clamped to the clip) */
const sampleReferencePose = (data: AnimationData, playback: ClipPlayback, time: number) => {
  const bound = getBoundClip(playback, data);
  const duration = playback.values[PLAYBACK.DURATION];
  resetPoseAccumulator(acc, data.rig);
  acc.input[POSE_INPUT.TIME] = bound.start + Math.min(Math.max(time, 0), duration);
  acc.input[POSE_INPUT.WEIGHT] = 1;
  acc.input[POSE_INPUT.IN_PLACE] = playback.inPlace ? 1 : 0;
  accumulateClip(acc, bound);
  const pose = new Float32Array(data.rig.restTRS.length);
  resolvePose(acc, pose, new Float32Array(data.rig.restWeights.length));
  return pose;
};

const attach: AnimGraphRuntime['attach'] = (data, def, { clips, roles, character }) => {
  let graph: CompiledAnimGraph;
  try {
    graph = compileAnimGraph(def);
  } catch (error) {
    return (error as Error).message;
  }
  const missing = graph.slots.filter((slot) => !clips[slot]);
  if (missing.length) return `no clip for the slot(s) ${missing.join(', ')}`;

  const inPlace = data.skeletons.length > 0;
  const problems = new Set<string>();
  const playbackFor = (slot: number, loop: AnimationLoop) => {
    const playback = createGraphPlayback(data, clips[graph.slots[slot]], loop, inPlace);
    if (typeof playback === 'string') problems.add(playback);
    return playback;
  };
  const { rig } = data;
  const layers = graph.layers.map((layer, l): AnimLayerInstance | null => {
    const playbacks = layer.states.map((state) =>
      Array.from(state.slots, (slot) => playbackFor(slot, state.loop))
    );
    let reference: Float32Array | null = null;
    if (layer.isAdditive) {
      reference = rig.restTRS;
      if (layer.referenceSlot >= 0) {
        const playback = playbackFor(layer.referenceSlot, 'ONCE');
        if (typeof playback !== 'string') {
          reference = sampleReferencePose(data, playback, layer.referenceTime);
        }
      }
    }
    if (problems.size) return null;
    return {
      layer,
      mask: layer.mask ? getBoneMaskWeights(layer.mask, rig, roles, layer.maskName!) : null,
      reference,
      pose: l === 0 ? data.pose : new Float32Array(rig.restTRS.length),
      activeStates: new Int16Array(ACTIVE_STATES),
      activeWeights: new Float64Array(ACTIVE_STATES),
      activePhases: new Float64Array(ACTIVE_STATES),
      activeCount: 0,
      values: new Float64Array(2),
      playbacks: playbacks as ClipPlayback[][],
      pointWeights: layer.states.map((state) => new Float32Array(state.slots.length).fill(1)),
      lastRow: -1,
    };
  });
  if (problems.size) return [...problems].join('; ');

  let characterSource: CharacterFactSource | null = null;
  if (character) {
    const { source, problems: factProblems } = createCharacterFactSource(graph, character);
    for (const problem of factProblems) lwarn(`animation graph of "${character.id}": ${problem}.`);
    characterSource = source;
  }
  const instance: AnimGraphInstance = {
    graph,
    character: characterSource,
    values: graph.initialValues.slice(),
    stack: new Float64Array(graph.stackSize),
    layers: layers as AnimLayerInstance[],
    morphScratch: new Float32Array(rig.restWeights.length),
    inPlace,
    needsSettle: true,
  };
  data.player.playbacks.length = 0;
  data.player.dirty = true;
  data.graph = instance;
  return null;
};

// --- The machine ---

/** A layer's weight over the layers under it, 0-1 */
const getLayerWeight = (instance: AnimGraphInstance, layer: AnimLayerInstance) => {
  const { weight, weightSlot } = layer.layer;
  const value = weightSlot >= 0 ? instance.values[weightSlot] : weight;
  return value > 1 ? 1 : value > 0 ? value : 0;
};

/** An AnimState's clips' weights from its blend space and the current values */
const writePointWeights = (
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  stateIndex: number
) => {
  const state = layer.layer.states[stateIndex];
  const out = layer.pointWeights[stateIndex];
  if (state.motion === ANIM_MOTION.BLEND_1D) {
    writeBlend1DWeights(state.blend1D!, instance.values, state.xSlot, out);
  } else if (state.motion === ANIM_MOTION.BLEND_2D) {
    writeBlend2DWeights(state.blend2D!, instance.values, state.xSlot, state.ySlot, out);
  }
};

/** Enters an AnimState: its `onEnter` Vars set, its blend weights, the time in it from 0 */
const startState = (instance: AnimGraphInstance, layer: AnimLayerInstance, stateIndex: number) => {
  const { onEnterSlots, onEnterValues } = layer.layer.states[stateIndex];
  for (let i = 0; i < onEnterSlots.length; i++) instance.values[onEnterSlots[i]] = onEnterValues[i];
  layer.values[LAYER_VALUE.TIME_IN_STATE] = 0;
  writePointWeights(instance, layer, stateIndex);
};

/** A layer back in its entry AnimState alone */
const restartLayer = (instance: AnimGraphInstance, layer: AnimLayerInstance) => {
  layer.activeStates[0] = layer.layer.entry;
  layer.activeWeights[0] = 1;
  layer.activePhases[0] = 0;
  layer.activeCount = 1;
  layer.values[LAYER_VALUE.FADE_RATE] = 0;
  layer.lastRow = -1;
  startState(instance, layer, layer.layer.entry);
};

/** Removes the active AnimState at `k`, those after it moved down */
const removeActive = (layer: AnimLayerInstance, k: number) => {
  const { activeStates, activeWeights, activePhases } = layer;
  for (let j = k; j < layer.activeCount - 1; j++) {
    activeStates[j] = activeStates[j + 1];
    activeWeights[j] = activeWeights[j + 1];
    activePhases[j] = activePhases[j + 1];
  }
  layer.activeCount--;
};

/** A transition into an AnimState over `duration` seconds (0: at once, the others dropped) */
const enterState = (
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  stateIndex: number,
  duration: number
) => {
  const { activeStates, activeWeights, activePhases } = layer;
  let k = -1;
  for (let j = 0; j < layer.activeCount; j++) if (activeStates[j] === stateIndex) k = j;
  let weight = 0;
  let phase = 0;
  if (k >= 0 && k < layer.activeCount - 1) {
    // Fading out: back on top, its weight and phase kept
    weight = activeWeights[k];
    phase = activePhases[k];
    removeActive(layer, k);
  } else if (k >= 0) {
    // The current one again: from its start
    weight = activeWeights[k];
    removeActive(layer, k);
  } else if (layer.activeCount === ACTIVE_STATES) {
    activeWeights[1] += activeWeights[0];
    removeActive(layer, 0);
  }
  const top = layer.activeCount++;
  activeStates[top] = stateIndex;
  activeWeights[top] = weight;
  activePhases[top] = phase;
  if (duration > 0 && weight < 1) {
    layer.values[LAYER_VALUE.FADE_RATE] = 1 / duration;
  } else {
    activeStates[0] = stateIndex;
    activeWeights[0] = 1;
    activePhases[0] = phase;
    layer.activeCount = 1;
    layer.values[LAYER_VALUE.FADE_RATE] = 0;
  }
  startState(instance, layer, stateIndex);
};

/** Runs a layer's rows: up to `maxFires` transitions, each from the AnimState the last entered */
const runRows = (
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  maxFires: number,
  isSettling: boolean
) => {
  const { graph, values, stack } = instance;
  for (let fire = 0; fire < maxFires; fire++) {
    const top = layer.activeCount - 1;
    const timeInState = layer.values[LAYER_VALUE.TIME_IN_STATE];
    const phase = layer.activePhases[top];
    values[graph.timeInStateSlot] = timeInState;
    values[graph.phaseSlot] = phase;
    const rows = layer.layer.rows[layer.activeStates[top]];
    let fired = -1;
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      if (timeInState < row.minTimeInState) continue;
      if (row.exitPhase >= 0 && phase < row.exitPhase) continue;
      if (row.condition && !evaluateCondition(row.condition, values, stack)) continue;
      fired = r;
      break;
    }
    if (fired < 0) return;
    const row = rows[fired];
    enterState(instance, layer, row.to, isSettling ? 0 : row.duration);
    layer.lastRow = row.index;
  }
};

/** A clip's time from its AnimState's phase by its loop mode */
const getClipTime = (phase: number, loop: AnimationLoop, duration: number) => {
  if (loop === 'LOOP') return (phase - Math.floor(phase)) * duration;
  if (loop === 'ONCE') return (phase < 0 ? 0 : phase > 1 ? 1 : phase) * duration;
  const p = phase - 2 * Math.floor(phase / 2);
  return (p <= 1 ? p : 2 - p) * duration;
};

/** An AnimState's phase rate: its clips' rates (1 / duration) by their blend weights × its speed */
const getPhaseRate = (
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  stateIndex: number
) => {
  const state = layer.layer.states[stateIndex];
  const playbacks = layer.playbacks[stateIndex];
  const weights = layer.pointWeights[stateIndex];
  let rate = 0;
  for (let i = 0; i < playbacks.length; i++) {
    const duration = playbacks[i].values[PLAYBACK.DURATION];
    if (duration > 0) rate += weights[i] / duration;
  }
  return rate * (state.speedSlot >= 0 ? instance.values[state.speedSlot] : state.speed);
};

/** Queues a playback's notifies and its loop or end event for its advance from one phase to the
 * next */
const queueClipEvents = (
  playback: ClipPlayback,
  entityId: number,
  from: number,
  to: number,
  isListening: boolean,
  isNotifying: boolean
) => {
  const duration = playback.values[PLAYBACK.DURATION];
  if (!(duration > 0)) return;
  const { loop } = playback;
  if (isNotifying && playback.notifies.times.length) {
    notifySpan[NOTIFY_SPAN.DURATION] = duration;
    if (loop === 'ONCE') {
      notifySpan[NOTIFY_SPAN.FROM] = (from < 0 ? 0 : from > 1 ? 1 : from) * duration;
      notifySpan[NOTIFY_SPAN.TO] = (to < 0 ? 0 : to > 1 ? 1 : to) * duration;
      notifySpan[NOTIFY_SPAN.PERIOD] = 0;
    } else {
      const passes = loop === 'LOOP' ? 1 : 2;
      const start = (from - passes * Math.floor(from / passes)) * duration;
      notifySpan[NOTIFY_SPAN.FROM] = start;
      notifySpan[NOTIFY_SPAN.TO] = start + (to - from) * duration;
      notifySpan[NOTIFY_SPAN.PERIOD] = passes * duration;
    }
    queueNotifies(entityId, playback);
  }
  if (!isListening) return;
  if (loop === 'ONCE') {
    if ((from < 1 && to >= 1) || (from > 0 && to <= 0)) queueEvent(entityId, playback, EVENT_END);
  } else if (Math.floor(to) !== Math.floor(from)) {
    queueEvent(entityId, playback, EVENT_LOOP);
  }
};

/** A layer's fades, phases and time in its AnimState advanced by `dt`, its clips' notifies and
 * events queued */
const advanceLayer = (
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  dt: number,
  entityId: number,
  isListening: boolean,
  isNotifying: boolean
) => {
  const { activeStates, activeWeights, activePhases, values } = layer;
  const top = layer.activeCount - 1;
  const rate = values[LAYER_VALUE.FADE_RATE];
  if (rate > 0) {
    const before = activeWeights[top];
    let after = before + rate * dt;
    if (after >= 1) {
      after = 1;
      values[LAYER_VALUE.FADE_RATE] = 0;
    }
    activeWeights[top] = after;
    // The others keep their shares of what's left
    const scale = before < 1 ? (1 - after) / (1 - before) : 0;
    for (let k = top - 1; k >= 0; k--) {
      activeWeights[k] *= scale;
      if (activeWeights[k] < MIN_WEIGHT) removeActive(layer, k);
    }
    if (layer.activeCount === 1) activeWeights[0] = 1;
  }

  const layerWeight = getLayerWeight(instance, layer);
  for (let k = 0; k < layer.activeCount; k++) {
    const stateIndex = activeStates[k];
    writePointWeights(instance, layer, stateIndex);
    const from = activePhases[k];
    let to = from + getPhaseRate(instance, layer, stateIndex) * dt;
    if (layer.layer.states[stateIndex].loop === 'ONCE') to = to < 0 ? 0 : to > 1 ? 1 : to;
    activePhases[k] = to;
    const playbacks = layer.playbacks[stateIndex];
    const weights = layer.pointWeights[stateIndex];
    for (let i = 0; i < playbacks.length; i++) {
      const playback = playbacks[i];
      const weight = layerWeight * activeWeights[k] * weights[i];
      playback.values[PLAYBACK.WEIGHT] = weight;
      if (weight > 0 && to !== from) {
        queueClipEvents(playback, entityId, from, to, isListening, isNotifying);
      }
    }
  }
  values[LAYER_VALUE.TIME_IN_STATE] += dt;
};

/** Samples a layer's active AnimStates' clips into its pose (the base's morph target weights into
 * the instance's) */
const sampleLayer = (
  data: AnimationData,
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  isBase: boolean
) => {
  resetPoseAccumulator(acc, data.rig, layer.reference ?? undefined);
  const { input } = acc;
  input[POSE_INPUT.IN_PLACE] = instance.inPlace ? 1 : 0;
  for (let k = 0; k < layer.activeCount; k++) {
    const stateIndex = layer.activeStates[k];
    const stateWeight = layer.activeWeights[k];
    const phase = layer.activePhases[k];
    const playbacks = layer.playbacks[stateIndex];
    const weights = layer.pointWeights[stateIndex];
    for (let i = 0; i < playbacks.length; i++) {
      const playback = playbacks[i];
      const { values } = playback;
      values[PLAYBACK.TIME] = getClipTime(phase, playback.loop, values[PLAYBACK.DURATION]);
      const weight = stateWeight * weights[i];
      if (!(weight > 0)) continue;
      const bound = playback.bound ?? (playback.bound = getBoundClip(playback, data));
      input[POSE_INPUT.TIME] = bound.start + values[PLAYBACK.TIME];
      input[POSE_INPUT.WEIGHT] = weight;
      accumulateClip(acc, bound);
    }
  }
  resolvePose(acc, layer.pose, isBase ? data.morphWeights : instance.morphScratch);
};

/** Whether an object and its ancestors are visible */
const isShown = (object: THREE.Object3D) => {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
};

const evaluate: AnimGraphRuntime['evaluate'] = (
  world,
  data,
  entityId,
  isListening,
  isNotifying
) => {
  const instance = data.graph!;
  if (!isShown(data.root)) {
    instance.needsSettle = true;
    return false;
  }
  const dt = data.player.paused ? 0 : stepDelta[0];
  const { graph, values, layers } = instance;
  const { timerSlots, triggerSlots } = graph;
  const isSettling = instance.needsSettle;
  const { character } = instance;
  if (character) {
    character.numbers[CHARACTER_FACT_NUMBER.DELTA] = dt;
    writeCharacterFacts(character, values, world, isSettling);
  }
  for (let i = 0; i < timerSlots.length; i++) values[timerSlots[i]] += dt;

  instance.needsSettle = false;
  for (let l = 0; l < layers.length; l++) {
    const layer = layers[l];
    if (isSettling) restartLayer(instance, layer);
    else advanceLayer(instance, layer, dt, entityId, isListening, isNotifying);
    runRows(instance, layer, isSettling ? SETTLE_ROWS : 1, isSettling);
    if (l === 0 || getLayerWeight(instance, layer) > 0) sampleLayer(data, instance, layer, l === 0);
  }
  for (let i = 0; i < triggerSlots.length; i++) values[triggerSlots[i]] = 0;

  const { parents } = data.rig;
  for (let l = 1; l < layers.length; l++) {
    const layer = layers[l];
    const weight = getLayerWeight(instance, layer);
    if (!(weight > 0)) continue;
    const { isAdditive, isMeshSpace } = layer.layer;
    const mode = isAdditive
      ? isMeshSpace
        ? LAYER_BLEND.ADDITIVE_MESH
        : LAYER_BLEND.ADDITIVE_LOCAL
      : isMeshSpace
        ? LAYER_BLEND.OVERRIDE_MESH
        : LAYER_BLEND.OVERRIDE_LOCAL;
    layerScratch.input[LAYER_INPUT.WEIGHT] = weight;
    blendLayerPose(data.pose, layer.pose, layer.reference, layer.mask, mode, parents, layerScratch);
  }
  return true;
};

/**
 * The graph runtime `setAnimationGraphAsync` sets.
 * @internal
 */
export const animGraphRuntime: AnimGraphRuntime = { attach, evaluate };
