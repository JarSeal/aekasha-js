// The decals feature's state (p396 D1): whether `decals()` is installed, and what its scene exit
// ends (the live pools). Kept apart from the pools' code, so the install imports none of it.

/**
 * The feature's state.
 * @internal
 */
export const decalState = {
  isInstalled: false,
  /** What the next scene exit ends: each live pool's end, removed when the pool ends */
  exitListeners: new Set<() => void>(),
};

/**
 * Throws, naming the feature, when `decals()` isn't installed.
 * @internal
 */
export const assertDecalsInstalled = (where: string) => {
  if (decalState.isInstalled) return;
  throw new Error(
    `${where}: the decals feature isn't installed (list decals() from 'aekasha/decals' in InitEngine's features, after merging()).`
  );
};

/**
 * The feature's scene exit: every live pool ends (its scene's entities and merge groups go with
 * the scene).
 * @internal
 */
export const runDecalSceneExit = () => {
  for (const end of [...decalState.exitListeners]) end();
  decalState.exitListeners.clear();
};
