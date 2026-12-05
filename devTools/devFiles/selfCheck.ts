import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { sha256 } from '../files';
import { ROOT } from '../paths';
import { out, PROGRESS_LOG_WATCH } from '../progressLog';
import { formatDevFileJson } from './format';
import {
  DEV_FILES_HASH_HEADER,
  DEV_FILES_ROUTE_BASE,
  DEV_FILES_TOKEN_HEADER,
  DEV_FILES_TOKEN_META,
  type DevFilesCommitBody,
  type DevFilesErrorBody,
  type DevFilesListBody,
  type DevFilesOpenBody,
  type DevFilesSettingsBody,
  type DevFilesStageBody,
  type DevFilesStatusBody,
} from '../../src/_engine/debug/DevFilesProtocol';

/**
 * The dev file server's self-check (p342 Phases 1 and 3, p355 Phase 1, p841 Phase 1, p842; no test
 * framework):
 *   source .claude/hooks/use-node.sh && yarn verify:devFiles
 * starts its own dev server (port 8091 or the next free one) with `AEK_DEV_FILES_FAULTS=true`,
 * so it can force a failure in a commit's renames, and `AEK_DEV_FILES_BACKUPS=0` (its commits
 * keep no backups, and leave the developer's alone). Its server's git inherits this process's
 * env, which the author cases switch between commits (`GIT_CONFIG_*`, `GIT_DIR`: the developer's
 * git config is never touched). `--url http://localhost:8080` runs against a running `yarn dev`
 * instead and skips the forced failures and the switched git names. The token is read from
 * `index.html`.
 *
 * It writes into `src/app/scenes/__devFilesSelfCheck__/` (a scene's folder, which the layout
 * rules take: a created file elsewhere is `LAYOUT`, p842 D7) and removes the folder at the end. The save
 * entry cases (Phase 3) write a material and two debug scenes there, with a scene file of their
 * own (never loaded: the gather only needs it to exist), and wait for the dev server's gather to
 * apply them (a running `yarn dev` reloads its page on it too). At the end it waits for the
 * gather that drops them again, else it restores `src/generated/` as it was. Its lines also go
 * to the verify commands' progress log (`.cache/verify/progress.log`).
 */

const TEST_DIR = 'src/app/scenes/__devFilesSelfCheck__';
const TEST_DIR_ABS = path.join(ROOT, ...TEST_DIR.split('/'));
const OUTSIDE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aek-devfiles-'));
/** Its own server's `aekasha.local.json` (`AEK_DEV_LOCAL_SETTINGS`): never the developer's */
const OWN_SETTINGS_FILE = path.join(OUTSIDE_DIR, 'aekasha.local.json');
// A 1×1 PNG (the server doesn't decode images, so a changed byte makes the "other" image)
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);
const PNG_2 = Buffer.concat([PNG, Buffer.from([1])]);
const GENERATED_FILES = [
  path.join(ROOT, 'src/generated/generatedAppData.json'),
  path.join(ROOT, 'src/generated/generatedAppFns.ts'),
  path.join(ROOT, 'src/generated/index.ts'),
];
const GATHER_TIMEOUT_MS = 60_000;
// The save entry cases' assets, and their scenes' file (never loaded here), relative to src/app/
const SAVE_MAT_ID = 'aekSelfCheckMat';
const SAVE_SCENE_IDS = ['aekSelfCheckA', 'aekSelfCheckB'];
const SAVE_SCENE_FILE_NAME = 'selfCheckScene.ts';
const SAVE_SCENE_FILE = `./${path.posix.relative('src/app', TEST_DIR)}/${SAVE_SCENE_FILE_NAME}`;

type Response = { status: number; headers: http.IncomingHttpHeaders; body: Buffer };

let baseUrl: URL;
let token = '';
let failures = 0;
let passes = 0;

const request = (opts: {
  method: string;
  route: string;
  headers?: Record<string, string>;
  body?: Buffer | string;
  /** Connect to this address instead of the base URL's host (the Host header stays its own) */
  address?: string;
  isRaw?: boolean;
}) =>
  new Promise<Response>((resolve, reject) => {
    const req = http.request(
      {
        host: opts.address ?? baseUrl.hostname,
        port: baseUrl.port,
        method: opts.method,
        path: opts.isRaw ? opts.route : `${DEV_FILES_ROUTE_BASE}${opts.route}`,
        headers: {
          ...(token ? { [DEV_FILES_TOKEN_HEADER]: token } : {}),
          ...opts.headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          })
        );
      }
    );
    req.on('error', reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });

