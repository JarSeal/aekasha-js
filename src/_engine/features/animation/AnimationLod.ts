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
// - Bone LOD (D11): each level's `drop` as a Bone mask (`ResolvedAnimationLod.drops`), which a
//   graph's runtime resolves on the instance's roles into its layers' lists (`BoneLists.ts`).
// Nothing allocates a frame: the numbers are a `Float64Array` on the state, the level and the
// phase integers, the camera's terms and frustum this module's, made once per evaluation.
import * as THREE from 'three/webgpu';
import { getConfig } from '../../kernel/config/Config';
import { getMainCamera } from '../../kernel/camera/Camera';
import { DEFAULT_ECS_WORLD_ID, type ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { getMainLoopFrame } from '../../kernel/loop/MainLoop';
import { lwarn } from '../../utils/Logger';
import { DEFAULT_LOD_HYSTERESIS, LOD_LEVEL_NONE } from '../../utils/LodRules';
import { getAnimationLodProblem } from './AnimationLodApi';
import type { AnimationData, AnimationLodDef, AnimationLodDropEntry } from './AnimationTypes';
import type { BoneMaskDef } from './graph/AnimGraphTypes';

/**
 * A def as the gate reads it, shared by the instances it applies to.
 * @internal
 */
export type ResolvedAnimationLod = {
  /** The def it was made from. */
  readonly def: AnimationLodDef;
  /** Each level's rate. */
  readonly rates: Int32Array;
  /** Each level's screen size. */
  readonly screenSizes: Float64Array;
  /** The off-screen rate. */
  readonly offScreenRate: number;
  /** The hysteresis. */
  readonly hysteresis: number;
  /** Each level's `drop` as a Bone mask (a bone over 0 dropped), null for none; one object for
   * levels sharing a `drop`, so their bone lists are made once (`BoneLists.ts`). */
  readonly drops: readonly (BoneMaskDef | null)[];
  /** Whether a level drops anything. */
  readonly hasDrops: boolean;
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

/** Each level's `drop` as a mask (its weight 1 by default), shared by the levels sharing one */
const resolveDrops = (def: AnimationLodDef) => {
  const masks = new Map<readonly AnimationLodDropEntry[], BoneMaskDef>();
  return def.levels.map(({ drop }) => {
    if (!drop?.length) return null;
    let mask = masks.get(drop);
    if (!mask) {
      mask = drop.map(({ role, bone, children, weight }) => ({
        role,
        bone,
        children,
        weight: weight ?? 1,
      }));
      masks.set(drop, mask);
    }
    return mask;
  });
};

/** A def as the gate reads it (checked first: an invalid one is null) */
const resolveDef = (def: AnimationLodDef): ResolvedAnimationLod => {
  let lod = resolved.get(def);
  if (lod) return lod;
  const drops = resolveDrops(def);
  lod = {
    def,
    rates: Int32Array.from(def.levels, (level) => level.rate),
    screenSizes: Float64Array.from(def.levels, (level) => level.screenSize),
    offScreenRate: def.offScreen?.rate ?? 1,
    hysteresis: def.hysteresis ?? DEFAULT_LOD_HYSTERESIS,
    drops,
    hasDrops: drops.some((drop) => drop !== null),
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

/**
 * Writes an instance's sphere into its LOD's numbers again from its meshes' spheres (the level-0
 * meshes' merged one, else every skinned mesh's): after its bounds put the spawn's back.
 * @internal
 */
export const resetAnimationLodSphere = (data: AnimationData, world: ECSWorld) => {
  const numbers = data.lod?.numbers;
  if (!numbers) return;
  const levelSphere = data.meshLevels?.sphere;
  if (levelSphere && levelSphere[3] > 0) numbers.set(levelSphere, LOD_NUMBER.CENTER_X);
  else writeSphere(getSkinnedMeshes(data, world), numbers);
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
  // The level-0 meshes' sphere (a distant level's mesh is stamped, not measured)
  const levelSphere = data.meshLevels?.sphere;
  if (levelSphere && levelSphere[3] > 0) {
    state.numbers.set(levelSphere, LOD_NUMBER.CENTER_X);
  } else if (!writeSphere(meshes, state.numbers)) return state;
  stampMeshes(meshes, state.numbers);
  state.lod = resolveDef(def);
  return state;
};

// The main camera's terms for this evaluation, made by the first instance that needs them. The
// frustum is its four side planes (a, b, c, d each, normalized, the inside positive), which also
// leave out what's behind a perspective camera (they meet at its eye); an orthographic camera's
// leave in what's behind it within its box, measured as on screen: more work, never a pop
let isFrameReady = false;
let hasCamera = false;
/** The screen size's factor, the eye (x, y, z) and the side planes, in a typed array: no double
 * crosses a call */
const CAMERA = { K: 0, X: 1, Y: 2, Z: 3, PLANES: 4 } as const;
const camera = new Float64Array(CAMERA.PLANES + 16);
let isOrtho = false;
const projectionView = new THREE.Matrix4();

/**
 * Starts an evaluation's measures: the main camera is read again at the first instance that
 * needs it.
 * @internal
 */
export const beginAnimationLodFrame = () => {
  isFrameReady = false;
};

/** A side plane from the projection-view matrix's rows: row 3 + `sign` × row `row`, normalized */
const writePlane = (index: number, e: ArrayLike<number>, row: number, sign: number) => {
  const a = e[3] + sign * e[row];
  const b = e[7] + sign * e[row + 4];
  const c = e[11] + sign * e[row + 8];
  const d = e[15] + sign * e[row + 12];
  const length = Math.sqrt(a * a + b * b + c * c);
  const at = CAMERA.PLANES + index * 4;
  camera[at] = a / length;
  camera[at + 1] = b / length;
  camera[at + 2] = c / length;
  camera[at + 3] = d / length;
};

/** The main camera's screen size factor, eye and side planes; false without a usable camera */
const readCamera = () => {
  isFrameReady = true;
  hasCamera = false;
  const main = getMainCamera();
  if (!main) return false;
  if ((main as THREE.PerspectiveCamera).isPerspectiveCamera) {
    const cam = main as THREE.PerspectiveCamera;
    camera[CAMERA.K] = cam.zoom / Math.tan(THREE.MathUtils.DEG2RAD * cam.fov * 0.5);
    isOrtho = false;
  } else if ((main as THREE.OrthographicCamera).isOrthographicCamera) {
    const cam = main as THREE.OrthographicCamera;
    camera[CAMERA.K] = (2 * cam.zoom) / (cam.top - cam.bottom);
    isOrtho = true;
  } else {
    return false;
  }
  // Also its matrixWorldInverse
  main.updateWorldMatrix(true, false);
  const eye = main.matrixWorld.elements;
  camera[CAMERA.X] = eye[12];
  camera[CAMERA.Y] = eye[13];
  camera[CAMERA.Z] = eye[14];
  const e = projectionView.multiplyMatrices(
    main.projectionMatrix,
    main.matrixWorldInverse
  ).elements;
  // Left, right, bottom, top: the same in WebGL's and WebGPU's clip spaces
  writePlane(0, e, 0, 1);
  writePlane(1, e, 0, -1);
  writePlane(2, e, 1, 1);
  writePlane(3, e, 1, -1);
  hasCamera = true;
  return true;
};

/** The level for the screen size in `numbers[SCREEN_SIZE]`, coming from `state.level`:
 * `utils/LodRules.ts`' `selectLodLevel` (a test holds them alike), its doubles read from typed
 * arrays rather than passed (a double crossing a call V8 doesn't inline is boxed) */
const selectLevel = (state: AnimationLodState, lod: ResolvedAnimationLod) => {
  const sizes = lod.screenSizes;
  const s = state.numbers[LOD_NUMBER.SCREEN_SIZE];
  const current = state.level;
  const last = sizes.length - 1;
  let raw = last;
  for (let i = 0; i < last; i++) {
    if (s >= sizes[i]) {
      raw = i;
      break;
    }
  }
  if (current < 0 || raw <= current) return raw;
  const f = 1 - lod.hysteresis;
  for (let i = current; i < last; i++) if (s >= sizes[i] * f) return i;
  return last;
};

/** Measures an instance with a def: its sphere placed by its skin frame, its screen size, level
 * and whether it's on screen (with no camera: level 0, on screen). Its world matrix's maths
 * inline: three's `distanceTo` and `getMaxScaleOnAxis` return doubles. */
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
  const e = frame.matrixWorld.elements;
  const lx = numbers[LOD_NUMBER.CENTER_X];
  const ly = numbers[LOD_NUMBER.CENTER_Y];
  const lz = numbers[LOD_NUMBER.CENTER_Z];
  const x = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
  const y = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
  const z = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
  const scaleX = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
  const scaleY = e[4] * e[4] + e[5] * e[5] + e[6] * e[6];
  const scaleZ = e[8] * e[8] + e[9] * e[9] + e[10] * e[10];
  const radius = numbers[LOD_NUMBER.RADIUS] * Math.sqrt(Math.max(scaleX, scaleY, scaleZ));
  // No double merged from two branches (a phi): V8's mid tier boxes one, an allocation a call
  numbers[LOD_NUMBER.SCREEN_SIZE] = radius * camera[CAMERA.K];
  if (!isOrtho) {
    const dx = x - camera[CAMERA.X];
    const dy = y - camera[CAMERA.Y];
    const dz = z - camera[CAMERA.Z];
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (distance > 0) numbers[LOD_NUMBER.SCREEN_SIZE] /= distance;
    else numbers[LOD_NUMBER.SCREEN_SIZE] = Infinity;
  }
  state.level = selectLevel(state, lod);
  let isInFrustum = true;
  for (let p = CAMERA.PLANES; p < CAMERA.PLANES + 16; p += 4) {
    if (camera[p] * x + camera[p + 1] * y + camera[p + 2] * z + camera[p + 3] < -radius) {
      isInFrustum = false;
      break;
    }
  }
  // Drawn last frame (this frame's draws come after the evaluation)
  state.isOnScreen = isInFrustum || numbers[LOD_NUMBER.DRAWN_FRAME] >= getMainLoopFrame() - 1;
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
