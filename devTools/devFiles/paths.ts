import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { ROOT } from '../paths';
import { DevFilesError } from './http';

/**
 * The path policy (p342 §2.3): a path is repo-relative and `/`-separated, inside one of the roots
 * and none of the denied folders, with an image or JSON extension (never code: Vite would run a
 * written `.ts`), no dot segment, no `node_modules` and no config file name
 * ({@link DEV_FILES_DENIED_NAMES}). Its nearest existing folder's real path must still be inside
 * the root (no symlink out), and an existing target must be a plain file. A template write
 * (p842 D6, `templates.ts`) may also be a `.ts` file, in {@link DEV_FILES_CODE_ROOTS} only.
 */

export const DEV_FILES_ROOTS = ['src/app/', 'src/toolkit/', 'src/public/'];
/** The asset pipeline's outputs, and the decoders `copyDecoders` copies from three.js */
export const DEV_FILES_DENIED_ROOTS = [
  'src/public/aek-assets/',
  'src/public/draco/',
  'src/public/basis/',
];
export const DEV_FILES_EXTENSIONS = ['.json', '.png', '.jpg', '.jpeg', '.webp'];
/** The roots a template write's code file may be in (p842 D6): never `src/public/`, which Vite
 * serves as it is */
export const DEV_FILES_CODE_ROOTS = ['src/app/', 'src/toolkit/'];
/** The extension only a template write has */
const CODE_EXTENSION = '.ts';
/**
 * File names tools read as their config in any folder (p619 §1.4 F3): Prettier loads the module a
 * `package.json`'s `"prettier"` key names, Vite and Node resolve imports by a `package.json`, and
 * esbuild and TypeScript read the nearest `tsconfig.json`. Never written, whatever the folder.
 * (`.prettierrc*`, `.babelrc` and the like are dot files, refused anyway.)
 */
export const DEV_FILES_DENIED_NAMES = [/^package\.json$/i, /^(ts|js)config(\..+)?\.json$/i];

export type DevFilePath = {
  /** Repo-relative, `/`-separated */
  repoPath: string;
  absPath: string;
  isJson: boolean;
};

// A declaration, not an arrow: a call of a `never` function narrows only then (p619 K2)
function forbid(repoPath: string, reason: string): never {
  throw new DevFilesError('FORBIDDEN_PATH', `${repoPath}: ${reason}`, { path: repoPath });
}

const isInside = (dir: string, file: string) => file === dir || file.startsWith(dir + path.sep);

const toAbs = (repoPath: string) => path.join(ROOT, ...repoPath.split('/').filter(Boolean));

/** The nearest folder of `absPath` that exists, its own path included */
const findExistingAncestor = async (absPath: string): Promise<string> => {
  let dir = absPath;
  for (;;) {
    try {
      await fs.lstat(dir);
      return dir;
    } catch {
      const parent = path.dirname(dir);
      if (parent === dir) return dir;
      dir = parent;
    }
  }
};

/** The path's checks without the file system (the extension, segments and roots) */
const checkPathString = (input: unknown, isTemplate: boolean) => {
  if (typeof input !== 'string' || !input) {
    throw new DevFilesError('BAD_REQUEST', 'A path must be a non-empty string');
  }
  if (input.includes('\\') || input.includes('\0')) forbid(input, 'only "/" separates folders');
  if (input.startsWith('/') || /^[a-z]:/i.test(input)) forbid(input, 'it must be repo-relative');
  const segments = input.split('/');
  if (segments.some((segment) => !segment)) forbid(input, 'it has an empty segment');
  if (segments.some((segment) => segment.startsWith('.'))) {
    forbid(input, 'no ".", ".." or dot folder or file');
  }
  if (segments.includes('node_modules')) forbid(input, 'nothing in node_modules');
  const root = DEV_FILES_ROOTS.find((dir) => input.startsWith(dir));
  if (!root) forbid(input, `it must be in ${DEV_FILES_ROOTS.join(', ')}`);
  const denied = DEV_FILES_DENIED_ROOTS.find((dir) => input.startsWith(dir));
  if (denied) forbid(input, `nothing in ${denied}`);
  const ext = path.posix.extname(input).toLowerCase();
  if (isTemplate && ext === CODE_EXTENSION) {
    if (!DEV_FILES_CODE_ROOTS.includes(root)) {
      forbid(input, `a template's file must be in ${DEV_FILES_CODE_ROOTS.join(', ')}`);
    }
  } else if (!DEV_FILES_EXTENSIONS.includes(ext)) {
    forbid(
      input,
      `the extension must be one of ${DEV_FILES_EXTENSIONS.join(', ')} (a .ts file only from a template)`
    );
  }
  const name = segments[segments.length - 1];
  if (DEV_FILES_DENIED_NAMES.some((pattern) => pattern.test(name))) {
    forbid(input, `"${name}" is a tool's config file, which a tool would load`);
  }
  return { repoPath: input, root, isJson: ext === '.json' };
};

