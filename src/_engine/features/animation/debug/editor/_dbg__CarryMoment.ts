// p387 Phase 3 (section 5), N4; p401 Phase 4 (the IK targets)
/**
 * A running graph's moment carried onto the same model's graph attached again as edited (a
 * duration tuned, a row added, a mask painted, a rig's roles changed): beside
 * `_dbg__InstanceMoment.ts`' `holdInstanceMoment`, which writes a moment by index over the same
 * compiled graph, this one goes by names, since an edit compiles to another graph.
 *
 * The instance before the attach is the moment (the attach makes every array of the new one, and
 * the old one isn't evaluated again); the new one is settled first (an evaluation), which makes
 * its playbacks, its drift and its modifiers' scratch its own, then written over:
 *
 * - The Facts and Vars by name, where their kind is the same (an enum's by its name).
 * - Each layer by name: its active AnimStates by name and Phrase part, with their weights and
 *   phases, the variants drawn (by clip position, where it plays the same slot), each one's turn
 *   and distance match, and the layer's own values: the time in its AnimState, the fade, the
 *   applied weight, a switch in progress (its curves and the poses it starts from: the same rig),
 *   a hold, the action playing (by its name), the last row fired (by its from, to and condition).
 *   A layer whose current AnimState is gone stays at its entry; an older one gone (fading out) is
 *   dropped, the others' weights scaled to 1.
 * - The drift, the odometer and the pose modifiers' states (by index where the type is the same:
 *   the locks are where the same visual's feet are), the action requests' waits by name.
 * - The IK targets by name: each slot as it was set (a world place, an entity, a
 *   bone of the same rig), so a target held in the sandbox goes on reaching.
 *
 * The presentation (the mount and the drift's place) is the instance's, not the graph's: the
 * sandbox keeps it over the settle.
 */
import {
  type AnimGraphInstance,
  type AnimLayerInstance,
  ANIM_VALUE_KIND,
  DISTANCE_MATCH_COUNT,
  LAYER_VALUE,
  TARGET_FLOATS,
} from '../../graph/AnimGraphSeam';
import { countLateTargets } from '../../graph/AnimTargetApi';
import type {
  CompiledAnimGraph,
  CompiledAnimLayer,
  CompiledAnimTransition,
} from '../../graph/AnimGraphCompile';

/** What the carry couldn't keep: each layer started at its entry, and the AnimState it was in. */
export type CarriedMoment = {
  restarted: { layer: string; state: string }[];
};

/** An AnimState's name, with its Phrase part: `move · loop`, a start or stop by its slot
 * (`move · start:walkStart`, as `getAnimStatePart` names it), since a start added before it moves
 * its number */
const getStateKey = (
  { slots }: CompiledAnimGraph,
  { states }: CompiledAnimLayer,
  index: number
) => {
  const { name, part, slots: own } = states[index];
  if (part === null) return name;
  return part === 'loop' ? `${name} · loop` : `${name} · ${part.split(':')[0]}:${slots[own[0]]}`;
};

const findState = (graph: CompiledAnimGraph, layer: CompiledAnimLayer, key: string) =>
  layer.states.findIndex((_, s) => getStateKey(graph, layer, s) === key);

/** A row as names: what it's from, where to, when */
const getRowKey = (
  graph: CompiledAnimGraph,
  layer: CompiledAnimLayer,
  row: CompiledAnimTransition
) =>
  [
    row.isAny ? '*' : getStateKey(graph, layer, row.from),
    // A choice by its candidates (a Phrase's entry or stops)
    row.choice >= 0
      ? layer.choices[row.choice].candidates
          .map(({ to }) => getStateKey(graph, layer, to))
          .join('|')
      : getStateKey(graph, layer, row.to),
    row.condition?.source ?? '',
  ].join('\n');

/** The rows of a layer by their index in its table (each once: an any-state row is in every
 * AnimState's list) */
const listRows = (layer: CompiledAnimLayer) => {
  const rows = new Map<number, CompiledAnimTransition>();
  for (const stateRows of layer.rows) for (const row of stateRows) rows.set(row.index, row);
  return rows;
};

/** The new layer's row that is the old layer's last fired one, by its names: the nearest index of
 * those alike (a row added before it moves it); -1 for none */
const mapLastRow = (
  from: AnimGraphInstance,
  old: AnimLayerInstance,
  to: AnimGraphInstance,
  next: AnimLayerInstance
) => {
  const row = old.lastRow >= 0 ? listRows(old.layer).get(old.lastRow) : undefined;
  if (!row) return -1;
  const key = getRowKey(from.graph, old.layer, row);
  let found = -1;
  for (const [index, candidate] of listRows(next.layer)) {
    if (getRowKey(to.graph, next.layer, candidate) !== key) continue;
    if (found < 0 || Math.abs(index - row.index) < Math.abs(found - row.index)) found = index;
  }
  return found;
};

/** The slot a clip position of an AnimState plays, by name */
const getSlotName = (
  graph: CompiledAnimGraph,
  layer: CompiledAnimLayer,
  state: number,
  i: number
) => graph.slots[layer.states[state].slots[i]];

