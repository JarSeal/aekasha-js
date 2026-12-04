// The snapshot window's picked folder (p105 D4): a folder chosen with the File System Access API
// (`showDirectoryPicker`: Chrome and Edge on desktop), this session's, which "Set as default"
// keeps in IndexedDB for every session to start from. A page never sees the folder's path, only
// its name. Writing needs the folder's permission, which a new session may ask for again: only
// within a user gesture, so the take asks before it renders (`ensureFolderPermissionAsync`). A
// name that's taken gets the next free `-<n>`; a folder that's gone or a refused write is a
// fallback, which the window downloads with a warning.
import { lwarn } from '../../utils/Logger';

type PermissionDescriptor = { mode: 'readwrite' };

/** The parts of a `FileSystemDirectoryHandle` this module uses (the permission calls and the
 * picker aren't in TypeScript's DOM types). */
export type SnapshotDirectoryHandle = {
  /** The folder's name (its path is never given) */
  readonly name: string;
  getFileHandle: (
    name: string,
    opts?: { create?: boolean }
  ) => Promise<{
    createWritable: () => Promise<{
      write: (data: Blob) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
  queryPermission?: (desc: PermissionDescriptor) => Promise<PermissionState>;
  requestPermission?: (desc: PermissionDescriptor) => Promise<PermissionState>;
};

type DirectoryPicker = (opts: {
  id?: string;
  mode?: 'read' | 'readwrite';
}) => Promise<SnapshotDirectoryHandle>;

const getPicker = () =>
  (globalThis as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker ?? null;

/** Why Folder isn't offered where the browser can't pick one. */
export const NO_FOLDER_PICKER_REASON =
  'This browser can’t pick a folder (Chrome or Edge on desktop can): snapshots go to Downloads.';

/** Whether this browser can pick a folder (`showDirectoryPicker`). */
export const isFolderPickerAvailable = () => getPicker() !== null;

const READ_WRITE: PermissionDescriptor = { mode: 'readwrite' };

// IndexedDB: one database, one store, one key
const DB_NAME = 'aek-debug-snapshot';
const STORE = 'folder';
const DEFAULT_KEY = 'default';

const runStoreAsync = <T>(
  mode: IDBTransactionMode,
  request: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const req = request(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => {
        db.close();
        resolve(req.result);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    };
  });

/** This session's folder, and whether it's the stored default */
let folder: SnapshotDirectoryHandle | null = null;
let isFolderDefault = false;
let hasDefault = false;
let defaultLoad: Promise<void> | null = null;

/**
 * Reads the stored default once per page: the session starts from it unless a folder was chosen
 * meanwhile. A storage that fails only warns.
 */
export const loadDefaultSnapshotFolderAsync = () => {
  defaultLoad ??= (async () => {
    if (!isFolderPickerAvailable() || typeof indexedDB === 'undefined') return;
    try {
      const stored = await runStoreAsync<SnapshotDirectoryHandle | undefined>('readonly', (store) =>
        store.get(DEFAULT_KEY)
      );
      hasDefault = Boolean(stored);
      if (stored && !folder) {
        folder = stored;
        isFolderDefault = true;
      }
    } catch (err) {
      lwarn('The default snapshot folder could not be read.', err);
    }
  })();
  return defaultLoad;
};

/** This session's folder, or null when none is chosen. */
export const getSnapshotFolder = () => folder;

/** Whether this session's folder is the stored default. */
export const isSnapshotFolderDefault = () => isFolderDefault;

/** Whether a default folder is stored. */
export const hasDefaultSnapshotFolder = () => hasDefault;

/**
 * Picks this session's folder (`showDirectoryPicker`, read-write, the picker opening where it
 * last did). Call it from a user gesture.
 * @returns the folder, or null when the picker was cancelled or isn't there
 */
export const pickSnapshotFolderAsync = async () => {
  const picker = getPicker();
  if (!picker) return null;
  try {
    folder = await picker({ id: 'aekSnapshots', mode: 'readwrite' });
    isFolderDefault = false;
    return folder;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null;
    throw err;
  }
};

/** Stores this session's folder as the default every session starts from. */
export const setSnapshotFolderAsDefaultAsync = async () => {
  if (!folder) return;
  const chosen = folder;
  await runStoreAsync('readwrite', (store) => store.put(chosen, DEFAULT_KEY));
  hasDefault = true;
  isFolderDefault = folder === chosen;
};

/** Clears the stored default (this session keeps its folder). */
export const resetDefaultSnapshotFolderAsync = async () => {
  await runStoreAsync('readwrite', (store) => store.delete(DEFAULT_KEY));
  hasDefault = false;
  isFolderDefault = false;
};

/**
 * The folder's read-write permission: granted already, else asked for (a prompt, so call it
 * before the first `await` of a user gesture's work). A handle without the permission calls
 * counts as granted.
 */
export const ensureFolderPermissionAsync = async (dir: SnapshotDirectoryHandle) => {
  if (!dir.queryPermission || !dir.requestPermission) return true;
  try {
    if ((await dir.queryPermission(READ_WRITE)) === 'granted') return true;
    return (await dir.requestPermission(READ_WRITE)) === 'granted';
  } catch (err) {
    lwarn(`The permission for the snapshot folder "${dir.name}" failed.`, err);
    return false;
  }
};

const isDomError = (err: unknown, ...names: string[]) =>
  err instanceof DOMException && names.includes(err.name);

/** The most names tried before a write gives up */
const MAX_NAME_TRIES = 1000;

/**
 * The file name if it's free in the folder, else the next free one with `-<n>` before the
 * extension (from 2: `shot.png`, `shot-2.png`, …). A directory of that name counts as taken.
 * Throws when the folder can't be read, or past a thousand names.
 */
export const getFreeSnapshotFileNameAsync = async (
  dir: SnapshotDirectoryHandle,
  fileName: string
) => {
  const dot = fileName.lastIndexOf('.');
  const base = dot > 0 ? fileName.slice(0, dot) : fileName;
  const extension = dot > 0 ? fileName.slice(dot) : '';
  for (let n = 1; n <= MAX_NAME_TRIES; n++) {
    const name = n === 1 ? fileName : `${base}-${n}${extension}`;
    try {
      await dir.getFileHandle(name);
    } catch (err) {
      if (isDomError(err, 'NotFoundError')) return name;
      // A directory of that name
      if (isDomError(err, 'TypeMismatchError')) continue;
      throw err;
    }
  }
  throw new Error(`No free name for "${fileName}" in the folder "${dir.name}".`);
};

/** What a write to the folder did: saved under a name, or a fallback to Downloads and why. */
export type SnapshotFolderWrite =
  | { status: 'SAVED'; fileName: string }
  | { status: 'FALLBACK'; reason: string };

/**
 * Writes the image into the folder under a free name (see `getFreeSnapshotFileNameAsync`). Never
 * rejects: a folder that's gone, a refused write or any other failure is a `FALLBACK` with why.
 * The permission is asked for before (`ensureFolderPermissionAsync`).
 */
export const writeSnapshotToFolderAsync = async (
  dir: SnapshotDirectoryHandle,
  fileName: string,
  blob: Blob
): Promise<SnapshotFolderWrite> => {
  try {
    const name = await getFreeSnapshotFileNameAsync(dir, fileName);
    const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await writable.write(blob);
    await writable.close();
    return { status: 'SAVED', fileName: name };
  } catch (err) {
    if (isDomError(err, 'NotFoundError')) {
      return { status: 'FALLBACK', reason: `The folder "${dir.name}" is gone.` };
    }
    if (isDomError(err, 'NotAllowedError', 'SecurityError')) {
      return { status: 'FALLBACK', reason: `No permission to write to the folder "${dir.name}".` };
    }
    return {
      status: 'FALLBACK',
      reason: `Writing to the folder "${dir.name}" failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
};
