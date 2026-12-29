// p401 Phase 5: the pose modifiers' debug draw from app code, the thin entry:
// `setPoseModifierDebugDraw` returns at once outside the debug env (a production build folds it,
// the loader and the chunk away), and hands its calls to the animation feature's overlay
// (`features/animation/debug/_dbg__ModifierDebugOverlay.ts`, the Animation section's Draw toggles'
// switches) once the debug loader has it. A call made while it loads is applied when it's in, in
// order: a toggle isn't a per-frame call, so none is dropped.
import { IS_DEBUG_ENV } from '../kernel/config/Config';
import { loadDebugModuleAsync } from '../kernel/config/DebugModules';

/**
 * Which of an instance's pose modifiers `setPoseModifierDebugDraw` turns on or off.
 */
export type PoseModifierDebugDrawOptions = {
  /** The modifier's index in its graph's `modifiers`. Default every modifier of the graph. */
  modifier?: number;
};

type ModifierOverlayModule =
  typeof import('../features/animation/debug/_dbg__ModifierDebugOverlay');

let overlay: ModifierOverlayModule | null = null;
let loading: Promise<ModifierOverlayModule | null> | null = null;

/** Loads the implementation (once; a failed load, logged by the loader, is tried again by the
 * next call) */
const loadOverlayAsync = () => {
  loading ??= loadDebugModuleAsync(
    () => import('../features/animation/debug/_dbg__ModifierDebugOverlay'),
    false,
    'Pose modifier draw'
  ).then(
    (ref) => (overlay = ref?.current ?? null),
    () => {
      loading = null;
      return null;
    }
  );
  return loading;
};

/**
 * Draws an animated instance's pose modifiers in the scene, or stops drawing them: what the
 * debugger's Animation section draws with its Draw toggles (an IK chain's path, its target, its
 * miss and its joints' limits; a foot lock's holds; a warp's angles), turned on from app code, a
 * debug key's handler for one. Every modifier of the instance's graph, or one by its index. Debug
 * env only: elsewhere it returns at once, and a production build has none of it.
 * @param entityId the animated instance (`spawnImportedAsset`'s `animationEntityId`), on a graph
 * @param isDrawn true draws them, false stops
 * @param opts one modifier by index, else every one
 * @remarks The default world's instances only. The drawing is the toggles' own, so the section's
 * toggles show it and turn it off too; it ends with the scene, or when the instance's graph is
 * cleared or replaced (an index is its graph's). Needs the `lines()` feature (without it, one log
 * line). The first call loads the overlay, and the calls until it's in are applied once it is; an
 * entity that isn't an instance on a graph, or an index its graph hasn't, is warned then.
 * @example
 * ```ts
 * import { setPoseModifierDebugDraw } from 'aekasha/debug';
 *
 * let isDrawn = false;
 * actions.onPressed('draw', () => {
 *   isDrawn = !isDrawn;
 *   setPoseModifierDebugDraw(arm, isDrawn);
 * });
 * ```
 */
export const setPoseModifierDebugDraw = (
  entityId: number,
  isDrawn: boolean,
  opts?: PoseModifierDebugDrawOptions
): void => {
  if (!__AEK_DEBUG__ || !IS_DEBUG_ENV) return;
  const modifier = opts?.modifier;
  if (overlay) {
    overlay._setPoseModifierDebugDraw(entityId, isDrawn, modifier);
    return;
  }
  void loadOverlayAsync().then((module) =>
    module?._setPoseModifierDebugDraw(entityId, isDrawn, modifier)
  );
};
