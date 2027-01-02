/**
 * The scene runner's settings (`yarn verify:scenes`, `devTools/verify/scenes.ts`, p601): the
 * configurations every scene loads in, the snapshot tolerance, and per scene what to skip or
 * allow. Every exception carries its reason, so a later reader can tell whether it still holds.
 */

/** One page load of a scene: the mode and, in the debug env, the physics target */
export type VerifyConfigDef = {
  /** `?isDebug=true` (probe hash and snapshot) or `?isProdTest=true` (errors only: prod test mode
   * has no probe and no step freeze, so its snapshot would catch physics at any step) */
  mode: 'DEBUG' | 'PROD_TEST';
  /** The physics boot overrides (debug env only), written to localStorage before the page loads */
  physicsBoot?: { workerTarget: 'MAIN_THREAD' | 'WORKER_THREAD'; useSAB?: boolean };
  /** The probe's config string must start with this, or the configuration didn't apply (eg. the
   * dev server sent no COOP/COEP headers and SAB fell back to messages) */
  expectProbeConfig?: string;
  /** The debugger checks too (p806 D14), after the probe: in Chromium, on the scenes with
   * `debugger` settings only (`SceneVerifyConfig.debugger`) */
  debugger?: boolean;
};

/** The configurations a scene runs in: the three physics targets in the debug env, and prod test */
export const VERIFY_CONFIGS = {
  workerSab: {
    mode: 'DEBUG',
    physicsBoot: { workerTarget: 'WORKER_THREAD', useSAB: true },
    expectProbeConfig: 'WORKER_THREAD/SHARED_MEMORY',
  },
  workerMsg: {
    mode: 'DEBUG',
    physicsBoot: { workerTarget: 'WORKER_THREAD', useSAB: false },
    expectProbeConfig: 'WORKER_THREAD/MESSAGE_BATCH',
  },
  mainThread: {
    mode: 'DEBUG',
    physicsBoot: { workerTarget: 'MAIN_THREAD' },
    expectProbeConfig: 'MAIN_THREAD/',
  },
  prodTest: { mode: 'PROD_TEST' },
  /** `mainThread` (its hash and snapshot too), then the debugger: its tab order, each tab's,
   * window's and dialog's shot and axe counts, and the undo / redo scripts */
  debugger: {
    mode: 'DEBUG',
    physicsBoot: { workerTarget: 'MAIN_THREAD' },
    expectProbeConfig: 'MAIN_THREAD/',
    debugger: true,
  },
} satisfies Record<string, VerifyConfigDef>;

/** A configuration's name (`--config workerSab`) */
export type VerifyConfigName = keyof typeof VERIFY_CONFIGS;

/** Named sets for `--config`; a single configuration's name works too */
export const VERIFY_CONFIG_SETS: Record<string, VerifyConfigName[]> = {
  all: ['workerSab', 'workerMsg', 'mainThread', 'prodTest', 'debugger'],
  /** The inner loop: one physics target, debug only */
  quick: ['workerSab'],
};

/** The set a run without `--config` takes */
export const DEFAULT_CONFIG_SET = 'all';

/**
 * `--browser`: Chromium runs every configuration against its own baselines; Firefox runs the debug
 * configurations on WebGL2 and compares only their probe hashes, against Chromium's baseline (a
 * difference means the simulation depends on the JS engine)
 */
export type VerifyBrowser = 'chromium' | 'firefox';

/** `--browser`'s values */
export const VERIFY_BROWSERS: VerifyBrowser[] = ['chromium', 'firefox'];

/** The snapshot's size (16:9) */
export const SNAPSHOT_SIZE = { width: 512, height: 288 };

/**
 * A snapshot matches its baseline when both hold:
 * - `maxMeanDelta`: the mean absolute channel difference (0-255) over every RGB channel;
 * - `maxChangedRatio`: the share of pixels whose largest channel difference is over
 *   `pixelThreshold` (an edge that moved, not a gradient that shifted by a step).
 */
export type SnapshotTolerance = {
  maxMeanDelta: number;
  maxChangedRatio: number;
  pixelThreshold: number;
};

/** A snapshot's tolerance unless the scene's `snapshot.tolerance` sets its own */
export const DEFAULT_SNAPSHOT_TOLERANCE: SnapshotTolerance = {
  maxMeanDelta: 0.5,
  maxChangedRatio: 0.002,
  pixelThreshold: 24,
};

/** Fixed steps the probe runs before it freezes physics (2 s at 60 Hz) */
export const DEFAULT_PROBE_STEPS = 120;

/** How long prod test mode runs after the scene is ready, to catch errors of its first frames */
export const PROD_TEST_SETTLE_MS = 3000;

/** Per page load: the scene's load, then the probe. The test clock runs one physics step per
 * rendered frame, so the probe takes its steps in frames: a heavy scene on SwiftShader (about 1 s a
 * frame) needs minutes. The limit only catches a page that never gets there. */
export const READY_TIMEOUT_MS = 180_000;
/** How long the probe may take to reach its steps (see {@link READY_TIMEOUT_MS}) */
export const PROBE_TIMEOUT_MS = 300_000;

/** An error that doesn't fail a run, matched against the console line or page error message, in
 * every browser or only in `browsers` */
export type AllowedError = { pattern: RegExp; reason: string; browsers?: VerifyBrowser[] };

/** Allowed in every scene and configuration */
export const GLOBAL_ALLOWED_ERRORS: AllowedError[] = [];

/**
 * The `debugger` configuration's page size: tall, so a drawer tab's shot holds its whole content
 * (the drawer is the viewport's height)
 */
export const DEBUGGER_VIEWPORT = { width: 1280, height: 2000 };

/**
 * What a debugger shot masks (Playwright's `mask`, Playwright's selectors): the figures that change
 * run to run with the loops frozen (timings, memory, clocks, a build's time): the UI kit's
 * monitors, the profiler Overview's value and detail cells, the Objects tab's census line (its
 * time) and "Over time" (its samples), the stats panels' figures, ranges and graphs, and the About
 * dialog's build line
 */
export const DEBUGGER_LIVE_MASKS: string[] = [
  '.aekMonitor',
  '.profilerOverview td',
  '.profilerObjectsNote',
  '.profilerSpark',
  // GPU memory's peaks: "Reached", a wall-clock time (p807 Phase 4)
  '.gpuMemoryPeaks td:last-child',
  // The stats panels' figures, ranges and graphs (p807 Phase 5)
  '.statsLive',
  // The About dialog's build: the commit, local changes and the time (Playwright's selector)
  'dt:text-is("Build") + dd',
];

/**
 * A window or dialog the `debugger` configuration opens, shoots (`window.<name>`) and checks with
 * axe. Its steps start with every window closed; the shot is of the windows its last step opened.
 */
export type DebuggerWindowOpener = {
  /** The shot's name */
  name: string;
  /** The drawer tab the steps start on; none: the drawer stays as it is (the on-screen tools) */
  tab?: string;
  /** A row of the tab's first list with row clicks (0-based), clicked first */
  row?: number;
  /** Controls pressed with Enter, in order, each found by its name (its label, title or text): in
   * the window the last step that opened one opened, else in the tab, else in any debugger root.
   * The windows shot are that step's, so a later step may act in them (a dialog's tab). A scene's
   * action map leaves Enter to a focused debugger control (p806 D12). */
  press?: string[];
};

