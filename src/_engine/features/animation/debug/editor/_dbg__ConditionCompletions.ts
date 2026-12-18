// p387 Phase 3 (section 1, N6)
/**
 * The condition field's checks and completions, pure: what a graph's conditions and value
 * expressions may name (`createConditionContext`: its Facts, Vars and built-ins, an enum Fact's
 * names, the sync groups' markers), a text checked as the compile would (`checkConditionText`: the
 * column and the reason of its first error), and the completions at a caret
 * (`getConditionCompletions`: the names, functions and `true` / `false` by prefix where an operand
 * goes, an enum Fact's quoted names after `==` / `!=` or inside the quote, `syncMarker`'s markers
 * the same way), applied by `applyConditionCompletion`. The field is `_dbg__ConditionField.ts`.
 */
import {
  ANIM_CONDITION_FUNCTIONS,
  AnimConditionError,
  compileAnimCondition,
  parseAnimCondition,
  type AnimConditionName,
} from '../../graph/AnimCondition';
import { ANIM_BUILTINS, ANIM_LAYER_BUILTINS } from '../../graph/AnimGraphCompile';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';

/** A condition (a row's `when`, a Phrase's `stopWhen`) or a value expression (a weight, a speed,
 * a blend space's axis): a value's bare name must be a number's, and a layer's built-ins are out */
export type ConditionMode = 'CONDITION' | 'VALUE';

/** A name a condition reads, as the completions show it */
export type ConditionNameInfo = {
  readonly name: string;
  readonly kind: 'FACT' | 'VAR' | 'BUILTIN';
  /** The Fact's or Var's type; a built-in's `BUILTIN` */
  readonly type: string;
  /** An enum Fact's names, `syncMarker`'s markers: what `==` / `!=` compare it with, quoted */
  readonly enumNames?: readonly string[];
  readonly description: string;
};

/** What a field's text may name: the graph's names in its order (Facts, Vars, built-ins) */
export type ConditionContext = {
  readonly mode: ConditionMode;
  /** A value's bare name may be a `BOOL` too (a layer's or a modifier's weight) */
  readonly allowBool: boolean;
  readonly names: ReadonlyMap<string, ConditionNameInfo>;
  /** Each marker's sync groups, for its completion's description */
  readonly markerGroups: ReadonlyMap<string, readonly string[]>;
};

/** A text's first error: its column (1-based) and what's wrong there */
export type ConditionCheck = { readonly column: number; readonly reason: string };

/** A completion: its text, where the caret goes in it, its group and description */
export type ConditionCompletion = {
  readonly label: string;
  readonly insert: string;
  /** The caret's place in `insert` (default its end: a function's after its `(`) */
  readonly caret?: number;
  readonly group: string;
  readonly description: string;
};

/** The completions at a caret: what they replace (`from` to `to`) and what was typed of it */
export type ConditionCompletions = {
  readonly from: number;
  readonly to: number;
  readonly prefix: string;
  /** Whether the place asks for a quoted name (after `==` / `!=`, or in the quote) */
  readonly isQuoted: boolean;
  readonly items: readonly ConditionCompletion[];
};

const BUILTIN_DESCRIPTIONS: Readonly<Record<(typeof ANIM_BUILTINS)[number], string>> = {
  timeInState: "Seconds in the layer's current AnimState",
  phase: "The layer's current AnimState's phase",
  syncMarker: "The last marker of its sync group passed: a marker's name, quoted",
  yawDrift: "The visual's yaw less the body's, radians, positive left",
};

const FUNCTION_DESCRIPTIONS: Readonly<Record<keyof typeof ANIM_CONDITION_FUNCTIONS, string>> = {
  abs: 'abs(x): x without its sign',
  min: 'min(a, b): the lower',
  max: 'max(a, b): the higher',
  clamp: 'clamp(x, min, max): x within min and max',
  wrapAngle: 'wrapAngle(x): radians into -π to π, the short way round',
};

const FUNCTION_ARGS: Readonly<Record<keyof typeof ANIM_CONDITION_FUNCTIONS, string>> = {
  abs: 'x',
  min: 'a, b',
  max: 'a, b',
  clamp: 'x, min, max',
  wrapAngle: 'x',
};

const LAYER_BUILTINS = new Set<string>(ANIM_LAYER_BUILTINS);
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const NAME_CHAR = /[A-Za-z0-9_]/;

/**
 * What a graph's conditions (or, with `mode: 'VALUE'`, its value expressions) may name: its Facts,
 * then its Vars (a name given twice keeps its first, as the compile), then the built-ins (a value
 * reads `yawDrift` alone of them).
 */
