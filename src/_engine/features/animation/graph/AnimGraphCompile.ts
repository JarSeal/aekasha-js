// An animation graph's compile (p384 Phase 2): the definition checked whole and turned into
// indices, so the frame's evaluation compares numbers and walks arrays. Every name gets a value
// slot (the Facts, the Vars, then the built-ins), each layer's rows are merged per AnimState with
// the any-state rows and sorted by priority, the conditions are compiled (`AnimCondition.ts`) and
// the blend spaces triangulated (`BlendSpace.ts`). Cached per definition object. Import-free.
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
  AnimStateDef,
  AnimTransitionDef,
  BoneMaskDef,
} from './AnimGraphTypes';
import { BONE_ROLES } from './AnimGraphTypes';
import { ANIM_VALUE_KIND } from './AnimGraphSeam';
import { createBlend1D, createBlend2D, type Blend1D, type Blend2D } from './BlendSpace';

/**
 * The built-in values a condition reads, per layer: the active AnimState's time in it (seconds),
 * its normalized phase and the last marker of its sync group passed (a marker's index in the
 * graph's `markerNames`, -1 for none).
 * @internal
 */
export const ANIM_BUILTINS = ['timeInState', 'phase', 'syncMarker'] as const;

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
  /** Its index in the layer's table (the debug views, the tie order). */
  readonly index: number;
  /** An any-state row. */
  readonly isAny: boolean;
  /** The AnimState it enters. */
  readonly to: number;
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
  readonly name: string;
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
  readonly loop: AnimationLoop;
  /** The Vars its entry sets, and their values. */
  readonly onEnterSlots: Int32Array;
  readonly onEnterValues: Float64Array;
  /** Its sync group's index in the graph's `syncGroups`, -1 for none. */
  readonly syncGroup: number;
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
  /** An additive layer's reference: a clip slot and its time, or -1 for the rest pose. */
  readonly referenceSlot: number;
  readonly referenceTime: number;
  readonly entry: number;
  readonly states: readonly CompiledAnimState[];
  /** Per AnimState, its rows and the any-state rows not to it, by priority then table order. */
  readonly rows: readonly (readonly CompiledAnimTransition[])[];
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
  readonly syncGroups: readonly CompiledSyncGroup[];
  /** Every sync group's marker names, each once: what `syncMarker` compares with. */
  readonly markerNames: readonly string[];
  /** The clip slots the AnimStates and additive references name, in their first use's order. */
  readonly slots: readonly string[];
  readonly layers: readonly CompiledAnimLayer[];
  /** The deepest condition's stack. */
  readonly stackSize: number;
};

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED = new Set<string>(['true', 'false', ...ANIM_BUILTINS]);
const ROLES = new Set<string>(BONE_ROLES);

const compiled = new WeakMap<AnimGraphDef, CompiledAnimGraph>();

/**
 * Compiles a graph (cached per definition object: change a definition and it isn't seen; make a
 * new one).
 * @internal
 * @throws Error listing every problem of the definition with its path
 */
export const compileAnimGraph = (def: AnimGraphDef): CompiledAnimGraph => {
  const cached = compiled.get(def);
  if (cached) return cached;
  const graph = compileGraph(def);
  compiled.set(def, graph);
  return graph;
};

