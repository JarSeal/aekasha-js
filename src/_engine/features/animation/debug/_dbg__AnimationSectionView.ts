// The Animation section's view (p384 G8, G21): what its rows show, read from the instance at the
// window's update (`updateAnimationView`) into arrays made at the build, so a frozen window keeps
// the last read and a refresh reads no live data. The rows format it (`formatX`) on the grid's
// refresh. No DOM: the section (`_dbg__AnimationSection.ts`) and its tests read it.
import { LOD_NUMBER } from '../AnimationLod';
import { PLAYBACK } from '../AnimationPlayer';
import type { AnimationData } from '../AnimationTypes';
import {
  ANIM_HEIGHT,
  ANIM_TILT,
  ANIM_TRANSITION_KIND,
  ANIM_YAW,
  type CompiledAnimLayer,
  type CompiledAnimTransition,
} from '../graph/AnimGraphCompile';
import {
  ANIM_MODIFIER,
  ACTIVE_STATES,
  ANIM_VALUE_KIND,
  DRIFT,
  DRIFT_COUNT,
  LAYER_VALUE,
  MODIFIER_VALUE,
  MODIFIER_VALUE_COUNT,
  TARGET,
  TARGET_FLOATS,
  TARGET_SOURCE,
  type AnimGraphInstance,
  type AnimLayerInstance,
} from '../graph/AnimGraphSeam';
import { INERTIA_INPUT, isInertializing } from '../graph/Inertialization';
import { LOOK_BEHIND } from '../graph/PoseModifierCompile';
import { getSyncMarker } from '../graph/SyncGroups';
import type { EventRecord } from '../../../kernel/events/debug/_dbg__EventRecorder';

const KIND_NAMES = Object.keys(ANIM_TRANSITION_KIND) as (keyof typeof ANIM_TRANSITION_KIND)[];

/** A layer as last read: its active AnimStates (oldest first), their clips' shares, its switches
 * and its rows. */
export type AnimationLayerView = {
  readonly layer: CompiledAnimLayer;
  /** Each compiled row by its index (the table's, then a Phrase's generated rows) */
  readonly rowsByIndex: ReadonlyMap<number, CompiledAnimTransition>;
  readonly states: Int16Array;
  readonly weights: Float64Array;
  readonly phases: Float64Array;
  count: number;
  /** The layer's weight as applied, and its value (a number, or its Fact's, Var's or expression's)
   * that the applied one eases toward by the layer's `weightBlendTime` */
  layerWeight: number;
  layerTarget: number;
  timeInState: number;
  fadeRate: number;
  /** An inertialization's seconds left, 0 for none */
  inertiaLeft: number;
  /** A `FROZEN` switch's held pose's weight, 0 for none */
  frozenWeight: number;
  /** The current AnimState's difference's turn, radians (an additive layer's; 0 for none) */
  turn: number;
  isHeld: boolean;
  lastRow: number;
  /** The last marker of the current AnimState's sync group passed (`markerNames`' index), -1 */
  syncMarker: number;
  /** Each clip of the active AnimStates: its name, its share of the layer and its clip phase
   * (its time over its duration) */
  readonly clipNames: string[];
  readonly clipShares: Float64Array;
  readonly clipPhases: Float64Array;
  clipCount: number;
};

/** The instance as last read. */
export type AnimationView = {
  readonly data: AnimationData;
  /** The graph the view was made for, null for the clip player's */
  readonly graph: AnimGraphInstance | null;
  paused: boolean;
  timeScale: number;
  /** The graph skipped hidden (it settles when shown) */
  isHidden: boolean;
  /** Its animation LOD: whose def (`own`: `setAnimationLod`'s; `app`: the app's;
   * `NONE`; `none`: no def, or nothing to measure), its level of how many, its rate, on screen,
   * its screen size and the bones its level's drop holds (a graph's base list against its full
   * one) */
  lodKind: 'own' | 'app' | 'NONE' | 'none';
  lodLevel: number;
  lodLevels: number;
  lodRate: number;
  lodOnScreen: boolean;
  lodSize: number;
  lodHeld: number;
  /** The graph's Facts, Vars and built-ins */
  readonly values: Float64Array;
  readonly layers: AnimationLayerView[];
  /** The pose modifiers' last frames (`MODIFIER_VALUE_COUNT` each: `AnimModifierInstance.values`) */
  readonly modifierValues: Float64Array;
  /** The IK targets' slots (`TARGET_FLOATS` each: `AnimGraphInstance.targets`) */
  readonly targets: Float64Array;
  /** The drift's slots (`DRIFT`: the yaw, the tilt's weight and target) */
  readonly drift: Float64Array;
  /** Per action of the graph, its request's wait left (-1: none waiting) */
  readonly actionWaits: Float64Array;
  /** The clip player's playbacks: each one's clip, weight, time and duration */
  readonly playerNames: string[];
  playerWeights: Float64Array;
  playerTimes: Float64Array;
  playerDurations: Float64Array;
  playerCount: number;
};

