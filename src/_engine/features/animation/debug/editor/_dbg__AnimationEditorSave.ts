// p383 Phase 4 (section 4), V3, V9
/**
 * The animation editor's writes into the clip sets' files. Its save source (the Æ menu's "Save
 * scene" and "Save specific data…"): a `GLOBAL` change per clip set with drafts, its file's whole new
 * JSON with the drafts laid over every slot naming each clip (`_dbg__ClipSetSave.ts`), not saveable
 * while the gather would refuse it (its reason the first problems); a save takes the set's drafts
 * out. And "Add to a clip set": a slot for a clip in no set, written at once (a new slot isn't
 * metadata, so it has no draft), the gather's reload then showing the clip in its set.
 */
import { DevFilesError, readDevFile, writeDevFiles } from '../../../../debug/DevFiles';
import { registerSaveSource, type SaveChange } from '../../../../debug/SaveData';
import type { ClipSetDef } from '../../graph/AnimGraphTypes';
import {
  type AnimationEditorData,
  type EditorClipRef,
  getClipKey,
} from './_dbg__AnimationEditorAssets';
import type { ClipDraft, ClipDrafts } from './_dbg__ClipDraft';
import {
  addClipSetSlot,
  applyClipSetDrafts,
  type ClipDurationLookup,
  getClipSetSaveErrors,
  getSlotNameError,
} from './_dbg__ClipSetSave';

export const CLIP_SET_SAVE_SOURCE_ID = 'animationEditor.clipSets';

/** The problems a not saveable change names, the rest counted */
const SHOWN_ERRORS = 3;

type Json = Record<string, unknown>;

/** A clip set as the development data has it: with its file's path. */
export type ClipSetData = ClipSetDef & { __sourcePath?: string };

/** What the save needs of the view. */
export type ClipSetSaveHooks = {
  /** The saved state's drafts, edited in place */
  getDrafts: () => ClipDrafts;
  /** Writes the saved state */
  persist: () => void;
  /** The development data: the clip sets with their paths, the imports with their clips */
  getData: () => AnimationEditorData;
};

/** A clip's duration from its import's animation manifest */
const getDurationLookup =
  (data: AnimationEditorData): ClipDurationLookup =>
  (importId, name) =>
    data.importedAssets?.[importId]?.__animation?.clips.find((clip) => clip.name === name)
      ?.duration;

/** A set's JSON as its file has it: the development data's without the gather's path */
const toFileJson = (set: ClipSetData): Json => {
  const { __sourcePath: _, ...json } = set;
  return json as Json;
};

const getSet = (data: AnimationEditorData, setId: string) =>
  data.clipSets?.[setId] as ClipSetData | undefined;

/** Why a change can't be saved: the first problems, then how many more */
const describeErrors = (errors: readonly string[]) =>
  errors.length > SHOWN_ERRORS
    ? `${errors.slice(0, SHOWN_ERRORS).join('; ')}; and ${errors.length - SHOWN_ERRORS} more`
    : errors.join('; ');

/** A clip key's name: after its import's id */
const getKeyName = (key: string) => key.slice(key.indexOf('/') + 1);

/** One set's change: its drafts as they are at the collect */
const toChange = (
  data: AnimationEditorData,
  setId: string,
  drafts: Readonly<Record<string, ClipDraft>>
): SaveChange => {
  const set = getSet(data, setId);
  const label = `Clip set "${setId}"`;
  const base = { id: setId, label, scope: 'GLOBAL' as const };
  if (!set?.__sourcePath) {
    const why = set ? 'its file isn’t known' : 'no *.clipSet.json has the id';
    return { ...base, path: null, unsaveable: why, summary: [], build: () => null };
  }
  const getDuration = getDurationLookup(data);
  const applied = applyClipSetDrafts(toFileJson(set), drafts);
  const keys = applied.clips.map(({ key }) => key);
  const errors = getClipSetSaveErrors(applied.json, keys, getDuration);
  const summary = applied.clips.map(({ key, kinds }) => `${getKeyName(key)}: ${kinds.join(', ')}`);
  const unsaveable = !keys.length
    ? 'the set names none of the edited clips'
    : errors.length
      ? describeErrors(errors)
      : undefined;
  return {
    ...base,
    path: set.__sourcePath,
    ...(unsaveable !== undefined && { unsaveable }),
    summary,
    build: ({ json }) => {
      const next = applyClipSetDrafts(json as Json, drafts);
      if (!next.clips.length) return null;
      const fileErrors = getClipSetSaveErrors(
        next.json,
        next.clips.map(({ key }) => key),
        getDuration
      );
      if (fileErrors.length) throw new Error(`${label}: ${describeErrors(fileErrors)}`);
      return JSON.stringify(next.json) === JSON.stringify(json) ? null : { json: next.json };
    },
  };
};