/**
 * An undo / redo script (p806 D14): a control changed by keys, then (when `undoable`) Ctrl+Z and
 * Ctrl+Shift+Z with the focus on the page. The bound value must change, go back on the undo and
 * forward on the redo, and the saved value (`ls`) follow it at each of the three. It says what's
 * true today: a phase that changes a control's keys changes its script.
 */
export type DebuggerUndoScript = {
  /** The script's name in a failure */
  name: string;
  /** The drawer tab it starts on */
  tab: string;
  /** A row of the tab's list whose click opens the window the control is in */
  row?: number;
  /** The control, by its name (as {@link DebuggerWindowOpener.press}); `nth` among several */
  control: string;
  nth?: number;
  /** Pressed on the control (Playwright's key names) */
  keys: string[];
  /** A page expression, awaited, giving the bound value as JSON (it may `await import()` a module
   * by its dev server URL, `/_engine/…` or `/app/…`) */
  read: string;
  /** Where localStorage keeps the bound value: the key, and the path into its JSON */
  ls?: { key: string; path: string[] };
  /** false: the change isn't recorded for undo (the day-night speed buttons), so only the change is
   * checked */
  undoable: boolean;
};

/** A scene's `debugger` settings: what the `debugger` configuration opens in it */
export type SceneDebuggerConfig = {
  /** The drawer tabs it shoots and checks: every tab, or these (a scene's own tabs) */
  tabs: 'ALL' | string[];
  /** The profiler window's tabs too */
  profiler?: boolean;
  /** The on-screen stats panels too (`stats.panels`), shot first: the drawer opens over their
   * corner */
  statsPanels?: boolean;
  windows?: DebuggerWindowOpener[];
  undoScripts?: DebuggerUndoScript[];
  /** The material editor (p806 Phase 2 section 3): its view entered with `material` (a material
   * asset's id) loaded, its selector and each tab of its drawer shot and checked
   * (`materialEditor.selector`, `materialEditor.<tabId>`), then the Runtime view again */
  materialEditor?: { material: string };
  // p387 (Before Phase 1)
  /** The animation editor, after the material editor: its view entered on `model` (an import's
   * id) with `clip` (a clip's name) held at `time` seconds, the transport paused and the graph
   * sandbox off, its selector (the transport bar and the cards) and each tab of its drawer shot
   * and checked (`animationEditor.selector`, `animationEditor.<tabId>`), then the Runtime view
   * again. Only with the `animation()` feature */
  animationEditor?: { model: string; clip: string; time: number };
  /** Shots (`drawer.<id>`, `window.<name>`) whose difference only warns, with the reason (eg. rows
   * in the order their loads finished) */
  unstableShots?: { shots: string[]; reason: string };
};

/** A scene's own settings, `SCENE_VERIFY_CONFIG[sceneId]` */
export type SceneVerifyConfig = {
  /** Fixed steps before the probe freezes physics (default {@link DEFAULT_PROBE_STEPS}) */
  probeSteps?: number;
  /** Key events played right before given steps (`devTools/verify/inputs/<name>.json`, the test
   * bridge's `TestBridgeInputScript`), so the characters' path hash covers a recorded run (p610
   * D6). The path hash is compared in every scene with characters, on `MAIN_THREAD` only (the worker
   * targets' characters aren't deterministic, p428); `unstableHash` applies to it. A variant's own
   * takes its place */
  inputScript?: string;
  /** Not loaded at all, or not in these configurations / browsers */
  skip?: { reason: string; configs?: VerifyConfigName[]; browsers?: VerifyBrowser[] };
  allowedErrors?: AllowedError[];
  /** A changed hash only warns (eg. characters: not hashed, but they push bodies around), in every
   * configuration and browser or only in these. In Firefox, "changed" is against Chromium's
   * baseline: a Firefox-only entry is a finding (the simulation depends on the JS engine), so its
   * reason names its issue file */
  unstableHash?: { reason: string; configs?: VerifyConfigName[]; browsers?: VerifyBrowser[] };
  /** The probe hash must equal another run's in each configuration (a scene's id, or a variant's
   * `<sceneId>@<id>`): that run's in this run, else its baseline entry's. For a scene that builds
   * another's bodies another way (p845: physicsJsonCode, physicsJson's JSON objects in code), with
   * the same probe steps. A different hash fails the run; nothing to compare with is a warning */
  sameHashAs?: SameHashAsSetting;
  /** Engine event channels whose events the debug configurations count (p379 Phase 4): the test
   * bridge records them from its install (`window.__AEK_TEST_EVENTS__`, the init script), the
   * runner takes the records after the probe and keeps each channel's count in the run's baseline
   * entry. A changed count fails on `MAIN_THREAD` and is noted in the worker targets (their
   * characters aren't deterministic, p428); a channel that told nothing warns (a misspelled
   * name records nothing) */
  events?: SceneEventsSetting;
  /** No snapshot comparison, or a looser tolerance (eg. characters, which aren't deterministic),
   * in every configuration or only in `configs` (the others keep the default) */
  snapshot?: SnapshotSetting;
  /** The `debugger` configuration runs only on the scenes that have these */
  debugger?: SceneDebuggerConfig;
  /** The page shot too, on every run of the scene (a variant's own takes its place) */
  pageShot?: PageShotSettings;
  /** URL parameters every page of the scene gets (its variants' too), after the runner's own,
   * which they can't replace (`isDebug`, `isProdTest`, `aekTest`, `startScene`, `physicsProbe`) */
  params?: Record<string, string>;
  /** Runs the scene once per variant instead of once: each with its `params` on top of the
   * scene's, as `<sceneId>@<id>` (its results, baselines and snapshots; `--only` takes either
   * name). For a scene whose URL picks what it shows. The scene's other settings are every
   * variant's */
  variants?: SceneVariant[];
};

/** A run whose probe hash must equal another run's (`SceneVerifyConfig.sameHashAs`, a variant's
 * own), in each configuration or only in `configs`. Where both runs have a characters' path hash
 * (`MAIN_THREAD`), those must be equal too */
export type SameHashAsSetting = { run: string; reason: string; configs?: VerifyConfigName[] };

/** One of a scene's runs (`SceneVerifyConfig.variants`) */
export type SceneVariant = {
  /** The run's name after the scene's (`instanceStress@set`): letters, digits, `-` and `_` */
  id: string;
  /** Its URL parameters, on top of the scene's */
  params: Record<string, string>;
  /** What it covers */
  reason: string;
  /** The page shot too, for this run only */
  pageShot?: PageShotSettings;
  /** Fixed steps before the probe freezes physics, for this run only (in place of the scene's
   * `probeSteps`): a run that looks later into the scene than its other runs */
  probeSteps?: number;
  /** The event channels this run counts, in place of the scene's `events` (a channel only some
   * runs tell) */
  events?: SceneEventsSetting;
  /** Its input script (`devTools/verify/inputs/<name>.json`), in place of the scene's
   * `inputScript`: a run that drives the characters another way (p402 Phase 4: the gym's stairs) */
  inputScript?: string;
  /** No `debugger` configuration for this run, though the scene has `debugger` settings: one of
   * its runs checks the debugger (p402 Phase 4: the gym's `course`) */
  debugger?: false;
  /** Its probe hash must equal another run's, in place of the scene's `sameHashAs` (p406 Phase 0:
   * the gym with a visual ragdoll against the gym without) */
  sameHashAs?: SameHashAsSetting;
};

