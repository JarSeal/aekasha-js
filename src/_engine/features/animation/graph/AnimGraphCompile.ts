// An animation graph's compile (p384 Phase 2): the definition checked whole and turned into
// indices, so the frame's evaluation compares numbers and walks arrays. Every name gets a value
// slot (the Facts, the Vars, then the built-ins), each layer's rows are merged per AnimState with
// the any-state rows and sorted by priority, the conditions are compiled (`AnimCondition.ts`), the
// blend spaces triangulated (`BlendSpace.ts`) and the pose modifiers checked (p385 L12; they run
// in `PoseModifiers.ts`). Cached per definition object. Import-free. Over the size standard
// (about 1260 lines): one compile whose parts share its closures (the problems, the slots, the
// conditions); the Phrases' and the modifiers' parts are in their own files.
import type { AnimationLoop } from '../AnimationTypes';
import {
  AnimConditionError,
  compileAnimCondition,
  parseAnimCondition,
  type AnimConditionName,
  type AnimConditionProgram,
} from './AnimCondition';
import type {
  AnimGraphDef,
  AnimLayerDef,
  AnimPhraseDef,
  AnimStateDef,
  AnimDistanceMatchKind,
  AnimTransitionDef,
  AnimTiltMode,
  AnimHeightMode,
  AnimYawMode,
  BoneMaskDef,
} from './AnimGraphTypes';
import { BONE_ROLES } from './AnimGraphTypes';
import { ANIM_VALUE_KIND } from './AnimGraphSeam';
import { createBlend1D, createBlend2D, type Blend1D, type Blend2D } from './BlendSpace';
import {
  compileAnimModifiers,
  type CompiledAnimModifier,
  type CompiledAnimTarget,
} from './PoseModifierCompile';
import {
  listPhraseParts,
  listPhraseRows,
  type CompiledAnimChoice,
  type CompiledAnimChoiceCandidate,
} from './Phrases';

/**
 * The built-in values a condition reads: per layer, the active AnimState's time in it (seconds),
 * its normalized phase and the last marker of its sync group passed (a marker's index in the
 * graph's `markerNames`, -1 for none); per instance, `yawDrift`, the visual's yaw less its body's
 * (radians, positive left).
 * @internal
 */
export const ANIM_BUILTINS = ['timeInState', 'phase', 'syncMarker', 'yawDrift'] as const;

/**
 * An AnimState's yaw mode (`AnimYawMode`), as a compiled AnimState holds it.
 * @internal
 */
export const ANIM_YAW = { BODY: 0, HOLD: 1, CLIP: 2, TRAVEL: 3 } as const;

/**
 * An AnimState's tilt mode (`AnimTiltMode`), as a compiled AnimState holds it.
 * @internal
 */
export const ANIM_TILT = { BODY: 0, UPRIGHT: 1, GROUND: 2, LEAN: 3 } as const;

/**
 * An AnimState's height mode (`AnimHeightMode`), as a compiled AnimState holds it.
 * @internal
 */
export const ANIM_HEIGHT = { BODY: 0, GROUND: 1 } as const;

/**
 * The floor a `GROUND` AnimState stands the visual on (`AnimDriftDef.ground`), as a compiled graph
 * holds it: the floor ray's plane, or the lower of a `FOOT_IK`'s feet's floors.
 * @internal
 */
export const ANIM_DRIFT_GROUND = { RAY: 0, FEET: 1 } as const;

/**
 * An AnimState's distance match (`AnimDistanceMatchKind`), as a compiled AnimState holds it: 0 for
 * none.
 * @internal
 */
export const ANIM_DISTANCE = { NONE: 0, START: 1, STOP: 2, PIVOT: 3 } as const;

// p386 U27
/**
 * What an additive layer's AnimState is taken from (its `reference`), as a compiled AnimState
 * holds it: its layer's, the rest pose, its own clip's first or last frame, or a slot's at a time.
 * @internal
 */
export const ANIM_REFERENCE = { LAYER: 0, REST: 1, START: 2, END: 3, SLOT: 4 } as const;

/**
 * What an AnimState plays.
 * @internal
 */
export const ANIM_MOTION = { CLIP: 0, BLEND_1D: 1, BLEND_2D: 2 } as const;

/**
 * How a row switches (`AnimTransitionKind`), as a compiled row holds it.
 * @internal
 */
export const ANIM_TRANSITION_KIND = { CROSSFADE: 0, INERTIALIZE: 1, FROZEN: 2 } as const;

/**
 * A Transition table row, compiled.
 * @internal
 */
export type CompiledAnimTransition = {
  /** Its index in the layer's table (the debug views, the tie order); a Phrase's generated rows
   * are numbered after the table's. */
  readonly index: number;
  /** An any-state row. */
  readonly isAny: boolean;
  /** The AnimState it leaves (a Phrase's first part for a row from the Phrase, which every part
   * has), -1 for an any-state row: the debug views'. */
  readonly from: number;
  /** The AnimState it enters, -1 for a choice. */
  readonly to: number;
  /** The choice it enters (an index into the layer's `choices`: a Phrase's start or stop), -1
   * for none. */
  readonly choice: number;
  /** Its condition, or null: it holds. */
  readonly condition: AnimConditionProgram | null;
  readonly duration: number;
  /** {@link ANIM_TRANSITION_KIND}'s kind. */
  readonly kind: number;
  readonly priority: number;
  readonly minTimeInState: number;
  /** The phase its AnimState must have reached, -1 for none. */
  readonly exitPhase: number;
};

/**
 * A machine's state as the evaluation reads it: its clips' slots, its blend space and its entry's
 * Var writes.
 * @internal
 */
