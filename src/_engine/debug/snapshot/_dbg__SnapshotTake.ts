// A snapshot's take (p105 D4-D6): it settles where it saves first (a picked folder and its
// permission, while the press's user activation lasts; a Hub image's path), renders with
// `takeSnapshotAsync`, encodes the image and saves it: the downloads, the folder (else the
// downloads with a warning) or the scene's Hub image through the dev files (else downloaded with
// the path to put it at), or no file: only the clipboard, or only the window. Then it's the last
// snapshot, the window's thumbnail, with Copy, Open and Download. A copy to the clipboard starts
// at the press, the image a promise the render resolves: a browser that asks for the press's user
// activation (Safari, Firefox) keeps it for the promise, and an 8K render outlasts it.
// One at a time: the scene, view and settings are read when it starts, so a scene switch during
// the render saves the image named after the scene it started in.
import { snapshotToBlobAsync, takeSnapshotAsync } from '../../kernel/render/Snapshot';
import { getRenderer } from '../../kernel/render/Renderer';
import { getActiveViewId } from '../../kernel/render/Views';
import { getCurrentSceneId } from '../../kernel/scene/Scene';
import { isCurrentlyLoading } from '../../kernel/scene/SceneLoader';
import { lerror, lwarn } from '../../utils/Logger';
import { addDebugToast } from '../DebuggerGUI';
import { encodePNG } from '../DevFiles';
import { getHubImagePath, writeHubImageAsync } from './_dbg__HubImage';
import {
  ensureFolderPermissionAsync,
  getSnapshotFolder,
  loadDefaultSnapshotFolderAsync,
  pickSnapshotFolderAsync,
  writeSnapshotToFolderAsync,
  type SnapshotDirectoryHandle,
} from './_dbg__SnapshotFolder';
import { SNAPSHOT_FORMATS, type SnapshotSize } from './_dbg__SnapshotSettings';
import {
  countSnapshotTake,
  getHubImageReason,
  getPickedCamera,
  getSnapshotDestination,
  getSnapshotFileName,
  getUsedSamples,
  getUsedSettings,
  getUsedSize,
  isCopyToo,
  notifySnapshotChange,
} from './_dbg__SnapshotState';

/** The last snapshot: the window's thumbnail, Copy and Open. */
export type LastSnapshot = {
  blob: Blob;
  /** The thumbnail's, Open's and the download's URL, revoked when the next one replaces it */
  url: string;
  size: SnapshotSize;
  fileName: string;
  /** What became of it, the caption's end: 'downloaded', 'saved in the folder "shots"', 'saved to
   * <a Hub image's path>', 'copied to the clipboard', 'not saved' */
  where: string;
};

let last: LastSnapshot | null = null;
let isTaking = false;

/** The last snapshot, or null before the first. */
export const getLastSnapshot = () => last;

/** Whether a take is running. */
export const isSnapshotTaking = () => isTaking;

/** Why a take can't start now, or null. */
export const getTakeDisabledReason = () => {
  if (isCurrentlyLoading()) return 'Loading the scene…';
  if (!getRenderer()) return 'The renderer isn’t ready.';
  return getHubImageReason();
};

const setLast = (snapshot: Omit<LastSnapshot, 'url'>) => {
  if (last) URL.revokeObjectURL(last.url);
  last = { ...snapshot, url: URL.createObjectURL(snapshot.blob) };
  notifySnapshotChange();
  return last;
};

/** Downloads an image through an `<a download>`. */
export const downloadBlob = (fileName: string, url: string) => {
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

/** Writes an image to the clipboard as a PNG, rejecting when it can't. The write starts in this
 * call (no `await` before it), the image's PNG a promise the browser keeps the press's user
 * activation for: `image` may still be rendering. */
const writeClipboardAsync = async (image: Blob | Promise<Blob>) => {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error('This browser can’t copy images to the clipboard.');
  }
  const png = Promise.resolve(image).then(toPngAsync);
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
};

