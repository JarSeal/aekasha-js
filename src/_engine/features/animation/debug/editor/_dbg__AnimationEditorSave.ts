// p383 Phase 4 (section 4), V3, V9; p387 Phase 2 (section 1), N2, N3
/**
 * The animation editor's writes into the rigs', clip sets' and graphs' files. Its save sources (the
 * Æ menu's "Save scene" and "Save specific data…"), each a `GLOBAL` change per asset with a draft:
 * `animationEditor.rigs` and `animationEditor.animGraphs` write a document draft
 * (`_dbg__AssetDraft.ts`) whole, `animationEditor.clipSets` a set's document draft with its clips'
 * metadata drafts laid over it (`_dbg__ClipSetSave.ts`'s `applyClipSetDrafts`). Not saveable while
 * the gather would refuse it (its schema, `AnimationAssetChecks.ts`' checks, a graph's compile; the
 * first problems named) or while the file isn't the draft's base any more (N2: a hand edit since the
 * draft began; refused, never merged). A save takes the asset's drafts out. And "Add to a clip set":
 * a slot for a clip in no set, written at once, the gather's reload then showing the clip in its set.
 */
import { isPlainObject } from '../../../../debug/editors/_dbg__EditorUIState';
import { DevFilesError, readDevFile, writeDevFiles } from '../../../../debug/DevFiles';
import { registerSaveSource, type SaveChange } from '../../../../debug/SaveData';
import {
  type AnimationCheckImports,
  getAnimGraphErrors,
  getClipSetErrors,
  getRigErrors,
} from '../../AnimationAssetChecks';
import { AnimGraphAssetSchema, ClipSetAssetSchema, RigAssetSchema } from '../../AnimationSchema';
import type { ClipSetDef } from '../../graph/AnimGraphTypes';
import {
  type AnimationEditorData,
  type EditorClipRef,
  getClipKey,
} from './_dbg__AnimationEditorAssets';
import {
  ASSET_DRAFT_LABELS,
  type AssetDraft,
  type AssetDrafts,
  type AssetDraftType,
  getAssetDraft,
  isFileUnchanged,
  isSameJson,
  type Json,
  listChangedPaths,
  toFileJson,
  toWrittenJson,
} from './_dbg__AssetDraft';
import type { ClipDraft, ClipDrafts } from './_dbg__ClipDraft';
import {
  addClipSetSlot,
  applyClipSetDrafts,
  type ClipDurationLookup,
  getClipSetSaveErrors,
  getSlotNameError,
} from './_dbg__ClipSetSave';

export const CLIP_SET_SAVE_SOURCE_ID = 'animationEditor.clipSets';
export const RIG_SAVE_SOURCE_ID = 'animationEditor.rigs';
export const ANIM_GRAPH_SAVE_SOURCE_ID = 'animationEditor.animGraphs';

/** The problems a not saveable change names, the rest counted */
const SHOWN_ERRORS = 3;
/** The changed paths a change's summary lists, the rest counted */
const SHOWN_PATHS = 8;

/** A clip set as the development data has it: with its file's path. */
export type ClipSetData = ClipSetDef & { __sourcePath?: string };

/** What the saves need of the view. */
export type AnimationSaveHooks = {
  /** The saved state's clip metadata drafts, edited in place */
  getDrafts: () => ClipDrafts;
  /** The saved state's document drafts, edited in place */
  getAssetDrafts: () => AssetDrafts;
  /** Writes the saved state */
  persist: () => void;
  /** The development data as the files hold it (no draft over it): the assets with their paths,
   * the imports with their clips and skeletons */
  getFileData: () => AnimationEditorData;
};

let hooks: AnimationSaveHooks | null = null;

/** A clip's duration from its import's animation manifest */
const getDurationLookup =
  (data: AnimationEditorData): ClipDurationLookup =>
  (importId, name) =>
    data.importedAssets?.[importId]?.__animation?.clips.find((clip) => clip.name === name)
      ?.duration;

/** An asset's entry in the data, with its file's path */
const getEntry = (data: AnimationEditorData, type: AssetDraftType, id: string) =>
  data[type]?.[id] as (object & { __sourcePath?: string }) | undefined;

/** Why a change can't be saved: the first problems, then how many more */
const describeErrors = (errors: readonly string[]) =>
  errors.length > SHOWN_ERRORS
    ? `${errors.slice(0, SHOWN_ERRORS).join('; ')}; and ${errors.length - SHOWN_ERRORS} more`
    : errors.join('; ');

/** A summary's changed paths: the first ones, then how many more */
const summarizePaths = (draft: AssetDraft) => {
  const paths = listChangedPaths(draft.base, draft.json);
  return paths.length > SHOWN_PATHS
    ? [...paths.slice(0, SHOWN_PATHS), `and ${paths.length - SHOWN_PATHS} more`]
    : paths;
};

