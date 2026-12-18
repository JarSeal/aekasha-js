import { describe, expect, test } from 'vitest';
import {
  AnimConditionError,
  compileAnimCondition,
  evaluateAnimValue,
  evaluateCondition,
  parseAnimCondition,
  type AnimConditionName,
} from './AnimCondition';

/** The values the conditions read, and an enum Fact's names */
const VALUES: Record<string, number> = {
  speed: 1.5,
  isCrouching: 0,
  isGrounded: 1,
  locomotionState: 2,
  timeInState: 0.4,
  zero: 0,
};
const NAMES = Object.keys(VALUES);
const LOCOMOTION = ['IDLE', 'WALK', 'JUMP', 'FALL'];
const values = Float64Array.from(NAMES, (name) => VALUES[name]);
const resolve = (name: string): AnimConditionName | undefined => {
  const slot = NAMES.indexOf(name);
  if (slot < 0) return undefined;
  return { slot, enumNames: name === 'locomotionState' ? LOCOMOTION : undefined };
};

const run = (source: string) => {
  const program = compileAnimCondition(source, parseAnimCondition(source), resolve);
  return evaluateCondition(program, values, new Float64Array(program.stackSize));
};

const errorOf = (source: string) => {
  try {
    compileAnimCondition(source, parseAnimCondition(source), resolve);
  } catch (error) {
    expect(error).toBeInstanceOf(AnimConditionError);
    return (error as Error).message;
  }
  throw new Error(`no error for '${source}'`);
};

