// The "Add to scene" dialog (p844 D3): a scene JSON's lists of ids by group, each an id picker over
// the dev index starting with the JSON's ids, its inline items named read only in its hint. Save
// writes the JSON with the lists changed (ids added or removed: the same edit as by hand), against
// its hash as read, after the dev file server's dry run; the gather's reload comes back to the
// scene the page is on. One dialog at a time.
import { CMP } from '../../ui/core/CMP';
import { createButton } from '../../ui/components/Button';
import { createFieldset } from '../../ui/forms/Fieldset';
import { createForm, type Form } from '../../ui/forms/Form';
import { openDialog } from '../../ui/overlays/windows/DialogWindow';
import {
  closeDraggableWindow,
  getDraggableWindow,
} from '../../ui/overlays/windows/DraggableWindow';
import { getCurrentSceneId } from '../../kernel/scene/Scene';
import { addDebugToast } from '../DebuggerGUI';
import type { AddToSceneDialogOpts, CreateField } from '../CreateForms';
import {
  DevFilesError,
  dryRunDevFiles,
  readDevFile,
  writeDevFiles,
  type DevFileWrite,
} from '../DevFiles';
import type { DevFilesSchemaIssues } from '../DevFilesProtocol';
import { findSceneFile, getDevScene } from '../_dbg__SaveEntries';
import { buildCreateFields, type CreateFieldHandle } from './_dbg__CreateFields';
import { findIssueField } from './_dbg__CreateFiles';
import {
  applySceneIdLists,
  getShownSceneIdLists,
  readSceneIdList,
  SCENE_ID_LIST_GROUPS,
  validateSceneIdList,
  type SceneIdList,
} from './_dbg__AddToScene';
import { getDevIndex } from './_dbg__IdPicker';
import styles from './CreateDialog.module.scss';

/** The dialog's id */
export const ADD_TO_SCENE_DIALOG_ID = 'aekAddToScene';

/** One open dialog's scene, file, values and parts */
type DialogState = {
  sceneId: string;
  /** The scene JSON as read, and its hash (the write's `expectedHash`) */
  path: string;
  json: Record<string, unknown>;
  sha256: string;
  /** The lists asked for (none: every one), to tell a second open apart */
  only: readonly string[] | undefined;
  /** Each shown list's ids, as the pickers write them */
  values: Record<string, string[]>;
  fields: CreateField[];
  handles: Map<CreateField, CreateFieldHandle>;
  form: Form | null;
  isOpen: boolean;
};

let current: DialogState | null = null;

const getSceneName = (sceneId: string) => {
  const name = getDevScene(sceneId)?.name;
  return typeof name === 'string' && name ? name : sceneId;
};

/** A list's picker: its ids, its inline items named in its hint, an inline id refused */
const toField = (json: unknown, { list, label, ref }: SceneIdList): CreateField => {
  const { inline } = readSceneIdList(json, list);
  const named = inline.map((id) => id ?? '(no id)').join(', ');
  return {
    key: list,
    kind: 'refList',
    label,
    ref,
    ...(inline.length
      ? {
          hint: `Inline, kept as they are: ${named}. The Æ menu’s save moves them into files of their own.`,
        }
      : {}),
    validate: (value) => validateSceneIdList((value as string[] | undefined) ?? [], inline),
  };
};

/** The scene JSON's write, or null when nothing changed */
const getWrite = (state: DialogState): DevFileWrite | null => {
  const json = applySceneIdLists(state.json, state.values);
  if (JSON.stringify(json) === JSON.stringify(state.json)) return null;
  return { path: state.path, json, expectedHash: state.sha256 };
};

/** A dry run's or a commit's refusal: a schema issue on its list's field, the rest the form's */
const showWriteError = (state: DialogState, err: unknown) => {
  const form = state.form as Form;
  const formErrors: string[] = [];
  const code = err instanceof DevFilesError ? err.code : null;
  if (code === 'INVALID_SCHEMA') {
    for (const file of (err as DevFilesError).details as DevFilesSchemaIssues) {
      for (const issue of file.issues) {
        const field = findIssueField(state.fields, issue.path);
        const handle = field && state.handles.get(field);
        if (handle) handle.setError(issue.message);
        else formErrors.push(`${issue.path || file.path}: ${issue.message}`);
      }
    }
  } else if (code === 'CONFLICT') {
    formErrors.push(`${state.path} changed since it was read: open the dialog again`);
  } else if (code === 'CANCELLED') {
    formErrors.push('Cancelled: nothing was written');
  } else {
    formErrors.push(`Not saved: ${(err as Error).message}`);
  }
  form.setError(formErrors.length ? formErrors.join('; ') : null);
  form.validate({ focus: true });
};

