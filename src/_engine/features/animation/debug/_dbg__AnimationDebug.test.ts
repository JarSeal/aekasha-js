import { expect, test } from 'vitest';
import type { AnimationStats } from '../AnimationStats';
import { formatAnimationStats } from './_dbg__AnimationDebug';

const stats = (partial: Partial<AnimationStats>): AnimationStats => ({
  frames: 30,
  instances: 15,
  posed: 12,
  idle: 3,
  steps: 0,
  held: 0,
  advanced: 0,
  frameMs: 0.2134,
  stepMs: 0,
  ...partial,
});

test('the Overview row: the posed and idle instances and the time, the steps when there were any', () => {
  expect(formatAnimationStats(stats({}))).toBe('12 posed · 3 idle of 15 · 0.21 ms');
  expect(formatAnimationStats(stats({ posed: 11.5, idle: 3.5, steps: 4, stepMs: 0.05 }))).toBe(
    '11.5 posed · 3.5 idle of 15 · 0.21 ms · 4 steps 0.05 ms'
  );
  // An animation LOD's held and advanced instances
  expect(formatAnimationStats(stats({ posed: 4, held: 7.5, advanced: 2, idle: 0 }))).toBe(
    '4 posed · 7.5 held · 2 advanced · 0 idle of 15 · 0.21 ms'
  );
});
