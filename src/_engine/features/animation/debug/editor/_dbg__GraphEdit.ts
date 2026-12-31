// p387 Phase 3 (section 2), N5
/**
 * The animation editor's edits of a graph's definition, pure: the renames through the graph (N5:
 * a Fact or Var through every condition, value and name field, `onEnter` and `action`; an enum
 * name through the conditions comparing it; an AnimState through its layer's `entry`, rows,
 * Phrases' `then` and the machine view's `__layout`; a layer through the modifiers' `layer` and
 * `__layout`; a mask through the layers; a sync
 * group through the AnimStates), each name's checks, the new items (a Fact of a type, an
 * AnimState, a layer, a modifier, a motion of another kind), an AnimState's removal with its
 * rows, a list's move, and `getEditRoot`: the smallest place two documents differ, so a whole
 * document's edit is recorded as the subtree it changed. Each returns a new document (or value);
 * the Graph data tab writes it through `editAsset`.
 */
import type { AnimGraphAsset } from '../../AnimationSchema';
import { ANIM_BUILTINS, ANIM_DEFAULT_REMAINING } from '../../graph/AnimGraphCompile';
import type {
  AnimClipMotionDef,
  AnimFactDef,
  AnimGraphDef,
  AnimLayerDef,
  AnimModifierDef,
  AnimModifierType,
  AnimMotionDef,
  AnimStateDef,
  AnimVarDef,
} from '../../graph/AnimGraphTypes';
import { isSameJson, type Json, type JsonPath } from './_dbg__AssetDraft';
import { scanConditionTokens } from './_dbg__ConditionCompletions';

// p387 N13
/** The machine view's places: by layer name, then AnimState name ('*' the any-state node),
 * `[x, y]` */
export type GraphLayout = NonNullable<AnimGraphAsset['__layout']>;

/** A graph's document: its definition with the asset's keys (`id`, `name`, `description`,
 * `__layout`) */
export type GraphDoc = AnimGraphDef & {
  id?: string;
  name?: string;
  description?: string;
  __layout?: GraphLayout;
};

type Mutable<T> = { -readonly [K in keyof T]: T[K] extends object ? Mutable<T[K]> : T[K] };
/** A copy of a document to change in place */
type Draft = Mutable<GraphDoc> & Json;

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED = new Set<string>(['true', 'false', ...ANIM_BUILTINS]);

const copy = (doc: GraphDoc) => structuredClone(doc) as Draft;

const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The smallest place `prev` and `next` differ: down while one key of two objects with the same
 * keys in the same order, or one item of two arrays of one length, differs. Its path and `next`'s
 * value there, what one `editAsset` writes.
 */
export const getEditRoot = (
  prev: unknown,
  next: unknown,
  path: JsonPath = []
): { path: JsonPath; value: unknown } => {
  if (Array.isArray(prev) && Array.isArray(next) && prev.length === next.length) {
    const diffs = prev.flatMap((item, i) => (isSameJson(item, next[i]) ? [] : [i]));
    if (diffs.length === 1) return getEditRoot(prev[diffs[0]], next[diffs[0]], [...path, diffs[0]]);
  } else if (isPlain(prev) && isPlain(next)) {
    const keys = Object.keys(prev);
    const nextKeys = Object.keys(next);
    if (keys.length === nextKeys.length && keys.every((key, i) => key === nextKeys[i])) {
      const diffs = keys.filter((key) => !isSameJson(prev[key], next[key]));
      if (diffs.length === 1)
        return getEditRoot(prev[diffs[0]], next[diffs[0]], [...path, diffs[0]]);
    }
  }
  return { path, value: next };
};

/** A record with one key renamed in its place, the others in their order */
export const renameKey = <T>(record: Readonly<Record<string, T>>, from: string, to: string) =>
  Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key === from ? to : key, value])
  );

/** An array with one item moved from one index to another */
export const moveItem = <T>(items: readonly T[], from: number, to: number): T[] => {
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item);
  return next;
};

