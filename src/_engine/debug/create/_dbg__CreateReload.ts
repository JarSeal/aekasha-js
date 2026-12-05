// The Create dialog's holds on the gather's reload (p842 D8, p844 D1): the reload waits until the
// editor was asked to open the new file, and a create that starts another scene leaves that scene
// for the reload after the dev files' own listener kept the current one.
import { onDevDataGathered } from '../DevFiles';
import { _keepSceneForReload } from '../_dbg__DevFilesGather';

/** Holds the gatherer's reload (up to its 2 s) until the editor was asked to open the file;
 * the returned function lets it go (and stops listening) */
export const holdReload = (path: string) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const removeListener = onDevDataGathered((event) => {
    if (!event.files.includes(path)) return undefined;
    removeListener();
    return held;
  });
  return () => {
    release();
    removeListener();
  };
};

// p844 D1
/** How long a create waits for its gather to leave its scene for the reload (the reload scene's
 * own time to live) */
const RELOAD_SCENE_WAIT_MS = 60_000;

/**
 * Leaves `sceneId` for the reload the gather of `path` sets off: written after the dev files' own
 * listener kept the current scene. It outlives the dialog (the gather comes after the commit's
 * answer, usually after the dialog closed), until that gather or a minute; the returned function
 * stops it (a create that failed).
 */
export const keepSceneOnGather = (path: string, sceneId: string | null) => {
  if (!sceneId) return () => {};
  const stop = () => {
    clearTimeout(timer);
    removeListener();
  };
  const removeListener = onDevDataGathered((event) => {
    if (!event.files.includes(path)) return undefined;
    stop();
    if (event.status === 'done' && event.willReload) _keepSceneForReload(Date.now(), sceneId);
    return undefined;
  });
  const timer = setTimeout(stop, RELOAD_SCENE_WAIT_MS);
  return stop;
};
