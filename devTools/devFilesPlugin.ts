/* eslint-disable no-console -- the plugin's own log */
import type { IncomingMessage, ServerResponse } from 'http';
import path from 'path';
import type { Plugin } from 'vite';
import type { AppConfig } from 'aekasha';
import {
  commitDevFiles,
  DEFAULT_BACKUPS_KEPT,
  DEV_FILES_BACKUP_DIR,
  MAX_BATCH_BYTES,
  MAX_FILE_BYTES,
  parseBackupsKept,
  readDevFile,
} from './devFiles/commit';
import { DevFilesError, readBody, sendError, sendJson } from './devFiles/http';
import { DEV_FILES_DENIED_ROOTS, DEV_FILES_EXTENSIONS, DEV_FILES_ROOTS } from './devFiles/paths';
import {
  DEV_FILES_HASH_HEADER,
  DEV_FILES_ROUTE_BASE,
  DEV_FILES_TOKEN_META,
  type DevFilesProjectEditor,
  type DevFilesStatusBody,
} from '../src/_engine/debug/DevFilesProtocol';
import {
  checkDeviceAndToken,
  checkHostAndOrigin,
  checkOpenInEditorRequest,
  createDevFilesToken,
  isLocalRequest,
  isViteOpenInEditorUrl,
} from './devFiles/security';
import {
  LOCAL_SETTINGS_FILE,
  MAX_SETTINGS_BODY_BYTES,
  parseProjectEditor,
  readLocalSettings,
  updateLocalSettings,
  type LocalSettingsBody,
} from './devFiles/localSettings';
import { openInEditorAsync, readEditorEnv, resolveEditor } from './devFiles/openInEditor';
import { parseEditorFileParam } from './devFiles/paths';
import { ROOT, SRC_DIR } from './paths';
import { readGitAuthor } from './devFiles/saveData';
import { createStage } from './devFiles/stage';
import { listDevFolderAsync } from './devFiles/list';

/**
 * The dev file server (p342): lets debug tooling in the browser write files into the repo while
 * `yarn dev` runs (an exported impostor, a baked texture). Dev server only, never in a build.
 * Routes under `/__aek/files/` (`src/_engine/debug/DevFilesProtocol.ts`):
 * - `GET status`: whether the routes are on and take this device's requests, the backups kept
 *   and the author save entries get (no token needed);
 * - `GET read?path=`: the file's bytes, its hash in the `x-aek-sha256` header;
 * - `GET list?dir=&ext=`: a folder's subfolders and files (`ext`'s extensions, `.png,.jpg`), read
 *   only, under the write roots (p842 D5, `devFiles/list.ts`; `dir=` lists the roots);
 * - `PUT stage`: a raw body (a PNG) staged for a commit, `{ stageId, bytes, sha256 }`;
 * - `POST commit`: `{ writes: [{ path, json | stageId | saveData, expectedHash? }], dryRun? }`,
 *   all or nothing (`saveData`: `{ sceneId, entry, historySize }`, a stamped save entry kept with
 *   the scene's last `historySize` ones, `devFiles/saveData.ts`; `dryRun`: every check, nothing
 *   written);
 * - `GET settings`, `PUT settings`: the developer's `aekasha.local.json` (p841 D1,
 *   `devFiles/localSettings.ts`), from this machine only, even with `AEK_DEV_FILES_LAN=true`;
 * - `POST open`: `{ path, line?, column?, search? }`, a repo file opened in the editor
 *   (`devFiles/openInEditor.ts`), from this machine only too.
 * The checks are in `devFiles/security.ts`, the path policy in `devFiles/paths.ts`. A write is
 * an ordinary file event: the scene gatherer runs as it does for an editor save.
 *
 * It also answers Vite's own `/__open-in-editor` in its place (Vite's launches a process for any
 * file and any device): only from this machine, its Host, Origin and `Sec-Fetch-Site` checked
 * (`checkOpenInEditorRequest`, p841 D4), the file opened as `POST open` does, on the server.
 *
 * `AEK_DEV_FILES=false` turns the routes off; `AEK_DEV_FILES_LAN=true` lets other devices on the
 * LAN use them (a phone under `yarn dev:https`). `AEK_DEV_FILES_BACKUPS=<n>` keeps the backups of
 * the last n commits (default 20; -1 all, 0 none). `AEK_DEV_FILES_FAULTS=true` makes a commit honour
 * the self-check's `x-aek-dev-fault: rename:<n>` header (`devFiles/selfCheck.ts`), and
 * `AEK_DEV_LOCAL_SETTINGS=<absolute path>` puts the settings file elsewhere (the self-check's, so
 * it never touches the developer's).
 *
 * The editor setting's project default, `AppConfig.devFiles.editor` (p841 D2: mode and preset), is
 * read from `src/CONFIG.ts` with Vite's SSR loader, as the scene gatherer reads its asset switches,
 * and again after the file changes; the developer's file goes over it.
 */

