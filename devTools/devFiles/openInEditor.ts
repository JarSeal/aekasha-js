import { spawn } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import launchEditor from 'launch-editor';
import getArgumentsForFile from 'launch-editor/get-args.js';
import guessEditor from 'launch-editor/guess.js';
import { ROOT } from '../paths';
import { DevFilesError } from './http';
import { LOCAL_SETTINGS_FILE } from './localSettings';
import { resolveOpenPath } from './paths';
import type {
  DEV_FILES_EDITOR_PRESETS,
  DevFilesEditorSettings,
  DevFilesEditorStatus,
  DevFilesOpenBody,
} from '../../src/_engine/debug/DevFilesProtocol';

/**
 * Opening a repo file in the developer's editor (p841 D2, D3): `POST open` and the guarded
 * `/__open-in-editor` (`devFilesPlugin.ts`). The setting (`aekasha.local.json`'s `editor`) is
 * resolved here: `SERVER` spawns the editor command on this machine, `URL` builds the editor URL
 * the browser opens. The command comes from the settings file, the preset, `LAUNCH_EDITOR`, or
 * launch-editor's guess, never from a request. launch-editor's own `launchEditor()` inherits the
 * dev server's terminal and reports a failure without its output, so the command is spawned here
 * with its guess and its per-editor line arguments (`launchEditor.d.ts`).
 */

type EditorPreset = (typeof DEV_FILES_EDITOR_PRESETS)[number];

/**
 * Each preset's command (`SERVER`) and URL template (`URL`). WebStorm's and Zed's URL schemes
 * aren't in the plan's table (p841 D2): a `urlTemplate` gives them one.
 */
export const EDITOR_PRESETS: Record<
  EditorPreset,
  { command: string | null; urlTemplate: string | null }
> = {
  vscode: { command: 'code', urlTemplate: 'vscode://file{absPath}:{line}:{column}' },
  'vscode-wsl': {
    command: 'code',
    urlTemplate: 'vscode://vscode-remote/wsl+{wslDistro}{absPath}:{line}:{column}',
  },
  'vscode-insiders': {
    command: 'code-insiders',
    urlTemplate: 'vscode-insiders://file{absPath}:{line}:{column}',
  },
  cursor: { command: 'cursor', urlTemplate: 'cursor://file{absPath}:{line}:{column}' },
  windsurf: { command: 'windsurf', urlTemplate: 'windsurf://file{absPath}:{line}:{column}' },
  jetbrains: { command: 'idea', urlTemplate: 'idea://open?file={absPath}&line={line}' },
  webstorm: { command: 'webstorm', urlTemplate: null },
  sublime: { command: 'subl', urlTemplate: 'subl://open?url=file://{absPath}&line={line}' },
  zed: { command: 'zed', urlTemplate: null },
  custom: { command: null, urlTemplate: null },
};

/** The presets `AUTO` opens by URL under WSL: VS Code's URL reaches a WSL file */
const AUTO_WSL_URL_PRESETS: (EditorPreset | undefined)[] = [undefined, 'vscode', 'vscode-wsl'];

/** What the environment adds to the setting, read once at the server's start */
export type EditorEnv = {
  /** `WSL_DISTRO_NAME` */
  wslDistro: string | null;
  isWsl: boolean;
  /** `LAUNCH_EDITOR` */
  launchEditor: string | null;
};

export const readEditorEnv = (): EditorEnv => {
  const wslDistro = process.env.WSL_DISTRO_NAME || null;
  return {
    wslDistro,
    isWsl: process.platform === 'linux' && (!!wslDistro || /microsoft/i.test(os.release())),
    launchEditor: process.env.LAUNCH_EDITOR || null,
  };
};

/**
 * The setting resolved. `AUTO` is `URL` under WSL with VS Code (no preset, `vscode` or
 * `vscode-wsl`) and a known distribution: VS Code runs on Windows there, so the guess from the
 * Linux processes finds nothing. Otherwise `SERVER`. Both the command and the URL template are
 * resolved whatever the mode: Vite's overlay launches on the server in `URL` mode too.
 */
export const resolveEditor = (
  settings: DevFilesEditorSettings,
  env: EditorEnv
): DevFilesEditorStatus => {
  const preset = settings.preset ? EDITOR_PRESETS[settings.preset] : null;
  let urlTemplate = settings.urlTemplate ?? preset?.urlTemplate ?? null;
  let mode: DevFilesEditorStatus['mode'] = settings.mode === 'AUTO' ? 'SERVER' : settings.mode;
  if (
    settings.mode === 'AUTO' &&
    env.isWsl &&
    env.wslDistro &&
    AUTO_WSL_URL_PRESETS.includes(settings.preset)
  ) {
    mode = 'URL';
    urlTemplate = settings.urlTemplate ?? EDITOR_PRESETS['vscode-wsl'].urlTemplate;
  }
  // AUTO's VS Code under WSL: its command for Vite's overlay, which the guess wouldn't find
  const presetCommand =
    preset?.command ?? (mode === 'URL' && settings.mode === 'AUTO' ? 'code' : null);
  const [command, commandFrom]: [string | null, DevFilesEditorStatus['commandFrom']] =
    settings.command
      ? [settings.command, 'SETTINGS']
      : presetCommand
        ? [presetCommand, 'PRESET']
        : env.launchEditor
          ? [env.launchEditor, 'LAUNCH_EDITOR']
          : [null, 'GUESS'];
  return { mode, command, commandFrom, urlTemplate };
};