const createLayerView = (layer: AnimLayerInstance): AnimationLayerView => {
  const { layer: compiled } = layer;
  let positions = 1;
  for (const state of compiled.states) positions = Math.max(positions, state.slots.length);
  const clipCapacity = ACTIVE_STATES * positions;
  const rowsByIndex = new Map<number, CompiledAnimTransition>();
  for (const rows of compiled.rows) for (const row of rows) rowsByIndex.set(row.index, row);
  return {
    layer: compiled,
    rowsByIndex,
    states: new Int16Array(ACTIVE_STATES),
    weights: new Float64Array(ACTIVE_STATES),
    phases: new Float64Array(ACTIVE_STATES),
    count: 0,
    layerWeight: 1,
    layerTarget: 1,
    timeInState: 0,
    fadeRate: 0,
    inertiaLeft: 0,
    frozenWeight: 0,
    turn: 0,
    isHeld: false,
    lastRow: -1,
    syncMarker: -1,
    clipNames: new Array<string>(clipCapacity).fill(''),
    clipShares: new Float64Array(clipCapacity),
    clipPhases: new Float64Array(clipCapacity),
    clipCount: 0,
  };
};

/**
 * The view of an instance, read once.
 * @internal
 */
export const createAnimationView = (data: AnimationData): AnimationView => {
  const graph = data.graph ?? null;
  const view: AnimationView = {
    data,
    graph,
    paused: false,
    timeScale: 1,
    isHidden: false,
    lodKind: 'none',
    lodLevel: 0,
    lodLevels: 0,
    lodRate: 1,
    lodOnScreen: true,
    lodSize: Infinity,
    lodHeld: 0,
    values: new Float64Array(graph?.values.length ?? 0),
    layers: graph ? graph.layers.map(createLayerView) : [],
    modifierValues: new Float64Array((graph?.modifiers.length ?? 0) * MODIFIER_VALUE_COUNT),
    targets: new Float64Array(graph?.targets.length ?? 0),
    drift: new Float64Array(DRIFT_COUNT),
    actionWaits: new Float64Array(graph?.actionWaits.length ?? 0),
    playerNames: [],
    playerWeights: new Float64Array(4),
    playerTimes: new Float64Array(4),
    playerDurations: new Float64Array(4),
    playerCount: 0,
  };
  updateAnimationView(view);
  return view;
};

const readLayer = (
  view: AnimationLayerView,
  layer: AnimLayerInstance,
  graph: AnimGraphInstance
) => {
  const { values } = layer;
  view.count = layer.activeCount;
  view.states.set(layer.activeStates);
  view.weights.set(layer.activeWeights);
  view.phases.set(layer.activePhases);
  const { weight, weightSlot } = layer.layer;
  view.layerWeight = values[LAYER_VALUE.WEIGHT];
  view.layerTarget = weightSlot >= 0 ? Math.min(1, Math.max(0, graph.values[weightSlot])) : weight;
  view.timeInState = values[LAYER_VALUE.TIME_IN_STATE];
  view.fadeRate = values[LAYER_VALUE.FADE_RATE];
  const { input } = layer.inertia;
  view.inertiaLeft = isInertializing(layer.inertia)
    ? Math.max(0, input[INERTIA_INPUT.END] - input[INERTIA_INPUT.ELAPSED])
    : 0;
  view.frozenWeight = values[LAYER_VALUE.FROZEN_WEIGHT];
  view.turn = layer.turns?.[layer.activeStates[layer.activeCount - 1]] ?? 0;
  view.isHeld = values[LAYER_VALUE.HELD] > 0;
  view.lastRow = layer.lastRow;
  // No AnimState yet: attached, not evaluated (hidden, or before its first frame)
  view.syncMarker = layer.activeCount ? getSyncMarker(layer, graph.graph.syncGroups) : -1;
  let c = 0;
  for (let k = 0; k < layer.activeCount && c < view.clipShares.length; k++) {
    const state = layer.activeStates[k];
    const playbacks = layer.playbacks[state];
    const pointWeights = layer.pointWeights[state];
    for (let i = 0; i < playbacks.length && c < view.clipShares.length; i++) {
      const playback = playbacks[i];
      const duration = playback.values[PLAYBACK.DURATION];
      view.clipNames[c] = playback.clip.name;
      view.clipShares[c] = layer.activeWeights[k] * pointWeights[i];
      view.clipPhases[c] = duration > 0 ? playback.values[PLAYBACK.TIME] / duration : 0;
      c++;
    }
  }
  view.clipCount = c;
};

const growTo = (array: Float64Array, length: number) =>
  array.length >= length ? array : new Float64Array(Math.max(length, array.length * 2));

