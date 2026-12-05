// The Create dialog (p842 D3, D8): a registered form's id, folder and fields in a kit form, "Add to
// scene" (the new id appended to the current scene JSON's list, in the same commit), the files it
// will create listed live, and Create / Create and open. A submit runs the form's checks, the
// dev file server's dry run (its schema issues on their fields, a taken path on the id, a layout
// refusal on the folder), then the writes (through "Confirm writes" when it's on), a toast, the
// editor for "Create and open", and closes; the gatherer's reload follows, held until the editor
// was asked. One dialog at a time.
import { CMP } from '../../ui/core/CMP';
import { createButton, type Button } from '../../ui/components/Button';
import { createCheckbox } from '../../ui/forms/Checkbox';
import { createComboboxField } from '../../ui/forms/combobox/ComboboxField';
import type { Field } from '../../ui/forms/Field';
import { createForm, type Form } from '../../ui/forms/Form';
import { createTextField } from '../../ui/forms/TextField';
import { openDialog } from '../../ui/overlays/windows/DialogWindow';
import {
  closeDraggableWindow,
  getDraggableWindow,
} from '../../ui/overlays/windows/DraggableWindow';
import { getCurrentSceneId } from '../../kernel/scene/Scene';
import { lerror } from '../../utils/Logger';
import { addDebugToast } from '../DebuggerGUI';
import type {
  CreateContext,
  CreateDialogOpts,
  CreateField,
  CreateFormDef,
  CreateSceneRef,
  CreateValues,
} from '../CreateForms';
import {
  DevFilesError,
  dryRunDevFiles,
  getDevFilesStatus,
  onDevDataGathered,
  openInEditorAsync,
  readDevFile,
  writeDevFiles,
  type DevFileWrite,
} from '../DevFiles';
import type {
  DevFilesConflicts,
  DevFilesLayoutIssues,
  DevFilesSchemaIssues,
  DevIndexRow,
} from '../DevFilesProtocol';
import { _keepSceneForReload } from '../_dbg__DevFilesGather';
import { _getEditorStateAsync } from '../_dbg__OpenInEditor';
import { findSceneFile, getDevScene } from '../_dbg__SaveEntries';
import { buildCreateFields, type CreateFieldHandle } from './_dbg__CreateFields';
import {
  addToSceneLists,
  buildCreateWrites,
  findIssueField,
  getCreateInitialValues,
  getCreateOpenPath,
  getCreatePath,
  getRecordIssueText,
  getSceneAdditions,
  getShownFields,
  normalizeCreateFolder,
  validateCreateFolder,
  validateCreateId,
} from './_dbg__CreateFiles';
import {
  getCreateFolderOptions,
  listCreateFolder,
  prefetchCreateFolders,
} from './_dbg__CreateFolders';
import { getDevIndex } from './_dbg__IdPicker';
import styles from './CreateDialog.module.scss';

/** The dialog's id */
export const CREATE_DIALOG_ID = 'aekCreate';
/** The question before an open dialog's values are dropped */
const DISCARD_DIALOG_ID = 'aekCreateDiscard';

/** One open dialog's values, parts and state */
type DialogState = {
  def: CreateFormDef;
  values: CreateValues;
  /** The id and the folder as typed (the folder normalized on each write), and "Add to scene" */
  own: { id: string; folder: string; addToScene: boolean };
  /** What the context knows at the open: the scene and the index */
  sceneId: string | null;
  /** The scene JSON (repo-relative), null when the scene has none (made in code) */
  sceneFile: string | null;
  sceneFolder: string | null;
  index: readonly DevIndexRow[];
  /** The values at the open, for "has anything changed" */
  initial: string;
  form: Form | null;
  handles: Map<CreateField, CreateFieldHandle>;
  idField: Field<string> | null;
  folderField: Field<string> | null;
  willCreate: HTMLUListElement | null;
  createButton: Button | null;
  openButton: Button | null;
  buttons: Button[];
  /** Why Create can't run (the dev files unavailable), or null */
  createOffReason: string | null;
  /** Why "Create and open" can't open the editor, or null; undefined while it's asked */
  openOffReason: string | null | undefined;
  /** The submit came from "Create and open" */
  openAfter: boolean;
  isOpen: boolean;
  // p843 D8
  /** The opener's listener of the create */
  onCreated: CreateDialogOpts['onCreated'] | null;
};

