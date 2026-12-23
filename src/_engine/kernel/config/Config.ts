import type {
  PhysicsBackgroundBehavior,
  PhysicsEngine,
  PhysicsInterpolationMode,
  PhysicsWorkerTarget,
} from '../../features/physics/types/PhysicsConfigTypes';
import type { WorldBoundsDef } from '../../features/physics/types/PhysicsWorldBoundsTypes';
import type { AnimationLodDef } from '../../features/animation/AnimationTypes';
import type { AssetsWorkerTarget } from '../assets/AssetsAPITypes';
import type { DeviceCapabilitiesConfig } from '../deviceCapabilities/DeviceCapabilitiesTypes';
import type { ECSStorageMode } from '../ecs/ECSComponentStorage';
import { lsGetItem } from '../../utils/LocalAndSessionStorage';
import type {
  DebugKeyBindingConfig,
  DebugKeyBindingsConfig,
} from '../../debug/DefaultDebugKeyBindings';
import type { DevFilesEditorMode, DevFilesEditorPreset } from '../../debug/DevFilesProtocol';
import type { DefaultBrowserBehaviorConfig } from '../input/BrowserBehaviorConfig';

/** LS key for debug-only boot-time physics overrides (workerTarget/useSAB/maxBodies/stepStatsEnabled). Written by the Physics API debug tab, read once in loadConfig(). */
export const DEBUG_PHYSICS_API_BOOT_LS_KEY = 'AEK_debugPhysicsApiBoot';

/** LS key for debug-only boot-time assets overrides (workerTarget + per-kind overrides). Written by the Assets debug tab, read once in loadConfig(). */
export const DEBUG_ASSETS_BOOT_LS_KEY = 'AEK_debugAssetsBoot';

/** Engine default debug drawer tab order (tab ids, see `AppConfig.debugDrawer.tabOrder`). */
export const DEFAULT_DEBUG_DRAWER_TAB_ORDER = [
  'statsControls',
  'loopControls',
  'skyBoxControls',
  'surfaceConditionsControls',
  'fogControls',
  'debugToolsControls',
  'physicsApiControls',
  'rendererControls',
  'assetsControls',
  'postFxControls',
  'rayCastControls',
  'lightsControls',
  'camerasControls',
  'charactersControls',
  'animationControls',
  'ecsControls',
  'eventsControls',
  'spatialGridControls',
  'lodControls',
  'streamingControls',
  'mergingControls',
  'textControls',
  'decalsControls',
  'deviceCapabilitiesControls',
];

/**
 * The environments `VITE_APP_ENV` names. `development` and `test` read the URL's debug params;
 * anything else is `production` (`unitTest` is the unit tests').
 */
export type Environments = 'development' | 'test' | 'unitTest' | 'production';

/**
 * Wireframe colors keyed by collider state, as 24-bit hex numbers (0xrrggbb) — the same
 * form Tweakpane's `view: 'color'` bindings and THREE.Color.setHex() use.
 *
 * At draw time exactly one state wins per collider, resolved highest-priority-first in
 * the order listed here: a disabled sensor reads as disabled, a sleeping sensor reads as
 * a sensor, and `awake` is the fallback when nothing else applies.
 */
export type PhysicsWireframeColors = {
  // p352
  /** The body's physics simulation tier is `DISABLED`: the reason it's disabled. */
  tierDisabled?: number;
  // p352
  /** The body's physics simulation tier is `STATIC`: a dynamic body frozen as `FIXED`,
   * told apart from a body created fixed. */
  tierStatic?: number;
  /** The collider, or its owning rigid body, is disabled. */
  disabled?: number;
  /** The collider is a sensor (reports overlaps, generates no contact response). */
  sensor?: number;
  /** The owning rigid body is asleep. */
  sleeping?: number;
  /** The owning rigid body is kinematic: driven programmatically, never sleeps, and
   * unaffected by forces. Bucketed alongside real dynamic bodies by createPhysicsEntity
   * (features/physics/PhysicsEntity.ts), so it needs its own color to stay tellable apart. */
  kinematic?: number;
  /** The body is fixed (the BODY_STATIC bucket). Deliberately distinct from `disabled`
   * so a static collider doesn't read as something being wrong. */
  fixed?: number;
  /** The fallback: dynamic, enabled, awake, not a sensor. */
  awake?: number;
};

/** `AppConfig.debugPhysicsWireframe`: the debug collider wireframes' look. */
export type DebugPhysicsWireframeConfig = {
  /** Colours by collider state ({@link PhysicsWireframeColors}); a missing one takes the engine's. */
  colors?: PhysicsWireframeColors;
  /** Wireframe line width in pixels. Values above 1 only have a visible effect where the
   * fat-line path is available. */
  lineThickness?: number;
};

