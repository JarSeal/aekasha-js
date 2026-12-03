// Type imports only: the asset pipeline imports this file in Node
import type { AppConfig } from 'aekasha';

const config: AppConfig = {
  // The debug keys, a list per view (only the active view's keys run) and one for production
  // test mode. A key is changed by its id (only the given fields change, `enabled: false` turns
  // it off), any other id adds a key (needs `chord` and `fn`), and `replaceDefaults: true` keeps
  // only the listed keys:
  // debugKeyBindings: {
  //   runtimeView: { keys: [{ id: 'sc-toggle-debug-drawer', chord: { key: 'j' } }] },
  //   materialEditorView: { keys: [{ id: 'sc-toggle-profiler', enabled: false }] },
  //   prodTest: { keys: [{ id: 'sc-prod-test-stop', chord: { key: 'F5', shift: true } }] },
  // },
  // The browser's own key and mouse behaviours the app prevents (by id, `false` prevents; the
  // object form sets prod, prodTest and debug apart). `browserKeyboardLock` lets the prevented tab
  // and window keys reach the page in fullscreen (Chromium only), and `fullscreenOnFirstInput`
  // goes fullscreen on the first click or key press:
  // browserKeyboardLock: true,
  // fullscreenOnFirstInput: { prodTest: true },
  // defaultBrowserBehavior: {
  //   RIGHT_CLICK_CANVAS: false,
  //   TEXT_SELECTION: true,
  //   MOD_WHEEL_ZOOM: false,
  //   MOD_A: false,
  //   MOD_S: false,
  //   MOD_P: false,
  //   MOD_D: false,
  //   MOD_W: false,
  // },
  physics: {
    enabled: true,
    worldStepEnabled: true,
    visualizerEnabled: false,
    gravity: { x: 0, y: -9.81, z: 0 },
    timestep: 60,
    solverIterations: 10,
    internalPgsIterations: 1,
    // 'RENDERER' for WORKER_THREAD; 'FIXED_PHYSICS' is only valid with 'MAIN_THREAD'.
    interpolationMode: 'RENDERER',
    workerTarget: 'WORKER_THREAD',
    useSAB: true,
  },
  // Per-state colors (0xrrggbb) for the physics collider wireframes, switched on per
  // entity from the Physics API debugger tab. Omit the whole section, or any single key,
  // to take the engine defaults instead.
  debugPhysicsWireframe: {
    colors: {
      disabled: 0x555555, // dark grey
      sensor: 0xb8a000, // dark yellow
      sleeping: 0x8b0000, // dark red
      kinematic: 0x2266ff, // blue
      fixed: 0xdddddd, // light grey
      awake: 0xff0000, // red
    },
    lineThickness: 1,
  },
  // Build-time asset optimization (KTX2 textures, meshopt geometry). Off passes the source
  // files through as they are, and needs no `ktx` encoder. Profiles are in assets.config.json.
  assets: {
    optimization: {
      enabled: true,
      textures: true,
      meshes: true,
    },
  },
  // Debug tools writing into the repo while `yarn dev` runs (debug env only). saveHistorySize:
  // the `__saveData` entries a save keeps per scene in an asset JSON (-1 = all, 0 = saving off);
  // gatherToasts: a toast with how a write's gather went; confirmWrites: a dialog lists every
  // write's files before they land. The Debug tools tab's "File server" folder overrides them
  // per browser.
  devFiles: {
    saveHistorySize: 20,
    gatherToasts: true,
    confirmWrites: false,
  },
  // #region device-capabilities (shown in the Hub: hub/pages/features/device-capabilities/)
  // The device capability check: measured at the boot (stored in this browser for 30 days, so a
  // later boot only fingerprints the device), its report read in index.ts' start. Advisory: the
  // engine applies none of it. The observer compares the game-like scenes' frames with the
  // benchmark's prediction and corrects it when they run clearly slower (the test and stress
  // scenes aren't what the reference frame stands for)
  deviceCapabilities: {
    runAtInit: true,
    observe: {
      enabled: true,
      sceneIds: ['thirdPersonGymScene', 'terrainShowcase', 'largeWorld'],
    },
  },
  // #endregion device-capabilities
  debugCamera: {
    position: { x: 3, y: 3, z: 1.5 },
    target: { x: 0, y: 0, z: 0 },
    fov: 60,
    near: 0.1,
    far: 1000,
    zoom: 1,
  },
};

export default config;
