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
