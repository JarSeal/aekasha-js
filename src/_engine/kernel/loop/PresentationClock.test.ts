import { afterEach, expect, test } from 'vitest';
import { ECSWorld } from '../ecs/ECS';
import {
  getPresentationAdvance,
  getPresentationStep,
  setPresentationClockSource,
  setPresentationStepSource,
} from './PresentationClock';

afterEach(() => {
  setPresentationClockSource(null);
  setPresentationStepSource(null);
});

test("the presentation clock: its source's advance, else the frame's delta", () => {
  const world = new ECSWorld({ id: 'presentationClockKernel', maxEntities: 4 });
  expect(getPresentationAdvance(world, 0.02)).toBe(0.02);
  let advance: number | null = 0.0125;
  setPresentationClockSource(() => advance);
  expect(getPresentationAdvance(world, 0.02)).toBe(0.0125);
  // Its 0 is an advance (a held frame), its null none
  advance = 0;
  expect(getPresentationAdvance(world, 0.02)).toBe(0);
  advance = null;
  expect(getPresentationAdvance(world, 0.02)).toBe(0.02);
});

test("the shown step clock: its source's, else NaN", () => {
  const world = new ECSWorld({ id: 'presentationStepKernel', maxEntities: 4 });
  expect(getPresentationStep(world)).toBeNaN();
  let step: number | null = 12.25;
  setPresentationStepSource(() => step);
  expect(getPresentationStep(world)).toBe(12.25);
  step = null;
  expect(getPresentationStep(world)).toBeNaN();
});
