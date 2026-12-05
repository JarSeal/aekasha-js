import { getConfig, IS_DEBUG_ENV } from '../kernel/config/Config';
import { loadDebugModuleAsync } from '../kernel/config/DebugModules';
import { getDebugToolsState } from './DebugTools';
import type {
  DevDataGatheredEvent,
  DevFilesCommitBody,
  DevFilesErrorCode,
  DevFilesSaveData,
  DevFilesStatusBody,
  DevFilesTemplateWrite,
} from './DevFilesProtocol';

export type {
  DevDataGatheredEvent,
  DevFilesCommitBody,
  DevFilesConflicts,
  DevFilesErrorCode,
  DevFilesLayoutIssues,
  DevFilesSaveData,
  DevFilesSchemaIssues,
  DevFilesStatusBody,
  DevFilesTemplateWrite,
  DevFilesWriteStatus,
} from './DevFilesProtocol';

// p342
/**
 * Dev files: debug tooling writes files into the repo while `yarn dev` runs (an exported
 * impostor, a baked texture). The dev server's plugin (`devTools/devFilesPlugin.ts`) does the
 * writing; this is the browser side. Debug env only, and only with the dev server: in a build,
 * or with `AEK_DEV_FILES=false`, {@link getDevFilesStatus} reports it unavailable and
 * {@link writeDevFiles} rejects.
 *
 * Writes from this machine only, unless the server runs with `AEK_DEV_FILES_LAN=true`. Paths are
 * repo-relative and must be in `src/app/`, `src/toolkit/` or `src/public/` (not
 * `src/public/aek-assets/`), with a `.json`, `.png`, `.jpg`, `.jpeg` or `.webp` extension. A
 * write is an ordinary file event: the scene gatherer and the asset pipeline run as for an
 * editor save, and the page reloads after the gather ({@link onDevDataGathered} tells how it
 * went, before the reload).
 *
 * A debug override goes into an asset JSON's `__saveData` with a `saveData` write: the server
 * puts the entry first for its scene, stamps it with the engine, toolkit and app versions and
 * keeps {@link getDevFilesSaveHistorySize} entries for the scene.
 */

type DevFilesModule = typeof import('./_dbg__DevFiles');
let devFilesModule: Promise<DevFilesModule | null> | null = null;

/** Loads the implementation once; null outside the debug env */
const loadDevFiles = () => {
  devFilesModule ??= loadDebugModuleAsync(
    () => import('./_dbg__DevFiles'),
    false,
    'Dev files'
  ).then(
    (ref) => ref?.current ?? null,
    (err: unknown) => {
      devFilesModule = null;
      throw err;
    }
  );
  return devFilesModule;
};

const requireDevFiles = async () => {
  const module = await loadDevFiles();
  if (!module) throw new DevFilesError('UNAVAILABLE', 'Dev files work in the debug env only');
  return module;
};

/** The server's codes, plus the client's own: `UNAVAILABLE` (not the debug env, no dev server or
 * no token in the page), `NETWORK` (the request failed, or the answer wasn't the server's) and
 * `CANCELLED` (the "Confirm writes" dialog was cancelled: nothing was written). */
export type DevFilesClientErrorCode = DevFilesErrorCode | 'UNAVAILABLE' | 'NETWORK' | 'CANCELLED';

/** A refused or failed dev files request. `details` is the server's: `CONFLICT` has
 * {@link DevFilesConflicts}, `INVALID_SCHEMA` {@link DevFilesSchemaIssues}, `LAYOUT`
 * {@link DevFilesLayoutIssues}. */
export class DevFilesError extends Error {
  /**
   * A dev files error, as the client throws it.
   * @param code the server's code, or the client's own
   * @param details the server's, by `code`
   */
  constructor(
    /** Why the request failed: the server's code, or the client's own */
    readonly code: DevFilesClientErrorCode,
    message: string,
    /** The server's details: `CONFLICT`'s {@link DevFilesConflicts}, `INVALID_SCHEMA`'s
     * {@link DevFilesSchemaIssues}, `LAYOUT`'s {@link DevFilesLayoutIssues}; undefined for the
     * other codes */
    readonly details?: unknown
  ) {
    super(message);
    this.name = 'DevFilesError';
  }
}