/** `base`, else `base2`, `base3`… : the first `isTaken` doesn't take */
export const getFreeName = (base: string, isTaken: (name: string) => boolean) => {
  if (!isTaken(base)) return base;
  for (let n = 2; ; n++) if (!isTaken(`${base}${n}`)) return `${base}${n}`;
};

// --- The texts: conditions, values and value names ---

/** Each condition, value expression and value name of a motion, through `map` (in place) */
const mapClipMotion = (motion: Mutable<AnimClipMotionDef>, map: (text: string) => string) => {
  if ('blend1D' in motion) motion.blend1D.x = map(motion.blend1D.x);
  if ('blend2D' in motion) {
    motion.blend2D.x = map(motion.blend2D.x);
    motion.blend2D.y = map(motion.blend2D.y);
  }
};

const mapMatch = (
  match: Mutable<NonNullable<AnimStateDef['match']>> | undefined,
  map: (text: string) => string
) => {
  if (!match) return;
  if ('speed' in match) match.speed = map(match.speed);
  if ('remaining' in match && match.remaining !== undefined) match.remaining = map(match.remaining);
  if ('phase' in match) match.phase = map(match.phase);
};

const mapState = (state: Mutable<AnimStateDef>, map: (text: string) => string) => {
  if (typeof state.speed === 'string') state.speed = map(state.speed);
  if (typeof state.turn === 'string') state.turn = map(state.turn);
  mapMatch(state.match, map);
  const { motion } = state;
  if ('phrase' in motion) {
    const { phrase } = motion;
    phrase.stopWhen = map(phrase.stopWhen);
    for (const part of [...(phrase.start ?? []), ...(phrase.stop ?? [])]) {
      if (part.when !== undefined) part.when = map(part.when);
      mapMatch(part.match, map);
    }
    mapClipMotion(phrase.loop, map);
  } else mapClipMotion(motion, map);
};

/**
 * Every condition, value expression and value name of a graph through `map` (a copy): the rows'
 * `when`, the Phrases' `stopWhen` and parts' `when`, the layers' and modifiers' weights, the
 * AnimStates' speed and turn, the matches' names and phases, the blend axes, an `AIM_YAW`'s
 * `yaw`, an `ORIENTATION_WARP`'s direction.
 */
export const mapGraphTexts = (doc: GraphDoc, map: (text: string) => string): GraphDoc => {
  const next = copy(doc);
  for (const layer of next.layers) {
    if (typeof layer.weight === 'string') layer.weight = map(layer.weight);
    for (const state of layer.states) mapState(state, map);
    for (const row of layer.transitions ?? []) if (row.when !== undefined) row.when = map(row.when);
  }
  for (const modifier of next.modifiers ?? []) {
    if (typeof modifier.weight === 'string') modifier.weight = map(modifier.weight);
    if (modifier.type === 'AIM_YAW') modifier.yaw = map(modifier.yaw);
    if (modifier.type === 'ORIENTATION_WARP') {
      modifier.direction.left = map(modifier.direction.left);
      modifier.direction.forward = map(modifier.direction.forward);
    }
  }
  return next;
};

/** A text with a name renamed where it's read (a name token, not a function's call) */
export const renameInText = (text: string, from: string, to: string) => {
  const tokens = scanConditionTokens(text);
  let next = text;
  for (let i = tokens.length - 1; i >= 0; i--) {
    const token = tokens[i];
    if (token.kind !== 'NAME' || token.text !== from) continue;
    if (tokens[i + 1]?.kind === 'OP' && tokens[i + 1].text === '(') continue;
    next = next.slice(0, token.start) + to + next.slice(token.end);
  }
  return next;
};

