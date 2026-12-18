// p387 Phase 2 (section 1), N1
/**
 * The animation editor's edits of rigs, clip sets and graphs: each a value replaced at a JSON path
 * in the asset's document draft (`_dbg__AssetDraft.ts`, `AEK_debugAnimEditor`'s `assetDrafts`),
 * one undo entry in the view's bucket (`animationEditor.editAsset`, `'perScene'` recorded in the
 * editor view, as `animationEditor.setMetadata`) holding the path and the value there before and
 * after, a field's drag merged (`coalesceKey`). An undo or a redo first checks the value at its path
 * is still the one it left, else throws, so the history's pointer stays (a file changed under it, a
 * later edit of the whole array). "Discard the draft" is one entry too (`animationEditor.discardDraft`),
 * its undo the whole draft back. An edit of a saved asset begins a draft again over the file.
 * The view gives its state and what it does on a change through the hooks of
 * {@link registerAssetEdits}, so this module imports nothing of it.
 */
import {
  _recordOrCoalesceUndoRedoAction,
  _recordUndoRedoAction,
  _registerUndoRedoActionHandler,
} from '../../../../debug/_dbg__UndoRedo';
import { lwarn } from '../../../../utils/Logger';
import {
  ASSET_DRAFT_LABELS,
  type AssetDraft,
  type AssetDrafts,
  type AssetDraftType,
  type DraftedTables,
  formatJsonPath,
  getAssetDocument,
  getAssetDraft,
  isSameJson,
  type Json,
  type JsonPath,
  pruneAssetDrafts,
  readJsonPath,
  setDraftValue,
  toFileJson,
} from './_dbg__AssetDraft';

export const UNDO_EDIT_ASSET = 'animationEditor.editAsset';
export const UNDO_DISCARD_DRAFT = 'animationEditor.discardDraft';

/** What an edit's undo entry holds: plain JSON, the smallest subtree that changed. */
export type EditAssetPayload = {
  type: AssetDraftType;
  id: string;
  path: JsonPath;
  /** The value at the path before the edit and after it, `[]` for no key there (JSON has no
   * undefined: the history stores its payloads as JSON) */
  prev: JsonSlot;
  next: JsonSlot;
};

/** A value or none, as JSON keeps it. */
export type JsonSlot = [] | [unknown];

const toSlot = (value: unknown): JsonSlot => (value === undefined ? [] : [value]);
const fromSlot = (slot: JsonSlot) => (slot.length ? slot[0] : undefined);

/** What a discard's undo entry holds: the draft as it was. */
export type DiscardDraftPayload = { type: AssetDraftType; id: string; draft: AssetDraft };

/** What the edits need of the view. */
export type AssetEditHooks = {
  /** The saved state's document drafts, edited in place */
  getDrafts: () => AssetDrafts;
  /** Writes the saved state */
  persist: () => void;
  /** The project's data as the files hold it (the development data, no draft over it) */
  getFileData: () => DraftedTables;
  /** An asset's document changed: an edit, a discard, or an undo or a redo of one (`isUndo`) */
  onChange: (type: AssetDraftType, id: string, isUndo: boolean) => void;
};

let hooks: AssetEditHooks | null = null;

/** An asset's JSON as its file has it (the development data's), null when no file has the id. */
export const getFileAssetJson = (type: AssetDraftType, id: string): Json | null => {
  const entry = hooks?.getFileData()[type]?.[id];
  return entry ? toFileJson(entry) : null;
};

/** An asset's document as the editor has it: its draft's, else its file's; null without either. */
export const getAssetJson = (type: AssetDraftType, id: string): Json | null =>
  hooks ? getAssetDocument(hooks.getDrafts(), type, id, getFileAssetJson(type, id)) : null;

/** Whether an asset has edits not yet saved. */
export const hasAssetDraft = (type: AssetDraftType, id: string) =>
  Boolean(hooks && getAssetDraft(hooks.getDrafts(), type, id));

/** An edit of an asset's document, for {@link editAsset}. */
export type AssetEdit = {
  type: AssetDraftType;
  id: string;
  /** Where the value goes; an array's item is replaced, an array edited whole to add or remove one */
  path: JsonPath;
  /** The new value (copied), undefined to take an object's key out */
  value: unknown;
  /** The history's text after the asset's id ("rename weaponR") */
  label: string;
  /** Merges the ticks of one drag (a field's) into one entry: the edited field */
  coalesceKey?: string;
};

/** Writes a value at a path into the draft and saves the state: throws as `setDraftValue` */
const writeValue = (type: AssetDraftType, id: string, path: JsonPath, value: unknown) => {
  const file = getFileAssetJson(type, id);
  if (!hooks || !file) throw new Error(`no file has the ${ASSET_DRAFT_LABELS[type]} "${id}"`);
  setDraftValue(hooks.getDrafts(), type, id, file, path, value);
  hooks.persist();
};