export const createConditionContext = (
  def: Pick<AnimGraphDef, 'facts' | 'vars' | 'syncGroups'>,
  options: { mode?: ConditionMode; allowBool?: boolean } = {}
): ConditionContext => {
  const mode = options.mode ?? 'CONDITION';
  const names = new Map<string, ConditionNameInfo>();
  const add = (info: ConditionNameInfo) => {
    if (!names.has(info.name)) names.set(info.name, info);
  };
  for (const [name, fact] of Object.entries(def.facts ?? {})) {
    const enumNames = fact.type === 'ENUM' ? fact.names : undefined;
    add({
      name,
      kind: 'FACT',
      type: fact.type,
      enumNames,
      description: enumNames ? `ENUM Fact: ${enumNames.join(', ')}` : `${fact.type} Fact`,
    });
  }
  for (const [name, v] of Object.entries(def.vars ?? {})) {
    add({ name, kind: 'VAR', type: v.type, description: `${v.type} Var` });
  }
  const markerGroups = new Map<string, string[]>();
  for (const [group, { markers }] of Object.entries(def.syncGroups ?? {})) {
    for (const marker of markers) {
      const groups = markerGroups.get(marker);
      if (groups) groups.push(group);
      else markerGroups.set(marker, [group]);
    }
  }
  for (const name of ANIM_BUILTINS) {
    if (mode === 'VALUE' && LAYER_BUILTINS.has(name)) continue;
    add({
      name,
      kind: 'BUILTIN',
      type: 'BUILTIN',
      enumNames: name === 'syncMarker' ? [...markerGroups.keys()] : undefined,
      description: BUILTIN_DESCRIPTIONS[name],
    });
  }
  return { mode, allowBool: Boolean(options.allowBool), names, markerGroups };
};

/**
 * A text's first error as the compile finds it (its column and reason), or null: it compiles. A
 * value's bare name must be a `NUMBER` or `TIMER` Fact or Var (a `BOOL` too with `allowBool`).
 * Empty text is an error at column 1; a field whose text may be left out checks that itself.
 */
export const checkConditionText = (
  source: string,
  context: ConditionContext
): ConditionCheck | null => {
  const trimmed = source.trim();
  if (!trimmed) {
    return {
      column: 1,
      reason: context.mode === 'VALUE' ? 'a value is needed' : 'a condition is needed',
    };
  }
  if (context.mode === 'VALUE' && IDENTIFIER.test(trimmed)) {
    const info = context.names.get(trimmed);
    const column = source.indexOf(trimmed) + 1;
    const isNumeric =
      info?.kind !== 'BUILTIN' &&
      (info?.type === 'NUMBER' ||
        info?.type === 'TIMER' ||
        (context.allowBool && info?.type === 'BOOL'));
    if (!info || info.kind === 'BUILTIN') {
      return { column, reason: `no Fact or Var '${trimmed}'` };
    }
    if (!isNumeric) {
      return {
        column,
        reason: `'${trimmed}' isn't a number${context.allowBool ? ' or a bool' : ''}`,
      };
    }
    return null;
  }
  const resolve = (name: string): AnimConditionName | undefined => {
    const info = context.names.get(name);
    return info ? { slot: 0, enumNames: info.enumNames } : undefined;
  };
  try {
    compileAnimCondition(source, parseAnimCondition(source), resolve);
    return null;
  } catch (error) {
    if (!(error instanceof AnimConditionError)) throw error;
    return { column: error.column, reason: error.reason };
  }
};

/** A token of a text being typed: a string may be open (no closing quote yet) */
export type ConditionToken = {
  readonly kind: 'NAME' | 'NUMBER' | 'STRING' | 'OP';
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly isClosed?: boolean;
};

const SYMBOLS = [
  '||',
  '&&',
  '==',
  '!=',
  '<=',
  '>=',
  '<',
  '>',
  '+',
  '-',
  '*',
  '/',
  '!',
  '(',
  ')',
  ',',
];

/** A text's tokens as the condition's tokenizer cuts them, any other character an `OP` of one. */
export const scanConditionTokens = (source: string) => {
  const tokens: ConditionToken[] = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      i++;
      continue;
    }
    const rest = source.slice(i);
    const number = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(rest);
    const name = number ? null : /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    const match = number ?? name;
    if (match) {
      const end = i + match[0].length;
      tokens.push({ kind: number ? 'NUMBER' : 'NAME', start: i, end, text: match[0] });
      i = end;
      continue;
    }
    if (c === "'" || c === '"') {
      const close = source.indexOf(c, i + 1);
      const end = close < 0 ? source.length : close + 1;
      tokens.push({
        kind: 'STRING',
        start: i,
        end,
        text: source.slice(i, end),
        isClosed: close >= 0,
      });
      i = end;
      continue;
    }
    const symbol = SYMBOLS.find((s) => source.startsWith(s, i)) ?? c;
    tokens.push({ kind: 'OP', start: i, end: i + symbol.length, text: symbol });
    i += symbol.length;
  }
  return tokens;
};

const startsWithFolded = (text: string, prefix: string) =>
  text.toLowerCase().startsWith(prefix.toLowerCase());