export type CompiledAnimState = {
  /** Its name: a Phrase's parts have the Phrase's. */
  readonly name: string;
  /** A Phrase's part: `start:<i>`, `loop` or `stop:<i>`; null for an AnimState of its own. */
  readonly part: string | null;
  /** {@link ANIM_MOTION}'s kind. */
  readonly motion: number;
  /** Its clip slots (indices into the graph's `slots`), a blend space's in its points' order. */
  readonly slots: Int16Array;
  readonly blend1D: Blend1D | null;
  readonly blend2D: Blend2D | null;
  /** A blend space's parameters' value slots (-1 unused). */
  readonly xSlot: number;
  readonly ySlot: number;
  /** Its speed, or the value slot it reads (-1: the number). */
  readonly speed: number;
  readonly speedSlot: number;
  /** The phase a fresh entry starts its clips at. */
  readonly startPhase: number;
  /** Its speed match's value slot (-1: none) and its playback rate's range (a distance match's
   * time's too). */
  readonly matchSlot: number;
  readonly matchMin: number;
  readonly matchMax: number;
  /** Its distance match's {@link ANIM_DISTANCE} kind, and the value slot of the distance left to
   * stop or turn in (-1 for a start's, or none). */
  readonly matchDistance: number;
  readonly remainingSlot: number;
  /** Its phase match's value slot (a Fact's, a Var's or an expression's), -1 for none. */
  readonly phaseSlot: number;
  readonly loop: AnimationLoop;
  /** The Vars its entry sets, and their values. */
  readonly onEnterSlots: Int32Array;
  readonly onEnterValues: Float64Array;
  /** Its sync group's index in the graph's `syncGroups`, -1 for none. */
  readonly syncGroup: number;
  /** Its {@link ANIM_YAW} mode. */
  readonly yaw: number;
  /** Its {@link ANIM_TILT} mode. */
  readonly tilt: number;
  /** Its {@link ANIM_HEIGHT} mode. */
  readonly height: number;
  /** The action it plays (an index into the graph's `actions`), -1 for none. */
  readonly action: number;
  /** Its {@link ANIM_REFERENCE} kind, and a `SLOT` one's clip slot (-1 otherwise) and seconds. */
  readonly reference: number;
  readonly referenceSlot: number;
  readonly referenceTime: number;
  /** Its difference's turn, radians, or the value slot it's read from at its entry (-1: the
   * number). */
  readonly turn: number;
  readonly turnSlot: number;
  /** Whether its pose is taken onto its layer's reference (a reference of its own, or a turn). */
  readonly isRebased: boolean;
};

/**
 * A sync group, compiled.
 * @internal
 */
export type CompiledSyncGroup = {
  readonly name: string;
  /** Its markers' names in their order in a cycle. */
  readonly markers: readonly string[];
  /** Each marker's index in the graph's `markerNames`. */
  readonly markerIds: Int16Array;
};

/**
 * A Body layer, compiled.
 * @internal
 */
export type CompiledAnimLayer = {
  readonly name: string;
  /** Its Bone mask, null for every bone. */
  readonly mask: BoneMaskDef | null;
  readonly maskName: string | null;
  readonly isAdditive: boolean;
  readonly isMeshSpace: boolean;
  /** Its weight, or the value slot it reads (-1: the number). */
  readonly weight: number;
  readonly weightSlot: number;
  /** How fast its applied weight follows its value, a second (1 / `weightBlendTime`; Infinity:
   * at once). */
  readonly weightRate: number;
  /** An additive layer's reference: a clip slot and its time, or -1 for the rest pose. */
  readonly referenceSlot: number;
  readonly referenceTime: number;
  readonly entry: number;
  readonly states: readonly CompiledAnimState[];
  /** Per AnimState, its rows and the any-state rows not to it, by priority then table order. */
  readonly rows: readonly (readonly CompiledAnimTransition[])[];
  /** The choices rows go to (a Phrase's starts and stops). */
  readonly choices: readonly CompiledAnimChoice[];
  /** The `STRIDE_WARP` reading it (an index into the graph's `modifiers`), -1 for none: its
   * speed matches' rate leaves their clamp where the stride's ends. */
  readonly strideWarp: number;
  /** Whether one of its AnimStates matches a distance, or a phase. */
  readonly hasDistanceMatch: boolean;
  readonly hasPhaseMatch: boolean;
  /** Whether one of its AnimStates has a reference of its own or a turn. */
  readonly hasRebase: boolean;
};

/**
 * An animation graph, compiled: what an instance's evaluation reads. Shared by its instances.
 * @internal
 */
export type CompiledAnimGraph = {
  readonly def: AnimGraphDef;
  /** Each value slot's name: the Facts, the Vars, then the built-ins. */
  readonly valueNames: readonly string[];
  /** Each name's value slot. */
  readonly valueSlots: ReadonlyMap<string, number>;
  /** Each slot's {@link ANIM_VALUE_KIND}. */
  readonly valueKinds: Uint8Array;
  /** An enum Fact's names, by slot (null for the others). */
  readonly enumNames: readonly (readonly string[] | null)[];
  /** Each slot's value at the start. */
  readonly initialValues: Float64Array;
  readonly factCount: number;
  readonly triggerSlots: Int32Array;
  readonly timerSlots: Int32Array;
  readonly timeInStateSlot: number;
  readonly phaseSlot: number;
  readonly syncMarkerSlot: number;
  readonly yawDriftSlot: number;
  /** The drift's settings, radians: a `BODY` AnimState's ease (a second) and a `HOLD` one's most. */
  readonly driftYawRate: number;
  readonly driftMaxYaw: number;
  /** The drift's height: its half-life (seconds) and how far under the capsule a floor stands a
   * `GROUND` AnimState's visual (metres). */
  readonly driftHeightHalfLife: number;
  readonly driftGroundReach: number;
  /** The floor a `GROUND` AnimState stands on: `ANIM_DRIFT_GROUND`'s. */
  readonly driftGround: number;
  /** A `LEAN` AnimState's lean (`drift.lean`): radians per m/s² of sideways acceleration, the
   * most (radians) and its half-life (seconds). */
  readonly leanGain: number;
  readonly leanMax: number;
  readonly leanHalfLife: number;
  /** Whether an AnimState gives a yaw, tilt or height mode (the instance then needs a presentation
   * to show it). */
  readonly usesDrift: boolean;
  /** Whether an AnimState gives a tilt mode. */
  readonly usesTilt: boolean;
  /** Whether an AnimState gives the `LEAN` tilt (the instance then tracks its velocity's turn). */
  readonly usesLean: boolean;
  /** Whether an AnimState gives a height mode. */
  readonly usesHeight: boolean;
  /** Whether an AnimState matches a distance (the instance then counts its root's path). */
  readonly usesDistance: boolean;
  readonly syncGroups: readonly CompiledSyncGroup[];
  /** Every sync group's marker names, each once: what `syncMarker` compares with. */
  readonly markerNames: readonly string[];
  /** The clip slots the AnimStates and additive references name, in their first use's order. */
  readonly slots: readonly string[];
  readonly layers: readonly CompiledAnimLayer[];
  /** The pose modifiers, in their order. */
  readonly modifiers: readonly CompiledAnimModifier[];
  /** The IK targets, in the definition's order (an instance's target slots' order), and each one's
   * index by name. */
  readonly targets: readonly CompiledAnimTarget[];
  readonly targetIndex: ReadonlyMap<string, number>;
  /** The names of the clip curves its `HAND_IK`s read (a modifier's `curve` an index here), each
   * once: the curves its playbacks carry. */
  readonly ikCurves: readonly string[];
  /** The values' expressions, each into its own slot, worked out in order once a frame. */
  readonly expressions: readonly CompiledAnimExpression[];
  /** The deepest condition's or expression's stack. */
  readonly stackSize: number;
  /** The actions its AnimStates name, each once, in their first use's order, and each one's
   * `TRIGGER` Fact's slot. */
  readonly actions: readonly string[];
  readonly actionTriggerSlots: Int32Array;
};

