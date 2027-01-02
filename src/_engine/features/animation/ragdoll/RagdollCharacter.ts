// A ragdoll's character (p406 Phase 4, H1-H3): the character whose entity an instance's root is,
// and its body handed off and back by writing the `CHARACTER` component's control mode, as
// `setControlMode` does (its controller applies it at its next tick). Character's types only: no
// character code in the ragdoll's chunks (the animation feature doesn't require `character()`).
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import type {
  CharacterControlMode,
  CharacterObject,
  CharacterPlace,
} from '../../character/CharacterTypes';
import type { AnimationData } from '../AnimationTypes';
import type { RagdollMode, StartRagdollDeathOptions, StartRagdollOptions } from './RagdollTypes';

/**
 * The character whose body an instance rides on: its root's `CHARACTER` (a JSON character's
 * visual, the character made on the instance's group), else its graph's character (attached with
 * `character`, or still to be bound to its root's entity); undefined for none.
 * @internal
 */
export const findRagdollCharacter = (
  data: AnimationData,
  entityId: number,
  world: ECSWorld
): CharacterObject | undefined => {
  const own = world.getComponent(entityId, ComponentType.CHARACTER);
  if (own) return own;
  const graph = data.graph;
  if (!graph) return undefined;
  if (graph.character) return graph.character.character;
  return graph.characterRoot >= 0
    ? world.getComponent(graph.characterRoot, ComponentType.CHARACTER)
    : undefined;
};

// p406 Phase 4 (H9)
/** The get-up a JSON character's `ragdoll` gives its starts, by its visual's instance */
const characterGetUps = new WeakMap<AnimationData, 'MANUAL' | 'AT_REST'>();

/**
 * Sets the get-up an instance's starts on its character take when they give none (a JSON
 * character's `ragdoll.getUp`, at its scene's load); undefined for none.
 * @internal
 */
export const setRagdollCharacterGetUp = (
  data: AnimationData,
  getUp: 'MANUAL' | 'AT_REST' | undefined
) => {
  if (getUp) characterGetUps.set(data, getUp);
  else characterGetUps.delete(data);
};

/**
 * A start's options with its character's default get-up when they give none (a copy then; else
 * `opts` itself).
 * @internal
 */
export const withCharacterGetUp = (
  data: AnimationData,
  opts: StartRagdollOptions
): StartRagdollOptions => {
  if (opts.getUp !== undefined) return opts;
  const getUp = characterGetUps.get(data);
  return getUp ? { ...opts, getUp } : opts;
};

// p406 Phase 5 (T8)
/** A JSON character's `ragdoll.onDeath`: the defaults its deaths take */
export type RagdollCharacterDeath = Pick<
  StartRagdollDeathOptions,
  'slot' | 'notify' | 'rest' | 'atRest'
>;

/** The death defaults a JSON character's `ragdoll.onDeath` gives, by its visual's instance */
const characterDeaths = new WeakMap<AnimationData, RagdollCharacterDeath>();

/**
 * Sets the defaults an instance's deaths take where they give none (a JSON character's
 * `ragdoll.onDeath`, at its scene's load); undefined for none.
 * @internal
 */
export const setRagdollCharacterDeath = (
  data: AnimationData,
  death: RagdollCharacterDeath | undefined
) => {
  if (death) characterDeaths.set(data, death);
  else characterDeaths.delete(data);
};

/**
 * A death's options with its character's defaults under them (a copy then; else `opts` itself).
 * @internal
 */
export const withCharacterDeath = (
  data: AnimationData,
  opts: StartRagdollDeathOptions
): StartRagdollDeathOptions => {
  const death = characterDeaths.get(data);
  if (!death) return opts;
  const merged: StartRagdollDeathOptions = { ...opts };
  if (merged.slot === undefined && death.slot !== undefined) merged.slot = death.slot;
  if (merged.notify === undefined && death.notify !== undefined) merged.notify = death.notify;
  if (merged.rest === undefined && death.rest !== undefined) merged.rest = death.rest;
  if (merged.atRest === undefined && death.atRest !== undefined) merged.atRest = death.atRest;
  return merged;
};

/**
 * The control mode a ragdoll's start hands its character's body to: `DETACHED` for a
 * `SIMULATED` one (the capsule out of its way), `HELD` for a `VISUAL` one (the capsule still).
 * @internal
 */
export const getHandOffMode = (mode: RagdollMode): CharacterControlMode =>
  mode === 'SIMULATED' ? 'DETACHED' : 'HELD';

/**
 * Sets a character's control mode, and its place (a copy) or none, as `setControlMode` does.
 * @internal
 */
export const setRagdollCharacterMode = (
  character: CharacterObject,
  mode: CharacterControlMode,
  place?: CharacterPlace
) => {
  character.controlMode = mode;
  character.controlPlace = place
    ? {
        position: { x: place.position.x, y: place.position.y, z: place.position.z },
        yaw: place.yaw,
      }
    : undefined;
};
