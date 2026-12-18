import { describe, expect, test } from 'vitest';
import type { AnimLayerDef, AnimTransitionDef } from '../../graph/AnimGraphTypes';
import {
  createTransitionRow,
  formatRowSelection,
  getRowAtPath,
  getRowProblems,
  insertTransitionRow,
  NEW_ROW_DURATION,
  readRowSelection,
  removeTransitionRow,
  toTransitionTableRow,
} from './_dbg__TransitionRows';

// p387 Phase 3 section 3: the editable Transition table's rows, pure

const LAYER: AnimLayerDef = {
  name: 'base',
  entry: 'idle',
  states: [
    { name: 'idle', motion: { slot: 'idle' } },
    { name: 'walk', motion: { slot: 'walk' } },
  ],
  transitions: [
    { from: 'idle', to: 'walk', when: 'speed > 0.1', duration: 0.2 },
    {
      from: 'walk',
      to: 'idle',
      duration: 0.3,
      kind: 'INERTIALIZE',
      priority: 2,
      minTimeInState: 0.5,
      exitPhase: 0.9,
    },
  ],
};
const ROWS = LAYER.transitions as AnimTransitionDef[];

describe('the rows as the table shows them', () => {
  test("each key's default as the compile reads it", () => {
    expect(toTransitionTableRow(ROWS[0], 0)).toEqual({
      key: '0',
      index: 0,
      isGenerated: false,
      from: 'idle',
      to: 'walk',
      when: 'speed > 0.1',
      kind: 'CROSSFADE',
      duration: 0.2,
      priority: 0,
      minTimeInState: 0,
      exitPhase: -1,
    });
    expect(toTransitionTableRow(ROWS[1], 1)).toMatchObject({
      when: '—',
      kind: 'INERTIALIZE',
      priority: 2,
      minTimeInState: 0.5,
      exitPhase: 0.9,
    });
  });
});

describe('the edits of a layer’s rows', () => {
  test("a new row: from the row it's added after, else the entry, to another AnimState, never firing", () => {
    expect(createTransitionRow(LAYER)).toEqual({
      from: 'idle',
      to: 'walk',
      when: 'false',
      duration: NEW_ROW_DURATION,
    });
    expect(createTransitionRow(LAYER, ROWS[1])).toMatchObject({ from: 'walk', to: 'idle' });
    // An any-state row's: from any, to the first
    expect(createTransitionRow(LAYER, { from: '*', to: 'walk', duration: 0 })).toMatchObject({
      from: '*',
      to: 'idle',
    });
    // One AnimState: to itself
    const one = { ...LAYER, entry: 'idle', states: [LAYER.states[0]] };
    expect(createTransitionRow(one)).toMatchObject({ from: 'idle', to: 'idle' });
  });

  test('inserted at a clamped place, removed, each a new array', () => {
    const row = createTransitionRow(LAYER);
    expect(insertTransitionRow(ROWS, 1, row)).toEqual([ROWS[0], row, ROWS[1]]);
    expect(insertTransitionRow(ROWS, 9, row)).toEqual([...ROWS, row]);
    expect(insertTransitionRow(ROWS, -1, row)).toEqual([row, ...ROWS]);
    expect(removeTransitionRow(ROWS, 0)).toEqual([ROWS[1]]);
    expect(ROWS).toHaveLength(2);
  });
});

describe('problems by row and the selection', () => {
  test("a row's place in a path, and the problems of a layer's rows", () => {
    expect(getRowAtPath(['layers', 1, 'transitions', 3, 'when'])).toEqual({ layer: 1, row: 3 });
    expect(getRowAtPath(['layers', 1, 'transitions', 3])).toEqual({ layer: 1, row: 3 });
    expect(getRowAtPath(['layers', 1, 'transitions'])).toBeNull();
    expect(getRowAtPath(['layers', 1, 'states', 3])).toBeNull();
    expect(getRowAtPath(['facts', 'transitions'])).toBeNull();
    const problems = [
      { path: ['layers', 0, 'transitions', 1, 'when'], message: 'a' },
      { path: ['layers', 0, 'transitions', 1, 'to'], message: 'b' },
      { path: ['layers', 0, 'transitions', 0], message: 'c' },
      { path: ['layers', 1, 'transitions', 0, 'when'], message: 'other layer' },
      { path: ['layers', 0, 'states', 0], message: 'not a row' },
    ];
    const byRow = getRowProblems(problems, 0);
    expect([...byRow.keys()].sort()).toEqual([0, 1]);
    expect(byRow.get(1)?.map(({ message }) => message)).toEqual(['a', 'b']);
  });

  test("the selection is a layer's row: another layer's reads none", () => {
    const text = formatRowSelection('upper', 4);
    expect(text).toBe('upper:4');
    expect(readRowSelection(text, 'upper')).toBe(4);
    expect(readRowSelection(text, 'base')).toBe(-1);
    expect(readRowSelection(undefined, 'base')).toBe(-1);
    expect(readRowSelection('upper:x', 'upper')).toBe(-1);
    expect(readRowSelection('upper:-1', 'upper')).toBe(-1);
  });
});