const toastNotCopied = (err: unknown) =>
  addDebugToast({
    type: 'warning',
    title: 'Not copied to the clipboard',
    message: err instanceof Error ? err.message : String(err),
  });

/** Copies an image to the clipboard as a PNG; warns with a toast when it can't. */
export const copySnapshotToClipboardAsync = async (blob: Blob) => {
  try {
    await writeClipboardAsync(blob);
    return true;
  } catch (err) {
    toastNotCopied(err);
    return false;
  }
};

/** Where a take saves: the downloads (with why, when the folder couldn't be used), the folder,
 * the scene's Hub image, or no file (the clipboard only, the window only) */
type SaveTarget =
  | { kind: 'DOWNLOADS'; fallbackReason?: string }
  | { kind: 'FOLDER'; dir: SnapshotDirectoryHandle }
  | { kind: 'HUB_IMAGE'; path: string }
  | { kind: 'CLIPBOARD' }
  | { kind: 'SHOW_ONLY' };

/**
 * The take's save target, settled before it renders: the folder (picked now when none is) and its
 * permission are asked for while the press's user activation lasts. Null: the picker was
 * cancelled, so nothing is taken.
 */
const getSaveTargetAsync = async (sceneId: string): Promise<SaveTarget | null> => {
  const destination = getSnapshotDestination();
  if (destination === 'HUB_IMAGE') {
    const path = getHubImagePath(sceneId);
    if (!path) throw new Error(`The scene "${sceneId}" has no scene file in the app.`);
    return { kind: 'HUB_IMAGE', path };
  }
  if (destination === 'CLIPBOARD' || destination === 'SHOW_ONLY') return { kind: destination };
  if (destination !== 'FOLDER') return { kind: 'DOWNLOADS' };
  await loadDefaultSnapshotFolderAsync();
  const dir = getSnapshotFolder() ?? (await pickSnapshotFolderAsync());
  if (!dir) return null;
  notifySnapshotChange();
  if (!(await ensureFolderPermissionAsync(dir))) {
    return {
      kind: 'DOWNLOADS',
      fallbackReason: `No permission to write to the folder "${dir.name}".`,
    };
  }
  return { kind: 'FOLDER', dir };
};

/** Writes the scene's Hub image, or downloads it with the path to put it at (no dev files) */
const saveHubImageAsync = async (path: string, blob: Blob, size: SnapshotSize) => {
  const sizeText = `${size.width} × ${size.height}`;
  const fileName = path.slice(path.lastIndexOf('/') + 1);
  const result = await writeHubImageAsync(path, blob);
  if (result.status === 'UNAVAILABLE') {
    const saved = setLast({ blob, size, fileName, where: 'downloaded' });
    downloadBlob(fileName, saved.url);
    lwarn(`Hub image (${result.reason}): downloaded. Put it at:\n${path}`);
    addDebugToast({
      type: 'warning',
      title: `Hub image downloaded (${result.reason})`,
      message: `Put it at ${path}`,
      showingTime: 15000,
    });
    return;
  }
  setLast({ blob, size, fileName, where: `saved to ${path}` });
  const isUnchanged = result.status === 'UNCHANGED';
  addDebugToast({
    title: isUnchanged ? 'Hub image unchanged' : 'Hub image saved',
    message: `${path} (${sizeText})${isUnchanged ? ': the same pixels as before' : ''}`,
  });
};

/** Saves the image where the target says, falling back to the downloads with a warning toast.
 * `copying` is the clipboard write the clipboard only target waits for. */