/**
 * Resolves a path a route got, or throws FORBIDDEN_PATH (BAD_REQUEST when it isn't a string).
 * @param opts.isTemplate a template write's path, which may be a `.ts` file (p842 D6)
 */
export const resolveDevFilePath = async (
  input: unknown,
  opts: { isTemplate?: boolean } = {}
): Promise<DevFilePath> => {
  const { repoPath, root, isJson } = checkPathString(input, !!opts.isTemplate);
  const absPath = toAbs(repoPath);

  // Symlinks: the nearest existing folder must really be inside the root, outside the denied ones
  const rootReal = await fs.realpath(toAbs(root)).catch(() => toAbs(root));
  const ancestor = await findExistingAncestor(path.dirname(absPath));
  // A dangling symlink exists for lstat but has no real path: refused, not a 500 (F6)
  const ancestorReal = await fs.realpath(ancestor).catch(() => null);
  if (ancestorReal === null) forbid(repoPath, 'its folder is a broken symlink');
  if (!isInside(rootReal, ancestorReal)) forbid(repoPath, `its folder leads out of ${root}`);
  for (const denied of DEV_FILES_DENIED_ROOTS) {
    const deniedReal = await fs.realpath(toAbs(denied)).catch(() => null);
    if (deniedReal && isInside(deniedReal, ancestorReal))
      forbid(repoPath, `it leads into ${denied}`);
  }

  const stat = await fs.lstat(absPath).catch(() => null);
  if (stat?.isSymbolicLink()) forbid(repoPath, 'it is a symlink');
  if (stat && !stat.isFile()) forbid(repoPath, 'it is not a file');
  return { repoPath, absPath, isJson };
};

// p842 D5: the folders `GET list` lists (the write policy's roots, read only)

/**
 * Resolves a folder `GET list` names: repo-relative, `/`-separated (the trailing `/` optional),
 * inside one of the roots and none of the denied folders, no dot segment and no `node_modules`,
 * its real path still inside the root. `''` is the roots themselves (`absPath` null).
 * Throws BAD_REQUEST (not a string), FORBIDDEN_PATH (outside the policy, not a folder) or
 * NOT_FOUND (no such folder).
 */
export const resolveDevFolderPath = async (
  input: unknown
): Promise<{ repoPath: string; absPath: string | null }> => {
  if (typeof input !== 'string') {
    throw new DevFilesError('BAD_REQUEST', 'A folder must be a string');
  }
  if (!input) return { repoPath: '', absPath: null };
  if (input.includes('\\') || input.includes('\0')) forbid(input, 'only "/" separates folders');
  if (input.startsWith('/') || /^[a-z]:/i.test(input)) forbid(input, 'it must be repo-relative');
  const repoPath = input.endsWith('/') ? input : `${input}/`;
  const segments = repoPath.slice(0, -1).split('/');
  if (segments.some((segment) => !segment)) forbid(input, 'it has an empty segment');
  if (segments.some((segment) => segment.startsWith('.'))) {
    forbid(input, 'no ".", ".." or dot folder');
  }
  if (segments.includes('node_modules')) forbid(input, 'nothing in node_modules');
  const root = DEV_FILES_ROOTS.find((dir) => repoPath.startsWith(dir));
  if (!root) forbid(input, `it must be in ${DEV_FILES_ROOTS.join(', ')}`);
  const denied = DEV_FILES_DENIED_ROOTS.find((dir) => repoPath.startsWith(dir));
  if (denied) forbid(input, `nothing in ${denied}`);

  const absPath = toAbs(repoPath);
  const realPath = await fs.realpath(absPath).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') {
      throw new DevFilesError('NOT_FOUND', `${repoPath}: no such folder`, { path: repoPath });
    }
    throw err;
  });
  const rootReal = await fs.realpath(toAbs(root)).catch(() => toAbs(root));
  if (!isInside(rootReal, realPath)) forbid(input, `it leads out of ${root}`);
  for (const deniedRoot of DEV_FILES_DENIED_ROOTS) {
    const deniedReal = await fs.realpath(toAbs(deniedRoot)).catch(() => null);
    if (deniedReal && isInside(deniedReal, realPath)) forbid(input, `it leads into ${deniedRoot}`);
  }
  if (!(await fs.stat(realPath)).isDirectory()) forbid(input, 'it is not a folder');
  return { repoPath, absPath };
};

/** Whether a listed entry's name is one the write policy refuses at any depth: a dot name,
 * `node_modules`, a tool's config file */
