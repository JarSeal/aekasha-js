import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type {
  DEV_FILES_EDITOR_PRESETS,
  DevFilesEditorSettings,
  DevFilesEditorStatus,
} from '../../src/_engine/debug/DevFilesProtocol';
import type { EditorEnv } from './openInEditor';

// p841 D2, D3: the open policy, `search`, the presets' URLs, AUTO's choice and the launch. Run in
// a temp repo root (`devTools/paths.ts`' ROOT redirected), so no repo file is opened or needed.

const { TMP } = await vi.hoisted(async () => {
  const fsp = await import('node:fs');
  const os = await import('node:os');
  const pathp = await import('node:path');
  return { TMP: fsp.realpathSync(fsp.mkdtempSync(pathp.join(os.tmpdir(), 'aek-p841-open-'))) };
});

vi.mock('../paths', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../paths')>()),
  ROOT: TMP,
}));

const {
  buildEditorUrl,
  EDITOR_PRESETS,
  findSearchPosition,
  getEditorFileArguments,
  launchEditorAsync,
  openInEditorAsync,
  resolveEditor,
} = await import('./openInEditor');
const { parseEditorFileParam, resolveOpenPath } = await import('./paths');
const { DevFilesError } = await import('./http');

const write = (repoPath: string, content = '') => {
  const file = path.join(TMP, repoPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};
write('src/app/scene.json', '{\n  "cameras": [\n    { "appId": "mainCam" }\n  ]\n}\n');
write('src/my folder/a#b&c.ts');
write('readme.md');
write('package.json');
write('notes.txt');
write('.claude/CLAUDE.md');
write('hub/pages/x.md');
write('dist/index.html');
write('node_modules/x/index.js');
write('src/node_modules/y.js');
write('.git/HEAD');
write('.env');
write('src/.env.local');
write('.cache/x.json');
fs.symlinkSync(path.join(TMP, 'node_modules/x/index.js'), path.join(TMP, 'src/inside-link.js'));
// /etc/hosts: on Linux, WSL2 and macOS alike (macOS has no /etc/hostname)
fs.symlinkSync('/etc/hosts', path.join(TMP, 'src/outside-link.txt'));

afterAll(() => fs.rmSync(TMP, { recursive: true, force: true }));

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return null;
  } catch (err) {
    return err instanceof DevFilesError ? err.code : String(err);
  }
};

describe('resolveOpenPath (the open policy)', () => {
  it.each([
    'src/app/scene.json',
    'src/my folder/a#b&c.ts',
    'readme.md',
    'package.json',
    '.claude/CLAUDE.md',
    'hub/pages/x.md',
  ])('opens %s', async (repoPath) => {
    expect((await resolveOpenPath(repoPath)).absPath).toBe(path.join(TMP, repoPath));
  });

  it.each([
    ['a root file of another type', 'notes.txt'],
    ['a folder outside the roots', 'dist/index.html'],
    ['node_modules', 'node_modules/x/index.js'],
    ['node_modules at any depth', 'src/node_modules/y.js'],
    ['.git', '.git/HEAD'],
    ['.env', '.env'],
    ['.env.local', 'src/.env.local'],
    ['.cache', '.cache/x.json'],
    ['".."', 'src/../package.json'],
    ['"."', 'src/./app/scene.json'],
    ['an absolute path', '/etc/hosts'],
    ['a backslash', 'src\\app\\scene.json'],
    ['a symlink into node_modules', 'src/inside-link.js'],
    ['a symlink out of the repo', 'src/outside-link.txt'],
    ['a folder', 'src/app'],
  ])('refuses %s (FORBIDDEN_PATH)', async (_name, repoPath) => {
    expect(await codeOf(resolveOpenPath(repoPath))).toBe('FORBIDDEN_PATH');
  });

  it('answers NOT_FOUND for a missing file and BAD_REQUEST for no string', async () => {
    expect(await codeOf(resolveOpenPath('src/missing.ts'))).toBe('NOT_FOUND');
    expect(await codeOf(resolveOpenPath(42))).toBe('BAD_REQUEST');
  });
});

describe('parseEditorFileParam (Vite’s /__open-in-editor)', () => {
  it.each([
    ['src/app/scene.json:3:7', { path: 'src/app/scene.json', line: 3, column: 7 }],
    ['src/app/scene.json:3', { path: 'src/app/scene.json', line: 3, column: undefined }],
    [`${TMP}/src/app/scene.json:12`, { path: 'src/app/scene.json', line: 12, column: undefined }],
    [
      `file://${TMP}/src/my%20folder/a%23b&c.ts:1:2`,
      { path: 'src/my folder/a#b&c.ts', line: 1, column: 2 },
    ],
  ])('reads %s', (file, expected) => {
    expect(parseEditorFileParam(file)).toEqual(expected);
  });

  it('refuses an absolute path outside the repo', () => {
    expect(() => parseEditorFileParam('/etc/hosts:1')).toThrow(/outside the repo/);
  });
});

