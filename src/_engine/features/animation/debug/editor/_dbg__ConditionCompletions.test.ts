import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { AnimGraphDef, AnimStateDef } from '../../graph/AnimGraphTypes';
import {
  applyConditionCompletion,
  checkConditionText,
  createConditionContext,
  getConditionCompletions,
  type ConditionContext,
} from './_dbg__ConditionCompletions';

const GRAPH: Pick<AnimGraphDef, 'facts' | 'vars' | 'syncGroups'> = {
  facts: {
    speed: { type: 'NUMBER' },
    speedRatio: { type: 'NUMBER' },
    isGrounded: { type: 'BOOL' },
    locomotionState: { type: 'ENUM', names: ['IDLE', 'WALK', 'JUMP'] },
    land: { type: 'TRIGGER' },
  },
  vars: { sinceLand: { type: 'TIMER' }, airborne: { type: 'BOOL' }, speed: { type: 'NUMBER' } },
  syncGroups: { feet: { markers: ['footL', 'footR'] }, hands: { markers: ['handL', 'footL'] } },
};
const CONDITION = createConditionContext(GRAPH);
const VALUE = createConditionContext(GRAPH, { mode: 'VALUE' });

/** The completions at the `|` in the text: their labels */
const labelsAt = (marked: string, context: ConditionContext = CONDITION) => {
  const caret = marked.indexOf('|');
  const source = marked.replace('|', '');
  return getConditionCompletions(source, caret, context)?.items.map((item) => item.label) ?? null;
};

/** The text after taking the completion labelled `label` at the `|`, the caret marked again */
const take = (marked: string, label: string) => {
  const caret = marked.indexOf('|');
  const source = marked.replace('|', '');
  const completions = getConditionCompletions(source, caret, CONDITION)!;
  const item = completions.items.find((i) => i.label === label)!;
  const applied = applyConditionCompletion(source, completions, item);
  return `${applied.text.slice(0, applied.caret)}|${applied.text.slice(applied.caret)}`;
};

describe('the context', () => {
  test("the graph's names in its order: Facts, Vars (a name twice keeps its first), built-ins", () => {
    expect([...CONDITION.names.keys()]).toEqual([
      'speed',
      'speedRatio',
      'isGrounded',
      'locomotionState',
      'land',
      'sinceLand',
      'airborne',
      'timeInState',
      'phase',
      'syncMarker',
      'yawDrift',
    ]);
    expect(CONDITION.names.get('speed')).toMatchObject({ kind: 'FACT', type: 'NUMBER' });
    expect(CONDITION.names.get('syncMarker')?.enumNames).toEqual(['footL', 'footR', 'handL']);
    expect(CONDITION.markerGroups.get('footL')).toEqual(['feet', 'hands']);
  });

  test("a value's leaves the layer's built-ins out", () => {
    expect([...VALUE.names.keys()].slice(-2)).toEqual(['airborne', 'yawDrift']);
  });
});

describe('the check', () => {
  test('a condition: as the compile, its column and reason', () => {
    expect(checkConditionText("speed > 0.2 && locomotionState == 'JUMP'", CONDITION)).toBeNull();
    expect(checkConditionText("syncMarker == 'footR' && timeInState > 0.1", CONDITION)).toBeNull();
    expect(checkConditionText('speed > 0.2 && sped', CONDITION)).toEqual({
      column: 16,
      reason: "no Fact, Var or built-in 'sped'",
    });
    expect(checkConditionText('speed >', CONDITION)).toEqual({
      column: 8,
      reason: 'unexpected the end',
    });
    expect(checkConditionText("locomotionState == 'SWIM'", CONDITION)).toEqual({
      column: 20,
      reason: "'SWIM' isn't one of locomotionState's names (IDLE, WALK, JUMP)",
    });
    expect(checkConditionText('  ', CONDITION)).toEqual({
      column: 1,
      reason: 'a condition is needed',
    });
  });

  test("a value: a bare name a number's, the layer's built-ins out", () => {
    expect(checkConditionText('speed', VALUE)).toBeNull();
    expect(checkConditionText(' sinceLand', VALUE)).toBeNull();
    expect(checkConditionText('clamp(speed / 3, 0, 1) * !airborne', VALUE)).toBeNull();
    expect(checkConditionText('yawDrift * 2', VALUE)).toBeNull();
    expect(checkConditionText(' airborne', VALUE)).toEqual({
      column: 2,
      reason: "'airborne' isn't a number",
    });
    expect(
      checkConditionText(
        'airborne',
        createConditionContext(GRAPH, { mode: 'VALUE', allowBool: true })
      )
    ).toBeNull();
    expect(checkConditionText('yawDrift', VALUE)).toEqual({
      column: 1,
      reason: "no Fact or Var 'yawDrift'",
    });
    expect(checkConditionText('phase * 2', VALUE)).toEqual({
      column: 1,
      reason: "no Fact, Var or built-in 'phase'",
    });
    expect(checkConditionText('', VALUE)?.reason).toBe('a value is needed');
  });

  test("every condition and value of the toolkit's graph passes, as its compile does", () => {
    const def = JSON.parse(
      readFileSync(
        new URL(
          '../../../../../toolkit/animations/humanoidLocomotion/humanoidLocomotion.animGraph.json',
          import.meta.url
        ),
        'utf8'
      )
    ) as AnimGraphDef;
    const condition = createConditionContext(def);
    const value = createConditionContext(def, { mode: 'VALUE' });
    const valueOrBool = createConditionContext(def, { mode: 'VALUE', allowBool: true });
    const checked: (string | null)[] = [];
    const check = (source: string | undefined, context: ConditionContext) => {
      if (source !== undefined) checked.push(checkConditionText(source, context)?.reason ?? null);
    };
    const checkState = (state: Partial<AnimStateDef>) => {
      if (typeof state.speed === 'string') check(state.speed, value);
      if (typeof state.turn === 'string') check(state.turn, value);
      if (state.match && 'phase' in state.match) check(state.match.phase, value);
      const motion = state.motion;
      if (motion && 'blend1D' in motion) check(motion.blend1D.x, value);
      if (motion && 'blend2D' in motion) {
        check(motion.blend2D.x, value);
        check(motion.blend2D.y, value);
      }
      if (motion && 'phrase' in motion) {
        const { phrase } = motion;
        check(phrase.stopWhen, condition);
        for (const part of [...(phrase.start ?? []), ...(phrase.stop ?? [])]) {
          check(part.when, condition);
        }
        checkState({ motion: phrase.loop });
      }
    };
    for (const layer of def.layers) {
      if (typeof layer.weight === 'string') check(layer.weight, valueOrBool);
      layer.states.forEach(checkState);
      for (const row of layer.transitions ?? []) check(row.when, condition);
    }
    for (const modifier of def.modifiers ?? []) {
      if (typeof modifier.weight === 'string') check(modifier.weight, valueOrBool);
      if (modifier.type === 'AIM_YAW') check(modifier.yaw, value);
    }
    expect(checked.length).toBeGreaterThan(150);
    expect(checked.filter((reason) => reason !== null)).toEqual([]);
  });
});

