// The animation graph's runtime (p384 Phase 2, G3, G10): a lazy chunk `setAnimationGraphAsync`
// loads. `attach` compiles a graph, binds its clip slots, masks and references to an instance and
// makes its state; `evaluate` runs it each frame from the animation system's evaluator:
// 1. Skipped while the root or an ancestor is hidden; shown again (or new), it settles: every
//    layer restarts at its entry AnimState and runs its rows up to SETTLE_ROWS times with no fade,
//    so it shows the current values at once.
// 2. The character's fact source (`CharacterFacts.ts`) writes its Facts, the waiting action
//    requests their triggers (`AnimActions.ts`, p386 U18); the Vars' timers advance.
// 3. Per layer: its active AnimStates' fades and phases advance (the clips' notifies and events
//    queued as the clip player's), its rows run (the current AnimState's merged with the any-state
//    rows, by priority: the first that holds fires), and its active AnimStates' clips are sampled
//    into its pose, each at its AnimState's weight × its blend weight (an additive AnimState with a
//    reference or a turn of its own taken onto its layer's: `AdditiveRebase.ts`, p386 U27).
//    Its pose is then finished: an `INERTIALIZE` switch's offsets decayed onto it
//    (`Inertialization.ts`) or a `FROZEN` switch's held pose faded over it, and kept as its last
//    output (the next switch's start).
// 4. The action requests are taken or wait on (a switch notes each layer's action as it goes:
//    its start, end or cut, p386 U19); the triggers clear, read or not.
// 5. The layers go over the base by their masks and weights (`PoseLayers.ts`).
// 6. The pose modifiers run on the result (`PoseModifiers.ts`, p385 L12).
// Off screen under an animation LOD (`isAdvanceOnly`, p388 D10) it runs 1-4 without sampling:
// each layer's switches dropped after its rows (no pose to switch from), no combine, no
// modifiers; the first pose back starts its modifiers, tilt and height afresh (`wasAdvanced`).
// A distance-matched AnimState's phase comes from the root's path (`DistanceMatch.ts`, p385 L19),
// and a phase-matched one's from its value (`PhaseMatch.ts`, p385 L30), in its layer's advance.
// The drift's tilt and height (`RootTilt.ts`, `RootHeight.ts`, p385 L26, L35) follow the base
// layer's sample. The drift (`RootDrift.ts`, p385 L18), the visual's yaw against the body's by the
// base layer's current AnimState's yaw mode, runs after the base layer's advance, before its rows
// (they read `yawDrift`); a `CLIP` AnimState's clips are sampled with their root yaw out.
// An AnimState's clips share its normalized phase: each clip's time is the phase × its duration,
// and the phase advances at the weighted mean of the clips' rates (1 / duration), × its speed, so a
// blend space's clips stay in step. A layer keeps ACTIVE_STATES AnimStates: a transition puts its
// target on top at weight 0 (or moves it there from below, its weight and phase kept) and fades it
// in, the others falling in proportion; past ACTIVE_STATES the oldest is dropped, its weight given
// to the next; an `INERTIALIZE` or `FROZEN` switch leaves the target alone at once. Nothing
// allocates per frame: the playbacks, poses and weights are made at the attach, the loops are
// indexed, and the doubles that cross a call go through typed arrays (the frame's advance in
// `syncNumbers[DT]`, a phase in `syncNumbers[PHASE]`, a clip's span in `clipSpan`): V8 boxes a
// double argument or result of a call it doesn't inline, an allocation the bench's sampling sees.
// The debugger's force (`forceState`, p384 G21) enters an AnimState as a row does, a held layer's
// rows not run. Each layer samples, resolves, inertializes and combines its bone list alone
// (`BoneLists.ts`, p388 D6, D7: its mask's bones the instance animates; the base's every bone a
// clip tracks), each playback's clip filtered to it; an animation LOD level's drop takes bones
// out of them at a pose (`updateLodBones`, p388 D11). Over 800 lines: the machine, the frame, the clip set swap and the force share the
// module's switches and scratch (`enterState`, `requestSwitch`, `switchSeconds`), which a split
// would export across a cycle.
import { NOTIFY_SPAN } from '../AnimationNotifies';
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
import { applyAnimationMount } from '../AnimationMount';
import { PRESENTATION, type AnimationData, type ClipPlayback } from '../AnimationTypes';
import {
  accumulateClip,
  blendPoses,
  createPoseAccumulator,
  POSE_INPUT,
  resetPoseAccumulator,
  resolvePose,
} from '../PoseBlend';
import type * as THREE from 'three/webgpu';
import {
  beginActionFrame,
  emitActionEvents,
  noteLayerSwitch,
  resolveActionRequests,
  setRequestTriggers,
} from './AnimActions';
import { createRebaseScratch, rebaseAdditivePose } from './AdditiveRebase';
import {
  getReferencePlayback,
  getStateReferencePlaybacks,
  sampleStateReferences,
} from './AdditiveReferences';
import { sampleClipPose } from '../ClipPoseSample';
import { evaluateAnimValue, evaluateCondition } from './AnimCondition';
import {
  ANIM_MOTION,
  ANIM_TRANSITION_KIND,
  ANIM_YAW,
  compileAnimGraph,
  type CompiledAnimGraph,
} from './AnimGraphCompile';
import {
  ANIM_MODIFIER,
  ACTIVE_STATES,
  ANIM_EVALUATED,
  DISTANCE_MATCH_COUNT,
  DRIFT,
  DRIFT_COUNT,
  LAYER_VALUE,
  LAYER_VALUE_COUNT,
  type AnimGraphInstance,
  type AnimGraphRuntime,
  type AnimLayerInstance,
  TARGET,
  TARGET_FLOATS,
  TRAVEL_COUNT,
  CHARACTER_FACT_NUMBER,
} from './AnimGraphSeam';
import { writeBlend1DWeights, writeBlend2DWeights } from './BlendSpace';
import { getBoneMaskWeights } from './BoneMask';
import { updateBoneLists, updateLodBones } from './BoneLists';
import {
  bindRootCharacter,
  createCharacterFactSource,
  type CharacterFactSource,
  writeCharacterFacts,
} from './CharacterFacts';
import {
  drawVariant,
  getLayerVariants,
  isSameSlot,
  pageClipMetadata,
  registerClipSetMetadata,
  resolveClipSlots,
  type PlaybackBuild,
  type PlaybackCache,
} from './ClipSets';
import { mountOnCharacter } from './CharacterMount';
import { flushFootCasts } from './FootCasts';
import { resolveChoice } from './Phrases';
import {
  advanceStatePhase,
  advanceSyncGroup,
  getMainClip,
  getSyncMarker,
  readStatePosition,
  setStatePosition,
  SYNC_NUMBER,
  SYNC_PLACE,
  setPlaybackTime,
  syncNumbers,
  toClipPhase,
} from './SyncGroups';
import { lwarn } from '../../../utils/Logger';
import {
  applyInertialization,
  createInertialization,
  INERTIA_INPUT,
  isInertializing,
  startInertialization,
  stopInertialization,
} from './Inertialization';
import { blendLayerPose, createLayerBlendScratch, LAYER_BLEND, LAYER_INPUT } from './PoseLayers';
import { applyPoseModifiers, createPoseModifiers, resetPoseModifiers } from './PoseModifiers';
import { readPlaybackYaw, resetDrift, updateDrift } from './RootDrift';
import { updateHeight } from './RootHeight';
import { updateTilt } from './RootTilt';
import {
  advanceDistanceMatches,
  resetTravel,
  startDistanceMatch,
  updateTravel,
} from './DistanceMatch';
import { advancePhaseMatches, startPhaseMatch } from './PhaseMatch';
import { rootValue } from '../RootMotion';
import { getFilteredClip } from '../ClipBinding';