/** The instance's animation LOD into the view */
const readLod = (view: AnimationView, data: AnimationData) => {
  const state = data.lod;
  const lod = state?.lod;
  view.lodKind = !lod
    ? data.lodSource === 'NONE'
      ? 'NONE'
      : 'none'
    : lod.def === data.lodSource
      ? 'own'
      : 'app';
  view.lodLevel = state ? state.level : 0;
  view.lodLevels = lod ? lod.rates.length : 0;
  view.lodRate = state ? state.rate : 1;
  view.lodOnScreen = state ? state.isOnScreen : true;
  view.lodSize = state ? state.numbers[LOD_NUMBER.SCREEN_SIZE] : Infinity;
  const full = data.graph?.fullBones[0];
  const bones = data.graph?.layers[0].bones;
  view.lodHeld = full && bones ? full.indices.length - bones.indices.length : 0;
};

/**
 * Reads the instance into the view (the window's update while it isn't frozen). Allocates only
 * when the clip player plays more clips than ever before.
 * @internal
 */
export const updateAnimationView = (view: AnimationView) => {
  const { data, graph } = view;
  view.paused = data.player.paused;
  view.timeScale = data.player.timeScale;
  readLod(view, data);
  if (graph) {
    view.isHidden = graph.needsSettle;
    view.values.set(graph.values);
    for (let l = 0; l < view.layers.length; l++) readLayer(view.layers[l], graph.layers[l], graph);
    graph.modifiers.forEach(({ values }, m) =>
      view.modifierValues.set(values, m * MODIFIER_VALUE_COUNT)
    );
    view.targets.set(graph.targets);
    view.drift.set(graph.drift);
    view.actionWaits.set(graph.actionWaits);
    return;
  }
  const { playbacks } = data.player;
  view.playerWeights = growTo(view.playerWeights, playbacks.length);
  view.playerTimes = growTo(view.playerTimes, playbacks.length);
  view.playerDurations = growTo(view.playerDurations, playbacks.length);
  for (let i = 0; i < playbacks.length; i++) {
    const { values, clip } = playbacks[i];
    view.playerNames[i] = clip.name;
    view.playerWeights[i] = values[PLAYBACK.WEIGHT];
    view.playerTimes[i] = values[PLAYBACK.TIME];
    view.playerDurations[i] = values[PLAYBACK.DURATION];
  }
  view.playerCount = playbacks.length;
};

// --- The rows' texts ---

/**
 * How often a rate evaluates: "every frame", "every 2nd frame", "every 4th frame".
 * @internal
 */
export const formatLodRate = (rate: number) => {
  if (rate === 1) return 'every frame';
  const tens = rate % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][rate % 10] ?? 'th';
  return `every ${rate}${suffix} frame`;
};

/**
 * The status of an instance that isn't paused nor hidden: "posed every frame", "posed every 2nd
 * frame", "advanced off screen every 4th frame".
 * @internal
 */
export const formatLodStatus = (view: AnimationView) =>
  view.lodKind === 'own' || view.lodKind === 'app'
    ? `${view.lodOnScreen ? 'posed' : 'advanced off screen'} ${formatLodRate(view.lodRate)}`
    : 'posed every frame';

/**
 * Its animation LOD: "level 1 of 3 · every 2nd frame · on screen · size 0.18 · 30 bones held (the
 * app's)", "off screen · every 4th frame · size 0.05 (its own)", or why there's none.
 * @internal
 */
export const formatAnimationLod = (view: AnimationView) => {
  if (view.lodKind === 'NONE') return "'NONE': every frame";
  if (view.lodKind === 'none') return 'none: every frame';
  const where = view.lodOnScreen
    ? `level ${view.lodLevel} of ${view.lodLevels} · ${formatLodRate(view.lodRate)} · on screen`
    : `off screen · ${formatLodRate(view.lodRate)} · level ${view.lodLevel}`;
  const size = Number.isFinite(view.lodSize) ? ` · size ${view.lodSize.toFixed(3)}` : '';
  const held =
    view.lodHeld > 0 ? ` · ${view.lodHeld} bone${view.lodHeld === 1 ? '' : 's'} held` : '';
  return `${where}${size}${held} (${view.lodKind === 'own' ? 'its own' : "the app's"})`;
};

/** An AnimState's name, a Phrase's part after it ("walk · stop:1") */
export const formatStateName = (layer: CompiledAnimLayer, state: number) => {
  const { name, part } = layer.states[state];
  return part ? `${name} · ${part}` : name;
};

/** The layer's current AnimState, the action it plays (`actions`, the graph's), an additive one's
 * turn and whether the debugger holds it ("hitChest · action hit · turned 90.0° left · held") */
export const formatCurrentState = (view: AnimationLayerView, actions: readonly string[] = []) => {
  const top = view.count - 1;
  if (top < 0) return '–';
  const action = view.layer.states[view.states[top]].action;
  const played = action >= 0 ? ` · action ${actions[action]}` : '';
  const held = view.isHeld ? ' · held' : '';
  const turned = view.turn ? ` · turned ${formatTurn(view.turn)}` : '';
  return `${formatStateName(view.layer, view.states[top])}${played}${turned}${held}`;
};