describe('the completions', () => {
  test('where an operand goes: the names, functions and literals by prefix, case ignored', () => {
    expect(labelsAt('spe|')).toEqual(['speed', 'speedRatio']);
    expect(labelsAt('isGrounded && SP|')).toEqual(['speed', 'speedRatio']);
    expect(labelsAt('(s|')).toEqual(['speed', 'speedRatio', 'sinceLand', 'syncMarker']);
    expect(labelsAt('abs(speed) > m|')).toEqual(['min(a, b)', 'max(a, b)']);
    expect(labelsAt('!t|')).toEqual(['timeInState', 'true']);
    // The whole list where nothing's typed yet
    expect(labelsAt('|')).toHaveLength(11 + 5 + 2);
    expect(labelsAt('speed > |')).toHaveLength(18);
  });

  test("a value's leave the layer's built-ins out", () => {
    expect(labelsAt('p|', VALUE)).toEqual([]);
    expect(labelsAt('y|', VALUE)).toEqual(['yawDrift']);
  });

  test('none after a name, a number, a string or `)`, nor inside a number', () => {
    expect(labelsAt('speed |')).toBeNull();
    expect(labelsAt('speed > 0.|')).toBeNull();
    expect(labelsAt('speed > 1|')).toBeNull();
    expect(labelsAt("locomotionState == 'JUMP' |")).toBeNull();
    expect(labelsAt('(speed) |')).toBeNull();
  });

  test("an enum Fact's names after == and != and in the quote, syncMarker's markers", () => {
    expect(labelsAt('locomotionState == |')).toEqual(["'IDLE'", "'WALK'", "'JUMP'"]);
    expect(labelsAt('locomotionState != w|')).toEqual(["'WALK'"]);
    expect(labelsAt("locomotionState == 'J|")).toEqual(["'JUMP'"]);
    expect(labelsAt('locomotionState == "|"')).toEqual(['"IDLE"', '"WALK"', '"JUMP"']);
    expect(labelsAt("syncMarker == 'f|")).toEqual(["'footL'", "'footR'"]);
    const marker = getConditionCompletions("syncMarker == 'footL'", 16, CONDITION)!.items[0];
    expect(marker.description).toBe('A marker of feet, hands');
    // A number's comparison is no enum's: an operand goes there
    expect(getConditionCompletions('speed == ', 9, CONDITION)?.isQuoted).toBe(false);
    expect(labelsAt("speed == '|")).toBeNull();
  });

  test('taken: the word replaced, the caret after it, a function in its parentheses', () => {
    expect(take('spe|', 'speedRatio')).toBe('speedRatio|');
    expect(take('sp|eed > 1', 'speedRatio')).toBe('speedRatio| > 1');
    expect(take('speed > 1 && c|', 'clamp(x, min, max)')).toBe('speed > 1 && clamp(|');
    expect(take('cl|(speed, 0, 1)', 'clamp(x, min, max)')).toBe('clamp|(speed, 0, 1)');
    expect(take('locomotionState == |', "'WALK'")).toBe("locomotionState == 'WALK'|");
    expect(take("locomotionState == 'J| && speed > 1", "'JUMP'")).toBe(
      "locomotionState == 'JUMP'| && speed > 1"
    );
    expect(take("locomotionState == 'J|UMP' && x", "'JUMP'")).toBe(
      "locomotionState == 'JUMP'| && x"
    );
    expect(take('locomotionState == wa|', "'WALK'")).toBe("locomotionState == 'WALK'|");
  });
});