describe('findSearchPosition', () => {
  it('finds the first line and column holding the text', () => {
    expect(findSearchPosition('a\nb "appId": "x"\n"appId"', '"appId"')).toEqual({
      line: 2,
      column: 3,
    });
    expect(findSearchPosition('abc', 'abc')).toEqual({ line: 1, column: 1 });
  });

  it('is literal and null when missing', () => {
    expect(findSearchPosition('a.b', '.*')).toBeNull();
  });
});

describe('buildEditorUrl', () => {
  // A space, a "#" and a "&" in the path: each encoded, the "/" kept
  const vars = {
    absPath: '/home/dev/my repo/src/a#b&c.ts',
    relPath: 'src/a#b&c.ts',
    line: 12,
    column: 4,
    wslDistro: 'Ubuntu-24.04',
    repoRoot: '/home/dev/my repo',
  };
  const abs = '/home/dev/my%20repo/src/a%23b%26c.ts';

  it.each<[(typeof DEV_FILES_EDITOR_PRESETS)[number], string | null]>([
    ['vscode', `vscode://file${abs}:12:4`],
    ['vscode-wsl', `vscode://vscode-remote/wsl+Ubuntu-24.04${abs}:12:4`],
    ['vscode-insiders', `vscode-insiders://file${abs}:12:4`],
    ['cursor', `cursor://file${abs}:12:4`],
    ['windsurf', `windsurf://file${abs}:12:4`],
    ['jetbrains', `idea://open?file=${abs}&line=12`],
    ['sublime', `subl://open?url=file://${abs}&line=12`],
    ['webstorm', null],
    ['zed', null],
    ['custom', null],
  ])('%s', (preset, expected) => {
    const template = EDITOR_PRESETS[preset].urlTemplate;
    expect(template && buildEditorUrl(template, vars)).toBe(expected);
  });

  it('fills the other names and leaves an unknown one', () => {
    expect(buildEditorUrl('x://{repoRoot}|{relPath}|{nope}', vars)).toBe(
      'x:///home/dev/my%20repo|src/a%23b%26c.ts|{nope}'
    );
  });

  it('refuses {wslDistro} outside WSL', () => {
    expect(() => buildEditorUrl('x://{wslDistro}', { ...vars, wslDistro: null })).toThrow(
      /isn’t in WSL/
    );
  });
});

describe('resolveEditor', () => {
  const WSL: EditorEnv = { isWsl: true, wslDistro: 'Ubuntu-24.04', launchEditor: null };
  const MAC: EditorEnv = { isWsl: false, wslDistro: null, launchEditor: null };
  const resolve = (settings: Partial<DevFilesEditorSettings>, env = MAC) =>
    resolveEditor({ mode: 'AUTO', ...settings }, env);

  it.each<[string, Partial<DevFilesEditorSettings>, EditorEnv, Partial<DevFilesEditorStatus>]>([
    [
      'AUTO under WSL: VS Code’s WSL URL, `code` for the overlay',
      {},
      WSL,
      {
        mode: 'URL',
        urlTemplate: EDITOR_PRESETS['vscode-wsl'].urlTemplate,
        command: 'code',
        commandFrom: 'PRESET',
      },
    ],
    [
      'AUTO under WSL with the vscode preset: the WSL URL still',
      { preset: 'vscode' },
      WSL,
      { mode: 'URL', urlTemplate: EDITOR_PRESETS['vscode-wsl'].urlTemplate },
    ],
    [
      'AUTO under WSL with another editor: its command',
      { preset: 'cursor' },
      WSL,
      { mode: 'SERVER', command: 'cursor', commandFrom: 'PRESET' },
    ],
    [
      'AUTO under WSL without a distro name: the guess',
      {},
      { ...WSL, wslDistro: null },
      { mode: 'SERVER', command: null, commandFrom: 'GUESS' },
    ],
    [
      'AUTO elsewhere: the guess',
      {},
      MAC,
      { mode: 'SERVER', command: null, commandFrom: 'GUESS', urlTemplate: null },
    ],
    [
      'LAUNCH_EDITOR after the preset',
      {},
      { ...MAC, launchEditor: 'subl' },
      { command: 'subl', commandFrom: 'LAUNCH_EDITOR' },
    ],
    [
      'the file’s command over the preset’s',
      { mode: 'SERVER', preset: 'cursor', command: '/opt/cursor/bin/cursor' },
      MAC,
      { mode: 'SERVER', command: '/opt/cursor/bin/cursor', commandFrom: 'SETTINGS' },
    ],
    [
      'URL: the file’s template over the preset’s',
      { mode: 'URL', preset: 'vscode', urlTemplate: 'x://{absPath}' },
      MAC,
      { mode: 'URL', urlTemplate: 'x://{absPath}' },
    ],
    [
      'URL with a preset without one: no template',
      { mode: 'URL', preset: 'zed' },
      MAC,
      { mode: 'URL', urlTemplate: null, command: 'zed' },
    ],
    ['OFF', { mode: 'OFF' }, WSL, { mode: 'OFF' }],
  ])('%s', (_name, settings, env, expected) => {
    expect(resolve(settings, env)).toMatchObject(expected);
  });
});