/**
 * Registers the clip sets' save source over the view's drafts (the view's registration).
 * @returns its remover
 */
export const registerClipSetSaveSource = (hooks: ClipSetSaveHooks) =>
  registerSaveSource({
    id: CLIP_SET_SAVE_SOURCE_ID,
    label: 'Clip sets',
    collect: () => {
      const data = hooks.getData();
      return Object.entries(hooks.getDrafts())
        .filter(([, drafts]) => Object.keys(drafts).length > 0)
        .map(([setId, drafts]) => toChange(data, setId, structuredClone(drafts)));
    },
    onSaved: (changes) => {
      const drafts = hooks.getDrafts();
      for (const { id } of changes) delete drafts[id];
      hooks.persist();
    },
  });

/** A clip set a clip in none can be added to, for the Clip tab's select. */
export type ClipSetTarget = { value: string; label: string };

/**
 * The clip sets a clip can be added to: those with a file, the ones whose `importId` is the clip's
 * first (its bare name then), each by id.
 */
export const listClipSetTargets = (
  data: AnimationEditorData,
  clip: EditorClipRef
): ClipSetTarget[] =>
  Object.entries(data.clipSets ?? {})
    .filter(([, set]) => (set as ClipSetData).__sourcePath)
    .sort(
      ([a, setA], [b, setB]) =>
        Number(setB.importId === clip.importId) - Number(setA.importId === clip.importId) ||
        a.localeCompare(b)
    )
    .map(([id, set]) => ({
      value: id,
      label: set.importId === clip.importId ? id : `${id} (of ${set.importId ?? 'any import'})`,
    }));

/**
 * Adds a slot for a clip to a clip set's file: read, checked as the gather would, then written (the
 * dev files' "Confirm writes" applies). The gather's reload follows.
 * @returns why it wasn't written, null when it was
 */
export const addClipToSetAsync = async (
  data: AnimationEditorData,
  setId: string,
  slot: string,
  clip: EditorClipRef
): Promise<string | null> => {
  const path = getSet(data, setId)?.__sourcePath;
  if (!path) return `The clip set "${setId}" has no file`;
  try {
    const file = await readDevFile(path);
    if (!file || typeof file.json !== 'object' || file.json === null) return `${path} isn't there`;
    const json = file.json as Json;
    const slotError = getSlotNameError(json, slot);
    if (slotError) return slotError;
    const next = addClipSetSlot(json, slot, clip);
    const errors = getClipSetSaveErrors(next, [getClipKey(clip)], getDurationLookup(data));
    if (errors.length) return describeErrors(errors);
    await writeDevFiles([{ path, expectedHash: file.sha256, json: next }]);
    return null;
  } catch (err) {
    if (err instanceof DevFilesError && err.code === 'CANCELLED')
      return 'Cancelled: nothing written';
    return err instanceof Error ? err.message : String(err);
  }
};

/**
 * Why a clip set's edits can't be saved (the save source's reason), null when they can or it has
 * none.
 */
export const getClipSetSaveProblem = (
  data: AnimationEditorData,
  setId: string,
  drafts: ClipDrafts
): string | null => {
  const setDrafts = drafts[setId];
  if (!setDrafts || !Object.keys(setDrafts).length) return null;
  return toChange(data, setId, setDrafts).unsaveable ?? null;
};
