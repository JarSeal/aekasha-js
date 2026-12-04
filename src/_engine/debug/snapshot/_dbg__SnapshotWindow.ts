// The snapshot window (p105 D1, D3, D6): one debugger window with a snapshot's settings and a Take
// button, opened from the Æ menu's "Take snapshot…" or the `sc-snapshot` key (`debug/Snapshot.ts`,
// the thin entry), kept in editor views. A take settles where it saves first (a picked folder and
// its permission, `_dbg__SnapshotFolder.ts`, while the press's user activation lasts), renders
// with `takeSnapshotAsync`, encodes the image and saves it (the folder, else the downloads with a
// warning), then shows its thumbnail with Copy and Open. One at a time: the scene, view and
// settings are read when it starts, so a scene switch during the render saves the image named
// after the scene it started in.
import * as THREE from 'three/webgpu';
import { CMP } from '../../ui/core/CMP';
import type { CMPHandle } from '../../ui/core/CMPTypes';
import { createButton, type Button } from '../../ui/components/Button';
import { swallowNextKeyUp } from '../../ui/overlays/OverlayStack';
import {
  closeDraggableWindow,
  openDraggableWindow,
  registerDraggableWindow,
} from '../../ui/overlays/windows/DraggableWindow';
import type { PropertyGridItem } from '../../ui/forms/PropertyGridItems';
import {
  getActiveCamera,
  getAllCamerasAsArray,
  getCameraByAppId,
} from '../../kernel/camera/Camera';
import { getRenderer } from '../../kernel/render/Renderer';
import { getRenderPipeline } from '../../kernel/render/RenderHooks';
import {
  MAX_SNAPSHOT_SIZE,
  snapshotToBlobAsync,
  takeSnapshotAsync,
} from '../../kernel/render/Snapshot';
import { getActiveViewId, isRuntimeViewActive } from '../../kernel/render/Views';
import { getCurrentSceneId } from '../../kernel/scene/Scene';
import { isCurrentlyLoading } from '../../kernel/scene/SceneLoader';
import { lerror, lwarn } from '../../utils/Logger';
import { addDebugToast } from '../DebuggerGUI';
import { encodePNG } from '../DevFiles';
import { SNAPSHOT_WINDOW_ID } from '../Snapshot';
import { getDebugKeyHint } from '../_dbg__OnScreenTools';
import { createDebugWindowGrid, getNoteItem, type DebugWindowGrid } from '../_dbg__DebugWindowGrid';
import { resolveSnapshotFileName, type SnapshotFileNameValues } from './_dbg__SnapshotFileName';
import {
  ensureFolderPermissionAsync,
  getSnapshotFolder,
  hasDefaultSnapshotFolder,
  isFolderPickerAvailable,
  isSnapshotFolderDefault,
  loadDefaultSnapshotFolderAsync,
  NO_FOLDER_PICKER_REASON,
  pickSnapshotFolderAsync,
  resetDefaultSnapshotFolderAsync,
  setSnapshotFolderAsDefaultAsync,
  writeSnapshotToFolderAsync,
  type SnapshotDirectoryHandle,
} from './_dbg__SnapshotFolder';
import {
  DEFAULT_SNAPSHOT_SETTINGS,
  describeSnapshotAspect,
  estimateSnapshotMemoryBytes,
  formatSnapshotBytes,
  getPresetSize,
  getSnapshotSize,
  readSnapshotSettings,
  resolveSnapshotSamples,
  setSnapshotSide,
  SNAPSHOT_FORMATS,
  SNAPSHOT_MEMORY_WARNING_BYTES,
  SNAPSHOT_SIZE_PRESETS,
  writeSnapshotSettings,
  type SnapshotFormat,
  type SnapshotSettings,
  type SnapshotSize,
  type SnapshotSizePreset,
} from './_dbg__SnapshotSettings';
import styles from './SnapshotWindow.module.scss';

/** The window's rows that change with the canvas, the scene or the clock (the file name's
 * time) are read again at this rate while it's open */
const REFRESH_MS = 500;

/** Read from localStorage on the first build, not at the module's load */
let settings: SnapshotSettings = { ...DEFAULT_SNAPSHOT_SETTINGS };
let areSettingsRead = false;
let isTaking = false;
/** `{n}`: the snapshots taken in this session */
let takeCount = 0;

