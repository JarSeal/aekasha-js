// p383 Phase 5 (section 6); p401 Phase 4 (the IK targets)
/**
 * A running instance's graph at one moment, as the link takes it into the animation editor's
 * sandbox: the project's graph and clip sets it runs, the Facts its game set, how its body moves,
 * and where each layer is. A plain copy, so a frozen window's moment stays.
 *
 * On the sandbox's instance, made of the same definition, it's written over the settled graph and
 * held: no rows run and no character fills the Facts, so the pose is the instance's, its feet where
 * they were locked (a switch's inertialization and the floor under the feet aside, which it's
 * without), until the graph plays on from there on the sandbox's own body.
 *
 * Its IK targets come as they were read: a world place where it was against the
 * visual, as the locks are; an entity's or another instance's bone (neither is in the editor's
 * world) as a world place where it was last read, without its rotation; a bone of its own as it
 * is.
 */
import { Matrix4, Quaternion, Vector3 } from 'three/webgpu';
import { type AnimationData, PRESENTATION } from '../../AnimationTypes';
import {
  ANIM_MODIFIER,
  ANIM_VALUE_KIND,
  DRIFT,
  LAYER_VALUE,
  TARGET,
  TARGET_FLOATS,
  TARGET_SOURCE,
  TRAVEL,
} from '../../graph/AnimGraphSeam';
import { countLateTargets } from '../../graph/AnimTargetApi';
import type { CompiledAnimGraph } from '../../graph/AnimGraphCompile';
import { LOCK } from '../../graph/FootModifiers';
import { formatStateName } from '../_dbg__AnimationSectionView';
import type { AnimationEditorData } from './_dbg__AnimationEditorAssets';
import { type BodyControls, MAX_BODY_SPEED } from './_dbg__BodyControls';
import type { BodyConfig, BodyStart } from './_dbg__BodyMotion';
import { type FactValues, listGameFacts } from './_dbg__SandboxFacts';
import type { SandboxSetup } from './_dbg__SandboxData';

type LayerMoment = {
  states: Int16Array;
  weights: Float64Array;
  phases: Float64Array;
  count: number;
  values: Float64Array;
  turns: Float64Array | null;
  distanceMatches: Float64Array | null;
  lastRow: number;
  /** Per AnimState and clip position, the variant it plays */
  variants: number[][];
};

/** A graph's state at a moment. */
export type InstanceMoment = {
  graph: CompiledAnimGraph;
  values: Float64Array;
  layers: LayerMoment[];
  driftYaw: number;
  travelPath: number;
  /** Per pose modifier a `FOOT_LOCK`'s state, its locks against where the visual is mounted; null
   * for the others */
  locks: (Float64Array | null)[];
  /** The IK targets' slots, each a world place against where the visual is mounted, a bone of its
   * own, or unset */
  targets: Float64Array;
};

/** An instance's graph as the sandbox can run it. */
export type InstanceGraph = {
  setup: SandboxSetup;
  /** Its clip sets that aren't the project's (made in code): the sandbox runs without them */
  missingSets: string[];
  moment: InstanceMoment;
};

const point = new Vector3();
const frame = new Matrix4();
const UP = new Vector3(0, 1, 0);
/** Where an instance's visual stands in the world, its drift's turn left out: two bodies of other
 * sizes carry the same model at other places in them */
const getVisualFrame = ({ root, presentation }: AnimationData) => {
  root.updateWorldMatrix(true, false);
  const p = presentation?.values;
  if (!p) return frame.copy(root.matrixWorld);
  const { X, Y, Z, DRIFT_X, DRIFT_Y, DRIFT_Z, YAW, SCALE } = PRESENTATION;
  frame.compose(
    point.set(p[X] + p[DRIFT_X], p[Y] + p[DRIFT_Y], p[Z] + p[DRIFT_Z]),
    new Quaternion().setFromAxisAngle(UP, p[YAW]),
    new Vector3().setScalar(p[SCALE])
  );
  return frame.premultiply(root.matrixWorld);
};
/** A `FOOT_LOCK`'s state with its locks taken through a matrix, as before its first frame: the
 * root's last place is another root's */
