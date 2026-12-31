import * as THREE from 'three/webgpu';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import {
  ComponentType,
  ECSSystemStage,
  getECSWorld,
  getEntityIdByAppId,
  getGeneratedAppData,
  getRootScene,
  lerror,
  llog,
  lwarn,
  registerOnSceneEnter,
  registerOnSceneExit,
  setMeshLod,
} from 'aekasha';
import type { ECSWorld } from 'aekasha';
import {
  ANIMATION_LOD_PRESET,
  onAnimationNotify,
  registerClipNotifies,
  setAnimationLod,
  unregisterClipNotifies,
} from 'aekasha/animation';
import type { AnimationLodDef } from 'aekasha/animation';
import { loadDebugModuleAsync } from 'aekasha/debug';
import {
  animateMixerCharacter,
  animateSpikeCharacter,
  bindBenchData,
  checkBenchPoses,
  createBenchCharacter,
  deleteBenchCharacter,
  writeSpikeBoneMatrices,
  type BenchCharacter,
  type BenchCheckPose,
  type BenchData,
  type BenchPath,
  type BenchPoseCheck,
  POSE_CHECK_LIMITS,
} from './animationBenchCharacters';
import {
  checkEnginePosesAsync,
  spawnEngineCharactersAsync,
  startEngineAnimating,
  type EngineCharacter,
} from './animationBenchEngine';
import { BODY_SPACING, spawnBodyCharactersAsync } from './animationBenchBodies';
import { startBodiesScript } from './animationBenchBodiesScript';
import { attachBenchGraphsAsync, startGraphAnimating } from './animationBenchGraph';
import {
  castSun,
  getCrowdPositions,
  spawnToolkitCharactersAsync,
  startToolkitAnimating,
  type ToolkitHands,
  type ToolkitModel,
} from './animationBenchToolkit';
import { spawnCreaturesAsync, startCreaturesAnimating } from './animationBenchCreatures';
import { startBenchView } from './animationBenchView';
import {
  spawnSpikeCharactersAsync,
  SPIKE_FIGURE,
  startSpikeAnimating,
} from './animationBenchWorkerSpike';
import {
  BENCH_CLIP_NAMES,
  computeBenchWeights,
  createBenchWeights,
  JOG_RING,
  RING_SIZE,
  WALK_RING,
  type BenchWorkload,
} from './animationBenchWorkload';

// p382 Phase 0's bench (p380 D1 measured): N copies of `ualMannequin` playing `ualHumanoid`'s clips
// (`animationBenchWorkload.ts`: two blend spaces, a crossfade, an upper-body layer) on one of six
// paths (`animationBenchCharacters.ts`): STATIC (the bind pose, the floor), MIXER (three's
// AnimationMixer), EVAL (the spike evaluator), EVAL_DIRECT (the spike, its bones' world matrices
// written directly), since Phase 5 ENGINE (the engine's own evaluator on spawned imports,
// `animationBenchEngine.ts`) and since p384 Phase 3 GRAPH (the workload as an animation graph on
// ENGINE's characters, driven by Facts, `animationBenchGraph.ts`), and since p388 Phase 1 TOOLKIT
// (the toolkit's `humanoidLocomotion` graph on one of the three test characters, scripted Facts,
// `animationBenchToolkit.ts`: `?animBenchModel=aekasha|ual|mpfb`, `?animBenchShadow=true`,
// `?animBenchSpread=grid|crowd`), and CHARACTERS (TOOLKIT's characters on dynamic character bodies
// moved by a step script, `animationBenchBodies.ts`: the fact source and the physics too; its
// worker target the page's, `AEK_debugPhysicsApiBoot`).
// p388 Phase 4 section 3 on TOOLKIT and CHARACTERS: `?animBenchLod=preset|<an AnimationLodDef as
// JSON>` puts each character on that animation LOD, `?animBenchView=true` is the view mode
// (`animationBenchView.ts`: a dolly through the crowd, the characters tinted by their rates), and
// `?animBenchPadMs=` busy-waits that long in each frame's update (does the GPU figure follow the
// CPU frame?).
// p388 Phase 6: WORKER_SPIKE (D14's spike, `animationBenchWorkerSpike.ts`): TOOLKIT's characters
// evaluated in a module worker, the Facts posted and the poses read back through shared memory.
// p405 Phase 3: CREATURES (`animationBenchCreatures.ts`): the toolkit's tentacle graph on N tentacles,
// its SPRING_CHAIN on or (`?animBenchSprings=off`) off.
// `?animBenchPath=static|mixer|eval|eval-direct|engine|graph|toolkit|characters|worker-spike|creatures`,
// `?animBenchCount=` (1-400), `?animBenchWorkload=full|blend|single`, `?animBenchNotifies=true`
// (ENGINE and GRAPH, p379 Phase 2: footstep notifies on the walk and jog clips, one listener).
//
// Phase 0 came before the import path skinned (p382 Phase 2), so the spike's paths load the encoded
// outputs themselves (the development data's `__url`) with three's GLTFLoader, and their characters
// are three objects, not entities (the pose check's references too, on every path). One system in APP_RENDER_SYNC at p380 D3's animation slot does every character's
// work, timed: the animation (`animMs`), then the matrices (`matricesMs`): three's traversal of
// each character (`updateMatrixWorld`), or EVAL_DIRECT's own bone matrices. The characters sit in a
// container whose `updateMatrixWorld` does nothing, so the render's traversal of the scene doesn't
// repeat it. The skeletons' updates stay three's (its skinning node, in the render): the same
// work on every path, in the CPU frame. The measuring is `_dbg__animationBench.ts`'s.