const FAULT_HEADER = 'x-aek-dev-fault';
/** The app's config, whose `devFiles.editor` is the editor setting's project default */
const CONFIG_FILE = path.join(SRC_DIR, 'CONFIG.ts');
/** The bodies besides the files: JSON's own syntax and the batch's paths */
const COMMIT_BODY_SLACK_BYTES = 1024 * 1024;

const getRoute = (req: IncomingMessage) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (!url.pathname.startsWith(DEV_FILES_ROUTE_BASE)) return null;
  return { name: url.pathname.slice(DEV_FILES_ROUTE_BASE.length), url };
};

const parseFaults = (req: IncomingMessage) => {
  const match = /^rename:(\d+)$/.exec(String(req.headers[FAULT_HEADER] ?? ''));
  return match ? { failRenameAt: Number(match[1]) } : {};
};

const parseJsonBody = (body: Buffer) => {
  try {
    return JSON.parse(body.toString('utf-8')) as unknown;
  } catch (err) {
    throw new DevFilesError('INVALID_JSON', `The body isn't JSON: ${(err as Error).message}`);
  }
};

/** The dev files plugin's name, which another plugin finds it by (`DevFilesPluginApi`) */
export const DEV_FILES_PLUGIN_NAME = 'vite-plugin-aek-dev-files';

/**
 * The dev files plugin's `api`, for the other dev plugins (Vite's way for plugins to talk): the
 * Hub's dev pages carry the token, as the app page does (p841 D8)
 */
export type DevFilesPluginApi = {
  /** The token the routes need, null while they're off (`AEK_DEV_FILES=false`) */
  getToken: () => string | null;
};

