import fs from 'fs/promises';
import path from 'path';
import z from 'zod';
import { writeFileAtomic } from '../files';
import { ROOT } from '../paths';
import { formatDevFileJson } from './format';
import { DevFilesError } from './http';
import {
  DEV_FILES_EDITOR_MODES,
  DEV_FILES_EDITOR_PRESETS,
  DEV_FILES_SETTINGS_FILE,
  type DevFilesEditorSettings,
  type DevFilesProjectEditor,
  type DevFilesSettingsBody,
  type DevFilesSettingsUpdate,
} from '../../src/_engine/debug/DevFilesProtocol';

/**
 * The developer's own settings (p841 D1): `aekasha.local.json` at the repo root, gitignored, per
 * developer and machine, never read by a build or the app. The dev server reads it on every
 * request that needs it (an edit in the editor applies at once), and `PUT settings` writes it.
 * A missing file is the defaults; one that isn't JSON or fails the schema is the defaults with a
 * warning, and isn't written over (the developer fixes or deletes it). The project's default
 * (`AppConfig.devFiles.editor`, mode and preset only, `parseProjectEditor`) goes between the two. Its JSON Schema is
 * `.schemas/localSettings.schema.json` (`writeJsonSchemas`), named by the file's `$schema`.
 */

/** The file, repo-relative */
export const LOCAL_SETTINGS_FILE = DEV_FILES_SETTINGS_FILE;
/** Its `$schema`, relative to the repo root where the file is */
const LOCAL_SETTINGS_SCHEMA_REF = './.schemas/localSettings.schema.json';
/** The longest `PUT settings` body */
export const MAX_SETTINGS_BODY_BYTES = 64 * 1024;

/** No control character: a command or template is one line */
const ONE_LINE = /^[^\0-\x1f\x7f]*$/;
/** A URL with a scheme the browser hands to an app or a page, never script */
const URL_TEMPLATE = /^(?!(?:javascript|data|vbscript|blob):)[a-z][a-z0-9+.-]*:/i;

const EditorSettingsSchema = z.strictObject({
  mode: z
    .enum(DEV_FILES_EDITOR_MODES)
    .describe(
      'How a file opens: SERVER launches the command on the dev server’s machine, URL has the browser open an editor URL, AUTO picks (URL with vscode-wsl under WSL, else SERVER), OFF hides the editor links'
    ),
  preset: z
    .enum(DEV_FILES_EDITOR_PRESETS)
    .optional()
    .describe('The editor: fills the command (SERVER) and the URL (URL) left empty'),
  command: z
    .string()
    .min(1)
    .max(1000)
    .regex(ONE_LINE, 'one line')
    .optional()
    .describe(
      'SERVER’s editor command (code, cursor, idea, a full path), its arguments split as a shell would; else LAUNCH_EDITOR, then a guess from the running processes'
    ),
  urlTemplate: z
    .string()
    .min(1)
    .max(2000)
    .regex(ONE_LINE, 'one line')
    .regex(URL_TEMPLATE, 'a URL with a scheme, not javascript:, data:, vbscript: or blob:')
    .optional()
    .describe(
      'URL’s template, for the custom preset or over another’s: {absPath}, {relPath}, {line}, {column}, {wslDistro}, {repoRoot}'
    ),
});

/**
 * The file's schema. Its top level keeps keys it doesn't know (a later branch's settings), its
 * sections don't (a typo is a warning).
 */
export const LocalSettingsSchema = z
  .looseObject({
    $schema: z.string().optional(),
    editor: EditorSettingsSchema.partial()
      .optional()
      .describe('Opening repo files in your editor from the debugger and the Hub'),
  })
  .describe(
    'Ækasha’s per-developer settings (aekasha.local.json, gitignored): the dev server reads them, a build never does'
  );

export const DEFAULT_EDITOR_SETTINGS: DevFilesEditorSettings = { mode: 'AUTO' };

/** `AppConfig.devFiles.editor`: no command (a key it doesn't know fails it) */
const ProjectEditorSchema = z.strictObject({
  mode: EditorSettingsSchema.shape.mode.optional(),
  preset: EditorSettingsSchema.shape.preset,
}) satisfies z.ZodType<DevFilesProjectEditor>;

/**
 * `AppConfig.devFiles.editor` as `src/CONFIG.ts` exports it, checked: an invalid one (a `command`,
 * an unknown mode) is ignored with a warning, since the type alone doesn't stop it.
 */
export const parseProjectEditor = (
  value: unknown
): { editor: DevFilesProjectEditor; warning: string | null } => {
  if (value === undefined) return { editor: {}, warning: null };
  const result = ProjectEditorSchema.safeParse(value);
  if (result.success) return { editor: result.data, warning: null };
  return {
    editor: {},
    warning: `AppConfig.devFiles.editor in src/CONFIG.ts is ignored (${formatIssues(result.error)}): it takes a mode and a preset; a command goes in ${LOCAL_SETTINGS_FILE}`,
  };
};

/**
 * `PUT settings`' body: a value per key, `null` removing it. Never `command`: the open route runs
 * it, so a script on the page could run any program through it (p841 D2). It's written by hand.
 */
const SettingsUpdateSchema = z.strictObject({
  editor: z
    .strictObject({
      mode: EditorSettingsSchema.shape.mode.nullable().optional(),
      preset: EditorSettingsSchema.shape.preset.unwrap().nullable().optional(),
      urlTemplate: EditorSettingsSchema.shape.urlTemplate.unwrap().nullable().optional(),
    })
    .optional(),
}) satisfies z.ZodType<DevFilesSettingsUpdate>;

const hasCommand = (input: unknown) =>
  typeof input === 'object' &&
  input !== null &&
  typeof (input as { editor?: unknown }).editor === 'object' &&
  (input as { editor: object | null }).editor !== null &&
  'command' in (input as { editor: object }).editor;