export const ANIMATION_BENCH_SCENE_ID = 'animationBench';
const CAMERA_APP_ID = 'animationBenchCamera';
const SUN_APP_ID = 'animationBenchSun';
const CHARACTER_ID = 'ualMannequin';
const LIBRARY_ID = 'ualHumanoid';
const SYSTEM_ID = 'animationBench:animate';
const PAD_SYSTEM_ID = 'animationBench:pad';
/** p380 D3's `APP_RENDER_SYNC_ORDER.ANIMATION` (Phase 2 adds it) */
const ANIMATION_ORDER = -0.4;
const SPACING = 1.4;
const MAX_COUNT = 400;

const BENCH_PATHS: Record<string, BenchPath> = {
  static: 'STATIC',
  mixer: 'MIXER',
  eval: 'EVAL',
  'eval-direct': 'EVAL_DIRECT',
  engine: 'ENGINE',
  graph: 'GRAPH',
  toolkit: 'TOOLKIT',
  characters: 'CHARACTERS',
  'worker-spike': 'WORKER_SPIKE',
  creatures: 'CREATURES',
};
const BENCH_MODELS: Record<string, ToolkitModel> = {
  aekasha: 'AEKASHA',
  ual: 'UAL',
  mpfb: 'MPFB',
};
/** Where the characters stand: a grid in front of the camera, or a third-person crowd around it
 * (TOOLKIT) */
export type BenchSpread = 'GRID' | 'CROWD';
const BENCH_WORKLOADS: Record<string, BenchWorkload> = {
  full: 'FULL',
  blend: 'BLEND',
  single: 'SINGLE',
};

export const animationBenchSettings = {
  path: 'EVAL' as BenchPath,
  count: 10,
  workload: 'FULL' as BenchWorkload,
  notifies: false,
  /** TOOLKIT's test character */
  model: 'UAL' as ToolkitModel,
  /** TOOLKIT: the sun casts, and the characters */
  shadow: false,
  /** TOOLKIT: the graph's AIM_IK and LOOK_AT run, their targets written each frame */
  ik: false,
  spread: 'GRID' as BenchSpread,
  /** The physics worker target the page booted with (CHARACTERS): the debug boot override's, else
   * the app's config (`src/CONFIG.ts`'s, the worker) */
  physicsTarget: 'WORKER_THREAD',
  /** TOOLKIT and CHARACTERS: the characters' animation LOD (null: none) */
  lod: null as AnimationLodDef | null,
  /** Its name for the probe: 'none', 'preset' or 'custom' */
  lodName: 'none',
  /** The view mode: the dolly and the tints, or (`still`) the tints alone */
  view: false,
  viewStill: false,
  /** A busy wait in each frame's update, ms */
  padMs: 0,
  /** TOOLKIT: the mesh level every character shows (0: the base, nothing forced) */
  meshLevel: 0,
  /** CHARACTERS: the floor of the graph's `FOOT_IK` and `LIMB_CLAMP` (`CASTS` the toolkit graph's
   * own; `RAY` a copy on the floor ray's plane, for the casts' cost: p402 Phase 5) */
  feet: 'CASTS' as 'CASTS' | 'RAY',
  /** TOOLKIT and CHARACTERS: the graph's hands (p404 Phase 7): `OFF` a copy without its `HAND_IK`s,
   * `ON` the graph as it is with no hand target set, `SET` with the pistol's (`holster`,
   * `supportGrip`) */
  hands: 'ON' as ToolkitHands,
  /** CREATURES: the tentacle graph's SPRING_CHAIN (p405 Phase 3: `false` a copy without it) */
  springs: true,
};

