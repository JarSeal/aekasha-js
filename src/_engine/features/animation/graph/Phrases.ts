// Phrases (p384 Phase 3, G6, G17): a Phrase AnimState compiles into AnimStates of its own (its
// parts: each start, the loop, each stop, named by the Phrase with the part beside it) and rows the
// graph generates between them, so the stack, the fades, inertialization and the sync groups serve
// it unchanged. What the rows can't say is a choice: a row into the Phrase goes to the first start
// whose `when` holds (else the loop), a stop row to the stop whose `after` is the foot planted last
// and whose `when` holds (else the first stop), resolved when the row fires. This module lists the
// parts and the rows for the compile (`AnimGraphCompile.ts`) and resolves a choice for the runtime;
// import-free but the conditions' evaluation.
import { evaluateCondition, type AnimConditionProgram } from './AnimCondition';
import type { AnimGraphPath } from './AnimGraphCompile';
import type { AnimPhraseDef, AnimStateDef, AnimTransitionKind } from './AnimGraphTypes';

/**
 * A Phrase's own switches by default: seconds and kind.
 * @internal
 */
export const PHRASE_DEFAULTS = { duration: 0.2, kind: 'INERTIALIZE' } as const;

/**
 * A part of a Phrase as an AnimState's definition: its label (`start:0`, `loop`, `stop:1`), the
 * definition and the path its motion's problems are named by.
 * @internal
 */
export type PhrasePart = {
  readonly part: string;
  readonly def: AnimStateDef;
  readonly motionPath: AnimGraphPath;
};

/**
 * A row a Phrase generates: from a part (its offset in the parts), to a part, its entry choice
 * (`ENTRY`), its stop choice (`STOP`) or its `then`, with its condition (a source, or `NOT_STOP`:
 * `stopWhen`'s negation), phase, time and kind.
 * @internal
 */
export type PhraseRow = {
  readonly from: number;
  readonly to: number | 'ENTRY' | 'STOP' | 'THEN';
  readonly when: 'STOP' | 'NOT_STOP' | null;
  readonly exitPhase: number | undefined;
  readonly duration: number;
  readonly kind: AnimTransitionKind;
};

/**
 * A candidate of a choice: the AnimState it enters, its condition (null: it holds), the marker
 * the layer's `syncMarker` must be (-1: any) and its switch's seconds and kind (-1: the row's).
 * @internal
 */
export type CompiledAnimChoiceCandidate = {
  readonly to: number;
  readonly condition: AnimConditionProgram | null;
  readonly marker: number;
  readonly duration: number;
  readonly kind: number;
};

/**
 * A choice a row goes to: its candidates in the order they're tried.
 * @internal
 */
export type CompiledAnimChoice = { readonly candidates: readonly CompiledAnimChoiceCandidate[] };

/**
 * A Phrase's parts as AnimStates: its starts (`ONCE`), its loop, its stops (`ONCE`), sharing the
 * Phrase's name, `speed`, `match`, `yaw`, `tilt`, `height`, `reference`, `turn` and `sync` (a
 * start's or stop's own `match` and `yaw` over the Phrase's); its `onEnter` on the starts and the
 * loop.
 * @internal
 */
export const listPhraseParts = (
  state: AnimStateDef,
  phrase: AnimPhraseDef,
  path: AnimGraphPath
) => {
  const shared = {
    name: state.name,
    speed: state.speed,
    sync: state.sync,
    match: state.match,
    tilt: state.tilt,
    height: state.height,
    reference: state.reference,
    turn: state.turn,
  };
  const parts: PhrasePart[] = [];
  (phrase.start ?? []).forEach((start, i) =>
    parts.push({
      part: `start:${i}`,
      def: {
        ...shared,
        motion: { slot: start.slot },
        loop: 'ONCE',
        onEnter: state.onEnter,
        yaw: start.yaw ?? state.yaw,
        match: start.match ?? state.match,
        startPhase: start.startPhase,
      },
      motionPath: [...path, 'motion', 'phrase', 'start', i],
    })
  );
  parts.push({
    part: 'loop',
    def: {
      ...shared,
      motion: phrase.loop,
      loop: 'LOOP',
      onEnter: state.onEnter,
      yaw: state.yaw,
      startPhase: state.startPhase,
    },
    motionPath: [...path, 'motion', 'phrase', 'loop'],
  });
  (phrase.stop ?? []).forEach((stop, i) =>
    parts.push({
      part: `stop:${i}`,
      def: {
        ...shared,
        motion: { slot: stop.slot },
        loop: 'ONCE',
        yaw: stop.yaw ?? state.yaw,
        match: stop.match ?? state.match,
        startPhase: stop.startPhase,
      },
      motionPath: [...path, 'motion', 'phrase', 'stop', i],
    })
  );
  return parts;
};

/**
 * The rows a Phrase generates, in the order they're tried (after the table's rows of the same
 * priority): from a start or the loop into a stop when `stopWhen` holds; from a start into the
 * loop at its `exitPhase`; from a stop into the Phrase again when `stopWhen` no longer holds, or
 * into `then` at its `exitPhase`. Without stops, `stopWhen` goes to `then`.
 * @internal
 */
export const listPhraseRows = (phrase: AnimPhraseDef): PhraseRow[] => {
  const starts = phrase.start ?? [];
  const stops = phrase.stop ?? [];
  const loop = starts.length;
  const duration = phrase.duration ?? PHRASE_DEFAULTS.duration;
  const kind = phrase.kind ?? PHRASE_DEFAULTS.kind;
  const rows: PhraseRow[] = [];
  const toStop = stops.length ? 'STOP' : 'THEN';
  for (let from = 0; from <= loop; from++) {
    rows.push({ from, to: toStop, when: 'STOP', exitPhase: undefined, duration, kind });
  }
  starts.forEach((start, i) =>
    rows.push({ from: i, to: loop, when: null, exitPhase: start.exitPhase ?? 1, duration, kind })
  );
  stops.forEach((stop, i) => {
    const from = loop + 1 + i;
    rows.push({ from, to: 'ENTRY', when: 'NOT_STOP', exitPhase: undefined, duration, kind });
    rows.push({ from, to: 'THEN', when: null, exitPhase: stop.exitPhase ?? 1, duration, kind });
  });
  return rows;
};

/**
 * The candidate of a choice that holds now: its condition on the instance's values and stack,
 * its marker against the layer's `syncMarker`; null when none does.
 * @internal
 */
export const resolveChoice = (
  choice: CompiledAnimChoice,
  values: Float64Array,
  stack: Float64Array,
  marker: number
) => {
  const { candidates } = choice;
  for (let c = 0; c < candidates.length; c++) {
    const candidate = candidates[c];
    if (candidate.marker >= 0 && candidate.marker !== marker) continue;
    if (candidate.condition && !evaluateCondition(candidate.condition, values, stack)) continue;
    return candidate;
  }
  return null;
};