// p385 L23
/**
 * A value's expression (a layer's weight, an AnimState's speed, a modifier's weight), compiled:
 * the slot its result goes into.
 * @internal
 */
export type CompiledAnimExpression = {
  readonly slot: number;
  readonly program: AnimConditionProgram;
};

// p387 N7
/**
 * A place in a graph's definition: its keys and indices from the top (`['layers', 0,
 * 'transitions', 3, 'when']`).
 * @internal
 */
export type AnimGraphPath = readonly (string | number)[];

// p387 N7
/**
 * A problem of a graph's definition: where (`path`), what (`message`, as `compileAnimGraph`'s
 * error has it after the path), and for a condition's or a value's the column in its text.
 * @internal
 */
export type AnimGraphProblem = {
  readonly path: AnimGraphPath;
  readonly message: string;
  /** The column (1-based) of a condition's or a value expression's error. */
  readonly column?: number;
};

/**
 * A path as the compile's errors write it: `layers[0].transitions[3].when`.
 * @internal
 */
export const formatAnimGraphPath = (path: AnimGraphPath) => {
  let text = '';
  for (const key of path) {
    text += typeof key === 'number' ? `[${key}]` : text ? `.${key}` : key;
  }
  return text;
};

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
/**
 * The built-ins a value expression can't read: a layer's, written as its rows run.
 * @internal
 */
export const ANIM_LAYER_BUILTINS = ['timeInState', 'phase', 'syncMarker'] as const;
const LAYER_BUILTINS = new Set<string>(ANIM_LAYER_BUILTINS);
const RESERVED = new Set<string>(['true', 'false', ...ANIM_BUILTINS]);
const ROLES = new Set<string>(BONE_ROLES);
// p385 L14
/** An AnimState's speed match's default playback rate range */
const DEFAULT_MATCH_CLAMP = [0.8, 1.25] as const;
// p385 L19
/** A distance match's default time rate range, and its default distance left */
const DEFAULT_DISTANCE_CLAMP = [0.5, 3] as const;
/**
 * The value a `STOP` or `PIVOT` distance match without `remaining` reads: the character's.
 * @internal
 */
export const ANIM_DEFAULT_REMAINING = 'stopDistance';
const DEFAULT_REMAINING = ANIM_DEFAULT_REMAINING;
const DISTANCE_KINDS: Readonly<Record<AnimDistanceMatchKind, number>> = ANIM_DISTANCE;
// p385 L18
/** The drift's defaults, degrees: a `BODY` AnimState's ease a second, a `HOLD` one's most */
const DEFAULT_DRIFT_YAW_RATE = 180;
const DEFAULT_DRIFT_MAX_YAW = 120;
const YAW_MODES: Readonly<Record<AnimYawMode, number>> = ANIM_YAW;
const TILT_MODES: Readonly<Record<AnimTiltMode, number>> = ANIM_TILT;
const HEIGHT_MODES: Readonly<Record<AnimHeightMode, number>> = ANIM_HEIGHT;
const REFERENCE_KINDS: Readonly<Record<'REST' | 'START' | 'END', number>> = ANIM_REFERENCE;
// p385 L35
/** The drift's height's defaults: its half-life, seconds, and the floor's reach, metres */
const DEFAULT_DRIFT_HEIGHT_HALF_LIFE = 0.05;
const DEFAULT_DRIFT_GROUND_REACH = 0.8;
// p402 Phase 2
/** A graph's `drift.ground`, compiled (`ANIM_DRIFT_GROUND`); an unknown one a problem */
const compileDriftGround = (
  def: AnimGraphDef,
  problem: (path: AnimGraphPath, message: string) => void
) => {
  const ground = def.drift?.ground ?? 'RAY';
  if (ground !== 'RAY' && ground !== 'FEET') {
    problem(['drift', 'ground'], `unknown ground '${ground as string}'`);
  }
  return ground === 'FEET' ? ANIM_DRIFT_GROUND.FEET : ANIM_DRIFT_GROUND.RAY;
};

// p405 Phase 4
/**
 * The lean's defaults (`AnimLeanDef`): degrees at an acceleration (m/s²), the most (degrees) and
 * the half-life (seconds).
 * @internal
 */
export const LEAN_DEFAULTS = { angle: 7, acceleration: 7, maxAngle: 12, halfLife: 0.15 } as const;

/** A graph's `drift.lean`, compiled: its gain, most and half-life; a key out of range a problem */
const compileDriftLean = (
  def: AnimGraphDef,
  problem: (path: AnimGraphPath, message: string) => void
) => {
  const lean = def.drift?.lean;
  const read = (key: keyof typeof LEAN_DEFAULTS, isValid: (value: number) => boolean) => {
    const value = lean?.[key] ?? LEAN_DEFAULTS[key];
    if (typeof value === 'number' && isValid(value)) return value;
    problem(
      ['drift', 'lean', key],
      key === 'halfLife'
        ? 'a half-life is 0 or more seconds'
        : key === 'acceleration'
          ? 'an acceleration is over 0'
          : 'an angle is over 0 to 45 degrees'
    );
    return LEAN_DEFAULTS[key];
  };
  const isAngle = (value: number) => value > 0 && value <= 45;
  const angle = read('angle', isAngle);
  const acceleration = read('acceleration', (value) => value > 0 && value < Infinity);
  const maxAngle = read('maxAngle', isAngle);
  const halfLife = read('halfLife', (value) => value >= 0 && value < Infinity);
  const radians = Math.PI / 180;
  return {
    leanGain: (angle * radians) / acceleration,
    leanMax: maxAngle * radians,
    leanHalfLife: halfLife,
  };
};

/** A definition's compile: its graph when it has no problem */
type CompileResult = {
  readonly graph: CompiledAnimGraph | null;
  readonly problems: readonly AnimGraphProblem[];
};
const compiled = new WeakMap<AnimGraphDef, CompileResult>();

/** A layer's compiled AnimStates an AnimState of its definition became (a Phrase's parts) */
type StateRange = { readonly first: number; readonly count: number };
/** An AnimState of a layer's definition, compiled: its range, its Phrase and choices */
type StateRef = StateRange & {
  count: number;
  phrase: AnimPhraseDef | null;
  readonly path: AnimGraphPath;
  readonly sync: string | undefined;
  entryChoice: number;
  stopChoice: number;
};
/** A row of a layer, from its AnimStates (null: any) to its target's (an any-state row's
 * exclusion) */
type RowItem = {
  readonly from: StateRange | null;
  readonly target: StateRange;
  readonly row: CompiledAnimTransition;
};
const NO_STATES: StateRange = { first: -1, count: 0 };

/**
 * Compiles a graph (cached per definition object: change a definition and it isn't seen; make a
 * new one).
 * @internal
 * @throws Error listing every problem of the definition with its path
 */