/** Whether the path is on the toolkit graph (TOOLKIT, CHARACTERS, WORKER_SPIKE) */
const isToolkitPath = () =>
  animationBenchSettings.path === 'TOOLKIT' ||
  animationBenchSettings.path === 'CHARACTERS' ||
  animationBenchSettings.path === 'WORKER_SPIKE';

/** The grid's spacing (m): the characters' circles apart on CHARACTERS */
const getSpacing = () => (animationBenchSettings.path === 'CHARACTERS' ? BODY_SPACING : SPACING);

/** The physics boot override the bench sets (`Config.ts`' `DEBUG_PHYSICS_API_BOOT_LS_KEY`) */
const readPhysicsTarget = () => {
  try {
    const boot = JSON.parse(localStorage.getItem('AEK_debugPhysicsApiBoot') ?? '{}') as {
      workerTarget?: string;
    };
    return boot.workerTarget ?? 'WORKER_THREAD';
  } catch {
    return 'WORKER_THREAD';
  }
};

/** The last frame's figures and the load's facts, for the probe */
export const animationBenchState = {
  characters: [] as BenchCharacter[],
  /** ENGINE's and GRAPH's characters (the other paths' are `characters`) */
  engineCharacters: [] as EngineCharacter[],
  data: null as BenchData | null,
  poseCheck: null as BenchPoseCheck | null,
  /** Seconds of animation played (the frame deltas' sum) */
  clock: 0,
  /** `driveMs`: ENGINE's weight writes or GRAPH's Facts, before the animation (0 on the other
   * paths) */
  frame: { animMs: 0, matricesMs: 0, driveMs: 0, notifies: 0 },
  /** TOOLKIT: three's `skeleton.update` calls this frame, summed by their wrappers and zeroed by the
   * probe at the frame's end: [ms, calls, the running call's start] (a typed array: no boxed
   * double a call) */
  skeletonMs: new Float64Array(3),
  /** What the notifies' listener read (`?animBenchNotifies=true`), kept so the read stays */
  notifyRead: 0,
  /** WORKER_SPIKE's figures this frame (`SPIKE_FIGURE`; zeros on the other paths) */
  spike: new Float64Array(SPIKE_FIGURE.LENGTH),
};

const exitTasks: (() => void)[] = [];
/** Run at this load's enter, after the camera's placing (the load creates its lights after the
 * scene code) */
const enterTasks: (() => void)[] = [];
/** Runs `fn` when this load of the scene exits (registerOnSceneExit keeps one function a scene). */
export const onAnimationBenchExit = (fn: () => void) => {
  exitTasks.push(fn);
};