let current: DialogState | null = null;

const getSceneFile = (sceneId: string | null) => {
  if (!sceneId) return null;
  const scene = findSceneFile(sceneId);
  return 'path' in scene ? scene.path : null;
};

const getSceneName = (sceneId: string) => {
  const name = getDevScene(sceneId)?.name;
  return typeof name === 'string' && name ? name : sceneId;
};

/** "Add to scene" is offered: the form has a scene list, and the scene a JSON file (D8) */
const canAddToScene = (state: DialogState) => Boolean(state.def.sceneList && state.sceneFile);

/** Whether the scene JSON gets the new id: offered and checked */
const isAddingToScene = (state: DialogState) => canAddToScene(state) && state.own.addToScene;

/** The context as the dialog has it now (the id trimmed, the folder normalized) */
const getContext = (state: DialogState): CreateContext => ({
  sceneId: state.sceneId,
  sceneFolder: state.sceneFolder,
  index: state.index,
  folder: normalizeCreateFolder(state.own.folder),
  id: state.own.id.trim(),
});

// p844 D1
/** A fixed folder (`isFolderFixed`): the form's default with the id typed */
const syncFixedFolder = (state: DialogState) => {
  if (state.def.isFolderFixed) {
    state.own.folder = normalizeCreateFolder(state.def.defaultFolder(getContext(state)));
  }
};

const snapshot = (state: DialogState) => JSON.stringify([state.own, state.values]);

const isDirty = (state: DialogState) => snapshot(state) !== state.initial;

/** The folder field's suggestions: the form's default, the scene's folder, the form's others */
const getFolderSuggestions = (state: DialogState) => {
  const ctx = getContext(state);
  return [
    state.def.defaultFolder(ctx),
    ...(ctx.sceneFolder ? [ctx.sceneFolder] : []),
    ...(state.def.suggestedFolders?.(ctx) ?? []),
  ];
};

/** Why the id can't be the new file's: the form's checks, and a file at its path */
const validateId = (state: DialogState, id: string) => {
  const ctx = getContext(state);
  const error = validateCreateId(state.def, state.index, id.trim());
  if (error) return error;
  const path = getCreatePath(state.def, ctx);
  const existing = state.index.find((row) => row.sourcePath === path);
  return existing ? `${path} exists` : null;
};

/** The writes for the values now and what "Add to scene" appends (none while it's off), or why
 * there are none yet */
const getWrites = (
  state: DialogState
): { writes: DevFileWrite[]; additions: CreateSceneRef[] } | { reason: string } => {
  const ctx = getContext(state);
  if (validateCreateId(state.def, state.index, ctx.id) || validateCreateFolder(ctx.folder)) {
    return { reason: 'An id and a folder first' };
  }
  try {
    return {
      writes: buildCreateWrites(state.def, state.values, ctx),
      additions: isAddingToScene(state) ? getSceneAdditions(state.def, state.values, ctx) : [],
    };
  } catch (err) {
    return { reason: `The form can’t make its files: ${(err as Error).message}` };
  }
};

/** The scene JSON's line in "Will create": the new id's list, then each other addition's */
const describeSceneAdditions = (state: DialogState, additions: readonly CreateSceneRef[]) => {
  const [, ...refs] = additions;
  const others = refs.map(({ list, id }) => `${id} to ${list}`).join(', ');
  return `${state.sceneFile} (the id added to ${state.def.sceneList}${others ? `; ${others} unless listed` : ''})`;
};

/** The "Will create" list: each path, or why there's none yet */
const drawWillCreate = (state: DialogState) => {
  const list = state.willCreate;
  if (!list) return;
  const result = getWrites(state);
  const items = 'writes' in result ? result.writes.map((write) => write.path) : [result.reason];
  if ('writes' in result && result.additions.length) {
    items.push(describeSceneAdditions(state, result.additions));
  }
  list.toggleAttribute('data-empty', !('writes' in result));
  list.replaceChildren(
    ...items.map((text) => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    })
  );
};

