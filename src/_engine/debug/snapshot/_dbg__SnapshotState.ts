// The snapshot window's state (p105 D3, D5): the stored settings, and the settings a take uses,
// which the window's rows read too. With Hub image the destination, the size and the background
// are the scene's Hub image's (`setHubImageDefaults`, else a card with its background), changed
// for the session only (an edit in that scene isn't stored), and the format is PNG (the
// clipboard's too: it takes PNG only). Also what the
// rows and the take share: the canvas's size, the picked camera, the PostFX path's reason, the
// samples and the file name. The window listens for changes (`setSnapshotChangeListener`).
import * as THREE from 'three/webgpu';
import {
  getActiveCamera,
  getAllCamerasAsArray,
  getCameraByAppId,
} from '../../kernel/camera/Camera';
import { getRenderer } from '../../kernel/render/Renderer';
import { getRenderPipeline } from '../../kernel/render/RenderHooks';
import { getActiveViewId, isRuntimeViewActive } from '../../kernel/render/Views';
import { getCurrentSceneId } from '../../kernel/scene/Scene';
import { resolveSnapshotFileName, type SnapshotFileNameValues } from './_dbg__SnapshotFileName';
import { isFolderPickerAvailable } from './_dbg__SnapshotFolder';
import { getHubImagePath, getHubImageStart } from './_dbg__HubImage';
import {
  DEFAULT_SNAPSHOT_SETTINGS,
  getSnapshotSize,
  readSnapshotSettings,
  resolveSnapshotSamples,
  SNAPSHOT_FORMATS,
  writeSnapshotSettings,
  type SnapshotSettings,
  type SnapshotSize,
} from './_dbg__SnapshotSettings';

/** Read from localStorage on the first use, not at the module's load */
let stored: SnapshotSettings = { ...DEFAULT_SNAPSHOT_SETTINGS };
let isStoredRead = false;

/** What a Hub image's size and background follow in the window: its own for the session */
const HUB_KEYS = ['preset', 'width', 'height', 'transparent'] as const;
type HubValues = Partial<Pick<SnapshotSettings, (typeof HUB_KEYS)[number]>>;
/** The session's changes to a scene's Hub image's size and background, by scene id */
const hubEdits = new Map<string, HubValues>();

let onChange: (() => void) | null = null;

/** The window's listener: the settings or the last snapshot changed (null: none). */
export const setSnapshotChangeListener = (listener: (() => void) | null) => {
  onChange = listener;
};

/** Tells the window something it shows changed, after the current write has finished. */
export const notifySnapshotChange = () => {
  queueMicrotask(() => onChange?.());
};

const getStored = () => {
  if (!isStoredRead) {
    stored = readSnapshotSettings();
    isStoredRead = true;
  }
  return stored;
};

/** The destination a take uses: Folder only where the browser can pick one (a stored Folder is
 * Downloads elsewhere). */
export const getSnapshotDestination = () => {
  const { destination } = getStored();
  return destination === 'FOLDER' && !isFolderPickerAvailable() ? 'DOWNLOADS' : destination;
};

/** Whether a take saves the scene's Hub image. */
export const isHubImageDestination = () => getSnapshotDestination() === 'HUB_IMAGE';

/** Whether the destination takes PNG only (a Hub image, the clipboard). */
export const isPngOnlyDestination = () =>
  getSnapshotDestination() === 'HUB_IMAGE' || getSnapshotDestination() === 'CLIPBOARD';

/** Whether a take is also copied to the clipboard: "Copy to the clipboard too" with a destination
 * that saves. */
export const isCopyToo = () =>
  getStored().copyToClipboard &&
  getSnapshotDestination() !== 'CLIPBOARD' &&
  getSnapshotDestination() !== 'SHOW_ONLY';

/** The settings a take uses now (see the module comment): the stored ones, or the current
 * scene's Hub image's over them. */
export const getUsedSettings = (): SnapshotSettings => {
  const settings = getStored();
  if (getSnapshotDestination() === 'CLIPBOARD') return { ...settings, format: 'PNG' };
  if (!isHubImageDestination()) return settings;
  const sceneId = getCurrentSceneId() ?? '';
  return { ...settings, format: 'PNG', ...getHubImageStart(sceneId), ...hubEdits.get(sceneId) };
};

/**
 * Changes the settings. With Hub image the destination, the size and the background go to the
 * current scene's Hub image for the session; everything else is stored.
 */