/** How many rows a settling layer may fire in one frame (an entry state to the current one) */
const SETTLE_ROWS = 4;
/** An AnimState fading out under this weight is dropped */
const MIN_WEIGHT = 1e-4;
/** A speed match's clips under this speed (m/s, an idle's) play at their own rate */
const MIN_MATCH_SPEED = 0.05;

const acc = createPoseAccumulator();
const layerScratch = createLayerBlendScratch();
const rebaseScratch = createRebaseScratch();
/** An AnimState's pose on its own, in a crossfade of rebased ones (it grows with the rig) */
let statePose = new Float32Array(0);
/** An AnimState's share of those blended so far, for `blendPoses` */
const stateShare = new Float64Array(1);
/** A `FROZEN` switch's held pose's weight, for `blendPoses` */
const frozenAmount = new Float64Array(1);
/** A layer's active AnimStates' phases before the frame's advance */
const phasesBefore = new Float64Array(ACTIVE_STATES);
/** A clip's phases before and after the frame's advance, for `queueClipEvents` */
const clipSpan = new Float64Array(2);
/** A transition's seconds, for `enterState` and `requestSwitch` */
const switchSeconds = new Float64Array(1);

// --- The attach ---

/** Whether a graph has a `FOOT_LOCK` or a `FOOT_IK`: its playbacks then carry their clips'
 * contacts */
const usesContacts = (graph: CompiledAnimGraph) =>
  graph.modifiers.some(
    ({ type }) => type === ANIM_MODIFIER.FOOT_LOCK || type === ANIM_MODIFIER.FOOT_IK
  );

/** A playback build's warnings told (a synced clip whose markers make no map) */
const warnBuild = ({ warnings }: PlaybackBuild) => {
  for (const warning of warnings) lwarn(`animation graph: ${warning}.`);
};

// p401 D3
/** A graph's IK targets' slots, every one unset */
const createTargetSlots = (graph: CompiledAnimGraph) => {
  const targets = new Float64Array(graph.targets.length * TARGET_FLOATS);
  for (let t = 0; t < graph.targets.length; t++) {
    const o = t * TARGET_FLOATS;
    targets[o + TARGET.READ_X] = NaN;
    targets[o + TARGET.READ_Y] = NaN;
    targets[o + TARGET.READ_Z] = NaN;
  }
  return targets;
};

/** A layer's values: no action playing yet */
const createLayerValues = () => {
  const values = new Float64Array(LAYER_VALUE_COUNT);
  values[LAYER_VALUE.ACTION] = -1;
  return values;
};