const saveAsync = async (
  target: SaveTarget,
  fileName: string,
  blob: Blob,
  size: SnapshotSize,
  copying: Promise<void> | null
) => {
  if (target.kind === 'HUB_IMAGE') {
    await saveHubImageAsync(target.path, blob, size);
    return;
  }
  const sizeText = `${size.width} × ${size.height}`;
  if (target.kind === 'SHOW_ONLY') {
    setLast({ blob, size, fileName, where: 'not saved' });
    addDebugToast({ title: 'Snapshot taken', message: `Shown in the window only (${sizeText})` });
    return;
  }
  if (target.kind === 'CLIPBOARD') {
    try {
      await copying;
      setLast({ blob, size, fileName, where: 'copied to the clipboard' });
      addDebugToast({ title: 'Snapshot copied to the clipboard', message: sizeText });
    } catch (err) {
      setLast({ blob, size, fileName, where: 'not saved: the copy failed' });
      toastNotCopied(err);
    }
    return;
  }
  let fallbackReason = target.kind === 'DOWNLOADS' ? target.fallbackReason : undefined;
  if (target.kind === 'FOLDER') {
    const result = await writeSnapshotToFolderAsync(target.dir, fileName, blob);
    if (result.status === 'SAVED') {
      const folder = `the folder "${target.dir.name}"`;
      setLast({ blob, size, fileName: result.fileName, where: `saved in ${folder}` });
      addDebugToast({
        title: 'Snapshot saved',
        message: `${result.fileName} in ${folder} (${sizeText})`,
      });
      return;
    }
    fallbackReason = result.reason;
  }
  const saved = setLast({ blob, size, fileName, where: 'downloaded' });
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

const setTaking = (taking: boolean) => {
  isTaking = taking;
  notifySnapshotChange();
};

/**
 * Takes a snapshot with the window's settings and saves it (see the module comment). A take
 * running, or a reason it can't, makes it a no-op; never rejects (a failure is a toast).
 */
export const takeSnapshotWithSettingsAsync = async () => {
  if (isTaking || getTakeDisabledReason() !== null) return;
  setTaking(true);
  // Everything the take needs is read now: a scene switch during the render changes none of it
  const used = getUsedSettings();
  const size = getUsedSize();
  const sceneId = getCurrentSceneId() ?? 'scene';
  const nameValues = { scene: sceneId, view: getActiveViewId(), date: new Date() };
  const opts = {
    ...size,
    camera: getPickedCamera(),
    postFx: used.postFx,
    hideDebugHelpers: !used.showHelpers,
    transparent: used.transparent,
    samples: getUsedSamples(size),
  };
  // The clipboard write starts now, in the press's user activation (see the module comment); a
  // take that fails or is cancelled rejects the image, and its write, without a toast of its own
  let resolveImage: (blob: Blob) => void = () => {};
  let rejectImage: (err: unknown) => void = () => {};
  const image = new Promise<Blob>((resolve, reject) => {
    resolveImage = resolve;
    rejectImage = reject;
  });
  image.catch(() => {});
  const isClipboardOnly = getSnapshotDestination() === 'CLIPBOARD';
  const copying = isClipboardOnly || isCopyToo() ? writeClipboardAsync(image) : null;
  copying?.catch(() => {});
  try {
    const target = await getSaveTargetAsync(sceneId);
    if (!target) {
      rejectImage(new Error('No folder chosen.'));
      addDebugToast({ type: 'warning', title: 'No snapshot taken', message: 'No folder chosen.' });
      return;
    }
    const fileName = getSnapshotFileName(used, { ...nameValues, ...size, n: countSnapshotTake() });
    const snapshot = await takeSnapshotAsync(opts);
    // No scene check after the await (D6): the image exists, and saving it is what was asked
    const blob =
      used.format === 'PNG'
        ? await encodePNG(snapshot)
        : await snapshotToBlobAsync(snapshot, {
            type: SNAPSHOT_FORMATS[used.format].type,
            quality: used.quality,
          });
    resolveImage(blob);
    await saveAsync(target, fileName, blob, size, copying);
    if (copying && !isClipboardOnly) await copying.catch(toastNotCopied);
  } catch (err) {
    rejectImage(err);
    const message = err instanceof Error ? err.message : String(err);
    lerror(`The snapshot failed: ${message}`, err);
    addDebugToast({ type: 'alert', title: 'The snapshot failed', message });
  } finally {
    setTaking(false);
  }
};