const readUrlOverrides = () => {
  const params = new URLSearchParams(window.location.search);
  const s = animationBenchSettings;
  s.path = BENCH_PATHS[params.get('animBenchPath') ?? ''] ?? 'EVAL';
  s.workload = BENCH_WORKLOADS[params.get('animBenchWorkload') ?? ''] ?? 'FULL';
  const count = Number(params.get('animBenchCount'));
  s.count = count > 0 ? Math.min(Math.round(count), MAX_COUNT) : 10;
  s.notifies = params.get('animBenchNotifies') === 'true';
  s.model = BENCH_MODELS[params.get('animBenchModel') ?? ''] ?? 'UAL';
  s.shadow = params.get('animBenchShadow') === 'true';
  s.ik = s.path === 'TOOLKIT' && params.get('animBenchIk') === 'true';
  s.spread = isToolkitPath() && params.get('animBenchSpread') === 'crowd' ? 'CROWD' : 'GRID';
  s.physicsTarget = readPhysicsTarget();
  const lod = isToolkitPath() ? params.get('animBenchLod') ?? 'none' : 'none';
  s.lodName = lod === 'none' || lod === 'preset' ? lod : 'custom';
  s.lod =
    lod === 'none'
      ? null
      : lod === 'preset'
        ? ANIMATION_LOD_PRESET
        : (JSON.parse(lod) as AnimationLodDef);
  const view = isToolkitPath() ? params.get('animBenchView') : null;
  s.view = view === 'true' || view === 'still';
  s.viewStill = view === 'still';
  const padMs = Number(params.get('animBenchPadMs'));
  s.padMs = padMs > 0 ? padMs : 0;
  const meshLevel = Number(params.get('animBenchMeshLevel'));
  s.meshLevel = isToolkitPath() && Number.isInteger(meshLevel) && meshLevel > 0 ? meshLevel : 0;
  s.feet = s.path === 'CHARACTERS' && params.get('animBenchFeet') === 'ray' ? 'RAY' : 'CASTS';
  const hands = params.get('animBenchHands');
  s.hands =
    (s.path === 'TOOLKIT' || s.path === 'CHARACTERS') && (hands === 'off' || hands === 'set')
      ? hands === 'off'
        ? 'OFF'
        : 'SET'
      : 'ON';
  s.springs = s.path !== 'CREATURES' || params.get('animBenchSprings') !== 'off';
};

/** A LOD on an instance's root whose every screen size picks mesh level `level` (p388 Phase 5:
 * the MPFB human's `MpfbHuman__lod1` at 1): the levels before it are out of reach */
const forceMeshLevel = (entityId: number, level: number, world: ECSWorld) => {
  if (!world.hasComponent(entityId, ComponentType.ANIMATION)) {
    throw new Error("Animation bench: --mesh-levels is the toolkit path's (an instance's root).");
  }
  const levels = Array.from({ length: level + 1 }, (_, i) => ({
    screenSize: i < level ? Number.MAX_VALUE / 2 ** i : 0,
  }));
  void setMeshLod(entityId, { levels, hysteresis: 0 }, world);
  if (world.getComponent(entityId, ComponentType.LOD)?._levels.length !== level + 1) {
    throw new Error('Animation bench: a character refused its mesh level (lod() installed?).');
  }
};

/** TOOLKIT's and CHARACTERS' p388 Phase 4 settings once the characters are made: their mesh level
 * (Phase 5), their animation LOD, the view mode (at the enter, after the camera's placing) and the frame's pad */
const startLodExtras = (world: ECSWorld, characters: EngineCharacter[]) => {
  const { lod, view, padMs, meshLevel } = animationBenchSettings;
  if (meshLevel > 0) {
    for (const { entityId } of characters) forceMeshLevel(entityId, meshLevel, world);
  }
  if (lod) {
    for (const { entityId } of characters) {
      if (!setAnimationLod(entityId, lod, world)) {
        throw new Error('Animation bench: a character refused its animation LOD.');
      }
    }
  }
  if (view) {
    enterTasks.push(() =>
      onAnimationBenchExit(
        startBenchView(world, characters, CAMERA_APP_ID, animationBenchSettings.viewStill)
      )
    );
  }
  if (padMs > 0) {
    world.addSystem(
      ECSSystemStage.APP_LOGIC,
      PAD_SYSTEM_ID,
      () => {
        const end = performance.now() + padMs;
        while (performance.now() < end) {
          // The pad: the CPU frame held as long as a heavier one's
        }
      },
      0
    );
    onAnimationBenchExit(() => world.removeSystem(PAD_SYSTEM_ID));
  }
};

/** ENGINE and GRAPH with `?animBenchNotifies=true`: two footstep notifies with their bones on each
 * walk and jog clip (any weight: a blend tells each of its clips'), and one listener that counts
 * them and reads their weight and bone */