const moveLocks = (state: Float64Array, matrix: Matrix4) => {
  const moved = new Float64Array(state.length);
  for (let o = 0; o < LOCK.SIDE * 2; o += LOCK.SIDE) {
    moved.set(state.subarray(o, o + LOCK.SIDE), o);
    point.fromArray(state, o + LOCK.X).applyMatrix4(matrix);
    point.toArray(moved, o + LOCK.X);
  }
  return moved;
};

const turn = new Quaternion();
const scale = new Vector3();
/** The targets' world places (`WORLD` slots: their positions, rotations and last reads) taken
 * through a matrix, in a copy */
const moveTargets = (targets: Float64Array, matrix: Matrix4) => {
  const moved = targets.slice();
  matrix.decompose(point, turn, scale);
  for (let o = 0; o < moved.length; o += TARGET_FLOATS) {
    if (moved[o + TARGET.SOURCE] !== TARGET_SOURCE.WORLD) continue;
    point.fromArray(moved, o + TARGET.X).applyMatrix4(matrix);
    point.toArray(moved, o + TARGET.X);
    point.toArray(moved, o + TARGET.READ_X);
    const q = new Quaternion().fromArray(moved, o + TARGET.QX).premultiply(turn);
    q.toArray(moved, o + TARGET.QX);
  }
  return moved;
};

/** The targets as the editor's world can hold them: an entity's or another instance's bone as a
 * world place where it was last read (unset when never read), the rest as they are */
const readWorldTargets = (targets: Float64Array) => {
  const read = targets.slice();
  for (let o = 0; o < read.length; o += TARGET_FLOATS) {
    const source = read[o + TARGET.SOURCE];
    const isOther =
      source === TARGET_SOURCE.ENTITY ||
      (source === TARGET_SOURCE.BONE && read[o + TARGET.ENTITY] >= 0);
    if (!isOther) continue;
    if (Number.isNaN(read[o + TARGET.READ_X])) {
      read[o + TARGET.SOURCE] = TARGET_SOURCE.NONE;
      continue;
    }
    read.copyWithin(o + TARGET.X, o + TARGET.READ_X, o + TARGET.READ_X + 3);
    read.set([0, 0, 0, 1], o + TARGET.QX);
    read[o + TARGET.HAS_ROTATION] = read[o + TARGET.HAS_OFFSET] = 0;
    read[o + TARGET.SOURCE] = TARGET_SOURCE.WORLD;
  }
  return read;
};

const copyMoment = (
  data: AnimationData,
  { graph, values, layers, drift, travel, modifiers, targets }: NonNullable<AnimationData['graph']>
) => ({
  graph,
  values: values.slice(),
  layers: layers.map(
    (layer): LayerMoment => ({
      states: layer.activeStates.slice(),
      weights: layer.activeWeights.slice(),
      phases: layer.activePhases.slice(),
      count: layer.activeCount,
      values: layer.values.slice(),
      turns: layer.turns?.slice() ?? null,
      distanceMatches: layer.distanceMatches?.slice() ?? null,
      lastRow: layer.lastRow,
      variants: layer.playbacks.map((state, s) =>
        state.map((playback, i) => layer.variants[s][i].indexOf(playback))
      ),
    })
  ),
  driftYaw: drift[DRIFT.YAW],
  travelPath: travel[TRAVEL.PATH],
  locks: modifiers.map(({ modifier, state }) => {
    if (!state || modifier.type !== ANIM_MODIFIER.FOOT_LOCK) return null;
    return moveLocks(state, getVisualFrame(data).invert());
  }),
  targets: targets.length
    ? moveTargets(readWorldTargets(targets), getVisualFrame(data).invert())
    : targets.slice(),
});

/** Where a definition is in the project's data: a copy made in code (`{ ...graph }`) isn't it,
 * though it has its id */