/**
 * The app's configuration, `InitEngine`'s `config` (the template keeps it in `src/CONFIG.ts`).
 * Every key is optional: a missing one takes the default of the module that reads it (named on
 * each key). Env vars override some keys (`VITE_PHYS_*`, `VITE_ASSETS_*`, `VITE_ECS_*`), and in
 * the debug env the Physics API and Assets tabs' boot overrides do too.
 * @example
 * ```ts
 * import type { AppConfig } from 'aekasha';
 *
 * const config: AppConfig = {
 *   physics: { enabled: true, gravity: { x: 0, y: -9.81, z: 0 } },
 *   lod: { fadeSeconds: 0.4 },
 * };
 * export default config;
 * ```
 */
export type AppConfig = {
  /** Debug-only key bindings: overrides of the engine's default debug keys (same id, in every
   * view's list that has it) and/or extra app debug keys (every view). See
   * {@link DebugKeyBindingConfig}.
   * @deprecated Use `debugKeyBindings`, a list per view. Removed in engine 7.0.0. */
  debugKeys?: DebugKeyBindingConfig[];
  // p770 D9
  /** The engine's debug key lists: one per view (the Runtime view, the material editor, any view
   * by id; only the active view's keys run) and one for production test mode, each changed by key
   * id or replaced (`replaceDefaults`). Applied after `debugKeys`. See
   * {@link DebugKeyBindingsConfig}. Default: the engine's keys. */
  debugKeyBindings?: DebugKeyBindingsConfig;
  // p770 D2
  /** Which of the browser's own key and mouse behaviours the app keeps, per mode (production,
   * prod test, debug): F5's reload, Ctrl+wheel's page zoom, the canvas's context menu, … By
   * behaviour id: `true` (or left out) keeps it, `false` makes the engine prevent it. See
   * {@link DefaultBrowserBehaviorConfig}. Default: the browser keeps every one. */
  defaultBrowserBehavior?: DefaultBrowserBehaviorConfig;
  // p770 D4
  /** The keys a page can only take with the Keyboard Lock API (the tab and window keys, Escape's
   * fullscreen exit): locks the ones `defaultBrowserBehavior` prevents while the page is
   * fullscreen, in Chromium (elsewhere nothing). A locked Escape leaves fullscreen when it's held.
   * Default false. */
  browserKeyboardLock?: boolean;
  // p770 D13
  /** Puts the engine fullscreen on the first click or key press after the page loads (a page
   * can't go fullscreen on its own: browsers allow it only from an input). `true` in every mode,
   * or per mode, where a mode left out stays windowed (unlike `defaultBrowserBehavior`'s object
   * form): `{ prod: true }` only in production. Default false. */
  fullscreenOnFirstInput?: boolean | { prod?: boolean; prodTest?: boolean; debug?: boolean };
  /** The physics world (`aekasha/physics`' `physics()` feature reads it at its install). */
  physics?: {
    /** Create the physics world at boot. `VITE_PHYS_ENABLED` overrides it. Default false. */
    enabled?: boolean;
    /** The physics backend. Only `'RAPIER'` exists. Default `'RAPIER'`. */
    physicsEngine?: PhysicsEngine;
    /** Where the simulation runs: `'WORKER_THREAD'` (transforms come back through a shared buffer
     * or one message per frame) or `'MAIN_THREAD'` (deterministic characters, synchronous
     * casts). Default `'WORKER_THREAD'`. */
    workerTarget?: PhysicsWorkerTarget;
    /** Step the world at all (false: bodies exist but nothing moves). Default true. */
    worldStepEnabled?: boolean;
    /** Rapier's debug render lines. Default false. */
    visualizerEnabled?: boolean;
    /** Gravity in m/s². `VITE_PHYS_GRAVITY` (`'x,y,z'`) overrides it. Default `{ x: 0, y: -9.81,
     * z: 0 }`. */
    gravity?: { x: number; y: number; z: number };
    /** Fixed steps per second. `VITE_PHYS_TIMESTEP` overrides it. Default 60. */
    timestep?: number;
    /** What the simulation does while the page is hidden (`'PAUSE'` pauses the master loop with
     * it). Default `'PAUSE'`. */
    backgroundBehavior?: PhysicsBackgroundBehavior;
    /** Minimum delta time (seconds) substituted for the real elapsed time when
     * backgroundBehavior is 'KEEP_RUNNING_USE_MIN_DELTA' and the window is hidden.
     * 0 = not in use. Default 1/30. */
    minDeltaTime?: number;
    /** Upper bound (seconds) on how much elapsed time a single frame may feed into the
     * fixed-timestep accumulator, guarding against a huge delta after a stall or a
     * throttled background tab. 0 = not in use. Default 1/10. */
    maxDeltaTime?: number;
    /** Maximum fixed-timestep sub-steps stepPhysics() may run in a single frame; once hit,
     * any remaining accumulated time is dropped (not deferred) to prevent an ever-growing
     * backlog under sustained slowdowns. 0 = not in use. Default 60. */
    maxSubSteps?: number;
    /** Rapier's solver iterations per step (more: stiffer stacks and joints, slower). Default 10. */
    solverIterations?: number;
    /** Rapier's internal PGS iterations per solver iteration. Default 1. */
    internalPgsIterations?: number;
    /** How many times continuous collision detection (a body's `ccdEnabled`) continues a fast
     * body's path after a hit in one step: smoother paths at a cost; 0 turns CCD off. Default 1
     * (Rapier's). */
    maxCcdSubsteps?: number;
    /** Render-time smoothing on top of the discrete physics-step pose. Default 'NONE'
     * (unchanged behavior). See PhysicsState.interpolationMode for the mode semantics. */
    interpolationMode?: PhysicsInterpolationMode;
    /** Intent to use SharedArrayBuffer for the worker-thread hot-path transform buffer.
     * Default true. Actual capability (cross-origin isolation) is resolved at runtime;
     * unavailable environments automatically fall back to a batched-message transport.
     */
    useSAB?: boolean;
    /** Fixed capacity for the worker-thread hot-path transform buffer. Default 2048. */
    maxBodies?: number;
    /** Measure how long the physics engine spends stepping the world each frame (and, in
     * WORKER_THREAD mode, the messaging overhead around it) and feed it to the debug "PHY"
     * panel. Opt-in and default false so the measurement itself costs nothing unless asked
     * for. The initial value: setPhysicsStepStatsEnabled() switches the measurement at runtime
     * (the profiler does while it shows it), but the PHY panel exists only when this is on. */
    stepStatsEnabled?: boolean;
    /** The world bounds of every scene that doesn't set its own (`setSceneWorldBounds`): a
     * dynamic body whose translation leaves the box is taken out of the simulation on that fixed
     * step and its entity deleted. A missing side is open, so `{ min: { y: -50 } }` is a kill
     * height. Default null (none). */
    worldBounds?: WorldBoundsDef | null;
  };
  /** Where asset files are loaded and decoded.
   * Whatever the target, the public loading API stays the same, and a failed worker request
   * transparently re-runs on the main thread (unless fallbackToMainThread is false). */
  assets?: {
    /** Shared default for all asset kinds. Default 'MAIN_THREAD'. The worker is only started
     * by the first worker-targeted request, never at boot. */
    workerTarget?: AssetsWorkerTarget;
    /** Per-kind overrides; fall back to workerTarget. */
    gltfWorkerTarget?: AssetsWorkerTarget;
    textureWorkerTarget?: AssetsWorkerTarget;
    /** Where LOD chains are generated (generateLodChain, features/lod/LodChains.ts). Default
     * 'WORKER_THREAD', whatever workerTarget is: the main thread runs the simplifier inline, which
     * takes tens of ms for a large mesh. */
    simplifyWorkerTarget?: AssetsWorkerTarget;
    /** Where `mergeGeometryPartsAsync` (kernel/assets/GeometryMerge.ts) and a scene's `MERGED`
     * geometries merge. Default 'WORKER_THREAD', whatever workerTarget is: the merge is pure CPU
     * work, a few ms per 10k vertices. */
    mergeWorkerTarget?: AssetsWorkerTarget;
    /** Max number of requests in flight in the assets worker at once. Default 8. */
    maxConcurrentLoads?: number;
    /** A worker request not answered in this time (ms) falls back to the main thread. Also
     * bounds the worker's start-up handshake. Default 30000. */
    requestTimeoutMs?: number;
    /** Re-run a failed worker request (start-up failure, missing capability, timeout, error
     * reply or crash) on the main thread, warning once per cause. When false, the request
     * fails instead. Default true. */
    fallbackToMainThread?: boolean;
    // p300
    /** Build time only: read by the asset pipeline (gatherAppData, `yarn assets`), never by the
     * runtime, so a change needs a pipeline run. Off passes every asset through as it is
     * (copied, content-hashed, into src/public/aek-assets/). The env var
     * `AEK_ASSETS_OPTIMIZE=false` turns `enabled` off for one run. Asset profiles and rules
     * are in assets.config.json. */
    optimization?: {
      /** Master switch. Default true. */
      enabled?: boolean;
      /** KTX2 texture encoding (standalone textures and a GLB's own). Default true. */
      textures?: boolean;
      /** GLB geometry: meshopt / Draco, quantization, simplification. Default true. */
      meshes?: boolean;
    };
  };
  // p348
  /** LOD selection (`lod()`: features/lod/LodSystem.ts). */
  lod?: {
    /** Global LOD bias: multiplies every entity's screen size, >1 keeps detail longer. The
     * initial value: setLodBias() changes it at runtime. Default 1. */
    bias?: number;
    /** How many LOD entities the selection reconsiders per frame and world, round-robin. Entities
     * that come into view or just got their LOD are selected at once, past the cap. The initial
     * value: setLodMaxSelectionsPerFrame() changes it at runtime. Default Infinity (no cap). */
    maxSelectionsPerFrame?: number;
    /** How long a LOD change (or hiding and showing) cross-fades, in seconds, unless the LOD's
     * own `fadeSeconds` says otherwise; 0 switches at once. The initial value:
     * setLodFadeSeconds() changes it at runtime. Default 0.25. */
    fadeSeconds?: number;
    /** Where the LOD tab's impostor Export writes a new impostor's files (its `*.impostor.json`,
     * `*.textureAtlas.json` and atlas PNGs), repo-relative: a dev files root (`src/app/`,
     * `src/toolkit/` or `src/public/`). A re-export writes where the impostor's files already are.
     * Default `src/app/impostors`. */
    impostorExportDir?: string;
  };
  // p388 D12
  /** Animation (`animation()`: features/animation/). */
  animation?: {
    /** The animation LOD of every animated instance that has none of its own (`setAnimationLod`,
     * a character asset's `animation.lod`): how often each is evaluated by its screen size, and
     * off screen. `ANIMATION_LOD_PRESET` is the engine's. Read at the first instance's
     * evaluation. Default none: every instance every frame. */
    lod?: AnimationLodDef | null;
  };
  // p353
  /** World streaming's budgets (`streaming()`: features/streaming/).
   * A scene's cells and rings are its own (`streaming` in its JSON, or setSceneStreamingSettings()). */
  streaming?: {
    /** How often the cells' states are decided from the focus, in frames. Default 10. */
    updateIntervalFrames?: number;
    /** The most cells loading at once. Default 2. */
    maxConcurrentLoads?: number;
    /** The milliseconds per frame cell content may take to load, and again to unload, checked
     * before each content unit: a frame always runs at least one unit of each, and a unit started
     * under the budget runs to its end, so a frame can go over by one unit. Default 2. */
    maxCreateMsPerFrame?: number;
    /** The milliseconds per frame a streamed cell's texture uploads may take while it's primed,
     * across the cells: uploads run one after another while the frame is under it, and an
     * uncompressed texture over 1024² gets a frame of its own. Default 2. */
    maxPrimeMsPerFrame?: number;
    /** How many materials no streamed cell showed before may first draw in one frame, across the
     * cells: a primed new shader still costs WebGL2 ~10 ms of GPU work on its first draw. Default
     * by the backend: 1 on WebGL2, 8 on WebGPU. */
    maxNewStructuresPerFrame?: number;
    /** How many of a streamed cell's objects may first draw in one frame once it's primed,
     * across the cells (a cell may show over a few frames, invisible until its fade in starts):
     * WebGL2's first draw of an object costs GPU time even for a known shader. Default by the
     * backend: 16 on WebGL2, not paced on WebGPU. */
    maxShownObjectsPerFrame?: number;
  };
  /** The default ECS world's storage (read when it's created, in the boot). */
  ecs?: {
    /** Build-time-selectable ECS component storage backend. Default 'MAP'. */
    storageMode?: ECSStorageMode;
    /** Fixed capacity for TYPED_ARRAY storage. Default 100_000, only relevant when storageMode is 'TYPED_ARRAY'. */
    maxEntities?: number;
  };
  /** Per-state colors and line thickness for the per-entity physics collider wireframes
   * (features/physics/debug/_dbg__PhysicsDebugDraw.ts). Debug-only: nothing reads this
   * unless a wireframe is actually switched on, which can only happen in a debug or
   * prod-test environment. Every field is optional and falls back to the engine defaults
   * in that module, so partial overrides are fine. */
  debugPhysicsWireframe?: DebugPhysicsWireframeConfig;
  /** Default params for the debug (orbit) camera, used the first time a scene is
   * visited (before any per-scene LS override exists at `AEK_debugCams`). */
  debugCamera?: {
    position?: { x: number; y: number; z: number };
    target?: { x: number; y: number; z: number };
    fov?: number;
    near?: number;
    far?: number;
    zoom?: number;
  };
  // p070
  /** PostFX engine-level defaults. Per-scene and per-pass state lives
   * in the scene / `*.postFx.json` files, not here. */
  postFx?: {
    /** Global master switch: when false, no scene's PostFX chain is ever rendered. A scene
     * still has to declare PostFX passes for anything to happen. Default true. */
    enabled?: boolean;
    /** Start the debug-only per-PostFX pass performance measuring at boot. The PostFX tab and
     * the profiler switch it on and off live too. Default false. */
    measureEnabled?: boolean;
  };
  /** The device capability check (`runDeviceCapabilityCheckAsync`,
   * `kernel/deviceCapabilities/`): whether the boot runs it, its stored result and the targets it
   * rates the device against ({@link DeviceCapabilitiesConfig}). */
  deviceCapabilities?: DeviceCapabilitiesConfig;
  /** Debug drawer settings (debug-only, see `debug/DebuggerGUI.ts`). */
  debugDrawer?: {
    /** Tab ids in menu order. Replaces the engine default (`DEFAULT_DEBUG_DRAWER_TAB_ORDER`)
     * whole, it is not merged. Tabs not listed go last, in registration order. A tab's own
     * `orderNr` overrides its place on this 0-based scale (eg. 1.5 = between the 2nd and 3rd tab). */
    tabOrder?: string[];
    // p806 D8
    /** The debugger's theme: `'dark'` (the default) or `'light'` forces it on the
     * drawer, the on-screen tools and the debug windows, `'app'` follows the app's UI (its forced
     * theme, else the system's). The Debug tools tab's "Debugger theme" overrides it per browser,
     * once changed there. */
    theme?: 'dark' | 'light' | 'app';
  };
  /** Debugger undo/redo history (debug-only, see `debug/UndoRedo.ts`). */
  undoRedo?: {
    /** Max number of history entries kept per scene bucket. Default 50. */
    historySize?: number;
  };
  /** The dev file server's writes from debug tools (debug env with `yarn dev` only, see
   * `debug/DevFiles.ts`). */
  devFiles?: {
    /** How many `__saveData` entries a save keeps per scene in an asset JSON, the new one
     * included (older ones are dropped): -1 = all, 0 = saving into `__saveData` is off. The
     * Debug tools tab's "File server" folder overrides it per browser. Always 0 outside the debug
     * env. Default 20. */
    saveHistorySize?: number;
    /** After a write from the page, a debug toast tells how the gather it set off went (after
     * the reload). The "File server" folder overrides it per browser. Default true. */
    gatherToasts?: boolean;
    /** Every dev files write is shown first (a dry run's files, created / updated / unchanged)
     * and lands only on Confirm. The "File server" folder overrides it per browser. Default
     * false. */
    confirmWrites?: boolean;
    /** The project's default of how a repo file opens in the developer's editor (the debugger's
     * file links, the Hub's source links): the mode and the editor preset, under each
     * developer's own setting (the gitignored `aekasha.local.json`, which the Debug tools tab's
     * Editor folder writes). Never a command: that runs on the developer's machine, so it's set
     * by hand in their file. The dev server reads it from `src/CONFIG.ts`. Default `AUTO`. */
    editor?: { mode?: DevFilesEditorMode; preset?: DevFilesEditorPreset };
  };
};

