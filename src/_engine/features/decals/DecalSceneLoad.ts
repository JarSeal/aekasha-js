// p396 Phase 3: the `decals()` feature's scene hooks, its first-download part. The pools end with
// their scene's exit; a scene with JSON decals loads their spawn (`DecalSceneSpawn.ts`, a lazy
// chunk), the mesh surface's code and its decals' source kinds' with its assets, places them after
// its JSON lights and meshes and awaits the ones whose code loads later before it's entered.
import type { SceneHooks } from '../../kernel/scene/SceneHooks';
import { lerror } from '../../utils/Logger';
import { runDecalSceneExit } from './DecalState';

type DecalSceneSpawn = typeof import('./DecalSceneSpawn');

let sceneSpawn: DecalSceneSpawn | null = null;
let sceneSpawnLoading: Promise<DecalSceneSpawn> | null = null;
/** The load's decals placed once their surface's code loads */
let pending: Promise<void> | null = null;

/** Loads the JSON decals' spawn (once; a failed load is tried again by the next scene's) */
const loadDecalSceneSpawnAsync = (): Promise<DecalSceneSpawn> => {
  sceneSpawnLoading ??= import('./DecalSceneSpawn').then(
    (module) => (sceneSpawn = module),
    (error: unknown) => {
      sceneSpawnLoading = null;
      lerror(`[Decals] The scene decals' code didn't load (${String(error)}).`);
      throw error;
    }
  );
  return sceneSpawnLoading;
};

/**
 * The decals' part of a scene load: the previous scene's pools end at its exit; a scene with JSON
 * decals has their code, the mesh surface's and their source kinds' loaded with its assets, its
 * decals placed after its JSON lights and meshes, and the ones a later load places awaited before
 * it's entered.
 * @internal
 */
export const decalSceneHooks: SceneHooks = {
  exit: runDecalSceneExit,
  assetsLoaded: async (sceneData) => {
    if (!sceneData.decals?.length) return;
    // A failed load is logged by it; the scene goes on
    await loadDecalSceneSpawnAsync()
      .then((spawn) => spawn.preloadSceneDecalsAsync(sceneData))
      .catch(() => {});
  },
  objectsCreated: (sceneData) => {
    if (!sceneData.decals?.length) return;
    if (!sceneSpawn) {
      lerror(
        `[Decals] The scene "${sceneData.id}"'s ${sceneData.decals.length} decal(s) weren't placed: their code didn't load.`
      );
      return;
    }
    pending = sceneSpawn.spawnSceneDecals(sceneData).pending;
  },
  entered: async () => {
    const waiting = pending;
    pending = null;
    await waiting;
  },
  loadSettled: () => {
    pending = null;
  },
};
