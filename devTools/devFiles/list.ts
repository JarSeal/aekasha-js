import fs from 'fs/promises';
import path from 'path';
import type { DevFilesListBody } from '../../src/_engine/debug/DevFilesProtocol';
import { DevFilesError } from './http';
import {
  DEV_FILES_DENIED_ROOTS,
  DEV_FILES_ROOTS,
  isDeniedDevFileName,
  resolveDevFolderPath,
} from './paths';

/**
 * `GET list?dir=&ext=` (p842 D5): a folder's subfolders and files for the debugger's folder and
 * file fields, read only, under the write policy's roots. Dot names, `node_modules`, the tools'
 * config files, symlinks and the denied folders aren't listed; `dir=` alone lists the roots.
 */

/** The most entries an answer holds (subfolders and files together); past it `isTruncated` */
export const MAX_LIST_ENTRIES = 2000;
/** The most extensions `ext` may name */
const MAX_LIST_EXTENSIONS = 20;
const EXTENSION_PATTERN = /^\.[a-z0-9]{1,10}$/;

/**
 * `ext`'s extensions (`.png,.jpg`), lower-cased; null without one (every file). Throws
 * BAD_REQUEST for one that isn't a dot and up to ten letters or digits, or for too many.
 */
export const parseListExtensions = (input: string | null): string[] | null => {
  if (input === null || input === '') return null;
  const extensions = input.split(',').map((ext) => ext.trim().toLowerCase());
  if (extensions.length > MAX_LIST_EXTENSIONS) {
    throw new DevFilesError('BAD_REQUEST', `ext names at most ${MAX_LIST_EXTENSIONS} extensions`);
  }
  const bad = extensions.find((ext) => !EXTENSION_PATTERN.test(ext));
  if (bad !== undefined) {
    throw new DevFilesError('BAD_REQUEST', `"${bad}" isn't an extension like ".png"`);
  }
  return extensions;
};

const byName = (a: string, b: string) => a.localeCompare(b, 'en');

/**
 * Lists a folder (`GET list`). Throws as `resolveDevFolderPath` does, and BAD_REQUEST for a bad
 * `ext`.
 */
export const listDevFolderAsync = async (
  dirInput: unknown,
  extInput: string | null
): Promise<DevFilesListBody> => {
  const extensions = parseListExtensions(extInput);
  const { repoPath, absPath } = await resolveDevFolderPath(dirInput);
  if (absPath === null) {
    return {
      dir: '',
      dirs: DEV_FILES_ROOTS.map((root) => root.slice(0, -1)),
      files: [],
      isTruncated: false,
    };
  }
  const dirs: string[] = [];
  const files: string[] = [];
  for (const entry of await fs.readdir(absPath, { withFileTypes: true })) {
    // A symlink is never followed: its target could be outside the root
    if (entry.isSymbolicLink() || isDeniedDevFileName(entry.name)) continue;
    if (entry.isDirectory()) {
      if (!DEV_FILES_DENIED_ROOTS.includes(`${repoPath}${entry.name}/`)) dirs.push(entry.name);
    } else if (
      entry.isFile() &&
      (!extensions || extensions.includes(path.extname(entry.name).toLowerCase()))
    ) {
      files.push(entry.name);
    }
  }
  dirs.sort(byName);
  files.sort(byName);
  const isTruncated = dirs.length + files.length > MAX_LIST_ENTRIES;
  const keptDirs = dirs.slice(0, MAX_LIST_ENTRIES);
  return {
    dir: repoPath,
    dirs: keptDirs,
    files: files.slice(0, MAX_LIST_ENTRIES - keptDirs.length),
    isTruncated,
  };
};