// The environment: production until initEnvironment() reads it (InitEngine's first step)
let curEnvironment: Environments = 'production';
let envVars: { [key: string]: unknown } = {};
let isProdTestQueryParam = false;
let isDebugQueryParam = false;
let startSceneQueryParam: string | null = null;
// The app's configuration as loadConfig made it. No engine defaults here: each module that reads a
// key defaults it (one owner per default, p612 D4), so a default can't disagree with another
let config: AppConfig = {};

/**
 * Takes the app's configuration, then applies the env var and the debug-only LS overrides. The
 * sections those write to (`physics`, `assets`, `ecs`) are copies, so the app's own objects aren't
 * changed. `InitEngine` calls it with its `config`, after {@link initEnvironment}.
 * @param appConfig the app's configuration (`InitEngine`'s `config` option)
 */
export const loadConfig = (appConfig: AppConfig = {}) => {
  const physics = { ...appConfig.physics };
  const assets = { ...appConfig.assets };
  const ecs = { ...appConfig.ecs };
  config = { ...appConfig, physics, assets, ecs };

  // Setup physics ENV configs

  if (typeof envVars.VITE_PHYS_ENABLED === 'string') {
    const physicsEnabled = envVars.VITE_PHYS_ENABLED === 'true';
    physics.enabled = physicsEnabled;
    envVars.VITE_PHYS_ENABLED = physicsEnabled;
  }

  if (typeof envVars.VITE_PHYS_GRAVITY === 'string') {
    const grRaw: (number | string)[] = envVars.VITE_PHYS_GRAVITY.split(',');
    const gr: number[] = [];
    for (let i = 0; i < 3; i++) {
      let num = Number(grRaw[i]);
      if (isNaN(num)) num = 0;
      gr.push(num);
    }
    physics.gravity = { x: gr[0], y: gr[1], z: gr[2] };
    envVars.VITE_PHYS_GRAVITY = physics.gravity;
  }

  if (typeof envVars.VITE_PHYS_USE_SAB === 'string') {
    const useSAB = envVars.VITE_PHYS_USE_SAB === 'true';
    physics.useSAB = useSAB;
    envVars.VITE_PHYS_USE_SAB = useSAB;
  }

  if (typeof envVars.VITE_PHYS_TIMESTEP === 'string') {
    const timestep = Number(envVars.VITE_PHYS_TIMESTEP);
    if (!isNaN(timestep)) {
      physics.timestep = timestep;
      envVars.VITE_PHYS_TIMESTEP = timestep;
    } else {
      envVars.VITE_PHYS_TIMESTEP = undefined;
    }
  }

  // Debug-only boot-time physics overrides (set by the Physics API debug tab, applied on next reload)
  if (IS_DEBUG_ENV) {
    const debugPhysicsBoot = lsGetItem(DEBUG_PHYSICS_API_BOOT_LS_KEY, {}) as {
      workerTarget?: PhysicsWorkerTarget;
      useSAB?: boolean;
      maxBodies?: number;
      stepStatsEnabled?: boolean;
    };
    if (debugPhysicsBoot.workerTarget) {
      physics.workerTarget = debugPhysicsBoot.workerTarget;
    }
    if (typeof debugPhysicsBoot.useSAB === 'boolean') {
      physics.useSAB = debugPhysicsBoot.useSAB;
    }
    if (typeof debugPhysicsBoot.maxBodies === 'number') {
      physics.maxBodies = debugPhysicsBoot.maxBodies;
    }
    if (typeof debugPhysicsBoot.stepStatsEnabled === 'boolean') {
      physics.stepStatsEnabled = debugPhysicsBoot.stepStatsEnabled;
    }
  }

  // Setup assets ENV configs

  const assetsTargetEnvs = [
    ['VITE_ASSETS_WORKER_TARGET', 'workerTarget'],
    ['VITE_ASSETS_GLTF_WORKER_TARGET', 'gltfWorkerTarget'],
    ['VITE_ASSETS_TEXTURE_WORKER_TARGET', 'textureWorkerTarget'],
    ['VITE_ASSETS_SIMPLIFY_WORKER_TARGET', 'simplifyWorkerTarget'],
    ['VITE_ASSETS_MERGE_WORKER_TARGET', 'mergeWorkerTarget'],
  ] as const;
  for (const [envKey, configKey] of assetsTargetEnvs) {
    const target = envVars[envKey];
    if (target === 'MAIN_THREAD' || target === 'WORKER_THREAD') {
      assets[configKey] = target;
    } else if (target !== undefined) {
      envVars[envKey] = undefined;
    }
  }

  const assetsNumberEnvs = [
    ['VITE_ASSETS_MAX_CONCURRENT_LOADS', 'maxConcurrentLoads'],
    ['VITE_ASSETS_REQUEST_TIMEOUT_MS', 'requestTimeoutMs'],
  ] as const;
  for (const [envKey, configKey] of assetsNumberEnvs) {
    if (typeof envVars[envKey] !== 'string') continue;
    const value = Number(envVars[envKey]);
    if (!isNaN(value)) {
      assets[configKey] = value;
      envVars[envKey] = value;
    } else {
      envVars[envKey] = undefined;
    }
  }

  if (typeof envVars.VITE_ASSETS_FALLBACK_TO_MAIN_THREAD === 'string') {
    const fallbackToMainThread = envVars.VITE_ASSETS_FALLBACK_TO_MAIN_THREAD !== 'false';
    assets.fallbackToMainThread = fallbackToMainThread;
    envVars.VITE_ASSETS_FALLBACK_TO_MAIN_THREAD = fallbackToMainThread;
  }

  // Debug-only boot-time assets overrides (set by the Assets debug tab, applied on next reload)
  if (IS_DEBUG_ENV) {
    const debugAssetsBoot = lsGetItem(DEBUG_ASSETS_BOOT_LS_KEY, {}) as {
      workerTarget?: AssetsWorkerTarget;
      gltfWorkerTarget?: AssetsWorkerTarget;
      textureWorkerTarget?: AssetsWorkerTarget;
      simplifyWorkerTarget?: AssetsWorkerTarget;
      mergeWorkerTarget?: AssetsWorkerTarget;
    };
    if (debugAssetsBoot.workerTarget) assets.workerTarget = debugAssetsBoot.workerTarget;
    if (debugAssetsBoot.gltfWorkerTarget) {
      assets.gltfWorkerTarget = debugAssetsBoot.gltfWorkerTarget;
    }
    if (debugAssetsBoot.textureWorkerTarget) {
      assets.textureWorkerTarget = debugAssetsBoot.textureWorkerTarget;
    }
    if (debugAssetsBoot.simplifyWorkerTarget) {
      assets.simplifyWorkerTarget = debugAssetsBoot.simplifyWorkerTarget;
    }
    if (debugAssetsBoot.mergeWorkerTarget) {
      assets.mergeWorkerTarget = debugAssetsBoot.mergeWorkerTarget;
    }
  }

  // Setup ecs ENV configs

  if (typeof envVars.VITE_ECS_STORAGE_MODE === 'string') {
    const storageMode = envVars.VITE_ECS_STORAGE_MODE;
    if (storageMode === 'MAP' || storageMode === 'TYPED_ARRAY') {
      ecs.storageMode = storageMode;
      envVars.VITE_ECS_STORAGE_MODE = storageMode;
    }
  }

  if (typeof envVars.VITE_ECS_MAX_ENTITIES === 'string') {
    const maxEntities = Number(envVars.VITE_ECS_MAX_ENTITIES);
    if (!isNaN(maxEntities)) {
      ecs.maxEntities = maxEntities;
      envVars.VITE_ECS_MAX_ENTITIES = maxEntities;
    } else {
      envVars.VITE_ECS_MAX_ENTITIES = undefined;
    }
  }
};

