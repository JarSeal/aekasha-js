// p394 D4: immediate-mode debug text, the thin entry: `drawDebugText` returns at once outside the
// debug env (a production build folds it, the loader and the chunk away), and hands its calls to
// the text feature's `_dbg__DebugText.ts` once the debug loader has it. Its first call starts the
// load; the calls until it's in are dropped (the next frame's calls draw).
import type * as THREE from 'three/webgpu';
import { IS_DEBUG_ENV } from '../kernel/config/Config';
import { loadDebugModuleAsync } from '../kernel/config/DebugModules';
import type { TextAnchor } from '../features/text/TextTypes';

/**
 * A debug text's look (`drawDebugText`): every option has a default.
 */
export type DebugTextOptions = {
  /** Its colour. Default white; a number or a `THREE.Color` allocates nothing, a CSS string is
   * parsed once and kept (64 of them). */
  color?: THREE.ColorRepresentation;
  /** Its em's size in CSS pixels, above 0. Default 12. */
  size?: number;
  /** Drawn over everything (no depth test). Default true; false hides it behind what's in front. */
  onTop?: boolean;
  /** Its point at `position`. Default `MIDDLE_CENTER`. */
  anchor?: TextAnchor;
};

type DebugTextModule = typeof import('../features/text/debug/_dbg__DebugText');

let debugText: DebugTextModule | null = null;
let loading: Promise<DebugTextModule | null> | null = null;

/** Loads the implementation (once; a failed load, logged by the loader, is tried again by the
 * next call) */
const loadDebugTextAsync = () => {
  loading ??= loadDebugModuleAsync(
    () => import('../features/text/debug/_dbg__DebugText'),
    false,
    'Debug text'
  ).then(
    (ref) => (debugText = ref?.current ?? null),
    () => {
      loading = null;
      return null;
    }
  );
  return loading;
};

/**
 * Draws a text at a world point in this frame's render only: call it every frame it should show,
 * from debug code (a `_dbg__` module's system, or a debug tool). Screen-sized and facing the
 * camera, in the toolkit's `plexMono` on a dark plate, over everything unless `onTop` is false.
 * Debug env only: elsewhere it returns at once, and a production build has none of it.
 * @param position a world point (read at the call)
 * @param text the string (a line feed breaks a line)
 * @param opts its colour, size, depth test and anchor
 * @remarks Each call is drawn in the next render, once: a call from any system up to
 * `APP_RENDER_SYNC` draws in its own frame, one from `LATE_MAIN` (after the render) in the next.
 * While the app loop is paused the `APP_*` stages don't run, so text drawn from them stops; draw
 * from `MAIN` or `LATE_MAIN` to keep it. A frame draws 1,024 calls and 4,096 glyphs at most (past
 * them a call is dropped, warned once). Needs the `text()` feature (without it, one log line) and
 * the `plexMono` font in the app's data; the first call starts its load, and the calls until
 * it's in draw nothing.
 * @example
 * ```ts
 * import { drawDebugText } from 'aekasha/debug';
 *
 * // In a _dbg__ module's system, every frame
 * drawDebugText(body.position, `v=${speed.toFixed(1)}`, { color: '#00ff00', size: 12 });
 * ```
 */
export const drawDebugText = (
  position: THREE.Vector3Like,
  text: string,
  opts?: DebugTextOptions
): void => {
  if (!__AEK_DEBUG__ || !IS_DEBUG_ENV) return;
  if (debugText) {
    debugText._drawDebugText(position, text, opts);
    return;
  }
  void loadDebugTextAsync();
};

/**
 * Why the debug text can't draw, null when it can (the debug env with the `text()` feature), or
 * undefined while its implementation loads (the first call starts the load: ask again). A tool
 * drawing with it disables its toggle with the reason.
 * @internal
 */
export const getDebugTextOffReason = (): string | null | undefined => {
  if (!__AEK_DEBUG__ || !IS_DEBUG_ENV) return 'The debug text draws in the debug env only';
  if (!debugText) {
    void loadDebugTextAsync();
    return undefined;
  }
  return debugText._isDebugTextAvailable() ? null : 'Needs the text() feature (aekasha/text)';
};

/**
 * Adds a debug overlay drawn with debug text: `draw` runs right before each flush of the debug
 * text (the frame's final poses; while the app loop is paused too) and calls `drawDebugText`.
 * The debugger's overlays (Entity names, the bodies' names, the spatial cells' counts).
 * @internal
 * @returns its remover, which works before the debug text has loaded too
 */
export const addDebugTextOverlay = (draw: () => void): (() => void) => {
  if (!__AEK_DEBUG__ || !IS_DEBUG_ENV) return () => {};
  let isRemoved = false;
  let remove: (() => void) | null = null;
  void loadDebugTextAsync().then((module) => {
    if (module && !isRemoved) remove = module._onDebugTextFrame(draw);
  });
  return () => {
    isRemoved = true;
    remove?.();
    remove = null;
  };
};
