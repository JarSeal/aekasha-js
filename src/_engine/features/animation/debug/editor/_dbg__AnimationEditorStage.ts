// p383 Phase 1
/**
 * The animation editor's stage: its private scene with a ground grid in metres, a light rig whose
 * key light casts a shadow, the studio environment and a turntable the preview stands on, and the
 * view's orbit camera with a pose per model, framed from the model's box at rest.
 *
 * A travelling model (its clip's root motion) moves in the turntable's `mover`; the key light
 * follows it (`setStageFocus`) and the ground's fade where the camera looks (`setGroundCenter`), the
 * grid's lines staying where they are in the world.
 */
import * as THREE from 'three/webgpu';
import {
  abs,
  color,
  float,
  fract,
  fwidth,
  length,
  max,
  min,
  mix,
  positionGeometry,
  positionWorld,
  smoothstep,
} from 'three/tsl';
import { getStudioEnvironment } from '../../../../debug/editors/_dbg__StudioEnvironment';
import {
  createViewCamera,
  type ViewCamera,
  type ViewCameraPose,
} from '../../../../debug/editors/_dbg__ViewCamera';
import { snapshotToBlobAsync, takeSnapshotAsync } from '../../../../kernel/render/Snapshot';

/** The animation editor's view id. */
export const ANIMATION_EDITOR_VIEW_ID = 'animationEditor';

const BACKGROUND_COLOR = 0x3a3d42;
const GROUND_COLOR = 0x4a4e54;
const GRID_COLOR = 0x6d737b;
/** The grid's lines: every metre, and a stronger one every 5 */
const MAJOR_STEP = 5;
/** Half the ground's side, and where it starts and ends fading into the background, in metres */
const GROUND_HALF_SIZE = 20;
const FADE_START = 8;
const FADE_END = 19;

const FOV = 40;
/** How much wider than the model's sphere the default pose frames, and how far below its centre the
 * pose looks, in the sphere's radii: the bottom drawer (the transport and the selector) covers a
 * third of the view, so the model stands in the part above it */
const FRAME_MARGIN = 1.75;
const FRAME_DROP = 0.52;
/** A thumbnail's margin: the model fills it */
const THUMBNAIL_MARGIN = 1;
/** Where the default pose looks from, against the model's front (+z): a little left and above */
const VIEW_DIRECTION = new THREE.Vector3(0.45, 0.3, 1).normalize();
/** A box to frame while no model is shown: a standing person's */
const EMPTY_BOX = new THREE.Box3(
  new THREE.Vector3(-0.5, 0, -0.5),
  new THREE.Vector3(0.5, 1.8, 0.5)
);
/** The smallest sphere framed and lit, in metres (an empty or a tiny model) */
const MIN_RADIUS = 0.1;

/** The sphere around a model's box at rest */
const getBoxSphere = (box: THREE.Box3) => {
  const sphere = (box.isEmpty() ? EMPTY_BOX : box).getBoundingSphere(new THREE.Sphere());
  sphere.radius = Math.max(sphere.radius, MIN_RADIUS);
  return sphere;
};

/**
 * A camera pose for a model: its box at rest fitted in the view's height, seen from its front, a
 * little to the side and from above. By default the view's own, over the bottom drawer.
 * @param margin how much wider than the model's sphere the pose frames
 * @param drop how far below its centre it looks, in the sphere's radii
 */
export const getFramedPose = (
  box: THREE.Box3,
  margin = FRAME_MARGIN,
  drop = FRAME_DROP
): ViewCameraPose => {
  const { center, radius } = getBoxSphere(box);
  center.y -= radius * drop;
  const distance = (radius * margin) / Math.sin(THREE.MathUtils.degToRad(FOV / 2));
  const { x, y, z } = VIEW_DIRECTION;
  return {
    position: {
      x: center.x + x * distance,
      y: center.y + y * distance,
      z: center.z + z * distance,
    },
    target: { x: center.x, y: center.y, z: center.z },
    fov: FOV,
  };
};

/** The ground: anti-aliased lines in world metres over a lit plane that takes the shadow and fades
 * into the background */