/** The quoted names an enum (or `syncMarker`) is compared with, by prefix */
const getQuotedItems = (
  info: ConditionNameInfo,
  prefix: string,
  quote: string,
  context: ConditionContext
): ConditionCompletion[] =>
  (info.enumNames ?? [])
    .filter((name) => startsWithFolded(name, prefix))
    .map((name) => ({
      label: `${quote}${name}${quote}`,
      insert: `${quote}${name}${quote}`,
      group: info.name === 'syncMarker' ? 'Markers' : `${info.name}'s names`,
      description:
        info.name === 'syncMarker'
          ? `A marker of ${(context.markerGroups.get(name) ?? []).join(', ')}`
          : `${info.name} is ${name}`,
    }));

/** The names, functions and literals an operand may be, by prefix, in the context's order */
const getOperandItems = (prefix: string, context: ConditionContext, hasCall: boolean) => {
  const items: ConditionCompletion[] = [];
  const groups = { FACT: 'Facts', VAR: 'Vars', BUILTIN: 'Built-ins' } as const;
  for (const info of context.names.values()) {
    if (!startsWithFolded(info.name, prefix)) continue;
    items.push({
      label: info.name,
      insert: info.name,
      group: groups[info.kind],
      description: info.description,
    });
  }
  for (const name of Object.keys(ANIM_CONDITION_FUNCTIONS) as (keyof typeof FUNCTION_ARGS)[]) {
    if (!startsWithFolded(name, prefix)) continue;
    items.push({
      label: `${name}(${FUNCTION_ARGS[name]})`,
      insert: hasCall ? name : `${name}(`,
      group: 'Functions',
      description: FUNCTION_DESCRIPTIONS[name],
    });
  }
  for (const literal of ['true', 'false']) {
    if (startsWithFolded(literal, prefix)) {
      items.push({ label: literal, insert: literal, group: 'Values', description: 'A bool' });
    }
  }
  return items;
};

/** The name compared with by the `==` / `!=` before `index`, when it's one with quoted names */
const getComparedName = (
  tokens: readonly ConditionToken[],
  index: number,
  context: ConditionContext
) => {
  const op = tokens[index - 1];
  const name = tokens[index - 2];
  if (op?.kind !== 'OP' || (op.text !== '==' && op.text !== '!=')) return undefined;
  if (name?.kind !== 'NAME') return undefined;
  const info = context.names.get(name.text);
  return info?.enumNames ? info : undefined;
};

/**
 * The completions at a caret: in a quote after `==` / `!=` an enum's names (or `syncMarker`'s
 * markers) by what's typed in it; right after `==` / `!=` the same names quoted, by an unquoted
 * word typed there; where an operand goes the Facts, Vars, built-ins, functions and `true` /
 * `false` by the word's prefix (case ignored). Null where none goes: after a name, a number, a
 * string or `)` (an operator does), inside a number.
 */
export const getConditionCompletions = (
  source: string,
  caret: number,
  context: ConditionContext
): ConditionCompletions | null => {
  const tokens = scanConditionTokens(source);
  // In a quote
  const stringIndex = tokens.findIndex(
    (t) => t.kind === 'STRING' && t.start < caret && (t.isClosed ? caret < t.end : true)
  );
  if (stringIndex >= 0) {
    const token = tokens[stringIndex];
    const info = getComparedName(tokens, stringIndex, context);
    if (!info) return null;
    let to = token.end;
    if (!token.isClosed) {
      to = caret;
      while (to < source.length && NAME_CHAR.test(source[to])) to++;
    }
    const prefix = source.slice(token.start + 1, caret);
    const items = getQuotedItems(info, prefix, token.text[0], context);
    return { from: token.start, to, prefix, isQuoted: true, items };
  }
  const wordIndex = tokens.findIndex((t) => t.start < caret && caret <= t.end);
  const word = wordIndex >= 0 ? tokens[wordIndex] : undefined;
  if (word && word.kind === 'NUMBER') return null;
  const isWord = word?.kind === 'NAME';
  const from = isWord ? word.start : caret;
  const to = isWord ? word.end : caret;
  const prefix = source.slice(from, caret);
  // The token before the word (or the caret)
  let before = tokens.length;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].end <= from) before = i;
    else break;
  }
  const beforeIndex = before === tokens.length ? -1 : before;
  const info = getComparedName(tokens, beforeIndex + 1, context);
  if (info) {
    return {
      from,
      to,
      prefix,
      isQuoted: true,
      items: getQuotedItems(info, prefix, "'", context),
    };
  }
  const previous = beforeIndex >= 0 ? tokens[beforeIndex] : undefined;
  // After a name, a number, a string or `)` an operator goes
  if (previous && (previous.kind !== 'OP' || previous.text === ')')) return null;
  const hasCall = source[to] === '(';
  return { from, to, prefix, isQuoted: false, items: getOperandItems(prefix, context, hasCall) };
};

/** The text with a completion in its place, and the caret after it (a function's in its `()`) */
export const applyConditionCompletion = (
  source: string,
  completions: Pick<ConditionCompletions, 'from' | 'to'>,
  item: ConditionCompletion
) => {
  const text = source.slice(0, completions.from) + item.insert + source.slice(completions.to);
  return { text, caret: completions.from + (item.caret ?? item.insert.length) };
};