/**
 * Returns all environment variables (the parsed copy: `loadConfig` writes the parsed values back).
 * @internal
 */
export const getEnvs = () => envVars;

/**
 * Returns a specific environment variable with key.
 * @param key environment variable key
 * @returns unknown
 */
export const getEnv = <T>(key: string) => envVars[key] as T;

/** Whether the current environment is a debug environment or not. False until `InitEngine`
 * reads the environment (a live binding: read it when it's needed, never into a module-level
 * constant). */
export let IS_DEBUG_ENV = false;

/**
 * Whether the app runs in production test mode (`?isProdTest=true` in a 'development' or 'test'
 * build): production behaviour with some debug UI left on screen. Not the same as
 * {@link IS_PROD_ENV}. False until `InitEngine` reads the environment (a live binding).
 * @internal
 */
export let IS_PROD_TEST_MODE = false;

/**
 * The `?startScene=<sceneId>` URL parameter: the scene the first `loadScene` of a page load
 * loads instead of the one it was asked for (and instead of the Debug tools' start scene).
 * Read only in the debug env and prod test mode ('development' and 'test' environments), so a
 * production build never reads it.
 * @returns the scene id, or null when the param isn't set or isn't read in this mode
 */
export const getStartSceneQueryParam = () =>
  IS_DEBUG_ENV || IS_PROD_TEST_MODE ? startSceneQueryParam : null;