/** Why a draft whose file changed since it began isn't saved (N2) */
const getStaleReason = (path: string) =>
  `${path} changed since the edit began: discard the draft or copy what you need`;

/** A schema's issues as `path: problem` */
const listIssues = (issues: readonly { path: PropertyKey[]; message: string }[]) =>
  issues.map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`);

/**
 * What the gather would refuse in a document: its schema's issues, then the checks the gather makes
 * beyond it (`AnimationAssetChecks.ts`; a rig's import one rig's only, a graph's compile).
 */
export const getDocumentErrors = (
  type: AssetDraftType,
  id: string,
  json: Json,
  data: AnimationEditorData
): string[] => {
  const imports = { importedAssets: data.importedAssets ?? {} } as AnimationCheckImports;
  if (type === 'rigs') {
    const parsed = RigAssetSchema.safeParse(json);
    if (!parsed.success) return listIssues(parsed.error.issues);
    const other = Object.entries(data.rigs ?? {}).find(
      ([otherId, rig]) => otherId !== id && rig.importedAsset === parsed.data.importedAsset
    );
    return [
      ...(other
        ? [
            `importedAsset: the import "${parsed.data.importedAsset}" has a rig already ("${other[0]}")`,
          ]
        : []),
      ...getRigErrors(imports, parsed.data),
    ];
  }
  if (type === 'clipSets') {
    const parsed = ClipSetAssetSchema.safeParse(json);
    return parsed.success
      ? getClipSetErrors(imports, parsed.data)
      : listIssues(parsed.error.issues);
  }
  const parsed = AnimGraphAssetSchema.safeParse(json);
  return parsed.success ? getAnimGraphErrors(parsed.data) : listIssues(parsed.error.issues);
};

/** A change's start: its id, label, file and the reason it has none */
const describeAsset = (data: AnimationEditorData, type: AssetDraftType, id: string) => {
  const entry = getEntry(data, type, id);
  const label = `${ASSET_DRAFT_LABELS[type]} "${id}"`;
  const base = { id, label, scope: 'GLOBAL' as const };
  const missing = !entry?.__sourcePath && {
    ...base,
    path: null,
    unsaveable: entry ? 'its file isn’t known' : `no file has the id`,
    summary: [],
    build: () => null,
  };
  return { entry, label, base, missing };
};

/** The write of a document draft over the file as read before the commit, refused when the file
 * isn't the draft's base any more */
const writeDraftOver = (file: unknown, draft: AssetDraft, id: string, path: string) => {
  if (!isPlainObject(file) || !isFileUnchanged(draft.base, file, id)) {
    throw new Error(getStaleReason(path));
  }
  return toWrittenJson(draft.json, file, id);
};

/** The written JSON when it changes the file, else null (nothing to write) */
const toWrite = (json: Json, file: unknown) =>
  JSON.stringify(json) === JSON.stringify(file) ? null : { json };

/** A rig's or graph's change: its document draft, written whole */
const toDocumentChange = (
  data: AnimationEditorData,
  type: 'rigs' | 'animGraphs',
  id: string,
  draft: AssetDraft
): SaveChange => {
  const { entry, label, base, missing } = describeAsset(data, type, id);
  if (missing || !entry?.__sourcePath) return missing as SaveChange;
  const path = entry.__sourcePath;
  const errors = getDocumentErrors(type, id, draft.json, data);
  const unsaveable = !isSameJson(draft.base, toFileJson(entry))
    ? getStaleReason(path)
    : errors.length
      ? describeErrors(errors)
      : undefined;
  return {
    ...base,
    path,
    ...(unsaveable !== undefined && { unsaveable }),
    summary: summarizePaths(draft),
    build: ({ json }) => {
      const written = writeDraftOver(json, draft, id, path);
      const fileErrors = getDocumentErrors(type, id, written, data);
      if (fileErrors.length) throw new Error(`${label}: ${describeErrors(fileErrors)}`);
      return toWrite(written, json);
    },
  };
};

/** A clip key's name: after its import's id */
const getKeyName = (key: string) => key.slice(key.indexOf('/') + 1);

/**
 * A clip set's change: its document draft (when it has one) with its clips' metadata drafts laid
 * over it, both as they are at the collect.
 */
const toClipSetChange = (
  data: AnimationEditorData,
  setId: string,
  drafts: Readonly<Record<string, ClipDraft>>,
  draft: AssetDraft | undefined
): SaveChange => {
  const { entry, label, base, missing } = describeAsset(data, 'clipSets', setId);
  if (missing || !entry?.__sourcePath) return missing as SaveChange;
  const path = entry.__sourcePath;
  const getDuration = getDurationLookup(data);
  const applied = applyClipSetDrafts(draft?.json ?? toFileJson(entry), drafts);
  const keys = applied.clips.map(({ key }) => key);
  // What the gather would refuse: the whole set when its document is drafted, else the edited
  // clips' metadata (p383's check)
  const check = (json: Json, checked: readonly string[]) =>
    draft
      ? getDocumentErrors('clipSets', setId, json, data)
      : getClipSetSaveErrors(json, checked, getDuration);
  const errors = check(applied.json, keys);
  const unsaveable =
    draft && !isSameJson(draft.base, toFileJson(entry))
      ? getStaleReason(path)
      : !draft && !keys.length
        ? 'the set names none of the edited clips'
        : errors.length
          ? describeErrors(errors)
          : undefined;
  const summary = [
    ...(draft ? summarizePaths(draft) : []),
    ...applied.clips.map(({ key, kinds }) => `${getKeyName(key)}: ${kinds.join(', ')}`),
  ];
  return {
    ...base,
    path,
    ...(unsaveable !== undefined && { unsaveable }),
    summary,
    build: ({ json }) => {
      const document = draft ? writeDraftOver(json, draft, setId, path) : (json as Json);
      const next = applyClipSetDrafts(document, drafts);
      if (!draft && !next.clips.length) return null;
      const fileErrors = check(
        next.json,
        next.clips.map(({ key }) => key)
      );
      if (fileErrors.length) throw new Error(`${label}: ${describeErrors(fileErrors)}`);
      return toWrite(next.json, json);
    },
  };
};

/** The clip sets with a draft of either kind, each once */
const listDraftedSets = (drafts: ClipDrafts, assetDrafts: AssetDrafts) => [
  ...new Set([
    ...Object.keys(assetDrafts.clipSets),
    ...Object.entries(drafts)
      .filter(([, setDrafts]) => Object.keys(setDrafts).length > 0)
      .map(([setId]) => setId),
  ]),
];

/** A clip set's change from the hooks' drafts (copies: an edit after the collect isn't in it) */
const collectClipSet = (h: AnimationSaveHooks, setId: string) =>
  toClipSetChange(
    h.getFileData(),
    setId,
    structuredClone(h.getDrafts()[setId] ?? {}),
    structuredClone(getAssetDraft(h.getAssetDrafts(), 'clipSets', setId))
  );

/**
 * Registers the save sources of the rigs, the clip sets and the graphs over the view's drafts (the
 * view's registration).
 * @returns their remover
 */
export const registerAnimationSaveSources = (next: AnimationSaveHooks) => {
  hooks = next;
  const h = next;
  const forget = (type: AssetDraftType, changes: SaveChange[]) => {
    for (const { id } of changes) delete h.getAssetDrafts()[type][id];
    h.persist();
  };
  const documentSource = (
    id: string,
    label: string,
    type: 'rigs' | 'animGraphs'
  ): Parameters<typeof registerSaveSource>[0] => ({
    id,
    label,
    collect: () =>
      Object.entries(h.getAssetDrafts()[type]).map(([assetId, draft]) =>
        toDocumentChange(h.getFileData(), type, assetId, structuredClone(draft))
      ),
    onSaved: (changes) => forget(type, changes),
  });
  const removers = [
    registerSaveSource(documentSource(RIG_SAVE_SOURCE_ID, 'Rigs', 'rigs')),
    registerSaveSource({
      id: CLIP_SET_SAVE_SOURCE_ID,
      label: 'Clip sets',
      collect: () =>
        listDraftedSets(h.getDrafts(), h.getAssetDrafts()).map((setId) => collectClipSet(h, setId)),
      onSaved: (changes) => {
        for (const { id } of changes) delete h.getDrafts()[id];
        forget('clipSets', changes);
      },
    }),
    registerSaveSource(documentSource(ANIM_GRAPH_SAVE_SOURCE_ID, 'Animation graphs', 'animGraphs')),
  ];
  return () => {
    for (const remove of removers) remove();
    if (hooks === next) hooks = null;
  };
};

/**
 * Why an asset's edits can't be saved (its save source's reason), null when they can or it has
 * none. A clip set's counts its clips' metadata drafts too.
 */
export const getAssetSaveProblem = (type: AssetDraftType, id: string): string | null => {
  if (!hooks) return null;
  if (type === 'clipSets') {
    const hasDrafts =
      Object.keys(hooks.getDrafts()[id] ?? {}).length > 0 ||
      Boolean(getAssetDraft(hooks.getAssetDrafts(), type, id));
    return hasDrafts ? collectClipSet(hooks, id).unsaveable ?? null : null;
  }
  const draft = getAssetDraft(hooks.getAssetDrafts(), type, id);
  return draft ? toDocumentChange(hooks.getFileData(), type, id, draft).unsaveable ?? null : null;
};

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
  const path = (data.clipSets?.[setId] as ClipSetData | undefined)?.__sourcePath;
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
