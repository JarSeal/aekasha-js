// The snapshot window (p105 D1, D3): one debugger window with a snapshot's settings and a Take
// button, opened from the Æ menu's "Take snapshot…" or the `sc-snapshot` key (`debug/Snapshot.ts`,
// the thin entry), kept in editor views. Its rows read and write `_dbg__SnapshotState.ts`; the
// take and the saves are `_dbg__SnapshotTake.ts`; after a take it shows the last snapshot's
// thumbnail with Copy, Open and Download. While it's open, the framing guide shows the snapshot's frame over
// the canvas (`_dbg__SnapshotFramingGuide.ts`).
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
import { getAllCamerasAsArray } from '../../kernel/camera/Camera';
import { MAX_SNAPSHOT_SIZE } from '../../kernel/render/Snapshot';
import { isRuntimeViewActive } from '../../kernel/render/Views';
import { lerror } from '../../utils/Logger';
import { addDebugToast } from '../DebuggerGUI';
import { SNAPSHOT_WINDOW_ID } from '../Snapshot';
import { getDebugKeyHint } from '../_dbg__OnScreenTools';
import { createDebugWindowGrid, getNoteItem, type DebugWindowGrid } from '../_dbg__DebugWindowGrid';
import {
  getSnapshotFolder,
  hasDefaultSnapshotFolder,
  isFolderPickerAvailable,
  isSnapshotFolderDefault,
  loadDefaultSnapshotFolderAsync,
  NO_FOLDER_PICKER_REASON,
  pickSnapshotFolderAsync,
  resetDefaultSnapshotFolderAsync,
  setSnapshotFolderAsDefaultAsync,
} from './_dbg__SnapshotFolder';
import {
  createSnapshotFramingGuide,
  getFramingGuideNote,
  type SnapshotFramingGuide,
} from './_dbg__SnapshotFramingGuide';
import {
  describeSnapshotAspect,
  estimateSnapshotMemoryBytes,
  formatSnapshotBytes,
  getPresetSize,
  resolveSnapshotSamples,
  setSnapshotSide,
  SNAPSHOT_FORMATS,
  SNAPSHOT_MEMORY_WARNING_BYTES,
  SNAPSHOT_SIZE_PRESETS,
  type SnapshotDestination,
  type SnapshotFormat,
  type SnapshotSettings,
  type SnapshotSizePreset,
} from './_dbg__SnapshotSettings';
import {
  getCanvasSize,
  getHubImageReason,
  getNextSnapshotName,
  getPostFxReason,
  getSnapshotDestination,
  getUsedSamples,
  getUsedSettings,
  getUsedSize,
  isAntialiased,
  isHubImageDestination,
  isPickedCameraMissing,
  isPngOnlyDestination,
  isPostFxPath,
  setSnapshotChangeListener,
  updateSnapshotSettings,
} from './_dbg__SnapshotState';
import {
  copySnapshotToClipboardAsync,
  downloadBlob,
  getLastSnapshot,
  getTakeDisabledReason,
  isSnapshotTaking,
  takeSnapshotWithSettingsAsync,
} from './_dbg__SnapshotTake';
import styles from './SnapshotWindow.module.scss';

/** The window's rows that change with the canvas, the scene or the clock (the file name's
 * time) are read again at this rate while it's open */
const REFRESH_MS = 500;

/** The open window's parts (null while it's closed) */
type WindowParts = {
  grid: DebugWindowGrid;
  takeButton: Button;
  syncLast: () => void;
  framingGuide: SnapshotFramingGuide;
};
let parts: WindowParts | null = null;

const syncTakeButton = () => {
  if (!parts) return;
  const { takeButton } = parts;
  const reason = getTakeDisabledReason();
  if (takeButton.isLoading() !== isSnapshotTaking()) takeButton.setLoading(isSnapshotTaking());
  if (takeButton.isDisabled() !== (reason !== null)) {
    takeButton.setDisabled(reason !== null, reason ?? undefined);
  }
};

const refreshWindow = () => {
  if (!parts) return;
  parts.grid.grid.refresh();
  parts.syncLast();
  parts.framingGuide.sync();
  syncTakeButton();
};

// The rows

const getSizeOptions = () => {
  const canvas = getCanvasSize();
  const used = getUsedSettings();
  return SNAPSHOT_SIZE_PRESETS.map(({ id, label }) => {
    if (id === 'CUSTOM') return { label, value: id };
    const { width, height } = getPresetSize(id, used, canvas);
    return { label: `${label} (${width} × ${height})`, value: id };
  });
};

const getCameraOptions = () => [
  { label: 'Active camera', value: 'ACTIVE' },
  ...getAllCamerasAsArray().map(({ appId, name }) => ({ label: name, value: appId })),
];

const getSamplesOptions = () => {
  const auto = resolveSnapshotSamples('AUTO', getUsedSize(), isAntialiased());
  return [
    { label: `Auto (${auto || 'off'})`, value: 'AUTO' },
    { label: 'Off', value: 0 },
    { label: '2', value: 2 },
    { label: '4', value: 4 },
  ];
};

