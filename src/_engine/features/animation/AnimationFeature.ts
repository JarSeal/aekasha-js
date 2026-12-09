import type { EngineFeature } from '../../kernel/init/Features';
import type { ImportExtension } from '../../kernel/assets/import/ImportExtensions';
import type { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import {
  installAnimationSystem,
  trackAnimationInstance,
  untrackAnimationInstance,
} from './AnimationSystem';

/**
 * Animation's part of the imports: the skins and clips of a file parsed on the main thread, read
 * by the extraction's chunk (the assets worker loads its own copy for a request with
 * `readAnimation`, which this extension's presence sets), and the skin spawn's chunk, which binds
 * a spawn's skinned meshes.
 * @internal
 */
export const animationImportExtension: ImportExtension = {
  id: 'animation',
  animation: {
    read: async (gltf, extracted) =>
      (await import('./AnimationGLTF')).extractGLTFAnimationAsync(gltf, extracted),
    loadSpawnSkinsAsync: async () => (await import('./AnimationSpawn')).spawnSkinnedInstance,
  },
};

/** Releases an instance's skeletons and unlists it: the `ANIMATION` component's removal and its
 * entity's delete (each runs only its own hooks) */
const disposeInstance = (entityId: number, world: ECSWorld) => {
  const data = world.getComponent(entityId, ComponentType.ANIMATION);
  if (data) for (const skeleton of data.skeletons) skeleton.dispose();
  untrackAnimationInstance(entityId, world);
};

// p380 D2, p382
/**
 * The animation feature: rigged imports keep their skins and clips, and a spawn of one is a
 * skinned instance (its bones, skeletons and pose on its root entity's `ANIMATION`). Install it
 * after `character()`; it works without it (props, the editor). Its code is lazy chunks: the
 * extraction, loaded with the first file that has skins or clips, and the skin spawn, with the
 * first skinned spawn. Without it, a skinned import spawns in its bind pose, with a warning.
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
    ctx.registerComponentHooks(ComponentType.ANIMATION, {
      onAddComponent: trackAnimationInstance,
      onRemoveComponent: disposeInstance,
      onDeleteEntity: disposeInstance,
    });
  },
});