const attach: AnimGraphRuntime['attach'] = (data, def, opts) => {
  const { clips, roles, character, mount } = opts;
  let graph: CompiledAnimGraph;
  try {
    graph = compileAnimGraph(def);
  } catch (error) {
    return (error as Error).message;
  }
  const clipSets = Object.entries(opts.clipSets ?? {}).map(([name, set]) => ({ name, set }));
  const slots = resolveClipSlots(graph.slots, clips, clipSets, data.importId);
  if (typeof slots === 'string') return slots;
  const metadata = (__AEK_DEBUG__ && opts.metadata) || pageClipMetadata;
  registerClipSetMetadata(clipSets, data.importId, metadata);

  const inPlace = data.skeletons.length > 0;
  const playbackCache: PlaybackCache = new Map();
  const build: PlaybackBuild = {
    cache: playbackCache,
    inPlace,
    contactRig: usesContacts(graph) ? { rig: data.rig, roles } : null,
    ikCurves: graph.ikCurves.length ? graph.ikCurves : null,
    metadata,
    problems: new Set(),
    warnings: new Set(),
  };
  const { problems } = build;
  const { rig } = data;
  const layers = graph.layers.map((layer, l): AnimLayerInstance | null => {
    const variants = getLayerVariants(build, slots, layer, l, graph.syncGroups);
    let reference: Float32Array | null = null;
    if (layer.isAdditive) {
      reference = rig.restTRS;
      if (layer.referenceSlot >= 0) {
        const playback = getReferencePlayback(build, slots, layer, l);
        if (playback) reference = sampleClipPose(data, playback, layer.referenceTime, null);
      }
    }
    const stateReferencePlaybacks = getStateReferencePlaybacks(build, slots, layer, l);
    if (problems.size) return null;
    const hasFrozen = layer.rows.some((rows) =>
      rows.some((row) => row.kind === ANIM_TRANSITION_KIND.FROZEN)
    );
    return {
      layer,
      mask: layer.mask ? getBoneMaskWeights(layer.mask, rig, roles, layer.maskName!) : null,
      reference,
      stateReferences: sampleStateReferences(data, layer, variants, stateReferencePlaybacks, null),
      turns: layer.hasRebase ? new Float64Array(layer.states.length) : null,
      pose: l === 0 ? data.pose : new Float32Array(rig.restTRS.length),
      activeStates: new Int16Array(ACTIVE_STATES),
      activeWeights: new Float64Array(ACTIVE_STATES),
      activePhases: new Float64Array(ACTIVE_STATES),
      activeCount: 0,
      values: createLayerValues(),
      playbacks: variants.map((state) => state.map((options) => options[0])),
      variants,
      pointWeights: layer.states.map((state) => new Float32Array(state.slots.length).fill(1)),
      stateRates: new Float64Array(layer.states.length).fill(1),
      strideRatios: new Float64Array(layer.states.length).fill(1),
      distanceMatches: layer.hasDistanceMatch
        ? new Float64Array(layer.states.length * DISTANCE_MATCH_COUNT)
        : null,
      lastRow: -1,
      previous: new Float32Array(rig.restTRS.length),
      beforePrevious: new Float32Array(rig.restTRS.length),
      inertia: createInertialization(rig.parents.length),
      frozen: hasFrozen ? new Float32Array(rig.restTRS.length) : null,
      bones: null,
    };
  });
  if (problems.size) return [...problems].join('; ');
  const modifiers = createPoseModifiers(graph, rig, roles, opts);
  if (typeof modifiers === 'string') return modifiers;
  warnBuild(build);
  for (const warning of modifiers.warnings) lwarn(`animation graph: ${warning}.`);

  // A character without its controller yet (its create still settling) is bound once it has it
  const waitsForController = !!character && !character.controller;
  let characterSource: CharacterFactSource | null = null;
  if (character && !waitsForController) {
    const { source, problems: factProblems } = createCharacterFactSource(graph, character);
    for (const problem of factProblems) lwarn(`animation graph of "${character.id}": ${problem}.`);
    characterSource = source;
  }
  const instance: AnimGraphInstance = {
    graph,
    entityId: opts.entityId ?? -1,
    actionWaits: new Float64Array(graph.actions.length).fill(-1),
    actionsWaiting: 0,
    actionStarts: new Uint8Array(graph.actions.length),
    character: characterSource,
    characterRoot: waitsForController
      ? character!.entityId
      : character
        ? -1
        : opts.characterRoot ?? -1,
    values: graph.initialValues.slice(),
    stack: new Float64Array(graph.stackSize),
    layers: layers as AnimLayerInstance[],
    modifiers: modifiers.modifiers,
    targets: createTargetSlots(graph),
    lateTargets: 0,
    modifierMesh: modifiers.mesh,
    morphScratch: new Float32Array(rig.restWeights.length),
    inPlace,
    clipSets,
    clips,
    slots,
    playbackCache,
    metadata,
    streamName: `anim:${character?.id ?? opts.id ?? data.importId}`,
    roles,
    visualScale: data.presentation ? data.presentation.values[PRESENTATION.SCALE] : 1,
    mount,
    needsSettle: true,
    wasAdvanced: false,
    fullBones: [],
    lodBones: null,
    lodBonesFor: null,
    needsFullBones: true,
    drift: new Float64Array(DRIFT_COUNT),
    travel: new Float64Array(TRAVEL_COUNT),
  };
  updateBoneLists(
    data,
    instance,
    instance.layers.map((layer) => layer.variants)
  );
  data.player.playbacks.length = 0;
  data.player.dirty = true;
  data.graph = instance;
  // The mount: on the character's body now, or once a create binds it, else the mount as given
  if (character && !waitsForController) mountOnCharacter(data, character, mount);
  else if (mount && instance.characterRoot < 0) applyAnimationMount(data, mount);
  // The drift shows through the presentation: without a mount, one at the root's origin (a
  // character's is made with its mount)
  if (graph.usesDrift && !data.presentation && instance.characterRoot < 0 && !character) {
    applyAnimationMount(data, null);
  }
  return null;
};

// --- The machine ---

/** A layer's weight over the layers under it, 0-1: as applied this frame (`updateLayerWeight`) */
const getLayerWeight = (layer: AnimLayerInstance) => layer.values[LAYER_VALUE.WEIGHT];

// p386 U3: a layer's weight eased toward its value
/** Moves a layer's applied weight toward its weight's value (clamped 0-1) at its `weightRate`, by
 * this frame's `dt` (`syncNumbers`); a settle, or no blend time, puts it there */