const findId = (table: Readonly<Record<string, object>> | undefined, def: object) =>
  Object.keys(table ?? {}).find((id) => table![id] === def);

/**
 * Reads an instance's graph.
 * @returns null for one the editor can't run: none, made in code, or not evaluated yet
 */
export const readInstanceGraph = (
  project: Pick<AnimationEditorData, 'animGraphs' | 'clipSets'>,
  data: AnimationData
): InstanceGraph | null => {
  const instance = data.graph;
  const graph = instance && findId(project.animGraphs, instance.graph.def);
  if (!instance || !graph || !instance.layers.every(({ activeCount }) => activeCount)) return null;
  const clipSets: string[] = [];
  const missingSets: string[] = [];
  for (const { name, set } of instance.clipSets) {
    const id = findId(project.clipSets, set);
    if (id === undefined) missingSets.push(name);
    else {
      // A set under two names: where it's over the most
      if (clipSets.includes(id)) clipSets.splice(clipSets.indexOf(id), 1);
      clipSets.push(id);
    }
  }
  return { setup: { graph, clipSets }, missingSets, moment: copyMoment(data, instance) };
};

/** A value of the graph's by its name, undefined for one it doesn't have */
const readValue = ({ graph, values }: InstanceMoment, name: string) => {
  const slot = graph.valueSlots.get(name);
  return slot === undefined ? undefined : values[slot];
};

/** The Facts the instance's game set: those no character fills, the triggers left out (each
 * evaluation clears them). */
export const getMomentFacts = (moment: InstanceMoment): FactValues => {
  const { def, valueSlots, valueKinds, enumNames } = moment.graph;
  const facts: FactValues = {};
  for (const { name } of listGameFacts(def)) {
    const slot = valueSlots.get(name)!;
    const value = moment.values[slot];
    const kind = valueKinds[slot];
    if (kind === ANIM_VALUE_KIND.NUMBER) facts[name] = value;
    else if (kind === ANIM_VALUE_KIND.BOOL) facts[name] = value !== 0;
    else if (kind === ANIM_VALUE_KIND.ENUM) {
      const enumName = enumNames[slot]?.[value];
      if (enumName !== undefined) facts[name] = enumName;
    }
  }
  return facts;
};

/** Slower than this stands, m/s */
const STANDING_SPEED = 0.05;

/** The body as the Facts tell it, for what they leave out standing on the ground. */
export const getMomentBody = (moment: InstanceMoment): BodyStart => {
  const read = (name: string) => readValue(moment, name) ?? 0;
  const isInAir = readValue(moment, 'isGrounded') === 0;
  const gap = readValue(moment, 'groundGap') ?? 0;
  const hasVelocity = readValue(moment, 'velocityForward') !== undefined;
  return {
    forward: hasVelocity ? read('velocityForward') : read('speed'),
    left: read('velocityLeft'),
    crouchBlend: read('crouchBlend'),
    isRunning: read('isRunning') !== 0,
    // No floor in the ray's reach: a short fall
    gap: isInAir ? (Number.isFinite(gap) ? Math.max(0, gap) : 1) : 0,
    isInAir,
    fallSpeed: read('fallSpeed'),
  };
};

/**
 * The Body folder's controls that keep the body going as it went: the way and the speed its game
 * asked for (the intent), else those it moves at.
 * @param config the sandbox's body's
 */
