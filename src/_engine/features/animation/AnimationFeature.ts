import type { EngineFeature } from '../../kernel/init/Features';
import type { ImportExtension } from '../../kernel/assets/import/ImportExtensions';

/**
 * Animation's part of the imports: the skins and clips of a file parsed on the main thread, read
 * by the extraction's chunk (the assets worker loads its own copy for a request with
 * `readAnimation`, which this extension's presence sets).
 * @internal
 */
export const animationImportExtension: ImportExtension = {
  id: 'animation',
  animation: {
    read: async (gltf, extracted) =>
      (await import('./AnimationGLTF')).extractGLTFAnimationAsync(gltf, extracted),
  },
};

// p380 D2, p382
/**
 * The animation feature: rigged imports keep their skins and clips. Install it after
 * `character()`; it works without it (props, the editor). Its extraction is a lazy chunk, loaded
 * with the first file that has skins or clips. Without it, a skinned import spawns in its bind
 * pose, with a warning.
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
  },
});