/** The Facts and Vars, by name and kind */
const carryValues = (from: AnimGraphInstance, to: AnimGraphInstance) => {
  const { graph } = to;
  for (const [name, slot] of graph.valueSlots) {
    const old = from.graph.valueSlots.get(name);
    const kind = graph.valueKinds[slot];
    if (old === undefined || from.graph.valueKinds[old] !== kind) continue;
    if (kind === ANIM_VALUE_KIND.BUILTIN || kind === ANIM_VALUE_KIND.EXPRESSION) continue;
    const value = from.values[old];
    if (kind !== ANIM_VALUE_KIND.ENUM) {
      to.values[slot] = value;
      continue;
    }
    const index = graph.enumNames[slot]?.indexOf(from.graph.enumNames[old]?.[value] ?? '') ?? -1;
    if (index >= 0) to.values[slot] = index;
  }
  to.actionsWaiting = 0;
  graph.actions.forEach((name, a) => {
    const old = from.graph.actions.indexOf(name);
    to.actionWaits[a] = old >= 0 ? from.actionWaits[old] : -1;
    if (to.actionWaits[a] >= 0) to.actionsWaiting++;
  });
};

/** A layer's switch in progress and the poses it starts from (the same rig: the same lengths) */
const carrySwitch = (old: AnimLayerInstance, next: AnimLayerInstance) => {
  const { values } = next;
  next.previous.set(old.previous);
  next.beforePrevious.set(old.beforePrevious);
  next.inertia.channels.set(old.inertia.channels);
  next.inertia.input.set(old.inertia.input);
  if (old.frozen && next.frozen) next.frozen.set(old.frozen);
  else values[LAYER_VALUE.FROZEN_WEIGHT] = 0;
};

/**
 * Writes one layer's moment over its settled new one.
 * @returns whether it was carried: false when its current AnimState is gone (left at its entry)
 */
const carryLayer = (
  from: AnimGraphInstance,
  old: AnimLayerInstance,
  to: AnimGraphInstance,
  next: AnimLayerInstance
) => {
  const states: number[] = [];
  const weights: number[] = [];
  const phases: number[] = [];
  for (let i = 0; i < old.activeCount; i++) {
    const s = findState(
      to.graph,
      next.layer,
      getStateKey(from.graph, old.layer, old.activeStates[i])
    );
    // The current one gone: the layer stays at its entry
    if (s < 0 && i === old.activeCount - 1) return false;
    if (s < 0) continue;
    states.push(s);
    weights.push(old.activeWeights[i]);
    phases.push(old.activePhases[i]);
  }
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  next.activeCount = states.length;
  states.forEach((s, i) => {
    next.activeStates[i] = s;
    next.activeWeights[i] = total > 0 ? weights[i] / total : 1 / states.length;
    next.activePhases[i] = phases[i];
  });

  // Per AnimState: its turn, its distance match, the variants it plays
  next.layer.states.forEach((_, s) => {
    const o = findState(from.graph, old.layer, getStateKey(to.graph, next.layer, s));
    if (o < 0) return;
    if (old.turns && next.turns) next.turns[s] = old.turns[o];
    if (old.distanceMatches && next.distanceMatches) {
      next.distanceMatches.set(
        old.distanceMatches.subarray(o * DISTANCE_MATCH_COUNT, (o + 1) * DISTANCE_MATCH_COUNT),
        s * DISTANCE_MATCH_COUNT
      );
    }
    next.variants[s].forEach((options, i) => {
      if (i >= old.variants[o].length) return;
      if (getSlotName(to.graph, next.layer, s, i) !== getSlotName(from.graph, old.layer, o, i))
        return;
      const playback = options[old.variants[o][i].indexOf(old.playbacks[o][i])];
      if (playback) next.playbacks[s][i] = playback;
    });
  });

  next.values.set(old.values);
  const action = old.values[LAYER_VALUE.ACTION];
  next.values[LAYER_VALUE.ACTION] =
    action >= 0 ? to.graph.actions.indexOf(from.graph.actions[action]) : -1;
  carrySwitch(old, next);
  next.lastRow = mapLastRow(from, old, to, next);
  return true;
};

/** The IK targets' slots by name (the same rig: a bone's index is the same bone), and the count of
 * those the evaluator poses after the others */
const carryTargets = (from: AnimGraphInstance, to: AnimGraphInstance) => {
  from.graph.targets.forEach(({ name }, t) => {
    const n = to.graph.targetIndex.get(name);
    if (n === undefined) return;
    const o = t * TARGET_FLOATS;
    to.targets.set(from.targets.subarray(o, o + TARGET_FLOATS), n * TARGET_FLOATS);
  });
  to.lateTargets = countLateTargets(to);
};

/**
 * Writes a graph's moment over the same instance's graph attached again (settled, not yet
 * evaluated on): see the file comment.
 * @param from the graph before the attach
 * @param to the graph the attach made
 * @returns the layers it started at their entries
 */
export const carryMomentByNames = (
  from: AnimGraphInstance,
  to: AnimGraphInstance
): CarriedMoment => {
  const restarted: CarriedMoment['restarted'] = [];
  carryValues(from, to);
  to.layers.forEach((next) => {
    const old = from.layers.find(({ layer }) => layer.name === next.layer.name);
    if (!old?.activeCount) return;
    if (carryLayer(from, old, to, next)) return;
    restarted.push({
      layer: next.layer.name,
      state: getStateKey(from.graph, old.layer, old.activeStates[old.activeCount - 1]),
    });
  });
  to.modifiers.forEach(({ modifier, state }, m) => {
    const old = from.modifiers[m];
    if (
      state &&
      old?.state &&
      old.modifier.type === modifier.type &&
      old.state.length === state.length
    )
      state.set(old.state);
  });
  to.drift.set(from.drift);
  to.travel.set(from.travel);
  carryTargets(from, to);
  return { restarted };
};

/** "base at its entry (walk is gone)": what a carry started again, '' for nothing. */
export const formatCarriedMoment = ({ restarted }: CarriedMoment) =>
  restarted.map(({ layer, state }) => `${layer} at its entry (${state} is gone)`).join(', ');