/** After any write: the fields' shows and hides, and the list */
const onValuesChange = (state: DialogState, field?: CreateFieldHandle | null) => {
  // A server's error on the field is about the value it had; the path is the id's and the
  // folder's together (a file at it, a layout rule)
  const isPathField = field === state.idField || field === state.folderField;
  for (const changed of isPathField ? [state.idField, state.folderField] : [field]) {
    changed?.setError(null);
  }
  state.form?.refresh();
  drawWillCreate(state);
};

/** The Create buttons' states: busy, or off with their reasons */
const syncButtons = (state: DialogState, isBusy = false) => {
  state.createButton?.setDisabled(
    isBusy || !!state.createOffReason,
    state.createOffReason ?? undefined
  );
  const openReason = state.createOffReason ?? state.openOffReason;
  state.openButton?.setDisabled(
    isBusy || openReason !== null,
    openReason === undefined ? 'Asking the dev server for the editor…' : openReason ?? undefined
  );
};

const setBusy = (state: DialogState, on: boolean) => {
  state.form?.setDisabled(on);
  for (const button of state.buttons) button.setDisabled(on);
  state.createButton?.setLoading(on && !state.openAfter);
  state.openButton?.setLoading(on && state.openAfter);
  syncButtons(state, on);
};

// --- The server's answers ---

const joinErrors = (errors: string[]) => errors.join('; ');

/** A dry run's or a commit's refusal, on the fields it's about, else the form's own error */
const showWriteError = (state: DialogState, writes: DevFileWrite[], err: unknown) => {
  const form = state.form as Form;
  const formErrors: string[] = [];
  const fieldErrors = new Map<CreateFieldHandle, string[]>();
  const addFieldError = (field: CreateFieldHandle | null | undefined, text: string) => {
    if (!field) {
      formErrors.push(text);
      return;
    }
    fieldErrors.set(field, [...(fieldErrors.get(field) ?? []), text]);
  };
  const jsonPath = writes[0]?.path;
  const code = err instanceof DevFilesError ? err.code : null;

  if (code === 'INVALID_SCHEMA') {
    const shown = getShownFields(state.def.fields, state.values);
    for (const file of (err as DevFilesError).details as DevFilesSchemaIssues) {
      for (const issue of file.issues) {
        const field = file.path === jsonPath ? findIssueField(shown, issue.path) : null;
        const where = issue.path ? `${issue.path}: ` : '';
        // An item's field isn't told apart by its descriptor: the summary names the item
        if (field?.kind === 'records') {
          formErrors.push(
            `${field.label}: ${getRecordIssueText(field, issue.path, issue.message)}`
          );
        } else if (field) addFieldError(state.handles.get(field), issue.message);
        else formErrors.push(`${file.path}: ${where}${issue.message}`);
      }
    }
  } else if (code === 'CONFLICT') {
    const created = new Set(writes.filter((w) => w.expectedHash === null).map((w) => w.path));
    for (const { path } of (err as DevFilesError).details as DevFilesConflicts) {
      if (created.has(path)) addFieldError(state.idField, `${path} exists`);
      else formErrors.push(`${path} changed since it was read: create again`);
    }
  } else if (code === 'LAYOUT') {
    for (const { path, message } of (err as DevFilesError).details as DevFilesLayoutIssues) {
      addFieldError(state.folderField, `${path}: ${message}`);
    }
  } else if (code === 'CANCELLED') {
    formErrors.push('Cancelled: nothing was written');
  } else {
    formErrors.push(`Not created: ${(err as Error).message}`);
  }

  for (const [field, errors] of fieldErrors) field.setError(joinErrors(errors));
  form.setError(formErrors.length ? joinErrors(formErrors) : null);
  // The summary with the fields' errors, focused
  form.validate({ focus: true });
};

// --- The submit ---

/** Holds the gatherer's reload (up to its 2 s) until the editor was asked to open the file;
 * the returned function lets it go (and stops listening) */
const holdReload = (path: string) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const removeListener = onDevDataGathered((event) => {
    if (!event.files.includes(path)) return undefined;
    removeListener();
    return held;
  });
  return () => {
    release();
    removeListener();
  };
};

// p844 D1
/** How long a create waits for its gather to leave its scene for the reload (the reload scene's
 * own time to live) */
const RELOAD_SCENE_WAIT_MS = 60_000;