/** A scene's snapshot setting (`SceneVerifyConfig.snapshot`): no comparison, or a looser tolerance
 * over the default's, in every configuration or only in `configs` */
export type SnapshotSetting = (
  | { skip: true; reason: string }
  | { tolerance: Partial<SnapshotTolerance>; reason: string }
) & { configs?: VerifyConfigName[] };

/** Engine event channels a run's debug configurations count (`SceneVerifyConfig.events`), and
 * why */
export type SceneEventsSetting = { channels: string[]; reason: string };

/**
 * A page shot: on the debug configurations' frozen page, after the snapshot, a screenshot of the
 * whole page at the viewport's size (`<run>.<config>.page.png`), so what's drawn in HTML over the
 * canvas (the UI kit's world anchors, a HUD) is compared too, with the snapshot's tolerance. CSS
 * animations and transitions are stopped for it (Playwright's `animations: 'disabled'`: an
 * infinite one at its start, a finite one at its end), and `hide` (CSS selectors: the debug env's
 * live figures) is hidden. Chromium only
 */
export type PageShotSettings = { reason: string; hide?: string[] };

/** animationShowcase's runs that reach the locomotion row's actions: the clips' notifies and
 * events, and the actions' starts, ends, cuts and refusals */
const SHOWCASE_ACTION_EVENTS: SceneEventsSetting = {
  channels: ['animation.notify', 'animation.clipEvent', 'animation.action'],
  reason:
    "the clips' notifies and events, and the locomotion row's actions (started, ended, cut or refused)",
};