const updateLayerWeight = (
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  isSettling: boolean
) => {
  const { weight, weightSlot, weightRate } = layer.layer;
  const value = weightSlot >= 0 ? instance.values[weightSlot] : weight;
  const target = value > 1 ? 1 : value > 0 ? value : 0;
  const { values } = layer;
  if (isSettling || weightRate === Infinity) {
    values[LAYER_VALUE.WEIGHT] = target;
    return;
  }
  const current = values[LAYER_VALUE.WEIGHT];
  const step = weightRate * syncNumbers[SYNC_NUMBER.DT];
  values[LAYER_VALUE.WEIGHT] =
    target > current
      ? current + step < target
        ? current + step
        : target
      : current - step > target
        ? current - step
        : target;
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

// p385 L14, L15
/** An AnimState's speed match: the rate that moves its clips, by their blend weights, at its
 * `match` value, clamped, and the share past the clamp as its stride ratio; with its layer's
 * `STRIDE_WARP` at a weight, the stride ratio clamped to the warp's and the rate past its own clamp
 * by the rest (a faster rate where the legs can't stride further) */
const writeStateRate = (
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  stateIndex: number
) => {
  const state = layer.layer.states[stateIndex];
  if (state.matchSlot < 0) return;
  const playbacks = layer.playbacks[stateIndex];
  const weights = layer.pointWeights[stateIndex];
  let clipSpeed = 0;
  for (let i = 0; i < playbacks.length; i++) clipSpeed += weights[i] * playbacks[i].rootSpeed!;
  clipSpeed *= instance.visualScale;
  let rate = 1;
  let stride = 1;
  if (clipSpeed >= MIN_MATCH_SPEED) {
    const wanted = instance.values[state.matchSlot] / clipSpeed;
    const { matchMin, matchMax } = state;
    rate = wanted < matchMin ? matchMin : wanted > matchMax ? matchMax : wanted;
    stride = wanted / rate;
    const warp = layer.layer.strideWarp;
    if (warp >= 0 && stride !== 1) {
      const { weight, weightSlot, strideMin, strideMax } = instance.graph.modifiers[warp];
      if ((weightSlot >= 0 ? instance.values[weightSlot] : weight) > 0) {
        const clamped = stride < strideMin ? strideMin : stride > strideMax ? strideMax : stride;
        if (clamped !== stride) {
          stride = clamped;
          rate = wanted / stride;
        }
      }
    }
  }
  layer.stateRates[stateIndex] = rate;
  layer.strideRatios[stateIndex] = stride;
};

/** Draws an AnimState's variants: each clip position with several its clip for this time */
const drawVariants = (
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  stateIndex: number
) => {
  const options = layer.variants[stateIndex];
  const { slots } = layer.layer.states[stateIndex];
  for (let i = 0; i < options.length; i++) {
    if (options[i].length < 2) continue;
    layer.playbacks[stateIndex][i] =
      options[i][drawVariant(instance.slots[slots[i]], instance.streamName)];
  }
};

/** Enters an AnimState: its `onEnter` Vars set, its blend weights, the time in it from 0, and
 * when it starts afresh (not back from fading out) its variants drawn and its turn read */
const startState = (
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  stateIndex: number,
  isFresh: boolean
) => {
  const { onEnterSlots, onEnterValues } = layer.layer.states[stateIndex];
  for (let i = 0; i < onEnterSlots.length; i++) instance.values[onEnterSlots[i]] = onEnterValues[i];
  if (isFresh) drawVariants(instance, layer, stateIndex);
  if (isFresh && layer.turns) {
    const { turn, turnSlot } = layer.layer.states[stateIndex];
    layer.turns[stateIndex] = turnSlot >= 0 ? instance.values[turnSlot] : turn;
  }
  if (isFresh && layer.distanceMatches) startDistanceMatch(instance, layer, stateIndex);
  if (isFresh && layer.layer.hasPhaseMatch) startPhaseMatch(instance, layer);
  layer.values[LAYER_VALUE.TIME_IN_STATE] = 0;
  writePointWeights(instance, layer, stateIndex);
};

/** Drops a layer's switches and its history: its next pose is shown as sampled, and kept */
const clearSwitches = (layer: AnimLayerInstance) => {
  const { values } = layer;
  values[LAYER_VALUE.HISTORY] = 0;
  values[LAYER_VALUE.INERTIALIZE] = 0;
  values[LAYER_VALUE.FROZEN_WEIGHT] = 0;
  stopInertialization(layer.inertia);
};

/** A layer back in its entry AnimState alone (the action its current one played cut) */
const restartLayer = (instance: AnimGraphInstance, layer: AnimLayerInstance) => {
  const left = layer.activeCount > 0 ? layer.activeStates[layer.activeCount - 1] : -1;
  layer.activeStates[0] = layer.layer.entry;
  layer.activeWeights[0] = 1;
  layer.activePhases[0] = layer.layer.states[layer.layer.entry].startPhase;
  layer.activeCount = 1;
  layer.values[LAYER_VALUE.FADE_RATE] = 0;
  layer.lastRow = -1;
  clearSwitches(layer);
  startState(instance, layer, layer.layer.entry, true);
  noteLayerSwitch(instance, layer, left, false, layer.layer.entry);
};

/** An `INERTIALIZE` or `FROZEN` switch over `switchSeconds[0]` seconds from the layer's last
 * output (none before it has one) */
const requestSwitch = (layer: AnimLayerInstance, kind: number) => {
  const duration = switchSeconds[0];
  const { values, inertia, frozen } = layer;
  if (values[LAYER_VALUE.HISTORY] === 0) return;
  // Each starts from the output as shown, the other's switch in it
  if (kind === ANIM_TRANSITION_KIND.INERTIALIZE) {
    inertia.input[INERTIA_INPUT.DURATION] = duration;
    values[LAYER_VALUE.INERTIALIZE] = 1;
    values[LAYER_VALUE.FROZEN_WEIGHT] = 0;
  } else if (frozen) {
    frozen.set(layer.previous);
    values[LAYER_VALUE.FROZEN_WEIGHT] = 1;
    values[LAYER_VALUE.FROZEN_RATE] = 1 / duration;
    values[LAYER_VALUE.INERTIALIZE] = 0;
    stopInertialization(inertia);
  }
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

/** A transition into an AnimState over `switchSeconds[0]` seconds by its kind (0, `INERTIALIZE`
 * and `FROZEN`: the others dropped at once) */
const enterState = (
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  stateIndex: number,
  kind: number
) => {
  const duration = switchSeconds[0];
  const { activeStates, activeWeights, activePhases } = layer;
  const { states } = layer.layer;
  // The source's point of its sync group's cycle, for a target of the group to land on
  const source = layer.activeCount - 1;
  const left = source >= 0 ? activeStates[source] : -1;
  // Left at its end: its action ends rather than being cut (p386 U19)
  const isEnded = left >= 0 && states[left].loop === 'ONCE' && activePhases[source] >= 1;
  const sourceGroup = source >= 0 ? states[activeStates[source]].syncGroup : -1;
  if (sourceGroup >= 0) readStatePosition(layer, source);
  const sourcePosition = sourceGroup >= 0 ? syncNumbers[SYNC_NUMBER.POSITION] : 0;
  let k = -1;
  for (let j = 0; j < layer.activeCount; j++) if (activeStates[j] === stateIndex) k = j;
  let weight = 0;
  let phase = 0;
  const isFadingOut = k >= 0 && k < layer.activeCount - 1;
  if (isFadingOut) {
    // Fading out: back on top, its weight and phase kept
    weight = activeWeights[k];
    phase = activePhases[k];
    removeActive(layer, k);
  } else if (k >= 0) {
    // The current one again: from its start
    weight = activeWeights[k];
    phase = states[stateIndex].startPhase;
    removeActive(layer, k);
  } else {
    phase = states[stateIndex].startPhase;
    if (layer.activeCount === ACTIVE_STATES) {
      activeWeights[1] += activeWeights[0];
      removeActive(layer, 0);
    }
  }
  const top = layer.activeCount++;
  activeStates[top] = stateIndex;
  activeWeights[top] = weight;
  activePhases[top] = phase;
  const isCrossfade = kind === ANIM_TRANSITION_KIND.CROSSFADE;
  if (duration > 0 && weight < 1 && isCrossfade) {
    layer.values[LAYER_VALUE.FADE_RATE] = 1 / duration;
  } else {
    activeStates[0] = stateIndex;
    activeWeights[0] = 1;
    activePhases[0] = phase;
    layer.activeCount = 1;
    layer.values[LAYER_VALUE.FADE_RATE] = 0;
  }
  if (duration > 0 && !isCrossfade) requestSwitch(layer, kind);
  // The drift's tilt blends over the base layer's switch
  if (layer === instance.layers[0]) {
    instance.drift[DRIFT.TILT_RATE] = duration > 0 ? 1 / duration : Infinity;
  }
  startState(instance, layer, stateIndex, !isFadingOut);
  noteLayerSwitch(instance, layer, left, isEnded, stateIndex);
  if (k < 0 && sourceGroup >= 0 && states[stateIndex].syncGroup === sourceGroup) {
    syncNumbers[SYNC_NUMBER.POSITION] = sourcePosition;
    setStatePosition(layer, layer.activeCount - 1, SYNC_PLACE.LAND);
  }
};

/** Runs a layer's rows: up to `maxFires` transitions, each from the AnimState the last entered */
const runRows = (
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  maxFires: number,
  isSettling: boolean
) => {
  if (layer.values[LAYER_VALUE.HELD] > 0) return;
  const { graph, values, stack } = instance;
  for (let fire = 0; fire < maxFires; fire++) {
    const top = layer.activeCount - 1;
    const timeInState = layer.values[LAYER_VALUE.TIME_IN_STATE];
    const phase = layer.activePhases[top];
    values[graph.timeInStateSlot] = timeInState;
    values[graph.phaseSlot] = phase;
    values[graph.syncMarkerSlot] = getSyncMarker(layer, graph.syncGroups);
    const rows = layer.layer.rows[layer.activeStates[top]];
    let fired = -1;
    let to = -1;
    let duration = 0;
    let kind = 0;
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      if (timeInState < row.minTimeInState) continue;
      if (row.exitPhase >= 0 && phase < row.exitPhase) continue;
      if (row.condition && !evaluateCondition(row.condition, values, stack)) continue;
      ({ to, duration, kind } = row);
      if (row.choice >= 0) {
        // A Phrase's start or stop: the candidate that holds (none: the row doesn't fire)
        const marker = values[graph.syncMarkerSlot];
        const candidate = resolveChoice(layer.layer.choices[row.choice], values, stack, marker);
        if (!candidate) continue;
        to = candidate.to;
        if (candidate.duration >= 0) duration = candidate.duration;
        if (candidate.kind >= 0) kind = candidate.kind;
      }
      fired = r;
      break;
    }
    if (fired < 0) return;
    switchSeconds[0] = isSettling ? 0 : duration;
    enterState(instance, layer, to, kind);
    layer.lastRow = rows[fired].index;
  }
};

/** Queues a playback's notifies and its loop or end event for its advance over `clipSpan`, from
 * one clip phase to the next */
const queueClipEvents = (
  playback: ClipPlayback,
  data: AnimationData,
  entityId: number,
  isListening: boolean,
  isNotifying: boolean
) => {
  const from = clipSpan[0];
  const to = clipSpan[1];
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
    queueNotifies(entityId, playback, data);
  }
  if (!isListening) return;
  if (loop === 'ONCE') {
    if ((from < 1 && to >= 1) || (from > 0 && to <= 0)) queueEvent(entityId, playback, EVENT_END);
  } else if (Math.floor(to) !== Math.floor(from)) {
    queueEvent(entityId, playback, EVENT_LOOP);
  }
};

