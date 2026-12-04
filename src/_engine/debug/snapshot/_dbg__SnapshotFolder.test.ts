import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ensureFolderPermissionAsync,
  getFreeSnapshotFileNameAsync,
  getSnapshotFolder,
  isFolderPickerAvailable,
  isSnapshotFolderDefault,
  pickSnapshotFolderAsync,
  writeSnapshotToFolderAsync,
  type SnapshotDirectoryHandle,
} from './_dbg__SnapshotFolder';

vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: vi.fn(),
}));

type StubDirOpts = {
  /** The names a file has already */
  files?: string[];
  /** The names a directory has */
  dirs?: string[];
  /** The error a create throws (a folder that's gone: `NotFoundError`) */
  createError?: string;
  /** The error the existence check throws for every name */
  readError?: string;
};

/** A directory handle over a list of names; what's written is kept */
const createStubDir = (name: string, opts: StubDirOpts = {}) => {
  const written = new Map<string, Blob>();
  const files = new Set(opts.files);
  const writable = (fileName: string) => ({
    createWritable: async () => ({
      write: async (data: Blob) => void written.set(fileName, data),
      close: async () => void files.add(fileName),
    }),
  });
  const dir: SnapshotDirectoryHandle = {
    name,
    getFileHandle: async (fileName, handleOpts) => {
      if (opts.readError) throw new DOMException('Read failed', opts.readError);
      if (handleOpts?.create) {
        if (opts.createError) throw new DOMException('Create failed', opts.createError);
        return writable(fileName);
      }
      if (opts.dirs?.includes(fileName)) throw new DOMException('A directory', 'TypeMismatchError');
      if (files.has(fileName)) return writable(fileName);
      throw new DOMException('No such file', 'NotFoundError');
    },
  };
  return { dir, written };
};

const blob = new Blob(['png']);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a free name in the folder', () => {
  it('is the name itself when it’s free, else the next -<n> before the extension', async () => {
    const { dir } = createStubDir('shots', { files: ['a.png', 'b.png', 'b-2.png'] });
    expect(await getFreeSnapshotFileNameAsync(dir, 'new.png')).toBe('new.png');
    expect(await getFreeSnapshotFileNameAsync(dir, 'a.png')).toBe('a-2.png');
    expect(await getFreeSnapshotFileNameAsync(dir, 'b.png')).toBe('b-3.png');
  });

  it('counts a directory of the name as taken, and works without an extension', async () => {
    const { dir } = createStubDir('shots', { dirs: ['shot.png'], files: ['plain'] });
    expect(await getFreeSnapshotFileNameAsync(dir, 'shot.png')).toBe('shot-2.png');
    expect(await getFreeSnapshotFileNameAsync(dir, 'plain')).toBe('plain-2');
  });
});

describe('a write to the folder', () => {
  it('saves under a free name', async () => {
    const { dir, written } = createStubDir('shots', { files: ['gym.png'] });
    expect(await writeSnapshotToFolderAsync(dir, 'gym.png', blob)).toEqual({
      status: 'SAVED',
      fileName: 'gym-2.png',
    });
    expect(written.get('gym-2.png')).toBe(blob);
    // The next one sees the name taken
    expect(await writeSnapshotToFolderAsync(dir, 'gym.png', blob)).toMatchObject({
      fileName: 'gym-3.png',
    });
  });

  it('falls back with why: a folder that’s gone, a refused write, any other failure', async () => {
    const gone = createStubDir('shots', { createError: 'NotFoundError' });
    expect(await writeSnapshotToFolderAsync(gone.dir, 'a.png', blob)).toEqual({
      status: 'FALLBACK',
      reason: 'The folder "shots" is gone.',
    });
    const refused = createStubDir('shots', { createError: 'NotAllowedError' });
    expect(await writeSnapshotToFolderAsync(refused.dir, 'a.png', blob)).toEqual({
      status: 'FALLBACK',
      reason: 'No permission to write to the folder "shots".',
    });
    const broken = createStubDir('shots', { readError: 'InvalidStateError' });
    expect(await writeSnapshotToFolderAsync(broken.dir, 'a.png', blob)).toEqual({
      status: 'FALLBACK',
      reason: 'Writing to the folder "shots" failed: Read failed',
    });
    expect(gone.written.size + refused.written.size + broken.written.size).toBe(0);
  });
});

describe('the folder’s permission', () => {
  const withPermission = (query: PermissionState, request: PermissionState | Error) => {
    const { dir } = createStubDir('shots');
    const requestPermission = vi.fn(async () => {
      if (request instanceof Error) throw request;
      return request;
    });
    return {
      dir: { ...dir, queryPermission: async () => query, requestPermission },
      requestPermission,
    };
  };

  it('asks only when it isn’t granted, and is what the prompt answers', async () => {
    const granted = withPermission('granted', 'denied');
    expect(await ensureFolderPermissionAsync(granted.dir)).toBe(true);
    expect(granted.requestPermission).not.toHaveBeenCalled();
    expect(await ensureFolderPermissionAsync(withPermission('prompt', 'granted').dir)).toBe(true);
    expect(await ensureFolderPermissionAsync(withPermission('prompt', 'denied').dir)).toBe(false);
  });

  it('is refused when asking throws (no user activation), granted without the calls', async () => {
    const noGesture = withPermission('prompt', new DOMException('No gesture', 'SecurityError'));
    expect(await ensureFolderPermissionAsync(noGesture.dir)).toBe(false);
    expect(await ensureFolderPermissionAsync(createStubDir('old').dir)).toBe(true);
  });
});

describe('the picker', () => {
  it('isn’t there outside Chrome and Edge on desktop: no folder', async () => {
    expect(isFolderPickerAvailable()).toBe(false);
    expect(await pickSnapshotFolderAsync()).toBeNull();
  });

  it('sets this session’s folder, which a cancel keeps', async () => {
    const { dir } = createStubDir('shots');
    const picker = vi.fn(async () => dir);
    vi.stubGlobal('showDirectoryPicker', picker);
    expect(isFolderPickerAvailable()).toBe(true);
    expect(await pickSnapshotFolderAsync()).toBe(dir);
    expect(picker).toHaveBeenCalledWith({ id: 'aekSnapshots', mode: 'readwrite' });
    expect(getSnapshotFolder()).toBe(dir);
    expect(isSnapshotFolderDefault()).toBe(false);

    picker.mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'));
    expect(await pickSnapshotFolderAsync()).toBeNull();
    expect(getSnapshotFolder()).toBe(dir);
    // Another failure is the caller's to report
    picker.mockRejectedValueOnce(new DOMException('Blocked', 'SecurityError'));
    await expect(pickSnapshotFolderAsync()).rejects.toThrow('Blocked');
  });
});
