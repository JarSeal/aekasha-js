// p383 Phase 4 (section 4)
/**
 * The animation editor's save of its drafts into the clip sets' files, pure: a set's JSON with the
 * drafts laid over every slot (and variant) naming each drafted clip (`applyClipSetDrafts`), the
 * times to the millisecond and each item's fields in the schema's order, so the file changes only
 * where the metadata did; the checks the gather makes of it first (`getClipSetSaveErrors`: the
 * schema, the clip in its import, each time within the clip); a slot added for a clip in no set
 * (`addClipSetSlot`); and what the editor tells beside the save: an edit that breaks a clip's map
 * for a graph's sync group (`getSyncWarnings`, the runtime's own `createSyncMap`: a warning, since a
 * clip a graph plays unsynced needs none, and 30 of the sets' clips make none today) and the other
 * sets naming the clip with metadata that differs (`listMetadataDifferences`).
 */
import type { ClipNotify } from '../../AnimationNotifies';
import { ClipSetAssetSchema } from '../../AnimationSchema';
import type { ClipContact, ClipMarker } from '../../graph/AnimGraphTypes';
import { createSyncMap } from '../../graph/SyncMarkers';
import type { EditorClipRef } from './_dbg__AnimationEditorAssets';
import {
  type ClipDraft,
  isSameMetadataValue,
  METADATA_KINDS,
  type MetadataKind,
  type MetadataValues,
} from './_dbg__ClipDraft';
import { roundMetadataTime } from './_dbg__ClipMetadataEdit';

type Json = Record<string, unknown>;

/** A clip's time may pass its duration by this much, as the gather allows */
const TIME_SLACK = 1e-3;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A slot's or variant's clip reference: its name, `{ importId, name }`, or the `clip` of a clip
 * with metadata */
const readRef = (def: unknown) => (isObject(def) && 'clip' in def ? def.clip : def);

/**
 * The key of the clip a slot or variant names (`importId/name`), null for one it can't name. A bare
 * name in a set without an `importId` is the instance's own import's: it's matched by its name to
 * the key among `keys` with that name.
 */
const getDefKey = (set: Json, def: unknown, keys: readonly string[]) => {
  const ref = readRef(def);
  if (typeof ref === 'string') {
    if (typeof set.importId === 'string') return `${set.importId}/${ref}`;
    return keys.find((key) => key.slice(key.indexOf('/') + 1) === ref) ?? null;
  }
  if (isObject(ref) && typeof ref.importId === 'string' && typeof ref.name === 'string') {
    return `${ref.importId}/${ref.name}`;
  }
  return null;
};

/** A marker as the files write it: its fields in the schema's order, its time to the ms */
const toFileMarker = ({ name, time }: ClipMarker) => ({ name, time: roundMetadataTime(time) });

const toFileNotify = ({ name, time, minWeight, bone }: ClipNotify) => ({
  name,
  time: roundMetadataTime(time),
  ...(minWeight !== undefined && { minWeight }),
  ...(bone !== undefined && { bone }),
});

const toFileContact = ({ foot, start, end }: ClipContact) => ({
  foot,
  start: roundMetadataTime(start),
  end: roundMetadataTime(end),
});

/** A kind's value as the file writes it: undefined (the key left out) for an empty list or no
 * speed */
const toFileValue = (draft: ClipDraft, kind: MetadataKind) => {
  if (kind === 'speed') {
    return draft.speed === null || draft.speed === undefined
      ? undefined
      : roundMetadataTime(draft.speed);
  }
  const list = draft[kind] ?? [];
  if (!list.length) return undefined;
  if (kind === 'markers') return (list as ClipMarker[]).map(toFileMarker);
  if (kind === 'notifies') return (list as ClipNotify[]).map(toFileNotify);
  return (list as ClipContact[]).map(toFileContact);
};

