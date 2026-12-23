// Animation LOD's significance (p388 D8, D12, D16): per instance with a def, its screen size and
// level (`utils/LodRules.ts`' selection and hysteresis, so no `lod()`) and whether it's on screen,
// from the main camera, each frame before it's evaluated. In the evaluator's lazy chunk.
// - The def in force: the instance's (`setAnimationLod`), `'NONE'`, or the app's
//   (`AppConfig.animation.lod`, in the default world only: another world's instances, the
//   animation editor's preview, aren't seen by the main camera), resolved at its first evaluation
//   and when `setAnimationLod` changes it, each def object once (`WeakMap`).
// - Its bounding sphere: its skinned meshes' spawn spheres, which are in the meshes' space (they
//   all sit at the presentation's transform in the root), merged once at the resolve and placed
//   each frame by the first one's world matrix (`skinFrame`).
// - On screen: the sphere in the main camera's frustum this frame, or one of its skinned meshes
//   drawn last frame in any pass (a shadow's): an `onBeforeRender` stamp of the main loop's frame,
//   put on its meshes only once a def applies, so an app that doesn't opt in pays nothing.
// - The gate (D9, D10; `gateAnimationLod`): at rate N an instance is evaluated on the frames
//   where the world's animation frame + its phase is a multiple of N, so each frame does about
//   1/N of their work; the frames between hold its pose (the evaluator sums their advance into
//   `PENDING`). On screen it's posed at its level's rate; off screen its graph only advances
//   (its clip player's playbacks) at the off-screen rate.
// Nothing allocates a frame: the numbers are a `Float64Array` on the state, the level and the
// phase integers, the camera's terms and frustum this module's, made once per evaluation.
import * as THREE from 'three/webgpu';
import { getConfig } from '../../kernel/config/Config';
import { getMainCamera } from '../../kernel/camera/Camera';
import { DEFAULT_ECS_WORLD_ID, type ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { getMainLoopFrame } from '../../kernel/loop/MainLoop';
import { lwarn } from '../../utils/Logger';
import { DEFAULT_LOD_HYSTERESIS, LOD_LEVEL_NONE, selectLodLevel } from '../../utils/LodRules';
import { getAnimationLodProblem } from './AnimationLodApi';
import type { AnimationData, AnimationLodDef } from './AnimationTypes';

/**
 * A def as the gate reads it, shared by the instances it applies to.
 * @internal
 */
export type ResolvedAnimationLod = {
  /** The def it was made from. */
  readonly def: AnimationLodDef;
  /** Each level's rate. */
  readonly rates: Int32Array;
  /** The off-screen rate. */
  readonly offScreenRate: number;
  /** The hysteresis. */
  readonly hysteresis: number;
};

/**
 * `AnimationLodState.numbers`' slots: the screen size, the main loop's frame a skinned mesh was
 * last drawn in (any pass), the bounding sphere in the skinned meshes' space, and the advance the
 * frames its rate held summed (seconds), added to its next evaluation's.
 * @internal
 */
export const LOD_NUMBER = {
  SCREEN_SIZE: 0,
  DRAWN_FRAME: 1,
  CENTER_X: 2,
  CENTER_Y: 3,
  CENTER_Z: 4,
  RADIUS: 5,
  PENDING: 6,
} as const;

/**
 * What the gate (`gateAnimationLod`) lets an instance do this frame: be evaluated, be held (its
 * pose kept, its advance summed), or advance without a pose (off screen).
 * @internal
 */
export const LOD_GATE = { EVALUATE: 0, HOLD: 1, ADVANCE: 2 } as const;

/**
 * An instance's animation LOD (`AnimationData.lod`).
 * @internal
 */
export type AnimationLodState = {
  /** The `lodSource` it was resolved from. */
  source: AnimationLodDef | 'NONE' | null | undefined;
  /** The def in force; null: every frame (`'NONE'`, no def, or no skinned mesh to measure). */
  lod: ResolvedAnimationLod | null;
  /** The level selected last, `LOD_LEVEL_NONE` before the first. */
  level: number;
  /** On screen at the last measure. */
  isOnScreen: boolean;
  /** The rate it was gated at last (1 without a def). */
  rate: number;
  /** Its own offset into the rates' frames, so instances at one rate share its frames' work. */
  readonly phase: number;
  /** {@link LOD_NUMBER}'s slots. */
  readonly numbers: Float64Array;
};

const resolved = new WeakMap<AnimationLodDef, ResolvedAnimationLod>();

/** A def as the gate reads it (checked first: an invalid one is null) */
const resolveDef = (def: AnimationLodDef): ResolvedAnimationLod => {
  let lod = resolved.get(def);
  if (lod) return lod;
  lod = {
    def,
    rates: Int32Array.from(def.levels, (level) => level.rate),
    offScreenRate: def.offScreen?.rate ?? 1,
    hysteresis: def.hysteresis ?? DEFAULT_LOD_HYSTERESIS,
  };
  resolved.set(def, lod);
  return lod;
};

/** The app's def, read and checked once (undefined: not read yet) */
let appDef: AnimationLodDef | null | undefined;

/** `AppConfig.animation.lod`, null for none or a def with a problem (warned once) */
const getAppDef = () => {
  if (appDef !== undefined) return appDef;
  const def = getConfig().animation?.lod ?? null;
  const problem = def ? getAnimationLodProblem(def) : null;
  if (problem) lwarn(`AppConfig.animation.lod is left out: ${problem}.`);
  appDef = problem ? null : def;
  return appDef;
};

/**
 * Forgets the app's def read (tests: another config).
 * @internal
 */
export const resetAnimationLodConfig = () => {
  appDef = undefined;
};

let nextPhase = 0;

const _sphere = new THREE.Sphere();
const _union = new THREE.Sphere();

/** The instance's skinned meshes (their Object3Ds), the first its `skinFrame` */
const getSkinnedMeshes = (data: AnimationData, world: ECSWorld) => {
  const meshes: THREE.SkinnedMesh[] = [];
  for (const entityId of data.meshEntityIds) {
    const object = world.getComponent(entityId, ComponentType.OBJECT3D)?.value;
    if ((object as THREE.SkinnedMesh | undefined)?.isSkinnedMesh) {
      meshes.push(object as THREE.SkinnedMesh);
    }
  }
  return meshes;
};

/** Writes the union of the meshes' spheres into the numbers: false for none */
const writeSphere = (meshes: readonly THREE.SkinnedMesh[], numbers: Float64Array) => {
  let isEmpty = true;
  for (const mesh of meshes) {
    const sphere = mesh.boundingSphere;
    if (!sphere) continue;
    if (isEmpty) _union.copy(sphere);
    else _union.union(sphere);
    isEmpty = false;
  }
  if (isEmpty) return false;
  numbers[LOD_NUMBER.CENTER_X] = _union.center.x;
  numbers[LOD_NUMBER.CENTER_Y] = _union.center.y;
  numbers[LOD_NUMBER.CENTER_Z] = _union.center.z;
  numbers[LOD_NUMBER.RADIUS] = _union.radius;
  return true;
};

/** The meshes stamped, each with its instance's numbers (a mesh is stamped once) */
const stampedMeshes = new WeakMap<THREE.Object3D, Float64Array>();

/** Stamps the main loop's frame into the instance's numbers whenever one of its meshes is drawn,
 * in any pass, before any `onBeforeRender` it had */
const stampMeshes = (meshes: readonly THREE.SkinnedMesh[], numbers: Float64Array) => {
  for (const mesh of meshes) {
    if (stampedMeshes.get(mesh) === numbers) continue;
    stampedMeshes.set(mesh, numbers);
    const previous = mesh.onBeforeRender;
    // No rest parameter: three calls it once a draw
    mesh.onBeforeRender =
      previous === THREE.Object3D.prototype.onBeforeRender
        ? () => {
            numbers[LOD_NUMBER.DRAWN_FRAME] = getMainLoopFrame();
          }
        : function stampDrawnFrame(
            this: THREE.Object3D,
            renderer,
            scene,
            camera,
            geometry,
            material,
            group
          ) {
            numbers[LOD_NUMBER.DRAWN_FRAME] = getMainLoopFrame();
            previous.call(this, renderer, scene, camera, geometry, material, group);
          };
  }
};

/** A new instance's state, its def resolved */
const createState = (): AnimationLodState => {
  const numbers = new Float64Array(7);
  numbers[LOD_NUMBER.DRAWN_FRAME] = -Infinity;
  return {
    source: undefined,
    lod: null,
    level: LOD_LEVEL_NONE,
    isOnScreen: true,
    rate: 1,
    phase: nextPhase++,
    numbers,
  };
};

/** Resolves the instance's def from its `lodSource` (its own, `'NONE'` or the app's): with one,
 * its sphere and its meshes' stamps; without a sphere to measure, none */
const resolveInstanceLod = (data: AnimationData, world: ECSWorld) => {
  const state = (data.lod ??= createState());
  const source = data.lodSource;
  state.source = source;
  state.level = LOD_LEVEL_NONE;
  state.isOnScreen = true;
  state.rate = 1;
  state.numbers[LOD_NUMBER.SCREEN_SIZE] = Infinity;
  const def =
    source === 'NONE' ? null : source ?? (world.id === DEFAULT_ECS_WORLD_ID ? getAppDef() : null);
  state.lod = null;
  if (!def) return state;
  const meshes = getSkinnedMeshes(data, world);
  if (!writeSphere(meshes, state.numbers)) return state;
  stampMeshes(meshes, state.numbers);
  state.lod = resolveDef(def);
  return state;
};

// The main camera's terms for this evaluation, made by the first instance that needs them
let isFrameReady = false;
let hasCamera = false;
let cameraK = 0;
let isOrtho = false;
const cameraPosition = new THREE.Vector3();
const frustum = new THREE.Frustum();
const projectionView = new THREE.Matrix4();

/**
 * Starts an evaluation's measures: the main camera is read again at the first instance that
 * needs it.
 * @internal
 */
export const beginAnimationLodFrame = () => {
  isFrameReady = false;
};

/** The main camera's screen size factor, position and frustum; false without a usable camera */
const readCamera = () => {
  isFrameReady = true;
  hasCamera = false;
  const camera = getMainCamera();
  if (!camera) return false;
  if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
    const cam = camera as THREE.PerspectiveCamera;
    cameraK = cam.zoom / Math.tan(THREE.MathUtils.DEG2RAD * cam.fov * 0.5);
    isOrtho = false;
  } else if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
    const cam = camera as THREE.OrthographicCamera;
    cameraK = (2 * cam.zoom) / (cam.top - cam.bottom);
    isOrtho = true;
  } else {
    return false;
  }
  // Also its matrixWorldInverse
  camera.updateWorldMatrix(true, false);
  cameraPosition.setFromMatrixPosition(camera.matrixWorld);
  frustum.setFromProjectionMatrix(
    projectionView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    camera.coordinateSystem,
    camera.reversedDepth
  );
  hasCamera = true;
  return true;
};