/**
 * Whether the app runs as production: a 'production' build, or prod test mode. True until
 * `InitEngine` reads the environment (a live binding, like {@link IS_DEBUG_ENV}).
 * @internal
 */
export let IS_PROD_ENV = true;

/**
 * Returns the current environment.
 * @returns one of the environments ({@link Environments})
 */
export const getCurrentEnvironment = () => curEnvironment;

/** {@link initEnvironment}'s input: where the environment is read from. */
export type EnvironmentInput = {
  /** The URL query string (`?isDebug=true`, `?isProdTest=true`, `?startScene=<sceneId>`). Default:
   * `window.location.search` where there is a `window`, else none. */
  search?: string;
  /** The env vars (`VITE_APP_ENV`, `VITE_PHYS_*`, `VITE_ASSETS_*`, …). Default: `import.meta.env`
   * (copied: {@link loadConfig} writes the parsed values back). */
  env?: Record<string, unknown>;
};

/**
 * Reads the environment (the env vars and the URL params) and sets the environment flags
 * ({@link IS_DEBUG_ENV}, {@link IS_PROD_TEST_MODE}, …) from it. `InitEngine` calls it first; no
 * module reads the environment at load, so before that every flag reads as production. A later
 * call reads it again.
 * @param input where to read from (a headless runner or a test passes its own)
 */
