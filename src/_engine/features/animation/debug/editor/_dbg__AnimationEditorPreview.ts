// p383 V1, V6, V8, V14
/**
 * The animation editor's preview: one model at a time, spawned in an ECS world of its own and posed
 * by the engine's evaluator from the view's `mainUpdate`, so what shows here shows in a scene. Made
 * on the view's enter and disposed on its exit.
 *
 * - The world has none of the features' systems (`applyGlobalPlugins: false`), but the component
 *   hooks are every world's, so deleting it disposes of every preview entity.
 * - A clip is held where `setTime` puts it: the transport has the clock. A crossfade's second clip
 *   (`showSecondClipAsync`) plays beside it, each clip's time and weight `setBlend`'s
 *   (`setClipTime`, `setClipWeight`).
 * - An animation graph runs in the clips' place (`showGraphAsync`) on the evaluator's own advance,
 *   its clip sets' metadata in a registry of its own (`createClipMetadata`), not the page's; one
 *   edited is attached again in its own place (`replaceGraph`), its character and mount kept.
 * - An item can be held at one of the model's bones (`showItemAsync`): a test box or another import,
 *   deleted with the model.
 * - Its clip events, notifies and action events go to a sink (`AnimationEventSink.ts`), never to the
 *   suspended scene's listeners.
 * - What it loads (the import, its material, a clip library) has the view's owner key
 *   (`getViewOwnerKey`), released once the preview is disposed: what the scene holds too stays. Its
 *   geometries and materials are held for the visit, so deleting a preview never frees one the
 *   scene loaded but hasn't drawn yet, and a model shown again needs no new import.
 * - Loads run one after another, over every preview of the page: an earlier one that was overtaken
 *   ends without spawning, or deletes what it spawned, before the next begins, so two never share
 *   geometries one of them is freeing. The last model picked wins.
 */
import * as THREE from 'three/webgpu';
import { getViewOwnerKey, runInAssetOwnerScope } from '../../../../kernel/assets/AssetOwners';
import { dropGeometryRef, getGeometry, incGeometryRef } from '../../../../kernel/assets/Geometry';
import { getImportAnimation } from '../../../../kernel/assets/import/ImportExtensions';
import type { ImportAssetParams } from '../../../../kernel/assets/import/ImportTypes';
import {
  getImportedAnimation,
  getImportedAsset,
} from '../../../../kernel/assets/import/ImportRegistry';
import { spawnImportedAsset } from '../../../../kernel/assets/import/SpawnImported';
import {
  createMaterial,
  dropMaterialRef,
  getMaterial,
  incMaterialRef,
} from '../../../../kernel/assets/Material';
import {
  findTextureDeclaration,
  getMaterialTextureIds,
} from '../../../../kernel/assets/MaterialDependencies';
import { releaseOwnerKeyAssets } from '../../../../kernel/assets/SceneAssetRelease';
import { deleteECSWorld, ECSWorld } from '../../../../kernel/ecs/ECS';
import { ComponentType } from '../../../../kernel/ecs/ECSCoreComponents';
import { createGroupEntity } from '../../../../kernel/scene/Group';
import {
  loadSceneAssetsAsync,
  type SceneAssetLists,
} from '../../../../kernel/scene/SceneDataLoader';
import type { MaterialAsset } from '../../../../schemas/MaterialSchema';
import { type AnimationEventSink, runWithAnimationEventSink } from '../../AnimationEventSink';
import { crossFadeTo, playClip, setClipTime, setClipWeight, stopClip } from '../../AnimationPlayer';
import { resetAnimationFrameCounts } from '../../AnimationStats';
import {
  boneSocketSystem,
  getAnimationClock,
  getAnimationInstances,
  getAnimationRuntime,
} from '../../AnimationSystem';
import {
  type AnimationClipRef,
  type AnimationData,
  type BoneSocketOffset,
  PRESENTATION,
} from '../../AnimationTypes';
import { attachToBone } from '../../BoneSockets';
import { loadAnimGraphRuntimeAsync } from '../../graph/AnimGraphApi';
import { type AnimGraphAttachOptions, getAnimGraphRuntime } from '../../graph/AnimGraphSeam';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import { computeRigWorldMatrices } from '../../RigMatrices';
import { getSkinnedRestBox } from '../../SkinnedBounds';

