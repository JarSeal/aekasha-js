// p392 Phase 2: the texts' renderer (TextSystem.ts: the batches, their tables, the graph, the
// layout) is a lazy chunk, so an app with `text()` downloads it only once it has a text: the
// first queued text starts its `import()` (drawn a frame or two later), a scene listing `fonts`
// awaits it with its assets (its texts draw on their first frame), and `preloadTextRendererAsync`
// loads it for code that makes texts outside such a scene. This module is the first download's
// part: the systems the install registers, which hand the frame to the renderer once it's in.
import type { FeatureContext } from '../../kernel/init/Features';
import { isAppPlaying } from '../../kernel/loop/MainLoop';
import { APP_RENDER_SYNC_ORDER, ECSSystemStage } from '../../kernel/loop/SystemStages';
import { lerror } from '../../utils/Logger';
import { clearTextUpdateQueue, getTextUpdateQueue } from './TextRegistry';

type TextRenderer = typeof import('./TextSystem');

let renderer: TextRenderer | null = null;
let loading: Promise<TextRenderer> | null = null;
let hasFailed = false;

/**
 * Loads the texts' renderer (once; a second call shares the load).
 * @internal
 * @returns the renderer's module
 */
export const loadTextRendererAsync = (): Promise<TextRenderer> => {
  loading ??= import('./TextSystem').then(
    (module) => (renderer = module),
    (error: unknown) => {
      hasFailed = true;
      lerror(
        `[Text] The text renderer's code didn't load (${String(error)}): no text draws until the page reloads.`
      );
      throw error;
    }
  );
  return loading;
};

/**
 * The texts' renderer once it's loaded, else null.
 * @internal
 */
export const getLoadedTextRenderer = () => renderer;

/**
 * Loads the texts' renderer now, so a text made from code draws on its first frame: a scene that
 * lists `fonts` loads it with its assets already. Without it the first text starts the load and
 * draws a frame or two later.
 * @returns resolves once it's loaded; rejects when its code can't be downloaded
 * @example
 * ```ts
 * import { createText, loadFontAsync, preloadTextRendererAsync } from 'aekasha/text';
 *
 * await Promise.all([loadFontAsync('plexSans'), preloadTextRendererAsync()]);
 * createText({ text: 'Score: 0', font: 'plexSans', size: 0.5 });
 * ```
 */
export const preloadTextRendererAsync = async (): Promise<void> => {
  await loadTextRendererAsync();
};

/** A frame: the renderer's, or the load's start once a text is queued */
const runTexts = () => {
  if (renderer) {
    renderer.updateTexts();
    return;
  }
  if (getTextUpdateQueue().length === 0) return;
  // Nothing will draw them: don't keep them queued
  if (hasFailed) {
    clearTextUpdateQueue();
    return;
  }
  // Logged by the load
  loadTextRendererAsync().catch(() => {});
};

const textSyncSystem = () => runTexts();

/** While the app loop is paused, `APP_RENDER_SYNC` doesn't run: a text changed then still draws */
const textPausedSyncSystem = () => {
  if (!isAppPlaying()) runTexts();
};

/**
 * Adds the texts' systems to every world (the `text()` feature's install, through `installTexts`, TextInstall.ts):
 * `APP_RENDER_SYNC` at `TEXT_SYNC`, after the poses are final, and `MAIN` while the app loop is
 * paused. Both do nothing until a text is queued, then start the renderer's load, then run it.
 * @internal
 */
export const installTextSystems = (ctx: FeatureContext) => {
  ctx.registerCorePlugin((world) => {
    world.addSystem(
      ECSSystemStage.APP_RENDER_SYNC,
      'textSyncSystem',
      textSyncSystem,
      APP_RENDER_SYNC_ORDER.TEXT_SYNC
    );
    world.addSystem(ECSSystemStage.MAIN, 'textPausedSyncSystem', textPausedSyncSystem);
    return world;
  });
};