const compileGraph = (def: AnimGraphDef): CompiledAnimGraph => {
  const problems: string[] = [];
  const problem = (path: string, message: string) => problems.push(`${path}: ${message}`);

  // The values: Facts, Vars, built-ins
  const valueNames: string[] = [];
  const kinds: number[] = [];
  const enumNames: (readonly string[] | null)[] = [];
  const initial: number[] = [];
  const valueSlots = new Map<string, number>();
  const addValue = (
    path: string,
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
    const path = `facts.${name}`;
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
        if (index < 0) problem(`${path}.default`, `'${fact.default}' isn't one of its names`);
        addValue(path, name, ANIM_VALUE_KIND.ENUM, Math.max(index, 0), names);
        break;
      }
      default:
        problem(path, `unknown type '${(fact as { type: string }).type}'`);
    }
  }
  const factCount = valueNames.length;
  for (const [name, v] of Object.entries(def.vars ?? {})) {
    const path = `vars.${name}`;
    if (v.type === 'NUMBER') addValue(path, name, ANIM_VALUE_KIND.NUMBER, v.initial ?? 0);
    else if (v.type === 'BOOL') addValue(path, name, ANIM_VALUE_KIND.BOOL, v.initial ? 1 : 0);
    else if (v.type === 'TIMER') addValue(path, name, ANIM_VALUE_KIND.TIMER, 0);
    else problem(path, `unknown type '${(v as { type: string }).type}'`);
  }

  // The sync groups, and their markers' names for `syncMarker`
  const markerNames: string[] = [];
  const syncGroupIndex = new Map<string, number>();
  const syncGroups = Object.entries(def.syncGroups ?? {}).map(([name, group], g) => {
    const path = `syncGroups.${name}`;
    syncGroupIndex.set(name, g);
    if (!group.markers.length) problem(`${path}.markers`, 'a sync group needs a marker');
    if (new Set(group.markers).size !== group.markers.length) {
      problem(`${path}.markers`, 'a marker is there twice');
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
  for (const name of ANIM_BUILTINS) {
    valueSlots.set(name, valueNames.length);
    valueNames.push(name);
    kinds.push(ANIM_VALUE_KIND.BUILTIN);
    enumNames.push(name === 'syncMarker' ? markerNames : null);
    initial.push(name === 'syncMarker' ? -1 : 0);
  }

  /** A numeric Fact's or Var's slot (a built-in or a bool too where allowed), else -1 and a
   * problem */
  const numericSlot = (path: string, name: string, allowBool: boolean) => {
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
      const path = `masks.${name}[${i}]`;
      if ((entry.role === undefined) === (entry.bone === undefined)) {
        problem(path, 'name the bone by `role` or by `bone`, one of them');
      } else if (entry.role !== undefined && !ROLES.has(entry.role)) {
        problem(`${path}.role`, `'${entry.role}' isn't a bone role`);
      }
      if (!(entry.weight >= 0 && entry.weight <= 1)) problem(`${path}.weight`, 'a weight is 0-1');
    });
  }

  // The clip slots
  const slots: string[] = [];
  const slotIndex = (path: string, slot: string) => {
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
  const compileCondition = (path: string, source: string) => {
    try {
      const program = compileAnimCondition(source, parseAnimCondition(source), resolveName);
      stackSize = Math.max(stackSize, program.stackSize);
      return program;
    } catch (error) {
      if (!(error instanceof AnimConditionError)) throw error;
      problem(path, error.message);
      return null;
    }
  };

  const compileState = (path: string, state: AnimStateDef): CompiledAnimState => {
    const { motion } = state;
    let kind: number = ANIM_MOTION.CLIP;
    let stateSlots: number[] = [];
    let blend1D: Blend1D | null = null;
    let blend2D: Blend2D | null = null;
    let xSlot = -1;
    let ySlot = -1;
    if ('slot' in motion) {
      stateSlots = [slotIndex(`${path}.motion.slot`, motion.slot)];
    } else if ('blend1D' in motion) {
      kind = ANIM_MOTION.BLEND_1D;
      const { x, points } = motion.blend1D;
      xSlot = numericSlot(`${path}.motion.blend1D.x`, x, false);
      stateSlots = points.map((p, i) =>
        slotIndex(`${path}.motion.blend1D.points[${i}].slot`, p.slot)
      );
      if (!points.length) problem(`${path}.motion.blend1D.points`, 'a blend space needs points');
      else {
        const space = createBlend1D(points.map((p) => p.at));
        if (typeof space === 'number') {
          problem(`${path}.motion.blend1D.points[${space}].at`, 'another point is there already');
        } else blend1D = space;
      }
    } else if ('blend2D' in motion) {
      kind = ANIM_MOTION.BLEND_2D;
      const { x, y, points } = motion.blend2D;
      xSlot = numericSlot(`${path}.motion.blend2D.x`, x, false);
      ySlot = numericSlot(`${path}.motion.blend2D.y`, y, false);
      stateSlots = points.map((p, i) =>
        slotIndex(`${path}.motion.blend2D.points[${i}].slot`, p.slot)
      );
      if (!points.length) problem(`${path}.motion.blend2D.points`, 'a blend space needs points');
      else {
        const space = createBlend2D(points.map((p) => p.at));
        if (typeof space === 'number') {
          problem(`${path}.motion.blend2D.points[${space}].at`, 'another point is there already');
        } else blend2D = space;
      }
    } else {
      problem(`${path}.motion`, 'a motion is `{ slot }`, `{ blend1D }` or `{ blend2D }`');
    }

    const loop = state.loop ?? 'LOOP';
    let syncGroup = -1;
    if (state.sync !== undefined) {
      syncGroup = syncGroupIndex.get(state.sync) ?? -1;
      if (syncGroup < 0) problem(`${path}.sync`, `no sync group '${state.sync}'`);
      if (loop === 'PING_PONG') problem(`${path}.sync`, "a PING_PONG AnimState can't be synced");
    }
    const speed = state.speed ?? 1;
    const speedSlot = typeof speed === 'string' ? numericSlot(`${path}.speed`, speed, false) : -1;
    const onEnterSlots: number[] = [];
    const onEnterValues: number[] = [];
    for (const [name, value] of Object.entries(state.onEnter ?? {})) {
      const slot = valueSlots.get(name);
      if (slot === undefined || slot < factCount || kinds[slot] === ANIM_VALUE_KIND.BUILTIN) {
        problem(`${path}.onEnter.${name}`, `no Var '${name}' (a Fact is the game's to set)`);
        continue;
      }
      onEnterSlots.push(slot);
      onEnterValues.push(typeof value === 'boolean' ? (value ? 1 : 0) : value);
    }
    return {
      name: state.name,
      motion: kind,
      slots: Int16Array.from(stateSlots),
      blend1D,
      blend2D,
      xSlot,
      ySlot,
      speed: typeof speed === 'number' ? speed : 1,
      speedSlot,
      loop,
      onEnterSlots: Int32Array.from(onEnterSlots),
      onEnterValues: Float64Array.from(onEnterValues),
      syncGroup,
    };
  };

  const compileLayer = (layer: AnimLayerDef, l: number): CompiledAnimLayer => {
    const path = `layers[${l}]`;
    const isAdditive = layer.blend === 'ADDITIVE';
    if (l === 0 && (isAdditive || layer.mask !== undefined)) {
      problem(path, 'the first layer is the base: every bone, OVERRIDE (no mask, not ADDITIVE)');
    }
    if (layer.mask !== undefined && !(layer.mask in masks)) {
      problem(`${path}.mask`, `no Bone mask '${layer.mask}'`);
    }
    const weight = layer.weight ?? 1;
    const weightSlot =
      typeof weight === 'string' ? numericSlot(`${path}.weight`, weight, true) : -1;
    let referenceSlot = -1;
    let referenceTime = 0;
    if (layer.reference !== undefined && layer.reference !== 'REST') {
      if (!isAdditive) problem(`${path}.reference`, 'only an additive layer has a reference');
      referenceSlot = slotIndex(`${path}.reference.slot`, layer.reference.slot);
      referenceTime = layer.reference.time;
    }

    const stateIndex = new Map<string, number>();
    const states = layer.states.map((state, s) => {
      const statePath = `${path}.states[${s}]`;
      if (stateIndex.has(state.name)) problem(statePath, `'${state.name}' is an AnimState already`);
      stateIndex.set(state.name, s);
      return compileState(statePath, state);
    });
    if (!states.length) problem(`${path}.states`, 'a layer needs an AnimState');
    const entry = stateIndex.get(layer.entry) ?? -1;
    if (entry < 0) problem(`${path}.entry`, `no AnimState '${layer.entry}'`);

    const transitions = (layer.transitions ?? []).map((row: AnimTransitionDef, t) => {
      const rowPath = `${path}.transitions[${t}]`;
      const isAny = row.from === '*';
      const from = isAny ? -1 : stateIndex.get(row.from) ?? -2;
      if (from === -2) problem(`${rowPath}.from`, `no AnimState '${row.from}'`);
      const to = stateIndex.get(row.to) ?? -1;
      if (to < 0) problem(`${rowPath}.to`, `no AnimState '${row.to}'`);
      if (!(row.duration >= 0)) problem(`${rowPath}.duration`, 'a duration is 0 or more seconds');
      if (row.minTimeInState !== undefined && !(row.minTimeInState >= 0)) {
        problem(`${rowPath}.minTimeInState`, 'a time is 0 or more seconds');
      }
      if (row.exitPhase !== undefined && !(row.exitPhase >= 0 && row.exitPhase <= 1)) {
        problem(`${rowPath}.exitPhase`, 'a phase is 0-1');
      }
      const kindName = row.kind ?? 'CROSSFADE';
      const kind = Object.prototype.hasOwnProperty.call(ANIM_TRANSITION_KIND, kindName)
        ? ANIM_TRANSITION_KIND[kindName]
        : undefined;
      if (kind === undefined) problem(`${rowPath}.kind`, `unknown kind '${row.kind as string}'`);
      const compiledRow: CompiledAnimTransition = {
        index: t,
        isAny,
        to,
        condition: row.when === undefined ? null : compileCondition(`${rowPath}.when`, row.when),
        duration: row.duration,
        kind: kind ?? ANIM_TRANSITION_KIND.CROSSFADE,
        priority: row.priority ?? 0,
        minTimeInState: row.minTimeInState ?? 0,
        exitPhase: row.exitPhase ?? -1,
      };
      return { from, row: compiledRow };
    });
    const rows = states.map((_, s) =>
      transitions
        .filter(({ from, row }) => from === s || (row.isAny && row.to !== s))
        .map(({ row }) => row)
        .sort((a, b) => b.priority - a.priority || a.index - b.index)
    );
    return {
      name: layer.name,
      mask: layer.mask === undefined ? null : masks[layer.mask] ?? null,
      maskName: layer.mask ?? null,
      isAdditive,
      isMeshSpace: layer.space === 'MESH',
      weight: typeof weight === 'number' ? weight : 1,
      weightSlot,
      referenceSlot,
      referenceTime,
      entry,
      states,
      rows,
    };
  };

  if (!def.layers.length) problem('layers', 'a graph needs a layer');
  const layerNames = new Set<string>();
  const layers = def.layers.map((layer, l) => {
    if (layerNames.has(layer.name)) problem(`layers[${l}]`, `'${layer.name}' is a layer already`);
    layerNames.add(layer.name);
    return compileLayer(layer, l);
  });

  if (problems.length) {
    throw new Error(
      `animation graph: ${problems.length} problem(s):\n${problems.map((p) => `- ${p}`).join('\n')}`
    );
  }
  return {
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
    syncGroups,
    markerNames,
    slots,
    layers,
    stackSize,
  };
};