export const devFilesPlugin = (): Plugin<DevFilesPluginApi> => {
  const isEnabled = process.env.AEK_DEV_FILES !== 'false';
  const isLANAllowed = process.env.AEK_DEV_FILES_LAN === 'true';
  const areFaultsOn = process.env.AEK_DEV_FILES_FAULTS === 'true';
  const backupsKept = parseBackupsKept(process.env.AEK_DEV_FILES_BACKUPS);
  if (backupsKept === null) {
    console.warn(
      `\x1b[33m[Dev files]\x1b[0m AEK_DEV_FILES_BACKUPS="${process.env.AEK_DEV_FILES_BACKUPS}" isn't an integer from -1 up: keeping ${DEFAULT_BACKUPS_KEPT}`
    );
  }
  const token = createDevFilesToken();
  const settingsFile = process.env.AEK_DEV_LOCAL_SETTINGS || path.join(ROOT, LOCAL_SETTINGS_FILE);
  const editorEnv = readEditorEnv();

  return {
    name: DEV_FILES_PLUGIN_NAME,
    apply: 'serve',
    api: { getToken: () => (isEnabled ? token : null) },
    configureServer(server) {
      const stage = isEnabled ? createStage() : null;
      server.httpServer?.once('close', () => stage?.dispose());
      const checkOpts = {
        allowedHosts: server.config.server.allowedHosts,
        isHttps: !!server.config.server.https,
      };

      const configUrl = `/${path.relative(server.config.root, CONFIG_FILE).split(path.sep).join('/')}`;
      let projectEditor: Promise<DevFilesProjectEditor> | null = null;
      /** `AppConfig.devFiles.editor`, loaded on first use and again after CONFIG.ts changes */
      const readProjectEditorAsync = () => {
        projectEditor ??= (async () => {
          const { moduleGraph } = server.environments.ssr;
          for (const mod of moduleGraph.getModulesByFile(CONFIG_FILE) ?? []) {
            moduleGraph.invalidateModule(mod);
          }
          const module = (await server.ssrLoadModule(configUrl)) as { default?: AppConfig };
          const { editor, warning } = parseProjectEditor(module.default?.devFiles?.editor);
          if (warning) console.warn(`\x1b[33m[Dev files]\x1b[0m ${warning}`);
          return editor;
        })().catch((err: unknown) => {
          console.warn(
            `\x1b[33m[Dev files]\x1b[0m src/CONFIG.ts couldn't be loaded for devFiles.editor (the defaults apply): ${(err as Error).message}`
          );
          return {};
        });
        return projectEditor;
      };
      server.watcher.on('change', (file) => {
        if (path.resolve(file) === CONFIG_FILE) projectEditor = null;
      });

      /** The settings with the editor resolved, read on every use: an edit of the file applies at
       * once */
      const withEditor = (body: LocalSettingsBody) => ({
        ...body,
        editor: resolveEditor(body.settings.editor, editorEnv),
      });
      const readSettingsAsync = async () =>
        withEditor(await readLocalSettings(settingsFile, await readProjectEditorAsync()));
      const readEditorAsync = async () => (await readSettingsAsync()).editor;

      const getStatusAsync = async (req: IncomingMessage): Promise<DevFilesStatusBody> => {
        const settings = await readSettingsAsync();
        // Paths and commands of this machine: not another device's to read
        const isLocal = isLocalRequest(req);
        return {
          enabled: isEnabled,
          writesFromLAN: isLANAllowed,
          canWrite: isEnabled && (isLANAllowed || isLocalRequest(req)),
          roots: DEV_FILES_ROOTS,
          deniedRoots: DEV_FILES_DENIED_ROOTS,
          extensions: DEV_FILES_EXTENSIONS,
          maxFileBytes: MAX_FILE_BYTES,
          maxBatchBytes: MAX_BATCH_BYTES,
          backupsKept: backupsKept ?? DEFAULT_BACKUPS_KEPT,
          backupDir: DEV_FILES_BACKUP_DIR,
          author: readGitAuthor() ?? null,
          settingsWarning: settings.warning,
          repoRoot: isLocal ? ROOT : null,
          wslDistro: isLocal ? editorEnv.wslDistro : null,
          editor: isLocal ? settings.editor : null,
        };
      };

      const handle = async (
        req: IncomingMessage,
        res: ServerResponse,
        route: { name: string; url: URL }
      ) => {
        checkHostAndOrigin(req, checkOpts);
        const method = req.method ?? 'GET';
        if (route.name === 'status' && method === 'GET') {
          sendJson(res, 200, await getStatusAsync(req));
          return;
        }
        if (!isEnabled || !stage) {
          throw new DevFilesError('NOT_ENABLED', 'The dev file routes are off (AEK_DEV_FILES)');
        }
        checkDeviceAndToken(req, { token, isLANAllowed });

        if (route.name === 'read' && method === 'GET') {
          const { target, data, sha256 } = await readDevFile(route.url.searchParams.get('path'));
          res.statusCode = 200;
          res.setHeader(
            'Content-Type',
            target.isJson ? 'application/json; charset=utf-8' : 'application/octet-stream'
          );
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader(DEV_FILES_HASH_HEADER, sha256);
          res.end(data);
        } else if (route.name === 'list' && method === 'GET') {
          const { searchParams } = route.url;
          sendJson(
            res,
            200,
            await listDevFolderAsync(searchParams.get('dir'), searchParams.get('ext'))
          );
        } else if (route.name === 'stage' && method === 'PUT') {
          const body = await readBody(req, MAX_FILE_BYTES);
          sendJson(res, 200, await stage.add(body));
        } else if (route.name === 'commit' && method === 'POST') {
          const body = await readBody(req, MAX_BATCH_BYTES + COMMIT_BODY_SLACK_BYTES);
          const {
            body: result,
            filesInNewFolders,
            isDryRun,
          } = await commitDevFiles(parseJsonBody(body), {
            stage,
            faults: areFaultsOn ? parseFaults(req) : undefined,
            backupsKept: backupsKept ?? DEFAULT_BACKUPS_KEPT,
          });
          console.log(
            `\x1b[36m[Dev files]\x1b[0m ${isDryRun ? 'dry run' : 'commit'}: ${result.results.map((write) => `${write.status} ${write.path}`).join(', ')}`
          );
          // chokidar may have missed them (commitDevFiles); a duplicate 'add' is harmless: the
          // gatherer's debounce merges it
          for (const file of filesInNewFolders) server.watcher.emit('add', file);
          sendJson(res, 200, result);
        } else if (route.name === 'settings' && (method === 'GET' || method === 'PUT')) {
          // The developer's own settings: never another device's to read or change
          checkDeviceAndToken(req, { token, isLANAllowed: false });
          if (method === 'GET') {
            sendJson(res, 200, await readSettingsAsync());
          } else {
            const body = await readBody(req, MAX_SETTINGS_BODY_BYTES);
            const result = withEditor(
              await updateLocalSettings(
                parseJsonBody(body),
                settingsFile,
                await readProjectEditorAsync()
              )
            );
            console.log(`\x1b[36m[Dev files]\x1b[0m settings: wrote ${LOCAL_SETTINGS_FILE}`);
            sendJson(res, 200, result);
          }
        } else if (route.name === 'open' && method === 'POST') {
          // Launches a process on this machine: never another device's request
          checkDeviceAndToken(req, { token, isLANAllowed: false });
          const body = await readBody(req, MAX_SETTINGS_BODY_BYTES);
          const result = await openInEditorAsync(
            parseJsonBody(body),
            await readEditorAsync(),
            editorEnv
          );
          console.log(
            `\x1b[36m[Dev files]\x1b[0m open: ${result.path}:${result.line} (${'url' in result ? 'URL' : 'SERVER'})`
          );
          sendJson(res, 200, result);
        } else {
          // Not NOT_FOUND: the client reads that as a missing file (F6)
          throw new DevFilesError('BAD_REQUEST', `No route ${method} ${route.name}`);
        }
      };

      // Vite's /__open-in-editor (its error overlay; a modified click on a Hub source link), which
      // comes after this middleware: answered here, never passed on to Vite's, which launches any
      // file for any device. From this machine only, opened as `POST open` does but always on the
      // server (p841 D4); refused whether or not the dev file routes are on.
      const openFromViteRouteAsync = async (req: IncomingMessage, res: ServerResponse) => {
        checkOpenInEditorRequest(req, checkOpts);
        if (!isEnabled) {
          throw new DevFilesError('NOT_ENABLED', 'The dev file routes are off (AEK_DEV_FILES)');
        }
        const file = new URL(req.url ?? '/', 'http://localhost').searchParams.get('file');
        if (!file) throw new DevFilesError('BAD_REQUEST', 'The query needs a file');
        const result = await openInEditorAsync(
          parseEditorFileParam(file),
          await readEditorAsync(),
          editorEnv,
          { isOverlay: true }
        );
        console.log(`\x1b[36m[Dev files]\x1b[0m open: ${result.path}:${result.line} (overlay)`);
        res.statusCode = 200;
        res.end();
      };

      server.middlewares.use((req, res, next) => {
        if (!isViteOpenInEditorUrl(req.url)) {
          next();
          return;
        }
        openFromViteRouteAsync(req, res).catch((err: unknown) => {
          const error =
            err instanceof DevFilesError
              ? err
              : new DevFilesError('LAUNCH_FAILED', (err as Error).message);
          console.log(
            `\x1b[33m[Dev files]\x1b[0m open in editor refused: ${error.code} ${error.message}`
          );
          sendError(res, error);
        });
      });

      server.middlewares.use((req, res, next) => {
        const route = getRoute(req);
        if (!route) {
          next();
          return;
        }
        handle(req, res, route).catch((err: unknown) => {
          if (err instanceof DevFilesError) {
            if (req.url?.includes('commit') || req.url?.includes('open')) {
              const name = req.url.includes('commit') ? 'commit' : 'open';
              console.log(`\x1b[33m[Dev files]\x1b[0m ${name} refused: ${err.code} ${err.message}`);
            }
            sendError(res, err);
            return;
          }
          console.error('\x1b[31m✗ [Dev files]\x1b[0m', err);
          sendError(res, new DevFilesError('WRITE_FAILED', (err as Error).message));
        });
      });
    },
    transformIndexHtml() {
      if (!isEnabled) return [];
      return [
        {
          tag: 'meta',
          attrs: { name: DEV_FILES_TOKEN_META, content: token },
          injectTo: 'head',
        },
      ];
    },
  };
};
