import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import { getECSWorld } from '../../kernel/ecs/ECS';
import type { EngineFeature } from '../../kernel/init/Features';
import type { ImportExtension } from '../../kernel/assets/import/ImportExtensions';
import type { FixedStepDriver } from '../../kernel/loop/MainLoop';
import { setMeshPhysicsHandler } from '../../kernel/mesh/Mesh';
import {
  setPresentationClockSource,
  setPresentationStepSource,
} from '../../kernel/loop/PresentationClock';
import { setSimulationStepSource } from '../../kernel/loop/SimulationStep';
import { spawnMeshPhysics } from './MeshPhysics';
import { readPhysicsPresentationAdvance, readPhysicsShownStep } from './PhysicsInterpolation';
import { flushPhysicsEvents } from './PhysicsMessaging';
import { resetPhysicsRayStats } from './PhysicsQueryStats';
import { getPhysicsState } from './PhysicsState';
import {
  getPhysicsSubStepIndex,
  holdPhysicsStepping,
  latchPhysicsSnapshot,
  releasePhysicsStepping,
  stepPhysics,
} from './PhysicsStepping';
import {
  createPhysicsAPIDebugGUI,
  createPhysicsWorld,
  initPhysics,
  onPhysicsRestore,
  registerPhysicsAPIDebugGUI,
  resetPhysicsWorld,
  stopPhysics,
} from './PhysicsWorld';
import {
  deleteAllPhysicsEntities,
  installPhysicsEntities,
  reconcilePhysicsEntitiesAfterRestore,
  registerPhysicsDeterminismProbe,
  registerPhysicsWireframeDebugAsync,
  settlePendingPhysicsEntities,
} from './PhysicsEntity';
import {
  applySceneWorldBounds,
  installPhysicsWorldBounds,
  registerSceneJsonWorldBounds,
} from './PhysicsWorldBounds';
import type { SceneData } from '../../kernel/scene/Scene';
import type { SceneHooks } from '../../kernel/scene/SceneHooks';
import { existsOrThrow } from '../../utils/Assert';
import { lerror } from '../../utils/Logger';

/**
 * The physics feature: the physics API (Rapier, on the main thread or in a worker, as
 * `AppConfig.physics` says) and physics entities. The simulation tiers and their distance policy
 * are a feature of their own, `physicsTiers()`, listed right after it.
 * It drives the main loop's fixed steps and takes part in every scene load (stepping is held until
 * the next scene's bodies exist, on a fresh world). With `physics.enabled` false it's installed
 * but creates no world at boot; without it in `features`, nothing of physics or Rapier loads. A
 * mounted engine's `unmount()` stops it (the worker terminated, the world deleted).
 * @example
 * ```ts
 * import { InitEngine } from 'aekasha';
 * import { physics } from 'aekasha/physics';
 * import { appData } from './generated';
 *
 * InitEngine({ data: appData, features: [physics()], start: async () => {} });
 * ```
 */
export const physics = (): EngineFeature => ({
  id: 'physics',
  install: async (ctx) => {
    installPhysicsEntities(
      ctx,
      existsOrThrow(getECSWorld(), 'Could not find the ECS world in the physics install.')
    );
    installPhysicsWorldBounds(ctx);
    // A mesh's `physics` (p845 D2): its body is started inside createMeshEntity
    setMeshPhysicsHandler(spawnMeshPhysics);
    // What animation's time follows: the render interpolation's clock (p380 D4)
    setPresentationClockSource(readPhysicsPresentationAdvance);
    // What a simulated prop's body-less pieces are posed at, and its step clock (p382 Phase 4)
    setPresentationStepSource(readPhysicsShownStep);
    setSimulationStepSource(getPhysicsSubStepIndex);
    // A snapshot restore's entities (p500 D15): through the hook, as PhysicsEntity.ts imports the
    // facade's modules
    onPhysicsRestore(reconcilePhysicsEntitiesAfterRestore);
    ctx.setFixedStepDriver(physicsFixedStepDriver);
    ctx.addSceneHooks(physicsSceneHooks);
    ctx.registerImportExtension(physicsImportExtension);
    // A mounted engine's unmount: the worker (or the main thread's world) stops with it. Before the
    // init, so an install that fails after starting the worker still stops it
    ctx.onUnmount(stopPhysics);

    await initPhysics(true); // doNotCreateWorld: createPhysicsWorld() below owns that
    // Before the first world: the debugger's saved world settings are what worlds are built from.
    // The flag here too (the loader checks it): a production build then drops the call
    if (IS_DEBUG_ENV) await registerPhysicsAPIDebugGUI();
    if (ctx.config.physics?.enabled) await createPhysicsWorld();

    // Gated like every debug hook (the hooks run only in the debug env): a production build then
    // drops the calls and the debug wrappers they name (verify:baselines fails on an ungated one)
    if (IS_DEBUG_ENV) {
      ctx.onDebug(async () => {
        // After the app's install: the wireframes' system ties with the app's camera rig system
        await registerPhysicsWireframeDebugAsync();
        // Before the first scene load, so `?physicsProbe=N` also catches the first scene enter
        await registerPhysicsDeterminismProbe();
      });
      ctx.onDebugAfterStart(createPhysicsAPIDebugGUI);
    }
  },
});