const getMemoryText = () => {
  const size = getUsedSize();
  const bytes = estimateSnapshotMemoryBytes(size, isPostFxPath() ? 0 : getUsedSamples(size));
  const text = `≈ ${formatSnapshotBytes(bytes)}`;
  return bytes > SNAPSHOT_MEMORY_WARNING_BYTES ? `${text}: the GPU may run out of memory` : text;
};

const getCameraNote = () => {
  if (!isRuntimeViewActive()) return 'An editor view renders through its own camera.';
  if (isPickedCameraMissing()) {
    return `The camera "${getUsedSettings().camera}" isn't in this scene: the active camera renders.`;
  }
  return '';
};

/** A setting's binding: the field writes only its own kind's values (a select its options', a
 * checkbox a boolean), so the value is the key's type */
const bindSetting = <K extends keyof SnapshotSettings>(key: K) => ({
  get: () => getUsedSettings()[key],
  set: (value: unknown) => updateSnapshotSettings({ [key]: value as SnapshotSettings[K] }),
});

const getSideItem = (side: 'width' | 'height', label: string): PropertyGridItem => ({
  label,
  kind: 'number',
  min: 1,
  max: MAX_SNAPSHOT_SIZE,
  step: 1,
  unit: 'px',
  get: () => getUsedSize()[side],
  set: (value) => {
    const next = setSnapshotSide(getUsedSettings(), side, Number(value), getCanvasSize());
    updateSnapshotSettings({ preset: next.preset, width: next.width, height: next.height });
  },
});

// Downloads, Folder where the browser can pick one (the select has no disabled options: the note
// under it says why it's missing), the scene's Hub image, and no file: the clipboard or the window
const getDestinationOptions = () => [
  { label: 'Downloads', value: 'DOWNLOADS' },
  ...(isFolderPickerAvailable() ? [{ label: 'Folder', value: 'FOLDER' }] : []),
  { label: 'Hub image', value: 'HUB_IMAGE' },
  { label: 'Clipboard only', value: 'CLIPBOARD' },
  { label: 'Show only (no file)', value: 'SHOW_ONLY' },
];

const getDestinationNote = () => {
  const destination = getSnapshotDestination();
  if (!isFolderPickerAvailable() && destination === 'DOWNLOADS') {
    return NO_FOLDER_PICKER_REASON;
  }
  if (destination === 'CLIPBOARD') {
    return 'Copied as a PNG, no file saved. The last snapshot below can still be downloaded.';
  }
  if (destination === 'SHOW_ONLY') {
    return 'Nothing saved: the last snapshot below shows it, with Copy, Open and Download.';
  }
  if (!isHubImageDestination()) return '';
  return (
    getHubImageReason() ??
    'A PNG beside the scene file, through the dev files. Its size and background are the scene’s Hub image’s: a change lasts the session.'
  );
};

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

/** Disables a button with its reason, writing only a change */
const syncButtonReason = (button: Button, reason: string | null) => {
  if (button.isDisabled() !== (reason !== null)) {
    button.setDisabled(reason !== null, reason ?? undefined);
  }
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
      if (getSnapshotDestination() === 'FOLDER') row.removeAttr('hidden');
      else row.updateAttr({ hidden: '' });
      syncButtonReason(
        setDefault,
        !getSnapshotFolder()
          ? 'Choose a folder first.'
          : isSnapshotFolderDefault()
            ? 'This folder is the default.'
            : null
      );
      syncButtonReason(reset, hasDefaultSnapshotFolder() ? null : 'No default folder is set.');
    };
    refresh();
    return refresh;
  },
});

