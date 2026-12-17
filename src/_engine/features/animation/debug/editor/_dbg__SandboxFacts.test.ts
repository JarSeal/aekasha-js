import { expect, test } from 'vitest';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import {
  getFactAngle,
  getFactValue,
  listGameFacts,
  parseFactValues,
  toDegrees,
  toRadians,
  withFactValues,
} from './_dbg__SandboxFacts';

const GRAPH = {
  facts: {
    speed: { type: 'NUMBER' },
    // A character's name with another type: not filled
    isGrounded: { type: 'NUMBER' },
    takeOff: { type: 'TRIGGER' },
    stance: { type: 'ENUM', names: ['UNARMED', 'PISTOL'] },
    aimPitch: { type: 'NUMBER' },
    hitStrength: { type: 'NUMBER', default: 1 },
    fire: { type: 'TRIGGER' },
    stopAction: { type: 'TRIGGER' },
  },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        { name: 'shot', motion: { slot: 'shot' }, action: 'fire' },
      ],
    },
  ],
} satisfies AnimGraphDef;

const facts = listGameFacts(GRAPH);
const find = (name: string) => facts.find((fact) => fact.name === name)!;

test("a graph's Facts its character doesn't fill, in its order, the actions marked", () => {
  expect(facts.map(({ name, isAction }) => (isAction ? `${name}!` : name))).toEqual([
    'isGrounded',
    'stance',
    'aimPitch',
    'hitStrength',
    'fire!',
    'stopAction',
  ]);
});

test('a value the Fact does not take reads as its default', () => {
  expect(getFactValue(find('stance'), { stance: 'PISTOL' })).toBe('PISTOL');
  expect(getFactValue(find('stance'), { stance: 'BOW' })).toBe('UNARMED');
  expect(getFactValue(find('hitStrength'), undefined)).toBe(1);
  expect(getFactValue(find('hitStrength'), { hitStrength: 'x' })).toBe(1);
});

test('only what differs from the defaults is kept, none as undefined', () => {
  const one = withFactValues(GRAPH, undefined, { stance: 'PISTOL', hitStrength: 1 });
  expect(one).toEqual({ stance: 'PISTOL' });
  expect(withFactValues(GRAPH, { ...one, gone: 2 }, { aimPitch: 0.2 })).toEqual({
    stance: 'PISTOL',
    aimPitch: 0.2,
  });
  expect(withFactValues(GRAPH, one, { stance: 'UNARMED' })).toBeUndefined();
});

test('the saved ones are read by graph, their primitives only', () => {
  expect(parseFactValues({ walker: { go: true, bad: {} }, empty: {}, none: 1 })).toEqual({
    walker: { go: true },
  });
  expect(parseFactValues('x')).toEqual({});
});

test("an angle is told by its name's end, and a field's degrees read back", () => {
  expect([getFactAngle(find('aimPitch')), getFactAngle(find('hitStrength'))]).toEqual([
    'pitch',
    null,
  ]);
  for (const degrees of [45, -90, 12.5, 0]) expect(toDegrees(toRadians(degrees))).toBe(degrees);
});