/** The current AnimState's time and phase ("1.25 s · phase 0.42") */
export const formatStateTime = (view: AnimationLayerView) =>
  view.count
    ? `${view.timeInState.toFixed(2)} s · phase ${view.phases[view.count - 1].toFixed(2)}`
    : '–';

/** A layer's weight as applied ("0.40"), with the value it eases toward while they differ
 * ("0.40 → 1.00") */
export const formatLayerWeight = (view: AnimationLayerView) =>
  Math.abs(view.layerTarget - view.layerWeight) < 0.005
    ? view.layerWeight.toFixed(2)
    : `${view.layerWeight.toFixed(2)} → ${view.layerTarget.toFixed(2)}`;

/** The crossfade in progress ("idle → walk, 40 %, 0.12 s left"), or "none" */
export const formatTransition = (view: AnimationLayerView) => {
  const top = view.count - 1;
  if (top < 1 || !(view.fadeRate > 0)) return 'none';
  const from = formatStateName(view.layer, view.states[top - 1]);
  const to = formatStateName(view.layer, view.states[top]);
  const weight = view.weights[top];
  const left = (1 - weight) / view.fadeRate;
  return `${from} → ${to}, ${Math.round(weight * 100)} %, ${left.toFixed(2)} s left`;
};

/** An `INERTIALIZE` or `FROZEN` switch running, or "none" */
export const formatSwitch = (view: AnimationLayerView) => {
  if (view.inertiaLeft > 0) return `inertializing, ${view.inertiaLeft.toFixed(2)} s left`;
  if (view.frozenWeight > 0) return `frozen pose at ${Math.round(view.frozenWeight * 100)} %`;
  return 'none';
};

/** The row that fired last ("#2 walk → idle, CROSSFADE 0.2 s, when 'speed < 0.2'"), or "none
 * yet" */
export const formatLastRow = (view: AnimationLayerView) => {
  const row = view.rowsByIndex.get(view.lastRow);
  if (!row) return 'none yet';
  const from = row.from < 0 ? '*' : view.layer.states[row.from].name;
  // A row into a Phrase goes to its choice: named by its candidates' Phrase
  const choiceTo = row.choice >= 0 ? view.layer.choices[row.choice].candidates[0]?.to : undefined;
  const to =
    row.to >= 0
      ? view.layer.states[row.to].name
      : `${view.layer.states[choiceTo ?? 0]?.name ?? '?'} (choice)`;
  const when = row.condition ? `, when '${row.condition.source}'` : '';
  return `#${row.index} ${from} → ${to}, ${KIND_NAMES[row.kind]} ${row.duration} s${when}`;
};

/** The sync group of the current AnimState and its last marker ("feet · footL"), or "none" */
export const formatSync = (view: AnimationLayerView, graph: AnimGraphInstance) => {
  const top = view.count - 1;
  const group = top >= 0 ? view.layer.states[view.states[top]].syncGroup : -1;
  if (group < 0) return 'none';
  const marker = view.syncMarker >= 0 ? graph.graph.markerNames[view.syncMarker] : '–';
  return `${graph.graph.syncGroups[group].name} · ${marker}`;
};

/** A Fact's or a Var's value by its kind: a number to 3 places, a boolean, an enum's name, a
 * timer's seconds */
export const formatValue = (view: AnimationView, slot: number) => {
  const graph = view.graph!.graph;
  const value = view.values[slot];
  switch (graph.valueKinds[slot]) {
    case ANIM_VALUE_KIND.BOOL:
      return value > 0 ? 'true' : 'false';
    case ANIM_VALUE_KIND.ENUM:
      return graph.enumNames[slot]?.[value] ?? `${value} (none)`;
    case ANIM_VALUE_KIND.TRIGGER:
      return 'cleared each frame';
    case ANIM_VALUE_KIND.TIMER:
      return `${value.toFixed(2)} s`;
    default:
      return value.toFixed(3);
  }
};

/** An angle in degrees, its side named ("12.5° left") */
const formatTurn = (radians: number) => {
  const degrees = (radians * 180) / Math.PI;
  if (Math.abs(degrees) < 0.05) return '0°';
  return `${Math.abs(degrees).toFixed(1)}° ${degrees > 0 ? 'left' : 'right'}`;
};

const YAW_MODE_NAMES = Object.keys(ANIM_YAW);
const TILT_MODE_NAMES = Object.keys(ANIM_TILT);

const HEIGHT_MODE_NAMES = Object.keys(ANIM_HEIGHT);

/** A length in centimetres, signed ("+3.2 cm", "-40.0 cm") */
const formatCentimetres = (metres: number) =>
  `${metres >= 0 ? '+' : '-'}${Math.abs(metres * 100).toFixed(1)} cm`;

/** The drift as last read, the visual's yaw against the body's with the base layer's current
 * AnimState's yaw mode ("12.5° right · HOLD"; `yawDrift`); for a graph that tilts, the tilt: its
 * mode, its target's angle and its weight ("tilt UPRIGHT 86.0° × 0.60"); for one that places the
 * visual, its height and the mode ("height -40.0 cm GROUND") */
