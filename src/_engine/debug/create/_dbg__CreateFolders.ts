// The Create dialog's folders and files (p842 D5, D7): the dev file server's listings, kept for
// the page's life (a create reloads it), as the folder field's and the file fields' options. A
// listing arrives after the options were read: the field shows it on its next query.
import type { ComboboxOption } from '../../ui/forms/combobox/ComboboxField';
import type { DevFilesListBody } from '../DevFilesProtocol';
import { _listDevFolder } from '../_dbg__DevFiles';
import { CREATE_ROOTS, normalizeCreateFolder } from './_dbg__CreateFiles';

/** The folders listed at the dialog's open, under each root: its folders and theirs */
const PREFETCH_DEPTH = 2;

/** Each folder's listing by its folder and extensions (null: the folder doesn't exist), the
 * pending ones as promises */
const listings = new Map<string, DevFilesListBody | null | Promise<DevFilesListBody | null>>();

const getListingKey = (dir: string, extensions?: readonly string[]) =>
  `${dir}\u0000${extensions?.join(',') ?? ''}`;

/** A folder's listing, asked once; a failed request is forgotten (asked again next time) */
const listAsync = (dir: string, extensions?: readonly string[]) => {
  const key = getListingKey(dir, extensions);
  const known = listings.get(key);
  if (known !== undefined) return Promise.resolve(known);
  const request = _listDevFolder(dir, extensions).then(
    (body) => {
      listings.set(key, body);
      return body;
    },
    () => {
      listings.delete(key);
      return null;
    }
  );
  listings.set(key, request);
  return request;
};

/** A listing that has arrived, else undefined */
const getListed = (dir: string, extensions?: readonly string[]) => {
  const listing = listings.get(getListingKey(dir, extensions));
  return listing instanceof Promise ? undefined : listing;
};

// Only folders: a listing of `.json` files is the smallest that names them
const FOLDERS_ONLY = ['.json'];

/** Lists the roots' folders `depth` levels down, and a typed folder and its parent */
export const prefetchCreateFolders = async (dirs: readonly string[] = CREATE_ROOTS) => {
  const listLevel = async (dir: string, depth: number): Promise<void> => {
    const body = await listAsync(dir, FOLDERS_ONLY);
    if (!body || depth <= 1) return;
    await Promise.all(body.dirs.map((name) => listLevel(`${dir}${name}/`, depth - 1)));
  };
  await Promise.all(dirs.map((dir) => listLevel(normalizeCreateFolder(dir), PREFETCH_DEPTH)));
};

/** Lists a folder the folder field was given (its subfolders offered next) */
export const listCreateFolder = (folder: string) => {
  const dir = normalizeCreateFolder(folder);
  if (dir) void listAsync(dir, FOLDERS_ONLY);
};

/** The listed folders, depth first in each root's order */
const getListedFolders = () => {
  const folders: string[] = [];
  const walk = (dir: string) => {
    const body = getListed(dir, FOLDERS_ONLY);
    if (!body) return;
    for (const name of body.dirs) {
      const child = `${dir}${name}/`;
      folders.push(child);
      walk(child);
    }
  };
  for (const root of CREATE_ROOTS) walk(root);
  return folders;
};

/**
 * The folder field's options: the suggestions first (their own group), then every listed folder
 * not among them.
 */
export const getCreateFolderOptions = (suggestions: readonly string[]): ComboboxOption[] => {
  const seen = new Set<string>();
  const options: ComboboxOption[] = [];
  const add = (folder: string, group: string, description?: string) => {
    if (!folder || seen.has(folder)) return;
    seen.add(folder);
    options.push({ value: folder, group, ...(description ? { description } : {}) });
  };
  for (const folder of suggestions) add(normalizeCreateFolder(folder), 'Suggested');
  for (const folder of getListedFolders()) add(folder, 'Folders');
  return options;
};

/** The subfolder a file field lists too: where an asset's committed sources go
 * (`textures/<id>/source/<id>.png`) */
export const CREATE_SOURCE_FOLDER = 'source/';

/** A listed folder's files with the extensions as options; undefined while its listing is asked */
const getListedFileOptions = (dir: string, extensions?: readonly string[]) => {
  const body = getListed(dir, extensions);
  if (body === undefined) {
    void listAsync(dir, extensions);
    return undefined;
  }
  return {
    options: (body?.files ?? []).map((name) => ({ value: `${dir}${name}`, label: name })),
    hasSourceFolder: !!body?.dirs.includes(CREATE_SOURCE_FOLDER.slice(0, -1)),
  };
};

/**
 * A file field's options: the folder's files with the extensions, then its `source/` folder's
 * (labelled `source/<name>`), each listed on the first ask.
 */
export const getCreateFileOptions = (
  folder: string,
  extensions?: readonly string[]
): ComboboxOption[] => {
  const dir = normalizeCreateFolder(folder);
  if (!dir) return [];
  const own = getListedFileOptions(dir, extensions);
  if (!own?.hasSourceFolder) return own?.options ?? [];
  const sourceDir = `${dir}${CREATE_SOURCE_FOLDER}`;
  const sources = getListedFileOptions(sourceDir, extensions)?.options ?? [];
  return [
    ...own.options,
    ...sources.map((option) => ({ ...option, label: `${CREATE_SOURCE_FOLDER}${option.label}` })),
  ];
};
