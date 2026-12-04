import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

// p842 D5: `GET list`'s policy and listing. Run in a temp repo root: `devTools/paths.ts`' ROOT is
// redirected there (as in `commit.test.ts`), so the repo is never read.

const { TMP, REPO_ROOT } = await vi.hoisted(async () => {
  const fsp = await import('node:fs');
  const os = await import('node:os');
  const pathp = await import('node:path');
  const url = await import('node:url');
  const here = pathp.dirname(url.fileURLToPath(import.meta.url));
  return {
    TMP: fsp.mkdtempSync(pathp.join(os.tmpdir(), 'aek-p842-list-')),
    REPO_ROOT: pathp.resolve(here, '../..'),
  };
});

vi.mock('url', async (importOriginal) => {
  const actual = await importOriginal<typeof import('url')>();
  const fileURLToPath = (url: string | URL) => {
    const file = actual.fileURLToPath(url);
    return file === path.join(REPO_ROOT, 'devTools/paths.ts')
      ? path.join(TMP, 'devTools/paths.ts')
      : file;
  };
  return { ...actual, default: { ...actual, fileURLToPath }, fileURLToPath };
});

const { listDevFolderAsync, MAX_LIST_ENTRIES } = await import('./list');

const abs = (repoPath: string) => path.join(TMP, ...repoPath.split('/'));
const touch = (repoPath: string) => {
  fs.mkdirSync(path.dirname(abs(repoPath)), { recursive: true });
  fs.writeFileSync(abs(repoPath), '');
};

/** The error code a listing rejects with */
const codeOf = async (dir: unknown, ext: string | null = null) =>
  listDevFolderAsync(dir, ext).then(
    () => 'OK',
    (err: { code?: string }) => err.code
  );

beforeEach(() => {
  fs.rmSync(path.join(TMP, 'src'), { recursive: true, force: true });
  fs.rmSync(path.join(TMP, 'outside'), { recursive: true, force: true });
  for (const file of [
    'src/app/scenes/a/a.scene.json',
    'src/app/scenes/a/a.ts',
    'src/app/scenes/a/rock.png',
    'src/app/scenes/a/Moss.JPG',
    'src/app/scenes/a/.hidden.json',
    'src/app/scenes/a/package.json',
    'src/app/scenes/a/node_modules/x.json',
    'src/app/scenes/a/.git/x.json',
    'src/app/scenes/b/b.scene.json',
    'src/public/textures/t.png',
    'src/public/aek-assets/x.ktx2',
    'src/public/draco/x.js',
    'src/_engine/x.ts',
    'outside/secret.json',
  ]) {
    touch(file);
  }
});

afterAll(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe('the listing', () => {
  it("lists the roots for ''", async () => {
    expect(await listDevFolderAsync('', null)).toEqual({
      dir: '',
      dirs: ['src/app', 'src/toolkit', 'src/public'],
      files: [],
      isTruncated: false,
    });
  });

  it('lists the subfolders and every file, sorted, without the denied names', async () => {
    expect(await listDevFolderAsync('src/app/scenes/a', null)).toEqual({
      dir: 'src/app/scenes/a/',
      dirs: [],
      files: ['a.scene.json', 'a.ts', 'Moss.JPG', 'rock.png'],
      isTruncated: false,
    });
    expect((await listDevFolderAsync('src/app/scenes/', null)).dirs).toEqual(['a', 'b']);
  });

  it('keeps the files with one of ext’s extensions, in any case', async () => {
    const { files } = await listDevFolderAsync('src/app/scenes/a', '.png,.JPG');
    expect(files).toEqual(['Moss.JPG', 'rock.png']);
  });

  it('leaves the denied roots out of their parent’s listing', async () => {
    expect((await listDevFolderAsync('src/public', null)).dirs).toEqual(['textures']);
  });

  it('follows no symlink, to a folder or a file', async () => {
    fs.symlinkSync(abs('outside'), abs('src/app/scenes/a/link'));
    fs.symlinkSync(abs('outside/secret.json'), abs('src/app/scenes/a/secret.json'));
    const { dirs, files } = await listDevFolderAsync('src/app/scenes/a', null);
    expect(dirs).toEqual([]);
    expect(files).not.toContain('secret.json');
  });

  it('cuts a long folder and says so', async () => {
    for (let i = 0; i <= MAX_LIST_ENTRIES; i++) touch(`src/app/many/f${i}.json`);
    const body = await listDevFolderAsync('src/app/many', null);
    expect(body.files).toHaveLength(MAX_LIST_ENTRIES);
    expect(body.isTruncated).toBe(true);
  });
});

describe('the refusals', () => {
  it.each([
    ['src/_engine', 'FORBIDDEN_PATH'],
    ['outside', 'FORBIDDEN_PATH'],
    ['src', 'FORBIDDEN_PATH'],
    ['src/public/aek-assets', 'FORBIDDEN_PATH'],
    ['src/public/draco/', 'FORBIDDEN_PATH'],
    ['src/app/scenes/a/.git', 'FORBIDDEN_PATH'],
    ['src/app/scenes/../../_engine', 'FORBIDDEN_PATH'],
    ['src/app/scenes/a/node_modules', 'FORBIDDEN_PATH'],
    ['src/app//scenes', 'FORBIDDEN_PATH'],
    ['/src/app', 'FORBIDDEN_PATH'],
    ['src\\app', 'FORBIDDEN_PATH'],
    ['src/app/scenes/a/a.ts', 'FORBIDDEN_PATH'],
    ['src/app/none', 'NOT_FOUND'],
    [null, 'BAD_REQUEST'],
  ])('%s: %s', async (dir, code) => {
    expect(await codeOf(dir)).toBe(code);
  });

  it('refuses a folder that is a symlink out of its root', async () => {
    fs.symlinkSync(abs('outside'), abs('src/app/out'));
    expect(await codeOf('src/app/out')).toBe('FORBIDDEN_PATH');
  });

  it.each(['png', '.png;rm', '.', `.${'x'.repeat(11)}`, new Array(21).fill('.a').join(',')])(
    'refuses ext %s',
    async (ext) => {
      expect(await codeOf('src/app', ext)).toBe('BAD_REQUEST');
    }
  );
});