/** The schema's order of a clip with metadata's keys */
const DEF_KEYS = ['clip', 'markers', 'notifies', 'speed', 'contacts'] as const;

/** A slot's or variant's clip with the draft's kinds over its own; its reference alone when it's
 * left with no metadata */
const applyDraftToDef = (def: unknown, draft: ClipDraft) => {
  const merged: Json = isObject(def) && 'clip' in def ? { ...def } : { clip: def };
  for (const kind of METADATA_KINDS) {
    if (!(kind in draft)) continue;
    const value = toFileValue(draft, kind);
    if (value === undefined) delete merged[kind];
    else merged[kind] = value;
  }
  const ordered: Json = {};
  for (const key of DEF_KEYS) if (merged[key] !== undefined) ordered[key] = merged[key];
  return Object.keys(ordered).length === 1 ? ordered.clip : ordered;
};

/** What {@link applyClipSetDrafts} wrote: the set's new JSON and each clip it changed. */
export type AppliedClipSetDrafts = {
  json: Json;
  /** The drafted clips the set names, by key, each with the kinds laid over its slots */
  clips: { key: string; kinds: MetadataKind[] }[];
  /** The drafted clips it doesn't name (a file changed since): left out */
  missing: string[];
};

/**
 * A clip set's JSON with each drafted clip's kinds laid over every slot and variant naming it, the
 * rest as it is (a copy: `set` isn't changed).
 * @param drafts the set's drafts by clip key
 */
export const applyClipSetDrafts = (
  set: Json,
  drafts: Readonly<Record<string, ClipDraft>>
): AppliedClipSetDrafts => {
  const keys = Object.keys(drafts);
  const json = structuredClone(set);
  const clips = isObject(json.clips) ? json.clips : {};
  const named = new Set<string>();
  const apply = (def: unknown) => {
    const key = getDefKey(json, def, keys);
    if (key === null || !drafts[key]) return def;
    named.add(key);
    return applyDraftToDef(def, drafts[key]);
  };
  for (const [slot, def] of Object.entries(clips)) {
    if (isObject(def) && Array.isArray(def.variants)) {
      for (const variant of def.variants as unknown[]) {
        if (isObject(variant)) variant.clip = apply(variant.clip);
      }
    } else {
      clips[slot] = apply(def);
    }
  }
  return {
    json,
    clips: keys
      .filter((key) => named.has(key))
      .map((key) => ({ key, kinds: METADATA_KINDS.filter((kind) => kind in drafts[key]) })),
    missing: keys.filter((key) => !named.has(key)),
  };
};

/** A clip's duration in its import (its animation manifest's), undefined when not known. */
export type ClipDurationLookup = (importId: string, name: string) => number | undefined;

/** A clip with metadata's times, each with its path in the clip */
const listDefTimes = (def: Json) => [
  ...((def.markers as ClipMarker[] | undefined) ?? []).map((m, i) => [`markers.${i}`, m.time]),
  ...((def.notifies as ClipNotify[] | undefined) ?? []).map((n, i) => [`notifies.${i}`, n.time]),
  ...((def.contacts as ClipContact[] | undefined) ?? []).flatMap((c, i) => [
    [`contacts.${i}.start`, c.start],
    [`contacts.${i}.end`, c.end],
  ]),
];

/**
 * What the gather would refuse in a clip set's JSON, as `path: problem`: its schema's issues, and
 * for the clips `keys` names (the edited ones) a clip its import lacks or a time past the clip's end.
 */
