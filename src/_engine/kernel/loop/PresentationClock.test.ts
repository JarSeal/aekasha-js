import { afterEach, expect, test } from 'vitest';
import { ECSWorld } from '../ecs/ECS';
import { getPresentationAdvance, setPresentationClockSource } from './PresentationClock';

afterEach(() => setPresentationClockSource(null));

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
