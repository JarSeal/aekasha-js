import { afterEach, expect, test } from 'vitest';
import { ECSWorld } from '../ecs/ECS';
import {
  readPresentationAdvance,
  readPresentationStep,
  setPresentationClockSource,
  setPresentationStepSource,
} from './PresentationClock';

/** A source writing `value`, none for null */
const sourceOf = (read: () => number | null) => (_world: ECSWorld, out: Float64Array) => {
  const value = read();
  if (value === null) return false;
  out[0] = value;
  return true;
};

afterEach(() => {
  setPresentationClockSource(null);
  setPresentationStepSource(null);
});

test("the presentation clock: its source's advance, else none (the reader's frame delta)", () => {
  const world = new ECSWorld({ id: 'presentationClockKernel', maxEntities: 4 });
  const out = new Float64Array([-1]);
  expect(readPresentationAdvance(world, out)).toBe(false);
  expect(out[0]).toBe(-1);
  let advance: number | null = 0.0125;
  setPresentationClockSource(sourceOf(() => advance));
  expect(readPresentationAdvance(world, out)).toBe(true);
  expect(out[0]).toBe(0.0125);
  // Its 0 is an advance (a held frame), its none none
  advance = 0;
  expect(readPresentationAdvance(world, out)).toBe(true);
  expect(out[0]).toBe(0);
  advance = null;
  expect(readPresentationAdvance(world, out)).toBe(false);
});

test("the shown step clock: its source's, else none", () => {
  const world = new ECSWorld({ id: 'presentationStepKernel', maxEntities: 4 });
  const out = new Float64Array(1);
  expect(readPresentationStep(world, out)).toBe(false);
  let step: number | null = 12.25;
  setPresentationStepSource(sourceOf(() => step));
  expect(readPresentationStep(world, out)).toBe(true);
  expect(out[0]).toBe(12.25);
  step = null;
  expect(readPresentationStep(world, out)).toBe(false);
});
