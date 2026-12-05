// p342
/**
 * The dev file server's routes, under `/__aek/files/`: what the server
 * (`devTools/devFilesPlugin.ts`) and the browser client (`debug/DevFiles.ts`) share.
 * No imports: the dev server (Node) imports this too.
 */

/**
 * The base path of the dev file server's routes.
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export const DEV_FILES_ROUTE_BASE = '/__aek/files/';
/**
 * The request header every route but `status` needs.
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export const DEV_FILES_TOKEN_HEADER = 'x-aek-dev-token';
/**
 * The `<meta name>` the token is injected into `index.html` with.
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export const DEV_FILES_TOKEN_META = 'aek-dev-files';
// p841 D1
/**
 * The developer's own settings file at the repo root, gitignored.
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export const DEV_FILES_SETTINGS_FILE = 'aekasha.local.json';
/**
 * The `read` route's response header with the file's hash.
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export const DEV_FILES_HASH_HEADER = 'x-aek-sha256';

/** Why the dev server refused or failed a request (`DevFilesError`'s `code` carries it). */
export type DevFilesErrorCode =
  | 'NOT_ENABLED'
  | 'BAD_TOKEN'
  | 'BAD_ORIGIN'
  | 'BAD_HOST'
  | 'NOT_LOCAL'
  | 'BAD_REQUEST'
  | 'NOT_FOUND'
  | 'FORBIDDEN_PATH'
  | 'TOO_LARGE'
  | 'CONFLICT'
  | 'INVALID_JSON'
  | 'INVALID_SCHEMA'
  /** A file a write creates in a folder the repo's layout rules don't have (`devTools/layout/`) */
  | 'LAYOUT'
  /** A staged file that doesn't start like the image its path's extension names */
  | 'INVALID_IMAGE'
  | 'STAGE_EXPIRED'
  | 'SAVE_DATA_DISABLED'
  | 'WRITE_FAILED'
  /** Opening a file: the editor setting is `OFF`, no editor was found, or it's a terminal one */
  | 'NO_EDITOR'
  /** Opening a file: the editor command failed (its output in the message) */
  | 'LAUNCH_FAILED';

/**
 * A refused request's body (the client throws it as a `DevFilesError`).
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export type DevFilesErrorBody = {
  error: { code: DevFilesErrorCode; message: string; details?: unknown };
};

/** The dev server's settings (`GET status`): `DevFilesStatus`'s `server`. */
export type DevFilesStatusBody = {
  /** False with `AEK_DEV_FILES=false` */
  enabled: boolean;
  /** `AEK_DEV_FILES_LAN=true`: the other routes take requests from the LAN too */
  writesFromLAN: boolean;
  /** This request's device may use the other routes (it's local, or the LAN is allowed) */
  canWrite: boolean;
  /** The folders a path must be in (repo-relative, `/`-terminated) */
  roots: string[];
  /** The folders inside them a path must not be in */
  deniedRoots: string[];
  /** The extensions a path may have (`.json`, `.png`, …) */
  extensions: string[];
  /** The largest file a write may send */
  maxFileBytes: number;
  /** The largest batch a commit may send, its files together */
  maxBatchBytes: number;
  /** How many commits' backups the server keeps (`AEK_DEV_FILES_BACKUPS`, default 20): -1 all,
   * 0 none (a commit's backups are removed once it landed) */
  backupsKept: number;
  /** Where the backups are, repo-relative (`.cache/dev-files/backup/`) */
  backupDir: string;
  /** What the server stamps a save entry's `__meta.author` with: git's `user.name`, null without
   * git, outside a repo, or with no `user.name` set (the entry then has no `author`) */
  author: string | null;
  /** Why the developer's settings file (`aekasha.local.json`) was read as the defaults: it isn't
   * JSON or doesn't pass its schema; null when it's valid or missing */
  settingsWarning: string | null;
  /** The repo's absolute path on the dev server's machine; null for another device's request */
  repoRoot: string | null;
  /** The WSL distribution the dev server runs in (`WSL_DISTRO_NAME`); null outside WSL and for
   * another device's request */
  wslDistro: string | null;
  /** How a file opens in the editor, the setting resolved; null for another device's request */
  editor: DevFilesEditorStatus | null;
};

