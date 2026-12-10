// The animation runtime (p382 Phase 3 step 2, Phase 4): the clip lookup and the evaluators the
// instance spawn's lazy chunk sets for the install's systems (`setAnimationRuntime`). Its own
// module so the frame's evaluator (`AnimationEvaluate.ts`) and the step's (`AnimationStep.ts`)
// don't import each other.
import type { ECSWorld } from '../../kernel/ecs/ECS';
import { evaluateAnimation, findClip } from './AnimationEvaluate';
import { evaluateAnimationStep, presentSimulatedInstances } from './AnimationStep';
import type { AnimationInstances, AnimationRuntime } from './AnimationSystem';

/** The frame's evaluation: the simulated instances' body-less parts posed at the shown step
 * clock first, then the other instances, whose evaluator tells the frame's events */
const evaluate = (world: ECSWorld, instances: AnimationInstances) => {
  presentSimulatedInstances(world, instances);
  evaluateAnimation(world, instances);
};

/**
 * The animation runtime the instance spawn sets: the clip lookup and the evaluators.
 * @internal
 */
export const animationRuntime: AnimationRuntime = {
  findClip,
  evaluate,
  evaluateStep: evaluateAnimationStep,
};
