import * as THREE from 'three/webgpu';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import {
  ECSSystemStage,
  getECSWorld,
  getEntityIdByAppId,
  getGeneratedAppData,
  getRootScene,
  llog,
  lwarn,
  registerOnSceneEnter,
  registerOnSceneExit,
} from 'aekasha';
import type { ECSWorld } from 'aekasha';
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
  type BenchData,
  type BenchPath,
  type BenchPoseCheck,
  POSE_CHECK_LIMITS,
} from './animationBenchCharacters';
import {
  computeBenchWeights,
  createBenchWeights,
  type BenchWorkload,
} from './animationBenchWorkload';

// p382 Phase 0's bench (p380 D1 measured): N copies of `ualMannequin` playing `ualHumanoid`'s clips
// (`animationBenchWorkload.ts`: two blend spaces, a crossfade, an upper-body layer) on one of four
// paths (`animationBenchCharacters.ts`): STATIC (the bind pose, the floor), MIXER (three's
// AnimationMixer), EVAL (the spike evaluator) and EVAL_DIRECT (the spike, its bones' world matrices
// written directly). `?animBenchPath=static|mixer|eval|eval-direct`, `?animBenchCount=` (1-400),
// `?animBenchWorkload=full|blend|single`.
//
// Nothing of the import path skins yet (p382 Phase 2), so the scene loads the encoded outputs itself
// (the development data's `__url`) with three's GLTFLoader, and the characters are three objects,
// not entities. One system in APP_RENDER_SYNC at p380 D3's animation slot does every character's
// work, timed: the animation (`animMs`), then the matrices (`matricesMs`): three's traversal of
// each character (`updateMatrixWorld`), or EVAL_DIRECT's own bone matrices. The characters sit in a
// container whose `updateMatrixWorld` does nothing, so the render's traversal of the scene doesn't
// repeat it. The skeletons' updates stay three's (its skinning node, in the render): the same
// work on every path, in the CPU frame. The measuring is `_dbg__animationBench.ts`'s.

export const ANIMATION_BENCH_SCENE_ID = 'animationBench';
const CAMERA_APP_ID = 'animationBenchCamera';
const CHARACTER_ID = 'ualMannequin';
const LIBRARY_ID = 'ualHumanoid';
const SYSTEM_ID = 'animationBench:animate';
/** p380 D3's `APP_RENDER_SYNC_ORDER.ANIMATION` (Phase 2 adds it) */
const ANIMATION_ORDER = -0.4;
const SPACING = 1.4;
const MAX_COUNT = 400;

const BENCH_PATHS: Record<string, BenchPath> = {
  static: 'STATIC',
  mixer: 'MIXER',
  eval: 'EVAL',
  'eval-direct': 'EVAL_DIRECT',
};
const BENCH_WORKLOADS: Record<string, BenchWorkload> = {
  full: 'FULL',
  blend: 'BLEND',
  single: 'SINGLE',
};

export const animationBenchSettings = {
  path: 'EVAL' as BenchPath,
  count: 10,
  workload: 'FULL' as BenchWorkload,
};

/** The last frame's figures and the load's facts, for the probe */
export const animationBenchState = {
  characters: [] as BenchCharacter[],
  data: null as BenchData | null,
  poseCheck: null as BenchPoseCheck | null,
  /** Seconds of animation played (the frame deltas' sum) */
  clock: 0,
  frame: { animMs: 0, matricesMs: 0 },
};

const exitTasks: (() => void)[] = [];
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

/** The grid's columns and its corner, centred on the origin */
const getGrid = (count: number) => {
  const columns = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  return { columns, rows, x0: (-(columns - 1) * SPACING) / 2, z0: (-(rows - 1) * SPACING) / 2 };
};

/** In front of the grid (the characters face +z), far enough to frame all of it */
const placeCamera = (world: ECSWorld) => {
  const cameraId = getEntityIdByAppId(CAMERA_APP_ID, world);
  if (cameraId === undefined) {
    lwarn(`Animation bench: no camera '${CAMERA_APP_ID}'.`);
    return;
  }
  const { columns, rows } = getGrid(animationBenchSettings.count);
  const size = Math.max(columns, rows) * SPACING;
  const eye = new THREE.PerspectiveCamera();
  eye.position.set(0, 1.2 + size * 0.45, 2.5 + size * 1.1);
  eye.lookAt(0, 0.9, 0);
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
  registerOnSceneExit(ANIMATION_BENCH_SCENE_ID, () => {
    for (const task of exitTasks.splice(0)) task();
  });
  readUrlOverrides();
  registerOnSceneEnter(ANIMATION_BENCH_SCENE_ID, () => placeCamera(world));
  const state = animationBenchState;
  state.characters = [];
  state.data = null;
  state.poseCheck = null;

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
  const check = checkBenchPoses(data, animationBenchSettings.workload);
  state.poseCheck = check;
  const mm = (metres: number) => `${(metres * 1000).toFixed(3)} mm`;
  const isOver =
    Math.max(check.exact.eval, check.exact.evalDirect) > POSE_CHECK_LIMITS.exact ||
    Math.max(check.workload.eval, check.workload.evalDirect) > POSE_CHECK_LIMITS.workload;
  (isOver ? lwarn : llog)(
    `Animation bench: ${animationBenchSettings.count} × ${animationBenchSettings.path} (${animationBenchSettings.workload}). ` +
      `The bones' largest gap from the mixer over ${check.poses} poses: exact EVAL ${mm(check.exact.eval)}, EVAL_DIRECT ${mm(check.exact.evalDirect)} ` +
      `(bar ${mm(POSE_CHECK_LIMITS.exact)}); the workload's EVAL ${mm(check.workload.eval)}, EVAL_DIRECT ${mm(check.workload.evalDirect)} ` +
      `(bar ${mm(POSE_CHECK_LIMITS.workload)}).`
  );

  const rootScene = getRootScene();
  if (!rootScene) throw new Error('Animation bench: no root scene.');
  const container = createContainer();
  rootScene.add(container);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2),
    new THREE.MeshLambertNodeMaterial({ color: '#5c6470' })
  );
  rootScene.add(ground);
  onAnimationBenchExit(() => {
    ground.removeFromParent();
    ground.geometry.dispose();
    ground.material.dispose();
  });

  const { path, count } = animationBenchSettings;
  const { columns, x0, z0 } = getGrid(count);
  const position = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    position.set(x0 + (i % columns) * SPACING, 0, z0 + Math.floor(i / columns) * SPACING);
    const benchCharacter = createBenchCharacter(data, i, path, position);
    container.add(benchCharacter.root);
    state.characters.push(benchCharacter);
  }
  onAnimationBenchExit(() => {
    for (const benchCharacter of state.characters.splice(0)) deleteBenchCharacter(benchCharacter);
    container.removeFromParent();
  });
  startAnimating(world, data, state.characters);
  await installProbeAsync(world);
};