const createGround = () => {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 1, transparent: true });
  const getLine = (step: number, width: number) => {
    const p = positionWorld.xz.div(step);
    // Distance to the nearest line, in pixels: a line keeps its width on the screen
    const distance = abs(fract(p.sub(0.5)).sub(0.5)).div(max(fwidth(p), 1e-5));
    return float(1).sub(smoothstep(width - 0.5, width + 0.5, min(distance.x, distance.y)));
  };
  const lines = max(getLine(1, 0.5).mul(0.45), getLine(MAJOR_STEP, 0.9));
  material.colorNode = mix(color(GROUND_COLOR), color(GRID_COLOR), lines);
  // Around its own centre, which follows a travelling model
  material.opacityNode = float(1).sub(
    smoothstep(FADE_START, FADE_END, length(positionGeometry.xz))
  );
  material.depthWrite = false;
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(GROUND_HALF_SIZE * 2, GROUND_HALF_SIZE * 2).rotateX(-Math.PI / 2),
    material
  );
  ground.name = 'animationEditorGround';
  ground.receiveShadow = true;
  // Before a model's own transparent parts
  ground.renderOrder = -1;
  return ground;
};

/** How the turntable turns the model. */
export type TurntableSettings = { isOn: boolean; /** Degrees a second */ speed: number };

export const DEFAULT_TURNTABLE: Readonly<TurntableSettings> = { isOn: false, speed: 30 };

/** A thumbnail's side in pixels: its card's slot at twice its size */
const THUMBNAIL_SIZE = 128;

export type AnimationEditorStage = {
  scene: THREE.Scene;
  /** What turns by the turntable: the mover, the overlay and the guides. */
  turntable: THREE.Group;
  /** What the preview's root goes in, moved by its clip's root motion. */
  mover: THREE.Group;
  /** What the model holds at a socket, in the mover (not in a thumbnail). */
  items: THREE.Group;
  /** What's drawn over the model and turns with it, in the turntable's space: its skeleton. */
  overlay: THREE.Group;
  /** What's drawn on the ground in the turntable's space: the root's path (not in a thumbnail). */
  guides: THREE.Group;
  ground: THREE.Mesh;
  key: THREE.DirectionalLight;
  settings: TurntableSettings;
  /** What the key light is on, on the ground (x, z) */
  focus: THREE.Vector2;
};

let stage: AnimationEditorStage | null = null;
let viewCam: ViewCamera | null = null;
/** The shown model's box at rest, what its default pose frames */
let framedBox = EMPTY_BOX;

const createStage = (): AnimationEditorStage => {
  const scene = new THREE.Scene();
  scene.name = 'animationEditorStage';
  scene.background = new THREE.Color(BACKGROUND_COLOR);
  scene.environmentIntensity = 0.5;

  const hemi = new THREE.HemisphereLight(0xffffff, 0x50555c, 0.6);
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0005;
  key.shadow.normalBias = 0.02;
  const fill = new THREE.DirectionalLight(0xffffff, 0.5);
  fill.position.set(4, 2, -2);

  const turntable = new THREE.Group();
  turntable.name = 'animationEditorTurntable';
  const mover = new THREE.Group();
  mover.name = 'animationEditorMover';
  const items = new THREE.Group();
  items.name = 'animationEditorItems';
  mover.add(items);
  const overlay = new THREE.Group();
  overlay.name = 'animationEditorOverlay';
  const guides = new THREE.Group();
  guides.name = 'animationEditorGuides';
  turntable.add(mover, overlay, guides);
  const ground = createGround();
  scene.add(hemi, key, key.target, fill, ground, turntable);
  return {
    scene,
    turntable,
    mover,
    items,
    overlay,
    guides,
    ground,
    key,
    settings: { ...DEFAULT_TURNTABLE },
    focus: new THREE.Vector2(),
  };
};

/** Puts the key light over a model and its shadow camera around it, with room for its clips */
const fitKeyLight = ({ key, focus }: AnimationEditorStage, box: THREE.Box3) => {
  const { center, radius } = getBoxSphere(box);
  center.x += focus.x;
  center.z += focus.y;
  const reach = radius * 2.5;
  key.target.position.copy(center);
  key.position
    .set(-0.5, 1, 0.7)
    .normalize()
    .multiplyScalar(reach * 2)
    .add(center);
  const { camera } = key.shadow;
  camera.left = camera.bottom = -reach;
  camera.right = camera.top = reach;
  camera.near = reach * 0.1;
  camera.far = reach * 4;
  camera.updateProjectionMatrix();
};

