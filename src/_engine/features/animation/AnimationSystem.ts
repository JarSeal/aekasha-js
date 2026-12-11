// The animation feature's system (p380 D3, D4): at `APP_RENDER_SYNC`'s `ANIMATION` order, after
// the pose producers and before the consumers, it advances each world's animation clock by the
// presentation clock (physics' render clock, else the frame's delta) and poses the animated
// instances through the animation runtime (Phase 3: the evaluator, `AnimationEvaluate.ts`, which
// the instance spawn's lazy chunk sets before it makes the first instance); its step system
// (Phase 4, E6) poses the simulated ones at `APP_PHYSICS_STEP` (`AnimationStep.ts`).
import type { ComponentHook, ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { FeatureContext } from '../../kernel/init/Features';
import { readPresentationAdvance } from '../../kernel/loop/PresentationClock';
import { APP_RENDER_SYNC_ORDER, ECSSystemStage } from '../../kernel/loop/SystemStages';
import type { TransferableAnimation, TransferableClip } from './AnimationGLTF';
import {
  endAnimationFrameTiming,
  endAnimationStepTiming,
  isAnimationStatsHeld,
  resetAnimationFrameCounts,
  startAnimationTiming,
} from './AnimationStats';
import type { AnimationData } from './AnimationTypes';

/**
 * A world's animation clock: its time and this frame's advance, in seconds. They count only
 * while the world has an animated instance.
 * @internal
 */
export type AnimationClock = { time: number; delta: number };

const clocks = new WeakMap<ECSWorld, AnimationClock>();

/**
 * A world's animated instances, kept by the `ANIMATION` hooks so the evaluator walks arrays (no
 * storage iterator a frame): each one's entity and data, at the same index.
 * @internal
 */
export type AnimationInstances = { entityIds: number[]; data: AnimationData[] };

const instanceLists = new WeakMap<ECSWorld, AnimationInstances>();

/**
 * `world`'s animated instances (made on first use).
 * @internal
 */
export const getAnimationInstances = (world: ECSWorld): AnimationInstances => {
  let instances = instanceLists.get(world);
  if (!instances) instanceLists.set(world, (instances = { entityIds: [], data: [] }));
  return instances;
};

/**
 * Lists an instance (the `ANIMATION` add hook; a replaced component's data replaces it).
 * @internal
 */
export const trackAnimationInstance: ComponentHook = (entityId, world) => {
  const data = world.getComponent(entityId, ComponentType.ANIMATION);
  if (!data) return;
  const instances = getAnimationInstances(world);
  const index = instances.entityIds.indexOf(entityId);
  if (index >= 0) {
    instances.data[index] = data;
    return;
  }
  instances.entityIds.push(entityId);
  instances.data.push(data);
};

/**
 * Unlists an instance (the `ANIMATION` remove and delete hooks), the last one moved into its
 * place.
 * @internal
 */
export const untrackAnimationInstance: ComponentHook = (entityId, world) => {
  const { entityIds, data } = getAnimationInstances(world);
  const index = entityIds.indexOf(entityId);
  if (index < 0) return;
  entityIds[index] = entityIds[entityIds.length - 1];
  data[index] = data[data.length - 1];
  entityIds.pop();
  data.pop();
};

/**
 * What the instance spawn's chunk gives the install: the clip lookup (the import registry is the
 * import path's) and the per-frame evaluator.
 * @internal
 */
export type AnimationRuntime = {
  /** A loaded import's clip by name, with the import's skins and clips (its rig binds it). */
  findClip: (
    importId: string,
    name: string
  ) => { animation: TransferableAnimation; clip: TransferableClip } | null;
  /** Advances the world's instances' clips by its animation clock and poses their bones, and
   * poses the simulated ones' body-less parts at the step clock their bodies are shown at. */
  evaluate: (world: ECSWorld, instances: AnimationInstances) => void;
  /** Advances the world's simulated instances' clips by a fixed step and moves their bodies
   * (`APP_PHYSICS_STEP`). */
  evaluateStep: (world: ECSWorld, dt: number, instances: AnimationInstances) => void;
};

let runtime: AnimationRuntime | null = null;

/**
 * Sets the animation runtime (the instance spawn, before it makes an instance).
 * @internal
 */
export const setAnimationRuntime = (next: AnimationRuntime) => {
  runtime = next;
};

/**
 * The animation runtime, null until the instance spawn's chunk has loaded (no instance exists before).
 * @internal
 */
export const getAnimationRuntime = () => runtime;

// p379 Phase 4
/** What the graph's chunk forgets at a scene's exit (its clip sets' metadata), once it registered
 * any */
let sceneExit: ((prevSceneId: string | undefined) => void) | null = null;

/**
 * Sets what the feature's `exit` scene hook runs, from the graph's chunk: the install can't import
 * it.
 * @internal
 */
export const setAnimationSceneExit = (exit: (prevSceneId: string | undefined) => void) => {
  sceneExit = exit;
};

/**
 * The feature's `exit` scene hook: what the graph's chunk set, if it's loaded.
 * @internal
 */
export const runAnimationSceneExit = (prevSceneId: string | undefined) => {
  sceneExit?.(prevSceneId);
};

/**
 * `world`'s animation clock (made on first use).
 * @internal
 */
export const getAnimationClock = (world: ECSWorld): AnimationClock => {
  let clock = clocks.get(world);
  if (!clock) clocks.set(world, (clock = { time: 0, delta: 0 }));
  return clock;
};

/** The presentation clock's advance this frame (`readPresentationAdvance`) */
const presentationAdvance = new Float64Array(1);

/**
 * Advances the world's animation clock by the presentation clock and poses its animated instances,
 * while it has some (the `ANIMATION` system). While the figures are held it times the evaluation
 * and folds the frame's counts (`AnimationStats.ts`).
 * @internal
 */
export const animationSystem = (world: ECSWorld, dt: number) => {
  if (world.getStorage(ComponentType.ANIMATION).size === 0) return;
  const clock = getAnimationClock(world);
  clock.delta = readPresentationAdvance(world, presentationAdvance) ? presentationAdvance[0] : dt;
  clock.time += clock.delta;
  const instances = getAnimationInstances(world);
  const isMeasuring = isAnimationStatsHeld();
  if (isMeasuring) startAnimationTiming();
  runtime?.evaluate(world, instances);
  if (isMeasuring) endAnimationFrameTiming(instances.data.length);
  resetAnimationFrameCounts();
};

// p382 Phase 4 (E6)
/**
 * Where the step system runs in `APP_PHYSICS_STEP`: after the app's systems (order 0, so a clip
 * one plays in its step starts in that step), before the character brains (-5) and controllers
 * (-10), so a character reads a prop's motion in the step it moves in.
 * @internal
 */
export const ANIMATION_STEP_ORDER = -1;

/**
 * Advances the world's simulated instances (a prop with kinematic bodies) by the fixed step and
 * moves their bodies, while it has instances (the `ANIMATION` step system, `APP_PHYSICS_STEP`).
 * @internal
 */
export const animationStepSystem = (world: ECSWorld, dt: number) => {
  if (world.getStorage(ComponentType.ANIMATION).size === 0) return;
  const isMeasuring = isAnimationStatsHeld();
  if (isMeasuring) startAnimationTiming();
  runtime?.evaluateStep(world, dt, getAnimationInstances(world));
  if (isMeasuring) endAnimationStepTiming();
};

/**
 * Registers the animation system and its step system in every world (the feature's install).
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
    world.addSystem(
      ECSSystemStage.APP_PHYSICS_STEP,
      'animationStepSystem',
      animationStepSystem,
      ANIMATION_STEP_ORDER
    );
    return world;
  });
};