/** A layer's fades, phases and time in its AnimState advanced by `syncNumbers[DT]`, its clips'
 * notifies and events queued */
const advanceLayer = (
  data: AnimationData,
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  entityId: number,
  isListening: boolean,
  isNotifying: boolean
) => {
  const dt = syncNumbers[SYNC_NUMBER.DT];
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

  // The phases: a sync group's together, the others each at its own rate
  const { states } = layer.layer;
  const count = layer.activeCount;
  for (let k = 0; k < count; k++) {
    writePointWeights(instance, layer, activeStates[k]);
    writeStateRate(instance, layer, activeStates[k]);
    phasesBefore[k] = activePhases[k];
  }
  let synced = 0;
  for (let k = 0; k < count; k++) {
    if (synced & (1 << k)) continue;
    if (states[activeStates[k]].syncGroup >= 0) {
      synced |= advanceSyncGroup(layer, k, instance.values);
    } else advanceStatePhase(layer, k, instance.values);
    if (states[activeStates[k]].loop === 'ONCE') {
      const phase = activePhases[k];
      activePhases[k] = phase < 0 ? 0 : phase > 1 ? 1 : phase;
    }
  }
  // A distance match's phase is its distance's (p385 L19)
  if (layer.distanceMatches) advanceDistanceMatches(instance, layer, phasesBefore);
  // A phase match's phase is its value's (p385 L30)
  if (layer.layer.hasPhaseMatch) advancePhaseMatches(instance, layer, phasesBefore);

  const layerWeight = getLayerWeight(layer);
  for (let k = 0; k < count; k++) {
    const stateIndex = activeStates[k];
    const state = states[stateIndex];
    const from = phasesBefore[k];
    const to = activePhases[k];
    const playbacks = layer.playbacks[stateIndex];
    const weights = layer.pointWeights[stateIndex];
    // A blend's notifies are its heaviest clip's, at the AnimState's share (p385 L8): one footstep
    // a plant whatever the blend's weights
    const main = playbacks.length > 1 ? getMainClip(layer, stateIndex) : 0;
    const stateWeight = layerWeight * activeWeights[k];
    for (let i = 0; i < playbacks.length; i++) {
      const playback = playbacks[i];
      const weight = stateWeight * weights[i];
      playback.values[PLAYBACK.WEIGHT] = weight;
      if (weight > 0 && to !== from) {
        syncNumbers[SYNC_NUMBER.PHASE] = from;
        toClipPhase(state, playback);
        clipSpan[0] = syncNumbers[SYNC_NUMBER.PHASE];
        syncNumbers[SYNC_NUMBER.PHASE] = to;
        toClipPhase(state, playback);
        clipSpan[1] = syncNumbers[SYNC_NUMBER.PHASE];
        notifySpan[NOTIFY_SPAN.WEIGHT] = stateWeight;
        queueClipEvents(playback, data, entityId, isListening, isNotifying && i === main);
      }
    }
  }
  values[LAYER_VALUE.TIME_IN_STATE] += dt;
};