const getItems = (): PropertyGridItem[] => [
  {
    label: 'Size',
    options: getSizeOptions,
    get: () => getUsedSettings().preset,
    set: (value) => {
      const preset = value as SnapshotSizePreset;
      // Custom starts from the size shown
      updateSnapshotSettings(preset === 'CUSTOM' ? { preset, ...getUsedSize() } : { preset });
    },
  },
  getSideItem('width', 'Width'),
  getSideItem('height', 'Height'),
  { label: 'Lock aspect', ...bindSetting('lockAspect') },
  {
    label: 'Aspect',
    readonly: true,
    get: () => describeSnapshotAspect(getUsedSize(), getCanvasSize()),
  },
  {
    label: 'Framing guide',
    hint: 'The snapshot’s frame over the canvas while this window is open',
    ...bindSetting('framingGuide'),
  },
  getNoteItem(getFramingGuideNote),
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
    get: isPostFxPath,
    set: (value) => updateSnapshotSettings({ postFx: Boolean(value) }),
  },
  getNoteItem(() => getPostFxReason() ?? ''),
  { label: 'Transparent background', ...bindSetting('transparent') },
  { label: 'Show debug helpers', ...bindSetting('showHelpers') },
  {
    label: 'MSAA samples',
    options: getSamplesOptions,
    // The PostFX path renders through the scene's own passes
    disabled: isPostFxPath,
    ...bindSetting('samples'),
  },
  { type: 'separator' },
  {
    label: 'Destination',
    options: getDestinationOptions,
    get: getSnapshotDestination,
    set: (value) => updateSnapshotSettings({ destination: value as SnapshotDestination }),
  },
  getNoteItem(getDestinationNote),
  {
    label: 'Folder',
    readonly: true,
    hidden: () => getSnapshotDestination() !== 'FOLDER',
    get: getFolderText,
  },
  getFolderButtonsItem(),
  {
    label: 'Format',
    options: (Object.keys(SNAPSHOT_FORMATS) as SnapshotFormat[]).map((format) => ({
      label: SNAPSHOT_FORMATS[format].label,
      value: format,
    })),
    // A Hub image and the clipboard are PNGs
    disabled: isPngOnlyDestination,
    ...bindSetting('format'),
  },
  {
    label: 'Quality',
    kind: 'slider',
    min: 0.1,
    max: 1,
    step: 0.01,
    hidden: () => getUsedSettings().format === 'PNG',
    ...bindSetting('quality'),
  },
  {
    label: 'File name',
    kind: 'text',
    placeholder: '{scene}_{date}-{time}_{w}x{h}',
    hint: 'Tokens: {scene} {view} {date} {time} {w} {h} {n}',
    // A Hub image's name is its scene's
    disabled: isHubImageDestination,
    ...bindSetting('fileName'),
  },
  { label: 'File', readonly: true, get: getNextSnapshotName },
  {
    label: 'Copy to the clipboard too',
    // The clipboard is the destination, or nothing is saved to copy beside
    hidden: () =>
      getSnapshotDestination() === 'CLIPBOARD' || getSnapshotDestination() === 'SHOW_ONLY',
    ...bindSetting('copyToClipboard'),
  },
];

/** The last snapshot: its thumbnail, what it was and what became of it, Copy, Open and Download */
const buildLastSection = () => {
  const section = CMP({ class: styles.last, attr: { hidden: '' } });
  section.add({ tag: 'h3', class: styles.lastHeading, text: 'Last snapshot' });
  const image = section.add({
    tag: 'img',
    class: styles.thumbnail,
    attr: { alt: 'The last snapshot' },
  });
  // A text CMP from the start (`text`), so `updateText` writes it
  const caption = section.add({ tag: 'p', class: styles.caption, text: '' });
  const buttons = section.add({ class: styles.lastButtons });
  buttons.add(
    createButton({
      label: 'Copy',
      size: 'sm',
      onClick: () => {
        const last = getLastSnapshot();
        if (!last) return;
        void copySnapshotToClipboardAsync(last.blob).then(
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
        const last = getLastSnapshot();
        if (last && !window.open(last.url, '_blank')) {
          addDebugToast({ type: 'warning', title: 'The browser blocked the new tab' });
        }
      },
    }).cmp
  );
  buttons.add(
    createButton({
      label: 'Download',
      size: 'sm',
      onClick: () => {
        const last = getLastSnapshot();
        if (last) downloadBlob(last.fileName, last.url);
      },
    }).cmp
  );

  let shownUrl: string | null = null;
  const syncLast = () => {
    const last = getLastSnapshot();
    if (!last || shownUrl === last.url) return;
    shownUrl = last.url;
    section.removeAttr('hidden');
    image.updateAttr({ src: last.url });
    const { width, height } = last.size;
    caption.updateText(`${last.fileName}, ${width} × ${height}: ${last.where}`);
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
  let timer = 0;
  let removeEscape: (() => void) | null = null;
  const framingGuide = createSnapshotFramingGuide();
  const grid = createDebugWindowGrid({
    items: getItems(),
    onRemove: () => {
      window.clearInterval(timer);
      removeEscape?.();
      framingGuide.remove();
      setSnapshotChangeListener(null);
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
    onClick: () => void takeSnapshotWithSettingsAsync(),
  });
  footer.add(takeButton.cmp);
  const { section, syncLast } = buildLastSection();
  footer.add(section);
  parts = { grid, takeButton, syncLast, framingGuide };
  setSnapshotChangeListener(refreshWindow);
  // The stored default folder, once per page: its rows show it when it's read
  void loadDefaultSnapshotFolderAsync().then(refreshWindow);
  syncLast();
  syncTakeButton();
  framingGuide.sync();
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
    size: { w: 360, h: 680 },
    focusFirstElement: false,
  });
  parts?.takeButton.cmp.focus();
};

/**
 * Whether the window is open (its content mounted).
 * @internal
 */
export const _isSnapshotWindowOpen = () => parts !== null;

/**
 * Takes a snapshot with the window's settings (`_dbg__SnapshotTake.ts`): the key's, while the
 * window is open.
 * @internal
 */
export const _takeSnapshotAsync = takeSnapshotWithSettingsAsync;
