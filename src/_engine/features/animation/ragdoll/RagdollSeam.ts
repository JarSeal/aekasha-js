// The ragdoll runtime's seam (p406 Phase 3, K1): the API's entry file and the feature's hooks reach
// the runtime's lazy chunk through it, as the graph runtime's seam. A leaf: types only.
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import type { CharacterObject } from '../../character/CharacterTypes';
import type { AnimationData } from '../AnimationTypes';
import type { CreateRagdollOptions, StartRagdollOptions, StopRagdollOptions } from './RagdollTypes';

/**
 * The ragdoll runtime: what its chunk does for the API and the feature's hooks.
 * @internal
 */
export type RagdollRuntime = {
  /** Makes an instance's ragdoll (`createRagdollAsync`), its checks done but the instance's. */
  create: (
    data: AnimationData,
    entityId: number,
    world: ECSWorld,
    opts: CreateRagdollOptions
  ) => Promise<boolean>;
  /** Deletes an instance's ragdoll: its bodies (their joints with them), a create stopped. */
  delete: (data: AnimationData, world: ECSWorld) => void;
  /** Starts an instance's pooled ragdoll of the start's mode, or pushes one already going, from
   * the root state the API read at the call (`ROOT_STATE`); a start hands `character` off. */
  start: (
    data: AnimationData,
    entityId: number,
    world: ECSWorld,
    opts: StartRagdollOptions,
    root: Float64Array,
    character: CharacterObject | undefined
  ) => boolean;
  /** A start without a pool of its mode: the ragdoll made (or its create awaited), then started.
   * `isGated`: a step gate holds the next step until it resolves. */
  startAfterCreateAsync: (
    data: AnimationData,
    entityId: number,
    world: ECSWorld,
    opts: StartRagdollOptions,
    root: Float64Array,
    isGated: boolean,
    character: CharacterObject | undefined
  ) => Promise<boolean>;
  /** Stops an instance's ragdoll (or drops its waiting start): whether it had either. A character
   * it handed off gets its capsule at the get-up's place. */
  stop: (
    data: AnimationData,
    entityId: number,
    world: ECSWorld,
    opts: StopRagdollOptions
  ) => boolean;
  /** How many of an active ragdoll's bodies sleep (0 pooled; undefined on a worker). */
  countSleeping: (data: AnimationData, world: ECSWorld) => number | undefined;
  /** At a physics step (the animation step system's): each death's schedule run (its capsule
   * detached, its ragdoll started); each ragdoll waiting to get up at rest checked, and stopped
   * with its get-up once it lies still (a dead one's `FREEZE` frozen); each tumble's ragdoll pulled
   * toward its capsule (its tether). */
  step: (world: ECSWorld, dt: number) => void;
  /** An instance whose ragdoll is going marked dead by its death (`data.ragdollDeath`): its
   * character the death's, no tumble's, its rest asked for, the death's call resolved. */
  markDead: (data: AnimationData, entityId: number) => void;
  /** The evaluator's bone write while a ragdoll shows (`isPosing`, the `RAGDOLL` stage): its
   * weight eased, the skin frame put under the pelvis, the pose blended to the bodies' (or a
   * stop's snapshot) and the bones' matrices written. */
  applyPose: (data: AnimationData, world: ECSWorld) => void;
  /** The evaluator's bone write, for an instance with a ragdoll: a pooled `VISUAL` one records
   * its bodies' shown poses. */
  recordPose: (data: AnimationData, world: ECSWorld) => void;
  /** Warns once per physics world (debug env) that a `SIMULATED` ragdoll's joints want more
   * internal PGS iterations than it steps: a start's, and a JSON character's at its load. */
  checkSimulatedWorld: (label: string) => void;
  /** A scene's exit: every instance's ragdoll dropped (physics deletes the bodies). */
  exitScene: (world: ECSWorld) => void;
};

let runtime: RagdollRuntime | null = null;

/**
 * Sets the ragdoll runtime (its chunk, once loaded).
 * @internal
 */
export const setRagdollRuntime = (next: RagdollRuntime) => {
  runtime = next;
};

/**
 * The ragdoll runtime, null until a ragdoll was first made (no instance has one before).
 * @internal
 */
export const getRagdollRuntime = () => runtime;