/** A text with an enum Fact's quoted name renamed beside it in `==` / `!=`, either side */
export const renameEnumInText = (text: string, fact: string, from: string, to: string) => {
  const tokens = scanConditionTokens(text);
  const isFactAt = (i: number) => tokens[i]?.kind === 'NAME' && tokens[i].text === fact;
  const isEquality = (i: number) =>
    tokens[i]?.kind === 'OP' && (tokens[i].text === '==' || tokens[i].text === '!=');
  let next = text;
  for (let i = tokens.length - 1; i >= 0; i--) {
    const token = tokens[i];
    if (token.kind !== 'STRING' || !token.isClosed || token.text.slice(1, -1) !== from) continue;
    const isBeside =
      (isEquality(i - 1) && isFactAt(i - 2)) || (isEquality(i + 1) && isFactAt(i + 2));
    if (!isBeside) continue;
    const quote = token.text[0];
    next = next.slice(0, token.start) + quote + to + quote + next.slice(token.end);
  }
  return next;
};

// --- The names' checks ---

/** Why a Fact's or Var's name can't be `name` (`current`: its own now), or null */
export const getValueNameError = (doc: GraphDoc, name: string, current: string | null) => {
  if (!name) return 'A name is needed';
  if (!IDENTIFIER.test(name)) return `'${name}': letters, digits and _, not first a digit`;
  if (RESERVED.has(name)) return `'${name}' is reserved`;
  if (name === current) return null;
  if (name in doc.facts || name in (doc.vars ?? {})) return `'${name}' is a Fact or Var already`;
  return null;
};

/** Why a name of a set of names (a layer, a mask, a sync group, an AnimState) can't be `name` */
export const getNameError = (
  names: readonly string[],
  name: string,
  current: string | null,
  what: string
) => {
  if (!name) return 'A name is needed';
  if (name !== current && names.includes(name)) return `'${name}' is ${what} already`;
  return null;
};

/** Why an AnimState of a layer can't be named `name` */
export const getStateNameError = (layer: AnimLayerDef, name: string, current: string | null) => {
  if (name.includes(':')) return `'${name}': ':' is kept for a Phrase's parts`;
  return getNameError(
    layer.states.map((state) => state.name),
    name,
    current,
    'an AnimState'
  );
};

// --- The renames ---

/** A Fact or Var renamed through the graph: its key in its place, every text, `onEnter`, `action` */
export const renameValue = (
  doc: GraphDoc,
  kind: 'facts' | 'vars',
  from: string,
  to: string
): GraphDoc => {
  const next = mapGraphTexts(doc, (text) => renameInText(text, from, to)) as Draft;
  if (kind === 'facts') next.facts = renameKey(next.facts, from, to);
  else next.vars = renameKey(next.vars ?? {}, from, to);
  // A STOP or PIVOT match without `remaining` reads the default's name: it's written now
  const nameRemaining = (match: Mutable<NonNullable<AnimStateDef['match']>> | undefined) => {
    if (match && 'distance' in match && match.distance !== 'START' && !match.remaining) {
      match.remaining = to;
    }
  };
  for (const layer of next.layers) {
    for (const state of layer.states) {
      if (from === ANIM_DEFAULT_REMAINING) {
        nameRemaining(state.match);
        if ('phrase' in state.motion) {
          const { phrase } = state.motion;
          for (const part of [...(phrase.start ?? []), ...(phrase.stop ?? [])]) {
            nameRemaining(part.match);
          }
        }
      }
      if (kind === 'facts' && state.action === from) state.action = to;
      if (kind === 'vars' && state.onEnter && from in state.onEnter) {
        state.onEnter = renameKey(state.onEnter, from, to);
      }
    }
  }
  return next;
};

/** An enum Fact's name renamed: in its `names` and `default`, and in the conditions comparing it */
export const renameEnumName = (doc: GraphDoc, fact: string, from: string, to: string): GraphDoc => {
  const next = mapGraphTexts(doc, (text) => renameEnumInText(text, fact, from, to)) as Draft;
  const def = next.facts[fact];
  if (def?.type === 'ENUM') {
    def.names = def.names.map((name) => (name === from ? to : name));
    if (def.default === from) def.default = to;
  }
  return next;
};