/** By scene id. A scene that isn't listed runs with the defaults */
export const SCENE_VERIFY_CONFIG: Record<string, SceneVerifyConfig> = {
  // The engine's tabs, the profiler, and the windows and dialogs that need no scene of their own
  testDebugScene: {
    debugger: {
      tabs: 'ALL',
      profiler: true,
      statsPanels: true,
      windows: [
        { name: 'camera', tab: 'camerasControls', row: 0 },
        { name: 'light0', tab: 'lightsControls', row: 0 },
        { name: 'light1', tab: 'lightsControls', row: 1 },
        { name: 'ecsWorld', tab: 'ecsControls', row: 0 },
        { name: 'asset', tab: 'assetsControls', row: 0 },
        { name: 'rayTesterThree', tab: 'rayCastControls', press: ['Three.js ray tester'] },
        { name: 'rayTesterPhysics', tab: 'rayCastControls', press: ['Physics ray tester'] },
        // The Æ button's menu, then its item
        { name: 'about', press: ['Ækasha menu', 'About Ækasha'] },
        // The key shortcuts dialog on the Runtime view's tab, then its App tab (p770 D11)
        { name: 'keysRuntime', tab: 'debugToolsControls', press: ['Key shortcuts [I]'] },
        {
          name: 'keysApp',
          tab: 'debugToolsControls',
          press: ['Key shortcuts [I]', 'App (current scene)'],
        },
        // The Create dialog (p842 Phase 6) from the Plus tool's menu and from a tab's Create
        // button: a segmented variant (camera), a select one (light), a texture picker (sky box).
        // A tab's Create button is a menu when its type has a scene list (p844 D3: "Add existing
        // to scene…" after the forms), as the cameras' and the sky boxes' have
        { name: 'createCamera', press: ['Create…', 'Camera…'] },
        { name: 'createCameraTab', tab: 'camerasControls', press: ['Create', 'Camera…'] },
        { name: 'createLight', press: ['Create…', 'Light…'] },
        { name: 'createSkyBox', tab: 'skyBoxControls', press: ['Create', 'Sky box…'] },
      ],
      // A TSL material without textures: its Params tab has numbers and colours
      materialEditor: { material: 'triplanarCheckerboard' },
      // The low-poly mannequin standing: its Clip tab's figures, its Graph tab's default setup
      // (the sandbox off) and its Skeleton tab's bone tree and sockets
      animationEditor: { model: 'aekashaMannequin', clip: 'Idle_Loop', time: 0.5 },
      undoScripts: [
        {
          name: 'camera window position',
          tab: 'camerasControls',
          row: 0,
          control: 'Position',
          keys: ['ArrowUp'],
          read: "(async () => { const ecs = await import('/_engine/kernel/ecs/ECS.ts'); return ecs.getECSWorld().getComponent(ecs.getEntityIdByAppId('p300Camera'), 'CORE_TRANSFORM').position.x; })()",
          ls: {
            key: 'AEK_debugCams',
            path: ['testDebugScene', 'cams', 'p300Camera', 'position', 'x'],
          },
          undoable: true,
        },
        {
          name: 'light list toggle',
          tab: 'lightsControls',
          control: 'Enabled',
          keys: ['Enter'],
          read: "(async () => { const ecs = await import('/_engine/kernel/ecs/ECS.ts'); return ecs.getECSWorld().getComponent(ecs.getEntityIdByAppId('p300Ambient'), 'CORE_OBJECT3D').value.visible; })()",
          ls: {
            key: 'AEK_debugLights',
            path: ['testDebugScene', 'lights', 'p300Ambient', 'enabled'],
          },
          undoable: true,
        },
      ],
    },
  },
  assetCompare: {
    debugger: {
      tabs: ['assetCompare'],
      unstableShots: {
        shots: ['drawer.assetCompare'],
        reason: "the report lists each slot's textures in the order their loads finished",
      },
    },
  },
  exampleDebugTab: {
    debugger: {
      tabs: ['exampleBoxes'],
      undoScripts: [
        {
          name: 'declarative slider',
          tab: 'exampleBoxes',
          control: 'Boxes',
          // The slider's spin button (Tweakpane's knob took ArrowRight)
          keys: ['ArrowUp'],
          read: "(async () => (await import('/app/examples/debugTab/exampleDebugTab.ts')).boxSettings.count)()",
          ls: { key: 'AEK_debugExampleBoxes', path: ['count'] },
          undoable: true,
        },
      ],
    },
  },
  // No physics bodies (an empty hash): the steps only set the frames before the snapshot, and
  // its frames take about 1 s each on SwiftShader. Its 28 AUTO merge groups are the Merging tab's
  // and windows' check (p373)
  largeWorld: {
    probeSteps: 30,
    debugger: {
      tabs: ['mergingControls'],
      windows: [
        { name: 'mergeGroup', tab: 'mergingControls', row: 0 },
        {
          name: 'mergeMember',
          tab: 'mergingControls',
          row: 0,
          // The first group's first member row in its window (a kit list's option is named by
          // its text: the entity id, then the name; the scene creates its entities in one order)
          press: ['[3812]largeWorldRock1'],
        },
      ],
    },
  },
  // World streaming's test scene (p353): no physics bodies; the camera flies and the cells load
  // under per-frame budgets, so what a snapshot shows depends on frame timing
  streamingGrid: {
    probeSteps: 30,
    snapshot: {
      skip: true,
      reason:
        'the cells around the flying camera load over frames under budgets: which have their props depends on frame timing',
    },
    debugger: {
      tabs: ['streamingControls', 'streamingGridDemo'],
      windows: [{ name: 'streamingCell', tab: 'streamingControls', row: 0 }],
      unstableShots: {
        shots: ['drawer.streamingControls', 'window.streamingCell'],
        reason: 'live readouts of the flying focus, the cells per state and their load times',
      },
    },
  },
  // World streaming with physics (p353 Phase 4): the plough moves on steps, and the probe holds
  // the cells where the scene's load put them, so the hash is the load's. The camera follows the
  // plough by frames (the toolkit's FollowTool, smoothed per frame), so the frames between the
  // load's first frame and the step release move it a little
  streamingPhysics: {
    snapshot: {
      tolerance: { maxChangedRatio: 0.006 },
      reason:
        "the camera's FollowTool smooths per frame, and how many frames run before the steps start depends on the load's timing: p845 Phase 6 saw workerSab's every edge shift by 0.37 % of the pixels with the hash unchanged, after Phase 1 (schemas only) and Phase 3, not after Phase 2",
    },
    debugger: {
      tabs: ['streamingControls', 'streamingPhysicsDemo'],
      unstableShots: {
        shots: ['drawer.streamingControls'],
        reason: "live readouts of the moving focus, the cells per state and their bodies' tiers",
      },
    },
  },
  // GPU-driven culling's parity scene (p354 D12): the same 20k trees drawn by instanced LOD pools
  // and by an instance set, the camera still (the orbit's start), no fades. The two snapshots
  // should look alike: p354 Phase 0's pixel diff found 0.12% of pixels over 8/255
  instanceStress: {
    params: { stressInstances: '20000', stressCamera: 'STILL', stressFadeSeconds: '0' },
    variants: [
      { id: 'pools', params: { stressPath: 'cpu' }, reason: 'the CPU path: a LOD pool per tile' },
      {
        id: 'set',
        params: { stressPath: 'gpu' },
        reason: 'an instance set: on WebGPU its GPU backend, on WebGL2 the pools (p354 Phase 4)',
      },
    ],
  },
  // p375 Phase 1's exit (D2): the BatchedMesh spike's field of 2 000 members of 20 geometries, the
  // camera still. The still ways should look alike (the engine's batch draws each member where its
  // own mesh would be), and the two kinematic ones alike at the probe's step (every member a
  // kinematic body moved on fixed steps: the probe hash covers them)
  batchedMeshSpike: {
    variants: [
      { id: 'separate', params: { bmsWay: 'separate' }, reason: 'a mesh entity per member' },
      {
        id: 'batched',
        params: { bmsWay: 'batched', bmsOrder: 'grouped', bmsSort: 'none' },
        reason: "the spike's hand-built BatchedMesh, grouped, unsorted: the engine's baseline",
      },
      {
        id: 'engine',
        params: { bmsWay: 'engine' },
        reason: "the engine's batched merge group (mode BATCHED)",
      },
      {
        id: 'kinematicSeparate',
        params: { bmsWay: 'separate', bmsBodies: 'kinematic', bmsMove: '1' },
        reason: 'every member a moving kinematic body, drawn on its own',
      },
      {
        id: 'kinematicEngine',
        params: { bmsWay: 'engine', bmsBodies: 'kinematic', bmsMove: '1' },
        reason:
          "the same bodies in an engine batch: its sync draws them from their own meshes' interpolated poses",
      },
      {
        id: 'lodSeparate',
        params: { bmsWay: 'separate', bmsLod: '3' },
        reason: 'every member a LOD of three levels, drawn on its own (p375 Phase 2)',
      },
      {
        id: 'lodEngine',
        params: { bmsWay: 'engine', bmsLod: '3' },
        reason: "the same LODs in an engine batch: the batch draws each member's level",
      },
      {
        id: 'decalsBlendSeparate',
        params: { bmsWay: 'separate', bmsDecals: 'blend', bmsDecalRate: '0' },
        reason: 'a FIFO pool of 128 blended decals on a heightfield, a mesh each (p375 Phase 3)',
      },
      {
        id: 'decalsBlendEngine',
        params: { bmsWay: 'engine', bmsDecals: 'blend', bmsDecalRate: '0' },
        reason:
          'the same pool in an engine batch: join order, per-member tint and fade, slots rewritten',
      },
      {
        id: 'decalsCutoutSeparate',
        params: { bmsWay: 'separate', bmsDecals: 'cutout', bmsDecalRate: '0' },
        reason: 'the pool alpha-tested, a mesh each',
      },
      {
        id: 'decalsCutoutEngine',
        params: { bmsWay: 'engine', bmsDecals: 'cutout', bmsDecalRate: '0' },
        reason: 'the alpha-tested pool in an engine batch (opaque: compacting, never sorted)',
      },
    ],
  },
  lodShowcase: {
    debugger: {
      tabs: ['lodShowcaseDemo'],
      windows: [{ name: 'lodEntity', tab: 'lodControls', row: 0 }],
      undoScripts: [
        {
          name: 'day-night speed buttons (custom)',
          tab: 'skyBoxControls',
          control: '▶▶ ×10',
          keys: ['Enter'],
          read: "(async () => (await import('/_engine/features/skybox/SkyDayNight.ts')).getDayNightSpeed())()",
          undoable: false,
        },
      ],
    },
  },
  space: {
    debugger: { tabs: ['spaceDemo'] },
    unstableHash: {
      reason:
        "MutualGravity reads the worker's last synced poses, up to a frame stale, so the worker targets aren't deterministic (its JSDoc); MAIN_THREAD is",
      configs: ['workerSab', 'workerMsg'],
    },
  },
  terrainGallery: {
    debugger: { tabs: ['terrainGallery'] },
  },
  // p106 Phase 5: the fog's verification scene, a run per mode (the scene's `fogShowcaseFog`
  // parameter shows that fog). No physics; the sky stands still at 16:30, so each snapshot is the
  // same on every run. `prodTest` checks the fog renders in a production-like build too
  fogShowcase: {
    variants: [
      { id: 'linear', params: { fogShowcaseFog: 'linear' }, reason: "LINEAR: three's Fog" },
      { id: 'exp2', params: { fogShowcaseFog: 'exp2' }, reason: "EXP2: three's FogExp2" },
      {
        id: 'height',
        params: { fogShowcaseFog: 'height' },
        reason: 'HEIGHT (the default): the floor fogged, the hilltops clear, the sun glow',
      },
    ],
    // The scene's tab: its fog switch, day and dense valley fog
    debugger: { tabs: ['fogShowcase'] },
  },
  // p392 Phase 2: the text feature's verification scene, a run from the overview and one per
  // station (the scene's `textShowcaseStation` parameter starts the camera there). What moves
  // (the cart, the counter, the swinging text, the effects' pulses and the fades: their clock is
  // the step's; the Labels station's platform and dropped box, and the HTML / CSS station's copies
  // of them, p399 Phase 1; the Screen text station's spawns, made by the step system from a seeded
  // stream and started on the clock; the Decals station's turning box, p396 Phase 3, its decal's
  // patch rebuilt as it turns) moves by the physics step index and the sky stands still, so each
  // frozen snapshot is the same on every run. The walk's player (p399 Phase 1) stands at the start
  // sign without input, and the camera stays on the run's view (`start` looks at it); the HTML /
  // CSS station's world anchors are HTML, which the snapshot of the canvas doesn't show. The
  // Dynamic fonts station (p395 Phase 4) draws runtime glyphs, which land a few frames after the
  // load: well before the frozen step
  textShowcase: {
    variants: [
      { id: 'overview', params: {}, reason: 'Every station from the scene camera' },
      ...[
        'sizing',
        'orientation',
        'layout',
        'attached',
        'sharpness',
        'json',
        'effects',
        'glow',
        'fades',
        'labels',
        'screenText',
        'decals',
      ].map((station) => ({
        id: station,
        params: { textShowcaseStation: station },
        reason: `The ${station} station up close: its texts' edges`,
      })),
      {
        id: 'closeUp',
        params: { textShowcaseStation: 'closeUp' },
        reason: 'The 3 m Æ past the screen’s height: a magnified edge stays a pixel wide',
      },
      {
        id: 'grazing',
        params: { textShowcaseStation: 'grazing' },
        reason: 'Low over the text lying on the ground: its far glyphs at a grazing angle',
      },
      {
        id: 'glowFar',
        params: { textShowcaseStation: 'glowFar' },
        reason: 'The glows and shadows from 25 m: about 10 px tall, the SCREEN ones as near',
      },
      {
        id: 'textDecals',
        params: { textShowcaseStation: 'textDecals' },
        reason:
          "Text decals (p397 Phase 1): FRAGILE stencilled on the crate (CUTOUT, an outline), the wall's number plate (BLEND)",
      },
      {
        id: 'curvedTextDecals',
        params: { textShowcaseStation: 'curvedTextDecals' },
        reason:
          'Text decals on curved surfaces (p397 Phase 2): round the barrel (CUTOUT, under its leak) and on a generated rock (BLEND), their glyphs through the glyph grid',
      },
      {
        id: 'materialDecals',
        params: { textShowcaseStation: 'materialDecals' },
        reason:
          "Material decals (p396 Phase 4): a crate's on every face, a panel's from two atlases over its glow, a basic sign's (p397 Phase 4: a text over them)",
      },
      {
        id: 'materialTextDecals',
        params: { textShowcaseStation: 'materialTextDecals' },
        reason:
          "Material text decals (p397 Phase 4): a crate material's worn stamp and raised, stencilled THIS SIDE UP on every face of three crates, their glyphs through each decal's grid",
      },
      {
        id: 'bakedMaterialDecals',
        params: { textShowcaseStation: 'bakedMaterialDecals' },
        reason:
          'Baked material decals (p398 Phase 4): a crate material’s eight decals (four atlas cells, four texts) live, and its twin’s baked into one BAKED decal in uv1',
      },
      {
        id: 'textDecalEffects',
        params: { textShowcaseStation: 'textDecalEffects' },
        reason:
          'Text decal effects (p397 Phase 3): DANGER plain, worn, thick, stencilled and glowing, each in its pool for its effects',
      },
      {
        id: 'textDecalEffectsNight',
        params: { textShowcaseStation: 'textDecalEffectsNight' },
        reason:
          'Text decal effects at night (p397 Phase 3): the sky at 22:00, the emissive DANGER glowing, the thick one lit by the night',
      },
      {
        id: 'start',
        params: { textShowcaseStation: 'start' },
        reason:
          'The walk’s start (p399 Phase 1): its sign, the board listing the stations and the player standing in front of it',
      },
      {
        id: 'htmlLabels',
        params: { textShowcaseStation: 'htmlLabels' },
        reason:
          'The HTML / CSS station (p399 Phase 1): its crate, platform, falling box, wall and cart, and the effects’ posts; the canvas only, without the world anchors',
        pageShot: {
          reason:
            'The world anchors over the canvas (p399 Phase 2): the labels, the nameplate, the one over the wall and the CSS effects (the pulse at its start, the fade shown)',
          // The debugger's bars, drawer and stats panels (their figures change run to run): every
          // HUD root child but the anchors' layer
          hide: ['#hudRoot > :not(.aekWorldAnchorLayer)'],
        },
      },
      {
        id: 'htmlLabelsGuide',
        params: { textShowcaseStation: 'htmlLabelsGuide' },
        reason:
          'The HTML / CSS station’s board: the Hub guide’s "HTML or MSDF labels" in world text',
      },
      {
        id: 'dynamic',
        params: { textShowcaseStation: 'dynamic' },
        reason:
          'The Dynamic fonts station (p395 Phase 4): the name and the guest book in plexSansJpDynamic, their Latin, Greek, Cyrillic, kana and kanji made at runtime, Vietnamese’s ặ and Hangul the fallback',
        pageShot: {
          reason:
            'The station’s HUD panel over the canvas: the name’s field, the font switch and the sample names',
          // The debugger's bars, drawer and stats panels (their figures change run to run): every
          // HUD root child but the station's panel
          hide: ['#hudRoot > :not(.textShowcaseDynamicHud)'],
        },
      },
    ],
    // The scene's tab (its stations and camera path), the Text tab and the first text's edit
    // window (p392 Phase 3: the Sizing sign's title, a text made in code), whose Opacity is undone
    debugger: {
      tabs: ['textShowcase', 'textControls'],
      windows: [{ name: 'textEdit', tab: 'textControls', row: 0 }],
      undoScripts: [
        {
          name: 'text window opacity',
          tab: 'textControls',
          row: 0,
          control: 'Opacity',
          keys: ['ArrowDown'],
          read: "(async () => { const texts = await import('/_engine/features/text/TextRegistry.ts'); return texts.getRegisteredText('textShowcase_sizing_title').opacity; })()",
          undoable: true,
        },
      ],
    },
  },
  terrainShowcase: {
    // 3 s: the player character (dropped 2 m onto the coast's beach at the load) lands and
    // settles before the freeze. The blocks' heightfields, the boulders' hulls (the alpine's
    // imported, the procedural block's scattered) and the bunker's boxes are fixed bodies; the sky
    // stands still and the surface conditions start dry, so the snapshot (the follow camera on the
    // player) is the same on every run
    probeSteps: 180,
    // The scene's tab (p310 Phase 3): its blocks, weather, day and materials sections
    debugger: { tabs: ['terrainShowcase'] },
  },
  terrainBlockTest: {
    // 6 s: the boxes' 35 m fall onto the blocks and their tumble take about 4 s, and the scene
    // checks them at its step 340 (an error for one that isn't resting on its block), before the
    // freeze
    probeSteps: 360,
  },
  // p382 Phase 5: the animation feature's showcase, a run from the overview and one per row (the
  // scene's `animationShowcaseView` parameter starts the camera at a row's preset). Every clip
  // runs on the animation clock and the player row's schedule on the frame clock, both the test
  // bridge's fixed frames, so each snapshot is the same on every run. The debugger configuration
  // shoots the Animation tab with the showcase's instances listed. p384 Phase 3 added the graph
  // row, in front of the others and out of their views, and Phase 4 its JSON character (a fixed
  // ground body under it, not hashed; its path the runner's on MAIN_THREAD): its run on the step
  // clock starts at 2 s, so at the probe's 120 steps it stands where it was made in every
  // configuration. p385 Phase 1 added the locomotion row in front of it all (two JSON characters
  // on the toolkit's humanoidLocomotion graph, their ground a fixed body, not hashed; their paths
  // on MAIN_THREAD): their script waits 3 s on the step clock, so at the probe they stand in their
  // idle where they were made. Phase 3 added a ledge and a ramp (JSON meshes with BOX colliders)
  // at each copy's outer side, at the area's far side, in its preset's view. p389 Phase 1 added the
  // front stage in front of the locomotion row's ground, behind every camera of the stage's rows:
  // the upper body block (section 2), the landings row (section 3: six more JSON characters, their
  // paths on MAIN_THREAD) and the crowd round its own camera (section 4: sixty copies on the
  // animation LOD's preset, spawned in turn), each its own run; the moving run and the events
  // (section 5); and the overview over the front stage, looking back over every row but the crowd,
  // the sun's shadow box widened over both stages' rows (section 6)
  animationShowcase: {
    // p389 Phase 1 section 5: every run counts the clips' notifies and events (the clip player's
    // notifies and its chain of ONCE clips, every loop's wrap, the graphs' footsteps); the runs
    // reaching the locomotion row's actions count those too (their own `events`)
    events: {
      channels: ['animation.notify', 'animation.clipEvent'],
      reason:
        "the clips' notifies (the clip player's, the items' grip and release, the graphs' footsteps) and their loops' wraps and ONCE ends",
    },
    // p389 Phase 1 section 5: on the worker targets the probe's report comes back from the worker
    // 3-11 frames after its step, a different number each run (the event counts at the freeze:
    // 253-270 notifies against MAIN_THREAD's 247), so the frame clock's clips are a few frames out
    // of phase: since section 3's six characters (their async casts), a row full of fast clips
    // differed by up to 1.07 % of the pixels (mpfbHuman on workerMsg, mean 0.68; tentacle, arm,
    // player, aekashaMannequin and ualMannequin 0.21-0.88 %) in two of every 36 worker runs. The
    // hashes, the paths and MAIN_THREAD's snapshots stay exact; locomotionMoving's walking copies
    // moved 0.05 % at most
    snapshot: {
      tolerance: { maxMeanDelta: 1, maxChangedRatio: 0.015 },
      configs: ['workerSab', 'workerMsg'],
      reason:
        "the worker targets freeze 3-11 frames after the probe's step, a different number each run, so the clips are a few frames out of phase (up to 1.07 % of the pixels)",
    },
    variants: [
      {
        id: 'overview',
        params: {},
        reason: 'Every row but the crowd from the scene camera, over the front stage',
      },
      ...[
        'locomotion',
        'graph',
        'chest',
        'tentacle',
        'arm',
        'player',
        'ualMannequin',
        'aekashaMannequin',
        'mpfbHuman',
        'horse',
        // p389 Phase 1 section 2: the front stage's upper body block, every stance in its idle
        // over every gait at the probe (the pistol's draw takes 1 s)
        'upperBody',
        // p389 Phase 1 section 3: the front stage's landings row, its six characters touching down
        // together at 1.85 s, so the probe (2 s) sees each landing 0.15 s in (their paths on
        // MAIN_THREAD)
        'landings',
        // p405 Phase 3: the creature row, the toolkit's spring graphs on tentacles and horses (the
        // strike's lash at its widest and the reach on at the probe)
        'creatures',
        // p389 Phase 1 section 4: the crowd on the animation LOD's preset, from its camera inside
        // it, each copy tinted by how often it's posed (spawned in turn: the LOD's stagger the
        // same every run)
        'crowd',
      ].map((id) => ({
        id,
        params: { animationShowcaseView: id },
        reason: `The ${id} row from its camera preset`,
      })),
      // p386 Phase 1: the locomotion row armed from the start (the toolkit graph's upper layer
      // playing the pistol idle over the idle at the probe, the pistol in hand since section 6,
      // aiming at its target sphere since Phase 3 section 3)
      {
        id: 'locomotionArmed',
        params: { animationShowcaseView: 'locomotion', animationShowcaseArmed: 'true' },
        reason: 'The locomotion row armed with the pistol on the upper layer',
      },
      // p386 Phase 4: the locomotion row's bodies held standing (every action plays from idle),
      // its stance and action clock started 11 s in, so the probe at 2 s sees the unarmed turn's
      // throw (asked at 12.5 s) mid-lunge, its ball just let go
      {
        id: 'locomotionActions',
        params: {
          animationShowcaseView: 'locomotion',
          animationShowcaseLegs: 'hold',
          animationShowcaseClock: '11',
        },
        reason: 'The locomotion row standing, mid-throw on the action clock',
        events: SHOWCASE_ACTION_EVENTS,
      },
      // p386 Phase 5: armed and held standing, the clock started 9.35 s into the pistol's turn, so
      // the probe at 2 s is 0.25 s into the stomach hit of 11.1 s (the longest reaction, 0.67 s, so a
      // frame more or less shows the same bend), its dart still showing
      {
        id: 'locomotionHits',
        params: {
          animationShowcaseView: 'locomotion',
          animationShowcaseLegs: 'hold',
          animationShowcaseArmed: 'true',
          animationShowcaseClock: '9.35',
        },
        reason: 'The locomotion row standing with the pistol, bent by a hit',
        events: SHOWCASE_ACTION_EVENTS,
      },
      // p389 Phase 1 section 5: the locomotion row 9 s in, 6 s into its script's legs (the walk
      // ring's star, the copies moving), so its snapshot is a gait and the MAIN_THREAD paths hash
      // covers the legs and the landings row's first round (the drops, the get-ups); the unarmed
      // turn's first actions asked on the moving legs (refused or cut)
      {
        id: 'locomotionMoving',
        params: { animationShowcaseView: 'locomotion' },
        reason: "The locomotion row moving, 6 s into its script's legs",
        probeSteps: 540,
        events: SHOWCASE_ACTION_EVENTS,
      },
      // p402 Phase 4: the locomotion row from its legs' way to the hill, the copies walking down
      // its steps at the probe, each foot on its tread (FOOT_IK's casts)
      {
        id: 'locomotionHill',
        params: { animationShowcaseView: 'locomotion', animationShowcaseLegs: 'hill' },
        reason: 'The locomotion row walking over the hill, the feet on its steps',
        probeSteps: 530,
      },
      // p404 Phase 4: the locomotion row at the ledge's side face, unarmed, turned to it at the
      // probe: both hands on it (HAND_IK's wall)
      {
        id: 'locomotionWall',
        params: {
          animationShowcaseView: 'locomotion',
          animationShowcaseLegs: 'wall',
          animationShowcaseStance: 'UNARMED',
          animationShowcaseActions: 'off',
        },
        reason: 'The locomotion row braced on the ledge’s side face, both hands on it',
        // The brace holds from about 10.1 s to 13.1 s of the script (the look in the Windows Chrome)
        probeSteps: 700,
        // By 700-840 steps the scene tells 4,000-4,700 events, up to the test bridge's ring (4096):
        // the clips' events alone (about 2,280), the notifies counted by the other runs
        events: {
          channels: ['animation.clipEvent'],
          reason:
            "the clips' loops' wraps and ONCE ends (the notifies would overflow the recorder)",
        },
      },
      // p405 Phase 4: the legs from the way to the circles (`?animationShowcaseLegs=lean`); at the
      // probe: the jog round the big circle turning left, the visual leaning into the turn
      {
        id: 'locomotionLean',
        params: {
          animationShowcaseView: 'locomotion',
          animationShowcaseLegs: 'lean',
          animationShowcaseStance: 'UNARMED',
          animationShowcaseActions: 'off',
        },
        reason: 'The locomotion row jogging round a circle, the visuals leaning into the turn',
        probeSteps: 560,
        events: {
          channels: ['animation.clipEvent'],
          reason:
            "the clips' loops' wraps and ONCE ends (the notifies would overflow the recorder)",
        },
      },
    ],
    debugger: { tabs: ['animationControls'] },
  },
  // p385 Phase 5: the Character example's two looks of one character, the capsule (the default,
  // its Hub image) and the mannequin on the toolkit's locomotion graph; the same body either way
  exampleCharacter: {
    variants: [
      { id: 'capsule', params: {}, reason: 'The capsule, the example’s default look' },
      {
        id: 'mannequin',
        params: { exampleCharacterLook: 'mannequin' },
        reason: 'The Ækasha mannequin on the humanoidLocomotion graph (the HUD’s Look switch)',
      },
    ],
  },
  // p386 Phase 6: the upper body's example. The draw takes 1 s, so at the probe (2 s) the drawn
  // variant's pistol is in the hand, the body turned to its first target and the gun aimed at it
  exampleArmedCharacter: {
    variants: [
      { id: 'holstered', params: {}, reason: 'The pistol in its holster, the example’s start' },
      {
        id: 'drawn',
        params: { exampleArmedCharacterDrawn: 'true' },
        reason: 'The stance, the aim layer, AIM_YAW and the body turned in the step',
      },
      // p404 Phase 5
      {
        id: 'rifle',
        params: { exampleArmedCharacterDrawn: 'true', exampleArmedCharacterGun: 'rifle' },
        reason: 'The rifle drawn from the back, shouldered, the left palm on its handguard',
      },
    ],
  },
  // p401 Phase 5: the IK example. At the probe (2 s) the claw has eased from the idle's grip point
  // to its hover over the ring (about 1 s), pointed straight down by the graph's three CHAIN_IKs
  exampleIkReach: {
    variants: [
      { id: 'hover', params: {}, reason: 'The claw open over the ring, the example’s start' },
      {
        id: 'held',
        params: { exampleIkReachHeld: 'true' },
        reason: 'A block on the grip socket in the closed claw (the fingers’ layer), hovering',
      },
    ],
  },
  // p379 Phase 4: the engine events' example. 5 s: the walker stands to 0.5 s, walks (a print per
  // foot notify), jumps at 3 s and lands about 0.7 s later, and walks again; the counts are the
  // footprints' notifies, the landing's step events and the app's own channel, one per print
  exampleEvents: {
    probeSteps: 300,
    events: {
      channels: ['animation.notify', 'character.stepEvent', 'app.footstepCount'],
      reason:
        "the walker's foot notifies, its take-off and landing, and the app's channel the footprints' listener emits once per print",
    },
  },
  propAnimation: {
    // 5 s: the left chest opens (steps 30-90, its rider carried up) and closes (150-200), the
    // middle chest's rattling lid throws the crate (the hash's one dynamic body) off by step 100
    probeSteps: 300,
  },
  characterCourse: {
    // 10 s: every station's scripted character runs its script (the longest, the slopes' ten
    // jumps and the box stack's, end by about 8 s)
    probeSteps: 600,
    unstableHash: {
      reason:
        "in the worker targets its characters aren't deterministic (they tick on the main thread against the latched snapshot and async casts: p428) and push the hashed bodies around",
      configs: ['workerSab', 'workerMsg'],
    },
  },
  thirdPersonGymScene: {
    // 10 s of the input script: the two players walk, turn, run, crouch and jump, the dummy loops
    probeSteps: 600,
    inputScript: 'thirdPersonGymScene',
    // p402 Phase 4: the course (the scene's input script, the debugger's run) and the built stairs
    // (the player on the toolkit graph walked up them at their right side, turned on the landing,
    // walked down to the lowest steps (a Suzanne rests at their foot), run up, turned, and walked
    // down again: the probe at 9.5 s mid-flight, each foot on its own step through the feet-only
    // colliders under the ramp the body walks)
    variants: [
      { id: 'course', params: {}, reason: "The gym's course: walks, turns, runs, crouches, jumps" },
      {
        id: 'stairs',
        params: {},
        reason:
          "The player up and down the built stairs, the feet on the steps under the body's ramp",
        inputScript: 'thirdPersonGymStairs',
        probeSteps: 570,
        debugger: false,
      },
      // p406 Phase 0 spike (docs/plans/p406_ragdoll.md, Section 3): a visual ragdoll leaves the
      // gym's hash alone. The base is the gym without characters (deterministic in all three
      // targets); the ragdoll's bodies are left out of the probe (`excludeFromProbe`)
      {
        id: 'spikeBase',
        params: { gymCharacters: 'off' },
        reason: 'The gym without characters: the visual ragdoll runs’ base',
        debugger: false,
      },
      {
        id: 'spikeVisualCorner',
        params: { gymCharacters: 'off', ragdollSpike: 'visualCorner' },
        reason: 'A visual ragdoll lying in the ground’s corner, 90 m out',
        debugger: false,
        sameHashAs: {
          run: 'thirdPersonGymScene@spikeBase',
          reason: 'a visual ragdoll away from everything changes no other body',
        },
      },
      {
        id: 'spikeVisualProps',
        params: { gymCharacters: 'off', ragdollSpike: 'visualProps' },
        reason: 'A visual ragdoll dropped through the falling cube and Suzannes',
        debugger: false,
        sameHashAs: {
          run: 'thirdPersonGymScene@spikeBase',
          reason: 'the contact-pair hook keeps a visual ragdoll off the dynamic props',
        },
      },
      // p406 Phase 3: the Ækasha mannequin's VISUAL ragdoll through aekasha/animation's API,
      // started at 1 s of every 7 and stopped at 6 s (a 0.3 s blend back)
      {
        id: 'spikeVisualMannequin',
        params: { gymCharacters: 'off', ragdollSpike: 'mannequin' },
        reason: 'The mannequin’s visual ragdoll lying at 10 s, 2 s into its second fall',
        debugger: false,
        sameHashAs: {
          run: 'thirdPersonGymScene@spikeBase',
          reason: 'a visual ragdoll through the API changes no other body',
        },
      },
      {
        id: 'spikeMannequinBlend',
        params: { gymCharacters: 'off', ragdollSpike: 'mannequin' },
        reason: 'The mannequin a third into its blend back from the ragdoll (6.1 s)',
        probeSteps: 366,
        debugger: false,
      },
      // p406 Phase 4: a character's SIMULATED ragdoll through the hand-off, the mannequin on the
      // toolkit graph knocked down at 1 s (backward), 11 s (forward) and 21 s (to the side),
      // getting up at rest each time (the capsule detached, placed at the get-up, the graph's
      // get-up by side): on its back from steps 320 and 883, on its front from 1378 (its get-up
      // ends at about 1495); the probe at 27 s, 2 s into the idle after it. Its character path
      // hash and the probe hash (the ragdoll's bodies) are the check on MAIN_THREAD; in the
      // worker targets neither is deterministic (the character's tick, p428: the scene's
      // unstableHash)
      {
        id: 'spikeCharacterSimulated',
        params: {
          gymCharacters: 'off',
          ragdollSpike: 'character',
          ragdollSpikeCharacter: 'simulated',
        },
        reason:
          'The mannequin character’s SIMULATED ragdoll knocked down three times, getting up at rest from its back twice, then its front',
        probeSteps: 1620,
        debugger: false,
      },
      {
        id: 'spikeCourseVisual',
        params: { ragdollSpike: 'visualCorner' },
        reason: 'The course with a visual ragdoll in the corner',
        debugger: false,
        sameHashAs: {
          run: 'thirdPersonGymScene@course',
          reason: 'a visual ragdoll changes neither the bodies nor the characters’ paths',
          // The course's hash isn't deterministic in the worker targets (its characters, p428)
          configs: ['mainThread'],
        },
      },
      // p406 Phase 5: the course with the player's tumbles shown as its VISUAL ragdoll
      // (`setRagdollOnTumble`, pooled after every other body): the capsule tumbles as it would,
      // so the bodies' and the characters' paths are the course's
      {
        id: 'spikeTumbleCourse',
        params: { ragdollSpike: 'tumble' },
        reason: "The course with the player's tumble shown as its VISUAL ragdoll",
        debugger: false,
        sameHashAs: {
          run: 'thirdPersonGymScene@course',
          reason: 'a tumble shown as a VISUAL ragdoll changes neither the bodies nor the paths',
          // The course's hash isn't deterministic in the worker targets (its characters, p428)
          configs: ['mainThread'],
        },
      },
      // p406 Phase 5: a character's SIMULATED death (`startRagdollDeathAsync` at a step: the
      // toolkit graph's `death` to its `ragdoll` notify, then the bodies from the clip's pose) at
      // 2 s, frozen where it lies, revived at the ragdoll at 8 s; again at 14 s, asleep, the probe
      // at 18 s with the corpse lying. Its character path hash (the capsule held, detached, placed
      // for the get-up) and the probe hash (the sleeping bodies) are the check on MAIN_THREAD; the
      // worker targets' aren't deterministic (the character's tick, p428)
      {
        id: 'spikeDeathSimulated',
        params: { gymCharacters: 'off', ragdollSpike: 'death', ragdollSpikeCharacter: 'simulated' },
        reason: 'The mannequin character’s SIMULATED death, frozen, then revived at the ragdoll',
        probeSteps: 1080,
        debugger: false,
      },
      // Section 4 (i250, pooled or created): a simulated ragdoll lying from the load, and one
      // starting to fall at step 300, pooled (disabled since the load) or created then; the probe
      // at step 900, 10 s after it starts. Compared across targets and runs by hand (the plan's
      // V3); the gated create on MAIN_THREAD must make the world the create inside the step does
      {
        id: 'spikePool',
        params: { gymCharacters: 'off', ragdollSpike: 'pool' },
        reason: 'A pooled ragdoll enabled at step 300 beside one lying since the load',
        probeSteps: 900,
        debugger: false,
      },
      {
        id: 'spikeCreate',
        params: { gymCharacters: 'off', ragdollSpike: 'create' },
        reason:
          'A ragdoll made at step 300 beside one lying since the load (in the step on MAIN_THREAD, behind a step gate in the worker targets)',
        probeSteps: 900,
        debugger: false,
      },
      {
        id: 'spikeCreateGate',
        params: { gymCharacters: 'off', ragdollSpike: 'create', ragdollSpikeCreate: 'gate' },
        reason: 'The same ragdoll made behind a step gate at 300 on every target',
        probeSteps: 900,
        debugger: false,
        sameHashAs: {
          run: 'thirdPersonGymScene@spikeCreate',
          reason:
            'a create behind the gate before step 300 makes the world a create inside it does',
          // In the worker targets both runs take the gate
          configs: ['mainThread'],
        },
      },
    ],
    // Every engine tab with a scene's content, and the windows testDebugScene has no entity for
    debugger: {
      tabs: 'ALL',
      windows: [
        { name: 'physicsEntity', tab: 'physicsApiControls', row: 0 },
        { name: 'postFxPass', tab: 'postFxControls', row: 0 },
        { name: 'character', tab: 'charactersControls', row: 0 },
        {
          name: 'characterState',
          tab: 'charactersControls',
          row: 0,
          // The gym's action map binds Enter (jump): it leaves it to the focused button (p806 D12)
          press: ['Open character state window'],
        },
      ],
    },
    unstableHash: {
      reason:
        "in the worker targets its characters aren't deterministic (they tick on the main thread against the latched snapshot and async casts: p428) and push the hashed bodies around",
      configs: ['workerSab', 'workerMsg'],
    },
  },
  // p845 Phase 6: physics objects declared in the scene JSON (meshes' `physics`, `physicsBodies`,
  // `joints`), and the same objects made in code. 4 s: the stack has fallen, the door is at its
  // limit and the rope has swung back
  physicsJson: { probeSteps: 240 },
  physicsJsonCode: {
    probeSteps: 240,
    sameHashAs: {
      run: 'physicsJson',
      reason:
        "the same bodies, places, app ids and creation order as physicsJson's JSON: the data path makes what code makes, to the bit",
    },
  },
  textureArrays: {
    allowedErrors: [
      {
        pattern:
          /^\[console\.error\] Could not load texture array "textureArrays\/(noOutputFallback|noOutput|layerCountMismatch)"/,
        reason:
          'The scene tests how loadTextureAsync fails for a texture array asset (it logs "Expected: the next 3 errors" first)',
      },
    ],
  },
  textureAtlases: {
    allowedErrors: [
      {
        pattern:
          /^\[console\.error\] Could not load texture atlas slot "textureAtlases\/(noOutputFallback|noOutput|tooManyLevels|droppedPlusStored|sizeMismatch|fullChainAsProtected)"/,
        reason:
          'The scene tests how loadTextureAsync fails for an atlas slot (it logs "Expected: the next 6 errors" first)',
      },
    ],
  },
};