export const isDeniedDevFileName = (name: string) =>
  name.startsWith('.') ||
  name === 'node_modules' ||
  DEV_FILES_DENIED_NAMES.some((pattern) => pattern.test(name));

// p841 D3: what `POST open` and the guarded `/__open-in-editor` open in the editor (reading, not
// writing: wider than the write roots, code included)

/** The folders a file to open must be in (repo-relative, `/`-terminated) */
export const OPEN_ROOTS = ['src/', 'devTools/', 'hub/', 'docs/', 'docsApp/', '.claude/'];
/** The repo root's own files that open: `readme.md`, `vite.config.ts`, `package.json`, … */
export const OPEN_ROOT_FILE_EXTENSIONS = ['.md', '.ts', '.json'];
/** Segments never opened, at any depth */
const OPEN_DENIED_SEGMENTS = [/^node_modules$/, /^\.git$/i, /^\.cache$/, /^\.env/i];
const MAX_OPEN_PATH_LENGTH = 1024;

/** The open policy's checks without the file system; the reason a path fails, or null */
const getOpenPathError = (repoPath: string) => {
  if (repoPath.length > MAX_OPEN_PATH_LENGTH) return 'it is too long';
  if (repoPath.includes('\\') || repoPath.includes('\0')) return 'only "/" separates folders';
  if (repoPath.startsWith('/') || /^[a-z]:/i.test(repoPath)) return 'it must be repo-relative';
  const segments = repoPath.split('/');
  if (segments.some((segment) => !segment)) return 'it has an empty segment';
  if (segments.some((segment) => segment === '.' || segment === '..')) return 'no "." or ".."';
  const denied = segments.find((segment) =>
    OPEN_DENIED_SEGMENTS.some((pattern) => pattern.test(segment))
  );
  if (denied) return `nothing in or named "${denied}"`;
  if (segments.length === 1) {
    const ext = path.posix.extname(repoPath).toLowerCase();
    return OPEN_ROOT_FILE_EXTENSIONS.includes(ext)
      ? null
      : `a root file must be ${OPEN_ROOT_FILE_EXTENSIONS.join(', ')}`;
  }
  return OPEN_ROOTS.some((root) => repoPath.startsWith(root))
    ? null
    : `it must be in ${OPEN_ROOTS.join(', ')} or a root ${OPEN_ROOT_FILE_EXTENSIONS.join(', ')} file`;
};

/**
 * Resolves a file to open in the editor, or throws: BAD_REQUEST (not a string), FORBIDDEN_PATH
 * (outside the open policy, a folder, or a symlink to a path outside it: the real path is checked
 * again) or NOT_FOUND (no such file).
 */
export const resolveOpenPath = async (input: unknown): Promise<DevFilePath> => {
  if (typeof input !== 'string' || !input) {
    throw new DevFilesError('BAD_REQUEST', 'A path must be a non-empty string');
  }
  const error = getOpenPathError(input);
  if (error) forbid(input, error);
  const absPath = toAbs(input);
  const realPath = await fs.realpath(absPath).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') {
      throw new DevFilesError('NOT_FOUND', `${input}: no such file`, { path: input });
    }
    throw err;
  });
  const rootReal = await fs.realpath(ROOT);
  const realRepoPath = path.relative(rootReal, realPath).split(path.sep).join('/');
  const realError = isInside(rootReal, realPath)
    ? getOpenPathError(realRepoPath)
    : 'outside the repo';
  if (realError) forbid(input, `it leads to ${realRepoPath}: ${realError}`);
  if (!(await fs.stat(realPath)).isFile()) forbid(input, 'it is not a file');
  return { repoPath: input, absPath, isJson: path.extname(input).toLowerCase() === '.json' };
};

/**
 * A file as Vite's `/__open-in-editor` names it (absolute from its error overlay, repo-relative
 * from the Hub, `file://`, each maybe with `:line:column`), as `POST open` takes it. Throws
 * FORBIDDEN_PATH for an absolute path outside the repo.
 */
export const parseEditorFileParam = (file: string) => {
  const match = /:(\d+)(?::(\d+))?$/.exec(file);
  let filePath = match ? file.slice(0, match.index) : file;
  if (filePath.startsWith('file://')) {
    try {
      filePath = fileURLToPath(filePath);
    } catch {
      forbid(filePath, 'not a file URL');
    }
  }
  if (path.isAbsolute(filePath)) {
    const relative = path.relative(ROOT, filePath);
    if (
      !relative ||
      relative === '..' ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      forbid(filePath, 'it is outside the repo');
    }
    filePath = relative.split(path.sep).join('/');
  }
  return {
    path: filePath,
    line: match ? Number(match[1]) : undefined,
    column: match?.[2] ? Number(match[2]) : undefined,
  };
};
