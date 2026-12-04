// p841 D6: the Debug tools tab's "Editor" folder: how a repo file opens in the developer's editor
// (the debugger's file links, the Hub's source links). Its values are the developer's settings
// file, aekasha.local.json, written through `PUT settings` (never local storage), over the
// project's default (AppConfig.devFiles.editor, which the dev server reads from src/CONFIG.ts).
// The command is shown only: `PUT settings` never sets it, so it's written in the file by hand.
import { addDebugToast, updateDebuggerTab, type DebuggerPaneItem } from './DebuggerGUI';
import type { DebugToolsState } from './DebugTools';
import {
  DEV_FILES_EDITOR_MODES,
  DEV_FILES_EDITOR_PRESETS,
  DEV_FILES_SETTINGS_FILE,
  type DevFilesEditorMode,
  type DevFilesEditorPreset,
  type DevFilesEditorStatus,
  type DevFilesSettingsUpdate,
} from './DevFilesProtocol';
import { _updateDevFilesSettings } from './_dbg__DevFiles';
import {
  _openInEditorAsync,
  _refreshEditorStateAsync,
  _setEditorSettings,
  createOpenInEditorLink,
  type EditorState,
} from './_dbg__OpenInEditor';
import { getNoteItem, getReasonedButtonItem } from './_dbg__DebugWindowGrid';
import { DEBUG_TOOLS_TAB_ID } from './_dbg__DebugToolsState';
import styles from './DevFiles.module.scss';

type Item = DebuggerPaneItem<DebugToolsState>;

/** The file the Test button opens */
const TEST_FILE = 'src/CONFIG.ts';

const MODE_TEXTS: Record<DevFilesEditorMode, string> = {
  AUTO: 'Auto',
  SERVER: 'Server command',
  URL: 'Browser URL',
  OFF: 'Off',
};

const PRESET_TEXTS: Record<DevFilesEditorPreset, string> = {
  vscode: 'VS Code',
  'vscode-wsl': 'VS Code (WSL remote)',
  'vscode-insiders': 'VS Code Insiders',
  cursor: 'Cursor',
  windsurf: 'Windsurf',
  jetbrains: 'JetBrains (IntelliJ IDEA)',
  webstorm: 'WebStorm',
  sublime: 'Sublime Text',
  zed: 'Zed',
  custom: 'Custom URL',
};

const RESOLVED_MODE_TEXTS: Record<DevFilesEditorStatus['mode'], string> = {
  SERVER: 'The dev server launches the command',
  URL: 'The browser opens the URL',
  OFF: 'Nothing opens, no editor links',
};

const COMMAND_FROM_TEXTS: Record<NonNullable<DevFilesEditorStatus['commandFrom']>, string> = {
  SETTINGS: DEV_FILES_SETTINGS_FILE,
  PRESET: 'the preset',
  LAUNCH_EDITOR: 'LAUNCH_EDITOR',
  GUESS: 'guessed',
};

/** The preset select's value for no preset */
const NO_PRESET = '';

/** The fields' values: the settings as the dev server last answered them */
const values: {
  mode: DevFilesEditorMode;
  preset: DevFilesEditorPreset | typeof NO_PRESET;
  urlTemplate: string;
} = { mode: 'AUTO', preset: NO_PRESET, urlTemplate: '' };
/** The monitors' texts */
const rows = { inUse: '…', command: '…', url: '' };
/** The last answer; null while the first is asked */
let state: EditorState | null = null;

const getSettings = () => (state && 'settings' in state ? state.settings : null);

const describeCommand = ({ command, commandFrom }: DevFilesEditorStatus) => {
  if (!command) return 'Guessed at each open (the running editor, then VISUAL / EDITOR)';
  return `${command} (${COMMAND_FROM_TEXTS[commandFrom ?? 'GUESS']})`;
};