export const initEnvironment = ({ search, env }: EnvironmentInput = {}) => {
  const urlParams = new URLSearchParams(
    search ?? (typeof window !== 'undefined' ? window.location.search : '')
  );
  isProdTestQueryParam = urlParams.get('isProdTest') === 'true';
  isDebugQueryParam = urlParams.get('isDebug') === 'true';
  startSceneQueryParam = urlParams.get('startScene') || null;

  envVars = { ...(env ?? (import.meta.env as Record<string, unknown> | undefined)) };
  if (
    envVars.VITE_APP_ENV === 'development' ||
    envVars.VITE_APP_ENV === 'test' ||
    envVars.VITE_APP_ENV === 'unitTest'
  ) {
    curEnvironment = envVars.VITE_APP_ENV;
  } else {
    curEnvironment = 'production';
  }

  IS_PROD_ENV = curEnvironment === 'production' || isProdTestQueryParam;

  // The debug flags' only assignments, after an early return: in a production build
  // (`__AEK_DEBUG__` false) Rollup folds every read to the initial value, and the debug code
  // behind them leaves the bundle. (An `if (__AEK_DEBUG__) { … }` block around them doesn't fold.)
  if (!__AEK_DEBUG__) return;
  const isDevOrTest = curEnvironment === 'development' || curEnvironment === 'test';
  IS_DEBUG_ENV = isDevOrTest && isDebugQueryParam;
  IS_PROD_TEST_MODE = isDevOrTest && isProdTestQueryParam;
};