/** Adds the active AnimState at `k`'s clips to the accumulator (its root in place, its clips at
 * their times), at its weight, or at 1 when it's sampled alone */
const accumulateState = (
  data: AnimationData,
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  k: number,
  isAlone: boolean
) => {
  const { input } = acc;
  input[POSE_INPUT.IN_PLACE] = instance.inPlace ? 1 : 0;
  const stateIndex = layer.activeStates[k];
  const state = layer.layer.states[stateIndex];
  const stateWeight = isAlone ? 1 : layer.activeWeights[k];
  const playbacks = layer.playbacks[stateIndex];
  const weights = layer.pointWeights[stateIndex];
  const isClipYaw = state.yaw === ANIM_YAW.CLIP;
  for (let i = 0; i < playbacks.length; i++) {
    const playback = playbacks[i];
    const { values } = playback;
    syncNumbers[SYNC_NUMBER.PHASE] = layer.activePhases[k];
    setPlaybackTime(state, playback);
    const weight = stateWeight * weights[i];
    if (!(weight > 0)) continue;
    const bound = playback.bound ?? (playback.bound = getBoundClip(playback, data));
    const { bones } = layer;
    let clip = bound;
    if (bones) {
      if (playback.listedFor !== bones) {
        playback.listed = getFilteredClip(bound, bones);
        playback.listedFor = bones;
      }
      clip = playback.listed!;
    }
    input[POSE_INPUT.TIME] = bound.start + values[PLAYBACK.TIME];
    input[POSE_INPUT.WEIGHT] = weight;
    // A CLIP AnimState's turn is the drift's
    if (isClipYaw) {
      readPlaybackYaw(playback);
      input[POSE_INPUT.YAW] = rootValue[0];
    } else input[POSE_INPUT.YAW] = 0;
    accumulateClip(acc, clip);
  }
};

/** Whether an active AnimState of a layer is taken onto its layer's reference */
const isRebasing = (layer: AnimLayerInstance) => {
  const { states } = layer.layer;
  for (let k = 0; k < layer.activeCount; k++) {
    if (states[layer.activeStates[k]].isRebased) return true;
  }
  return false;
};

// p386 U27
/** Samples an additive layer whose active AnimStates have references or turns of their own: each
 * AnimState on its own against its reference, taken onto the layer's, then blended by their
 * weights */
const sampleRebasedLayer = (
  data: AnimationData,
  instance: AnimGraphInstance,
  layer: AnimLayerInstance
) => {
  const { states, isMeshSpace } = layer.layer;
  const layerReference = layer.reference!;
  if (statePose.length < layer.pose.length) statePose = new Float32Array(layer.pose.length);
  let total = 0;
  for (let k = 0; k < layer.activeCount; k++) {
    const stateIndex = layer.activeStates[k];
    const reference =
      layer.playbacks[stateIndex][0].reference ??
      layer.stateReferences![stateIndex] ??
      layerReference;
    resetPoseAccumulator(acc, data.rig, reference);
    accumulateState(data, instance, layer, k, true);
    const weight = layer.activeWeights[k];
    if (!(weight > 0)) continue;
    const pose = total > 0 ? statePose : layer.pose;
    resolvePose(acc, pose, instance.morphScratch, layer.bones ?? undefined);
    if (states[stateIndex].isRebased) {
      rebaseAdditivePose(
        pose,
        reference,
        layerReference,
        layer.turns!,
        stateIndex,
        isMeshSpace,
        data.rig.parents,
        rebaseScratch,
        layer.bones
      );
    }
    total += weight;
    if (pose === layer.pose) continue;
    stateShare[0] = weight / total;
    blendPoses(layer.pose, pose, stateShare, layer.pose, layer.bones);
  }
};

/** Samples a layer's active AnimStates' clips into its pose (the base's morph target weights into
 * the instance's) */
