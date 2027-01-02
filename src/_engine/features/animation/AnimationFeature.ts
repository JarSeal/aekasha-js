import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import { loadDebugModuleAsync, useDebug } from '../../kernel/config/DebugModules';
import type { EngineFeature } from '../../kernel/init/Features';
import type { ImportExtension } from '../../kernel/assets/import/ImportExtensions';
import type { ECSWorld } from '../../kernel/ecs/ECS';
import type { SceneHooks } from '../../kernel/scene/SceneHooks';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import {
  detachInstanceSockets,
  installAnimationSystem,
  runAnimationSceneExit,
  trackAnimationInstance,
  trackBoneSocket,
  untrackAnimationInstance,
  untrackBoneSocket,
} from './AnimationSystem';
import { getRagdollRuntime } from './ragdoll/RagdollSeam';

/**
 * Animation's part of the imports: the skins and clips of a file parsed on the main thread, read
 * by the extraction's chunk (the assets worker loads its own copy for a request with
 * `readAnimation`, which this extension's presence sets), and the instance spawn's chunk, which
 * binds a spawn's skinned meshes and its pieces.
 * @internal
 */
export const animationImportExtension: ImportExtension = {
  id: 'animation',
  animation: {
    read: async (gltf, extracted) =>
      (await import('./AnimationGLTF')).extractGLTFAnimationAsync(gltf, extracted),
    loadSpawnInstanceAsync: async () => {
      const { spawnAnimatedInstance, attachAnimationBodies } = await import('./AnimationSpawn');
      return { spawnInstance: spawnAnimatedInstance, attachBodies: attachAnimationBodies };
    },
  },
};

/** Releases an instance's skeletons, deletes its ragdoll (and its tumbles' binding), detaches
 * what's attached to its bones and unlists it: the `ANIMATION` component's removal and its entity's
 * delete (each runs only its own hooks) */
const disposeInstance = (entityId: number, world: ECSWorld) => {
  const data = world.getComponent(entityId, ComponentType.ANIMATION);
  if (data) for (const skeleton of data.skeletons) skeleton.dispose();
  if (data?.ragdoll) getRagdollRuntime()?.delete(data, world);
  // p406 Phase 5: its tumbles' listener, and a death's still waiting for its ragdoll (the ragdoll's
  // delete ends a going one's)
  data?.ragdollTumble?.remove();
  const death = data?.ragdollDeath;
  if (death) {
    death.removeListener?.();
    death.settle?.(false);
    data.ragdollDeath = null;
  }
  detachInstanceSockets(entityId, world);
  untrackAnimationInstance(entityId, world);
};

/** The JSON characters' graphs' chunk, once a scene needed it */
let sceneSpawn: typeof import('./AnimationSceneSpawn') | null = null;

// p384 G19, p379 Phase 4, p406 Phase 4 (H9)
/**
 * Animation's part of a scene load: its JSON characters' graphs, after their visuals (the
 * character feature's `assetsLoaded`, installed before), before the scene code runs, and their
 * ragdolls' runtime; their ragdolls pooled after their bodies' creates started (character()'s
 * `objectsCreated`); and at the exit, the clip sets' metadata the scene registered forgotten.
 * @internal
 */
export const animationSceneHooks: SceneHooks = {
  exit: runAnimationSceneExit,
  assetsLoaded: async (sceneData) => {
    if (!sceneData.characters?.some((def) => def.animation)) return;
    sceneSpawn ??= await import('./AnimationSceneSpawn');
    await sceneSpawn.attachSceneCharacterGraphsAsync(sceneData);
    await sceneSpawn.loadSceneRagdollsAsync(sceneData);
  },
  // Synchronous: each ragdoll's create starts here, so physics' `entered` settle waits for it
  objectsCreated: (sceneData) => {
    if (sceneData.characters?.length) sceneSpawn?.createSceneCharacterRagdolls(sceneData);
  },
};

/** Loads and registers the debug tools (the feature's `onDebug`). */
const registerAnimationDebugAsync = async () => {
  const debug = await loadDebugModuleAsync(() => import('./debug/_dbg__AnimationDebug'));
  useDebug(debug)?._registerAnimationDebug();
};

// p380 D2, p382
/**
 * The animation feature: rigged and animated imports keep their skins and clips, and a spawn of
 * one is an animated instance (its pose, bones, skeletons and the meshes that follow its nodes on
 * its root entity's `ANIMATION`). Install it after `character()`; it works without it (props, the
 * editor). Its code is lazy chunks: the extraction, loaded with the first file that has skins or
 * clips, and the instance spawn, with the first animated spawn. A scene JSON's character with an
 * `animation` gets its graph as its scene loads. Without it, a skinned import
 * spawns in its bind pose, with a warning, and a prop stands still.
 * @example
 * ```ts
 * import { InitEngine } from 'aekasha';
 * import { animation } from 'aekasha/animation';
 * import { appData } from './generated';
 *
 * InitEngine({ data: appData, features: [animation()], start: async () => {} });
 * ```
 */
export const animation = (): EngineFeature => ({
  id: 'animation',
  install: (ctx) => {
    ctx.registerImportExtension(animationImportExtension);
    installAnimationSystem(ctx);
    ctx.addSceneHooks(animationSceneHooks);
    ctx.registerComponentHooks(ComponentType.ANIMATION, {
      onAddComponent: trackAnimationInstance,
      onRemoveComponent: disposeInstance,
      onDeleteEntity: disposeInstance,
    });
    ctx.registerComponentHooks(ComponentType.BONE_SOCKET, {
      onAddComponent: trackBoneSocket,
      onRemoveComponent: untrackBoneSocket,
      onDeleteEntity: untrackBoneSocket,
    });
    if (IS_DEBUG_ENV) ctx.onDebug(registerAnimationDebugAsync);
  },
});