export const formatDrift = (view: AnimationView) => {
  const { graph } = view.graph!;
  const base = view.layers[0];
  const state = base.count ? graph.layers[0].states[base.states[base.count - 1]] : null;
  const { drift } = view;
  let text = `${formatTurn(view.values[graph.yawDriftSlot])} · ${YAW_MODE_NAMES[state?.yaw ?? 0]}`;
  if (graph.usesTilt) {
    const weight = drift[DRIFT.TILT_WEIGHT];
    if (!(weight > 0)) text += ' · no tilt';
    else {
      const w = Math.min(Math.abs(drift[DRIFT.TILT_W]), 1);
      const angle = (2 * Math.acos(w) * 180) / Math.PI;
      const mode = TILT_MODE_NAMES[state?.tilt ?? 0];
      text += ` · tilt ${mode} ${angle.toFixed(1)}° × ${weight.toFixed(2)}`;
    }
  }
  if (graph.usesHeight) {
    const mode = HEIGHT_MODE_NAMES[state?.height ?? 0];
    text += ` · height ${formatCentimetres(drift[DRIFT.HEIGHT])} ${mode}`;
  }
  return text;
};

/** A `FOOT_LOCK`'s foot: "L held 0.80 · 3.2 cm", "R free 0.20", "R back 0.45 · 0.00" (its planted
 * share, and its lock's weight blending back or its stretch held) */
const formatFoot = (values: Float64Array, o: number, side: number) => {
  const v = o + side * MODIFIER_VALUE.FOOT_SIDE;
  const share = values[v + MODIFIER_VALUE.FOOT_SHARE].toFixed(2);
  const lock = values[v + MODIFIER_VALUE.FOOT_LOCK];
  const stretch = values[v + MODIFIER_VALUE.FOOT_STRETCH];
  const name = side ? 'R' : 'L';
  if (lock >= 1) return `${name} held ${share} · ${(stretch * 100).toFixed(1)} cm`;
  if (lock > 0) return `${name} back ${share} · ${lock.toFixed(2)}`;
  return `${name} free ${share}`;
};

/** A `FOOT_IK`'s foot: "L +3.2 cm 25.0°" (its lift, and its tilt when it has one) */
const formatIkFoot = (values: Float64Array, o: number, side: number) => {
  const v = o + side * MODIFIER_VALUE.FOOT_SIDE;
  const degrees = (values[v + MODIFIER_VALUE.FOOT_TILT] * 180) / Math.PI;
  const tilt = degrees >= 0.05 ? ` ${degrees.toFixed(1)}°` : '';
  return `${side ? 'R' : 'L'} ${formatCentimetres(values[v + MODIFIER_VALUE.FOOT_LIFT])}${tilt}`;
};

// p402 Phase 3
/** The ends' names in a `LIMB_CLAMP`'s values' order */
const LIMB_NAMES = ['head', 'L hand', 'R hand', 'L foot', 'R foot'];

/** A `LIMB_CLAMP`'s lifts: "L hand +4.2 cm · head +1.0 cm" (the ends it lifted), "every end over
 * its margin", or "no floor" */
const formatLimbLifts = (values: Float64Array, o: number) => {
  const lifts: string[] = [];
  let isClamped = false;
  LIMB_NAMES.forEach((name, limb) => {
    const lift = values[o + MODIFIER_VALUE.LIMB_LIFT + limb];
    if (Number.isNaN(lift)) return;
    isClamped = true;
    if (lift > 0) lifts.push(`${name} ${formatCentimetres(lift)}`);
  });
  if (!isClamped) return 'no floor';
  return lifts.length ? lifts.join(' · ') : 'every end over its margin';
};

/** What a pose modifier did in the last frame read: a `STRIDE_WARP`'s "weight 1.00 · stride 1.32
 * · pelvis 4.1 cm down", an `ORIENTATION_WARP`'s "weight 1.00 · hips 12.5° left (move 30.0° left,
 * clips 17.5° left)", a `FOOT_LOCK`'s "weight 1.00 · L held 0.80 · 3.2 cm · R free 0.20" (each
 * foot's planted share, then its stretch held or its weight blending back; the pelvis' drop when
 * a held leg needed one), a `FOOT_IK`'s "weight 1.00 · L +3.2 cm 25.0° · R -1.0 cm · pelvis 4.1 cm
 * down" (each foot's lift onto the floor and its tilt; the pelvis' eased drop) or "no floor", or
 * why it did nothing */