export const compileAnimGraph = (def: AnimGraphDef): CompiledAnimGraph => {
  const { graph, problems } = getCompileResult(def);
  if (graph) return graph;
  const lines = problems.map((p) => `- ${formatAnimGraphPath(p.path)}: ${p.message}`);
  throw new Error(`animation graph: ${problems.length} problem(s):\n${lines.join('\n')}`);
};

// p387 N7
/**
 * Every problem of a graph's definition, with its path (none: it compiles). Cached with the
 * compile, per definition object.
 * @internal
 * @throws what a definition the schema wouldn't take throws (a missing array)
 */
export const getAnimGraphProblems = (def: AnimGraphDef): readonly AnimGraphProblem[] =>
  getCompileResult(def).problems;

const getCompileResult = (def: AnimGraphDef) => {
  let result = compiled.get(def);
  if (!result) {
    result = compileGraph(def);
    compiled.set(def, result);
  }
  return result;
};

const compileGraph = (def: AnimGraphDef): CompileResult => {
  const problems: AnimGraphProblem[] = [];
  const problem = (path: AnimGraphPath, message: string, column?: number) =>
    problems.push(column === undefined ? { path, message } : { path, message, column });
  const driftGround = compileDriftGround(def, problem);
  const lean = compileDriftLean(def, problem);
  // Set by an AnimState giving a yaw mode, or matching a distance
  let usesDrift = false;
  let usesTilt = false;
  let usesLean = false;
  let usesHeight = false;
  let usesDistance = false;

  // The values: Facts, Vars, built-ins
  const valueNames: string[] = [];
  const kinds: number[] = [];
  const enumNames: (readonly string[] | null)[] = [];
  const initial: number[] = [];
  const valueSlots = new Map<string, number>();
  const addValue = (
    path: AnimGraphPath,
    name: string,
    kind: number,
    value: number,
    names?: readonly string[]
  ) => {
    if (!IDENTIFIER.test(name))
      problem(path, `'${name}' isn't a name a condition can read (letters, digits, _)`);
    else if (RESERVED.has(name)) problem(path, `'${name}' is reserved`);
    else if (valueSlots.has(name)) problem(path, `'${name}' is a Fact or Var already`);
    // A name given twice keeps its first slot
    if (!valueSlots.has(name)) valueSlots.set(name, valueNames.length);
    valueNames.push(name);
    kinds.push(kind);
    enumNames.push(names ?? null);
    initial.push(value);
  };
  for (const [name, fact] of Object.entries(def.facts)) {
    const path = ['facts', name];
    switch (fact.type) {
      case 'NUMBER':
        addValue(path, name, ANIM_VALUE_KIND.NUMBER, fact.default ?? 0);
        break;
      case 'BOOL':
        addValue(path, name, ANIM_VALUE_KIND.BOOL, fact.default ? 1 : 0);
        break;
      case 'TRIGGER':
        addValue(path, name, ANIM_VALUE_KIND.TRIGGER, 0);
        break;
      case 'ENUM': {
        const names = fact.names;
        if (!names.length) problem(path, 'an enum Fact needs names');
        if (new Set(names).size !== names.length) problem(path, 'an enum name is there twice');
        const index = fact.default === undefined ? 0 : names.indexOf(fact.default);
        if (index < 0) problem([...path, 'default'], `'${fact.default}' isn't one of its names`);
        addValue(path, name, ANIM_VALUE_KIND.ENUM, Math.max(index, 0), names);
        break;
      }
      default:
        problem(path, `unknown type '${(fact as { type: string }).type}'`);
    }
  }
  const factCount = valueNames.length;
  for (const [name, v] of Object.entries(def.vars ?? {})) {
    const path = ['vars', name];
    if (v.type === 'NUMBER') addValue(path, name, ANIM_VALUE_KIND.NUMBER, v.initial ?? 0);
    else if (v.type === 'BOOL') addValue(path, name, ANIM_VALUE_KIND.BOOL, v.initial ? 1 : 0);
    else if (v.type === 'TIMER') addValue(path, name, ANIM_VALUE_KIND.TIMER, 0);
    else problem(path, `unknown type '${(v as { type: string }).type}'`);
  }

  // The sync groups, and their markers' names for `syncMarker`
  const markerNames: string[] = [];
  const syncGroupIndex = new Map<string, number>();
  const syncGroups = Object.entries(def.syncGroups ?? {}).map(([name, group], g) => {
    const path = ['syncGroups', name];
    syncGroupIndex.set(name, g);
    if (!group.markers.length) problem([...path, 'markers'], 'a sync group needs a marker');
    if (new Set(group.markers).size !== group.markers.length) {
      problem([...path, 'markers'], 'a marker is there twice');
    }
    const markerIds = Int16Array.from(group.markers, (marker) => {
      let id = markerNames.indexOf(marker);
      if (id < 0) id = markerNames.push(marker) - 1;
      return id;
    });
    return { name, markers: group.markers, markerIds };
  });

  const timeInStateSlot = valueNames.length;
  const phaseSlot = timeInStateSlot + 1;
  const syncMarkerSlot = timeInStateSlot + 2;
  const yawDriftSlot = timeInStateSlot + 3;
  for (const name of ANIM_BUILTINS) {
    valueSlots.set(name, valueNames.length);
    valueNames.push(name);
    kinds.push(ANIM_VALUE_KIND.BUILTIN);
    enumNames.push(name === 'syncMarker' ? markerNames : null);
    initial.push(name === 'syncMarker' ? -1 : 0);
  }

  /** A numeric Fact's or Var's slot (a built-in or a bool too where allowed), else -1 and a
   * problem */
  const numericSlot = (path: AnimGraphPath, name: string, allowBool: boolean) => {
    const slot = valueSlots.get(name);
    const kind = slot === undefined ? -1 : kinds[slot];
    const isNumeric =
      kind === ANIM_VALUE_KIND.NUMBER ||
      kind === ANIM_VALUE_KIND.TIMER ||
      (allowBool && kind === ANIM_VALUE_KIND.BOOL);
    if (slot === undefined) problem(path, `no Fact or Var '${name}'`);
    else if (!isNumeric) problem(path, `'${name}' isn't a number${allowBool ? ' or a bool' : ''}`);
    return isNumeric ? slot! : -1;
  };

  // The masks
  const masks = def.masks ?? {};
  for (const [name, mask] of Object.entries(masks)) {
    mask.forEach((entry, i) => {
      const path = ['masks', name, i];
      if ((entry.role === undefined) === (entry.bone === undefined)) {
        problem(path, 'name the bone by `role` or by `bone`, one of them');
      } else if (entry.role !== undefined && !ROLES.has(entry.role)) {
        problem([...path, 'role'], `'${entry.role}' isn't a bone role`);
      }
      if (!(entry.weight >= 0 && entry.weight <= 1))
        problem([...path, 'weight'], 'a weight is 0-1');
    });
  }

  // The clip slots
  const slots: string[] = [];
  const slotIndex = (path: AnimGraphPath, slot: string) => {
    if (!slot) problem(path, 'a clip slot needs a name');
    let index = slots.indexOf(slot);
    if (index < 0) index = slots.push(slot) - 1;
    return index;
  };

  let stackSize = 1;
  const resolveName = (name: string): AnimConditionName | undefined => {
    const slot = valueSlots.get(name);
    return slot === undefined ? undefined : { slot, enumNames: enumNames[slot] ?? undefined };
  };
  const compileCondition = (path: AnimGraphPath, source: string, resolve = resolveName) => {
    try {
      const program = compileAnimCondition(source, parseAnimCondition(source), resolve);
      stackSize = Math.max(stackSize, program.stackSize);
      return program;
    } catch (error) {
      if (!(error instanceof AnimConditionError)) throw error;
      problem(path, error.message, error.column);
      return null;
    }
  };

  // p385 L23
  /** A value's slot: a bare name's (a numeric Fact's or Var's, as `numericSlot`), or an
   * expression's own, which the frame works out before the layers run (-1 and a problem) */
  const expressions: CompiledAnimExpression[] = [];
  const actions: string[] = [];
  const numericValue = (path: AnimGraphPath, source: string, allowBool: boolean) => {
    if (IDENTIFIER.test(source.trim())) return numericSlot(path, source.trim(), allowBool);
    const program = compileCondition(path, source, (name) =>
      LAYER_BUILTINS.has(name) ? undefined : resolveName(name)
    );
    if (!program) return -1;
    const slot = valueNames.length;
    valueNames.push(source);
    kinds.push(ANIM_VALUE_KIND.EXPRESSION);
    enumNames.push(null);
    initial.push(0);
    expressions.push({ slot, program });
    return slot;
  };

  /** An AnimState, or a Phrase's part (its motion's problems named by `motionPath`) */
  const compileState = (
    path: AnimGraphPath,
    state: AnimStateDef,
    motionPath: AnimGraphPath,
    part: string | null
  ): CompiledAnimState => {
    const { motion } = state;
    let kind: number = ANIM_MOTION.CLIP;
    let stateSlots: number[] = [];
    let blend1D: Blend1D | null = null;
    let blend2D: Blend2D | null = null;
    let xSlot = -1;
    let ySlot = -1;
    if ('slot' in motion) {
      stateSlots = [slotIndex([...motionPath, 'slot'], motion.slot)];
    } else if ('blend1D' in motion) {
      kind = ANIM_MOTION.BLEND_1D;
      const { x, points } = motion.blend1D;
      xSlot = numericValue([...motionPath, 'blend1D', 'x'], x, false);
      stateSlots = points.map((p, i) =>
        slotIndex([...motionPath, 'blend1D', 'points', i, 'slot'], p.slot)
      );
      if (!points.length)
        problem([...motionPath, 'blend1D', 'points'], 'a blend space needs points');
      else {
        const space = createBlend1D(points.map((p) => p.at));
        if (typeof space === 'number') {
          problem(
            [...motionPath, 'blend1D', 'points', space, 'at'],
            'another point is there already'
          );
        } else blend1D = space;
      }
    } else if ('blend2D' in motion) {
      kind = ANIM_MOTION.BLEND_2D;
      const { x, y, points } = motion.blend2D;
      xSlot = numericValue([...motionPath, 'blend2D', 'x'], x, false);
      ySlot = numericValue([...motionPath, 'blend2D', 'y'], y, false);
      stateSlots = points.map((p, i) =>
        slotIndex([...motionPath, 'blend2D', 'points', i, 'slot'], p.slot)
      );
      if (!points.length)
        problem([...motionPath, 'blend2D', 'points'], 'a blend space needs points');
      else {
        const space = createBlend2D(points.map((p) => p.at));
        if (typeof space === 'number') {
          problem(
            [...motionPath, 'blend2D', 'points', space, 'at'],
            'another point is there already'
          );
        } else blend2D = space;
      }
    } else {
      problem(
        motionPath,
        "a motion is `{ slot }`, `{ blend1D }`, `{ blend2D }` or (an AnimState's) `{ phrase }`"
      );
    }

    const loop = state.loop ?? 'LOOP';
    let syncGroup = -1;
    if (state.sync !== undefined) {
      syncGroup = syncGroupIndex.get(state.sync) ?? -1;
      if (syncGroup < 0) problem([...path, 'sync'], `no sync group '${state.sync}'`);
      if (loop === 'PING_PONG') problem([...path, 'sync'], "a PING_PONG AnimState can't be synced");
    }
    const speed = state.speed ?? 1;
    const speedSlot =
      typeof speed === 'string' ? numericValue([...path, 'speed'], speed, false) : -1;
    const startPhase = state.startPhase ?? 0;
    if (!(startPhase >= 0 && startPhase < 1)) {
      problem([...path, 'startPhase'], 'a start phase is 0 to under 1');
    }
    const { match } = state;
    const distance = match && 'distance' in match ? match : null;
    const phaseMatch = match && 'phase' in match ? match : null;
    const matchSlot =
      match && 'speed' in match ? numericSlot([...path, 'match', 'speed'], match.speed, false) : -1;
    const clamp = match && 'clamp' in match ? match.clamp : undefined;
    const [matchMin, matchMax] = clamp ?? (distance ? DEFAULT_DISTANCE_CLAMP : DEFAULT_MATCH_CLAMP);
    if (!(matchMin > 0 && matchMax >= matchMin)) {
      problem([...path, 'match', 'clamp'], 'a clamp is [min, max], 0 < min ≤ max');
    }
    let matchDistance: number = ANIM_DISTANCE.NONE;
    let remainingSlot = -1;
    if (distance) {
      usesDistance = true;
      if (Object.prototype.hasOwnProperty.call(DISTANCE_KINDS, distance.distance)) {
        matchDistance = DISTANCE_KINDS[distance.distance];
      } else
        problem([...path, 'match', 'distance'], `unknown distance match '${distance.distance}'`);
      if (kind !== ANIM_MOTION.CLIP) {
        problem([...path, 'match'], 'a distance match plays one clip (`{ slot }`)');
      }
      if ((state.loop ?? 'LOOP') !== 'ONCE') {
        problem([...path, 'match'], "a distance match's clip plays ONCE");
      }
      if (startPhase !== 0) {
        problem([...path, 'startPhase'], "a distance match places its clip's time itself");
      }
      if (matchDistance === ANIM_DISTANCE.START) {
        if (distance.remaining !== undefined) {
          problem([...path, 'match', 'remaining'], 'a START match has no distance left');
        }
      } else if (matchDistance !== ANIM_DISTANCE.NONE) {
        const name = distance.remaining ?? DEFAULT_REMAINING;
        remainingSlot = numericSlot([...path, 'match', 'remaining'], name, false);
      }
    }
    let phaseSlot = -1;
    if (phaseMatch) {
      phaseSlot = numericValue([...path, 'match', 'phase'], phaseMatch.phase, false);
      if (kind !== ANIM_MOTION.CLIP) {
        problem([...path, 'match'], 'a phase match plays one clip (`{ slot }`)');
      }
      if ((state.loop ?? 'LOOP') !== 'ONCE') {
        problem([...path, 'match'], "a phase match's clip plays ONCE");
      }
      if (startPhase !== 0) {
        problem([...path, 'startPhase'], "a phase match places its clip's phase itself");
      }
      if (state.sync !== undefined) problem([...path, 'sync'], "a phase match isn't synced");
    }
    const onEnterSlots: number[] = [];
    const onEnterValues: number[] = [];
    for (const [name, value] of Object.entries(state.onEnter ?? {})) {
      const slot = valueSlots.get(name);
      if (slot === undefined || slot < factCount || kinds[slot] === ANIM_VALUE_KIND.BUILTIN) {
        problem([...path, 'onEnter', name], `no Var '${name}' (a Fact is the game's to set)`);
        continue;
      }
      onEnterSlots.push(slot);
      onEnterValues.push(typeof value === 'boolean' ? (value ? 1 : 0) : value);
    }
    let yaw: number = ANIM_YAW.BODY;
    if (state.yaw !== undefined) {
      // A Phrase's parts take the Phrase's, so only a mode given anywhere counts
      if (state.yaw !== 'BODY') usesDrift = true;
      if (Object.prototype.hasOwnProperty.call(YAW_MODES, state.yaw)) yaw = YAW_MODES[state.yaw];
      else problem([...path, 'yaw'], `unknown yaw mode '${state.yaw}'`);
    }
    let tilt: number = ANIM_TILT.BODY;
    if (state.tilt !== undefined) {
      if (state.tilt !== 'BODY') usesDrift = usesTilt = true;
      if (state.tilt === 'LEAN') usesLean = true;
      if (Object.prototype.hasOwnProperty.call(TILT_MODES, state.tilt))
        tilt = TILT_MODES[state.tilt];
      else problem([...path, 'tilt'], `unknown tilt mode '${state.tilt}'`);
    }
    let height: number = ANIM_HEIGHT.BODY;
    if (state.height !== undefined) {
      if (state.height !== 'BODY') usesDrift = usesHeight = true;
      if (Object.prototype.hasOwnProperty.call(HEIGHT_MODES, state.height))
        height = HEIGHT_MODES[state.height];
      else problem([...path, 'height'], `unknown height mode '${state.height}'`);
    }
    let action = -1;
    if (state.action !== undefined) {
      const slot = valueSlots.get(state.action);
      if (slot === undefined || slot >= factCount || kinds[slot] !== ANIM_VALUE_KIND.TRIGGER) {
        problem(
          [...path, 'action'],
          `no TRIGGER Fact '${state.action}' (an action is its trigger)`
        );
      } else {
        action = actions.indexOf(state.action);
        if (action < 0) action = actions.push(state.action) - 1;
      }
    }
    let reference: number = ANIM_REFERENCE.LAYER;
    let referenceSlot = -1;
    let referenceTime = 0;
    if (typeof state.reference === 'object') {
      reference = ANIM_REFERENCE.SLOT;
      referenceSlot = slotIndex([...path, 'reference', 'slot'], state.reference.slot);
      referenceTime = state.reference.time;
    } else if (state.reference !== undefined) {
      if (Object.prototype.hasOwnProperty.call(REFERENCE_KINDS, state.reference)) {
        reference = REFERENCE_KINDS[state.reference];
      } else problem([...path, 'reference'], `unknown reference '${state.reference as string}'`);
      if (reference !== ANIM_REFERENCE.REST && kind !== ANIM_MOTION.CLIP) {
        problem([...path, 'reference'], "START and END are one clip's (`{ slot }`)");
      }
    }
    const turn = state.turn ?? 0;
    const turnSlot = typeof turn === 'string' ? numericValue([...path, 'turn'], turn, false) : -1;
    return {
      name: state.name,
      part,
      motion: kind,
      slots: Int16Array.from(stateSlots),
      blend1D,
      blend2D,
      xSlot,
      ySlot,
      speed: typeof speed === 'number' ? speed : 1,
      speedSlot,
      startPhase,
      matchSlot,
      matchMin,
      matchMax,
      matchDistance,
      remainingSlot,
      phaseSlot,
      loop,
      onEnterSlots: Int32Array.from(onEnterSlots),
      onEnterValues: Float64Array.from(onEnterValues),
      syncGroup,
      yaw,
      tilt,
      height,
      action,
      reference,
      referenceSlot,
      referenceTime,
      turn: typeof turn === 'number' ? turn : 0,
      turnSlot,
      isRebased: reference !== ANIM_REFERENCE.LAYER || turn !== 0,
    };
  };

  /** A switch kind's number (an unknown one a problem) */
  const compileKind = (path: AnimGraphPath, name: string | undefined) => {
    const kindName = name ?? 'CROSSFADE';
    const kind = Object.prototype.hasOwnProperty.call(ANIM_TRANSITION_KIND, kindName)
      ? ANIM_TRANSITION_KIND[kindName as keyof typeof ANIM_TRANSITION_KIND]
      : undefined;
    if (kind === undefined) problem(path, `unknown kind '${name}'`);
    return kind ?? ANIM_TRANSITION_KIND.CROSSFADE;
  };

  /** A Phrase part's switch: its seconds and kind (-1: the row's), its phase checked */
  const compilePartSwitch = (
    path: AnimGraphPath,
    part: { duration?: number; kind?: string; exitPhase?: number }
  ) => {
    if (part.duration !== undefined && !(part.duration >= 0)) {
      problem([...path, 'duration'], 'a duration is 0 or more seconds');
    }
    if (part.exitPhase !== undefined && !(part.exitPhase >= 0 && part.exitPhase <= 1)) {
      problem([...path, 'exitPhase'], 'a phase is 0-1');
    }
    return {
      duration: part.duration ?? -1,
      kind: part.kind === undefined ? -1 : compileKind([...path, 'kind'], part.kind),
    };
  };

  /** A Phrase's entry choice (its starts by `when`, else its loop) and stop choice (its stops by
   * `after` and `when`, else the first), into `choices` */
  const compilePhraseChoices = (ref: StateRef, choices: CompiledAnimChoice[]) => {
    const phrase = ref.phrase!;
    const phrasePath = [...ref.path, 'motion', 'phrase'];
    const starts = phrase.start ?? [];
    const stops = phrase.stop ?? [];
    const loop = ref.first + starts.length;
    const entry: CompiledAnimChoiceCandidate[] = starts.map((start, i) => {
      const startPath = [...phrasePath, 'start', i];
      return {
        to: ref.first + i,
        condition:
          start.when === undefined ? null : compileCondition([...startPath, 'when'], start.when),
        marker: -1,
        ...compilePartSwitch(startPath, start),
      };
    });
    entry.push({ to: loop, condition: null, marker: -1, duration: -1, kind: -1 });
    ref.entryChoice = choices.push({ candidates: entry }) - 1;
    if (!stops.length) return;
    const group = ref.sync === undefined ? undefined : syncGroups[syncGroupIndex.get(ref.sync)!];
    const stop: CompiledAnimChoiceCandidate[] = stops.map((part, i) => {
      const stopPath = [...phrasePath, 'stop', i];
      let marker = -1;
      if (part.after !== undefined && ref.sync === undefined) {
        problem(
          [...stopPath, 'after'],
          "a stop follows a marker of the Phrase's `sync` group: it has none"
        );
      } else if (part.after !== undefined && group && !group.markers.includes(part.after)) {
        problem(
          [...stopPath, 'after'],
          `'${part.after}' isn't a marker of the sync group '${ref.sync}'`
        );
      } else if (part.after !== undefined) marker = markerNames.indexOf(part.after);
      return {
        to: loop + 1 + i,
        condition:
          part.when === undefined ? null : compileCondition([...stopPath, 'when'], part.when),
        marker,
        ...compilePartSwitch(stopPath, part),
      };
    });
    stop.push({ ...stop[0], condition: null, marker: -1 });
    ref.stopChoice = choices.push({ candidates: stop }) - 1;
  };

  // The pose modifiers (before the layers: a layer keeps its STRIDE_WARP)
  const { modifiers, strideWarps, targets, targetIndex, ikCurves } = compileAnimModifiers(
    def,
    numericValue,
    problem
  );

  const compileLayer = (layer: AnimLayerDef, l: number): CompiledAnimLayer => {
    const path = ['layers', l];
    const isAdditive = layer.blend === 'ADDITIVE';
    if (l === 0 && (isAdditive || layer.mask !== undefined)) {
      problem(path, 'the first layer is the base: every bone, OVERRIDE (no mask, not ADDITIVE)');
    }
    if (layer.mask !== undefined && !(layer.mask in masks)) {
      problem([...path, 'mask'], `no Bone mask '${layer.mask}'`);
    }
    const weight = layer.weight ?? 1;
    const weightSlot =
      typeof weight === 'string' ? numericValue([...path, 'weight'], weight, true) : -1;
    const weightBlendTime = layer.weightBlendTime ?? 0;
    if (!(weightBlendTime >= 0)) {
      problem([...path, 'weightBlendTime'], 'a blend time is 0 or more seconds');
    }
    let referenceSlot = -1;
    let referenceTime = 0;
    if (layer.reference !== undefined && layer.reference !== 'REST') {
      if (!isAdditive) problem([...path, 'reference'], 'only an additive layer has a reference');
      referenceSlot = slotIndex([...path, 'reference', 'slot'], layer.reference.slot);
      referenceTime = layer.reference.time;
    }

    // The AnimStates: a Phrase's parts in its place
    const stateRefs = new Map<string, StateRef>();
    const states: CompiledAnimState[] = [];
    const phrases: StateRef[] = [];
    layer.states.forEach((state, s) => {
      const statePath = [...path, 'states', s];
      if (state.name.includes(':')) {
        problem(statePath, `'${state.name}': ':' is kept for a Phrase's parts`);
      }
      if (stateRefs.has(state.name)) problem(statePath, `'${state.name}' is an AnimState already`);
      const ref: StateRef = {
        first: states.length,
        count: 1,
        phrase: null,
        path: statePath,
        sync: state.sync,
        entryChoice: -1,
        stopChoice: -1,
      };
      const { motion } = state;
      if ('phrase' in motion) {
        if (state.action !== undefined) {
          problem(
            [...statePath, 'action'],
            "a Phrase isn't an action (its parts start and end apart)"
          );
        }
        if (state.loop !== undefined) {
          problem(
            [...statePath, 'loop'],
            "a Phrase's parts loop as theirs do (starts and stops ONCE)"
          );
        }
        const parts = listPhraseParts(state, motion.phrase, statePath);
        for (const p of parts) states.push(compileState(statePath, p.def, p.motionPath, p.part));
        ref.phrase = motion.phrase;
        ref.count = parts.length;
        phrases.push(ref);
      } else states.push(compileState(statePath, state, [...statePath, 'motion'], null));
      if (!stateRefs.has(state.name)) stateRefs.set(state.name, ref);
    });
    if (!states.length) problem([...path, 'states'], 'a layer needs an AnimState');
    // The drift is the instance's: the base layer's AnimStates drive it
    if (l > 0) {
      layer.states.forEach((state, s) => {
        const { motion } = state;
        const phrase = 'phrase' in motion ? motion.phrase : null;
        const hasYaw =
          state.yaw !== undefined ||
          phrase?.start?.some((part) => part.yaw !== undefined) ||
          phrase?.stop?.some((part) => part.yaw !== undefined);
        if (hasYaw)
          problem(
            [...path, 'states', s, 'yaw'],
            "only the base layer's AnimStates turn the visual"
          );
        if (state.tilt !== undefined) {
          problem(
            [...path, 'states', s, 'tilt'],
            "only the base layer's AnimStates tilt the visual"
          );
        }
        if (state.height !== undefined) {
          problem(
            [...path, 'states', s, 'height'],
            "only the base layer's AnimStates place the visual"
          );
        }
      });
    }
    const isMeshSpace = layer.space === 'MESH';
    layer.states.forEach((state, s) => {
      const statePath = [...path, 'states', s];
      if (state.reference !== undefined && !isAdditive) {
        problem(
          [...statePath, 'reference'],
          "only an additive layer's AnimStates have a reference"
        );
      }
      if (state.turn !== undefined && !(isAdditive && isMeshSpace)) {
        problem([...statePath, 'turn'], "only an ADDITIVE MESH layer's AnimStates turn");
      }
    });
    const entryRef = stateRefs.get(layer.entry);
    if (!entryRef) problem([...path, 'entry'], `no AnimState '${layer.entry}'`);
    // A Phrase starts in its loop
    const entry = entryRef ? entryRef.first + (entryRef.phrase?.start?.length ?? 0) : -1;

    const choices: CompiledAnimChoice[] = [];
    for (const ref of phrases) compilePhraseChoices(ref, choices);
    /** Where a row into an AnimState goes: it, or a Phrase's entry choice */
    const targetOf = (ref: StateRef | undefined) =>
      !ref
        ? { to: -1, choice: -1 }
        : ref.phrase
          ? { to: -1, choice: ref.entryChoice }
          : { to: ref.first, choice: -1 };

    const items: RowItem[] = (layer.transitions ?? []).map((row: AnimTransitionDef, t) => {
      const rowPath = [...path, 'transitions', t];
      const isAny = row.from === '*';
      const from = isAny ? null : stateRefs.get(row.from) ?? NO_STATES;
      if (from === NO_STATES) problem([...rowPath, 'from'], `no AnimState '${row.from}'`);
      const target = stateRefs.get(row.to);
      if (!target) problem([...rowPath, 'to'], `no AnimState '${row.to}'`);
      if (!(row.duration >= 0))
        problem([...rowPath, 'duration'], 'a duration is 0 or more seconds');
      if (row.minTimeInState !== undefined && !(row.minTimeInState >= 0)) {
        problem([...rowPath, 'minTimeInState'], 'a time is 0 or more seconds');
      }
      if (row.exitPhase !== undefined && !(row.exitPhase >= 0 && row.exitPhase <= 1)) {
        problem([...rowPath, 'exitPhase'], 'a phase is 0-1');
      }
      const kind = compileKind([...rowPath, 'kind'], row.kind);
      const compiledRow: CompiledAnimTransition = {
        index: t,
        isAny,
        from: from ? from.first : -1,
        ...targetOf(target),
        condition: row.when === undefined ? null : compileCondition([...rowPath, 'when'], row.when),
        duration: row.duration,
        kind,
        priority: row.priority ?? 0,
        minTimeInState: row.minTimeInState ?? 0,
        exitPhase: row.exitPhase ?? -1,
      };
      return { from, target: target ?? NO_STATES, row: compiledRow };
    });

    // A Phrase's own rows, after the table's
    let index = items.length;
    for (const ref of phrases) {
      const phrase = ref.phrase!;
      const phrasePath = [...ref.path, 'motion', 'phrase'];
      if (phrase.duration !== undefined && !(phrase.duration >= 0)) {
        problem([...phrasePath, 'duration'], 'a duration is 0 or more seconds');
      }
      if (phrase.kind !== undefined) compileKind([...phrasePath, 'kind'], phrase.kind);
      const stop = compileCondition([...phrasePath, 'stopWhen'], phrase.stopWhen);
      const notStop =
        stop && compileCondition([...phrasePath, 'stopWhen'], `!(${phrase.stopWhen})`);
      const thenRef = stateRefs.get(phrase.then);
      if (!thenRef) problem([...phrasePath, 'then'], `no AnimState '${phrase.then}'`);
      for (const spec of listPhraseRows(phrase)) {
        const target =
          spec.to === 'ENTRY'
            ? { to: -1, choice: ref.entryChoice }
            : spec.to === 'STOP'
              ? { to: -1, choice: ref.stopChoice }
              : spec.to === 'THEN'
                ? targetOf(thenRef)
                : { to: ref.first + spec.to, choice: -1 };
        items.push({
          from: { first: ref.first + spec.from, count: 1 },
          target: NO_STATES,
          row: {
            index: index++,
            isAny: false,
            from: ref.first + spec.from,
            ...target,
            condition: spec.when === 'STOP' ? stop : spec.when === 'NOT_STOP' ? notStop : null,
            duration: spec.duration,
            kind: ANIM_TRANSITION_KIND[spec.kind],
            priority: 0,
            minTimeInState: 0,
            exitPhase: spec.exitPhase ?? -1,
          },
        });
      }
    }
    const isIn = (range: StateRange, s: number) =>
      s >= range.first && s < range.first + range.count;
    // An any-state row never fires in (a part of) the AnimState it enters
    const rows = states.map((_, s) =>
      items
        .filter(({ from, target }) => (from ? isIn(from, s) : !isIn(target, s)))
        .map(({ row }) => row)
        .sort((a, b) => b.priority - a.priority || a.index - b.index)
    );
    return {
      name: layer.name,
      mask: layer.mask === undefined ? null : masks[layer.mask] ?? null,
      maskName: layer.mask ?? null,
      isAdditive,
      isMeshSpace,
      weight: typeof weight === 'number' ? weight : 1,
      weightSlot,
      weightRate: weightBlendTime > 0 ? 1 / weightBlendTime : Infinity,
      referenceSlot,
      referenceTime,
      entry,
      states,
      rows,
      choices,
      strideWarp: strideWarps.get(l) ?? -1,
      hasDistanceMatch: states.some((state) => state.matchDistance !== ANIM_DISTANCE.NONE),
      hasPhaseMatch: states.some((state) => state.phaseSlot >= 0),
      hasRebase: states.some((state) => state.isRebased),
    };
  };

  if (!def.layers.length) problem(['layers'], 'a graph needs a layer');
  const layerNames = new Set<string>();
  const layers = def.layers.map((layer, l) => {
    if (layerNames.has(layer.name)) problem(['layers', l], `'${layer.name}' is a layer already`);
    layerNames.add(layer.name);
    return compileLayer(layer, l);
  });

  if (problems.length) return { graph: null, problems };
  const graph: CompiledAnimGraph = {
    def,
    valueNames,
    valueSlots,
    valueKinds: Uint8Array.from(kinds),
    enumNames,
    initialValues: Float64Array.from(initial),
    factCount,
    triggerSlots: Int32Array.from(
      kinds.flatMap((kind, slot) => (kind === ANIM_VALUE_KIND.TRIGGER ? [slot] : []))
    ),
    timerSlots: Int32Array.from(
      kinds.flatMap((kind, slot) => (kind === ANIM_VALUE_KIND.TIMER ? [slot] : []))
    ),
    timeInStateSlot,
    phaseSlot,
    syncMarkerSlot,
    yawDriftSlot,
    driftYawRate: ((def.drift?.yawRate ?? DEFAULT_DRIFT_YAW_RATE) * Math.PI) / 180,
    driftMaxYaw: ((def.drift?.maxYaw ?? DEFAULT_DRIFT_MAX_YAW) * Math.PI) / 180,
    driftHeightHalfLife: def.drift?.heightHalfLife ?? DEFAULT_DRIFT_HEIGHT_HALF_LIFE,
    driftGroundReach: def.drift?.groundReach ?? DEFAULT_DRIFT_GROUND_REACH,
    driftGround,
    ...lean,
    usesDrift,
    usesTilt,
    usesLean,
    usesHeight,
    usesDistance,
    syncGroups,
    markerNames,
    slots,
    layers,
    modifiers,
    targets,
    targetIndex,
    ikCurves,
    expressions,
    stackSize,
    actions,
    actionTriggerSlots: Int32Array.from(actions, (action) => valueSlots.get(action)!),
  };
  return { graph, problems };
};