/**
 * Leaves `sceneId` for the reload the gather of `path` sets off: written after the dev files' own
 * listener kept the current scene. It outlives the dialog (the gather comes after the commit's
 * answer, usually after the dialog closed), until that gather or a minute; the returned function
 * stops it (a create that failed).
 */
const keepSceneOnGather = (path: string, sceneId: string | null) => {
  if (!sceneId) return () => {};
  const stop = () => {
    clearTimeout(timer);
    removeListener();
  };
  const removeListener = onDevDataGathered((event) => {
    if (!event.files.includes(path)) return undefined;
    stop();
    if (event.status === 'done' && event.willReload) _keepSceneForReload(Date.now(), sceneId);
    return undefined;
  });
  const timer = setTimeout(stop, RELOAD_SCENE_WAIT_MS);
  return stop;
};

// p842 D8, p843 D3
/** The scene JSON's write: as read now, the new id and the form's scene refs appended to their
 * lists, its hash the write's `expectedHash` (a change on disk before the commit is a `CONFLICT`) */
const readSceneWriteAsync = async (
  state: DialogState,
  additions: readonly CreateSceneRef[]
): Promise<DevFileWrite> => {
  const path = state.sceneFile as string;
  const file = await readDevFile(path);
  if (!file) throw new Error(`the scene JSON ${path} is gone`);
  return { path, json: addToSceneLists(file.json, additions), expectedHash: file.sha256 };
};

/** Checks the writes with the server, then makes them; the dialog closes when they're made */
const createAsync = async (state: DialogState) => {
  const { openAfter } = state;
  const form = state.form as Form;
  for (const field of [...state.handles.values(), state.idField, state.folderField]) {
    field?.setError(null);
  }
  const result = getWrites(state);
  if (!('writes' in result)) {
    state.openAfter = false;
    form.setError(result.reason, { focus: true });
    return;
  }
  const { writes, additions } = result;
  const reloadSceneId = state.def.reloadSceneId?.(state.values, getContext(state)) ?? null;
  const openPath = getCreateOpenPath(state.def, writes);
  setBusy(state, true);
  const releaseReload = holdReload(writes[0].path);
  // Listening before the commit, as the hold: its answer and the gather can come in either order
  const stopKeepingScene = keepSceneOnGather(writes[0].path, reloadSceneId);
  let isWritten = false;
  try {
    if (additions.length) writes.push(await readSceneWriteAsync(state, additions));
    // Closed meanwhile (Escape): nothing more is sent
    if (state.isOpen) await dryRunDevFiles(writes);
    if (state.isOpen) {
      await writeDevFiles(writes);
      isWritten = true;
    }
  } catch (err) {
    releaseReload();
    stopKeepingScene();
    if (!state.isOpen) return;
    state.openAfter = false;
    setBusy(state, false);
    showWriteError(state, writes, err);
    return;
  }
  // Closed during the commit: the gather's toasts tell the rest
  if (!state.isOpen) {
    releaseReload();
    if (!isWritten) stopKeepingScene();
    return;
  }
  const path = writes[0].path;
  const message =
    isAddingToScene(state) && state.sceneId
      ? `${path}, added to ${getSceneName(state.sceneId)}`
      : path;
  addDebugToast({ type: 'success', title: 'Created', message });
  if (openAfter) await openInEditorAsync(openPath);
  try {
    state.onCreated?.({ id: getContext(state).id, paths: writes.map((write) => write.path) });
  } catch (err) {
    lerror('The Create dialog’s onCreated failed', err);
  }
  releaseReload();
  closeDraggableWindow(CREATE_DIALOG_ID);
};

// --- The dialog ---

/** The folder field: the suggestions and the listings, a typed folder kept */
const createEditableFolderField = (state: DialogState) =>
  createComboboxField({
    label: 'Folder',
    target: state.own,
    key: 'folder',
    required: 'Choose a folder',
    hint: 'Under src/app/ or src/toolkit/; a folder that doesn’t exist is made',
    options: () => getCreateFolderOptions(getFolderSuggestions(state)),
    allowCustom: true,
    notFoundText: 'new folder',
    validate: (folder) => validateCreateFolder(folder),
    onChange: (folder) => {
      const normalized = normalizeCreateFolder(folder);
      // Written into the value: the field draws it on the refresh below
      if (normalized !== folder) state.own.folder = normalized;
      listCreateFolder(normalized);
      onValuesChange(state, state.folderField);
    },
  });