export const updateSnapshotSettings = (partial: Partial<SnapshotSettings>) => {
  const toStore: Partial<SnapshotSettings> = { ...partial };
  if (isHubImageDestination()) {
    const sceneId = getCurrentSceneId() ?? '';
    const edits: HubValues = { ...hubEdits.get(sceneId) };
    for (const key of HUB_KEYS) {
      if (!(key in toStore)) continue;
      Object.assign(edits, { [key]: toStore[key] });
      delete toStore[key];
    }
    hubEdits.set(sceneId, edits);
  }
  stored = { ...getStored(), ...toStore };
  writeSnapshotSettings(stored);
  notifySnapshotChange();
};

const canvasSize = new THREE.Vector2();

/** The canvas's drawing buffer: what the screen shows, pixel for pixel. */
export const getCanvasSize = (): SnapshotSize => {
  const renderer = getRenderer();
  if (renderer) renderer.getDrawingBufferSize(canvasSize);
  else canvasSize.set(window.innerWidth * devicePixelRatio, window.innerHeight * devicePixelRatio);
  return {
    width: Math.max(1, Math.round(canvasSize.x)),
    height: Math.max(1, Math.round(canvasSize.y)),
  };
};

/** The size a take has now. */
export const getUsedSize = () => getSnapshotSize(getUsedSettings(), getCanvasSize());

/** The picked camera's object, or undefined for the active camera: `ACTIVE`, an editor view (it
 * renders its own), a camera that isn't in the scene, or the active camera picked by name. */
export const getPickedCamera = () => {
  const { camera: appId } = getStored();
  if (appId === 'ACTIVE' || !isRuntimeViewActive()) return undefined;
  let camera: THREE.Camera | undefined;
  try {
    camera = getCameraByAppId(appId);
  } catch {
    camera = undefined;
  }
  return camera === getActiveCamera() ? undefined : camera;
};

/** Whether the picked camera isn't in this scene (the active camera renders). */
export const isPickedCameraMissing = () => {
  const { camera } = getStored();
  return (
    camera !== 'ACTIVE' &&
    isRuntimeViewActive() &&
    !getAllCamerasAsArray().some((item) => item.appId === camera)
  );
};

/** Why the snapshot can't go through the scene's PostFX, or null when it can. */
export const getPostFxReason = () => {
  if (!isRuntimeViewActive()) return 'An editor view renders without PostFX.';
  if (getUsedSettings().transparent) return 'A transparent background renders directly.';
  if (getPickedCamera()) return 'Only the active camera renders through PostFX.';
  if (!getRenderPipeline()) return 'The scene has no PostFX on.';
  return null;
};

/** Whether a take renders through the scene's PostFX. */
export const isPostFxPath = () => getStored().postFx && getPostFxReason() === null;

/** Whether the renderer antialiases (`AUTO` samples' rule). */
export const isAntialiased = () =>
  ((getRenderer() as THREE.WebGPURenderer | null)?.samples ?? 0) > 0;

/** The samples a take of this size uses. */
export const getUsedSamples = (size: SnapshotSize) =>
  resolveSnapshotSamples(getStored().samples, size, isAntialiased());

/** Why a Hub image can't be taken here, or null. */
export const getHubImageReason = () => {
  if (!isHubImageDestination()) return null;
  if (!isRuntimeViewActive()) return 'A Hub image is of the Runtime view: switch back to it.';
  const sceneId = getCurrentSceneId();
  if (!sceneId || !getHubImagePath(sceneId)) return 'This scene has no scene file in the app.';
  return null;
};

/** A take's file name: the template's, with the format's extension. */
export const getSnapshotFileName = (from: SnapshotSettings, values: SnapshotFileNameValues) =>
  `${resolveSnapshotFileName(from.fileName, values)}.${SNAPSHOT_FORMATS[from.format].extension}`;

/** `{n}`: the snapshots taken in this session. */
let takeCount = 0;

/** Counts a take, returning its `{n}`. */
export const countSnapshotTake = () => ++takeCount;

/** Where the next take goes, for the window's preview: the file name, or a Hub image's path. */
export const getNextSnapshotName = () => {
  const sceneId = getCurrentSceneId() ?? 'scene';
  if (isHubImageDestination()) return getHubImagePath(sceneId) ?? '-';
  return getSnapshotFileName(getUsedSettings(), {
    scene: sceneId,
    view: getActiveViewId(),
    date: new Date(),
    ...getUsedSize(),
    n: takeCount + 1,
  });
};