/**
 * Sets a value in an asset's document, in its draft, recorded for undo as one entry (or the ticks
 * with one `coalesceKey` merged), then tells the view. A value already there records nothing.
 * @returns why it wasn't written (no file has the asset, a path that leads nowhere, before the
 * view's registration), null when it was or had nothing to change
 */
export const editAsset = (edit: AssetEdit): string | null => {
  const { type, id, path, label, coalesceKey } = edit;
  const doc = getAssetJson(type, id);
  if (!doc) return `No file has the ${ASSET_DRAFT_LABELS[type]} "${id}"`;
  const prev = structuredClone(readJsonPath(doc, path));
  const next = edit.value === undefined ? undefined : structuredClone(edit.value);
  if (isSameJson(prev, next)) return null;
  try {
    writeValue(type, id, path, next);
  } catch (err) {
    return `${formatJsonPath(path)}: ${(err as Error).message}`;
  }
  const payload: EditAssetPayload = {
    type,
    id,
    path: [...path],
    prev: toSlot(prev),
    next: toSlot(next),
  };
  const text = `${id}: ${label}`;
  if (coalesceKey === undefined) _recordUndoRedoAction(UNDO_EDIT_ASSET, text, payload);
  else {
    const key = `${type}/${id}/${formatJsonPath(path)}/${coalesceKey}`;
    _recordOrCoalesceUndoRedoAction(UNDO_EDIT_ASSET, text, payload, key);
  }
  hooks?.onChange(type, id, false);
  return null;
};

/**
 * Discards an asset's draft, its document the file's again, recorded for undo as one entry (its
 * undo puts the whole draft back), then tells the view.
 * @returns whether it had a draft
 */
export const discardAssetDraft = (type: AssetDraftType, id: string) => {
  const draft = hooks && getAssetDraft(hooks.getDrafts(), type, id);
  if (!hooks || !draft) return false;
  delete hooks.getDrafts()[type][id];
  hooks.persist();
  const payload: DiscardDraftPayload = { type, id, draft: structuredClone(draft) };
  _recordUndoRedoAction(UNDO_DISCARD_DRAFT, `${id}: discard the draft`, payload);
  hooks.onChange(type, id, false);
  return true;
};

/** Applies an undo entry's value where the other one still is; anything else throws, so the
 * history's pointer stays */
const applyRecorded = (payload: EditAssetPayload, was: JsonSlot, becomes: JsonSlot) => {
  const from = fromSlot(was);
  const to = fromSlot(becomes);
  const { type, id, path } = payload;
  const doc = getFileAssetJson(type, id) && getAssetJson(type, id);
  const where = `${ASSET_DRAFT_LABELS[type]} "${id}"`;
  if (!doc) throw new Error(`No file has the ${where} any more`);
  if (!isSameJson(readJsonPath(doc, path), from)) {
    throw new Error(`The ${where} changed at ${formatJsonPath(path)} since`);
  }
  writeValue(type, id, path, structuredClone(to));
  hooks?.onChange(type, id, true);
};

/** Puts a discarded draft back, or takes it out again; a draft made since throws */
const applyDiscard = ({ type, id, draft }: DiscardDraftPayload, isUndo: boolean) => {
  if (!hooks) throw new Error('The animation editor isn’t registered');
  const drafts = hooks.getDrafts();
  const now = getAssetDraft(drafts, type, id);
  const where = `${ASSET_DRAFT_LABELS[type]} "${id}"`;
  if (isUndo) {
    if (now) throw new Error(`The ${where} has been edited since`);
    drafts[type][id] = structuredClone(draft);
  } else {
    if (!now || !isSameJson(now.json, draft.json)) {
      throw new Error(`The ${where}'s draft changed since`);
    }
    delete drafts[type][id];
  }
  hooks.persist();
  hooks.onChange(type, id, true);
};

/**
 * Gives the edits the view's state and hooks, takes out of the drafts those the files now hold (a
 * save, a file edited by hand to the draft) and those whose file is gone (warned), and registers
 * the edits' undo handlers: the view's registration.
 */
export const registerAssetEdits = (next: AssetEditHooks) => {
  hooks = next;
  const pruned = pruneAssetDrafts(next.getDrafts(), getFileAssetJson);
  for (const { type, id, reason } of pruned) {
    if (reason === 'GONE') {
      lwarn(
        `Animation editor: the ${ASSET_DRAFT_LABELS[type]} "${id}" has no file any more, its draft is dropped`
      );
    }
  }
  if (pruned.length) next.persist();
  _registerUndoRedoActionHandler<EditAssetPayload>(
    UNDO_EDIT_ASSET,
    {
      undo: (payload) => applyRecorded(payload, payload.next, payload.prev),
      redo: (payload) => applyRecorded(payload, payload.prev, payload.next),
    },
    'perScene'
  );
  _registerUndoRedoActionHandler<DiscardDraftPayload>(
    UNDO_DISCARD_DRAFT,
    {
      undo: (payload) => applyDiscard(payload, true),
      redo: (payload) => applyDiscard(payload, false),
    },
    'perScene'
  );
};