/** Why the page can't write dev files ({@link DevFilesStatus}'s `reason`). */
export type DevFilesUnavailableReason =
  /** Not the debug env (`?isDebug=true` in a development or test env) */
  | 'NOT_DEBUG_ENV'
  /** The page wasn't served by the dev server (a build) */
  | 'NO_DEV_SERVER'
  /** The status request failed or was refused (eg. the Host isn't in `server.allowedHosts`) */
  | 'UNREACHABLE'
  /** `AEK_DEV_FILES=false` */
  | 'NOT_ENABLED'
  /** This device isn't the server's machine, and the server doesn't take writes from the LAN */
  | 'NOT_LOCAL'
  /** The page has no token (it was served before the routes were turned on): reload it */
  | 'NO_TOKEN';

/** {@link getDevFilesStatus}'s answer: available with the server's settings, or why not. */
export type DevFilesStatus =
  | {
      /** The page can write dev files */
      available: true;
      /** The server's settings: the roots, the extensions, the size limits */
      server: DevFilesStatusBody;
    }
  | {
      /** The page can't write dev files */
      available: false;
      /** Why not */
      reason: DevFilesUnavailableReason;
      /** The reason as a sentence, for a tool's tooltip */
      message: string;
      /** The server's status, when it answered */
      server: DevFilesStatusBody | null;
    };

/** One write of a {@link writeDevFiles} batch. */
export type DevFileWrite = {
  /** Repo-relative and `/`-separated, eg. `src/app/textures/rock.texture.json` */
  path: string;
  /** The `sha256` the tool read ({@link readDevFile}): the batch fails with `CONFLICT` when the
   * file has changed since. `null`: the file must not exist yet. Omitted: overwrite. */
  expectedHash?: string | null;
} & (
  | {
      /** A JSON value (not text): the server validates it against its gathered schema, if its
       * suffix has one, and formats it with Prettier. */
      json: unknown;
      // p355 §2.6
      /**
       * Save entries put into `json` as into the file's JSON in a `saveData`-only write (stamped,
       * the history size kept), for a file this write creates or replaces: an asset moved into
       * a file of its own with its scene's entry. The file needn't exist.
       */
      saveData?: DevFilesSaveData | DevFilesSaveData[];
    }
  | {
      /** The file's bytes (eg. a PNG from {@link encodePNG}), uploaded as is */
      blob: Blob;
    }
  | {
      /**
       * A save entry for an existing gathered asset JSON with `__saveData` (not a texture array
       * or atlas): `entry` (the overrides, in the asset's overrides schema) goes first in
       * `__saveData[sceneId]`, the older entries after it, so the gatherer applies it in that
       * scene. The server stamps `entry.__meta` with `engineVersion`, `toolkitVersion`,
       * `appVersion` and, unless it has one, `date`, then validates and formats the file like a
       * `json` write. The scene keeps {@link getDevFilesSaveHistorySize} entries, the new one
       * included (the older ones are dropped); with 0 the batch fails with `SAVE_DATA_DISABLED`
       * before anything is sent. An entry equal to the scene's latest (its `__meta` aside) is
       * `unchanged`. A missing file fails with `NOT_FOUND`. A list puts an entry for each of
       * several scenes into the file in one write (each scene once; `unchanged` only when every
       * entry is).
       */
      saveData: DevFilesSaveData | DevFilesSaveData[];
    }
  // p842 D6
  /**
   * A code file (`.ts`, under `src/app/` or `src/toolkit/` only) made from one of the dev server's
   * templates with its placeholders' values: the only way a code file is written. The server
   * renders and formats it; a write naming an unknown template, a var it doesn't have or a value
   * that isn't an identifier fails with `BAD_REQUEST`.
   */
  | DevFilesTemplateWrite
);

/** A file {@link readDevFile} read. */
export type DevFileRead = {
  /** The path as it was asked for */
  path: string;
  /**
   * The file's hash: a later write's `expectedHash`. All zeros when the server sent none: that
   * write then fails with `CONFLICT`, whose details carry the file's hash.
   */
  sha256: string;
  /** The file's bytes */
  bytes: Uint8Array;
  /** The parsed file, for a `.json` path */
  json?: unknown;
};