const applyState = (next: EditorState) => {
  state = next;
  const settings = getSettings();
  if (!settings) {
    rows.inUse = 'Unavailable';
    rows.command = '';
    rows.url = '';
    return;
  }
  const { editor } = settings.settings;
  values.mode = editor.mode;
  values.preset = editor.preset ?? NO_PRESET;
  values.urlTemplate = editor.urlTemplate ?? '';
  const resolved = settings.editor;
  rows.inUse = `${RESOLVED_MODE_TEXTS[resolved.mode]}${editor.mode === 'AUTO' ? ' (Auto’s pick)' : ''}`;
  rows.command = describeCommand(resolved);
  rows.url = resolved.urlTemplate ?? 'None: pick a preset with a URL, or Custom URL';
};

/** What the file's values go over: the project's default, else the defaults. The fields' reset
 * writes it (the file's key removed), so a field shows its reset button while the file differs. */
const getInherited = (): {
  mode: DevFilesEditorMode;
  preset: DevFilesEditorPreset | typeof NO_PRESET;
} => {
  const project = getSettings()?.projectEditor;
  return { mode: project?.mode ?? 'AUTO', preset: project?.preset ?? NO_PRESET };
};
const toInheritedKey = ({ mode, preset }: ReturnType<typeof getInherited>) => `${mode} ${preset}`;
/** The inherited values the fields' defaults were built with (a field's default is fixed) */
let builtInheritedKey = '';

/** Refreshes the tab, or rebuilds it when the inherited values aren't the fields' defaults any
 * more (the first answer, a CONFIG.ts change) */
const updateTab = () =>
  updateDebuggerTab(DEBUG_TOOLS_TAB_ID, {
    rebuild: toInheritedKey(getInherited()) !== builtInheritedKey,
  });

/** Asks the dev server for the setting (a hand edit of the file shows), and refreshes the tab:
 * the tab's `onOpen`, on every mount. */
export const refreshEditorFolder = () => {
  _refreshEditorStateAsync().then(applyState).then(updateTab);
};

/** Writes one change (`null`: back to the project's default), then shows what the server answered;
 * a refusal (an invalid template, a broken file) is a toast and the fields read the file again. */
const writeAsync = async (update: DevFilesSettingsUpdate) => {
  try {
    const settings = await _updateDevFilesSettings(update);
    _setEditorSettings(settings);
    applyState({ settings });
  } catch (err) {
    addDebugToast({
      type: 'alert',
      title: `Not saved in ${DEV_FILES_SETTINGS_FILE}`,
      message: (err as Error).message,
    });
    applyState(await _refreshEditorStateAsync());
  }
  updateTab();
};

/** The file's value for a pick: none when it's the inherited one, so the file holds only what
 * differs and follows a later project change. */
const toFileValue = <T>(value: T, inherited: T): T | null => (value === inherited ? null : value);

const getDisabledReason = () => {
  if (!state) return 'Asking the dev server…';
  if ('unavailableReason' in state) return state.unavailableReason;
  return null;
};
const isReadOnly = () => getDisabledReason() !== null;

/** The note under the fields: where the values are saved, the project's default, and why the
 * folder is read only or the file was read as the defaults */
const describeSource = () => {
  if (!state) return 'Asking the dev server…';
  if ('unavailableReason' in state) return `Read only: ${state.unavailableReason}.`;
  const { exists, warning, projectEditor } = state.settings;
  const lines = [
    `Saved in ${DEV_FILES_SETTINGS_FILE} (gitignored: yours only)${exists ? '' : ', made by the first change'}.`,
  ];
  const project = [
    projectEditor.mode && `mode ${MODE_TEXTS[projectEditor.mode]}`,
    projectEditor.preset && `editor ${PRESET_TEXTS[projectEditor.preset]}`,
  ].filter(Boolean);
  if (project.length) lines.push(`The project's default (src/CONFIG.ts): ${project.join(', ')}.`);
  if (warning)
    lines.push(
      `${warning}: the defaults apply, and changes aren't saved until it's fixed or deleted.`
    );
  return lines.join(' ');
};

/** Makes a missing settings file before its link opens it: an empty change writes its `$schema` */
const ensureSettingsFileAsync = async () => {
  if (getSettings()?.exists !== false) return;
  const settings = await _updateDevFilesSettings({});
  _setEditorSettings(settings);
  applyState({ settings });
  updateTab();
};

