// The Create dialog (p842 D3, D8): a registered form's id, folder and fields in a kit form, "Add to
// scene" (the new id appended to the current scene JSON's list, in the same commit), the files it
// will create listed live, and Create / Create and open. A submit runs the form's checks, the
// dev file server's dry run (its schema issues on their fields, a taken path on the id, a layout
// refusal on the folder), then the writes (through "Confirm writes" when it's on), a toast, the
// editor for "Create and open", and closes; the gatherer's reload follows, held until the editor
// was asked. One dialog at a time. A scene entry form's (p845 D6) has no folder or "Add to scene":
// its entry is appended to the current scene JSON's list, in one write against the file as read.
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
import { readDebugCameraTarget } from '../../kernel/camera/debug/CameraDebugStorage';
import { lerror } from '../../utils/Logger';
import { addDebugToast } from '../DebuggerGUI';
import type {
  CreateContext,
  CreateDialogOpts,
  CreateField,
  CreateFileFormDef,
  CreateFormDef,
  CreateSceneEntry,
  CreateSceneEntryFormDef,
  CreateSceneRef,
  CreateValues,
} from '../CreateForms';
import {
  DevFilesError,
  dryRunDevFiles,
  getDevFilesStatus,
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
import { _getEditorStateAsync } from '../_dbg__OpenInEditor';
import { findSceneFile, getDevScene } from '../_dbg__SaveEntries';
import { buildCreateFields, type CreateFieldHandle } from './_dbg__CreateFields';
import {
  addSceneEntry,
  addToSceneLists,
  buildCreateWrites,
  findIssueField,
  getCreateInitialValues,
  getCreateOpenPath,
  getCreatePath,
  getRecordIssueText,
  getSceneAdditions,
  getSceneEntryIds,
  getSceneEntryIssuePath,
  getShownFields,
  isSceneEntryForm,
  normalizeCreateFolder,
  validateCreateFolder,
  validateCreateId,
  validateSceneEntryId,
} from './_dbg__CreateFiles';
import { askCreateDiscard } from './_dbg__CreateDiscard';
import { holdReload, keepSceneOnGather } from './_dbg__CreateReload';
import {
  getCreateFolderOptions,
  listCreateFolder,
  prefetchCreateFolders,
} from './_dbg__CreateFolders';
import { getDevIndex } from './_dbg__IdPicker';
import styles from './CreateDialog.module.scss';

/** The dialog's id */
export const CREATE_DIALOG_ID = 'aekCreate';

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
  /** Where a new scene object goes (`CreateContext.viewTarget`), read at the open */
  viewTarget: CreateContext['viewTarget'];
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

/** The form as a file form's, null for a scene entry form */
const getFileForm = (state: DialogState): CreateFileFormDef | null =>
  isSceneEntryForm(state.def) ? null : state.def;

/** The form as a scene entry form's, null for a file form */
const getEntryForm = (state: DialogState): CreateSceneEntryFormDef | null =>
  isSceneEntryForm(state.def) ? state.def : null;

// p846 D4: a scene entry too
/** "Add to scene" is offered: a file form has a scene list or a scene entry, and the scene a JSON
 * file (D8) */
const canAddToScene = (state: DialogState) => {
  const def = getFileForm(state);
  return Boolean((def?.sceneList || def?.sceneEntry) && state.sceneFile);
};

/** Whether the scene JSON gets the new id: offered and checked */
const isAddingToScene = (state: DialogState) => canAddToScene(state) && state.own.addToScene;

/** The context as the dialog has it now (the id trimmed, the folder normalized) */
const getContext = (state: DialogState): CreateContext => ({
  sceneId: state.sceneId,
  sceneFolder: state.sceneFolder,
  index: state.index,
  folder: normalizeCreateFolder(state.own.folder),
  id: state.own.id.trim(),
  viewTarget: state.viewTarget,
});

// p844 D1
/** A fixed folder (`isFolderFixed`): the form's default with the id typed */
const syncFixedFolder = (state: DialogState) => {
  const def = getFileForm(state);
  if (def?.isFolderFixed) {
    state.own.folder = normalizeCreateFolder(def.defaultFolder(getContext(state)));
  }
};

const snapshot = (state: DialogState) => JSON.stringify([state.own, state.values]);

const isDirty = (state: DialogState) => snapshot(state) !== state.initial;

/** The folder field's suggestions: the form's default, the scene's folder, the form's others */
const getFolderSuggestions = (state: DialogState, def: CreateFileFormDef) => {
  const ctx = getContext(state);
  return [
    def.defaultFolder(ctx),
    ...(ctx.sceneFolder ? [ctx.sceneFolder] : []),
    ...(def.suggestedFolders?.(ctx) ?? []),
  ];
};

/** Why the id can't be the new file's (the form's checks, a file at its path), or a new scene
 * entry's (taken in the scene) */
const validateId = (state: DialogState, id: string) => {
  const entryForm = getEntryForm(state);
  if (entryForm) {
    const scene = state.sceneId ? getDevScene(state.sceneId) : undefined;
    return validateSceneEntryId(entryForm, scene, id.trim());
  }
  const def = state.def as CreateFileFormDef;
  const ctx = getContext(state);
  const error = validateCreateId(def, state.index, id.trim());
  if (error) return error;
  const path = getCreatePath(def, ctx);
  const existing = state.index.find((row) => row.sourcePath === path);
  return existing ? `${path} exists` : null;
};

// p845 D6
/** A scene entry form's entry for the values now, or why there's none yet */
const getEntry = (
  state: DialogState,
  def: CreateSceneEntryFormDef
): { entry: Record<string, unknown> } | { reason: string } => {
  if (!state.sceneFile) return { reason: 'The scene has no JSON file' };
  if (validateId(state, state.own.id)) return { reason: 'An id first' };
  try {
    return { entry: def.toEntry(state.values, getContext(state)) };
  } catch (err) {
    return { reason: `The form can’t make its entry: ${(err as Error).message}` };
  }
};

// p846 D4
/** What "Add to scene" writes into the scene JSON: the ids appended to their lists, and a
 * `sceneEntry` form's entry */
type SceneAdditions = { additions: CreateSceneRef[]; entry: CreateSceneEntry | null };

/** The writes for the values now and what "Add to scene" appends (none while it's off), or why
 * there are none yet (a `sceneEntry` form's entry id taken in its list among them) */
const getWrites = (
  state: DialogState
): ({ writes: DevFileWrite[] } & SceneAdditions) | { reason: string } => {
  const def = state.def as CreateFileFormDef;
  const ctx = getContext(state);
  if (validateCreateId(def, state.index, ctx.id) || validateCreateFolder(ctx.folder)) {
    return { reason: 'An id and a folder first' };
  }
  let result: { writes: DevFileWrite[] } & SceneAdditions;
  try {
    const isAdding = isAddingToScene(state);
    result = {
      writes: buildCreateWrites(def, state.values, ctx),
      additions: isAdding ? getSceneAdditions(def, state.values, ctx) : [],
      entry: isAdding ? def.sceneEntry?.(state.values, ctx) ?? null : null,
    };
  } catch (err) {
    return { reason: `The form can’t make its files: ${(err as Error).message}` };
  }
  const { entry } = result;
  const scene = state.sceneId ? getDevScene(state.sceneId) : undefined;
  if (entry && getSceneEntryIds(scene, entry.list).includes(entry.entry.id)) {
    return {
      reason: `“${entry.entry.id}” is taken in the scene’s ${entry.list}: another id, or no Add to scene`,
    };
  }
  return result;
};

/** The scene JSON's line in "Will create": the new id's list (or the entry's), then each other
 * addition's */
const describeSceneAdditions = (state: DialogState, { additions, entry }: SceneAdditions) => {
  const refs = entry ? additions : additions.slice(1);
  const others = refs.map(({ list, id }) => `${id} to ${list}`).join(', ');
  const own = entry
    ? `an entry in ${entry.list}`
    : `the id added to ${getFileForm(state)?.sceneList}`;
  return `${state.sceneFile} (${own}${others ? `; ${others} unless listed` : ''})`;
};

/** The "Will create" list's lines (each path, a scene entry form's scene JSON), or why there are
 * none yet */
const getWillCreateItems = (state: DialogState): { items: string[]; isEmpty: boolean } => {
  const entryForm = getEntryForm(state);
  if (entryForm) {
    const result = getEntry(state, entryForm);
    return 'entry' in result
      ? { items: [`${state.sceneFile} (an entry in ${entryForm.entryList})`], isEmpty: false }
      : { items: [result.reason], isEmpty: true };
  }
  const result = getWrites(state);
  if (!('writes' in result)) return { items: [result.reason], isEmpty: true };
  const items = result.writes.map((write) => write.path);
  if (result.additions.length || result.entry) items.push(describeSceneAdditions(state, result));
  return { items, isEmpty: false };
};

/** The "Will create" list: each path, or why there's none yet */
const drawWillCreate = (state: DialogState) => {
  const list = state.willCreate;
  if (!list) return;
  const { items, isEmpty } = getWillCreateItems(state);
  list.toggleAttribute('data-empty', isEmpty);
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

/**
 * A dry run's or a commit's refusal, on the fields it's about, else the form's own error.
 * @param entryIndex a scene entry form's: its entry's index in the scene JSON's list, where its
 *   fields' schema issues are
 */
const showWriteError = (
  state: DialogState,
  writes: DevFileWrite[],
  err: unknown,
  entryIndex?: number
) => {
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
  const entryForm = getEntryForm(state);
  /** The path in the form's own JSON of an issue in a written file, or null when it's elsewhere */
  const toFormPath = (path: string, issuePath: string) => {
    if (path !== jsonPath) return null;
    return entryForm && entryIndex !== undefined
      ? getSceneEntryIssuePath(entryForm.entryList, entryIndex, issuePath)
      : issuePath;
  };

  if (code === 'INVALID_SCHEMA') {
    const shown = getShownFields(state.def.fields, state.values);
    for (const file of (err as DevFilesError).details as DevFilesSchemaIssues) {
      for (const issue of file.issues) {
        const formPath = toFormPath(file.path, issue.path);
        if (entryForm && formPath === 'id') {
          addFieldError(state.idField, issue.message);
          continue;
        }
        const field = formPath !== null ? findIssueField(shown, formPath) : null;
        const where = issue.path ? `${issue.path}: ` : '';
        // An item's field isn't told apart by its descriptor: the summary names the item
        if (field?.kind === 'records') {
          formErrors.push(
            `${field.label}: ${getRecordIssueText(field, formPath ?? issue.path, issue.message)}`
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

// p842 D8, p843 D3
/** The scene JSON's write: as read now, the new id and the form's scene refs appended to their
 * lists and a `sceneEntry` form's entry to its list, its hash the write's `expectedHash` (a change
 * on disk before the commit is a `CONFLICT`) */
const readSceneWriteAsync = async (
  state: DialogState,
  { additions, entry }: SceneAdditions
): Promise<DevFileWrite> => {
  const path = state.sceneFile as string;
  const file = await readDevFile(path);
  if (!file) throw new Error(`the scene JSON ${path} is gone`);
  const listed = addToSceneLists(file.json, additions);
  const json = entry
    ? addSceneEntry(listed, state.sceneId as string, entry.list, entry.entry).json
    : listed;
  return { path, json, expectedHash: file.sha256 };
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
  const { writes } = result;
  const def = state.def as CreateFileFormDef;
  const reloadSceneId = def.reloadSceneId?.(state.values, getContext(state)) ?? null;
  const openPath = getCreateOpenPath(def, writes);
  setBusy(state, true);
  const releaseReload = holdReload(writes[0].path);
  // Listening before the commit, as the hold: its answer and the gather can come in either order
  const stopKeepingScene = keepSceneOnGather(writes[0].path, reloadSceneId);
  let isWritten = false;
  try {
    if (result.additions.length || result.entry) {
      writes.push(await readSceneWriteAsync(state, result));
    }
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

// p845 D6
/** A scene entry form's submit: the scene JSON read, the entry appended, the dry run and the
 * write; the gather's reload comes back to the scene */
const createEntryAsync = async (state: DialogState, def: CreateSceneEntryFormDef) => {
  const { openAfter } = state;
  const form = state.form as Form;
  for (const field of [...state.handles.values(), state.idField]) field?.setError(null);
  const result = getEntry(state, def);
  if (!('entry' in result)) {
    state.openAfter = false;
    form.setError(result.reason, { focus: true });
    return;
  }
  const path = state.sceneFile as string;
  const id = getContext(state).id;
  setBusy(state, true);
  const releaseReload = holdReload(path);
  let writes: DevFileWrite[] = [];
  let entryIndex: number | undefined;
  try {
    const file = await readDevFile(path);
    if (!file) throw new Error(`the scene JSON ${path} is gone`);
    const added = addSceneEntry(file.json, state.sceneId as string, def.entryList, result.entry);
    entryIndex = added.index;
    writes = [{ path, json: added.json, expectedHash: file.sha256 }];
    if (state.isOpen) await dryRunDevFiles(writes);
    if (state.isOpen) await writeDevFiles(writes);
  } catch (err) {
    releaseReload();
    if (!state.isOpen) return;
    state.openAfter = false;
    setBusy(state, false);
    showWriteError(state, writes, err, entryIndex);
    return;
  }
  if (!state.isOpen) {
    releaseReload();
    return;
  }
  const sceneName = getSceneName(state.sceneId as string);
  addDebugToast({
    type: 'success',
    title: 'Created',
    message: `${id} in ${sceneName}’s ${def.entryList}`,
  });
  if (openAfter) await openInEditorAsync(path, { search: `"id": ${JSON.stringify(id)}` });
  try {
    state.onCreated?.({ id, paths: [path] });
  } catch (err) {
    lerror('The Create dialog’s onCreated failed', err);
  }
  releaseReload();
  closeDraggableWindow(CREATE_DIALOG_ID);
};

// --- The dialog ---

/** The folder field: the suggestions and the listings, a typed folder kept */
const createEditableFolderField = (state: DialogState, def: CreateFileFormDef) =>
  createComboboxField({
    label: 'Folder',
    target: state.own,
    key: 'folder',
    required: 'Choose a folder',
    hint: 'Under src/app/ or src/toolkit/; a folder that doesn’t exist is made',
    options: () => getCreateFolderOptions(getFolderSuggestions(state, def)),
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

  const fileForm = getFileForm(state);
  const entryForm = getEntryForm(state);
  const idField = createTextField({
    label: 'Id',
    target: state.own,
    key: 'id',
    required: 'Enter an id',
    hint: `Letters, digits, _ and -, starting with a letter: ${
      fileForm ? `the file is <id>${fileForm.suffix}` : 'unique in the scene'
    }`,
    validate: (id) => validateId(state, id),
    live: true,
    onChange: () => {
      syncFixedFolder(state);
      onValuesChange(state, state.idField);
    },
  });
  state.idField = idField;

  // A scene entry has no folder: it goes into the scene JSON
  const folderField = !fileForm
    ? null
    : fileForm.isFolderFixed
      ? createTextField({
          label: 'Folder',
          readonly: true,
          get: () => state.own.folder,
          // Drawn by the form's refresh, on each change of the id
          interval: 'refresh',
          hint: `A ${state.def.label.toLowerCase()}’s folder is named by its id`,
        })
      : createEditableFolderField(state, fileForm);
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
          hint: `${
            fileForm?.sceneEntry
              ? `Appends an entry naming it to ${state.sceneFile}`
              : `Appends the id to ${state.sceneFile}’s ${fileForm?.sceneList}`
          }${fileForm?.sceneRefs ? ', and the assets it names to their lists' : ''}`,
          target: state.own,
          key: 'addToScene',
          onChange: () => onValuesChange(state),
        }),
      ]
    : [];

  const willCreate = CMP({ class: styles.willCreate });
  willCreate.add({
    tag: 'h3',
    class: styles.willCreateTitle,
    text: entryForm ? 'Will change' : 'Will create',
  });
  const list = willCreate.add({ tag: 'ul', class: styles.willCreateList });
  state.willCreate = list.elem as HTMLUListElement;

  const form = createForm({
    id: formId,
    class: styles.form,
    attr: { 'aria-label': `New ${state.def.label.toLowerCase()}` },
    onSubmit: () => (entryForm ? createEntryAsync(state, entryForm) : createAsync(state)),
    children: [
      idField,
      ...(folderField ? [folderField] : []),
      ...children,
      ...addToScene,
      willCreate,
    ],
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
  state.createOffReason = !status.available
    ? status.message
    : getEntryForm(state) && !state.sceneFile
      ? 'the scene has no JSON file (made in code) to add the entry to'
      : null;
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
    viewTarget: sceneId ? readDebugCameraTarget(sceneId) : null,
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
  if (!isSceneEntryForm(def)) {
    own.folder = normalizeCreateFolder(
      typeof preset?.folder === 'string' && !def.isFolderFixed
        ? preset.folder
        : def.defaultFolder(getContext(state))
    );
  }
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
  if (isDirty(open)) askCreateDiscard(open.def.label, replace, () => focusOpen(open));
  else replace();
};