/** An AnimState of a layer renamed: its name, the layer's `entry`, its rows, Phrases' `then` */
export const renameState = (doc: GraphDoc, layer: number, from: string, to: string): GraphDoc => {
  const next = copy(doc);
  const def = next.layers[layer];
  if (!def) return next;
  if (def.entry === from) def.entry = to;
  for (const state of def.states) {
    if (state.name === from) state.name = to;
    if ('phrase' in state.motion && state.motion.phrase.then === from) {
      state.motion.phrase.then = to;
    }
  }
  for (const row of def.transitions ?? []) {
    if (row.from === from) row.from = to;
    if (row.to === from) row.to = to;
  }
  // p402 Phase 3: a `LIMB_CLAMP` (p404: a `HAND_IK`) on this layer naming it
  for (const modifier of next.modifiers ?? []) {
    if ((modifier.type !== 'LIMB_CLAMP' && modifier.type !== 'HAND_IK') || !modifier.states) {
      continue;
    }
    if ((modifier.layer ?? next.layers[0].name) !== def.name) continue;
    modifier.states = modifier.states.map((name) => (name === from ? to : name));
  }
  const places = next.__layout?.[def.name];
  if (places && from in places) next.__layout![def.name] = renameKey(places, from, to);
  return next;
};

/** A layer renamed: its name and the modifiers' `layer` (and a `LOOK_AT`'s `keepChest`) naming it */
export const renameLayer = (doc: GraphDoc, layer: number, to: string): GraphDoc => {
  const next = copy(doc);
  const from = next.layers[layer]?.name;
  if (from === undefined) return next;
  next.layers[layer].name = to;
  for (const modifier of next.modifiers ?? []) {
    if (modifier.layer === from) modifier.layer = to;
    // p403: a `LOOK_AT` keeping the chest by this layer
    if (modifier.type === 'LOOK_AT' && modifier.keepChest === from) modifier.keepChest = to;
  }
  if (next.__layout && from in next.__layout) next.__layout = renameKey(next.__layout, from, to);
  return next;
};

/** A Bone mask renamed: its key in its place and the layers' `mask` */
export const renameMask = (doc: GraphDoc, from: string, to: string): GraphDoc => {
  const next = copy(doc);
  next.masks = renameKey(next.masks ?? {}, from, to);
  for (const layer of next.layers) if (layer.mask === from) layer.mask = to;
  return next;
};

/** A sync group renamed: its key in its place and the AnimStates' `sync` */
export const renameSyncGroup = (doc: GraphDoc, from: string, to: string): GraphDoc => {
  const next = copy(doc);
  next.syncGroups = renameKey(next.syncGroups ?? {}, from, to);
  for (const layer of next.layers) {
    for (const state of layer.states) if (state.sync === from) state.sync = to;
  }
  return next;
};

// --- The new items ---

/** The Fact types and the Var types, in the selects' order */
export const FACT_TYPES = ['NUMBER', 'BOOL', 'ENUM', 'TRIGGER'] as const;
export const VAR_TYPES = ['NUMBER', 'BOOL', 'TIMER'] as const;

/** A Fact of a type, its default left out (an enum's names two to start with) */
export const createFact = (type: AnimFactDef['type']): AnimFactDef =>
  type === 'ENUM' ? { type, names: ['A', 'B'] } : { type };

/** A Fact given another type: an enum keeps its names, a number or bool its default as it fits */
export const convertFact = (fact: AnimFactDef, type: AnimFactDef['type']): AnimFactDef => {
  if (fact.type === type) return fact;
  if (type === 'ENUM') return createFact('ENUM');
  if (type === 'NUMBER' && fact.type === 'BOOL' && fact.default) return { type, default: 1 };
  if (type === 'BOOL' && fact.type === 'NUMBER' && fact.default) return { type, default: true };
  return { type };
};

/** A Var of a type, its initial value left out */
export const createVar = (type: AnimVarDef['type']): AnimVarDef => ({ type });

/** An AnimState on a clip slot */
export const createState = (name: string, slot: string): AnimStateDef => ({
  name,
  motion: { slot },
});