const formatIssues = (error: z.ZodError) =>
  error.issues
    .map((issue) => `${issue.path.length ? issue.path.join('.') : '(root)'}: ${issue.message}`)
    .join('; ');

type FileRead =
  | { kind: 'MISSING' }
  | { kind: 'VALID'; raw: Record<string, unknown>; data: z.infer<typeof LocalSettingsSchema> }
  | { kind: 'INVALID'; code: 'INVALID_JSON' | 'INVALID_SCHEMA'; warning: string };

const readFile = async (file: string): Promise<FileRead> => {
  let text: string;
  try {
    text = await fs.readFile(file, 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'MISSING' };
    return {
      kind: 'INVALID',
      code: 'INVALID_JSON',
      warning: `It can't be read: ${(err as Error).message}`,
    };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return {
      kind: 'INVALID',
      code: 'INVALID_JSON',
      warning: `It isn't JSON: ${(err as Error).message}`,
    };
  }
  const result = LocalSettingsSchema.safeParse(raw);
  if (!result.success) {
    return {
      kind: 'INVALID',
      code: 'INVALID_SCHEMA',
      warning: `It fails its schema: ${formatIssues(result.error)}`,
    };
  }
  return { kind: 'VALID', raw: raw as Record<string, unknown>, data: result.data };
};

/** The settings without the resolved editor, which needs the server's environment (the plugin's) */
export type LocalSettingsBody = Omit<DevFilesSettingsBody, 'editor'>;

const toBody = (read: FileRead, projectEditor: DevFilesProjectEditor): LocalSettingsBody => {
  const fileEditor = { ...(read.kind === 'VALID' ? read.data.editor : undefined) };
  return {
    settings: { editor: { ...DEFAULT_EDITOR_SETTINGS, ...projectEditor, ...fileEditor } },
    fileEditor,
    projectEditor: { ...projectEditor },
    file: LOCAL_SETTINGS_FILE,
    exists: read.kind !== 'MISSING',
    warning: read.kind === 'INVALID' ? `${LOCAL_SETTINGS_FILE}: ${read.warning}` : null,
  };
};

/**
 * The settings: the file's over the project's default over the defaults.
 * @param file the file's absolute path (the repo root's by default; the tests' and the
 *   self-check's elsewhere)
 * @param projectEditor `AppConfig.devFiles.editor`, parsed (`parseProjectEditor`)
 */
export const readLocalSettings = async (
  file = path.join(ROOT, LOCAL_SETTINGS_FILE),
  projectEditor: DevFilesProjectEditor = {}
) => toBody(await readFile(file), projectEditor);

/** The section with the update's values over it, a `null` removing its key */
const mergeSection = (section: unknown, update: Record<string, unknown>) => {
  const merged: Record<string, unknown> = { ...(section as Record<string, unknown> | undefined) };
  for (const [key, value] of Object.entries(update)) {
    if (value === null) delete merged[key];
    else if (value !== undefined) merged[key] = value;
  }
  return merged;
};

/** One write at a time: each reads the file the last one wrote */
let writeQueue: Promise<unknown> = Promise.resolve();

/**
 * Writes an update into the file (`PUT settings`): its values over the file's, the file's other
 * keys kept, `$schema` added, Prettier-formatted, written atomically, and not at all when nothing
 * changes. No backup and no save entry: it's the developer's file, not the repo's.
 * @param file as `readLocalSettings`'
 * @param projectEditor as `readLocalSettings`'
 * @returns the settings after the write
 * @throws `INVALID_SCHEMA` for an update that fails the schema or sets `editor.command`;
 *   `INVALID_JSON` / `INVALID_SCHEMA` when the file on disk is invalid (never written over)
 */
export const updateLocalSettings = (
  input: unknown,
  file = path.join(ROOT, LOCAL_SETTINGS_FILE),
  projectEditor: DevFilesProjectEditor = {}
): Promise<LocalSettingsBody> => {
  const run = async () => {
    if (hasCommand(input)) {
      throw new DevFilesError(
        'INVALID_SCHEMA',
        `editor.command is set by hand in ${LOCAL_SETTINGS_FILE}, never by a request: it runs on this machine`
      );
    }
    const parsed = SettingsUpdateSchema.safeParse(input);
    if (!parsed.success) {
      throw new DevFilesError('INVALID_SCHEMA', `The update: ${formatIssues(parsed.error)}`);
    }
    const update = parsed.data;
    const read = await readFile(file);
    if (read.kind === 'INVALID') {
      throw new DevFilesError(
        read.code,
        `${LOCAL_SETTINGS_FILE} isn't written over: fix or delete it. ${read.warning}`
      );
    }
    const raw: Record<string, unknown> =
      read.kind === 'VALID' ? { ...read.raw } : { $schema: LOCAL_SETTINGS_SCHEMA_REF };
    raw.$schema ??= LOCAL_SETTINGS_SCHEMA_REF;
    if (update.editor) {
      const editor = mergeSection(raw.editor, update.editor);
      if (Object.keys(editor).length) raw.editor = editor;
      else delete raw.editor;
    }
    const result = LocalSettingsSchema.safeParse(raw);
    if (!result.success) {
      throw new DevFilesError('INVALID_SCHEMA', `The settings: ${formatIssues(result.error)}`);
    }
    const content = await formatDevFileJson(raw, file);
    const before = await fs.readFile(file, 'utf-8').catch(() => null);
    if (content !== before) writeFileAtomic(file, content);
    return toBody({ kind: 'VALID', raw, data: result.data }, projectEditor);
  };
  const next = writeQueue.then(run, run);
  writeQueue = next.catch(() => undefined);
  return next;
};