/** The preview world's id. */
export const ANIMATION_EDITOR_WORLD_ID = 'animationEditor';

/** A preview is a handful of meshes and their root */
const MAX_ENTITIES = 1024;

/** The neutral materials' ids (a model no character gives one), by whether the geometry has vertex
 * colours */
const NEUTRAL_MATERIAL_ID = '__animEditor__neutral';
const NEUTRAL_VERTEX_COLORS_ID = '__animEditor__neutralVertexColors';
const NEUTRAL_COLOR = 0xb8b8b8;
/** The test box's: told from a neutral model */
const BOX_COLOR = 0xe08a3c;

/** A model to preview: its import as the development data has it, and the material it's drawn with
 * (null: a neutral one). */
export type PreviewModel = {
  importParams: ImportAssetParams & { id: string };
  material: MaterialAsset | null;
};

export type AnimationPreviewOpts = {
  /** The view the preview is of: its assets' owner. */
  viewId: string;
  /** Where the model's root goes (the stage's). */
  parent: THREE.Object3D;
  /** Where an item at a bone goes: it moves with `parent`. */
  itemParent: THREE.Object3D;
  /** An import's params, for a clip library (`{ importId }` of a clip). */
  getImportParams: (importId: string) => ImportAssetParams | undefined;
  /** What takes the evaluation's events. */
  sink: AnimationEventSink;
};

/** An item at a bone of the shown model: an import's, or a test box's side in metres. */
export type PreviewItem = {
  /** What the Animation section lists it as */
  name: string;
  /** The bone by name */
  bone: string;
  /** Where on it: a socket's */
  offset: BoneSocketOffset;
} & ({ model: PreviewModel } | { boxSize: number });

/** A shown model: its root's entity, and its box at rest in the root's space. */
export type ShownModel = { importId: string; entityId: number; restBox: THREE.Box3 };

// p383 Phase 5
/** An animation graph to run on the shown model. */
export type PreviewGraph = {
  /** The imports its clips are in, loaded first */
  importIds: readonly string[];
  /** The graph and what it's attached with, read once they're loaded; its entity is the preview's */
  getAttach: () => { graph: AnimGraphDef; opts: Omit<AnimGraphAttachOptions, 'entityId'> };
  /** The graph is off the model, or the model gone: what stood for its character goes with it */
  onEnd?: () => void;
};