/** The id and folder fields, the form's own, the list; the buttons */
const buildContent = (state: DialogState) => {
  const root = CMP({
    class: styles.dialogContent,
    onRemoveCmp: () => {
      state.isOpen = false;
      if (current === state) current = null;
    },
  });
  const formId = `${CREATE_DIALOG_ID}Form`;

  const idField = createTextField({
    label: 'Id',
    target: state.own,
    key: 'id',
    required: 'Enter an id',
    hint: `Letters, digits, _ and -, starting with a letter: the file is <id>${state.def.suffix}`,
    validate: (id) => validateId(state, id),
    live: true,
    onChange: () => {
      syncFixedFolder(state);
      onValuesChange(state, state.idField);
    },
  });
  state.idField = idField;

  const folderField = state.def.isFolderFixed
    ? createTextField({
        label: 'Folder',
        readonly: true,
        get: () => state.own.folder,
        // Drawn by the form's refresh, on each change of the id
        interval: 'refresh',
        hint: `A ${state.def.label.toLowerCase()}’s folder is named by its id`,
      })
    : createEditableFolderField(state);
  state.folderField = folderField;

  const { children, handles } = buildCreateFields(state.def.fields, {
    values: state.values,
    getFolder: () => getContext(state).folder,
    onChange: (field) => onValuesChange(state, state.handles.get(field)),
  });
  state.handles = handles;

  const addToScene = canAddToScene(state)
    ? [
        createCheckbox({
          label: `Add to scene ${getSceneName(state.sceneId as string)}`,
          hint: `Appends the id to ${state.sceneFile}’s ${state.def.sceneList}${
            state.def.sceneRefs ? ', and the assets it names to their lists' : ''
          }`,
          target: state.own,
          key: 'addToScene',
          onChange: () => onValuesChange(state),
        }),
      ]
    : [];

  const willCreate = CMP({ class: styles.willCreate });
  willCreate.add({ tag: 'h3', class: styles.willCreateTitle, text: 'Will create' });
  const list = willCreate.add({ tag: 'ul', class: styles.willCreateList });
  state.willCreate = list.elem as HTMLUListElement;

  const form = createForm({
    id: formId,
    class: styles.form,
    attr: { 'aria-label': `New ${state.def.label.toLowerCase()}` },
    onSubmit: () => createAsync(state),
    children: [idField, folderField, ...children, ...addToScene, willCreate],
  });
  state.form = form;
  root.add({ class: styles.panel }).add(form.cmp);

  const footer = root.add({ class: styles.footer });
  const cancel = createButton({
    label: 'Cancel',
    onClick: () => closeDraggableWindow(CREATE_DIALOG_ID),
  });
  const openButton = createButton({
    label: 'Create and open',
    focusableWhenDisabled: true,
    onClick: () => {
      state.openAfter = true;
      if (!form.submit()) state.openAfter = false;
    },
  });
  // Outside the form, its submit through the `form` attribute: Enter in a field submits too
  const createBtn = createButton({
    label: 'Create',
    variant: 'primary',
    type: 'submit',
    focusableWhenDisabled: true,
    attr: { form: formId },
    onClick: () => {
      state.openAfter = false;
    },
  });
  state.openButton = openButton;
  state.createButton = createBtn;
  state.buttons = [cancel];
  footer.add({ class: styles.footerGap });
  footer.add(cancel.cmp);
  footer.add(openButton.cmp);
  footer.add(createBtn.cmp);

  drawWillCreate(state);
  syncButtons(state);
  return root;
};

/** Asks the server whether Create can write and the editor open, after the open */
const checkServerAsync = async (state: DialogState) => {
  const [status, editor] = await Promise.all([getDevFilesStatus(), _getEditorStateAsync()]);
  if (!state.isOpen) return;
  state.createOffReason = status.available ? null : status.message;
  if ('unavailableReason' in editor) {
    state.openOffReason = editor.unavailableReason;
  } else {
    const { mode, urlTemplate } = editor.settings.editor;
    state.openOffReason =
      mode === 'OFF'
        ? 'Opening files is off (Debug tools → Editor)'
        : mode === 'URL' && !urlTemplate
          ? 'The editor setting has no URL template (Debug tools → Editor)'
          : null;
  }
  syncButtons(state);
  if (state.createOffReason) state.form?.setError(`Can’t create: ${state.createOffReason}`);
};