/** The stage, created on its first use (no GPU work: the environment waits for the renderer). */
export const ensureStage = () => {
  if (!stage) fitKeyLight((stage = createStage()), EMPTY_BOX);
  return stage!;
};

/** The studio environment on the stage (the view's enter: its bake needs the renderer). */
export const ensureStageEnvironment = () => {
  const { scene } = ensureStage();
  scene.environment ??= getStudioEnvironment();
};

/** Lights and frames a model by its box at rest; null for none. The camera goes to the model's
 * saved pose, or to its framed one; the same model again keeps it where it is. */
export const applyModelStage = (modelId: string | null, restBox: THREE.Box3 | null) => {
  framedBox = restBox ?? EMPTY_BOX;
  fitKeyLight(ensureStage(), framedBox);
  if (viewCam && viewCam.getPoseKey() !== modelId) viewCam.setPoseKey(modelId);
};

/** The view's camera, made on the first enter (it needs the canvas). */
export const ensureViewCamera = () =>
  (viewCam ??= createViewCamera({
    viewId: ANIMATION_EDITOR_VIEW_ID,
    defaultPose: () => getFramedPose(framedBox),
    near: 0.01,
    far: 200,
  }));

/** The view's camera, once created. */
export const getViewCam = () => viewCam;

/** Puts the key light on a travelling model, on the ground (x, z in the world): its shadow is
 * fitted around it. */
export const setStageFocus = (x: number, z: number) => {
  const { focus, key } = ensureStage();
  if (focus.x === x && focus.y === z) return;
  const dx = x - focus.x;
  const dz = z - focus.y;
  focus.set(x, z);
  key.position.x += dx;
  key.position.z += dz;
  key.target.position.x += dx;
  key.target.position.z += dz;
};

/** Puts the ground's centre (its fade's) where the camera looks, on the ground (x, z in the
 * world). */
export const setGroundCenter = (x: number, z: number) => ensureStage().ground.position.set(x, 0, z);

/** Turns the model by the turntable (the view's `update`). */
export const turnTurntable = (delta: number) => {
  if (!stage?.settings.isOn) return;
  stage.turntable.rotation.y += delta * THREE.MathUtils.degToRad(stage.settings.speed);
};

/** Holds the turntable at the front while a graph runs: the model's turns are its body's, and a
 * turned stage would be one to the graph. */
export const holdTurntable = () => {
  if (stage) stage.turntable.rotation.y = 0;
};

/** Sets the turntable; switched off, the model faces the front again. */
export const setTurntable = (settings: TurntableSettings) => {
  const { turntable, settings: current } = ensureStage();
  Object.assign(current, settings);
  if (!current.isOn) turntable.rotation.y = 0;
};

/**
 * A picture of the shown model alone (no ground, no background) from its framed pose, whatever the
 * camera and the turntable show.
 * @param hasOverlay whether what's drawn over it is in it: a skeleton with no model around it
 * @returns its blob URL, the caller's to revoke
 */
export const takeModelThumbnailAsync = async (restBox: THREE.Box3, hasOverlay = false) => {
  const { scene, turntable, mover, items, overlay, guides, ground } = ensureStage();
  const { position, target, fov } = getFramedPose(restBox, THUMBNAIL_MARGIN, 0);
  const camera = new THREE.PerspectiveCamera(fov, 1, 0.01, 200);
  camera.position.copy(position);
  camera.lookAt(target.x, target.y, target.z);
  camera.updateMatrixWorld();
  const { y } = turntable.rotation;
  turntable.rotation.y = 0;
  // Where it starts: the framing is its box at rest's
  const moved = { x: mover.position.x, z: mover.position.z, yaw: mover.rotation.y };
  mover.position.set(0, 0, 0);
  mover.rotation.set(0, 0, 0);
  ground.visible = guides.visible = items.visible = false;
  overlay.visible = hasOverlay;
  let snapshot;
  try {
    // It renders before its first await: the stage is as it was before the next frame
    snapshot = takeSnapshotAsync({
      width: THUMBNAIL_SIZE,
      height: THUMBNAIL_SIZE,
      scene,
      camera,
      transparent: true,
    });
  } finally {
    turntable.rotation.y = y;
    mover.position.set(moved.x, 0, moved.z);
    mover.rotation.set(0, moved.yaw, 0);
    guides.visible = items.visible = true;
    ground.visible = overlay.visible = true;
  }
  return URL.createObjectURL(await snapshotToBlobAsync(await snapshot));
};
