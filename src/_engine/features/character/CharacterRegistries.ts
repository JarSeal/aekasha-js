import type * as THREE from 'three/webgpu';
import type { CharacterBodyPlan } from './CharacterTypes';
import { lwarn } from '../../utils/Logger';

// p846 D2: what a character asset names by id that is code (its body plan, its visual's factory),
// so data can name it. Filled from installs (`character()` registers HUMANOID_CAPSULE), never at
// module load.

const bodyPlans = new Map<string, CharacterBodyPlan>();
const visualFactories = new Map<string, CharacterVisualFactory<never>>();

/**
 * Registers a character body plan by id, so a character asset (or `DYNAMIC_CHARACTER`'s
 * `bodyPlan` param) can name it. `character()` registers `HUMANOID_CAPSULE`. Call it from a
 * feature's install; a plan registered again under its id replaces the old one (the characters
 * it made keep theirs).
 * @param id the name the data gives
 */
export const registerCharacterBodyPlan = (id: string, plan: CharacterBodyPlan): void => {
  if (bodyPlans.has(id)) lwarn(`registerCharacterBodyPlan: replaced the body plan '${id}'.`);
  bodyPlans.set(id, plan);
};

/** Removes a body plan ({@link registerCharacterBodyPlan}). Returns false when it wasn't
 * registered. */
export const unregisterCharacterBodyPlan = (id: string): boolean => bodyPlans.delete(id);

/** The registered body plans' ids, in registration order. */
export const getCharacterBodyPlanIds = (): string[] => [...bodyPlans.keys()];

/**
 * The body plan registered under `id`. Throws on an id nobody registered, naming the registered
 * ones.
 * @internal
 */
export const getCharacterBodyPlanOrThrow = (id: string, characterId: string) => {
  const plan = bodyPlans.get(id);
  if (!plan) {
    throw new Error(
      `Unknown body plan '${id}' (character '${characterId}'). Registered: ` +
        `${getCharacterBodyPlanIds().join(', ') || 'none'}. Register it with registerCharacterBodyPlan.`
    );
  }
  return plan;
};

/** What a character visual factory gets beside its params ({@link registerCharacterVisualFactory}). */
export type CharacterVisualFactoryContext = {
  /** The character's id (unique in its scene: name the visual's app ids after it). */
  characterId: string;
  /** The character's height (m), its controller's `height`. */
  height: number;
  /** The character's radius (m), its controller's `radius`. */
  radius: number;
  /** The id of the scene the character is made for. */
  sceneId: string;
};

/**
 * Makes a character's visual: resolves with its root `Object3D`, made with an entity of its own
 * (`createGroupEntity`, `createMeshEntity`), which becomes the character's.
 * @template TParams the factory's params, as a character asset's `visual.params` gives them
 */
export type CharacterVisualFactory<TParams = Record<string, unknown>> = (
  params: TParams,
  context: CharacterVisualFactoryContext
) => Promise<THREE.Object3D>;

/**
 * Registers a character visual factory by id, so a character asset's `visual` can name it. Call
 * it from a feature's install (an app's from its plugins). A factory registered again replaces the
 * old one.
 * @template TParams the factory's params
 * @param id the name a character asset's `visual.factory` gives
 * @param factory makes the visual
 * @example
 * ```ts
 * import { createGroupEntity, getGroupByAppId } from 'aekasha';
 * import { registerCharacterVisualFactory } from 'aekasha/character';
 *
 * registerCharacterVisualFactory('emptyGroup', async (_params, { characterId }) => {
 *   const appId = `visual-${characterId}`;
 *   createGroupEntity({ appId });
 *   return getGroupByAppId(appId)!;
 * });
 * ```
 */
export const registerCharacterVisualFactory = <TParams = Record<string, unknown>>(
  id: string,
  factory: CharacterVisualFactory<TParams>
): void => {
  if (visualFactories.has(id)) {
    lwarn(`registerCharacterVisualFactory: replaced the visual factory '${id}'.`);
  }
  visualFactories.set(id, factory as CharacterVisualFactory<never>);
};

/** Removes a visual factory ({@link registerCharacterVisualFactory}). Returns false when it wasn't
 * registered. */
export const unregisterCharacterVisualFactory = (id: string): boolean => visualFactories.delete(id);

/** The registered visual factories' ids, in registration order. */
export const getCharacterVisualFactoryIds = (): string[] => [...visualFactories.keys()];

/**
 * The visual factory registered under `id`, if any.
 * @internal
 */
export const getCharacterVisualFactory = (id: string) =>
  visualFactories.get(id) as CharacterVisualFactory<unknown> | undefined;