export const formatModifier = (view: AnimationView, m: number) => {
  const { type } = view.graph!.modifiers[m].modifier;
  if (type === ANIM_MODIFIER.TWO_BONE_IK || type === ANIM_MODIFIER.CHAIN_IK) {
    return formatIkModifier(view, m);
  }
  if (type === ANIM_MODIFIER.LOOK_AT) return formatLookAt(view, m);
  if (type === ANIM_MODIFIER.AIM_IK) return formatAimIk(view, m);
  const o = m * MODIFIER_VALUE_COUNT;
  const values = view.modifierValues;
  const weight = values[o + MODIFIER_VALUE.WEIGHT];
  if (!(weight > 0)) return 'skipped (weight 0)';
  const head = `weight ${weight.toFixed(2)}`;
  if (type === ANIM_MODIFIER.STRIDE_WARP) {
    const stride = values[o + MODIFIER_VALUE.STRIDE];
    if (stride === 1) return `${head} · stride 1 (the rate matches)`;
    const drop = values[o + MODIFIER_VALUE.PELVIS_DROP];
    const pelvis = drop > 0 ? `pelvis ${(drop * 100).toFixed(1)} cm down` : 'pelvis kept';
    return `${head} · stride ${stride.toFixed(2)} · ${pelvis}`;
  }
  if (type === ANIM_MODIFIER.FOOT_IK) {
    const drop = values[o + MODIFIER_VALUE.IK_DROP];
    const pelvis = drop > 0 ? ` · pelvis ${(drop * 100).toFixed(1)} cm down` : '';
    if (Number.isNaN(values[o + MODIFIER_VALUE.FOOT_LIFT])) return `${head} · no floor${pelvis}`;
    return `${head} · ${formatIkFoot(values, o, 0)} · ${formatIkFoot(values, o, 1)}${pelvis}`;
  }
  if (type === ANIM_MODIFIER.FOOT_LOCK) {
    const drop = values[o + MODIFIER_VALUE.LOCK_DROP];
    const pelvis = drop > 0 ? ` · pelvis ${(drop * 100).toFixed(1)} cm down` : '';
    return `${head} · ${formatFoot(values, o, 0)} · ${formatFoot(values, o, 1)}${pelvis}`;
  }
  if (type === ANIM_MODIFIER.LIMB_CLAMP) return `${head} · ${formatLimbLifts(values, o)}`;
  if (type === ANIM_MODIFIER.AIM_YAW) {
    const turn = values[o + MODIFIER_VALUE.AIM_TURN];
    const aim = values[o + MODIFIER_VALUE.AIM_ANGLE];
    const maxAngle = view.graph!.modifiers[m].modifier.maxAngle;
    const clamped = Math.abs(aim) > maxAngle ? ', clamped' : '';
    return `${head} · chest ${formatTurn(turn)} (aim ${formatTurn(aim)}${clamped})`;
  }
  const move = values[o + MODIFIER_VALUE.MOVE_YAW];
  if (Number.isNaN(move)) return `${head} · no move or no travelling clip`;
  const clips = values[o + MODIFIER_VALUE.CLIPS_YAW];
  const yaw = values[o + MODIFIER_VALUE.YAW];
  return `${head} · hips ${formatTurn(yaw)} (move ${formatTurn(move)}, clips ${formatTurn(clips)})`;
};

// p401 Phase 4
/**
 * What an IK modifier did in the last frame read: "weight 0.80 · miss 1.2 cm · 7 iterations" (its
 * applied weight, × its layer's; the solve's miss in the rig's units as centimetres, before the
 * weight's blend; a chain's iterations), "its target reach is unset", or "skipped (weight 0)".
 * @internal
 */
export const formatIkModifier = (view: AnimationView, m: number) => {
  const { modifier } = view.graph!.modifiers[m];
  const target = view.graph!.graph.targets[modifier.target];
  if (view.targets[modifier.target * TARGET_FLOATS + TARGET.SOURCE] === TARGET_SOURCE.NONE) {
    return `its target ${target?.name ?? modifier.target} is unset`;
  }
  const o = m * MODIFIER_VALUE_COUNT;
  const values = view.modifierValues;
  const weight = values[o + MODIFIER_VALUE.WEIGHT];
  if (!(weight > 0)) return 'skipped (weight 0)';
  const miss = values[o + MODIFIER_VALUE.IK_MISS];
  const missText = Number.isNaN(miss) ? 'no miss read' : `miss ${(miss * 100).toFixed(1)} cm`;
  const iterations =
    modifier.type === ANIM_MODIFIER.CHAIN_IK
      ? ` · ${values[o + MODIFIER_VALUE.IK_ITERATIONS]} iteration${values[o + MODIFIER_VALUE.IK_ITERATIONS] === 1 ? '' : 's'}`
      : '';
  return `weight ${weight.toFixed(2)} · ${missText}${iterations}`;
};

// p403 Phase 1
/** Radians as degrees: "12.5°" */
const formatDegrees = (radians: number) => `${((radians * 180) / Math.PI).toFixed(1)}°`;

/**
 * What a `LOOK_AT` did in the last frame read: "weight 0.80 · ease 0.80 · target 45.0° off forward
 * · head misses 2.0° · eyes 0.0°" (its applied weight, × its layer's and its ease; the target's
 * angle from the visual's forward; the head's look from the point after its turn, and the eyes'
 * when it has them), with ", held at the edge" past `maxAngle` with `HOLD`, "target unset, easing
 * out" while it eases out without one; at weight 0 "its target look is unset", "let go: target
 * 150.0° off forward, past 100.0°" (`RELEASE`), or "skipped (weight 0)".
 * @internal
 */