const sampleLayer = (
  data: AnimationData,
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  isBase: boolean
) => {
  if (layer.layer.hasRebase && isRebasing(layer)) {
    sampleRebasedLayer(data, instance, layer);
    return;
  }
  resetPoseAccumulator(acc, data.rig, layer.reference ?? undefined);
  for (let k = 0; k < layer.activeCount; k++) accumulateState(data, instance, layer, k, false);
  resolvePose(
    acc,
    layer.pose,
    isBase ? data.morphWeights : instance.morphScratch,
    layer.bones ?? undefined
  );
};

/** A layer's sampled pose finished (the frame's advance `syncNumbers[DT]`): a switch's offsets or
 * held pose over it, then kept as its last output (a settle's twice: no velocity) */
const finishLayerPose = (layer: AnimLayerInstance, isSettling: boolean) => {
  const dt = syncNumbers[SYNC_NUMBER.DT];
  const { values, inertia, pose } = layer;
  if (values[LAYER_VALUE.INERTIALIZE]) {
    values[LAYER_VALUE.INERTIALIZE] = 0;
    const hasVelocity = values[LAYER_VALUE.HISTORY] > 1;
    inertia.input[INERTIA_INPUT.PREVIOUS_DT] = hasVelocity ? values[LAYER_VALUE.PREVIOUS_DT] : 0;
    startInertialization(
      inertia,
      layer.previous,
      hasVelocity ? layer.beforePrevious : layer.previous,
      pose,
      layer.mask,
      layer.bones
    );
  }
  if (isInertializing(inertia)) {
    inertia.input[INERTIA_INPUT.DT] = dt;
    applyInertialization(inertia, pose, layer.bones);
  }
  let frozenWeight = values[LAYER_VALUE.FROZEN_WEIGHT];
  if (frozenWeight > 0) {
    frozenWeight -= values[LAYER_VALUE.FROZEN_RATE] * dt;
    values[LAYER_VALUE.FROZEN_WEIGHT] = frozenWeight > 0 ? frozenWeight : 0;
    if (frozenWeight > 0) {
      frozenAmount[0] = frozenWeight;
      blendPoses(pose, layer.frozen!, frozenAmount, pose, layer.bones);
    }
  }
  if (isSettling) {
    layer.previous.set(pose);
    layer.beforePrevious.set(pose);
    values[LAYER_VALUE.HISTORY] = 2;
    values[LAYER_VALUE.PREVIOUS_DT] = 0;
  } else if (dt > 0) {
    const older = layer.beforePrevious;
    layer.beforePrevious = layer.previous;
    layer.previous = older;
    older.set(pose);
    values[LAYER_VALUE.HISTORY] = values[LAYER_VALUE.HISTORY] > 0 ? 2 : 1;
    values[LAYER_VALUE.PREVIOUS_DT] = dt;
  }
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
  isNotifying,
  isAdvanceOnly
) => {
  const instance = data.graph!;
  if (!isShown(data.root)) {
    instance.needsSettle = true;
    return ANIM_EVALUATED.HIDDEN;
  }
  const { player } = data;
  const dt = player.paused && !(player.stepSeconds > 0) ? 0 : stepDelta[0];
  syncNumbers[SYNC_NUMBER.DT] = dt;
  const { graph, values, layers } = instance;
  const { timerSlots, triggerSlots } = graph;
  const isSettling = instance.needsSettle;
  if (instance.characterRoot >= 0) bindRootCharacter(world, data, instance);
  const { character } = instance;
  if (character) {
    character.numbers[CHARACTER_FACT_NUMBER.DELTA] = dt;
    writeCharacterFacts(character, values, world, data.root, isSettling);
  }
  // The actions' waiting requests (p386 U18)
  setRequestTriggers(instance);
  for (let i = 0; i < timerSlots.length; i++) values[timerSlots[i]] += dt;
  // The values' expressions, from this frame's Facts and Vars
  const { expressions } = graph;
  for (let i = 0; i < expressions.length; i++) {
    const expression = expressions[i];
    evaluateAnimValue(expression.program, values, instance.stack);
    values[expression.slot] = instance.stack[0];
  }

  instance.needsSettle = false;
  // Its animation LOD level's bone lists (p388 D11); a settle and the first pose after an
  // off-screen advance pose every bone, so a dropped one holds a pose of now
  if (!isAdvanceOnly) {
    if (isSettling || instance.wasAdvanced) instance.needsFullBones = true;
    updateLodBones(data, instance);
  }
  if (isSettling && graph.usesDrift) resetDrift(data, instance);
  if (isSettling) resetPoseModifiers(instance);
  // Posed again after an animation LOD's off-screen advance (p388 D10): what follows the pose
  // starts afresh, as at a settle (its modifiers' holds, the tilt and the height at once)
  if (instance.wasAdvanced && !isAdvanceOnly) {
    instance.wasAdvanced = false;
    resetPoseModifiers(instance);
    instance.drift[DRIFT.TILT_RATE] = Infinity;
    instance.drift[DRIFT.HAS_HEIGHT] = 0;
  }
  if (graph.usesDistance) {
    if (isSettling) resetTravel(instance);
    updateTravel(data, instance);
  }
  for (let l = 0; l < layers.length; l++) {
    const layer = layers[l];
    updateLayerWeight(instance, layer, isSettling);
    // A held layer keeps the AnimState the debugger forced
    const isAdvanced = !(isSettling && layer.values[LAYER_VALUE.HELD] === 0);
    if (isAdvanced) advanceLayer(data, instance, layer, entityId, isListening, isNotifying);
    else restartLayer(instance, layer);
    // The drift by what played this frame's advance (a settle's: nothing played)
    if (l === 0 && graph.usesDrift) {
      updateDrift(data, instance, isAdvanced ? phasesBefore : layer.activePhases);
    }
    runRows(instance, layer, isSettling ? SETTLE_ROWS : 1, isSettling);
    if (isAdvanceOnly) {
      // Off screen (p388 D10): no pose, so no switch from one; the first pose back is as sampled
      if (layer.values[LAYER_VALUE.HISTORY] > 0) clearSwitches(layer);
      continue;
    }
    if (l === 0 || getLayerWeight(layer) > 0) {
      sampleLayer(data, instance, layer, l === 0);
      finishLayerPose(layer, isSettling);
      // The tilt by the AnimState its rows left, its clip's time as sampled
      if (l === 0 && graph.usesTilt) updateTilt(data, instance);
      // The height after the tilt: the drift's move is theirs together
      if (l === 0 && graph.usesHeight) updateHeight(data, instance);
    } else if (layer.values[LAYER_VALUE.HISTORY] > 0) {
      // Not shown: its next pose is shown as sampled
      clearSwitches(layer);
    }
  }
  resolveActionRequests(instance);
  for (let i = 0; i < triggerSlots.length; i++) values[triggerSlots[i]] = 0;
  if (isAdvanceOnly) {
    instance.wasAdvanced = true;
    return ANIM_EVALUATED.ADVANCED;
  }

  const { parents } = data.rig;
  for (let l = 1; l < layers.length; l++) {
    const layer = layers[l];
    const weight = getLayerWeight(layer);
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
    blendLayerPose(
      data.pose,
      layer.pose,
      layer.reference,
      layer.mask,
      mode,
      parents,
      layerScratch,
      layer.bones
    );
  }
  if (instance.modifierMesh) applyPoseModifiers(world, data, instance);
  return ANIM_EVALUATED.POSED;
};