export const getMomentControls = (
  moment: InstanceMoment,
  config: Pick<BodyConfig, 'runningMultiplier' | 'crouchingMultiplier' | 'turnToMoveDirection'>
): Partial<BodyControls> => {
  const { forward, left, isRunning } = getMomentBody(moment);
  const intentForward = readValue(moment, 'intentForward');
  const hasIntent = intentForward !== undefined;
  const ahead = hasIntent ? intentForward : forward;
  const aside = hasIntent ? readValue(moment, 'intentLeft') ?? 0 : left;
  const length = Math.hypot(ahead, aside);
  const target = (hasIntent && readValue(moment, 'targetSpeed')) || Math.hypot(forward, left);
  const isCrouching =
    (readValue(moment, 'wantsCrouch') ?? readValue(moment, 'isCrouching') ?? 0) !== 0;
  const turns = readValue(moment, 'turnsToMove');
  const turnsToMove = turns === undefined || (turns !== 0) === config.turnToMoveDirection;
  const isStanding = length < 1e-3 || target < STANDING_SPEED;
  const multiplier = isCrouching
    ? config.crouchingMultiplier
    : isRunning
      ? config.runningMultiplier
      : 1;
  return {
    // Its `x` right
    stick: isStanding ? { x: 0, y: 0 } : { x: -aside / length || 0, y: ahead / length },
    ...(!isStanding && { speed: Math.min(MAX_BODY_SPEED, target / (multiplier || 1)) }),
    turnRate: 0,
    isRunning,
    isCrouching,
    turnsToMove: turnsToMove ? null : turns !== 0,
  };
};

/**
 * Writes a moment over an instance of the same graph, evaluated once, and holds it.
 * @returns what lets it play on, its character filling the Facts again; null for another graph
 */
export const holdInstanceMoment = (
  data: AnimationData,
  moment: InstanceMoment
): (() => void) | null => {
  const instance = data.graph;
  if (instance?.graph !== moment.graph) return null;
  instance.values.set(moment.values);
  instance.layers.forEach((layer, l) => {
    const from = moment.layers[l];
    layer.activeStates.set(from.states);
    layer.activeWeights.set(from.weights);
    layer.activePhases.set(from.phases);
    layer.activeCount = from.count;
    layer.values.set(from.values);
    // Its switch's curve and history are the other instance's poses
    layer.values[LAYER_VALUE.HISTORY] = layer.values[LAYER_VALUE.INERTIALIZE] = 0;
    layer.values[LAYER_VALUE.FROZEN_WEIGHT] = 0;
    layer.values[LAYER_VALUE.HELD] = 1;
    if (from.turns) layer.turns?.set(from.turns);
    if (from.distanceMatches) layer.distanceMatches?.set(from.distanceMatches);
    layer.lastRow = from.lastRow;
    from.variants.forEach((state, s) =>
      state.forEach((variant, i) => {
        const playback = layer.variants[s][i][variant];
        if (playback) layer.playbacks[s][i] = playback;
      })
    );
  });
  // The feet the settle locked stood in its entry's pose
  instance.modifiers.forEach(({ state }, m) => {
    state?.fill(0);
    const locks = moment.locks[m];
    if (locks) state?.set(moveLocks(locks, getVisualFrame(data)));
  });
  instance.targets.set(moveTargets(moment.targets, getVisualFrame(data)));
  instance.lateTargets = countLateTargets(instance);
  instance.drift[DRIFT.YAW] = moment.driftYaw;
  // The evaluation writes it into the visual only as it changes
  if (data.presentation) {
    data.presentation.values[PRESENTATION.DRIFT_YAW] = moment.driftYaw;
    data.presentation.dirty = true;
  }
  instance.travel[TRAVEL.PATH] = moment.travelPath;
  data.player.dirty = true;
  return holdGraph(instance);
};

// p387 Phase 3 (section 5)
/**
 * Holds a graph where it is: every layer `HELD` (no rows run) and no character filling its Facts.
 * @returns what lets it play on
 */
export const holdGraph = (instance: NonNullable<AnimationData['graph']>) => {
  const { character } = instance;
  instance.character = null;
  for (const { values } of instance.layers) values[LAYER_VALUE.HELD] = 1;
  return () => {
    instance.character = character;
    for (const { values } of instance.layers) values[LAYER_VALUE.HELD] = 0;
  };
};

/** "move · loop": the base layer's current AnimState and its part of a Phrase. */
export const formatMomentState = ({ graph, layers: [base] }: InstanceMoment) =>
  formatStateName(graph.layers[0], base.states[base.count - 1]);