export const formatLookAt = (view: AnimationView, m: number) => {
  const { modifier } = view.graph!.modifiers[m];
  const isUnset =
    view.targets[modifier.target * TARGET_FLOATS + TARGET.SOURCE] === TARGET_SOURCE.NONE;
  const o = m * MODIFIER_VALUE_COUNT;
  const values = view.modifierValues;
  const weight = values[o + MODIFIER_VALUE.WEIGHT];
  const angle = values[o + MODIFIER_VALUE.LOOK_ANGLE];
  const isPast = angle > modifier.maxAngle;
  if (!(weight > 0)) {
    if (isUnset) {
      const target = view.graph!.graph.targets[modifier.target];
      return `its target ${target?.name ?? modifier.target} is unset`;
    }
    if (isPast && modifier.behind === LOOK_BEHIND.RELEASE) {
      return `let go: target ${formatDegrees(angle)} off forward, past ${formatDegrees(modifier.maxAngle)}`;
    }
    return 'skipped (weight 0)';
  }
  const head = `weight ${weight.toFixed(2)} · ease ${values[o + MODIFIER_VALUE.LOOK_EASE].toFixed(2)}`;
  if (isUnset || Number.isNaN(angle)) return `${head} · target unset, easing out`;
  const edge = isPast ? ', held at the edge' : '';
  const miss = values[o + MODIFIER_VALUE.LOOK_MISS];
  const eyes = values[o + MODIFIER_VALUE.LOOK_EYE_MISS];
  const eyesText = Number.isNaN(eyes) ? '' : ` · eyes ${formatDegrees(eyes)}`;
  return `${head} · target ${formatDegrees(angle)} off forward${edge} · head misses ${formatDegrees(miss)}${eyesText}`;
};

// p403 Phase 2
/** A yaw and a pitch as "2.9° left, 1.8° up" (one that rounds to 0.0° left or up) */
const formatYawPitch = (yaw: number, pitch: number) => {
  const side = (radians: number, negative: string, positive: string) =>
    (radians * 180) / Math.PI <= -0.05 ? negative : positive;
  return `${formatDegrees(Math.abs(yaw))} ${side(yaw, 'right', 'left')}, ${formatDegrees(Math.abs(pitch))} ${side(pitch, 'down', 'up')}`;
};

/**
 * What an `AIM_IK` did in the last frame read: "weight 1.00 · barrel 3.4° off (2.9° left, 1.8° up)
 * · turned 3.4° · misses 0.0°" (its applied weight; the barrel's error before it, and its yaw and
 * pitch toward the point; the correction; the miss after, before the weight's blend), with ", at
 * the max" when the correction is held at `maxCorrection`; at weight 0 "its target aim is unset",
 * "its barrel barrel is unset", "its layer aim is out", "its barrel isn't on a bone its spine
 * turns (a holster, a world place, a free entity)", or "skipped (weight 0)".
 * @internal
 */
export const formatAimIk = (view: AnimationView, m: number) => {
  const { modifier } = view.graph!.modifiers[m];
  const { targets } = view.graph!.graph;
  const isUnset = (t: number) =>
    view.targets[t * TARGET_FLOATS + TARGET.SOURCE] === TARGET_SOURCE.NONE;
  const o = m * MODIFIER_VALUE_COUNT;
  const values = view.modifierValues;
  const weight = values[o + MODIFIER_VALUE.WEIGHT];
  const error = values[o + MODIFIER_VALUE.AIM_ERROR];
  if (!(weight > 0)) {
    // Skipped before its run (its own weight 0): its values zeroed, not NaN
    if (!Number.isNaN(error)) return 'skipped (weight 0)';
    if (isUnset(modifier.target)) return `its target ${targets[modifier.target]?.name} is unset`;
    if (isUnset(modifier.barrelTarget)) {
      return `its barrel ${targets[modifier.barrelTarget]?.name} is unset`;
    }
    const layer = view.layers[modifier.layer];
    if (layer && !(layer.layerWeight > 0)) return `its layer ${layer.layer.name} is out`;
    return "its barrel isn't on a bone its spine turns (a holster, a world place, a free entity)";
  }
  const head = `weight ${weight.toFixed(2)}`;
  if (Number.isNaN(error)) return head;
  const yawPitch = formatYawPitch(
    values[o + MODIFIER_VALUE.AIM_ERROR_YAW],
    values[o + MODIFIER_VALUE.AIM_ERROR_PITCH]
  );
  const correction = values[o + MODIFIER_VALUE.AIM_CORRECTION];
  const miss = values[o + MODIFIER_VALUE.AIM_MISS];
  const isAtMax = miss > 1e-4 && correction >= modifier.maxAngle - 1e-4;
  return `${head} · barrel ${formatDegrees(error)} off (${yawPitch}) · turned ${formatDegrees(correction)}${isAtMax ? ', at the max' : ''} · misses ${formatDegrees(miss)}`;
};