/** Measures an instance with a def: its sphere placed by its skin frame, its screen size, level
 * and whether it's on screen (with no camera: level 0, on screen) */
const measureInstance = (
  data: AnimationData,
  state: AnimationLodState,
  lod: ResolvedAnimationLod
) => {
  if (!isFrameReady) readCamera();
  const { numbers } = state;
  if (!hasCamera) {
    numbers[LOD_NUMBER.SCREEN_SIZE] = Infinity;
    state.level = 0;
    state.isOnScreen = true;
    return;
  }
  const frame = data.skinFrame;
  frame.updateWorldMatrix(true, false);
  const { matrixWorld } = frame;
  _sphere.center
    .set(numbers[LOD_NUMBER.CENTER_X], numbers[LOD_NUMBER.CENTER_Y], numbers[LOD_NUMBER.CENTER_Z])
    .applyMatrix4(matrixWorld);
  _sphere.radius = numbers[LOD_NUMBER.RADIUS] * matrixWorld.getMaxScaleOnAxis();
  let size = _sphere.radius * cameraK;
  if (!isOrtho) {
    const distance = _sphere.center.distanceTo(cameraPosition);
    size = distance > 0 ? size / distance : Infinity;
  }
  numbers[LOD_NUMBER.SCREEN_SIZE] = size;
  state.level = selectLodLevel(lod.def.levels, size, state.level, lod.hysteresis);
  // Drawn last frame (this frame's draws come after the evaluation)
  state.isOnScreen =
    frustum.intersectsSphere(_sphere) || numbers[LOD_NUMBER.DRAWN_FRAME] >= getMainLoopFrame() - 1;
};