/**
 * The app's configuration as `InitEngine` loaded it ({@link loadConfig}): what the app gave, with
 * the env var and debug overrides. No engine defaults: each reader defaults a missing key.
 * @internal
 * @returns config ({@link AppConfig})
 */
export const getConfig = () => config;

/** Project metadata. */
export const PROJECT_METADATA: {
  /** App specific metadata */
  app: {
    /** App version */
    version: string;
    /** App version codename */
    codename: string;
    /** App name */
    name: string;
    /** App full name */
    fullName: string;
    /** App description */
    description: string;
    /** App URL */
    url: string;
    /** App repository URL */
    repoUrl: string;
    /** App author */
    author: string;
  };
  /** Engine specific metadata */
  engine: {
    /** Engine version */
    version: string;
    /** Engine codename */
    codename: string;
    /** Engine name */
    name: string;
    /** Engine full name */
    fullName: string;
    /** Engine description */
    description: string;
    /** Engine URL */
    url: string;
    /** Engine repository URL */
    repoUrl: string;
    /** Engine author */
    author: string;
  };
  /** Toolkit (src/toolkit/) specific metadata. It ships with the engine but is versioned on its
   * own, so the repository and author default to the engine's. */
  toolkit: {
    /** Toolkit version */
    version: string;
    /** Toolkit codename */
    codename: string;
    /** Toolkit name */
    name: string;
    /** Toolkit full name */
    fullName: string;
    /** Toolkit description */
    description: string;
    /** Toolkit URL */
    url: string;
    /** Toolkit repository URL */
    repoUrl: string;
    /** Toolkit author */
    author: string;
  };
  /** package.json version number */
  pkgVersion: string;
  /** package.json license (SPDX id) */
  license: string;
  /** The runtime dependencies' versions from package.json (package name → version). */
  packages: Record<string, string>;
  /** The main build tools' versions from package.json (vite, typescript). */
  buildTools: Record<string, string>;
  /** This build: the short git commit ('' without git), whether tracked files had uncommitted
   * changes, and the build time (ISO; the dev server's start time in dev). */
  build: { commit: string; hasLocalChanges: boolean; time: string };
  /** Version hash created from versionChecksumString. */
  versionChecksum: string;
  /** Version string created from all version data:
   *
   * "appVersion-appCodename_engVersion-engCodename_toolkitVersion-toolkitCodename_pkgVersion"
   */
  versionChecksumString: string;
} = __PROJECT_METADATA__;