export type AnimationPreview = {
  world: ECSWorld;
  /** Shows a model in place of the one shown, which stays until this one is ready; null for none.
   * @returns the model, null when it failed (it throws no error: `onError` of the load), or when a
   * later call or the dispose overtook it */
  showModelAsync: (model: PreviewModel | null) => Promise<ShownModel | null>;
  /** Puts a clip on the shown model in place of the one there, its library loaded first, held at
   * `time` (in seconds; default its start). A later clip or model wins.
   * @returns whether this call's clip shows */
  showClipAsync: (clip: AnimationClipRef, time?: number) => Promise<boolean>;
  /** Moves the shown clip to a time, in seconds from its start. Nothing without one. */
  setTime: (time: number) => void;
  /** Puts a crossfade's second clip beside the clip shown (its library loaded first), held at its
   * start at weight 0, in place of the second clip there; null takes it off. The clip shown again
   * can't be one: a clip plays once on an instance. A later call, clip or model wins.
   * @returns whether this call's second clip shows */
  showSecondClipAsync: (clip: AnimationClipRef | null) => Promise<boolean>;
  /** Moves both clips of a crossfade, each to its time (seconds) and weight, the second's
   * `secondWeight` and the first's the rest. Nothing without both. */
  setBlend: (firstTime: number, secondTime: number, secondWeight: number) => void;
  /** Runs an animation graph on the shown model in its clips' place, from its entry AnimStates, its
   * clips' imports loaded first; null stands the model at rest without one. A later graph, clip or
   * model wins. Throws why the graph can't run (the model at rest then).
   * @returns whether this call's graph runs */
  showGraphAsync: (graph: PreviewGraph | null) => Promise<boolean>;
  // p387 Phase 3 (section 5)
  /** Attaches the running graph again in its own place, as `getAttach` would now give it (a draft
   * edited): the model, its clips' imports (loaded already) and what stands for its character are
   * kept (no `onEnd`), and the presentation is left to the caller. Synchronous: the runtime is
   * loaded while a graph runs.
   * @returns null once attached, else why not (the graph running as it was) */
  replaceGraph: (attach: ReturnType<PreviewGraph['getAttach']>) => string | null;
  // p387 Phase 2 (section 3)
  /** Loads imports not loaded yet (a clip set's edit naming another library's clips), after the
   * loads running. Throws why one doesn't load.
   * @returns whether the model shown before is still the one shown */
  loadImportsAsync: (importIds: readonly string[]) => Promise<boolean>;
  /** Holds an item at a bone of the shown model in the place of the one there, its import loaded
   * first; null for none. The item held already goes to its new bone as it is. A later item or
   * model wins; it goes with its model.
   * @returns whether this call's item shows */
  showItemAsync: (item: PreviewItem | null) => Promise<boolean>;
  getShownModel: () => ShownModel | null;
  /** The shown model's instance: its rig and its pose, null without one. */
  getInstance: () => AnimationData | null;
  /** Whether its world is still there: a scene load deletes every world but the default one, so one
   * loaded while the view is active (app code, HMR) ends the preview. Make another then. */
  isAlive: () => boolean;
  /** Poses the model, the world's animation clock `delta` seconds on. */
  update: (delta: number) => void;
  /** Deletes the world, and releases what the preview loaded once nothing of it is loading. */
  dispose: () => void;
};

/** The loads of every preview, one after another (see the file comment) */
let loadQueue: Promise<unknown> = Promise.resolve();

const enqueue = <T>(load: () => Promise<T>): Promise<T> => {
  const run = loadQueue.then(load);
  loadQueue = run.catch(() => undefined);
  return run;
};

/** A neutral material, in the caller's owner scope (a cache hit after the first) */
const getNeutralMaterial = (hasVertexColors: boolean) =>
  createMaterial({
    id: hasVertexColors ? NEUTRAL_VERTEX_COLORS_ID : NEUTRAL_MATERIAL_ID,
    type: 'STANDARD',
    params: hasVertexColors
      ? { vertexColors: true, roughness: 0.75 }
      : { color: NEUTRAL_COLOR, roughness: 0.75 },
  });

/** The material a model names, with the textures the data declares for it (an import's own are
 * registered by the import) */
const getAssetLists = ({ importParams, material }: PreviewModel): SceneAssetLists =>
  ({
    importedAssets: [importParams],
    ...(material
      ? {
          materials: [material],
          textures: getMaterialTextureIds(material)
            .map(findTextureDeclaration)
            .filter((declaration) => declaration !== undefined),
        }
      : {}),
  }) as SceneAssetLists;

/**
 * A model's box at rest, in its root's space: a skinned mesh's vertices skinned by the rest pose (a
 * quantized geometry's own box is in another space), a plain piece's box where it stands; without
 * meshes, its bones'.
 */
