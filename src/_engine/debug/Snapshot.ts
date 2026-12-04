import { loadDebugModuleAsync } from '../kernel/config/DebugModules';
import { lerror } from '../utils/Logger';

// p105 D1
/**
 * The snapshot window's thin entry: the Æ menu's "Take snapshot…" and the `sc-snapshot` debug key
 * load its implementation (`snapshot/_dbg__SnapshotWindow.ts`) through the debug loader on the
 * first open.
 */

/**
 * The snapshot window's id (its element's id too).
 * @internal
 */
export const SNAPSHOT_WINDOW_ID = 'aekSnapshot';

/** {@link setHubImageDefaults}' options: a scene's Hub image's size and background. */
export type HubImageDefaults = {
  /** The scene the defaults are for */
  sceneId: string;
  /** `CARD` (default, 1600 × 1000) for an example page and its card, `HERO` (1560 × 960) for
   * the Hub's homepage */
  size?: 'CARD' | 'HERO';
  /** Without the scene's background (default false): an embed's poster, which the page shows
   * through as it does the live embed */
  transparent?: boolean;
};

// Kept here, not in the window's module: a registration before its first open counts
const hubImageDefaults = new Map<string, Readonly<HubImageDefaults>>();

// p105 D5
/**
 * Sets the size and background a scene's Hub image starts from in the snapshot window (its Hub
 * image destination, in that scene): changing either in the window still works for the session,
 * and isn't remembered. Without defaults a scene's Hub image is a card with its background. Works
 * at any time, also before the debugger loads; a later call for the scene replaces its defaults;
 * a no-op in a production build.
 * @example
 * ```ts
 * import { setHubImageDefaults } from 'aekasha/debug';
 *
 * // The homepage hero's image, and a poster without a background
 * setHubImageDefaults({ sceneId: 'homeHero', size: 'HERO' });
 * setHubImageDefaults({ sceneId: 'embedBanner', transparent: true });
 * ```
 */
export const setHubImageDefaults = (defaults: HubImageDefaults) => {
  // Folds the map out of a production build
  if (!__AEK_DEBUG__) return;
  hubImageDefaults.set(defaults.sceneId, { ...defaults });
};

/**
 * A scene's Hub image defaults ({@link setHubImageDefaults}), or undefined. The window's.
 * @internal
 */
export const getHubImageDefaults = (sceneId: string) => hubImageDefaults.get(sceneId);

type SnapshotWindowModule = typeof import('./snapshot/_dbg__SnapshotWindow');
let snapshotWindowModule: Promise<SnapshotWindowModule | null> | null = null;
/** The loaded module, for the key's synchronous take (its press is the user gesture a save to a
 * folder asks the permission with) */
let loadedModule: SnapshotWindowModule | null = null;

/** Loads the implementation once; null outside the debug env */
const loadSnapshotWindow = () => {
  snapshotWindowModule ??= loadDebugModuleAsync(
    () => import('./snapshot/_dbg__SnapshotWindow'),
    false,
    'Snapshot window'
  ).then(
    (ref) => (loadedModule = ref?.current ?? null),
    (err: unknown) => {
      snapshotWindowModule = null;
      throw err;
    }
  );
  return snapshotWindowModule;
};

/**
 * Opens the snapshot window, or brings it to the front, with the focus on its Take button. The
 * Æ menu's "Take snapshot…" and the `sc-snapshot` key's while it's closed.
 * @internal
 */
export const openSnapshotWindow = () => {
  loadSnapshotWindow().then(
    (module) => module?._openSnapshotWindow(),
    (err: unknown) => lerror('The snapshot window failed to load', err)
  );
};

/**
 * Whether the focus target is in the snapshot window (where the key takes the snapshot after the
 * field loses the focus).
 * @internal
 */
export const isInSnapshotWindow = (elem: Element | null) =>
  Boolean(elem?.closest(`#${SNAPSHOT_WINDOW_ID}`));

/**
 * The `sc-snapshot` key: takes a snapshot while the window is open, else opens it.
 * @internal
 */
export const runSnapshotKey = () => {
  if (loadedModule?._isSnapshotWindowOpen()) {
    void loadedModule._takeSnapshotAsync();
    return;
  }
  openSnapshotWindow();
};