/** An image {@link encodePNG} takes: canvas pixels, or tightly packed RGBA8 rows */
export type PNGSource =
  | ImageData
  | HTMLCanvasElement
  | OffscreenCanvas
  | { data: Uint8Array | Uint8ClampedArray; width: number; height: number };

/** {@link encodePNG}'s options. */
export type EncodePNGOpts = {
  /** Writes the rows bottom-up (pixels read back with the first row at the bottom) */
  flipY?: boolean;
};

/**
 * `AppConfig.devFiles.saveHistorySize`'s default. The Debug tools tab's.
 * @internal
 */
export const DEFAULT_SAVE_HISTORY_SIZE = 20;

const toValidSaveHistorySize = (size: unknown) =>
  typeof size === 'number' && Number.isFinite(size) ? Math.max(-1, Math.round(size)) : null;

/**
 * How many `__saveData` entries a `saveData` write keeps per scene, the new one included: the
 * Debug tools tab's "File server" setting, which defaults to `AppConfig.devFiles.saveHistorySize`
 * (20). -1: all of them; 0: saving into `__saveData` is off (a tool should disable its save
 * button). Always 0 outside the debug env.
 */
export const getDevFilesSaveHistorySize = (): number => {
  if (!IS_DEBUG_ENV) return 0;
  return (
    toValidSaveHistorySize(getDebugToolsState().devFiles?.saveHistorySize) ??
    toValidSaveHistorySize(getConfig().devFiles?.saveHistorySize) ??
    DEFAULT_SAVE_HISTORY_SIZE
  );
};

// p355 §2.4
/** The "File server" folder's switches that {@link isDevFilesOptionOn} reads. */
export type DevFilesOption = 'gatherToasts' | 'confirmWrites';

/**
 * Whether a "File server" switch is on: the Debug tools tab's setting, else
 * `AppConfig.devFiles`, else its default (gather toasts on, confirm writes off). False outside
 * the debug env.
 * @internal
 */
export const isDevFilesOptionOn = (option: DevFilesOption): boolean => {
  if (!IS_DEBUG_ENV) return false;
  const saved = getDebugToolsState().devFiles?.[option];
  if (typeof saved === 'boolean') return saved;
  const configured = getConfig().devFiles?.[option];
  return typeof configured === 'boolean' ? configured : option === 'gatherToasts';
};

/**
 * The sessionStorage key of the note a gather after this page's writes leaves for the reload.
 * @internal
 */
export const DEV_FILES_GATHER_NOTE_KEY = 'AEK_devFilesGatherNote';

// p842 Phase 4
/**
 * The sessionStorage key of the scene a reload after this page's writes comes back to:
 * `{ sceneId, at }`.
 * @internal
 */
export const DEV_FILES_RELOAD_SCENE_KEY = 'AEK_devFilesReloadScene';

/** How long the scene left for a reload counts: a reload that didn't come leaves no scene for a
 * later one */
const RELOAD_SCENE_TTL_MS = 60_000;

/**
 * The scene the page was on when its own dev files write set off the gather's reload, taken out
 * of sessionStorage (so only the first load after it reads it); null when there's none, it's older
 * than 60 s, or outside the debug env. The first scene load's, over `?startScene`.
 * @internal
 */
export const takeDevFilesReloadSceneId = (now = Date.now()): string | null => {
  if (!IS_DEBUG_ENV) return null;
  try {
    const raw = sessionStorage.getItem(DEV_FILES_RELOAD_SCENE_KEY);
    if (raw === null) return null;
    sessionStorage.removeItem(DEV_FILES_RELOAD_SCENE_KEY);
    const note = JSON.parse(raw) as { sceneId?: unknown; at?: unknown };
    const isFresh = typeof note.at === 'number' && now - note.at <= RELOAD_SCENE_TTL_MS;
    return isFresh && typeof note.sceneId === 'string' && note.sceneId ? note.sceneId : null;
  } catch {
    return null;
  }
};