/**
 * An instance's animation LOD this frame: its def resolved when its `lodSource` changed, then,
 * with one, its significance measured (`AnimationData.lod`'s level, on screen and screen size).
 * The state's `lod` is null when it's evaluated every frame.
 * @internal
 */
export const updateAnimationLod = (data: AnimationData, world: ECSWorld) => {
  let state = data.lod;
  if (!state || state.source !== data.lodSource) state = resolveInstanceLod(data, world);
  const { lod } = state;
  if (lod) measureInstance(data, state, lod);
  return state;
};

/**
 * The gate (D9, D10): what an instance does this frame by its state (`updateAnimationLod`'s) and
 * the world's animation frame. Without a def, `EVALUATE`; with one, at its rate (its level's on
 * screen, the off-screen rate off it), `EVALUATE` or `ADVANCE` (off screen) on its frames, `HOLD`
 * between.
 * @internal
 */
export const gateAnimationLod = (state: AnimationLodState, frame: number) => {
  const { lod } = state;
  if (!lod) return LOD_GATE.EVALUATE;
  const rate = state.isOnScreen ? lod.rates[state.level] : lod.offScreenRate;
  state.rate = rate;
  if ((frame + state.phase) % rate !== 0) return LOD_GATE.HOLD;
  return state.isOnScreen ? LOD_GATE.EVALUATE : LOD_GATE.ADVANCE;
};