/** A copy of an AnimState after it, named after it */
export const duplicateState = (layer: AnimLayerDef, index: number): AnimLayerDef => {
  const state = layer.states[index];
  const names = new Set(layer.states.map((s) => s.name));
  const name = getFreeName(state.name, (n) => names.has(n));
  const states = [...layer.states];
  states.splice(index + 1, 0, { ...structuredClone(state), name });
  return { ...layer, states };
};

/** A layer without an AnimState, and without the rows from or to it; its `entry` the first left
 * when it was the one removed */
export const removeState = (layer: AnimLayerDef, index: number): AnimLayerDef => {
  const name = layer.states[index]?.name;
  const states = layer.states.filter((_, i) => i !== index);
  const transitions = layer.transitions?.filter((row) => row.from !== name && row.to !== name);
  const entry = layer.entry === name ? states[0]?.name ?? '' : layer.entry;
  return {
    ...layer,
    entry,
    states,
    ...(transitions && { transitions }),
  };
};

/** A layer over the others: one AnimState on the slot `idle` */
export const createLayer = (name: string): AnimLayerDef => ({
  name,
  entry: 'idle',
  states: [createState('idle', 'idle')],
});

/** The pose modifiers' types, in the select's order */
export const MODIFIER_TYPES = [
  'STRIDE_WARP',
  'ORIENTATION_WARP',
  'FOOT_LOCK',
  'FOOT_IK',
  'AIM_YAW',
  'TWO_BONE_IK',
  'CHAIN_IK',
  'LIMB_CLAMP',
  'LOOK_AT',
  'AIM_IK',
  'HAND_IK',
  'SPRING_CHAIN',
  'JIGGLE',
] as const satisfies readonly AnimModifierType[];

/** A pose modifier of a type, its required fields the character's Facts' names (an IK one's
 * bones a humanoid's roles, its target `target`) */
export const createModifier = (type: AnimModifierType): AnimModifierDef => {
  if (type === 'ORIENTATION_WARP') {
    return { type, direction: { left: 'velocityLeft', forward: 'velocityForward' } };
  }
  if (type === 'AIM_YAW') return { type, yaw: 'aimYaw' };
  if (type === 'TWO_BONE_IK') {
    return {
      type,
      root: 'LEFT_UPPER_ARM',
      mid: 'LEFT_LOWER_ARM',
      end: 'LEFT_HAND',
      target: 'target',
    };
  }
  if (type === 'CHAIN_IK') {
    return { type, from: 'SPINE_1', to: 'HEAD', solver: 'FABRIK', target: 'target' };
  }
  if (type === 'LOOK_AT') return { type, target: 'target' };
  if (type === 'AIM_IK') return { type, target: 'target', barrel: 'barrel' };
  if (type === 'HAND_IK') return { type, side: 'LEFT', target: 'target' };
  // p405: a humanoid's spine, a placeholder an app's tail or tentacle replaces
  if (type === 'SPRING_CHAIN') return { type, from: 'SPINE_1', to: 'HEAD' };
  // p405 Phase 2: a humanoid's head, a placeholder an app's ear or pouch replaces
  if (type === 'JIGGLE') return { type, bone: 'HEAD' };
  return { type };
};

// p401
/** The graph with a target renamed, and the modifiers naming it (an IK modifier's, a `LOOK_AT`'s,
 * an `AIM_IK`'s or a `HAND_IK`'s target, a pole's, an `AIM_IK`'s barrel) */
export const renameTarget = (doc: GraphDoc, from: string, to: string): GraphDoc => {
  const next = copy(doc);
  next.targets = renameKey(next.targets ?? {}, from, to);
  next.modifiers = next.modifiers?.map((modifier) => {
    if (
      modifier.type !== 'TWO_BONE_IK' &&
      modifier.type !== 'CHAIN_IK' &&
      modifier.type !== 'LOOK_AT' &&
      modifier.type !== 'AIM_IK' &&
      modifier.type !== 'HAND_IK'
    ) {
      return modifier;
    }
    // A hand on a wall has no target (p404 Phase 4)
    const renamed = modifier.target === from ? { ...modifier, target: to } : { ...modifier };
    if (
      (renamed.type === 'TWO_BONE_IK' || renamed.type === 'HAND_IK') &&
      renamed.pole &&
      'target' in renamed.pole
    ) {
      if (renamed.pole.target === from) renamed.pole = { target: to };
    }
    // p403 Phase 2
    if (renamed.type === 'AIM_IK' && renamed.barrel === from) renamed.barrel = to;
    return renamed;
  });
  return next;
};