/**
 * Shows the toasts of the gather that reloaded the page, when this page's writes set it off
 * (the "Gather toasts" setting). Loads the implementation only when there's a note.
 * @internal
 */
export const showDevFilesGatherNote = () => {
  if (!IS_DEBUG_ENV) return;
  try {
    if (sessionStorage.getItem(DEV_FILES_GATHER_NOTE_KEY) === null) return;
  } catch {
    return;
  }
  loadDevFiles().then(
    (module) => module?._showGatherNoteAfterReload(),
    () => undefined // loadDebugModuleAsync logged it
  );
};

/** Whether this page can write dev files, and the server's settings. Never rejects: outside the
 * debug env it resolves `NOT_DEBUG_ENV` without loading anything. */
export const getDevFilesStatus = async (): Promise<DevFilesStatus> => {
  if (!IS_DEBUG_ENV) {
    return {
      available: false,
      reason: 'NOT_DEBUG_ENV',
      message: 'Dev files work in the debug env only',
      server: null,
    };
  }
  return (await requireDevFiles())._getDevFilesStatus();
};

/**
 * Writes a batch of files into the repo: every write lands or none does. A blob is uploaded
 * (staged) first, then the batch is committed. With the "Confirm writes" setting on (Debug
 * tools → File server) a dry run comes first and a dialog lists its files: the batch is
 * committed only on Confirm, against the files as the dry run read them (a change in between is
 * a `CONFLICT`), and Cancel rejects with `CANCELLED`. With "Gather toasts" on, a toast tells how
 * the gather after the write went (after the reload it sets off).
 * @returns per file its `sha256` and whether it was `created`, `updated` or `unchanged` (an
 * unchanged file isn't written, so it sets off no gather: a batch of unchanged files gets no
 * {@link onDevDataGathered} event)
 * @throws {@link DevFilesError}
 * @example
 * ```ts
 * import { DevFilesError, onDevDataGathered, writeDevFiles } from 'aekasha/debug';
 *
 * const path = 'src/app/scenes/scene01/scene01Camera.camera.json';
 * const removeListener = onDevDataGathered((event) => {
 *   if (!event.files.includes(path)) return;
 *   removeListener();
 *   if (event.status === 'failed') console.warn('The gather failed', event.message);
 * });
 *
 * try {
 *   await writeDevFiles([{ path, saveData: { sceneId: 'scene01', entry: { fov: 60 } } }]);
 * } catch (err) {
 *   removeListener();
 *   if (err instanceof DevFilesError && err.code === 'CONFLICT') console.warn(err.details);
 * }
 * ```
 */
export const writeDevFiles = async (writes: DevFileWrite[]): Promise<DevFilesCommitBody> =>
  (await requireDevFiles())._writeDevFiles(writes);

// p355 §2.3
/**
 * {@link writeDevFiles} without the "Confirm writes" dialog: the save menu's "Save specific
 * data…" dialog's, which is its own confirmation. Not public, so no other tool skips
 * the setting.
 * @internal
 */
export const writeConfirmedDevFiles = async (writes: DevFileWrite[]): Promise<DevFilesCommitBody> =>
  (await requireDevFiles())._writeDevFiles(writes, { skipConfirm: true });

// p842 D3
/**
 * Every check of {@link writeDevFiles}' commit (the paths, the schemas, the layout, the
 * `expectedHash`es), nothing written, and no "Confirm writes" dialog: the Create dialog's check
 * before its commit. A staged blob is kept for the commit it precedes (10 minutes).
 * @internal
 * @returns per file what the commit would do, its `previousHash` the `expectedHash` that commits
 * the file as it was checked
 * @throws {@link DevFilesError}
 */
export const dryRunDevFiles = async (writes: DevFileWrite[]): Promise<DevFilesCommitBody> =>
  (await requireDevFiles())._dryRunDevFiles(writes);

/**
 * Reads a file the dev files may write, with the `sha256` to pass as a write's `expectedHash`.
 * @param path repo-relative and `/`-separated, in a root the dev files may write
 * @returns the file, or null when it doesn't exist
 * @throws {@link DevFilesError}
 */
