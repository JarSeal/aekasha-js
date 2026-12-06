import {
  createCharactersDebuggerGUI,
  deleteAllCharacters,
  installCharacters,
  registerCharacterTools,
} from './Character';
import { registerControllerKind } from './ActorKinds';
import { HUMANOID_CAPSULE } from './CharacterBodyPlans';
import { registerCharacterBodyPlan } from './CharacterRegistries';
import { registerPlayerBrains } from './brains/PlayerBrains';
import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import type { EngineFeature } from '../../kernel/init/Features';
import type { SceneHooks } from '../../kernel/scene/SceneHooks';

/** The dynamic controller's chunk once loaded: its factory then calls it without an await */
let dynamicCharacterModule: typeof import('./controllers/dynamic/DynamicCharacter') | null = null;

const loadDynamicCharacterModuleAsync = async () =>
  (dynamicCharacterModule ??= await import('./controllers/dynamic/DynamicCharacter'));

/**
 * Characters' part of a scene load: the previous scene's characters go before its physics
 * entities (the exit hooks run in reverse install order, and characters install after physics).
 * @internal
 */
export const characterSceneHooks: SceneHooks = {
  exit: () => deleteAllCharacters(),
};

/**
 * The character feature: characters (`createCharacter`, `createDynamicCharacter`), their brains'
 * and controllers' fixed-step systems, the `DYNAMIC_CHARACTER` controller kind, the player brain
 * kinds (`TANK`, `WORLD_FIXED`, `CAMERA_RELATIVE`) and their debug tools. Needs `physics()` listed
 * before it.
 * @example
 * ```ts
 * import { InitEngine } from 'aekasha';
 * import { character } from 'aekasha/character';
 * import { physics } from 'aekasha/physics';
 * import { appData } from './generated';
 *
 * InitEngine({ data: appData, features: [physics(), character()], start: async () => {} });
 * ```
 */
export const character = (): EngineFeature => ({
  id: 'character',
  requires: ['physics'],
  install: (ctx) => {
    installCharacters(ctx);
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
    registerCharacterBodyPlan('HUMANOID_CAPSULE', HUMANOID_CAPSULE);
    registerPlayerBrains();
    ctx.addSceneHooks(characterSceneHooks);
    // Gated like every debug hook (the hooks run only in the debug env): a production build then
    // drops the calls and the debug wrappers they name (verify:baselines fails on an ungated one)
    if (IS_DEBUG_ENV) {
      ctx.onDebug(registerCharacterTools);
      ctx.onDebugAfterStart(createCharactersDebuggerGUI);
    }
  },
});