const json = <T>(res: Response) => JSON.parse(res.body.toString('utf-8')) as T;
const errorCode = (res: Response) => {
  try {
    return json<DevFilesErrorBody>(res).error?.code ?? `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
};

const check = (name: string, isOk: boolean, detail = '') => {
  if (isOk) {
    passes++;
    out(`\x1b[32m✓\x1b[0m ${name}`);
  } else {
    failures++;
    out(`\x1b[31m✗ ${name}\x1b[0m${detail ? ` (${detail})` : ''}`);
  }
};

const commit = (writes: unknown[], headers: Record<string, string> = {}, isDryRun = false) =>
  request({
    method: 'POST',
    route: 'commit',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ writes, ...(isDryRun ? { dryRun: true } : {}) }),
  });

const readStatus = async () =>
  json<DevFilesStatusBody>(await request({ method: 'GET', route: 'status' }));

const GIT_ENV_KEYS = [
  'GIT_CONFIG_COUNT',
  'GIT_CONFIG_KEY_0',
  'GIT_CONFIG_VALUE_0',
  'GIT_CONFIG_GLOBAL',
  'GIT_CONFIG_SYSTEM',
  'GIT_DIR',
];

/**
 * Runs `fn` with git's `user.name` set to `name` for the own server's git (it inherits this
 * process's env), or with none (`null`: no global, system or repo config), then restores the env.
 */
const withGitUser = async (name: string | null, fn: () => Promise<void>) => {
  const saved = GIT_ENV_KEYS.map((key) => process.env[key]);
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aek-devfiles-git-'));
  try {
    for (const key of GIT_ENV_KEYS) delete process.env[key];
    if (name === null) {
      const emptyConfig = path.join(emptyDir, 'empty.gitconfig');
      fs.writeFileSync(emptyConfig, '');
      fs.mkdirSync(path.join(emptyDir, 'gitdir'));
      process.env.GIT_CONFIG_GLOBAL = emptyConfig;
      process.env.GIT_CONFIG_SYSTEM = emptyConfig;
      process.env.GIT_DIR = path.join(emptyDir, 'gitdir');
    } else {
      process.env.GIT_CONFIG_COUNT = '1';
      process.env.GIT_CONFIG_KEY_0 = 'user.name';
      process.env.GIT_CONFIG_VALUE_0 = name;
    }
    await fn();
  } finally {
    GIT_ENV_KEYS.forEach((key, i) => {
      if (saved[i] === undefined) delete process.env[key];
      else process.env[key] = saved[i];
    });
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }
};

const stage = async (data: Buffer) => {
  const res = await request({ method: 'PUT', route: 'stage', body: data });
  if (res.status !== 200) throw new Error(`Staging failed: ${res.body.toString()}`);
  return json<DevFilesStageBody>(res);
};

const expectCode = async (name: string, promise: Promise<Response>, code: string) => {
  const res = await promise;
  const got = errorCode(res);
  check(`${name} → ${code}`, got === code, `got ${got}`);
};

const testPath = (name: string) => `${TEST_DIR}/${name}`;
const testFile = (name: string) => path.join(TEST_DIR_ABS, name);
const readTestFile = (name: string) =>
  fs.existsSync(testFile(name)) ? fs.readFileSync(testFile(name)) : null;

const formatted = (value: unknown, name: string) => formatDevFileJson(value, testFile(name));

type GeneratedScenes = Record<
  string,
  { materials?: { id?: string; params?: Record<string, unknown> }[] } | undefined
>;

/** The generated data's scenes, null while it can't be read (mid-write) */
const readGeneratedScenes = () => {
  try {
    return (JSON.parse(fs.readFileSync(GENERATED_FILES[0], 'utf-8')) as { scenes: GeneratedScenes })
      .scenes;
  } catch {
    return null;
  }
};

/** The colour the gather gave the save entry material in a scene (undefined: not gathered) */
const gatheredColor = (sceneId: string) =>
  readGeneratedScenes()?.[sceneId]?.materials?.find((mat) => mat.id === SAVE_MAT_ID)?.params?.color;

const waitUntil = async (isDone: () => boolean, timeoutMs = GATHER_TIMEOUT_MS) => {
  const end = Date.now() + timeoutMs;
  while (!isDone()) {
    if (Date.now() > end) return false;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return true;
};

const findLanAddress = () => {
  for (const infos of Object.values(os.networkInterfaces())) {
    const info = infos?.find((entry) => entry.family === 'IPv4' && !entry.internal);
    if (info) return info.address;
  }
  return null;
};

const startOwnServer = async () => {
  process.env.AEK_DEV_FILES_FAULTS = 'true';
  process.env.AEK_DEV_FILES_BACKUPS = '0';
  process.env.AEK_DEV_LOCAL_SETTINGS = OWN_SETTINGS_FILE;
  process.env.VITE_APP_ENV ??= 'development';
  delete process.env.AEK_DEV_FILES;
  delete process.env.AEK_DEV_FILES_LAN;
  delete process.env.AEK_DEV_HTTPS;
  const { createServer } = await import('vite');
  const server = await createServer({
    configFile: path.join(ROOT, 'vite.config.ts'),
    server: { port: 8091, host: true },
    logLevel: 'warn',
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === 'string') throw new Error('The server has no port');
  return { server, url: `http://localhost:${address.port}` };
};

/** `isOwnServer`: the forced rename failures and the switched git names (`withGitUser`) */
const run = async (isOwnServer: boolean) => {
  const html = await request({ method: 'GET', route: '/', isRaw: true });
  const match = new RegExp(`<meta name="${DEV_FILES_TOKEN_META}" content="([0-9a-f]+)"`).exec(
    html.body.toString('utf-8')
  );
  check('index.html has the token', !!match);
  const realToken = match?.[1] ?? '';

  // status needs no token
  const status = await readStatus();
  check('status: enabled and writable from localhost', status.enabled && status.canWrite);
  check(
    'status: the backups kept and their folder, the author',
    Number.isInteger(status.backupsKept) &&
      status.backupDir === '.cache/dev-files/backup/' &&
      (status.author === null || typeof status.author === 'string') &&
      (!isOwnServer || status.backupsKept === 0),
    JSON.stringify([status.backupsKept, status.backupDir, status.author])
  );
  token = realToken;

  // A JSON and a PNG batch lands
  const value = { name: 'selfCheck', list: [1, 2, 3], nested: { isOn: true } };
  const staged = await stage(PNG);
  check('stage returns the hash', staged.sha256 === sha256(PNG) && staged.bytes === PNG.length);
  let res = await commit([
    { path: testPath('a.json'), json: value },
    { path: testPath('sub/b.png'), stageId: staged.stageId },
  ]);
  const landed = res.status === 200 ? json<DevFilesCommitBody>(res) : null;
  check(
    'a JSON and a PNG batch lands (created)',
    !!landed && landed.results.every((result) => result.status === 'created'),
    errorCode(res)
  );
  const expectedJson = await formatted(value, 'a.json');
  check('the JSON is Prettier-formatted', readTestFile('a.json')?.toString() === expectedJson);
  check('the PNG is written as sent', !!readTestFile('sub/b.png')?.equals(PNG));
  const aHash = sha256(expectedJson);

  res = await request({
    method: 'GET',
    route: `read?path=${encodeURIComponent(testPath('a.json'))}`,
  });
  check(
    'read returns the bytes and their hash',
    res.body.toString() === expectedJson && res.headers[DEV_FILES_HASH_HEADER] === aHash
  );

  res = await commit([{ path: testPath('a.json'), json: value, expectedHash: aHash }]);
  check(
    'an unchanged write reports unchanged',
    res.status === 200 && json<DevFilesCommitBody>(res).results[0].status === 'unchanged',
    errorCode(res)
  );

  // Refusals
  const write = [{ path: testPath('c.json'), json: {} }];
  await expectCode('no token', commit(write, { [DEV_FILES_TOKEN_HEADER]: '' }), 'BAD_TOKEN');
  await expectCode(
    'a foreign Origin',
    commit(write, { Origin: 'http://evil.example' }),
    'BAD_ORIGIN'
  );
  await expectCode(
    'a foreign Host',
    commit(write, { Host: `evil.example:${baseUrl.port}` }),
    'BAD_HOST'
  );
  await expectCode(
    'a DNS name starting "127."',
    commit(write, { Host: `127.evil.example:${baseUrl.port}` }),
    'BAD_HOST'
  );
  await expectCode(
    'a request through a tunnel (X-Forwarded-For)',
    commit(write, { 'X-Forwarded-For': '203.0.113.7' }),
    'NOT_LOCAL'
  );
  const lanAddress = findLanAddress();
  if (lanAddress) {
    await expectCode(
      `a LAN address (${lanAddress}) without AEK_DEV_FILES_LAN`,
      request({
        method: 'POST',
        route: 'commit',
        address: lanAddress,
        headers: { Host: `${lanAddress}:${baseUrl.port}` },
        body: JSON.stringify({ writes: write }),
      }),
      'NOT_LOCAL'
    );
  } else {
    out('- skipped the LAN case: this machine has no non-loopback IPv4 address');
  }
  await expectCode(
    '"../"',
    commit([{ path: 'src/app/../_engine/x.json', json: {} }]),
    'FORBIDDEN_PATH'
  );
  fs.mkdirSync(TEST_DIR_ABS, { recursive: true });
  fs.symlinkSync(OUTSIDE_DIR, testFile('out'), 'dir');
  await expectCode(
    'a symlink out of a root',
    commit([{ path: testPath('out/x.json'), json: {} }]),
    'FORBIDDEN_PATH'
  );
  check('nothing was written through the symlink', fs.readdirSync(OUTSIDE_DIR).length === 0);
  await expectCode('a .ts file', commit([{ path: testPath('x.ts'), json: {} }]), 'FORBIDDEN_PATH');
  const script = await stage(Buffer.from("require('fs');"));
  await expectCode(
    "a staged .png that isn't a PNG",
    commit([{ path: testPath('x.png'), stageId: script.stageId }]),
    'INVALID_IMAGE'
  );
  await expectCode(
    'a package.json (Prettier would load its "prettier" config)',
    commit([{ path: testPath('package.json'), json: { prettier: './x.png' } }]),
    'FORBIDDEN_PATH'
  );
  await expectCode(
    'src/_engine/',
    commit([{ path: 'src/_engine/x.json', json: {} }]),
    'FORBIDDEN_PATH'
  );
  await expectCode(
    'aek-assets',
    commit([{ path: 'src/public/aek-assets/x.json', json: {} }]),
    'FORBIDDEN_PATH'
  );
  await expectCode(
    'too large (32 MB + 1)',
    request({ method: 'PUT', route: 'stage', body: Buffer.alloc(32 * 1024 * 1024 + 1) }),
    'TOO_LARGE'
  );
  await expectCode(
    'an invalid *.material.json',
    commit([{ path: testPath('bad.material.json'), json: { id: 5, type: 'NOPE' } }]),
    'INVALID_SCHEMA'
  );
  await expectCode(
    'a stale expectedHash',
    commit([{ path: testPath('a.json'), json: { changed: true }, expectedHash: '0'.repeat(64) }]),
    'CONFLICT'
  );
  await expectCode(
    'expectedHash null on an existing file',
    commit([{ path: testPath('a.json'), json: { changed: true }, expectedHash: null }]),
    'CONFLICT'
  );
  await expectCode(
    'an unknown stageId',
    commit([{ path: testPath('x.png'), stageId: 'f'.repeat(32) }]),
    'STAGE_EXPIRED'
  );
  await expectCode(
    'an unknown route (not NOT_FOUND, which reads as a missing file)',
    request({ method: 'GET', route: 'nope' }),
    'BAD_REQUEST'
  );
  await expectCode(
    'a body that is not JSON',
    request({ method: 'POST', route: 'commit', body: '{ nope' }),
    'INVALID_JSON'
  );

  // A batch whose last write fails leaves every file as it was
  const aBefore = readTestFile('a.json');
  const bBefore = readTestFile('sub/b.png');
  await expectCode(
    'a batch whose last write is invalid',
    commit([
      { path: testPath('a.json'), json: { changed: true } },
      { path: testPath('c.json'), json: {} },
      { path: testPath('bad.material.json'), json: { id: 5, type: 'NOPE' } },
    ]),
    'INVALID_SCHEMA'
  );
  const isAsBefore = () =>
    !!aBefore?.equals(readTestFile('a.json') ?? Buffer.alloc(0)) &&
    !!bBefore?.equals(readTestFile('sub/b.png') ?? Buffer.alloc(0)) &&
    !readTestFile('c.json') &&
    !readTestFile('new/d.json') &&
    !fs.existsSync(testFile('new'));
  const listTemps = () =>
    fs
      .readdirSync(TEST_DIR_ABS, { recursive: true, encoding: 'utf-8' })
      .filter((file) => file.endsWith('.aek-tmp'));
  check('… and every file is as it was', isAsBefore());

  if (isOwnServer) {
    for (const failAt of [0, 2]) {
      const staged2 = await stage(PNG_2);
      await expectCode(
        `a batch whose rename ${failAt} fails (backups kept: ${status.backupsKept})`,
        commit(
          [
            { path: testPath('a.json'), json: { changed: true } },
            { path: testPath('sub/b.png'), stageId: staged2.stageId },
            { path: testPath('new/d.json'), json: { isNew: true } },
          ],
          { 'x-aek-dev-fault': `rename:${failAt}` }
        ),
        'WRITE_FAILED'
      );
      check(
        `… and every file is as it was, no temporary file or new folder left`,
        isAsBefore() && !listTemps().length
      );
    }
  } else {
    out('- skipped the forced rename failures: they need AEK_DEV_FILES_FAULTS=true');
  }

  // An expectedHash that matches lands, and keeps its backup per AEK_DEV_FILES_BACKUPS
  const backupDir = path.join(ROOT, ...status.backupDir.split('/'));
  const listBackups = () => (fs.existsSync(backupDir) ? fs.readdirSync(backupDir) : []);
  const backupsBefore = new Set(listBackups());
  res = await commit([{ path: testPath('a.json'), json: { changed: true }, expectedHash: aHash }]);
  check(
    'a matching expectedHash updates',
    res.status === 200 && json<DevFilesCommitBody>(res).results[0].status === 'updated',
    errorCode(res)
  );
  const newBackups = listBackups().filter((dir) => !backupsBefore.has(dir));
  if (status.backupsKept === 0) {
    check('… and with 0 backups kept leaves none', !newBackups.length, newBackups.join());
  } else {
    check(
      `… and with ${status.backupsKept} backups kept, its backup holds the file`,
      newBackups.some((dir) => fs.existsSync(path.join(backupDir, dir, TEST_DIR, 'a.json')))
    );
  }

  await runListChecks();
  await runTemplateAndLayoutChecks();
  await runFontChecks();
  await runDryRunChecks();
  await runSaveDataChecks(isOwnServer);
  await runOpenInEditorGuardChecks();
  await runSettingsChecks(isOwnServer);
  await runOpenChecks(isOwnServer);

  // /@fs/ outside the repo: a file that exists on Linux, WSL2 and macOS (macOS has no
  // /etc/hostname, and a missing file gets Vite's SPA fallback, a 200, not the 403)
  res = await request({ method: 'GET', route: '/@fs/etc/hosts', isRaw: true });
  check('/@fs/ outside the repo is refused', res.status === 403, `HTTP ${res.status}`);
  res = await request({ method: 'GET', route: `/@fs${ROOT}/package.json`, isRaw: true });
  check('/@fs/ inside the repo is served', res.status === 200, `HTTP ${res.status}`);
};

/**
 * p841 D4: Vite's `/__open-in-editor` only from this machine, answered by the plugin (never Vite's
 * own). No request here names a `file`, so a guard that let one through gets the plugin's
 * BAD_REQUEST, never an editor launch.
 */
const runOpenInEditorGuardChecks = async () => {
  const open = (
    opts: { route?: string; headers?: Record<string, string>; address?: string } = {}
  ) =>
    request({
      method: 'GET',
      route: opts.route ?? '/__open-in-editor',
      isRaw: true,
      headers: opts.headers,
      address: opts.address,
    });
  await expectCode(
    'open in editor: a local request without a file passes the guard',
    open(),
    'BAD_REQUEST'
  );
  await expectCode(
    'open in editor: a foreign Host',
    open({ headers: { Host: `evil.example:${baseUrl.port}` } }),
    'BAD_HOST'
  );
  await expectCode(
    'open in editor: a foreign Origin',
    open({ headers: { Origin: 'http://evil.example' } }),
    'BAD_ORIGIN'
  );
  await expectCode(
    'open in editor: another site’s page (Sec-Fetch-Site: cross-site)',
    open({ headers: { 'Sec-Fetch-Site': 'cross-site' } }),
    'BAD_ORIGIN'
  );
  await expectCode(
    'open in editor: a request through a tunnel (X-Forwarded-For)',
    open({ headers: { 'X-Forwarded-For': '203.0.113.7' } }),
    'NOT_LOCAL'
  );
  const lanAddress = findLanAddress();
  if (!lanAddress) {
    out('- skipped the open in editor LAN cases: this machine has no non-loopback IPv4 address');
    return;
  }
  // The route as connect also matches it: without case, and in an absolute-form target
  for (const route of [
    '/__open-in-editor',
    '/__OPEN-IN-EDITOR',
    `http://${lanAddress}:${baseUrl.port}/__open-in-editor`,
  ]) {
    await expectCode(
      `open in editor: a LAN address (${lanAddress}), ${route}`,
      open({ route, address: lanAddress, headers: { Host: `${lanAddress}:${baseUrl.port}` } }),
      'NOT_LOCAL'
    );
  }
};

/**
 * p841 D1: `GET` / `PUT settings`. Against a running `yarn dev` only reads and refusals (nothing
 * reaches the developer's file); its own server's file is `OWN_SETTINGS_FILE`.
 */
const runSettingsChecks = async (isOwnServer: boolean) => {
  const settings = (method: 'GET' | 'PUT', body?: unknown, headers: Record<string, string> = {}) =>
    request({
      method,
      route: 'settings',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  let res = await settings('GET');
  check(
    'settings: GET answers the editor setting',
    res.status === 200 && typeof json<DevFilesSettingsBody>(res).settings.editor.mode === 'string',
    errorCode(res)
  );
  await expectCode(
    'settings: no token',
    settings('GET', undefined, { [DEV_FILES_TOKEN_HEADER]: '' }),
    'BAD_TOKEN'
  );
  await expectCode(
    'settings: a request through a tunnel',
    settings('GET', undefined, { 'X-Forwarded-For': '203.0.113.7' }),
    'NOT_LOCAL'
  );
  await expectCode(
    'settings: an unknown mode',
    settings('PUT', { editor: { mode: 'TELEPATHY' } }),
    'INVALID_SCHEMA'
  );
  await expectCode(
    'settings: a javascript: URL template',
    settings('PUT', { editor: { urlTemplate: 'javascript:alert(1)' } }),
    'INVALID_SCHEMA'
  );
  if (!isOwnServer) {
    out('- skipped the settings writes: they would change your aekasha.local.json');
    return;
  }

  const fresh = json<DevFilesSettingsBody>(res);
  check(
    'settings: no file reads as the defaults',
    !fresh.exists && fresh.warning === null && fresh.settings.editor.mode === 'AUTO'
  );
  res = await settings('PUT', { editor: { mode: 'URL', preset: 'vscode-wsl' } });
  const written = fs.existsSync(OWN_SETTINGS_FILE)
    ? (JSON.parse(fs.readFileSync(OWN_SETTINGS_FILE, 'utf-8')) as Record<string, unknown>)
    : null;
  check(
    'settings: PUT writes the file with its $schema',
    res.status === 200 &&
      json<DevFilesSettingsBody>(res).settings.editor.mode === 'URL' &&
      written?.$schema === './.schemas/localSettings.schema.json' &&
      JSON.stringify(written.editor) === '{"mode":"URL","preset":"vscode-wsl"}',
    `${errorCode(res)} ${JSON.stringify(written)}`
  );
  check(
    'settings: a valid file, no warning in the status',
    (await readStatus()).settingsWarning === null
  );

  fs.writeFileSync(OWN_SETTINGS_FILE, '{ "editor": ');
  const status = await readStatus();
  check(
    'settings: a broken file is a warning in the status',
    !!status.settingsWarning?.includes("isn't JSON"),
    String(status.settingsWarning)
  );
  await expectCode(
    'settings: a broken file isn’t written over',
    settings('PUT', { editor: { mode: 'URL' } }),
    'INVALID_JSON'
  );
  check(
    'settings: the broken file is as it was',
    fs.readFileSync(OWN_SETTINGS_FILE, 'utf-8') === '{ "editor": '
  );
};

/**
 * p841 D3, D4: `POST open` and Vite's `/__open-in-editor` through it. Against a running `yarn dev`
 * only refusals (an open would start your editor). Its own server's settings file (after
 * `runSettingsChecks`) gets a fake URL scheme and `node -e ""` as the command, written directly
 * (`PUT settings` never sets a command), so nothing opens.
 */
const runOpenChecks = async (isOwnServer: boolean) => {
  const open = (body: unknown, headers: Record<string, string> = {}) =>
    request({
      method: 'POST',
      route: 'open',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  await expectCode(
    'open: no token',
    open({ path: 'src/CONFIG.ts' }, { [DEV_FILES_TOKEN_HEADER]: '' }),
    'BAD_TOKEN'
  );
  await expectCode(
    'open: a request through a tunnel',
    open({ path: 'src/CONFIG.ts' }, { 'X-Forwarded-For': '203.0.113.7' }),
    'NOT_LOCAL'
  );
  await expectCode(
    'open: node_modules',
    open({ path: 'node_modules/vite/package.json' }),
    'FORBIDDEN_PATH'
  );
  await expectCode('open: ".."', open({ path: 'src/../.env' }), 'FORBIDDEN_PATH');
  await expectCode(
    'open: a file outside the roots',
    open({ path: 'dist/index.html' }),
    'FORBIDDEN_PATH'
  );
  await expectCode('open: a missing file', open({ path: 'src/__aekNoSuchFile__.ts' }), 'NOT_FOUND');
  await expectCode('open: line 0', open({ path: 'src/CONFIG.ts', line: 0 }), 'BAD_REQUEST');
  await expectCode(
    'open in editor: an absolute path outside the repo',
    request({
      method: 'GET',
      route: `/__open-in-editor?file=${encodeURIComponent('/etc/hosts:1')}`,
      isRaw: true,
    }),
    'FORBIDDEN_PATH'
  );
  if (!isOwnServer) {
    out('- skipped the opens: they would start your editor');
    return;
  }

  const status = await readStatus();
  check(
    'open: the status has the repo root and the editor',
    status.repoRoot === ROOT && !!status.editor?.mode,
    JSON.stringify([status.repoRoot, status.editor])
  );
  fs.writeFileSync(
    OWN_SETTINGS_FILE,
    JSON.stringify({
      editor: {
        mode: 'URL',
        urlTemplate: 'aek-self-check://{relPath}:{line}:{column}',
        command: `"${process.execPath}" -e ""`,
      },
    })
  );
  let res = await open({ path: 'src/CONFIG.ts', search: 'export' });
  const body = res.status === 200 ? json<DevFilesOpenBody>(res) : null;
  const line =
    fs
      .readFileSync(path.join(ROOT, 'src/CONFIG.ts'), 'utf-8')
      .split('\n')
      .findIndex((text) => text.includes('export')) + 1;
  check(
    'open: the URL mode answers the URL, at the search’s line',
    !!body &&
      'url' in body &&
      body.url.startsWith(`aek-self-check://src/CONFIG.ts:${line}:`) &&
      body.searchFound === true,
    `${errorCode(res)} ${JSON.stringify(body)}`
  );
  res = await request({
    method: 'GET',
    route: `/__open-in-editor?file=${encodeURIComponent(`${ROOT}/src/CONFIG.ts:3:1`)}`,
    isRaw: true,
  });
  check(
    'open in editor: Vite’s route launches the command on the server, in the URL mode too',
    res.status === 200,
    `HTTP ${res.status} ${res.body.toString().slice(0, 120)}`
  );
  fs.writeFileSync(
    OWN_SETTINGS_FILE,
    JSON.stringify({
      editor: { mode: 'SERVER', command: `"${process.execPath}" -e "process.exit(4)"` },
    })
  );
  await expectCode('open: a failing command', open({ path: 'src/CONFIG.ts' }), 'LAUNCH_FAILED');
  fs.writeFileSync(OWN_SETTINGS_FILE, JSON.stringify({ editor: { mode: 'OFF' } }));
  await expectCode('open: the OFF setting', open({ path: 'src/CONFIG.ts' }), 'NO_EDITOR');
};

/** p355 Phase 1: a dry run checks everything, writes nothing, and its hashes confirm the commit */
const runDryRunChecks = async () => {
  const aBefore = readTestFile('a.json') ?? Buffer.alloc(0);
  const staged = await stage(PNG);
  const writes = [
    { path: testPath('a.json'), json: { changed: 'again' } },
    { path: testPath('dry.json'), json: { isNew: true } },
    { path: testPath('sub/b.png'), stageId: staged.stageId },
  ];
  let res = await commit(writes, {}, true);
  const dry = res.status === 200 ? json<DevFilesCommitBody>(res) : null;
  check(
    'a dry run reports what the commit would do',
    dry?.results.map((result) => result.status).join() === 'updated,created,unchanged',
    errorCode(res)
  );
  const hashesAfter = [
    sha256(await formatted(writes[0].json, 'a.json')),
    sha256(await formatted(writes[1].json, 'dry.json')),
    sha256(PNG),
  ];
  check(
    "… with each file's hash before and after it",
    dry?.results.map((result) => result.previousHash).join() ===
      [sha256(aBefore), null, sha256(PNG)].join() &&
      dry.results.map((result) => result.sha256).join() === hashesAfter.join()
  );
  check(
    '… and writes nothing',
    aBefore.equals(readTestFile('a.json') ?? Buffer.alloc(0)) && !readTestFile('dry.json')
  );
  res = await commit(
    writes.map((write, i) => ({ ...write, expectedHash: dry?.results[i].previousHash }))
  );
  check(
    'the commit it confirms lands with its hashes (the staged file kept)',
    res.status === 200 &&
      json<DevFilesCommitBody>(res)
        .results.map((result) => result.sha256)
        .join() === hashesAfter.join(),
    errorCode(res)
  );
  await expectCode(
    'a dry run with a stale expectedHash',
    commit([{ ...writes[0], expectedHash: '0'.repeat(64) }], {}, true),
    'CONFLICT'
  );
};

/** p842 D5: `GET list`, over the batch the run's start wrote (`a.json`, `sub/b.png`) */
const runListChecks = async () => {
  const list = (dir: string, ext = '', headers: Record<string, string> = {}) =>
    request({
      method: 'GET',
      route: `list?dir=${encodeURIComponent(dir)}${ext ? `&ext=${encodeURIComponent(ext)}` : ''}`,
      headers,
    });
  let res = await list(TEST_DIR);
  let body = res.status === 200 ? json<DevFilesListBody>(res) : null;
  check(
    'list: a folder’s subfolders and files (its symlink out left out)',
    body?.dir === `${TEST_DIR}/` && body.dirs.join() === 'sub' && body.files.join() === 'a.json',
    res.status === 200 ? JSON.stringify(body) : errorCode(res)
  );
  res = await list(testPath('sub'), '.png,.jpg');
  body = res.status === 200 ? json<DevFilesListBody>(res) : null;
  check('list: only ext’s extensions', body?.files.join() === 'b.png', errorCode(res));
  res = await list(TEST_DIR, '.png');
  body = res.status === 200 ? json<DevFilesListBody>(res) : null;
  check('list: … a folder without one lists no file', body?.files.length === 0, errorCode(res));
  res = await list('');
  body = res.status === 200 ? json<DevFilesListBody>(res) : null;
  check(
    "list: '' lists the roots",
    body?.dirs.join() === 'src/app,src/toolkit,src/public',
    errorCode(res)
  );
  res = await list('src/public');
  body = res.status === 200 ? json<DevFilesListBody>(res) : null;
  check(
    'list: the denied roots are left out of src/public',
    !!body && !body.dirs.some((dir) => ['aek-assets', 'draco', 'basis'].includes(dir)),
    errorCode(res)
  );
  await expectCode(
    'list: no token',
    list(TEST_DIR, '', { [DEV_FILES_TOKEN_HEADER]: '' }),
    'BAD_TOKEN'
  );
  await expectCode('list: a folder outside the roots', list('src/_engine'), 'FORBIDDEN_PATH');
  await expectCode('list: a denied root', list('src/public/aek-assets'), 'FORBIDDEN_PATH');
  await expectCode('list: a ".." segment', list(`${TEST_DIR}/../../_engine`), 'FORBIDDEN_PATH');
  await expectCode('list: a missing folder', list(testPath('none')), 'NOT_FOUND');
  await expectCode('list: a bad ext', list(TEST_DIR, 'png'), 'BAD_REQUEST');
  await expectCode(
    'list: through a tunnel (X-Forwarded-For)',
    list(TEST_DIR, '', { 'X-Forwarded-For': '203.0.113.7' }),
    'NOT_LOCAL'
  );
};

/** p842 D6, D7: a template write, its refusals, and a created file outside the layout */
const runTemplateAndLayoutChecks = async () => {
  const tslPath = testPath('selfCheckGlow.tsl.ts');
  const write = { path: tslPath, template: 'postFx', vars: { TemplateId: 'selfCheckGlow' } };
  let res = await commit([write], {}, true);
  const dry = res.status === 200 ? json<DevFilesCommitBody>(res) : null;
  check(
    'a template write’s dry run: created, nothing written',
    dry?.results[0].status === 'created' && !readTestFile('selfCheckGlow.tsl.ts'),
    errorCode(res)
  );
  res = await commit([{ ...write, expectedHash: null }]);
  const text = readTestFile('selfCheckGlow.tsl.ts')?.toString() ?? '';
  check(
    'a template write lands, its placeholder replaced',
    res.status === 200 &&
      text.includes('The PostFX pass selfCheckGlow') &&
      !text.includes('TemplateId') &&
      sha256(text) === dry?.results[0].sha256,
    errorCode(res)
  );
  await expectCode(
    'a template var that isn’t an identifier',
    commit([{ ...write, path: testPath('other.tsl.ts'), vars: { TemplateId: 'a b' } }]),
    'BAD_REQUEST'
  );
  await expectCode(
    'an unknown template',
    commit([{ ...write, path: testPath('other.tsl.ts'), template: 'nope' }]),
    'BAD_REQUEST'
  );
  await expectCode(
    'a .ts write without a template',
    commit([{ path: testPath('other.tsl.ts'), json: {} }]),
    'FORBIDDEN_PATH'
  );
  const unruledDir = 'src/app/__devFilesSelfCheckNoRule__';
  await expectCode(
    'a file created where no layout rule covers it',
    commit([{ path: `${unruledDir}/a.json`, json: {} }]),
    'LAYOUT'
  );
  check('… and nothing was written', !fs.existsSync(path.join(ROOT, ...unruledDir.split('/'))));
};

/** p843 D4: a font JSON's font file, checked as `yarn importFont` checks it (dry runs only) */
const runFontChecks = async () => {
  const fontJson = testPath('selfCheckFont.font.json');
  const plexSans = '../../../toolkit/fonts/plexSans/IBMPlexSans-Medium.woff';
  const res = await commit([{ path: fontJson, json: { fileName: plexSans } }], {}, true);
  check(
    'a font JSON over a font the encoder reads: its dry run takes it',
    res.status === 200 && json<DevFilesCommitBody>(res).results[0].status === 'created',
    errorCode(res)
  );
  await expectCode(
    'a font JSON whose font file is missing',
    commit([{ path: fontJson, json: { fileName: './missing.ttf' } }], {}, true),
    'INVALID_SCHEMA'
  );
  await expectCode(
    'a font JSON whose fallback glyph the font lacks',
    commit([{ path: fontJson, json: { fileName: plexSans, fallbackGlyph: '\uE000' } }], {}, true),
    'INVALID_SCHEMA'
  );
};

/** Phase 3: save entries (`saveData` writes); p355: their author */
const runSaveDataChecks = async (isOwnServer: boolean) => {
  const matPath = testPath('saveData.material.json');
  const readEntries = () =>
    (
      JSON.parse(readTestFile('saveData.material.json')?.toString() ?? '{}') as {
        __saveData?: Record<string, { __meta?: Record<string, unknown>; params?: unknown }[]>;
      }
    ).__saveData?.[SAVE_SCENE_IDS[0]] ?? [];
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8')) as Record<
    string,
    { version: string }
  >;
  const isStamped = (meta?: Record<string, unknown>) =>
    meta?.engineVersion === pkg.engine_metadata.version &&
    meta?.toolkitVersion === pkg.toolkit_metadata.version &&
    meta?.appVersion === pkg.app_metadata.version &&
    typeof meta?.date === 'number';
  const RED = '#ff0000';
  const GREEN = '#00ff00';
  const BLUE = '#0000ff';

  // Written directly: the dev files never write code
  fs.mkdirSync(TEST_DIR_ABS, { recursive: true });
  fs.writeFileSync(
    testFile(SAVE_SCENE_FILE_NAME),
    "// The dev files self-check's scenes (devTools/devFiles/selfCheck.ts): never loaded\nexport const scene = async () => {};\n"
  );
  let res = await commit([
    { path: matPath, json: { id: SAVE_MAT_ID, type: 'PHONG', params: { color: RED } } },
    ...SAVE_SCENE_IDS.map((id) => ({
      path: testPath(`${id}.scene.json`),
      json: { id, sceneFile: SAVE_SCENE_FILE, isDebugScene: true, materials: [SAVE_MAT_ID] },
    })),
  ]);
  check('save entries: a material and two scenes land', res.status === 200, errorCode(res));

  /** A save entry write for the first scene (the default history size is the config's) */
  const saveWrite = (entry: Record<string, unknown>, historySize: unknown = 20) => ({
    path: matPath,
    saveData: { sceneId: SAVE_SCENE_IDS[0], entry, historySize },
  });
  const colors = () => readEntries().map((saved) => (saved.params as { color?: string })?.color);

  res = await commit([saveWrite({ params: { color: GREEN } })]);
  check(
    'a save entry updates the file',
    res.status === 200 && json<DevFilesCommitBody>(res).results[0].status === 'updated',
    errorCode(res)
  );
  let entries = readEntries();
  check(
    '… with one entry, stamped with the three versions and the date',
    entries.length === 1 && isStamped(entries[0].__meta)
  );
  const { author } = await readStatus();
  check(
    `… and git's user.name as its author (${author ?? 'none'})`,
    entries[0].__meta?.author === (author ?? undefined),
    String(entries[0].__meta?.author)
  );
  check(
    'the gatherer applies it in its scene',
    await waitUntil(() => gatheredColor(SAVE_SCENE_IDS[0]) === GREEN),
    `got ${String(gatheredColor(SAVE_SCENE_IDS[0]))}`
  );
  check('… and not in the other one', gatheredColor(SAVE_SCENE_IDS[1]) === RED);

  // The server's versions win over the entry's own
  res = await commit([saveWrite({ __meta: { engineVersion: '0.0.0' }, params: { color: BLUE } })]);
  check('a second save entry updates the file', res.status === 200, errorCode(res));
  entries = readEntries();
  check(
    '… puts its entry first, stamped, and keeps the first one after it',
    entries.length === 2 && isStamped(entries[0].__meta) && colors().join() === [BLUE, GREEN].join()
  );
  check(
    'the gatherer applies the new entry',
    await waitUntil(() => gatheredColor(SAVE_SCENE_IDS[0]) === BLUE),
    `got ${String(gatheredColor(SAVE_SCENE_IDS[0]))}`
  );
  check('… and the other scene keeps the asset', gatheredColor(SAVE_SCENE_IDS[1]) === RED);

  res = await commit([saveWrite({ params: { color: BLUE } })]);
  check(
    'an entry equal to the latest one reports unchanged',
    res.status === 200 &&
      json<DevFilesCommitBody>(res).results[0].status === 'unchanged' &&
      readEntries().length === 2,
    errorCode(res)
  );

  // The history size
  const WHITE = '#ffffff';
  const BLACK = '#000000';
  res = await commit([saveWrite({ params: { color: WHITE } }, 2)]);
  check(
    'history size 2 keeps the new entry and the latest older one',
    res.status === 200 && colors().join() === [WHITE, BLUE].join(),
    `${errorCode(res)}, ${colors().join()}`
  );
  res = await commit([saveWrite({ params: { color: WHITE } }, 1)]);
  check(
    'an entry equal to the latest one under a smaller history size only trims',
    res.status === 200 &&
      json<DevFilesCommitBody>(res).results[0].status === 'updated' &&
      colors().join() === WHITE,
    `${errorCode(res)}, ${colors().join()}`
  );
  res = await commit([saveWrite({ params: { color: BLACK } }, -1)]);
  check(
    'history size -1 keeps every entry',
    res.status === 200 && colors().join() === [BLACK, WHITE].join(),
    `${errorCode(res)}, ${colors().join()}`
  );
  await expectCode(
    'history size 0 (saving off)',
    commit([saveWrite({ params: { color: GREEN } }, 0)]),
    'SAVE_DATA_DISABLED'
  );
  await expectCode(
    'no history size',
    commit([
      {
        path: matPath,
        saveData: { sceneId: SAVE_SCENE_IDS[0], entry: { params: { color: GREEN } } },
      },
    ]),
    'BAD_REQUEST'
  );
  await expectCode(
    'history size 1.5',
    commit([saveWrite({ params: { color: GREEN } }, 1.5)]),
    'BAD_REQUEST'
  );
  check(
    '… and the refused ones left the file as it was',
    colors().join() === [BLACK, WHITE].join()
  );

  // The author: the server's stamp wins over the entry's own, and none removes it
  if (isOwnServer) {
    const withAuthor = (color: string) =>
      saveWrite({ __meta: { author: 'Someone Else' }, params: { color } });
    await withGitUser('Self Check', async () => {
      res = await commit([withAuthor(GREEN)]);
      check(
        "git's user.name replaces the entry's own author",
        res.status === 200 && readEntries()[0].__meta?.author === 'Self Check',
        `${errorCode(res)}, ${String(readEntries()[0].__meta?.author)}`
      );
      check('… and status names it', (await readStatus()).author === 'Self Check');
    });
    await withGitUser(null, async () => {
      res = await commit([withAuthor(RED)]);
      check(
        "without a user.name the entry's own author is removed",
        res.status === 200 && !('author' in (readEntries()[0].__meta ?? { author: 'no __meta' })),
        errorCode(res)
      );
      check('… and status has none', (await readStatus()).author === null);
    });
  } else {
    out("- skipped the switched git names: they need the self-check's own server");
  }

  // p355 Phase 4: one write with an entry for each scene
  const PURPLE = '#800080';
  const ORANGE = '#ffa500';
  res = await commit([
    {
      path: matPath,
      saveData: [
        { sceneId: SAVE_SCENE_IDS[0], entry: { params: { color: PURPLE } }, historySize: 20 },
        { sceneId: SAVE_SCENE_IDS[1], entry: { params: { color: ORANGE } }, historySize: 20 },
      ],
    },
  ]);
  check(
    'a write with both scenes’ entries updates the file',
    res.status === 200 && json<DevFilesCommitBody>(res).results[0].status === 'updated',
    errorCode(res)
  );
  check(
    '… and the gatherer applies each in its scene',
    await waitUntil(
      () =>
        gatheredColor(SAVE_SCENE_IDS[0]) === PURPLE && gatheredColor(SAVE_SCENE_IDS[1]) === ORANGE
    ),
    `got ${String(gatheredColor(SAVE_SCENE_IDS[0]))}, ${String(gatheredColor(SAVE_SCENE_IDS[1]))}`
  );
  await expectCode(
    'a write with two entries for one scene',
    commit([
      {
        path: matPath,
        saveData: [
          { sceneId: SAVE_SCENE_IDS[0], entry: { params: { color: RED } }, historySize: 20 },
          { sceneId: SAVE_SCENE_IDS[0], entry: { params: { color: GREEN } }, historySize: 20 },
        ],
      },
    ]),
    'BAD_REQUEST'
  );

  const entry = { params: { color: GREEN } };
  const saveData = { sceneId: 'x', entry, historySize: 20 };
  await expectCode(
    'a save entry for a missing file',
    commit([{ path: testPath('none.material.json'), saveData }]),
    'NOT_FOUND'
  );
  await expectCode(
    'a save entry for a plain JSON',
    commit([{ path: testPath('a.json'), saveData }]),
    'BAD_REQUEST'
  );
  await expectCode(
    'a save entry for a texture atlas (no __saveData)',
    commit([{ path: testPath('x.textureAtlas.json'), saveData }]),
    'BAD_REQUEST'
  );
  // p355 §2.6: an inline asset moved into a file of its own, with its scene's entry
  const movedPath = testPath('moved.material.json');
  const movedWrite = {
    path: movedPath,
    expectedHash: null,
    json: { id: 'aekSelfCheckMovedMat', type: 'PHONG', params: { color: RED } },
    saveData: { sceneId: SAVE_SCENE_IDS[0], entry: { params: { color: BLUE } }, historySize: 20 },
  };
  res = await commit([movedWrite]);
  const moved = JSON.parse(readTestFile('moved.material.json')?.toString() ?? '{}') as {
    params?: { color?: string };
    __saveData?: Record<string, { __meta?: Record<string, unknown>; params?: unknown }[]>;
  };
  const movedEntry = moved.__saveData?.[SAVE_SCENE_IDS[0]]?.[0];
  check(
    'json and a save entry in one write create the file',
    res.status === 200 && json<DevFilesCommitBody>(res).results[0].status === 'created',
    errorCode(res)
  );
  check(
    '… with the json and the entry, stamped',
    moved.params?.color === RED &&
      (movedEntry?.params as { color?: string } | undefined)?.color === BLUE &&
      isStamped(movedEntry?.__meta)
  );
  await expectCode(
    '… and again with expectedHash null (the file exists now)',
    commit([movedWrite]),
    'CONFLICT'
  );
  await expectCode(
    'a save entry with json and a stageId',
    commit([{ ...movedWrite, stageId: 'x' }]),
    'BAD_REQUEST'
  );
  await expectCode(
    'an invalid save entry',
    commit([{ path: matPath, saveData: { ...saveData, entry: { params: 5 } } }]),
    'INVALID_SCHEMA'
  );
  await expectCode(
    'a save entry with a stale expectedHash',
    commit([{ path: matPath, saveData, expectedHash: '0'.repeat(64) }]),
    'CONFLICT'
  );
};

/** Removes the test folder; when the gather put the save entry scenes into the generated data,
 * waits for the one that drops them (the server must still run), else restores the snapshot */
const cleanUp = async (generatedBefore: Buffer[], closeServer: () => Promise<void>) => {
  fs.rmSync(TEST_DIR_ABS, { recursive: true, force: true });
  fs.rmSync(OUTSIDE_DIR, { recursive: true, force: true });
  const hasTestScenes = () => SAVE_SCENE_IDS.some((id) => !!readGeneratedScenes()?.[id]);
  const isClean = !hasTestScenes() || (await waitUntil(() => !hasTestScenes()));
  await closeServer();
  if (isClean) return;
  GENERATED_FILES.forEach((file, i) => fs.writeFileSync(file, generatedBefore[i]));
  out('- the gather kept the test scenes: restored src/generated/ as it was');
};

const main = async () => {
  const urlIndex = process.argv.indexOf('--url');
  const own = urlIndex === -1 ? await startOwnServer() : null;
  baseUrl = new URL(own ? own.url : process.argv[urlIndex + 1]);
  if (baseUrl.hostname === 'localhost') baseUrl.hostname = '127.0.0.1';
  out(`Dev files self-check against ${baseUrl.origin} (watch: ${PROGRESS_LOG_WATCH})`);
  const generatedBefore = GENERATED_FILES.map((file) => fs.readFileSync(file));
  try {
    await run(!!own);
  } catch (err) {
    failures++;
    out(`\x1b[31m✗ The self-check stopped:\x1b[0m ${(err as Error).stack ?? String(err)}`, true);
  } finally {
    await cleanUp(generatedBefore, async () => {
      await own?.server.close();
    });
  }
  out(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
};

void main();
