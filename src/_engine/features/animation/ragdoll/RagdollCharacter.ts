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
import type { RagdollMode } from './RagdollTypes';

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
