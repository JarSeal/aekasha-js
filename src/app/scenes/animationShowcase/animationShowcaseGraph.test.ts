import { expect, test } from 'vitest';
import { getScriptedSpeed } from './animationShowcaseGraph';

test('the scripted speed: idle, a step to the walk, ramps to the jog and the sprint, a stop, again', () => {
  expect(getScriptedSpeed(0)).toBe(0);
  expect(getScriptedSpeed(1.99)).toBe(0);
  expect(getScriptedSpeed(2)).toBeCloseTo(1.01);
  expect(getScriptedSpeed(6.5)).toBeCloseTo((1.01 + 5.36) / 2);
  expect(getScriptedSpeed(12)).toBeCloseTo(8.25);
  expect(getScriptedSpeed(16.99)).toBeCloseTo(1.01);
  expect(getScriptedSpeed(17)).toBe(0);
  expect(getScriptedSpeed(22)).toBeCloseTo(1.01);
});
