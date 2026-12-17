// p383 Phase 4 (section 2)
/**
 * The animation editor's metadata edits: a clip's markers, notifies, contacts or speed in a clip
 * set written into the draft (`_dbg__ClipDraft.ts`, `AEK_debugAnimEditor`'s `drafts`), each gesture
 * one undo entry in the view's bucket (`animationEditor.setMetadata`, `'perScene'` recorded in the
 * editor view, as `materialEditor.setValue`), its payload the kind's whole value before and after.
 * The view gives its state and what it does on a change through the hooks of
 * {@link registerClipDraftEdits}, so this module imports nothing of it.
 */
import {
  _recordOrCoalesceUndoRedoAction,
  _recordUndoRedoAction,
  _registerUndoRedoActionHandler,
} from '../../../../debug/_dbg__UndoRedo';
import type { ClipSetDef } from '../../graph/AnimGraphTypes';
import { type EditorClipRef, getClipKey } from './_dbg__AnimationEditorAssets';
import {
  applyClipDraft,
  type ClipDrafts,
  getClipDraft,
  isSameMetadataValue,
  type MetadataKind,
  type MetadataValue,
  type MetadataValues,
  pruneClipDrafts,
  setClipDraftValue,
} from './_dbg__ClipDraft';
import { getFileMetadata } from './_dbg__ClipMetadata';

export const UNDO_SET_METADATA = 'animationEditor.setMetadata';

/** What an edit's undo entry holds: plain JSON. */
export type SetMetadataPayload = {
  setId: string;
  clip: EditorClipRef;
  kind: MetadataKind;
  /** The kind's whole value before and after (a list, or the speed, null for none) */
  prev: MetadataValue;
  next: MetadataValue;
};

/** What the edits need of the view. */
export type ClipDraftHooks = {
  /** The saved state's drafts, edited in place */
  getDrafts: () => ClipDrafts;
  /** Writes the saved state */
  persist: () => void;
  /** The project's clip sets, as their files hold them */
  getClipSets: () => Readonly<Record<string, ClipSetDef>> | undefined;
  /** A clip's metadata in a set changed: an edit, or an undo or a redo (`isUndo`), which shows it
   * when it isn't shown */
  onChange: (setId: string, clip: EditorClipRef, isUndo: boolean) => void;
};

let hooks: ClipDraftHooks | null = null;

/** A clip key's clip: its import before the first `/` (an import id has none), its name after */
const parseClipKey = (key: string): EditorClipRef => {
  const at = key.indexOf('/');
  return { importId: key.slice(0, at), name: key.slice(at + 1) };
};

/**
 * What a clip set's file holds for a clip, null when the set or the clip is gone. A bare name in a
 * set without an `importId` is the instance's own import's, so the clip's own import is the model
 * it resolves on.
 */
const getFileValues = (setId: string, clip: EditorClipRef): MetadataValues | null =>
  getFileMetadata(hooks?.getClipSets()?.[setId], clip.importId, getClipKey(clip));

/**
 * A clip's metadata in a clip set as the editor shows it, the draft over the file's; null when the
 * set doesn't name the clip.
 */
export const getEditedMetadata = (setId: string, clip: EditorClipRef): MetadataValues | null => {
  const file = getFileValues(setId, clip);
  if (!file || !hooks) return file;
  return applyClipDraft(file, getClipDraft(hooks.getDrafts(), setId, getClipKey(clip)));
};

/** Whether a clip's metadata in a set has edits not yet saved. */
export const hasClipDraft = (setId: string, clip: EditorClipRef) =>
  Boolean(hooks && getClipDraft(hooks.getDrafts(), setId, getClipKey(clip)));

/** Writes a kind's value into the draft (out of it when it's the file's) and saves the state */
const writeValue = (
  setId: string,
  clip: EditorClipRef,
  kind: MetadataKind,
  value: MetadataValue
) => {
  const file = getFileValues(setId, clip);
  if (!hooks || !file) return false;
  setClipDraftValue(hooks.getDrafts(), setId, getClipKey(clip), kind, value, file[kind]);
  hooks.persist();
  return true;
};

/** An edit of a clip's metadata in a clip set, for {@link editClipMetadata}. */
export type ClipMetadataEdit<K extends MetadataKind = MetadataKind> = {
  setId: string;
  clip: EditorClipRef;
  kind: K;
  /** The kind's whole new value */
  value: MetadataValue<K>;
  /** The history's text after the clip's name ("move footL") */
  label: string;
  /** The value before the gesture, when the edit ends one that showed itself meanwhile (the
   * timeline's `onChange` with `last`); without it the value shown before this call */
  prev?: MetadataValue<K>;
  /** Merges the ticks of one drag (a field's) into one entry: the edited field */
  coalesceKey?: string;
};

/**
 * Sets a kind of a clip's metadata in a clip set, in the draft, recorded for undo (one entry, or the
 * ticks with one `coalesceKey` merged), then tells the view.
 * @returns whether it was written: false for a set that doesn't name the clip, or before the view's
 * registration
 */
export const editClipMetadata = <K extends MetadataKind>(edit: ClipMetadataEdit<K>) => {
  const { setId, clip, kind, value, label, coalesceKey } = edit;
  const shown = getEditedMetadata(setId, clip);
  if (!shown) return false;
  const prev = edit.prev ?? shown[kind];
  if (!writeValue(setId, clip, kind, value)) return false;
  if (!isSameMetadataValue(kind, prev, value)) {
    const payload: SetMetadataPayload = {
      setId,
      clip: { importId: clip.importId, name: clip.name },
      kind,
      prev,
      next: value,
    };
    const text = `${clip.name}: ${label}`;
    if (coalesceKey === undefined) _recordUndoRedoAction(UNDO_SET_METADATA, text, payload);
    else {
      _recordOrCoalesceUndoRedoAction(
        UNDO_SET_METADATA,
        text,
        payload,
        `${setId}/${getClipKey(clip)}/${kind}/${coalesceKey}`
      );
    }
  }
  hooks?.onChange(setId, clip, false);
  return true;
};

/** Applies an undo entry's value: a gone set or clip throws, so the history's pointer stays */
const applyRecorded = ({ setId, clip, kind }: SetMetadataPayload, value: MetadataValue) => {
  if (!writeValue(setId, clip, kind, value)) {
    throw new Error(`"${clip.name}" isn't in the clip set "${setId}" any more`);
  }
  hooks?.onChange(setId, clip, true);
};

/**
 * Gives the edits the view's state and hooks, takes out of the drafts what the files now hold (a
 * save, a file edited by hand) and registers the edits' undo handler: the view's registration.
 */
export const registerClipDraftEdits = (next: ClipDraftHooks) => {
  hooks = next;
  const before = JSON.stringify(next.getDrafts());
  pruneClipDrafts(next.getDrafts(), (setId, key) => getFileValues(setId, parseClipKey(key)));
  if (JSON.stringify(next.getDrafts()) !== before) next.persist();
  _registerUndoRedoActionHandler<SetMetadataPayload>(
    UNDO_SET_METADATA,
    {
      undo: (payload) => applyRecorded(payload, payload.prev),
      redo: (payload) => applyRecorded(payload, payload.next),
    },
    'perScene'
  );
};
