// The decals feature's state (p396 D1): whether `decals()` is installed, what its scene exit
// ends (the live pools) and the source kinds it loads on first use (p397). Kept apart from the
// pools' and the sources' code, so the install imports none of it.

/**
 * The feature's state.
 * @internal
 */
export const decalState = {
  isInstalled: false,
  /** What the next scene exit ends: each live pool's end, removed when the pool ends */
  exitListeners: new Set<() => void>(),
  /** The decal source kinds whose code loads on first use, by kind: each loader registers its
   * kind (`TEXT`, when `text()` is installed), so the first download holds neither */
  sourceLoaders: new Map<string, () => Promise<void>>(),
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