const startNotifies = () => {
  const clips = BENCH_CLIP_NAMES.slice(WALK_RING, JOG_RING + RING_SIZE).map((name) => ({
    importId: LIBRARY_ID,
    name,
  }));
  for (const clip of clips) {
    registerClipNotifies(clip, [
      { name: 'footL', time: 0.1, bone: 'foot_l' },
      { name: 'footR', time: 0.5, bone: 'foot_r' },
    ]);
  }
  const state = animationBenchState;
  const off = onAnimationNotify(({ weight, boneIndex }) => {
    state.frame.notifies++;
    state.notifyRead += weight + boneIndex;
  });
  onAnimationBenchExit(() => {
    off();
    for (const clip of clips) unregisterClipNotifies(clip);
  });
};

/** An import's encoded output, parsed by three's GLTFLoader (the development data's `__url`) */
const loadGLTFAsync = async (id: string): Promise<GLTF> => {
  const imports = getGeneratedAppData().importedAssets as
    | Record<string, { __url?: string } | undefined>
    | undefined;
  const url = imports?.[id]?.__url;
  if (!url) throw new Error(`Animation bench: no output URL for the import "${id}".`);
  return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
};

/** The grid's columns and rows (`getPositions` centres it on the origin) */
const getGrid = (count: number) => {
  const columns = Math.ceil(Math.sqrt(count));
  return { columns, rows: Math.ceil(count / columns) };
};

/** In front of the grid (the characters face +z), far enough to frame all of it */
const placeCamera = (world: ECSWorld) => {
  const cameraId = getEntityIdByAppId(CAMERA_APP_ID, world);
  if (cameraId === undefined) {
    lwarn(`Animation bench: no camera '${CAMERA_APP_ID}'.`);
    return;
  }
  const eye = new THREE.PerspectiveCamera();
  if (animationBenchSettings.spread === 'CROWD') {
    // A third-person view: behind and above a player at the origin, looking down -z
    eye.position.set(0, 2.2, 4);
    eye.lookAt(0, 1, -4);
  } else {
    const { columns, rows } = getGrid(animationBenchSettings.count);
    const size = Math.max(columns, rows) * getSpacing();
    eye.position.set(0, 1.2 + size * 0.45, 2.5 + size * 1.1);
    eye.lookAt(0, 0.9, 0);
  }
  world.setTransform(cameraId, {
    pos: { x: eye.position.x, y: eye.position.y, z: eye.position.z },
    rot: eye.quaternion,
  });
};

/** The characters' container: the render's traversal of the scene stops here (the bench's system
 * updates each character's matrices itself, timed) */
const createContainer = () => {
  const container = new THREE.Group();
  container.name = 'animationBenchCharacters';
  container.updateMatrixWorld = () => undefined;
  return container;
};

const startAnimating = (world: ECSWorld, data: BenchData, characters: BenchCharacter[]) => {
  const { path, workload } = animationBenchSettings;
  const weights = createBenchWeights();
  const state = animationBenchState;
  state.clock = 0;
  world.addSystem(
    ECSSystemStage.APP_RENDER_SYNC,
    SYSTEM_ID,
    (_world, dt) => {
      const start = performance.now();
      state.clock += dt;
      // The clock and the delta reach each character in the weights' fields, not as arguments
      weights.time = state.clock;
      weights.dt = dt;
      if (path !== 'STATIC') {
        for (let i = 0; i < characters.length; i++) {
          const character = characters[i];
          computeBenchWeights(workload, character.index, weights);
          if (path === 'MIXER') animateMixerCharacter(character, weights);
          else animateSpikeCharacter(data, character, weights);
        }
      }
      const animated = performance.now();
      for (let i = 0; i < characters.length; i++) {
        if (path === 'EVAL_DIRECT') writeSpikeBoneMatrices(data, characters[i]);
        else characters[i].root.updateMatrixWorld();
      }
      state.frame.animMs = animated - start;
      state.frame.matricesMs = performance.now() - animated;
    },
    ANIMATION_ORDER
  );
  onAnimationBenchExit(() => world.removeSystem(SYSTEM_ID));
};

/** The measuring module (the debug env: the scene is a debug scene) */
const installProbeAsync = async (world: ECSWorld) => {
  const probe = await loadDebugModuleAsync(
    () => import('./_dbg__animationBench'),
    false,
    'Animation bench probe'
  );
  probe?.current?.installAnimationBenchProbe(world);
};

