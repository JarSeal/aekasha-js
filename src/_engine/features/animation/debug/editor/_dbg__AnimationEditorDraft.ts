// p383 Phase 4 (section 2)
/**
 * The animation editor's metadata edits: a clip's markers, notifies, contacts or speed in a clip
 * set written into the draft (`_dbg__ClipDraft.ts`, `AEK_debugAnimEditor`'s `drafts`), each gesture
 * one undo entry in the view's bucket (`animationEditor.setMetadata`, `'perScene'` recorded in the
 * editor view, as `materialEditor.setValue`), its payload the changed kinds' whole values before and
 * after (several at once: "Find the plants" fills the markers, notifies and contacts).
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
  METADATA_KINDS,
  type MetadataValue,
  type MetadataValues,
  pruneClipDrafts,
  setClipDraftValue,
} from './_dbg__ClipDraft';
import { getFileMetadata } from './_dbg__ClipMetadata';

export const UNDO_SET_METADATA = 'animationEditor.setMetadata';
export const UNDO_COPY_METADATA = 'animationEditor.copyMetadata';

/** Some kinds of a clip's metadata, each whole (a list, or the speed, null for none). */
export type MetadataChange = Partial<MetadataValues>;

/** What an edit's undo entry holds: plain JSON. */
export type SetMetadataPayload = {
  setId: string;
  clip: EditorClipRef;
  /** The kinds it changed, as they were before it and after */
  prev: MetadataChange;
  next: MetadataChange;
};

/** What a copy's undo entry holds: each set's kinds before and after. */
export type CopyMetadataPayload = {
  clip: EditorClipRef;
  sets: { setId: string; prev: MetadataChange; next: MetadataChange }[];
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

/** The kinds a change holds */
const listKinds = (change: MetadataChange) => METADATA_KINDS.filter((kind) => kind in change);

/** Writes kinds' values into the draft (out of it where they're the file's) and saves the state */
const writeValues = (setId: string, clip: EditorClipRef, change: MetadataChange) => {
  const file = getFileValues(setId, clip);
  if (!hooks || !file) return false;
  for (const kind of listKinds(change)) {
    const value = change[kind] as MetadataValue;
    setClipDraftValue(hooks.getDrafts(), setId, getClipKey(clip), kind, value, file[kind]);
  }
  hooks.persist();
  return true;
};

/** An edit of a clip's metadata in a clip set, for {@link editClipMetadata}. */
export type ClipMetadataEdit = {
  setId: string;
  clip: EditorClipRef;
  /** The kinds it changes, each's whole new value */
  values: MetadataChange;
  /** The history's text after the clip's name ("move footL") */
  label: string;
  /** Merges the ticks of one drag (a field's) into one entry: the edited field */
  coalesceKey?: string;
};

/**
 * Sets kinds of a clip's metadata in a clip set, in the draft, recorded for undo as one entry (or
 * the ticks with one `coalesceKey` merged), then tells the view. Nothing changed records nothing.
 * @returns whether it was written: false for a set that doesn't name the clip, or before the view's
 * registration
 */
export const editClipMetadata = (edit: ClipMetadataEdit) => {
  const { setId, clip, values, label, coalesceKey } = edit;
  const shown = getEditedMetadata(setId, clip);
  if (!shown) return false;
  const kinds = listKinds(values).filter(
    (kind) => !isSameMetadataValue(kind, shown[kind], values[kind])
  );
  const prev: MetadataChange = {};
  const next: MetadataChange = {};
  for (const kind of kinds) {
    (prev as Record<string, MetadataValue>)[kind] = shown[kind];
    (next as Record<string, MetadataValue>)[kind] = values[kind] as MetadataValue;
  }
  if (!writeValues(setId, clip, next)) return false;
  if (kinds.length) {
    const payload: SetMetadataPayload = {
      setId,
      clip: { importId: clip.importId, name: clip.name },
      prev,
      next,
    };
    const text = `${clip.name}: ${label}`;
    if (coalesceKey === undefined) _recordUndoRedoAction(UNDO_SET_METADATA, text, payload);
    else {
      _recordOrCoalesceUndoRedoAction(
        UNDO_SET_METADATA,
        text,
        payload,
        `${setId}/${getClipKey(clip)}/${coalesceKey}`
      );
    }
  }
  hooks?.onChange(setId, clip, false);
  return true;
};

/**
 * Copies a clip's metadata into other clip sets naming it, in the draft, recorded for undo as one
 * entry, then tells the view about each set. A set that doesn't name the clip, or already has the
 * values, is left out.
 * @param values the kinds to copy, each whole (the shown set's)
 * @returns the sets it changed
 */
export const copyClipMetadata = (
  clip: EditorClipRef,
  setIds: readonly string[],
  values: MetadataChange
): string[] => {
  const sets: CopyMetadataPayload['sets'] = [];
  for (const setId of setIds) {
    const shown = getEditedMetadata(setId, clip);
    if (!shown) continue;
    const kinds = listKinds(values).filter(
      (kind) => !isSameMetadataValue(kind, shown[kind], values[kind])
    );
    if (!kinds.length) continue;
    const prev: MetadataChange = {};
    const next: MetadataChange = {};
    for (const kind of kinds) {
      (prev as Record<string, MetadataValue>)[kind] = shown[kind];
      (next as Record<string, MetadataValue>)[kind] = values[kind] as MetadataValue;
    }
    if (writeValues(setId, clip, next)) sets.push({ setId, prev, next });
  }
  if (!sets.length) return [];
  const ref = { importId: clip.importId, name: clip.name };
  const names = sets.map(({ setId }) => setId).join(', ');
  _recordUndoRedoAction<CopyMetadataPayload>(UNDO_COPY_METADATA, `${clip.name}: copy to ${names}`, {
    clip: ref,
    sets,
  });
  for (const { setId } of sets) hooks?.onChange(setId, clip, false);
  return sets.map(({ setId }) => setId);
};

/** Applies a copy's undo entry: every set first checked, so a gone one throws before any write */
const applyCopy = ({ clip, sets }: CopyMetadataPayload, side: 'prev' | 'next') => {
  const gone = sets.find(({ setId }) => !getFileValues(setId, clip));
  if (gone) throw new Error(`"${clip.name}" isn't in the clip set "${gone.setId}" any more`);
  for (const set of sets) writeValues(set.setId, clip, set[side]);
  for (const { setId } of sets) hooks?.onChange(setId, clip, true);
};

/** Applies an undo entry's value: a gone set or clip throws, so the history's pointer stays */
const applyRecorded = ({ setId, clip }: SetMetadataPayload, values: MetadataChange) => {
  if (!writeValues(setId, clip, values)) {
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
  _registerUndoRedoActionHandler<CopyMetadataPayload>(
    UNDO_COPY_METADATA,
    {
      undo: (payload) => applyCopy(payload, 'prev'),
      redo: (payload) => applyCopy(payload, 'next'),
    },
    'perScene'
  );
};