/** A motion's kinds: a clip slot, a 1D or 2D blend space, a Phrase */
export type MotionKind = 'SLOT' | 'BLEND_1D' | 'BLEND_2D' | 'PHRASE';

/** What kind a motion is */
export const getMotionKind = (motion: AnimMotionDef): MotionKind =>
  'phrase' in motion
    ? 'PHRASE'
    : 'blend1D' in motion
      ? 'BLEND_1D'
      : 'blend2D' in motion
        ? 'BLEND_2D'
        : 'SLOT';

/** A motion's first clip slot ('' for none) */
export const getMotionSlot = (motion: AnimMotionDef): string => {
  if ('phrase' in motion) return getMotionSlot(motion.phrase.loop);
  if ('blend1D' in motion) return motion.blend1D.points[0]?.slot ?? '';
  if ('blend2D' in motion) return motion.blend2D.points[0]?.slot ?? '';
  return motion.slot;
};

/**
 * A motion made another kind from its first slot: a blend space's one point on it, over `axis`
 * (and `axis` for both of a 2D one's), a Phrase looping it into `then`. A Phrase made a clip
 * motion is its loop when that's the kind.
 */
export const convertMotion = (
  motion: AnimMotionDef,
  kind: MotionKind,
  defaults: { axis: string; then: string }
): AnimMotionDef => {
  if (getMotionKind(motion) === kind) return motion;
  if ('phrase' in motion && getMotionKind(motion.phrase.loop) === kind) return motion.phrase.loop;
  const slot = getMotionSlot(motion);
  if (kind === 'SLOT') return { slot };
  if (kind === 'BLEND_1D') return { blend1D: { x: defaults.axis, points: [{ slot, at: 0 }] } };
  if (kind === 'BLEND_2D') {
    return { blend2D: { x: defaults.axis, y: defaults.axis, points: [{ slot, at: [0, 0] }] } };
  }
  return {
    phrase: {
      loop: 'phrase' in motion ? motion.phrase.loop : (motion as AnimClipMotionDef),
      stopWhen: 'false',
      then: defaults.then,
    },
  };
};

/**
 * An AnimState with another motion: a Phrase takes no `loop` nor `action`, so they go.
 */
export const setStateMotion = (state: AnimStateDef, motion: AnimMotionDef): AnimStateDef => {
  if (!('phrase' in motion)) return { ...state, motion };
  const { loop: _, action: __, ...rest } = state;
  return { ...rest, motion };
};

/**
 * A Var's or Fact's value writes as an AnimState's `onEnter` has them, read from text: `name =
 * value` pairs by commas (`airborne = false, dip = 0`), a value a number or `true` / `false`.
 * @returns the writes, or the error to show
 */
export const parseOnEnter = (
  text: string
): { value: Record<string, number | boolean> } | { error: string } => {
  const value: Record<string, number | boolean> = {};
  for (const part of text.split(',')) {
    if (!part.trim()) continue;
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(\S+)\s*$/.exec(part);
    const raw = match?.[2];
    const number = raw === undefined ? NaN : Number(raw);
    if (!match || (raw !== 'true' && raw !== 'false' && !Number.isFinite(number))) {
      return { error: `'${part.trim()}': write it name = a number, true or false` };
    }
    value[match[1]] = raw === 'true' ? true : raw === 'false' ? false : number;
  }
  return { value };
};

/** An AnimState's `onEnter` as text, `parseOnEnter`'s form */
export const formatOnEnter = (writes: Readonly<Record<string, number | boolean>> | undefined) =>
  Object.entries(writes ?? {})
    .map(([name, value]) => `${name} = ${value}`)
    .join(', ');