const mm = (metres: number) => `${(metres * 1000).toFixed(3)} mm`;

/** Logs the pose check (warned over a bar) */
const logPoseCheck = () => {
  const { exact, workload, poses } = animationBenchState.poseCheck!;
  const limits = POSE_CHECK_LIMITS;
  const isOver =
    Math.max(exact.eval, exact.evalDirect, exact.engine ?? 0) > limits.exact ||
    Math.max(workload.eval, workload.evalDirect, workload.engine ?? 0) > limits.workload;
  const s = animationBenchSettings;
  const engine =
    exact.engine === null
      ? ''
      : ` ENGINE: exact ${mm(exact.engine)} from the mixer, the workload's ${workload.engine === null ? 'n/a (the layer plays whole)' : mm(workload.engine)} from EVAL.`;
  (isOver ? lwarn : llog)(
    `Animation bench: ${s.count} × ${s.path} (${s.workload}). ` +
      `The bones' largest gap from the mixer over ${poses} poses: exact EVAL ${mm(exact.eval)}, EVAL_DIRECT ${mm(exact.evalDirect)} ` +
      `(bar ${mm(limits.exact)}); the workload's EVAL ${mm(workload.eval)}, EVAL_DIRECT ${mm(workload.evalDirect)} ` +
      `(bar ${mm(limits.workload)}).${engine}`
  );
};

/** ENGINE: spawns the characters, then (after the load: a pose a frame, and the first load's
 * frames start after it) checks the engine's poses on the first one, starts the weights and the
 * brackets, and installs the probe */
const startEngineAsync = async (
  world: ECSWorld,
  data: BenchData,
  positions: THREE.Vector3[],
  checkPoses: BenchCheckPose[]
) => {
  const visit = { isCurrent: true };
  onAnimationBenchExit(() => (visit.isCurrent = false));
  const state = animationBenchState;
  const characters = await spawnEngineCharactersAsync(positions, {
    isCurrent: () => visit.isCurrent,
    playsClips: true,
  });
  if (!characters) return;
  state.engineCharacters = characters;
  onAnimationBenchExit(() => (state.engineCharacters = []));
  const { workload } = animationBenchSettings;
  const finishAsync = async () => {
    const gap = await checkEnginePosesAsync(
      world,
      data,
      characters[0],
      checkPoses,
      workload,
      onAnimationBenchExit
    );
    if (!visit.isCurrent) return;
    state.poseCheck!.exact.engine = gap.exact;
    state.poseCheck!.workload.engine = gap.workload;
    logPoseCheck();
    onAnimationBenchExit(startEngineAnimating(world, characters, workload, state.frame));
    await installProbeAsync(world);
  };
  finishAsync().catch((err: Error) => lerror(`Animation bench: ${err.message}`));
};

/** GRAPH: spawns the characters, puts them on the workload's graph, starts the Facts and the
 * brackets, and installs the probe (no pose check: the spike's is logged alone) */
const startGraphAsync = async (world: ECSWorld, positions: THREE.Vector3[]) => {
  const visit = { isCurrent: true };
  onAnimationBenchExit(() => (visit.isCurrent = false));
  const state = animationBenchState;
  const characters = await spawnEngineCharactersAsync(positions, {
    isCurrent: () => visit.isCurrent,
    playsClips: false,
  });
  if (!characters) return;
  state.engineCharacters = characters;
  onAnimationBenchExit(() => (state.engineCharacters = []));
  const { workload } = animationBenchSettings;
  const isAttached = await attachBenchGraphsAsync(characters, workload, world);
  if (!visit.isCurrent) return;
  if (!isAttached) throw new Error('Animation bench: a character refused the graph.');
  onAnimationBenchExit(startGraphAnimating(world, characters, workload, state.frame));
  await installProbeAsync(world);
};

/** TOOLKIT: spawns the characters on the toolkit graph, starts the script's Facts and the
 * brackets, and installs the probe (no pose check, no spike data) */
