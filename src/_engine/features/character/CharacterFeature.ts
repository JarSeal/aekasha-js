import {
  createCharactersDebuggerGUI,
  deleteAllCharacters,
  installCharacters,
  registerCharacterTools,
} from './Character';
import { registerDynamicCharacterKind } from './DynamicCharacterKind';
import { HUMANOID_CAPSULE } from './CharacterBodyPlans';
import { registerCharacterBodyPlan } from './CharacterRegistries';
import { registerPlayerBrains } from './brains/PlayerBrains';
import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import type { EngineFeature } from '../../kernel/init/Features';
import type { SceneHooks } from '../../kernel/scene/SceneHooks';

/** A scene's JSON characters' spawn, a lazy chunk loaded with the first scene that has some */
let sceneSpawn: typeof import('./CharacterSceneSpawn') | null = null;

/**
 * Characters' part of a scene load: the previous scene's characters go before its physics
 * entities (the exit hooks run in reverse install order, and characters install after physics),
 * and the scene's JSON `characters` are made: their controllers' code and their visuals while its
 * assets load, their bodies after its JSON meshes and physics bodies, before physics' release.
 * @internal
 */
export const characterSceneHooks: SceneHooks = {
  exit: () => deleteAllCharacters(),
  assetsLoaded: async (sceneData) => {
    if (!sceneData.characters?.length) return;
    sceneSpawn ??= await import('./CharacterSceneSpawn');
    await sceneSpawn.prepareSceneCharactersAsync(sceneData);
  },
  // Synchronous: each body's create starts here, so physics' `entered` settle waits for it
  objectsCreated: (sceneData) => {
    if (sceneData.characters?.length) sceneSpawn?.spawnSceneCharacters(sceneData);
  },
  // A failed load's visuals are its entities (its teardown deletes them): only drop the list
  loadSettled: () => sceneSpawn?.clearPreparedSceneCharacters(),
};

/**
 * The character feature: characters (`createCharacter`, `createDynamicCharacter`, a scene JSON's
 * `characters`), their brains' and controllers' fixed-step systems, the `DYNAMIC_CHARACTER`
 * controller kind, the player brain kinds (`TANK`, `WORLD_FIXED`, `CAMERA_RELATIVE`) and their
 * debug tools. Needs `physics()` listed before it.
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
    registerDynamicCharacterKind();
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