type LastSnapshot = {
  blob: Blob;
  /** The thumbnail's, Open's and the download's URL, revoked when the next one replaces it */
  url: string;
  size: SnapshotSize;
  fileName: string;
  /** Where it went: 'Downloads', 'the folder "shots"' */
  where: string;
};
let last: LastSnapshot | null = null;

/** The open window's parts (null while it's closed) */
type WindowParts = {
  grid: DebugWindowGrid;
  takeButton: Button;
  syncLast: () => void;
};
let parts: WindowParts | null = null;

// The settings

const updateSettings = (partial: Partial<SnapshotSettings>) => {
  settings = { ...settings, ...partial };
  writeSnapshotSettings(settings);
  // After the field's own write has finished: the rows that depend on it read it again
  queueMicrotask(refreshWindow);
};

const canvasSize = new THREE.Vector2();

/** The canvas's drawing buffer: what the screen shows, pixel for pixel */
const getCanvasSize = (): SnapshotSize => {
  const renderer = getRenderer();
  if (renderer) renderer.getDrawingBufferSize(canvasSize);
  else canvasSize.set(window.innerWidth * devicePixelRatio, window.innerHeight * devicePixelRatio);
  return {
    width: Math.max(1, Math.round(canvasSize.x)),
    height: Math.max(1, Math.round(canvasSize.y)),
  };
};

const getSize = () => getSnapshotSize(settings, getCanvasSize());

/** The picked camera's object, or undefined for the active camera: `ACTIVE`, an editor view (it
 * renders its own), a camera that isn't in the scene, or the active camera picked by name */
const getPickedCamera = () => {
  if (settings.camera === 'ACTIVE' || !isRuntimeViewActive()) return undefined;
  let camera: THREE.Camera | undefined;
  try {
    camera = getCameraByAppId(settings.camera);
  } catch {
    camera = undefined;
  }
  return camera === getActiveCamera() ? undefined : camera;
};

const isPickedCameraMissing = () =>
  settings.camera !== 'ACTIVE' &&
  isRuntimeViewActive() &&
  !getAllCamerasAsArray().some((camera) => camera.appId === settings.camera);

/** Why the snapshot can't go through the scene's PostFX, or null when it can */
const getPostFxReason = () => {
  if (!isRuntimeViewActive()) return 'An editor view renders without PostFX.';
  if (settings.transparent) return 'A transparent background renders directly.';
  if (getPickedCamera()) return 'Only the active camera renders through PostFX.';
  if (!getRenderPipeline()) return 'The scene has no PostFX on.';
  return null;
};

const isPostFxPath = () => settings.postFx && getPostFxReason() === null;

const isAntialiased = () => ((getRenderer() as THREE.WebGPURenderer | null)?.samples ?? 0) > 0;

const getSamples = (size: SnapshotSize) =>
  resolveSnapshotSamples(settings.samples, size, isAntialiased());

const getTakeDisabledReason = () => {
  if (isCurrentlyLoading()) return 'Loading the scene…';
  if (!getRenderer()) return 'The renderer isn’t ready.';
  return null;
};

const getFormatInfo = (format: SnapshotFormat = settings.format) => SNAPSHOT_FORMATS[format];

const getFileName = (from: SnapshotSettings, values: SnapshotFileNameValues) =>
  `${resolveSnapshotFileName(from.fileName, values)}.${getFormatInfo(from.format).extension}`;

/** The name the next snapshot gets, for the window's preview */
const getNextFileName = () =>
  getFileName(settings, {
    scene: getCurrentSceneId() ?? 'scene',
    view: getActiveViewId(),
    date: new Date(),
    ...getSize(),
    n: takeCount + 1,
  });

// Saving

const downloadBlob = (fileName: string, url: string) => {
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
};

/** A PNG of an encoded image (WebP, JPEG), for the clipboard: browsers take PNG only */
const toPngAsync = async (blob: Blob) => {
  if (blob.type === 'image/png') return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas.convertToBlob({ type: 'image/png' });
};