describe('the condition language', () => {
  test.each([
    ['speed > 0.2 && !isCrouching', true],
    ['speed > 2 || isGrounded', true],
    ['speed > 2 || isCrouching', false],
    ['!isGrounded', false],
    ['!!isGrounded', true],
    ['speed * 2 >= 3', true],
    ['speed * 2 > 3', false],
    ['1 + 2 * 3 == 7', true],
    ['(1 + 2) * 3 == 9', true],
    ['10 - 4 - 3 == 3', true],
    ['12 / 3 / 2 == 2', true],
    ['-speed < -1', true],
    ['- -speed == 1.5', true],
    ['true && !false', true],
    ['zero', false],
    ['speed', true],
    ['1.5e1 == 15 && .5 == 0.5', true],
    ["locomotionState == 'JUMP'", true],
    ["'JUMP' == locomotionState", true],
    ['locomotionState != "WALK"', true],
    ["locomotionState == 'FALL' || timeInState > 0.3", true],
    ['speed > 1 == isGrounded', true],
    ['isGrounded && speed > 1 || isCrouching && speed < 1', true],
  ])('%s is %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('precedence: && binds tighter than ||, comparison tighter than &&', () => {
    expect(parseAnimCondition('a || b && c')).toMatchObject({
      op: '||',
      right: { op: '&&' },
    });
    expect(parseAnimCondition('a < 1 && b')).toMatchObject({ op: '&&', left: { op: '<' } });
    expect(parseAnimCondition('!a == b')).toMatchObject({ op: '==', left: { type: 'UNARY' } });
  });

  test('the errors name their column', () => {
    expect(errorOf('speed >> 2')).toBe(`'speed >> 2' at 8: unexpected '>'`);
    expect(errorOf('speed > ')).toBe(`'speed > ' at 9: unexpected the end`);
    expect(errorOf('(speed > 1')).toBe(`'(speed > 1' at 11: expected ')', found the end`);
    expect(errorOf('speed > 1)')).toBe(`'speed > 1)' at 10: unexpected ')'`);
    expect(errorOf('speed # 1')).toBe(`'speed # 1' at 7: unexpected '#'`);
    expect(errorOf("state == 'X")).toBe(`'state == 'X' at 10: a string without its closing quote`);
    expect(errorOf('sped > 1')).toBe(`'sped > 1' at 1: no Fact, Var or built-in 'sped'`);
    expect(errorOf("locomotionState == 'SWIM'")).toBe(
      `'locomotionState == 'SWIM'' at 20: 'SWIM' isn't one of locomotionState's names (IDLE, WALK, JUMP, FALL)`
    );
    expect(errorOf("speed == 'JUMP'")).toBe(
      `'speed == 'JUMP'' at 10: 'speed' isn't an enum Fact: compare it with a number`
    );
    expect(errorOf("'JUMP'")).toBe(
      `''JUMP'' at 1: a quoted name goes beside an enum Fact in '==' or '!='`
    );
    expect(errorOf("locomotionState < 'JUMP'")).toBe(
      `'locomotionState < 'JUMP'' at 19: a quoted name goes beside an enum Fact in '==' or '!='`
    );
  });

  // p387 N6
  test('an error gives its column and its reason apart', () => {
    const errorAt = (source: string) => {
      try {
        compileAnimCondition(source, parseAnimCondition(source), resolve);
      } catch (error) {
        const { column, reason } = error as AnimConditionError;
        return { column, reason };
      }
      throw new Error(`no error for '${source}'`);
    };
    expect(errorAt('speed >> 2')).toEqual({ column: 8, reason: "unexpected '>'" });
    expect(errorAt('speed > ')).toEqual({ column: 9, reason: 'unexpected the end' });
    expect(errorAt('speed > 1 && sped')).toEqual({
      column: 14,
      reason: "no Fact, Var or built-in 'sped'",
    });
  });

  test('the program keeps its constants once and sizes its stack', () => {
    const source = 'speed > 1 && speed < 1 || (speed + 1) * (speed - 1) > 0';
    const program = compileAnimCondition(source, parseAnimCondition(source), resolve);
    expect([...program.constants]).toEqual([1, 0]);
    expect(program.stackSize).toBe(4);
    expect(evaluateCondition(program, values, new Float64Array(program.stackSize))).toBe(true);
  });

  // p385 L23
  test('the functions: abs, min, max, clamp, wrapAngle', () => {
    const value = (source: string) => {
      const program = compileAnimCondition(source, parseAnimCondition(source), resolve);
      const stack = new Float64Array(program.stackSize);
      evaluateAnimValue(program, values, stack);
      return stack[0];
    };
    expect(value('abs(-speed)')).toBe(1.5);
    expect(value('min(speed, 1)')).toBe(1);
    expect(value('max(speed, 1)')).toBe(1.5);
    expect(value('clamp(speed / 3, 0, 0.25)')).toBe(0.25);
    expect(value('clamp(-speed, 0, 1)')).toBe(0);
    expect(value('clamp(speed - 1, 0, 1)')).toBe(0.5);
    // The short way round, into -π to π
    expect(value('wrapAngle(3 * 3.14159265358979)')).toBeCloseTo(Math.PI);
    expect(value('wrapAngle(4)')).toBeCloseTo(4 - 2 * Math.PI);
    expect(value('wrapAngle(-4)')).toBeCloseTo(2 * Math.PI - 4);
    expect(value('wrapAngle(1)')).toBe(1);
    // Nested, in a condition, beside the operators
    expect(run('abs(wrapAngle(speed * 4)) < 0.3')).toBe(true);
    expect(run('max(min(speed, 1), zero) == 1 && !isCrouching')).toBe(true);
    expect(value('2 * clamp(speed, 0, 1) + abs(-1)')).toBe(3);
  });

  test("a function's errors: unknown, its arguments' count, a missing ')'", () => {
    expect(errorOf('sqrt(speed) > 1')).toBe(
      `'sqrt(speed) > 1' at 1: no function 'sqrt' (abs, min, max, clamp, wrapAngle)`
    );
    expect(errorOf('min(speed) > 1')).toBe(`'min(speed) > 1' at 1: min takes 2 arguments, given 1`);
    expect(errorOf('abs(speed, 1) > 1')).toBe(
      `'abs(speed, 1) > 1' at 1: abs takes 1 argument, given 2`
    );
    expect(errorOf('clamp(speed, 0 1)')).toBe(
      `'clamp(speed, 0 1)' at 16: expected ',' or ')', found '1'`
    );
    expect(errorOf('abs()')).toBe(`'abs()' at 5: unexpected ')'`);
  });

  test("a function's stack: its arguments' depth", () => {
    const source = 'clamp(speed, min(zero, 1), max(speed, 2)) > 1';
    const program = compileAnimCondition(source, parseAnimCondition(source), resolve);
    expect(program.stackSize).toBe(4);
    expect(evaluateCondition(program, values, new Float64Array(program.stackSize))).toBe(true);
  });
});