const startToolkitAsync = async (world: ECSWorld, positions: THREE.Vector3[]) => {
  const visit = { isCurrent: true };
  onAnimationBenchExit(() => (visit.isCurrent = false));
  const state = animationBenchState;
  const spawned = await spawnToolkitCharactersAsync(world, positions, animationBenchSettings, {
    isCurrent: () => visit.isCurrent,
    skeletonMs: state.skeletonMs,
  });
  if (!spawned) return;
  const { characters, reach } = spawned;
  if (animationBenchSettings.shadow) {
    enterTasks.push(() => castSun(world, getEntityIdByAppId(SUN_APP_ID, world), reach + 2));
  }
  state.engineCharacters = characters;
  onAnimationBenchExit(() => (state.engineCharacters = []));
  startLodExtras(world, characters);
  onAnimationBenchExit(
    startToolkitAnimating(world, characters, state.frame, false, animationBenchSettings.ik)
  );
  await installProbeAsync(world);
};

/** CHARACTERS: makes the characters on bodies, starts their step script, the app's Facts and the
 * brackets, and installs the probe */
const startCharactersAsync = async (world: ECSWorld, positions: THREE.Vector3[]) => {
  const visit = { isCurrent: true };
  onAnimationBenchExit(() => (visit.isCurrent = false));
  const state = animationBenchState;
  const spawned = await spawnBodyCharactersAsync(world, positions, animationBenchSettings, {
    isCurrent: () => visit.isCurrent,
    skeletonMs: state.skeletonMs,
  });
  if (!spawned) return;
  const { characters, runners, reach } = spawned;
  if (animationBenchSettings.shadow) {
    enterTasks.push(() => castSun(world, getEntityIdByAppId(SUN_APP_ID, world), reach + 4));
  }
  state.engineCharacters = characters;
  onAnimationBenchExit(() => (state.engineCharacters = []));
  startLodExtras(world, characters);
  onAnimationBenchExit(startBodiesScript(world, runners));
  onAnimationBenchExit(startToolkitAnimating(world, characters, state.frame, true));
  await installProbeAsync(world);
};

/** WORKER_SPIKE: spawns TOOLKIT's characters without a graph, starts the worker evaluating them,
 * the Facts' posting and the poses' read-back in TOOLKIT's brackets, and installs the probe */
const startWorkerSpikeAsync = async (world: ECSWorld, positions: THREE.Vector3[]) => {
  if (animationBenchSettings.lod) {
    throw new Error('Animation bench: the worker spike evaluates every frame (no --lod).');
  }
  const visit = { isCurrent: true };
  onAnimationBenchExit(() => (visit.isCurrent = false));
  const state = animationBenchState;
  const spike = await spawnSpikeCharactersAsync(world, positions, animationBenchSettings, {
    isCurrent: () => visit.isCurrent,
    skeletonMs: state.skeletonMs,
  });
  if (!spike) return;
  if (animationBenchSettings.shadow) {
    enterTasks.push(() => castSun(world, getEntityIdByAppId(SUN_APP_ID, world), spike.reach + 2));
  }
  state.engineCharacters = spike.characters;
  onAnimationBenchExit(() => (state.engineCharacters = []));
  startLodExtras(world, spike.characters);
  onAnimationBenchExit(startSpikeAnimating(world, spike, state.frame, state.spike));
  await installProbeAsync(world);
};

/** CREATURES (p405 Phase 3): spawns the tentacles on the toolkit's tentacle graph (or its copy
 * without the spring), starts the strikes and the wind in the brackets, and installs the probe */
const startCreaturesAsync = async (world: ECSWorld, positions: THREE.Vector3[]) => {
  const visit = { isCurrent: true };
  onAnimationBenchExit(() => (visit.isCurrent = false));
  const state = animationBenchState;
  const spawned = await spawnCreaturesAsync(world, positions, {
    springs: animationBenchSettings.springs,
    isCurrent: () => visit.isCurrent,
    skeletonMs: state.skeletonMs,
  });
  if (!spawned) return;
  state.engineCharacters = spawned.characters;
  onAnimationBenchExit(() => (state.engineCharacters = []));
  onAnimationBenchExit(startCreaturesAnimating(world, spawned.characters, state.frame));
  await installProbeAsync(world);
};