/** A point as "(0.40, 1.20, -0.60)" */
const formatPoint = (x: number, y: number, z: number) =>
  `(${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)})`;

/**
 * What an IK target's row names its entity and bone by: an entity's debug name, a bone's name in an
 * instance's rig (-1: the target's own instance).
 * @internal
 */
export type TargetNames = {
  entity: (entityId: number) => string;
  bone: (instance: number, bone: number) => string;
};

/**
 * An IK target as last read: its source and where it was in the world ("world at (0.40, 1.20,
 * 0.60), rotated", "entity crate (#12) at (…)", "bone hand_r at (…)" (its own instance's), "bone
 * hand_r of hero (#5) at (…)", "… · offset"), "unset", or "… (not read yet)".
 * @internal
 */
export const formatTarget = (view: AnimationView, t: number, names: TargetNames) => {
  const { targets } = view;
  const o = t * TARGET_FLOATS;
  const source = targets[o + TARGET.SOURCE];
  if (source === TARGET_SOURCE.NONE) return 'unset';
  const x = targets[o + TARGET.READ_X];
  const at = Number.isNaN(x)
    ? ' (not read yet)'
    : ` at ${formatPoint(x, targets[o + TARGET.READ_Y], targets[o + TARGET.READ_Z])}`;
  const offset = targets[o + TARGET.HAS_OFFSET] > 0 ? ' · offset' : '';
  if (source === TARGET_SOURCE.WORLD) {
    const rotated = targets[o + TARGET.HAS_ROTATION] > 0 ? ', rotated' : '';
    return `world${at}${rotated}`;
  }
  const entity = targets[o + TARGET.ENTITY];
  if (source === TARGET_SOURCE.ENTITY) {
    return `entity ${names.entity(entity)}${at}${offset}`;
  }
  const bone = names.bone(entity, targets[o + TARGET.BONE]);
  const of = entity < 0 ? '' : ` of ${names.entity(entity)}`;
  return `bone ${bone}${of}${at}${offset}`;
};

/** The clip player's clips, one a line ("Walk 0.70 · 0.31 / 1.03 s") */
export const formatPlayerClips = (view: AnimationView) => {
  if (!view.playerCount) return 'at rest';
  const lines: string[] = [];
  for (let i = 0; i < view.playerCount; i++) {
    const weight = view.playerWeights[i].toFixed(2);
    const time = `${view.playerTimes[i].toFixed(2)} / ${view.playerDurations[i].toFixed(2)} s`;
    lines.push(`${view.playerNames[i]} ${weight} · ${time}`);
  }
  return lines.join('\n');
};

/** The recorded notifies (a recorder's records, oldest first), newest first with their ages
 * ("footL (Walk) 0.4 s ago"; `now` on the records' clock) */
export const formatNotifies = (records: readonly EventRecord[], now: number) => {
  if (!records.length) return 'none yet';
  const lines: string[] = [];
  for (let i = records.length - 1; i >= 0; i--) {
    const { event, timeMs } = records[i];
    lines.push(`${event.notify} (${event.clip}) ${((now - timeMs) / 1000).toFixed(1)} s ago`);
  }
  return lines.join('\n');
};

// p386 U18, U19
/**
 * The requests waiting for their action, one a line with the wait left ("fire 0.15 s"), or
 * "none".
 * @internal
 */
export const formatActionWaits = (view: AnimationView) => {
  const actions = view.graph?.graph.actions ?? [];
  const lines: string[] = [];
  for (let i = 0; i < view.actionWaits.length; i++) {
    if (view.actionWaits[i] >= 0) lines.push(`${actions[i]} ${view.actionWaits[i].toFixed(2)} s`);
  }
  return lines.length ? lines.join('\n') : 'none';
};

/**
 * The entity's last action events, newest first, each its line and its age ("START fire (upper ·
 * pistolFire) 0.3 s ago").
 * @internal
 */
export const formatActionEvents = (records: readonly EventRecord[], now: number) => {
  if (!records.length) return 'none yet';
  const lines: string[] = [];
  for (let i = records.length - 1; i >= 0; i--) {
    const { line, timeMs } = records[i];
    lines.push(`${line} ${((now - timeMs) / 1000).toFixed(1)} s ago`);
  }
  return lines.join('\n');
};

// p386 U11
/**
 * The entities attached to the instance's bones, one a line ("pistol → weaponR (hand_r)", the
 * bone alone when attached by it): each its name (its debug name, else `#<id>`), its socket and
 * its bone's name in `boneNames`.
 * @internal
 */
export const formatAttachments = (
  attachments: readonly { name: string; socket: string; bone: number }[],
  boneNames: readonly string[]
) => {
  if (!attachments.length) return 'none';
  return attachments
    .map(({ name, socket, bone }) => {
      const boneName = boneNames[bone] ?? `bone ${bone}`;
      return `${name} → ${socket === boneName ? boneName : `${socket} (${boneName})`}`;
    })
    .join('\n');
};