const getRestBox = (importId: string, root: THREE.Object3D) => {
  const box = new THREE.Box3();
  const manifest = getImportedAsset(importId);
  const animation = getImportedAnimation(importId);
  if (!manifest) return box;
  const skinByGeometry = new Map<THREE.BufferGeometry, THREE.Box3>();
  if (animation) {
    for (const skin of animation.skins) {
      for (const index of skin.primitives) {
        const geometry = getGeometry(manifest.geometries[index].geometryId);
        if (geometry)
          skinByGeometry.set(geometry, getSkinnedRestBox(geometry, animation.rig, skin));
      }
    }
  }
  for (const child of root.children) {
    const { geometry } = child as THREE.Mesh;
    if (!geometry) continue;
    const skinned = skinByGeometry.get(geometry);
    if (skinned) {
      box.union(skinned);
      continue;
    }
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    child.updateMatrix();
    box.union(geometry.boundingBox!.clone().applyMatrix4(child.matrix));
  }
  if (animation && box.isEmpty()) {
    const { parents, restTRS } = animation.rig;
    const matrices = new Float32Array(parents.length * 16);
    computeRigWorldMatrices(parents, restTRS, matrices);
    const joint = new THREE.Vector3();
    parents.forEach((_, i) => box.expandByPoint(joint.fromArray(matrices, i * 16 + 12)));
  }
  return box;
};

// p383 V12
/** Makes a spawn without meshes (a clip library's) an animated instance: a spawn makes one for its
 * skinned meshes and its moving pieces only. */
const addSkeletonInstanceAsync = async (
  importId: string,
  rootEntityId: number,
  world: ECSWorld
) => {
  const manifest = getImportedAsset(importId);
  const animation = getImportedAnimation(importId);
  const spawner = await getImportAnimation()?.loadSpawnInstanceAsync();
  // Deleted meanwhile with its world
  if (!manifest || !animation || !world.isAlive(rootEntityId)) return;
  const parts = { meshes: [], pieces: [] };
  spawner?.spawnInstance({ importId, animation, rootEntityId, ...parts, manifest, world });
};

/**
 * Creates the editor's preview (see the file comment). One at a time: its world's id is fixed.
 */