const testOpenAsync = async () => {
  const result = await _openInEditorAsync(TEST_FILE);
  if (!result) return;
  addDebugToast({
    type: 'success',
    title: 'url' in result ? 'Handed to the browser' : 'Launched on the dev server',
    message:
      'url' in result
        ? `${result.url} (the browser may ask once whether to open the editor)`
        : `${TEST_FILE} should be open in the editor`,
  });
};

// p841 D6
/** "Editor": how the debugger's and the Hub's file links open a file. */
export const getEditorFolder = (): Item => {
  const inherited = getInherited();
  builtInheritedKey = toInheritedKey(inherited);
  return {
    type: 'folder',
    id: 'editor',
    title: 'Editor',
    expanded: false,
    content: [
      {
        key: 'mode',
        target: values,
        label: 'Open files by',
        hint: 'Auto: the browser URL with VS Code under WSL, else the server command',
        default: inherited.mode,
        options: DEV_FILES_EDITOR_MODES.map((value) => ({ value, text: MODE_TEXTS[value] })),
        disabled: isReadOnly,
        onChange: (value) => {
          const mode = toFileValue(value as DevFilesEditorMode, getInherited().mode);
          void writeAsync({ editor: { mode } });
        },
      },
      {
        key: 'preset',
        target: values,
        label: 'Editor',
        default: inherited.preset,
        // "None" only when the project names no editor: picking it would bring the project's back
        options: () => [
          ...(getSettings()?.projectEditor.preset ? [] : [{ value: NO_PRESET, text: 'None' }]),
          ...DEV_FILES_EDITOR_PRESETS.map((value) => ({ value, text: PRESET_TEXTS[value] })),
        ],
        disabled: isReadOnly,
        onChange: (value) => {
          const preset = toFileValue(
            value as DevFilesEditorPreset | typeof NO_PRESET,
            getInherited().preset
          );
          void writeAsync({ editor: { preset: preset === NO_PRESET ? null : preset } });
        },
      },
      {
        key: 'urlTemplate',
        target: values,
        label: 'URL template',
        hint: '{absPath}, {relPath}, {line}, {column}, {wslDistro}, {repoRoot}',
        placeholder: 'vscode://file{absPath}:{line}:{column}',
        hidden: () => values.preset !== 'custom' && !getSettings()?.fileEditor.urlTemplate,
        disabled: isReadOnly,
        onChange: (value) => {
          const urlTemplate = String(value).trim();
          void writeAsync({ editor: { urlTemplate: urlTemplate || null } });
        },
      },
      {
        // The resolved setting: AUTO's pick, and the command or URL the Test button uses
        key: 'inUse',
        target: rows,
        label: 'In use',
        readonly: true,
        interval: 0,
      },
      {
        key: 'command',
        target: rows,
        label: 'Command',
        hint: `Server mode's and Vite's error overlay's; set by hand in ${DEV_FILES_SETTINGS_FILE}`,
        readonly: true,
        interval: 0,
        hidden: () => !getSettings() || getSettings()?.editor.mode === 'OFF',
      },
      {
        key: 'url',
        target: rows,
        label: 'URL',
        readonly: true,
        interval: 0,
        hidden: () => getSettings()?.editor.mode !== 'URL',
      },
      {
        // The settings file, where the command is written by hand (made first when missing)
        type: 'custom',
        build: (container) => {
          const row = container.add({ tag: 'div', class: styles.editorFileRow });
          row.add({ tag: 'span', class: styles.editorFileLabel, text: 'Settings file' });
          row.add(
            createOpenInEditorLink({
              path: DEV_FILES_SETTINGS_FILE,
              beforeOpenAsync: ensureSettingsFileAsync,
            })
          );
        },
      },
      getReasonedButtonItem({
        title: `Test: open ${TEST_FILE}`,
        getDisabledReason: () =>
          getDisabledReason() ??
          (getSettings()?.editor.mode === 'OFF' ? 'The setting is Off' : null),
        onClick: () => void testOpenAsync(),
      }),
      getNoteItem(describeSource),
    ],
  };
};