/** A path's segments URL-encoded, its "/" kept: a space is `%20`, a `#` `%23`, a `&` `%26` */
const encodePath = (value: string) => value.split('/').map(encodeURIComponent).join('/');

/** A URL template's values: the paths encoded per segment, the numbers as they are */
export type EditorUrlVars = {
  absPath: string;
  relPath: string;
  line: number;
  column: number;
  wslDistro: string | null;
  repoRoot: string;
};

/**
 * The editor URL: each `{name}` replaced by its value, encoded (an unknown name is left as it is).
 * @throws NO_EDITOR when the template names `{wslDistro}` outside WSL
 */
export const buildEditorUrl = (template: string, vars: EditorUrlVars) =>
  template.replace(/\{(\w+)\}/g, (match, name: string) => {
    switch (name) {
      case 'absPath':
      case 'relPath':
      case 'repoRoot':
        return encodePath(vars[name]);
      case 'line':
      case 'column':
        return String(vars[name]);
      case 'wslDistro':
        if (!vars.wslDistro) {
          throw new DevFilesError(
            'NO_EDITOR',
            'The URL template names {wslDistro}, and the dev server isn’t in WSL (WSL_DISTRO_NAME)'
          );
        }
        return encodeURIComponent(vars.wslDistro);
      default:
        return match;
    }
  });

/** The first line and column (1-based) holding `search`, literally; null when none does */
export const findSearchPosition = (text: string, search: string) => {
  const index = text.indexOf(search);
  if (index === -1) return null;
  const before = text.slice(0, index);
  const lineStart = before.lastIndexOf('\n') + 1;
  return { line: before.split('\n').length, column: index - lineStart + 1 };
};

const MAX_SEARCH_LENGTH = 200;
const MAX_POSITION = 10_000_000;
/** A file `search` reads at most */
const MAX_SEARCH_FILE_BYTES = 32 * 1024 * 1024;

const isPosition = (value: unknown) =>
  value === undefined ||
  (Number.isInteger(value) && Number(value) >= 1 && Number(value) <= MAX_POSITION);

/** `POST open`'s body checked: BAD_REQUEST names the field */
const parseOpenRequest = (input: unknown) => {
  if (typeof input !== 'object' || input === null) {
    throw new DevFilesError(
      'BAD_REQUEST',
      'The body must be an object { path, line?, column?, search? }'
    );
  }
  const { path: filePath, line, column, search } = input as Record<string, unknown>;
  if (!isPosition(line) || !isPosition(column)) {
    throw new DevFilesError(
      'BAD_REQUEST',
      `line and column must be integers from 1 to ${MAX_POSITION}`
    );
  }
  if (
    search !== undefined &&
    (typeof search !== 'string' || !search || search.length > MAX_SEARCH_LENGTH)
  ) {
    throw new DevFilesError(
      'BAD_REQUEST',
      `search must be text of 1 to ${MAX_SEARCH_LENGTH} characters`
    );
  }
  return {
    path: filePath,
    line: line as number | undefined,
    column: column as number | undefined,
    search: search as string | undefined,
  };
};

/** Editors that need a terminal: spawned by the dev server they'd have none */
const TERMINAL_EDITORS = ['vi', 'vim', 'nvim', 'nano', 'emacs'];
/** How long a launch is waited for: an editor CLI hands the file over and exits within it; one
 * still running then (a launcher that stays) counts as opened */
const LAUNCH_WAIT_MS = 1500;
const MAX_OUTPUT_LENGTH = 4000;

/** VS Code's forks launch-editor's `get-args.js` doesn't name (2.14.2): without a case they'd get
 * the file without its line */
const VSCODE_FORKS = ['windsurf'];

/**
 * The arguments that open a file at its line and column in `editor`: launch-editor's per-editor
 * ones, and VS Code's `-r -g file:line:column` for the forks it doesn't know.
 * @param editor the command's first part (a path or a name)
 */
export const getEditorFileArguments = (
  editor: string,
  file: { absPath: string; line: number; column: number }
) => {
  const editorName = path.basename(editor).replace(/\.(exe|cmd|bat)$/i, '');
  if (VSCODE_FORKS.includes(editorName)) {
    return ['-r', '-g', `${file.absPath}:${file.line}:${file.column}`];
  }
  return getArgumentsForFile(editor, file.absPath, file.line, file.column).map(String);
};