/** How the dev server opens a file in the editor: the developer's setting, resolved. */
export type DevFilesEditorStatus = {
  /** `AUTO` resolved: `SERVER` launches a command on the dev server's machine, `URL` gives the
   * browser an editor URL, `OFF` opens nothing */
  mode: 'SERVER' | 'URL' | 'OFF';
  /** `SERVER`'s command; null while it's guessed at each open (from the running processes, then
   * `VISUAL` / `EDITOR`) */
  command: string | null;
  /** Where `command` comes from: the settings file, the preset, `LAUNCH_EDITOR` or the guess */
  commandFrom: 'SETTINGS' | 'PRESET' | 'LAUNCH_EDITOR' | 'GUESS' | null;
  /** `URL`'s template (the settings file's, else the preset's); null without one, when an open
   * is refused */
  urlTemplate: string | null;
};

// p841 D3
/**
 * `POST open`'s body: a repo file to open in the editor, at a line or at the first line holding
 * `search` (literal text, up to 200 characters).
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export type DevFilesOpenRequest = {
  /** Repo-relative, `/`-separated */
  path: string;
  line?: number;
  column?: number;
  search?: string;
};

/**
 * `POST open`'s response: `opened` after a launch on the dev server's machine, or the `url` the
 * client navigates to; the line and column opened.
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export type DevFilesOpenBody = ({ opened: 'SERVER' } | { url: string }) & {
  path: string;
  line: number;
  column: number;
  /** Whether `search` was found (null: none given); not found, the file opens at line 1 */
  searchFound: boolean | null;
};

// p841 D1, D2
/**
 * How a repo file opens in the developer's editor: `SERVER` launches an editor command on the dev
 * server's machine, `URL` gives the browser an editor URL, `AUTO` picks one (`URL` with VS Code
 * under WSL, else `SERVER`), `OFF` hides the debugger's editor links.
 */
export type DevFilesEditorMode = 'AUTO' | 'SERVER' | 'URL' | 'OFF';
/**
 * The editors the setting knows: each fills the command (`SERVER`) and the URL (`URL`) the setting
 * leaves empty; `custom` is the URL template alone. `webstorm` and `zed` have no URL.
 */
export type DevFilesEditorPreset =
  | 'vscode'
  | 'vscode-wsl'
  | 'vscode-insiders'
  | 'cursor'
  | 'windsurf'
  | 'jetbrains'
  | 'webstorm'
  | 'sublime'
  | 'zed'
  | 'custom';

/**
 * {@link DevFilesEditorMode}'s values, for the schemas and the Debug tools tab's select.
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export const DEV_FILES_EDITOR_MODES = [
  'AUTO',
  'SERVER',
  'URL',
  'OFF',
] as const satisfies readonly DevFilesEditorMode[];
/**
 * {@link DevFilesEditorPreset}'s values, for the schemas and the Debug tools tab's select.
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export const DEV_FILES_EDITOR_PRESETS = [
  'vscode',
  'vscode-wsl',
  'vscode-insiders',
  'cursor',
  'windsurf',
  'jetbrains',
  'webstorm',
  'sublime',
  'zed',
  'custom',
] as const satisfies readonly DevFilesEditorPreset[];

/**
 * The developer's editor setting, its values: `aekasha.local.json`'s `editor`.
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export type DevFilesEditorSettings = {
  mode: DevFilesEditorMode;
  preset?: DevFilesEditorPreset;
  /** `SERVER`'s command, its arguments split as a shell would (`code`, `idea`, a full path) */
  command?: string;
  /** `URL`'s template, for `custom` or over the preset's */
  urlTemplate?: string;
};