const openNew = (def: CreateFormDef, { preset, onCreated }: CreateDialogOpts) => {
  const sceneId = getCurrentSceneId();
  const sceneFile = getSceneFile(sceneId);
  const sceneFolder = sceneFile ? sceneFile.slice(0, sceneFile.lastIndexOf('/') + 1) : null;
  const index = getDevIndex();
  const values = getCreateInitialValues(def, preset);
  // Checked by default: the new asset goes into the scene it's made for
  const own = { id: typeof preset?.id === 'string' ? preset.id : '', folder: '', addToScene: true };
  const state: DialogState = {
    def,
    values,
    own,
    sceneId,
    sceneFile,
    sceneFolder,
    index,
    initial: '',
    form: null,
    handles: new Map(),
    idField: null,
    folderField: null,
    willCreate: null,
    createButton: null,
    openButton: null,
    buttons: [],
    createOffReason: null,
    openOffReason: undefined,
    openAfter: false,
    isOpen: true,
    onCreated: onCreated ?? null,
  };
  own.folder = normalizeCreateFolder(
    typeof preset?.folder === 'string' && !def.isFolderFixed
      ? preset.folder
      : def.defaultFolder(getContext(state))
  );
  state.initial = snapshot(state);
  current = state;
  void prefetchCreateFolders();
  openDialog({
    id: CREATE_DIALOG_ID,
    title: `Create ${def.label.toLowerCase()}`,
    size: { w: 640, h: 640 },
    isDebugWindow: true,
    closeOnEscape: true,
    removeOnClose: true,
    content: () => buildContent(state),
  });
  void checkServerAsync(state);
};

/** Brings the open dialog back: the focus on its id */
const focusOpen = (state: DialogState) => {
  state.idField?.focus();
};

/** Asks whether the open dialog's values go, for another type or a preset */
const askDiscard = (state: DialogState, onDiscard: () => void) => {
  const close = () => closeDraggableWindow(DISCARD_DIALOG_ID);
  openDialog({
    id: DISCARD_DIALOG_ID,
    title: `Discard the new ${state.def.label.toLowerCase()}?`,
    size: { w: 420, h: 200 },
    isDebugWindow: true,
    alert: true,
    closeOnEscape: true,
    removeOnClose: true,
    initialFocus: `.${styles.keepButton}`,
    content: () => {
      const root = CMP({ class: styles.dialogContent });
      root.add({
        tag: 'p',
        class: styles.panel,
        text: 'The Create dialog has values you typed. Discard them and start another?',
      });
      const footer = root.add({ class: styles.footer });
      footer.add({ class: styles.footerGap });
      footer.add(
        createButton({
          label: 'Keep editing',
          class: styles.keepButton,
          onClick: () => {
            close();
            focusOpen(state);
          },
        }).cmp
      );
      footer.add(
        createButton({
          label: 'Discard',
          variant: 'danger',
          onClick: () => {
            close();
            onDiscard();
          },
        }).cmp
      );
      return root;
    },
  });
};

/**
 * `openCreateDialog` (its JSDoc): one dialog at a time; the same type without a preset brings the
 * open one back (with `onCreated`, the latest opener's), another (or a preset) replaces it, asking
 * first when it has values typed.
 */
export const _openCreateDialog = (def: CreateFormDef, opts: CreateDialogOpts = {}) => {
  const open = current?.isOpen && getDraggableWindow(CREATE_DIALOG_ID) ? current : null;
  if (!open) {
    openNew(def, opts);
    return;
  }
  if (open.def === def && !opts.preset) {
    if (opts.onCreated) open.onCreated = opts.onCreated;
    focusOpen(open);
    return;
  }
  const replace = () => {
    closeDraggableWindow(CREATE_DIALOG_ID);
    openNew(def, opts);
  };
  if (isDirty(open)) askDiscard(open, replace);
  else replace();
};