/** The characters' places: the grid, centred on the origin, or the crowd */
const getPositions = (count: number) => {
  const spacing = getSpacing();
  if (animationBenchSettings.spread === 'CROWD') {
    return getCrowdPositions(count, animationBenchSettings.path === 'CHARACTERS' ? spacing : 0);
  }
  const { columns, rows } = getGrid(count);
  const x0 = (-(columns - 1) * spacing) / 2;
  const z0 = (-(rows - 1) * spacing) / 2;
  return Array.from(
    { length: count },
    (_, i) =>
      new THREE.Vector3(x0 + (i % columns) * spacing, 0, z0 + Math.floor(i / columns) * spacing)
  );
};

/** A ground under the characters, removed with the scene */
const addGround = () => {
  const rootScene = getRootScene();
  if (!rootScene) throw new Error('Animation bench: no root scene.');
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2),
    new THREE.MeshLambertNodeMaterial({ color: '#5c6470' })
  );
  // Old paths unchanged: the bench's sun casts only with `?animBenchShadow=true`
  ground.receiveShadow = animationBenchSettings.shadow;
  rootScene.add(ground);
  onAnimationBenchExit(() => {
    ground.removeFromParent();
    ground.geometry.dispose();
    ground.material.dispose();
  });
  return rootScene;
};

/** Disposes what the template owns, which every clone shares */
const disposeTemplate = (template: THREE.Object3D) => {
  template.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      material.dispose();
    }
  });
};

export const scene = async () => {
  const world = getECSWorld();
  exitTasks.length = 0;
  enterTasks.length = 0;
  registerOnSceneExit(ANIMATION_BENCH_SCENE_ID, () => {
    for (const task of exitTasks.splice(0)) task();
  });
  readUrlOverrides();
  registerOnSceneEnter(ANIMATION_BENCH_SCENE_ID, () => {
    placeCamera(world);
    for (const task of enterTasks.splice(0)) task();
  });
  const state = animationBenchState;
  state.characters = [];
  state.engineCharacters = [];
  state.data = null;
  state.poseCheck = null;
  state.skeletonMs.fill(0);
  state.spike.fill(0);
  if (animationBenchSettings.path === 'TOOLKIT') {
    addGround();
    await startToolkitAsync(world, getPositions(animationBenchSettings.count));
    return;
  }
  if (animationBenchSettings.path === 'CHARACTERS') {
    addGround();
    await startCharactersAsync(world, getPositions(animationBenchSettings.count));
    return;
  }
  if (animationBenchSettings.path === 'CREATURES') {
    addGround();
    await startCreaturesAsync(world, getPositions(animationBenchSettings.count));
    return;
  }
  if (animationBenchSettings.path === 'WORKER_SPIKE') {
    addGround();
    await startWorkerSpikeAsync(world, getPositions(animationBenchSettings.count));
    return;
  }

  const [character, library] = await Promise.all([
    loadGLTFAsync(CHARACTER_ID),
    loadGLTFAsync(LIBRARY_ID),
  ]);
  const data = bindBenchData(character, library);
  onAnimationBenchExit(() => disposeTemplate(data.template));
  if (data.droppedTracks) {
    lwarn(`Animation bench: ${data.droppedTracks} track(s) of no mannequin bone left out.`);
  }
  state.data = data;
  const { path, count, workload } = animationBenchSettings;
  const checkPoses: BenchCheckPose[] | undefined = path === 'ENGINE' ? [] : undefined;
  state.poseCheck = checkBenchPoses(data, workload, checkPoses);
  if (path !== 'ENGINE') logPoseCheck();

  const rootScene = addGround();
  const container = createContainer();
  rootScene.add(container);
  const positions = getPositions(count);
  onAnimationBenchExit(() => {
    for (const benchCharacter of state.characters.splice(0)) deleteBenchCharacter(benchCharacter);
    container.removeFromParent();
  });
  if ((path === 'ENGINE' || path === 'GRAPH') && animationBenchSettings.notifies) startNotifies();
  if (path === 'ENGINE') {
    await startEngineAsync(world, data, positions, checkPoses!);
    return;
  }
  if (path === 'GRAPH') {
    await startGraphAsync(world, positions);
    return;
  }
  for (let i = 0; i < count; i++) {
    const benchCharacter = createBenchCharacter(data, i, path, positions[i]);
    container.add(benchCharacter.root);
    state.characters.push(benchCharacter);
  }
  startAnimating(world, data, state.characters);
  await installProbeAsync(world);
};
