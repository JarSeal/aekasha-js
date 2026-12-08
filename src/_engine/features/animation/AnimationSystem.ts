// The animation feature's system (p380 D3, D4): at `APP_RENDER_SYNC`'s `ANIMATION` order, after
// the pose producers and before the consumers, it advances each world's animation clock by the
// presentation clock (physics' render clock, else the frame's delta) and poses the skinned
// instances (Phase 3's evaluator).
import type { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { FeatureContext } from '../../kernel/init/Features';
import { getPresentationAdvance } from '../../kernel/loop/PresentationClock';
import { APP_RENDER_SYNC_ORDER, ECSSystemStage } from '../../kernel/loop/SystemStages';

/**
 * A world's animation clock: its time and this frame's advance, in seconds. They count only
 * while the world has a skinned instance.
 * @internal
 */
export type AnimationClock = { time: number; delta: number };

const clocks = new WeakMap<ECSWorld, AnimationClock>();

/**
 * `world`'s animation clock (made on first use).
 * @internal
 */
export const getAnimationClock = (world: ECSWorld): AnimationClock => {
  let clock = clocks.get(world);
  if (!clock) clocks.set(world, (clock = { time: 0, delta: 0 }));
  return clock;
};

/**
 * Advances the world's animation clock by the presentation clock, while it has skinned
 * instances (the `ANIMATION` system).
 * @internal
 */
export const animationSystem = (world: ECSWorld, dt: number) => {
  if (world.getStorage(ComponentType.ANIMATION).size === 0) return;
  const clock = getAnimationClock(world);
  clock.delta = getPresentationAdvance(world, dt);
  clock.time += clock.delta;
};

/**
 * Registers the animation system in every world (the feature's install).
 * @internal
 */
export const installAnimationSystem = (ctx: FeatureContext) => {
  ctx.registerPlugin((world) => {
    world.addSystem(
      ECSSystemStage.APP_RENDER_SYNC,
      'animationSystem',
      animationSystem,
      APP_RENDER_SYNC_ORDER.ANIMATION
    );
    return world;
  });
};