export const getClipSetSaveErrors = (
  json: Json,
  keys: readonly string[],
  getDuration: ClipDurationLookup
): string[] => {
  const parsed = ClipSetAssetSchema.safeParse(json);
  if (!parsed.success) {
    return parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  }
  const errors: string[] = [];
  const check = (where: string, def: unknown) => {
    const key = getDefKey(json, def, keys);
    if (key === null || !keys.includes(key)) return;
    const name = key.slice(key.indexOf('/') + 1);
    const duration = getDuration(key.slice(0, key.indexOf('/')), name);
    if (duration === undefined) {
      errors.push(`${where}: the import has no clip "${name}"`);
      return;
    }
    if (!isObject(def) || !('clip' in def)) return;
    for (const [path, time] of listDefTimes(def)) {
      if ((time as number) > duration + TIME_SLACK) {
        errors.push(`${where}.${path}: ${time} s is past the end of "${name}" (${duration} s)`);
      }
    }
  };
  for (const [slot, def] of Object.entries(json.clips as Json)) {
    if (isObject(def) && Array.isArray(def.variants)) {
      (def.variants as Json[]).forEach((variant, i) =>
        check(`clips.${slot}.variants.${i}.clip`, variant.clip)
      );
    } else {
      check(`clips.${slot}`, def);
    }
  }
  return errors;
};

/** A slot's name: a name the graphs can write (`walkFwd`, `rifle_idle`) */
const SLOT_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;

/** Why a slot can't take this name in a set, null when it can. */
export const getSlotNameError = (set: Json, slot: string) => {
  if (!slot) return 'A slot needs a name';
  if (!SLOT_NAME.test(slot)) return 'A slot’s name is a letter, then letters, digits, - or _';
  if (isObject(set.clips) && slot in set.clips) return `The set has a slot “${slot}”`;
  return null;
};

/**
 * A clip set's JSON with a slot for a clip (a copy): its bare name when the set's `importId` is the
 * clip's, else `{ importId, name }`.
 */
export const addClipSetSlot = (set: Json, slot: string, clip: EditorClipRef): Json => {
  const ref =
    set.importId === clip.importId ? clip.name : { importId: clip.importId, name: clip.name };
  const clips = isObject(set.clips) ? set.clips : {};
  return { ...structuredClone(set), clips: { ...structuredClone(clips), [slot]: ref } };
};

/** A graph's sync group, by `<graph>.<group>`. */
export type SyncGroupRef = { id: string; markers: readonly string[] };

/**
 * The sync groups a clip's markers no longer make a map for (the runtime's `createSyncMap`), each
 * `<group>: why`, where the file's markers made one or had none of the group's: an edit's breakage,
 * not a clip a graph plays unsynced (`Jump_Land`'s two markers at one time, a get-up's one).
 * `isLoop`: the clip loops (its name ends in `_Loop`, the script's rule).
 */
export const getSyncWarnings = (
  file: readonly ClipMarker[],
  shown: readonly ClipMarker[],
  groups: readonly SyncGroupRef[],
  duration: number,
  isLoop: boolean
): string[] => {
  const warnings: string[] = [];
  for (const { id, markers } of groups) {
    if (!shown.some(({ name }) => markers.includes(name))) continue;
    const now = createSyncMap(shown, markers, duration, isLoop);
    if (typeof now !== 'string') continue;
    const hadNone = !file.some(({ name }) => markers.includes(name));
    if (hadNone || typeof createSyncMap(file, markers, duration, isLoop) !== 'string') {
      warnings.push(`${id}: ${now}`);
    }
  }
  return warnings;
};

/** Another clip set's metadata of the clip: the kinds that differ from the shown set's. */
export type MetadataDifference = { setId: string; kinds: MetadataKind[] };

/**
 * The other sets naming a clip whose metadata (each with its draft) differs from the shown set's,
 * each with the kinds that differ.
 */
export const listMetadataDifferences = (
  shown: MetadataValues,
  others: readonly { setId: string; values: MetadataValues | null }[]
): MetadataDifference[] =>
  others.flatMap(({ setId, values }) => {
    if (!values) return [];
    const kinds = METADATA_KINDS.filter(
      (kind) => !isSameMetadataValue(kind, shown[kind], values[kind])
    );
    return kinds.length ? [{ setId, kinds }] : [];
  });
