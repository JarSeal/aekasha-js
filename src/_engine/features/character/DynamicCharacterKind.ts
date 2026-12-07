// The `DYNAMIC_CHARACTER` controller kind: its factory loads the controller chunk on its first
// use, and once loaded (or preloaded, a scene JSON's characters) calls it without an await.

import { registerControllerKind } from './ActorKinds';

/** The dynamic controller's chunk once loaded: its factory then calls it without an await */
let dynamicCharacterModule: typeof import('./controllers/dynamic/DynamicCharacter') | null = null;

const loadDynamicCharacterModuleAsync = async () =>
  (dynamicCharacterModule ??= await import('./controllers/dynamic/DynamicCharacter'));

/**
 * Registers the `DYNAMIC_CHARACTER` controller kind (`character()`'s install).
 * @internal
 */
export const registerDynamicCharacterKind = () => {
  // Loaded on the first use: the controller stays with the scenes that make characters. Once
  // loaded (or preloaded), the factory starts the body's create before its first await
  registerControllerKind(
    'DYNAMIC_CHARACTER',
    async ({ id, name, visual, params, brain, worldBounds }) => {
      const { createDynamicCharacter } =
        dynamicCharacterModule ?? (await loadDynamicCharacterModuleAsync());
      const { character } = await createDynamicCharacter({
        id,
        name,
        visual,
        brain,
        worldBounds,
        ...params,
      });
      return character;
    },
    {
      preloadAsync: async () => {
        await loadDynamicCharacterModuleAsync();
      },
    }
  );
};