// p845 D3-D4: a scene's JSON physics objects without a mesh and its joints, lazy chunks
let scenePhysicsBodies: typeof import('./ScenePhysicsBodies') | null = null;
let sceneJoints: typeof import('./ScenePhysicsJoints') | null = null;
/** The loading scene while it has joints for `entered` to make (that hook gets no scene data) */
let jointsScene: SceneData | null = null;

/** Loads the scene's JSON physics spawns when its data has some, so `objectsCreated` makes the
 * bodies synchronously (an `import()` there could resolve after `entered` released stepping), and
 * `entered` the joints. */
const loadScenePhysicsObjectsAsync = async (sceneData: SceneData) => {
  if (sceneData.physicsBodies?.length && !scenePhysicsBodies) {
    scenePhysicsBodies = await import('./ScenePhysicsBodies');
  }
  if (sceneData.joints?.length && !sceneData.streaming && !sceneJoints) {
    sceneJoints = await import('./ScenePhysicsJoints');
  }
};

/** Keeps the scene for `entered` when it has joints; a streaming scene's are refused (the gather
 * refuses them too): a joint between two cells would outlive the first one unloaded. */
const keepSceneJoints = (sceneData: SceneData) => {
  if (!sceneData.joints?.length) return;
  if (sceneData.streaming) {
    lerror(
      `The scene "${sceneData.id}"'s joints weren't made: a streaming scene can't have joints in its JSON (a joint between two cells would outlive the first one unloaded).`
    );
    return;
  }
  jointsScene = sceneData;
};

// p101
/**
 * Physics' part of a scene load (the deterministic loads): stepping is held from the start of
 * the load until every body of the next scene exists, which starts on a fresh world with the
 * scene's world bounds (its JSON's, kept when the scenes are registered, or its code's), its
 * JSON's bodies without a mesh (`physicsBodies`) are made after its JSON meshes, and its JSON's
 * `joints` once every body exists, before the release.
 * @internal
 */
export const physicsSceneHooks: SceneHooks = {
  // A scene's JSON world bounds become its own (p102 Phase 4), applied to each of its worlds in
  // `beforeAssets`; its code's setSceneWorldBounds replaces them
  sceneRegistered: registerSceneJsonWorldBounds,
  // No stepping until the whole next scene exists (released in `entered`), so a scene's physics
  // never depends on how long its assets took to load
  loadStart: holdPhysicsStepping,
  // The previous scene's physics entities (its characters' and its tier policies went first, in
  // their features' exit hooks: reverse install order)
  exit: () => deleteAllPhysicsEntities(),
  // Every physics entity is gone by now: start the next scene on a fresh world, so a revisit
  // simulates exactly like the first visit (no leftover Rapier internal state). After the
  // cameras: in WORKER_THREAD mode this awaits the worker, and frames keep rendering meanwhile,
  // which needs a camera. Before the assets: imports can spawn bodies. The world bounds go on the
  // new world before any body, so the first step already uses them (p102).
  beforeAssets: async () => {
    await resetPhysicsWorld();
    applySceneWorldBounds();
  },
  // A scene's `physicsBodies` and `joints` (p845 D3-D4): their code, before the scene code runs
  assetsLoaded: loadScenePhysicsObjectsAsync,
  // After the scene's JSON meshes (their `physics` is made inside createMeshEntity): each body's
  // create starts here, so `entered`'s settle waits for it
  objectsCreated: (sceneData) => {
    if (sceneData.physicsBodies?.length) scenePhysicsBodies?.spawnScenePhysicsBodies(sceneData);
    keepSceneJoints(sceneData);
  },
  entered: async () => {
    resetPhysicsRayStats();
    // Includes creates the scene code didn't await (and the prev scene's deletes, in
    // WORKER_THREAD mode), so every body starts stepping on the same step
    await settlePendingPhysicsEntities();
    // The JSON's joints need their bodies' ids, so they're made between the settle and the
    // release (p845 D4). Their setters are one-way commands, in order before the first step
    const scene = jointsScene;
    jointsScene = null;
    if (scene) await sceneJoints?.createSceneJointsAsync(scene);
    releasePhysicsStepping();
  },
  // A failed load must not leave physics held (a no-op if it was already released), nor its
  // joints for the next load
  loadSettled: () => {
    jointsScene = null;
    releasePhysicsStepping();
  },
};

/**
 * Physics' part of the imports: `spawnImportedAsset` spawns the bodies and colliders the nodes'
 * custom props describe. Its code (and the collider derivation) loads on the first spawn with
 * physics nodes, so an app that never spawns one doesn't download it.
 * @internal
 */
export const physicsImportExtension: ImportExtension = {
  id: 'physics',
  spawnPhysics: async (spawn) =>
    (await import('./import/ImportPhysics')).spawnImportedPhysics(spawn),
};

/**
 * Physics as the loop's fixed-step driver: the transform snapshot latch, the fixed-timestep
 * accumulator (`stepPhysics`) and the collision events.
 * @internal
 */
export const physicsFixedStepDriver: FixedStepDriver = {
  latch: latchPhysicsSnapshot,
  step: (loopState, onBeforeStep) => {
    stepPhysics(loopState, onBeforeStep);
  },
  flushEvents: flushPhysicsEvents,
  isStepping: () => {
    const physicsState = getPhysicsState();
    return physicsState.enabled && physicsState.worldStepEnabled;
  },
};
