import { afterEach, expect, test } from 'vitest';
import { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { setPresentationClockSource } from '../../kernel/loop/PresentationClock';
import { animationSystem, getAnimationClock } from './AnimationSystem';
import type { AnimationData } from './AnimationTypes';

afterEach(() => setPresentationClockSource(null));

test('the animation clock advances by the presentation clock, only while the world has an instance', () => {
  const world = new ECSWorld({ id: 'animationClock', maxEntities: 4 });
  const clock = getAnimationClock(world);
  animationSystem(world, 0.02);
  expect(clock).toEqual({ time: 0, delta: 0, frame: 0 });

  world.addComponent(world.createEntity(), ComponentType.ANIMATION, {} as AnimationData);
  animationSystem(world, 0.02);
  expect(clock.delta).toBe(0.02);
  expect(clock.frame).toBe(1);
  // Physics' render clock, when it has one: not the frame's delta
  setPresentationClockSource((_world, out) => {
    out[0] = 0.0125;
    return true;
  });
  animationSystem(world, 0.02);
  expect(clock.delta).toBe(0.0125);
  expect(clock.time).toBeCloseTo(0.0325, 9);
});