/** Checks the write with the server, then makes it; the dialog closes when it's made */
const saveAsync = async (state: DialogState, buttons: ReturnType<typeof createButton>[]) => {
  const form = state.form as Form;
  for (const handle of state.handles.values()) handle.setError(null);
  const write = getWrite(state);
  if (!write) {
    form.setError('Nothing changed', { focus: true });
    return;
  }
  form.setDisabled(true);
  for (const button of buttons) button.setDisabled(true);
  try {
    if (state.isOpen) await dryRunDevFiles([write]);
    if (state.isOpen) await writeDevFiles([write]);
  } catch (err) {
    if (!state.isOpen) return;
    form.setDisabled(false);
    for (const button of buttons) button.setDisabled(false);
    showWriteError(state, err);
    return;
  }
  if (!state.isOpen) return;
  addDebugToast({ type: 'success', title: 'Scene saved', message: state.path });
  closeDraggableWindow(ADD_TO_SCENE_DIALOG_ID);
};

/** A fieldset per group with lists shown, the footer's buttons */
const buildContent = (state: DialogState, shown: readonly SceneIdList[]) => {
  const root = CMP({
    class: styles.dialogContent,
    onRemoveCmp: () => {
      state.isOpen = false;
      if (current === state) current = null;
    },
  });
  const formId = `${ADD_TO_SCENE_DIALOG_ID}Form`;
  const onChange = (field: CreateField) => {
    state.handles.get(field)?.setError(null);
    state.form?.setError(null);
  };
  const groups = SCENE_ID_LIST_GROUPS.flatMap(({ group, label }) => {
    const lists = shown.filter((one) => one.group === group);
    if (!lists.length) return [];
    const fields = lists.map((one) => toField(state.json, one));
    const { children, handles } = buildCreateFields(fields, {
      values: state.values,
      getFolder: () => '',
      onChange,
    });
    state.fields.push(...fields);
    for (const [field, handle] of handles) state.handles.set(field, handle);
    return [createFieldset({ legend: label, children })];
  });

  const cancel = createButton({
    label: 'Cancel',
    onClick: () => closeDraggableWindow(ADD_TO_SCENE_DIALOG_ID),
  });
  // Outside the form, its submit through the `form` attribute: Enter in a field submits too
  const save = createButton({
    label: 'Save',
    variant: 'primary',
    type: 'submit',
    attr: { form: formId },
  });
  const form = createForm({
    id: formId,
    class: styles.form,
    attr: { 'aria-label': `Add to scene ${getSceneName(state.sceneId)}` },
    onSubmit: () => saveAsync(state, [cancel, save]),
    children: groups,
  });
  state.form = form;
  root.add({ class: styles.panel }).add(form.cmp);
  const footer = root.add({ class: styles.footer });
  footer.add({ class: styles.footerGap });
  footer.add(cancel.cmp);
  footer.add(save.cmp);
  return root;
};

const warn = (message: string) =>
  addDebugToast({ type: 'warning', title: 'Can’t add to the scene', message });

/** Reads the scene JSON, then opens the dialog on it; a scene it can't edit is a toast */
const openNewAsync = async (sceneId: string, only: readonly string[] | undefined) => {
  const file = findSceneFile(sceneId);
  if (!('path' in file)) {
    warn(`${getSceneName(sceneId)}: ${file.unsaveable}`);
    return;
  }
  let read: Awaited<ReturnType<typeof readDevFile>>;
  try {
    read = await readDevFile(file.path);
  } catch (err) {
    warn(`${file.path}: ${(err as Error).message}`);
    return;
  }
  const json = read?.json;
  if (!read || typeof json !== 'object' || json === null || Array.isArray(json)) {
    warn(`${file.path} isn’t there or isn’t a JSON object`);
    return;
  }
  const shown = getShownSceneIdLists(json, getDevIndex(), only);
  if (!shown.length) {
    warn(`No list to add to: ${only?.join(', ') ?? 'none has assets'}`);
    return;
  }
  const state: DialogState = {
    sceneId,
    path: file.path,
    json: json as Record<string, unknown>,
    sha256: read.sha256,
    only,
    values: Object.fromEntries(shown.map(({ list }) => [list, readSceneIdList(json, list).ids])),
    fields: [],
    handles: new Map(),
    form: null,
    isOpen: true,
  };
  current = state;
  openDialog({
    id: ADD_TO_SCENE_DIALOG_ID,
    title: `Add to scene ${getSceneName(sceneId)}`,
    size: { w: 560, h: 640 },
    isDebugWindow: true,
    closeOnEscape: true,
    removeOnClose: true,
    content: () => buildContent(state, shown),
  });
};

/**
 * `openAddToSceneDialog` (its JSDoc): the open one is brought back for the same scene and lists,
 * else replaced (its changes dropped: they're a few picks, and the JSON is read again).
 */
export const _openAddToSceneDialog = async (opts: AddToSceneDialogOpts = {}) => {
  const sceneId = opts.sceneId ?? getCurrentSceneId();
  if (!sceneId) {
    warn('No scene is loaded');
    return;
  }
  const open = current?.isOpen && getDraggableWindow(ADD_TO_SCENE_DIALOG_ID) ? current : null;
  if (open) {
    const isSame =
      open.sceneId === sceneId && JSON.stringify(open.only) === JSON.stringify(opts.lists);
    if (isSame) {
      open.form?.cmp.elem.querySelector<HTMLElement>('input')?.focus();
      return;
    }
    closeDraggableWindow(ADD_TO_SCENE_DIALOG_ID);
  }
  await openNewAsync(sceneId, opts.lists);
};