// A declaration, not an arrow: a call of a `never` function narrows only then (p619 K2)
function noEditor(why: string): never {
  throw new DevFilesError(
    'NO_EDITOR',
    `${why}: set editor.command in ${LOCAL_SETTINGS_FILE}, LAUNCH_EDITOR, or the URL mode`
  );
}

/**
 * Spawns the editor command on this machine: it resolves once the command exits with 0 or is
 * still running after `LAUNCH_WAIT_MS`.
 * @param command the resolved command (shell-split), null to guess
 * @throws NO_EDITOR (none found, a shell operator, a terminal editor), LAUNCH_FAILED (not on
 *   `PATH`, or it exited with an error: its output in the message)
 */
export const launchEditorAsync = async (
  command: string | null,
  file: { absPath: string; line: number; column: number }
) => {
  const parts = guessEditor(command ?? undefined);
  const [editor, ...args] = parts;
  if (parts.some((part) => part !== null && typeof part !== 'string')) {
    noEditor(`The command "${command}" has a shell operator`);
  }
  if (typeof editor !== 'string' || !editor) {
    noEditor('No editor found among the running processes, VISUAL or EDITOR');
  }
  const editorName = path.basename(editor);
  if (TERMINAL_EDITORS.includes(editorName)) {
    noEditor(`"${editorName}" is a terminal editor, and the dev server has no terminal to give it`);
  }
  if (process.platform === 'win32') {
    // launch-editor builds Windows' command line (`.cmd` scripts need a shell); no output there
    launchEditor(`${file.absPath}:${file.line}:${file.column}`, command ?? undefined);
    return;
  }
  const child = spawn(editor, [...(args as string[]), ...getEditorFileArguments(editor, file)], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const collect = (chunk: Buffer) => {
    if (output.length < MAX_OUTPUT_LENGTH) output += chunk.toString('utf-8');
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, LAUNCH_WAIT_MS);
    child.once('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(
        new DevFilesError(
          'LAUNCH_FAILED',
          err.code === 'ENOENT'
            ? `"${editor}" isn't on the dev server's PATH`
            : `"${editor}": ${err.message}`
        )
      );
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
        return;
      }
      const trimmed = output.trim().slice(0, MAX_OUTPUT_LENGTH);
      reject(
        new DevFilesError(
          'LAUNCH_FAILED',
          `"${editor}" exited with ${signal ?? `code ${code}`}${trimmed ? `: ${trimmed}` : ''}`
        )
      );
    });
  });
};

/**
 * Opens a file (`POST open`, D3): the path checked against the open policy, `search` turned into
 * its line and column, then the resolved mode: a launch, or the URL for the browser.
 * @param opts.isOverlay Vite's `/__open-in-editor` (its error overlay, a modified click on a Hub
 *   link): `URL` mode launches on the server too, since that route can't hand the browser a URL
 * @throws BAD_REQUEST, FORBIDDEN_PATH, NOT_FOUND, NO_EDITOR (`OFF`, no URL template, no editor),
 *   LAUNCH_FAILED
 */
export const openInEditorAsync = async (
  input: unknown,
  editor: DevFilesEditorStatus,
  env: EditorEnv,
  opts: { isOverlay?: boolean } = {}
): Promise<DevFilesOpenBody> => {
  const request = parseOpenRequest(input);
  const target = await resolveOpenPath(request.path);
  let line = request.line ?? 1;
  let column = request.column ?? 1;
  let searchFound: boolean | null = null;
  if (request.search !== undefined) {
    const { size } = await fs.stat(target.absPath);
    const found =
      size <= MAX_SEARCH_FILE_BYTES
        ? findSearchPosition(await fs.readFile(target.absPath, 'utf-8'), request.search)
        : null;
    searchFound = !!found;
    line = found?.line ?? 1;
    column = found ? request.column ?? found.column : 1;
  }
  const result = { path: target.repoPath, line, column, searchFound };

  if (editor.mode === 'OFF') {
    throw new DevFilesError(
      'NO_EDITOR',
      `The editor setting is OFF (${LOCAL_SETTINGS_FILE}, else AppConfig.devFiles.editor)`
    );
  }
  if (editor.mode === 'URL' && !opts.isOverlay) {
    if (!editor.urlTemplate) {
      throw new DevFilesError(
        'NO_EDITOR',
        `The URL mode has no template: pick a preset with one, or set editor.urlTemplate in ${LOCAL_SETTINGS_FILE}`
      );
    }
    const url = buildEditorUrl(editor.urlTemplate, {
      absPath: target.absPath,
      relPath: target.repoPath,
      line,
      column,
      wslDistro: env.wslDistro,
      repoRoot: ROOT,
    });
    return { url, ...result };
  }
  await launchEditorAsync(editor.command, { absPath: target.absPath, line, column });
  return { opened: 'SERVER', ...result };
};
