// p392 D1, D2, D6: the `text()` feature's install of the texts (the fonts' is Fonts.ts'): the
// systems, the scene exit's disposal, the `TEXT` component hooks and a scene's JSON texts. It
// imports neither the API (Texts.ts) nor the handle (TextObject.ts), so an app that makes no text
// downloads neither: a scene with JSON texts loads their spawn (TextSceneSpawn.ts, which imports
// the API) with its assets, as it loads the renderer.
import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import { loadDebugModuleAsync, useDebug } from '../../kernel/config/DebugModules';
import type { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { FeatureContext } from '../../kernel/init/Features';
import type { SceneHooks } from '../../kernel/scene/SceneHooks';
import { retagAssetOwner, runInAssetOwnerScope } from '../../kernel/assets/AssetOwners';
import { lerror } from '../../utils/Logger';
import { detachTextEntityObject } from './TextEntity';
import { installTextSystems, loadTextRendererAsync } from './TextRendererLoad';
import {
  getRegisteredText,
  getRegisteredTextPools,
  getRegisteredTexts,
  setTextFeatureInstalled,
  setTextSceneLoading,
} from './TextRegistry';

type TextSceneSpawn = typeof import('./TextSceneSpawn');

let sceneSpawn: TextSceneSpawn | null = null;
let sceneSpawnLoading: Promise<TextSceneSpawn> | null = null;

/** Loads the JSON texts' spawn (once; a failed load is tried again by the next scene's) */
const loadTextSceneSpawnAsync = (): Promise<TextSceneSpawn> => {
  sceneSpawnLoading ??= import('./TextSceneSpawn').then(
    (module) => (sceneSpawn = module),
    (error: unknown) => {
      sceneSpawnLoading = null;
      lerror(`[Text] The scene texts' code didn't load (${String(error)}).`);
      throw error;
    }
  );
  return sceneSpawnLoading;
};

/**
 * Disposes every text that is neither `persistent` nor bound to an entity (those follow their
 * entity: the world's clear deletes a non-persistent one, and its text with it), and every screen
 * text pool that isn't `persistent`. Runs on every scene switch (the `text()` feature's `exit`
 * scene hook).
 * @internal
 */
export const disposeNonPersistentTexts = () => {
  for (const text of Array.from(getRegisteredTexts().values())) {
    if (!text.persistent && !text.entityBinding) text.dispose();
  }
  // The screen text pools (p394 D2) that aren't persistent; a disposal swap-removes: backwards
  const pools = getRegisteredTextPools();
  for (let i = pools.length - 1; i >= 0; i--) {
    if (!pools[i].persistent) pools[i].dispose();
  }
};

/** The entity side went first (deleted, or its `TEXT` component removed): dispose the text
 * without it trying to take the entity down again */
const disposeEntityText = (entityId: number, world: ECSWorld) => {
  const textId = world.getComponent(entityId, ComponentType.TEXT)?.textId;
  const text = textId === undefined ? undefined : getRegisteredText(textId);
  const binding = text?.entityBinding;
  if (!text || binding?.world !== world || binding.entityId !== entityId) return;
  text.entityBinding = null;
  if (binding.ownsEntity) detachTextEntityObject(world, entityId);
  text.dispose();
};

/**
 * Gives every live text's and screen text pool's font atlas the scene as an owner too (D6): a scene's release frees an
 * atlas once the scenes owning it are gone and no registered material samples it, and a text's
 * batch material isn't registered. So the atlas of a text that outlives its scene (a `persistent`
 * one, or one the next scene made from a font the previous one loaded) becomes the next scene's,
 * and goes with the scene its last text was in. A persistent atlas has no owners: unchanged.
 * @internal
 */
export const retagLiveTextAtlases = (sceneId: string) => {
  runInAssetOwnerScope(sceneId, () => {
    for (const text of getRegisteredTexts().values()) retagAssetOwner(text.font.atlas);
    for (const pool of getRegisteredTextPools()) retagAssetOwner(pool.font.atlas);
  });
};

/** The texts' part of a scene load: the previous scene's texts go, except the `persistent` ones
 * and those an entity owns (they go with their entity); the atlases the texts left draw with
 * become the next scene's (before either release of the previous scene's assets: the teardown's
 * with `deletePrevScene`, after `worldCleared`, or the load's end, after `objectsCreated`); an
 * empty batch is kept through the load; a scene that lists fonts has the renderer loaded (and with
 * JSON texts their spawn) before its scene code runs, so its texts draw on their first frame; its
 * JSON texts are made after its JSON lights and meshes */
const textsSceneHooks: SceneHooks = {
  loadStart: () => setTextSceneLoading(true),
  exit: () => disposeNonPersistentTexts(),
  worldCleared: (_world, _prevSceneId, nextSceneData) => retagLiveTextAtlases(nextSceneData.id),
  assetsLoaded: async (sceneData) => {
    if (!sceneData.fonts?.length) return;
    // A failed load is logged by it; the scene goes on
    await Promise.all([
      loadTextRendererAsync().catch(() => {}),
      sceneData.texts?.length ? loadTextSceneSpawnAsync().catch(() => {}) : undefined,
    ]);
  },
  objectsCreated: (sceneData) => {
    if (sceneData.texts?.length) {
      if (sceneSpawn) {
        sceneSpawn.spawnSceneTexts(sceneData);
      } else {
        lerror(
          `[Text] The scene "${sceneData.id}"'s ${sceneData.texts.length} text(s) weren't made: their code didn't load.`
        );
      }
    }
    // The scene code's texts too: the previous scene's assets are released next
    retagLiveTextAtlases(sceneData.id);
  },
  loadSettled: () => setTextSceneLoading(false),
};

/**
 * Loads the Text tab (its windows, undo and save source): the `text()` feature's debug hook.
 * @internal
 */
export const registerTextDebug = async () => {
  const tab = await loadDebugModuleAsync(() => import('./debug/_dbg__TextTab'));
  useDebug(tab)?._createTextDebugGUI();
};

/**
 * Installs the texts (the `text()` feature's install, TextFeature.ts): the per-frame systems that
 * load the renderer with the first text and run it, the scene exit's disposal, the renderer's
 * load with a scene that lists fonts, a scene's JSON texts and the `TEXT` component hooks that
 * dispose an entity's text with it, and in the debug env the Text tab. Without it, `createText`
 * throws.
 * @internal
 */
export const installTexts = (ctx: FeatureContext) => {
  ctx.addSceneHooks(textsSceneHooks);
  installTextSystems(ctx);
  // deleteEntity runs only onDeleteEntity hooks, removeComponent only onRemoveComponent
  ctx.registerComponentHooks(ComponentType.TEXT, {
    onDeleteEntity: disposeEntityText,
    onRemoveComponent: disposeEntityText,
  });
  setTextFeatureInstalled();
  // Gated like every debug hook, so a production build drops the call and the loader it names
  if (IS_DEBUG_ENV) ctx.onDebug(registerTextDebug);
};