describe('openInEditorAsync', () => {
  const env = { isWsl: true, wslDistro: 'Ubuntu-24.04', launchEditor: null };
  const urlEditor: DevFilesEditorStatus = {
    mode: 'URL',
    command: 'code',
    commandFrom: 'PRESET',
    urlTemplate: EDITOR_PRESETS['vscode-wsl'].urlTemplate,
  };

  it('opens a URL at the search’s line and column', async () => {
    const body = await openInEditorAsync(
      { path: 'src/app/scene.json', search: '"appId": "mainCam"' },
      urlEditor,
      env
    );
    expect(body).toEqual({
      url: `vscode://vscode-remote/wsl+Ubuntu-24.04${TMP}/src/app/scene.json:3:7`,
      path: 'src/app/scene.json',
      line: 3,
      column: 7,
      searchFound: true,
    });
  });

  it('opens at line 1 when the search isn’t found, and says so', async () => {
    const body = await openInEditorAsync(
      { path: 'src/app/scene.json', line: 4, search: 'nowhere' },
      urlEditor,
      env
    );
    expect(body).toMatchObject({ line: 1, column: 1, searchFound: false });
  });

  it('takes a line and column without a search', async () => {
    const body = await openInEditorAsync({ path: 'readme.md', line: 9, column: 2 }, urlEditor, env);
    expect(body).toMatchObject({ line: 9, column: 2, searchFound: null });
  });

  it.each([
    ['not an object', 'readme.md'],
    ['line 0', { path: 'readme.md', line: 0 }],
    ['a fractional column', { path: 'readme.md', column: 1.5 }],
    ['an empty search', { path: 'readme.md', search: '' }],
    ['a search over 200 characters', { path: 'readme.md', search: 'x'.repeat(201) }],
  ])('refuses %s (BAD_REQUEST)', async (_name, input) => {
    expect(await codeOf(openInEditorAsync(input, urlEditor, env))).toBe('BAD_REQUEST');
  });

  it('refuses OFF and a URL mode without a template (NO_EDITOR)', async () => {
    const request = { path: 'readme.md' };
    expect(await codeOf(openInEditorAsync(request, { ...urlEditor, mode: 'OFF' }, env))).toBe(
      'NO_EDITOR'
    );
    expect(await codeOf(openInEditorAsync(request, { ...urlEditor, urlTemplate: null }, env))).toBe(
      'NO_EDITOR'
    );
  });

  it('launches on the server for Vite’s route in the URL mode', async () => {
    const editor = { ...urlEditor, command: `"${process.execPath}" -e ""` };
    const body = await openInEditorAsync({ path: 'readme.md' }, editor, env, { isOverlay: true });
    expect(body).toMatchObject({ opened: 'SERVER', path: 'readme.md' });
  });
});

describe('getEditorFileArguments', () => {
  const file = { absPath: '/repo/src/CONFIG.ts', line: 12, column: 4 };

  it.each([
    ['code', ['-r', '-g', '/repo/src/CONFIG.ts:12:4']],
    ['windsurf', ['-r', '-g', '/repo/src/CONFIG.ts:12:4']],
    ['/usr/local/bin/windsurf', ['-r', '-g', '/repo/src/CONFIG.ts:12:4']],
    ['windsurf.cmd', ['-r', '-g', '/repo/src/CONFIG.ts:12:4']],
    ['idea', ['--line', '12', '--column', '4', '/repo/src/CONFIG.ts']],
    ['subl', ['/repo/src/CONFIG.ts:12:4']],
  ])('opens %s at the line and column', (editor, args) => {
    expect(getEditorFileArguments(editor, file)).toEqual(args);
  });
});

describe('launchEditorAsync', () => {
  const file = { absPath: path.join(TMP, 'readme.md'), line: 1, column: 1 };
  const node = `"${process.execPath}"`;

  it('resolves once the command exits with 0', async () => {
    await expect(launchEditorAsync(`${node} -e ""`, file)).resolves.toBeUndefined();
  });

  it('reports a failed command with its output (LAUNCH_FAILED)', async () => {
    const run = launchEditorAsync(`${node} -e "console.error('no window'); process.exit(3)"`, file);
    await expect(run).rejects.toThrow(/exited with code 3: no window/);
  });

  it('reports a command not on PATH (LAUNCH_FAILED)', async () => {
    await expect(launchEditorAsync('aek-no-such-editor', file)).rejects.toThrow(
      /isn't on the dev server's PATH/
    );
  });

  it.each([
    ['a shell operator', 'code; rm -rf ~', /shell operator/],
    ['a terminal editor', 'vim', /terminal editor/],
  ])('refuses %s (NO_EDITOR)', async (_name, command, message) => {
    await expect(launchEditorAsync(command, file)).rejects.toThrow(message);
    expect(await codeOf(launchEditorAsync(command, file))).toBe('NO_EDITOR');
  });
});