/**
 * `GET settings`' response, and `PUT settings`' after the write: the settings file's values over
 * the defaults.
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export type DevFilesSettingsBody = {
  /** The file's values over the project's default over the defaults */
  settings: { editor: DevFilesEditorSettings };
  /** The keys the file sets of `editor`, as it sets them */
  fileEditor: Partial<DevFilesEditorSettings>;
  /** The project's default (`AppConfig.devFiles.editor` in `src/CONFIG.ts`), under the file's */
  projectEditor: DevFilesProjectEditor;
  /** `settings.editor` resolved, as the open route uses it */
  editor: DevFilesEditorStatus;
  /** The file, repo-relative (`aekasha.local.json`) */
  file: string;
  /** False: there's no file, the values are the defaults */
  exists: boolean;
  /** Why the file was read as the defaults (it isn't JSON or doesn't pass its schema) */
  warning: string | null;
};

/**
 * The project's default of the editor setting: `AppConfig.devFiles.editor` in `src/CONFIG.ts`,
 * which the dev server reads. Its mode and preset only: a command runs on the developer's machine,
 * so it's only ever their own file's.
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export type DevFilesProjectEditor = Partial<Pick<DevFilesEditorSettings, 'mode' | 'preset'>>;

/**
 * `PUT settings`' body: the values to change, a `null` removing its key from the file (the
 * default then applies). Never `command`: it runs on the dev server's machine, so it's written in
 * the file by hand.
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export type DevFilesSettingsUpdate = {
  editor?: {
    [K in Exclude<keyof DevFilesEditorSettings, 'command'>]?: DevFilesEditorSettings[K] | null;
  };
};

/**
 * `PUT stage`'s response.
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export type DevFilesStageBody = { stageId: string; bytes: number; sha256: string };

// p342 §2.6
/** A save entry: `entry` goes first in the file's `__saveData[sceneId]`, the older
 * entries after it, and the server stamps its `__meta` */
export type DevFilesSaveData = {
  /** The scene the entry applies in */
  sceneId: string;
  /** The overrides, in the asset's overrides schema */
  entry: Record<string, unknown>;
};

/**
 * A save entry as a commit sends it: `historySize` is how many entries the scene keeps, the new
 * one included (-1: all; 0 is refused with `SAVE_DATA_DISABLED`). The client fills it in from
 * the "File server" setting.
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export type DevFilesSaveDataWrite = DevFilesSaveData & { historySize: number };

// p355; json: p355 §2.6
// p842 D6
/**
 * A code file written from one of the dev server's templates (`devTools/devFiles/templates/`):
 * the template's id and its placeholders' values, each an identifier
 * (`^[A-Za-z][A-Za-z0-9_]*$`). The only way a `.ts` file is written.
 */
export type DevFilesTemplateWrite = {
  /** The template's id (`postFx`) */
  template: string;
  /** Each of the template's placeholders by name, its value (`{ TemplateId: 'glow' }`) */
  vars: Record<string, string>;
};

/**
 * One write of a `POST commit` batch (`saveData` one entry, or a list of them with each scene once;
 * with `json`, the entries go into that value instead of the file's). The
 * client's and the server's.
 * @internal
 */
export type DevFilesWrite = {
  /** Repo-relative, `/`-separated */
  path: string;
  /** The hash the tool read; null: the file must not exist yet; omitted: overwrite */
  expectedHash?: string | null;
} & (
  | { json: unknown; saveData?: DevFilesSaveDataWrite | DevFilesSaveDataWrite[] }
  | { stageId: string }
  | { saveData: DevFilesSaveDataWrite | DevFilesSaveDataWrite[] }
  | DevFilesTemplateWrite
);

/**
 * The `POST commit` body: the client's and the server's. `dryRun`: every check, nothing written
 * (the results tell what the commit would do, and each file's hash to confirm it with).
 * @internal
 */
export type DevFilesCommitRequest = { writes: DevFilesWrite[]; dryRun?: boolean };

/** What a write did: an `unchanged` file isn't written (and sets off no gather). */
export type DevFilesWriteStatus = 'created' | 'updated' | 'unchanged';