/** Copies an image to the clipboard as a PNG; warns with a toast when it can't */
const copyToClipboardAsync = async (blob: Blob) => {
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      throw new Error('This browser can’t copy images to the clipboard.');
    }
    // The promise, not its result: the browser keeps the press's user activation for it
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': toPngAsync(blob) })]);
    return true;
  } catch (err) {
    addDebugToast({
      type: 'warning',
      title: 'Not copied to the clipboard',
      message: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
};

const setLast = (snapshot: Omit<LastSnapshot, 'url'>) => {
  if (last) URL.revokeObjectURL(last.url);
  last = { ...snapshot, url: URL.createObjectURL(snapshot.blob) };
  parts?.syncLast();
  return last;
};

/** Where a take saves: the downloads (with why, when the folder couldn't be used), or the folder */
type SaveTarget =
  | { kind: 'DOWNLOADS'; fallbackReason?: string }
  | { kind: 'FOLDER'; dir: SnapshotDirectoryHandle };

/** Folder only where the browser can pick one: elsewhere a stored Folder is Downloads */
const getDestination = () =>
  settings.destination === 'FOLDER' && isFolderPickerAvailable() ? 'FOLDER' : 'DOWNLOADS';

/**
 * The take's save target, settled before it renders: the folder (picked now when none is) and its
 * permission are asked for while the press's user activation lasts. Null: the picker was
 * cancelled, so nothing is taken.
 */
const getSaveTargetAsync = async (
  destination: SnapshotSettings['destination']
): Promise<SaveTarget | null> => {
  if (destination !== 'FOLDER' || !isFolderPickerAvailable()) return { kind: 'DOWNLOADS' };
  await loadDefaultSnapshotFolderAsync();
  const dir = getSnapshotFolder() ?? (await pickSnapshotFolderAsync());
  if (!dir) return null;
  queueMicrotask(refreshWindow);
  if (!(await ensureFolderPermissionAsync(dir))) {
    return {
      kind: 'DOWNLOADS',
      fallbackReason: `No permission to write to the folder "${dir.name}".`,
    };
  }
  return { kind: 'FOLDER', dir };
};

/** Saves the image where the target says, falling back to the downloads with a warning toast */
const saveAsync = async (target: SaveTarget, fileName: string, blob: Blob, size: SnapshotSize) => {
  const sizeText = `${size.width} × ${size.height}`;
  let fallbackReason = target.kind === 'DOWNLOADS' ? target.fallbackReason : undefined;
  if (target.kind === 'FOLDER') {
    const result = await writeSnapshotToFolderAsync(target.dir, fileName, blob);
    if (result.status === 'SAVED') {
      const where = `the folder "${target.dir.name}"`;
      setLast({ blob, size, fileName: result.fileName, where });
      addDebugToast({
        title: 'Snapshot saved',
        message: `${result.fileName} in ${where} (${sizeText})`,
      });
      return;
    }
    fallbackReason = result.reason;
  }
  const saved = setLast({ blob, size, fileName, where: 'Downloads' });
  downloadBlob(fileName, saved.url);
  if (fallbackReason) {
    lwarn(`Snapshot downloaded instead: ${fallbackReason}`);
    addDebugToast({
      type: 'warning',
      title: 'Snapshot downloaded instead',
      message: `${fallbackReason} ${fileName} (${sizeText})`,
    });
    return;
  }
  addDebugToast({ title: 'Snapshot downloaded', message: `${fileName} (${sizeText})` });
};

/**
 * Takes a snapshot with the window's settings and saves it (see the module comment). A take
 * running, or a scene load, makes it a no-op; never rejects (a failure is a toast).
 * @internal
 */
export const _takeSnapshotAsync = async () => {
  if (isTaking || getTakeDisabledReason() !== null) return;
  isTaking = true;
  syncTakeButton();
  // Everything the take needs is read now: a scene switch during the render changes none of it
  const used = { ...settings };
  const size = getSize();
  const format = getFormatInfo(used.format);
  const nameValues = {
    scene: getCurrentSceneId() ?? 'scene',
    view: getActiveViewId(),
    date: new Date(),
  };
  const opts = {
    ...size,
    camera: getPickedCamera(),
    postFx: used.postFx,
    hideDebugHelpers: !used.showHelpers,
    transparent: used.transparent,
    samples: getSamples(size),
  };
  try {
    const target = await getSaveTargetAsync(used.destination);
    if (!target) {
      addDebugToast({ type: 'warning', title: 'No snapshot taken', message: 'No folder chosen.' });
      return;
    }
    const fileName = getFileName(used, { ...nameValues, ...size, n: ++takeCount });
    const snapshot = await takeSnapshotAsync(opts);
    // No scene check after the await (D6): the image exists, and saving it is what was asked
    const blob =
      used.format === 'PNG'
        ? await encodePNG(snapshot)
        : await snapshotToBlobAsync(snapshot, { type: format.type, quality: used.quality });
    await saveAsync(target, fileName, blob, size);
    if (used.copyToClipboard) await copyToClipboardAsync(blob);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    lerror(`The snapshot failed: ${message}`, err);
    addDebugToast({ type: 'alert', title: 'The snapshot failed', message });
  } finally {
    isTaking = false;
    syncTakeButton();
  }
};

// The window

function syncTakeButton() {
  if (!parts) return;
  const { takeButton } = parts;
  const reason = getTakeDisabledReason();
  if (takeButton.isLoading() !== isTaking) takeButton.setLoading(isTaking);
  if (takeButton.isDisabled() !== (reason !== null)) {
    takeButton.setDisabled(reason !== null, reason ?? undefined);
  }
}

function refreshWindow() {
  if (!parts) return;
  parts.grid.grid.refresh();
  syncTakeButton();
}

const getSizeOptions = () => {
  const canvas = getCanvasSize();
  return SNAPSHOT_SIZE_PRESETS.map(({ id, label }) => {
    if (id === 'CUSTOM') return { label, value: id };
    const { width, height } = getPresetSize(id, settings, canvas);
    return { label: `${label} (${width} × ${height})`, value: id };
  });
};

const getCameraOptions = () => [
  { label: 'Active camera', value: 'ACTIVE' },
  ...getAllCamerasAsArray().map(({ appId, name }) => ({ label: name, value: appId })),
];

const getSamplesOptions = () => {
  const auto = resolveSnapshotSamples('AUTO', getSize(), isAntialiased());
  return [
    { label: `Auto (${auto || 'off'})`, value: 'AUTO' },
    { label: 'Off', value: 0 },
    { label: '2', value: 2 },
    { label: '4', value: 4 },
  ];
};

const getMemoryText = () => {
  const size = getSize();
  const bytes = estimateSnapshotMemoryBytes(size, isPostFxPath() ? 0 : getSamples(size));
  const text = `≈ ${formatSnapshotBytes(bytes)}`;
  return bytes > SNAPSHOT_MEMORY_WARNING_BYTES ? `${text}: the GPU may run out of memory` : text;
};

const getCameraNote = () => {
  if (!isRuntimeViewActive()) return 'An editor view renders through its own camera.';
  if (isPickedCameraMissing()) {
    return `The camera "${settings.camera}" isn't in this scene: the active camera renders.`;
  }
  return '';
};

/** A setting's binding: the field writes only its own kind's values (a select its options', a
 * checkbox a boolean), so the value is the key's type */
const bindSetting = <K extends keyof SnapshotSettings>(key: K) => ({
  get: () => settings[key],
  set: (value: unknown) => updateSettings({ [key]: value as SnapshotSettings[K] }),
});

const getSideItem = (side: 'width' | 'height', label: string): PropertyGridItem => ({
  label,
  kind: 'number',
  min: 1,
  max: MAX_SNAPSHOT_SIZE,
  step: 1,
  unit: 'px',
  get: () => getSize()[side],
  set: (value) => updateSettings(setSnapshotSide(settings, side, Number(value), getCanvasSize())),
});

// Downloads, and Folder where the browser can pick one (the select has no disabled options: the
// note under it says why it's missing)
const getDestinationOptions = () => [
  { label: 'Downloads', value: 'DOWNLOADS' },
  ...(isFolderPickerAvailable() ? [{ label: 'Folder', value: 'FOLDER' }] : []),
];

const getFolderText = () => {
  const dir = getSnapshotFolder();
  if (!dir) return 'None yet: picked on the first snapshot';
  return isSnapshotFolderDefault() ? `${dir.name} (the default)` : dir.name;
};

/** A folder action's failure (the storage, the picker) as a toast */
const toastFolderError = (title: string) => (err: unknown) => {
  lerror(title, err);
  addDebugToast({
    type: 'alert',
    title,
    message: err instanceof Error ? err.message : String(err),
  });
};

/** Choose folder…, Set as default and Reset default, while Folder is the destination */
const getFolderButtonsItem = (): PropertyGridItem => ({
  type: 'custom',
  build: (container) => {
    const row = container.add({ class: styles.folderButtons });
    const choose = createButton({
      label: 'Choose folder…',
      size: 'sm',
      onClick: () =>
        void pickSnapshotFolderAsync().then(
          refreshWindow,
          toastFolderError('Choosing a folder failed')
        ),
    });
    const setDefault = createButton({
      label: 'Set as default',
      size: 'sm',
      focusableWhenDisabled: true,
      onClick: () =>
        void setSnapshotFolderAsDefaultAsync().then(() => {
          refreshWindow();
          addDebugToast({
            title: 'Default snapshot folder set',
            message: `Every session starts from "${getSnapshotFolder()?.name ?? ''}".`,
          });
        }, toastFolderError('Setting the default folder failed')),
    });
    const reset = createButton({
      label: 'Reset default',
      size: 'sm',
      focusableWhenDisabled: true,
      onClick: () =>
        void resetDefaultSnapshotFolderAsync().then(() => {
          refreshWindow();
          addDebugToast({ title: 'Default snapshot folder cleared' });
        }, toastFolderError('Clearing the default folder failed')),
    });
    row.add(choose.cmp);
    row.add(setDefault.cmp);
    row.add(reset.cmp);
    const refresh = () => {
      if (getDestination() === 'FOLDER') row.removeAttr('hidden');
      else row.updateAttr({ hidden: '' });
      const setReason = !getSnapshotFolder()
        ? 'Choose a folder first.'
        : isSnapshotFolderDefault()
          ? 'This folder is the default.'
          : null;
      if (setDefault.isDisabled() !== (setReason !== null)) {
        setDefault.setDisabled(setReason !== null, setReason ?? undefined);
      }
      const resetReason = hasDefaultSnapshotFolder() ? null : 'No default folder is set.';
      if (reset.isDisabled() !== (resetReason !== null)) {
        reset.setDisabled(resetReason !== null, resetReason ?? undefined);
      }
    };
    refresh();
    return refresh;
  },
});

const getItems = (): PropertyGridItem[] => [
  {
    label: 'Size',
    options: getSizeOptions,
    get: () => settings.preset,
    set: (value) => {
      const preset = value as SnapshotSizePreset;
      // Custom starts from the size shown
      updateSettings(preset === 'CUSTOM' ? { preset, ...getSize() } : { preset });
    },
  },
  getSideItem('width', 'Width'),
  getSideItem('height', 'Height'),
  {
    label: 'Lock aspect',
    ...bindSetting('lockAspect'),
  },
  {
    label: 'Aspect',
    readonly: true,
    get: () => describeSnapshotAspect(getSize(), getCanvasSize()),
  },
  { label: 'GPU memory', readonly: true, get: getMemoryText },
  { type: 'separator' },
  {
    label: 'Camera',
    options: getCameraOptions,
    disabled: () => !isRuntimeViewActive(),
    ...bindSetting('camera'),
  },
  getNoteItem(getCameraNote),
  {
    label: 'PostFX',
    disabled: () => getPostFxReason() !== null,
    get: () => settings.postFx && getPostFxReason() === null,
    set: (value) => updateSettings({ postFx: Boolean(value) }),
  },
  getNoteItem(() => getPostFxReason() ?? ''),
  {
    label: 'Transparent background',
    ...bindSetting('transparent'),
  },
  {
    label: 'Show debug helpers',
    ...bindSetting('showHelpers'),
  },
  {
    label: 'MSAA samples',
    options: getSamplesOptions,
    // The PostFX path renders through the scene's own passes
    disabled: isPostFxPath,
    ...bindSetting('samples'),
  },
  { type: 'separator' },
  {
    label: 'Format',
    options: (Object.keys(SNAPSHOT_FORMATS) as SnapshotFormat[]).map((format) => ({
      label: SNAPSHOT_FORMATS[format].label,
      value: format,
    })),
    ...bindSetting('format'),
  },
  {
    label: 'Quality',
    kind: 'slider',
    min: 0.1,
    max: 1,
    step: 0.01,
    hidden: () => settings.format === 'PNG',
    ...bindSetting('quality'),
  },
  {
    label: 'File name',
    kind: 'text',
    placeholder: '{scene}_{date}-{time}_{w}x{h}',
    hint: 'Tokens: {scene} {view} {date} {time} {w} {h} {n}',
    ...bindSetting('fileName'),
  },
  { label: 'Saved as', readonly: true, get: getNextFileName },
  {
    label: 'Destination',
    options: getDestinationOptions,
    get: getDestination,
    set: (value) => updateSettings({ destination: value === 'FOLDER' ? 'FOLDER' : 'DOWNLOADS' }),
  },
  getNoteItem(() => (isFolderPickerAvailable() ? '' : NO_FOLDER_PICKER_REASON)),
  {
    label: 'Folder',
    readonly: true,
    hidden: () => getDestination() !== 'FOLDER',
    get: getFolderText,
  },
  getFolderButtonsItem(),
  {
    label: 'Copy to the clipboard too',
    ...bindSetting('copyToClipboard'),
  },
];

/** The last snapshot: its thumbnail, what it was and where it went, Copy and Open */
const buildLastSection = () => {
  const section = CMP({ class: styles.last, attr: { hidden: '' } });
  section.add({ tag: 'h3', class: styles.lastHeading, text: 'Last snapshot' });
  const image = section.add({
    tag: 'img',
    class: styles.thumbnail,
    attr: { alt: 'The last snapshot' },
  });
  const caption = section.add({ tag: 'p', class: styles.caption });
  const buttons = section.add({ class: styles.lastButtons });
  buttons.add(
    createButton({
      label: 'Copy',
      size: 'sm',
      onClick: () => {
        if (!last) return;
        void copyToClipboardAsync(last.blob).then(
          (isCopied) => isCopied && addDebugToast({ title: 'Snapshot copied to the clipboard' })
        );
      },
    }).cmp
  );
  buttons.add(
    createButton({
      label: 'Open',
      size: 'sm',
      onClick: () => {
        if (last && !window.open(last.url, '_blank')) {
          addDebugToast({ type: 'warning', title: 'The browser blocked the new tab' });
        }
      },
    }).cmp
  );

  let shownUrl: string | null = null;
  const syncLast = () => {
    if (!last) return;
    if (shownUrl === last.url) return;
    shownUrl = last.url;
    section.removeAttr('hidden');
    image.updateAttr({ src: last.url });
    const { width, height } = last.size;
    caption.updateText(`${last.fileName}, ${width} × ${height}, to ${last.where}`);
  };
  return { section, syncLast };
};

/** Escape in the window closes it: the kit's overlay stack closes dialogs only, and a key a
 * piece inside used (an open list, typed text) never gets here. Returns the remover. */
const listenEscape = (windowElem: HTMLElement) => {
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    e.stopPropagation();
    swallowNextKeyUp(e.key);
    closeDraggableWindow(SNAPSHOT_WINDOW_ID);
  };
  windowElem.addEventListener('keydown', onKeyDown);
  return () => windowElem.removeEventListener('keydown', onKeyDown);
};

/** The window's content: built on every open, and again after a scene load remounts it */
const buildContent = (): CMPHandle => {
  if (!areSettingsRead) {
    settings = readSnapshotSettings();
    areSettingsRead = true;
  }
  let timer = 0;
  let removeEscape: (() => void) | null = null;
  const grid = createDebugWindowGrid({
    items: getItems(),
    onRemove: () => {
      window.clearInterval(timer);
      removeEscape?.();
      parts = null;
    },
  });
  const footer = grid.cmp.add({ class: styles.footer });
  const takeButton = createButton({
    label: 'Take snapshot',
    variant: 'primary',
    kbd: getDebugKeyHint('sc-snapshot'),
    focusableWhenDisabled: true,
    class: styles.takeButton,
    onClick: () => void _takeSnapshotAsync(),
  });
  footer.add(takeButton.cmp);
  const { section, syncLast } = buildLastSection();
  footer.add(section);
  parts = { grid, takeButton, syncLast };
  // The stored default folder, once per page: its rows show it when it's read
  void loadDefaultSnapshotFolderAsync().then(refreshWindow);
  syncLast();
  syncTakeButton();
  timer = window.setInterval(refreshWindow, REFRESH_MS);
  // The window's element exists once the content is in it
  queueMicrotask(() => {
    const windowElem = grid.cmp.elem.closest<HTMLElement>('.aekWindow');
    if (windowElem && parts?.grid === grid) removeEscape = listenEscape(windowElem);
  });
  return grid.cmp;
};

// Kept in editor views (Views.ts): a snapshot of the material editor's view too
registerDraggableWindow(SNAPSHOT_WINDOW_ID, { content: buildContent, keepInViews: true });

/**
 * Opens the window, or brings it to the front, with the focus on the Take button.
 * @internal
 */
export const _openSnapshotWindow = () => {
  openDraggableWindow({
    id: SNAPSHOT_WINDOW_ID,
    title: 'Snapshot',
    icon: 'camera',
    isDebugWindow: true,
    size: { w: 360, h: 640 },
    focusFirstElement: false,
  });
  parts?.takeButton.cmp.focus();
};

/**
 * Whether the window is open (its content mounted).
 * @internal
 */
export const _isSnapshotWindowOpen = () => parts !== null;