export const readDevFile = async (path: string): Promise<DevFileRead | null> =>
  (await requireDevFiles())._readDevFile(path);

/**
 * Encodes an image as a PNG `Blob` (eg. pixels read back from a render target, for
 * {@link writeDevFiles}). `ImageData` and RGBA8 buffers are encoded byte for byte: the colour of
 * a fully transparent pixel is kept (a canvas would lose it, it stores premultiplied alpha).
 * Debug env only; it needs no dev server.
 * @throws {@link DevFilesError} `UNAVAILABLE` outside the debug env
 */
export const encodePNG = async (source: PNGSource, opts?: EncodePNGOpts): Promise<Blob> =>
  (await requireDevFiles())._encodePNG(source, opts);

// p841 D5
/** {@link openInEditorAsync}'s options: where in the file it opens. */
export type OpenInEditorOpts = {
  /** The line, from 1 (default 1; `search` wins) */
  line?: number;
  /** The column, from 1 (default 1, or where `search` was found) */
  column?: number;
  /** Literal text, up to 200 characters: the file opens at the first line holding it (an inline
   * entry's `"appId": "<id>"` in its scene JSON), else at line 1 with a warning toast */
  search?: string;
};

type OpenInEditorModule = typeof import('./_dbg__OpenInEditor');
let openInEditorModule: Promise<OpenInEditorModule | null> | null = null;

const loadOpenInEditor = () => {
  openInEditorModule ??= loadDebugModuleAsync(
    () => import('./_dbg__OpenInEditor'),
    false,
    'Open in editor'
  ).then(
    (ref) => ref?.current ?? null,
    (err: unknown) => {
      openInEditorModule = null;
      throw err;
    }
  );
  return openInEditorModule;
};

/**
 * Opens a repo file in the developer's editor, as the Debug tools tab's Editor folder sets it
 * (the gitignored `aekasha.local.json`, over `AppConfig.devFiles.editor`): the dev server launches
 * the editor's command, or hands the browser an editor URL (`vscode://…`), which it opens in place
 * (the page stays; the browser asks once whether to open the app). From the dev server's machine
 * only. Debug env with the dev server only. Never rejects: a failure (no editor found, the setting
 * `OFF`, a path outside the open roots or missing) is a debug toast saying why.
 * @param path repo-relative and `/`-separated, under `src/`, `devTools/`, `hub/`, `docs/`,
 *   `docsApp/` or `.claude/`, or a root `*.md`, `*.ts` or `*.json` file
 * @returns true when the file was opened (launched, or its URL handed to the browser)
 * @example
 * ```ts
 * import { openInEditorAsync } from 'aekasha/debug';
 *
 * // The camera's own JSON, then the scene JSON at the line that lists it
 * await openInEditorAsync('src/app/scenes/scene01/scene01Camera.camera.json');
 * await openInEditorAsync('src/app/scenes/scene01/scene01.scene.json', {
 *   search: '"scene01Camera"',
 * });
 * ```
 */
export const openInEditorAsync = async (
  path: string,
  opts?: OpenInEditorOpts
): Promise<boolean> => {
  if (!IS_DEBUG_ENV) return false;
  const module = await loadOpenInEditor().catch(() => null); // loadDebugModuleAsync logged it
  return module ? (await module._openInEditorAsync(path, opts)) !== null : false;
};

/**
 * Calls `fn` after each gather the dev server runs (a dev files write, an editor save), with how
 * it went, the changed files and whether the page reloads next. A tool finds its own write by
 * one of the paths it wrote in `files`. The reload waits for a promise `fn` returns, up to 2 s
 * (eg. to save a note that survives it). Debug env with the dev server only, else a no-op.
 * @returns a function that removes the listener
 */
export const onDevDataGathered = (
  fn: (event: DevDataGatheredEvent) => void | Promise<void>
): (() => void) => {
  let isRemoved = false;
  let remove: (() => void) | null = null;
  loadDevFiles().then(
    (module) => {
      if (module && !isRemoved) remove = module._onDevDataGathered(fn);
    },
    () => undefined // loadDebugModuleAsync logged it
  );
  return () => {
    isRemoved = true;
    remove?.();
  };
};