/** A committed batch's result (`POST commit`): `writeDevFiles`' answer. */
export type DevFilesCommitBody = {
  /**
   * Per write, in the batch's order: its path, the file's hash after the write (a dry run's: what
   * it would be), what the write did (would do) and the file's hash before it (null: there was no
   * file), a dry run's `expectedHash` for the commit it confirms
   */
  results: {
    path: string;
    sha256: string;
    status: DevFilesWriteStatus;
    previousHash: string | null;
  }[];
};

/** `INVALID_SCHEMA`'s details: the issues per file, as the gatherer lists them */
export type DevFilesSchemaIssues = { path: string; issues: { path: string; message: string }[] }[];

/** `LAYOUT`'s details: each created file the layout rules refuse, and why (the folders its root's
 * files may go in) */
export type DevFilesLayoutIssues = { path: string; message: string }[];

/** `CONFLICT`'s details: the hashes on disk now (null: no file) */
export type DevFilesConflicts = { path: string; currentHash: string | null }[];

// p842 D5
/**
 * `GET list?dir=&ext=`' response: a folder's subfolders and its files (with one of `ext`'s
 * extensions when it's given), by name, sorted; dot names, symlinks and what the paths policy
 * denies left out.
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export type DevFilesListBody = {
  /** The folder listed, repo-relative and `/`-terminated (`''`: the roots) */
  dir: string;
  dirs: string[];
  files: string[];
  /** More entries than the route answers with: the lists are cut */
  isTruncated: boolean;
};

/**
 * The development data's key of the dev index: one {@link DevIndexRow} per gathered file. A
 * production build's data has none.
 * Only the gatherer (by path, in `devTools/`) and the debugger use it.
 * @internal
 */
export const DEV_INDEX_KEY = '__index';

/**
 * A row of the development data's dev index: a gathered file's id, or an id its file gives in the
 * textures' id space (an atlas slot `<atlasId>.<slot>`, a merge material palette slot, a
 * procedural texture set's baked texture), a `texture` row of its own. A create form reads them
 * (`CreateContext.index`).
 */
export type DevIndexRow = {
  /** The gathered type (`camera`, `textureAtlas`, …), as its suffix names it */
  type: string;
  /** Its id in its type's id space */
  id: string;
  /** Its name for people: a scene's, a font's or an input map's `name`, else its debug data's */
  name?: string;
  /** The file, repo-relative */
  sourcePath: string;
  /** A file the dev server serves for a cheap preview: a texture's PNG, JPG or WebP source or
   * output, a font's file */
  previewUrl?: string;
  /** A source-only texture (an atlas cell's or an array layer's source): no scene or material
   * may name it */
  sourceOnly?: true;
  /** A scene's lists of ids as its own JSON has them (without its save entries, inline items left
   * out), by list (`{ cameras: ['mainCamera'] }`): what a new scene copies */
  sceneLists?: Record<string, string[]>;
  /** A geometry's `type` (`BOX`, `SPHERE`, `MERGED`, …): what a collider shaped like it is */
  geometryType?: string;
};

/**
 * The scene gatherer's custom HMR event (`devTools/sceneGathererPlugin.ts`), sent after each
 * gather the dev server runs, before its `full-reload`.
 * Only the protocol's two sides use it: the dev files client and the dev server (by path, in
 * `devTools/`).
 * @internal
 */
export const AEK_GATHER_EVENT = 'aek:gather';

/** How a gather the dev server ran went: what `onDevDataGathered`'s listener gets. */
export type DevDataGatheredEvent = {
  /** `failed`: the pipeline couldn't start or the gather failed, the generated data is as it was */
  status: 'done' | 'failed';
  /** The changed files the run reacted to (asset JSONs and the files they read, gathered JSONs,
   * `assets.config.json`, `src/CONFIG.ts`), repo-relative */
  files: string[];
  /** The assets the pipeline failed to build: the gather used their sources */
  assetErrors: { id: string; reason: string }[];
  /** A full reload follows: after a gather that changed the generated data (`done`, asset errors
   * too: Vite reloads on its change), or whose run reacted to a changed source file. False when
   * nothing changed, and after a failure: the error overlay shows, and the page keeps the data it
   * has. */
  willReload: boolean;
  /** What failed (`failed` only) */
  message?: string;
};