export const createAnimationPreview = (opts: AnimationPreviewOpts): AnimationPreview => {
  const owner = getViewOwnerKey(opts.viewId);
  const world = new ECSWorld({
    id: ANIMATION_EDITOR_WORLD_ID,
    name: 'Animation editor',
    applyGlobalPlugins: false,
    maxEntities: MAX_ENTITIES,
  });
  const clock = getAnimationClock(world);
  let isDisposed = false;
  /** The newest model and clip asked for: a load overtaken by one ends without showing anything */
  let modelToken = 0;
  let clipToken = 0;
  let secondToken = 0;
  let itemToken = 0;
  let shown: ShownModel | null = null;
  let shownClip: AnimationClipRef | null = null;
  let secondClip: AnimationClipRef | null = null;
  /** The item at a bone: what it is (an import's id, null for the test box) and its root */
  let shownItem: { importId: string | null; entityId: number } | null = null;
  let boxMesh: THREE.Mesh | null = null;
  /** The running graph's `onEnd` */
  let onGraphEnd: (() => void) | undefined;
  /** The geometries and materials held for the visit, each by one ref of the preview's */
  const heldGeometries = new Set<string>();
  const heldMaterials = new Set<string>();

  const holdGeometry = (id: string) => {
    if (heldGeometries.has(id) || !getGeometry(id)) return;
    heldGeometries.add(id);
    incGeometryRef(id);
  };

  const holdMaterial = (id: string) => {
    if (heldMaterials.has(id) || !getMaterial(id)) return;
    heldMaterials.add(id);
    incMaterialRef(id);
  };

  /** Lets go of what the preview held, none of it freed here: the owner's release frees what
   * nobody else holds */
  const releaseAssets = () => {
    for (const id of heldGeometries) dropGeometryRef(id);
    for (const id of heldMaterials) dropMaterialRef(id);
    heldGeometries.clear();
    heldMaterials.clear();
    releaseOwnerKeyAssets(owner);
  };

  const endGraph = () => {
    const onEnd = onGraphEnd;
    onGraphEnd = undefined;
    onEnd?.();
  };

  const deleteItem = () => {
    if (shownItem) world.deleteEntity(shownItem.entityId);
    shownItem = null;
  };

  const deleteShown = () => {
    endGraph();
    deleteItem();
    if (shown) world.deleteEntity(shown.entityId);
    shown = shownClip = secondClip = null;
  };

  const getInstance = () =>
    (shown && world.getComponent(shown.entityId, ComponentType.ANIMATION)) ?? null;

  /** Loads an import when it isn't loaded */
  const loadImportAsync = async (importId: string) => {
    if (getImportedAsset(importId)) return;
    const importParams = opts.getImportParams(importId);
    if (!importParams) throw new Error(`No import "${importId}" in the project's data.`);
    await loadSceneAssetsAsync({ importedAssets: [importParams] } as SceneAssetLists, owner);
  };

  /** Loads a clip's library when it isn't loaded */
  const loadLibraryAsync = async (clip: AnimationClipRef) => {
    if (typeof clip !== 'string') await loadImportAsync(clip.importId);
  };

  /** Hands the model back to the clip player, at rest until a clip plays: the graph's mount and
   * drift go with it */
  const clearGraph = () => {
    const data = getInstance();
    if (!data?.graph) return;
    endGraph();
    data.graph = null;
    data.player.dirty = true;
    if (!data.presentation) return;
    const { values } = data.presentation;
    values.fill(0);
    values[PRESENTATION.SCALE] = values[PRESENTATION.TILT_W] = 1;
    data.presentation.dirty = true;
  };

  const isSameClip = (a: AnimationClipRef, b: AnimationClipRef) =>
    typeof a === 'string' || typeof b === 'string'
      ? a === b
      : a.importId === b.importId && a.name === b.name;

  /** Spawns a loaded import, outside every scene
   * @returns its root's entity */
  const spawnImportAsync = async (
    { importParams, material }: PreviewModel,
    appId: string,
    name?: string
  ) => {
    const importId = importParams.id;
    const geometryIds = (getImportedAsset(importId)?.geometries ?? []).map((g) => g.geometryId);
    const meshProps: Record<string, { mat: THREE.Material }> = {};
    // In the owner's scope: the spawn claims the import, and a neutral material is the view's
    const { groupEntityId } = await runInAssetOwnerScope(owner, () => {
      for (const id of material ? [] : geometryIds) {
        meshProps[id] = {
          mat: getNeutralMaterial(Boolean(getGeometry(id)?.hasAttribute('color'))),
        };
      }
      geometryIds.forEach(holdGeometry);
      for (const id of [material?.id, NEUTRAL_MATERIAL_ID, NEUTRAL_VERTEX_COLORS_ID]) {
        if (id) holdMaterial(id);
      }
      return spawnImportedAsset(importId, {
        ...(material ? { material: material.id } : {}),
        meshProps,
        castShadow: true,
        receiveShadow: true,
        // No bodies, GPU instances or merges: they'd be the scene's
        group: true,
        entityOpts: { appId, doNotAddToScene: true, ...(name && { debugData: { name } }) },
        world,
      });
    });
    return { groupEntityId, hasMeshes: geometryIds.length > 0 };
  };

  const spawnModelAsync = async (model: PreviewModel, token: number) => {
    const importId = model.importParams.id;
    // Unique: the model shown stays until this one is there
    const { groupEntityId, hasMeshes } = await spawnImportAsync(model, `${importId}@${token}`);
    if (groupEntityId !== undefined && !hasMeshes) {
      await addSkeletonInstanceAsync(importId, groupEntityId, world);
    }
    const root =
      groupEntityId !== undefined
        ? world.getComponent(groupEntityId, ComponentType.OBJECT3D)?.value
        : undefined;
    if (groupEntityId === undefined || !root) return null;
    // Overtaken while its code loaded: a disposed preview's world still takes entities, so what was
    // made has to go either way
    if (token !== modelToken) {
      world.deleteEntity(groupEntityId);
      return null;
    }
    deleteShown();
    shown = { importId, entityId: groupEntityId, restBox: getRestBox(importId, root) };
    opts.parent.add(root);
    return shown;
  };

  /** Makes the test box: a side of 1, scaled to its size */
  const createBox = (name: string) => {
    boxMesh ??= new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshStandardNodeMaterial({ color: BOX_COLOR, roughness: 0.6 })
    );
    boxMesh.castShadow = boxMesh.receiveShadow = true;
    return createGroupEntity(
      { objects: [boxMesh] },
      { world, doNotAddToScene: true, debugData: { name } }
    );
  };

  /** Makes an item's root, in the place of the item there
   * @returns whether it did: not once the call was overtaken */
  const makeItemAsync = async (item: PreviewItem, isCurrent: () => boolean) => {
    const importId = 'model' in item ? item.model.importParams.id : null;
    if (shownItem?.importId === importId) return true;
    let entityId: number | undefined;
    if ('model' in item) {
      await loadSceneAssetsAsync(getAssetLists(item.model), owner);
      if (!isCurrent()) return false;
      if (!getImportedAsset(importId!)) throw new Error(`The import "${importId}" didn't load.`);
      entityId = (await spawnImportAsync(item.model, `item:${importId}@${itemToken}`, item.name))
        .groupEntityId;
    }
    if (!isCurrent()) {
      if (entityId !== undefined) world.deleteEntity(entityId);
      return false;
    }
    deleteItem();
    entityId ??= 'model' in item ? undefined : createBox(item.name);
    const root =
      entityId === undefined ? null : world.getComponent(entityId, ComponentType.OBJECT3D);
    if (entityId === undefined || !root) return false;
    opts.itemParent.add(root.value);
    shownItem = { importId, entityId };
    return true;
  };

  return {
    world,
    showModelAsync: (model) => {
      const token = ++modelToken;
      clipToken++;
      secondToken++;
      itemToken++;
      if (!model) {
        deleteShown();
        return Promise.resolve(null);
      }
      return enqueue(async () => {
        if (token !== modelToken) return null;
        await loadSceneAssetsAsync(getAssetLists(model), owner);
        if (token !== modelToken) return null;
        if (!getImportedAsset(model.importParams.id)) {
          throw new Error(`The import "${model.importParams.id}" didn't load.`);
        }
        return spawnModelAsync(model, token);
      });
    },
    showClipAsync: (clip, time = 0) => {
      const token = ++clipToken;
      // The crossfade below takes the second clip off
      secondToken++;
      return enqueue(async () => {
        if (token !== clipToken || !shown) return false;
        await loadLibraryAsync(clip);
        if (token !== clipToken || !shown) return false;
        secondClip = null;
        clearGraph();
        // `ONCE`, so its last frame shows (a loop's end is its start), at speed 0: it's held
        const isShown = crossFadeTo(shown.entityId, clip, {
          from: time,
          loop: 'ONCE',
          speed: 0,
          duration: 0,
          world,
        });
        if (isShown) shownClip = clip;
        return isShown;
      });
    },
    setTime: (time) => {
      if (shown && shownClip) setClipTime(shown.entityId, shownClip, time, world);
    },
    showSecondClipAsync: (clip) => {
      const token = ++secondToken;
      return enqueue(async () => {
        if (token !== secondToken || !shown || !shownClip) return false;
        if (clip) await loadLibraryAsync(clip);
        if (token !== secondToken || !shown || !shownClip) return false;
        const { entityId } = shown;
        if (secondClip && !(clip && isSameClip(clip, secondClip))) {
          stopClip(entityId, secondClip, { world });
          secondClip = null;
        }
        // The first at its whole weight again
        setClipWeight(entityId, shownClip, 1, world);
        if (!clip || isSameClip(clip, shownClip)) return false;
        const isShown = playClip(entityId, clip, {
          loop: 'ONCE',
          speed: 0,
          from: 0,
          weight: 0,
          world,
        });
        if (isShown) secondClip = clip;
        return isShown;
      });
    },
    setBlend: (firstTime, secondTime, secondWeight) => {
      if (!shown || !shownClip || !secondClip) return;
      const { entityId } = shown;
      setClipTime(entityId, shownClip, firstTime, world);
      setClipTime(entityId, secondClip, secondTime, world);
      setClipWeight(entityId, shownClip, 1 - secondWeight, world);
      setClipWeight(entityId, secondClip, secondWeight, world);
    },
    showGraphAsync: (graph) => {
      const token = ++clipToken;
      secondToken++;
      return enqueue(async () => {
        if (token !== clipToken || !shown) return false;
        for (const importId of graph?.importIds ?? []) await loadImportAsync(importId);
        const runtime = graph && (await loadAnimGraphRuntimeAsync());
        if (token !== clipToken || !shown) return false;
        const data = getInstance();
        if (!data) throw new Error('The model has no skeleton or node animation.');
        // At rest first: a graph that can't run leaves neither the last one nor a clip behind
        clearGraph();
        data.player.playbacks.length = 0;
        data.player.dirty = true;
        shownClip = secondClip = null;
        if (!runtime) return false;
        const { graph: def, opts: attachOpts } = graph.getAttach();
        const problem = runtime.attach(data, def, { ...attachOpts, entityId: shown.entityId });
        if (problem) throw new Error(problem);
        onGraphEnd = graph.onEnd;
        return true;
      });
    },
    replaceGraph: ({ graph: def, opts }) => {
      const data = getInstance();
      const runtime = getAnimGraphRuntime();
      if (!shown || !data?.graph || !runtime) return 'no graph runs';
      return runtime.attach(data, def, { ...opts, entityId: shown.entityId });
    },
    loadImportsAsync: (importIds) => {
      const before = shown;
      return enqueue(async () => {
        for (const importId of importIds) await loadImportAsync(importId);
        return shown !== null && shown === before;
      });
    },
    showItemAsync: (item) => {
      const token = ++itemToken;
      const isCurrent = () => token === itemToken && shown !== null;
      if (!item) {
        deleteItem();
        return Promise.resolve(false);
      }
      return enqueue(async () => {
        if (!isCurrent() || !(await makeItemAsync(item, isCurrent))) return false;
        if ('boxSize' in item) boxMesh?.scale.setScalar(item.boxSize);
        const { bone, offset } = item;
        const { entityId } = shownItem!;
        if (attachToBone(entityId, { instance: shown!.entityId, bone, offset, world })) return true;
        deleteItem();
        throw new Error(`The model has no bone "${bone}".`);
      });
    },
    getShownModel: () => shown,
    getInstance,
    isAlive: () => !isDisposed && ECSWorld.getWorld(ANIMATION_EDITOR_WORLD_ID) === world,
    update: (delta) => {
      if (!shown) return;
      clock.delta = delta;
      clock.time += delta;
      runWithAnimationEventSink(opts.sink, evaluate);
      // The world runs no systems
      boneSocketSystem(world);
      // The scene's figures (`AnimationStats.ts`) count its own instances only
      resetAnimationFrameCounts();
    },
    dispose: () => {
      if (isDisposed) return;
      isDisposed = true;
      modelToken++;
      clipToken++;
      secondToken++;
      itemToken++;
      deleteShown();
      boxMesh?.geometry.dispose();
      (boxMesh?.material as THREE.Material | undefined)?.dispose();
      deleteECSWorld(world.id);
      // After the loads already running, before those of the view's next visit
      void enqueue(async () => releaseAssets());
    },
  };

  // Hoisted: made once, not a closure a frame
  function evaluate() {
    getAnimationRuntime()?.evaluate(world, getAnimationInstances(world));
  }
};