// --- Clip sets ---

/** Whether a layer's active AnimStates play a clip position that changed */
const isShownChanged = (layer: AnimLayerInstance, changed: readonly boolean[][]) => {
  for (let k = 0; k < layer.activeCount; k++) {
    if (changed[layer.activeStates[k]].some(Boolean)) return true;
  }
  return false;
};

const setClipSet: AnimGraphRuntime['setClipSet'] = (data, name, set, blend) => {
  const instance = data.graph!;
  const { graph, layers } = instance;
  const clipSets = instance.clipSets.slice();
  const k = clipSets.findIndex((entry) => entry.name === name);
  if (set) {
    if (k >= 0) clipSets[k] = { name, set };
    else clipSets.push({ name, set });
  } else if (k < 0) {
    return `no clip set "${name}"`;
  } else clipSets.splice(k, 1);
  const slots = resolveClipSlots(graph.slots, instance.clips, clipSets, data.importId);
  if (typeof slots === 'string') return slots;
  registerClipSetMetadata(clipSets, data.importId, instance.metadata);
  const build: PlaybackBuild = {
    cache: instance.playbackCache,
    inPlace: instance.inPlace,
    contactRig: usesContacts(graph) ? { rig: data.rig, roles: instance.roles } : null,
    ikCurves: graph.ikCurves.length ? graph.ikCurves : null,
    metadata: instance.metadata,
    problems: new Set(),
    warnings: new Set(),
  };
  const variants = layers.map((layer, l) =>
    getLayerVariants(build, slots, layer.layer, l, graph.syncGroups)
  );
  const references = layers.map((layer, l) =>
    layer.layer.referenceSlot >= 0 &&
    !isSameSlot(instance.slots[layer.layer.referenceSlot], slots[layer.layer.referenceSlot])
      ? getReferencePlayback(build, slots, layer.layer, l)
      : undefined
  );
  const stateReferences = layers.map((layer, l) =>
    getStateReferencePlaybacks(build, slots, layer.layer, l)
  );
  if (build.problems.size) return [...build.problems].join('; ');
  warnBuild(build);

  // Every clip found: the change made. The lists first: a bone a list takes in gets its history
  // before a switch below starts from it
  updateBoneLists(data, instance, variants);
  const isSlotChanged = graph.slots.map(
    (_, slot) => !isSameSlot(instance.slots[slot], slots[slot])
  );
  instance.clipSets.length = 0;
  instance.clipSets.push(...clipSets);
  instance.slots = slots;
  layers.forEach((layer, l) => {
    const changed = layer.layer.states.map((state) =>
      Array.from(state.slots, (slot) => isSlotChanged[slot])
    );
    if (blend > 0 && isShownChanged(layer, changed)) {
      switchSeconds[0] = blend;
      requestSwitch(layer, ANIM_TRANSITION_KIND.INERTIALIZE);
    }
    // A changed position's clip (a variant drawn): the AnimStates' phases kept
    changed.forEach((positions, s) =>
      positions.forEach((isChanged, i) => {
        if (!isChanged) return;
        const options = variants[l][s][i];
        const slot = slots[layer.layer.states[s].slots[i]];
        layer.variants[s][i] = options;
        layer.playbacks[s][i] =
          options[options.length > 1 ? drawVariant(slot, instance.streamName) : 0];
      })
    );
    const reference = references[l];
    if (reference && layer.reference) {
      sampleClipPose(data, reference, layer.layer.referenceTime, layer.reference);
    }
    layer.stateReferences = sampleStateReferences(
      data,
      layer.layer,
      variants[l],
      stateReferences[l],
      layer.stateReferences
    );
  });
  data.player.dirty = true;
  return null;
};

// --- The debugger's force (p384 G21) ---

const forceState: AnimGraphRuntime['forceState'] = (data, layerIndex, stateIndex, hold) => {
  const instance = data.graph;
  const layer = instance?.layers[layerIndex];
  if (!instance || !layer) return `no layer ${layerIndex}`;
  if (stateIndex >= layer.layer.states.length) return `no AnimState ${stateIndex}`;
  layer.values[LAYER_VALUE.HELD] = hold ? 1 : 0;
  if (stateIndex < 0) return null;
  switchSeconds[0] = 0;
  enterState(instance, layer, stateIndex, ANIM_TRANSITION_KIND.CROSSFADE);
  layer.lastRow = -1;
  data.player.dirty = true;
  return null;
};

/**
 * The graph runtime `setAnimationGraphAsync` sets.
 * @internal
 */
export const animGraphRuntime: AnimGraphRuntime = {
  attach,
  evaluate,
  setClipSet,
  forceState,
  beginActionFrame,
  emitActionEvents,
  endFrame: flushFootCasts,
};
