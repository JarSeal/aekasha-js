// p383 Phase 4 (section 2)
/**
 * The animation editor's draft of a clip's metadata, pure: per clip set and clip (its key,
 * `importId/name`: a clip's metadata is the clip's, not its slot's), each kind the editor changed
 * (`markers`, `notifies`, `contacts` or `speed`, V7) kept whole while it differs from the file, so
 * the draft over the file is what the save writes (Phase 4's section 4). `speed: null` is the file's
 * speed taken away. Kept in `AEK_debugAnimEditor` (`drafts`), every value checked as it's read.
 */
import {
  isPlainObject,
  pickNumber,
  pickString,
} from '../../../../debug/editors/_dbg__EditorUIState';
import type { ClipNotify } from '../../AnimationNotifies';
import type { ClipContact, ClipMarker } from '../../graph/AnimGraphTypes';

/** The kinds of a clip's metadata a clip set holds, in the order the editor shows them. */
export const METADATA_KINDS = ['markers', 'notifies', 'contacts', 'speed'] as const;

export type MetadataKind = (typeof METADATA_KINDS)[number];

/** A kind's whole value: its list, or the speed (null for none). */
export type MetadataValue<K extends MetadataKind = MetadataKind> = {
  markers: readonly ClipMarker[];
  notifies: readonly ClipNotify[];
  contacts: readonly ClipContact[];
  speed: number | null;
}[K];

/** The values of every kind: a clip's metadata in a clip set, as the file has it or with a draft
 * over it. */
export type MetadataValues = { [K in MetadataKind]: MetadataValue<K> };

/** A clip's edits in one clip set: each kind that differs from the file, whole. */
export type ClipDraft = { -readonly [K in MetadataKind]?: MetadataValue<K> };

/** The drafts by clip set id, then by the clip's key. */
export type ClipDrafts = Record<string, Record<string, ClipDraft>>;

/** No metadata: what a set naming a clip without any holds for it. */
export const EMPTY_METADATA: MetadataValues = {
  markers: [],
  notifies: [],
  contacts: [],
  speed: null,
};

/** An item's fields in a fixed order, without the ones left out: equal items, equal texts. */
export const toCanonicalItem = (item: object) =>
  JSON.stringify(
    Object.keys(item)
      .filter((key) => (item as Record<string, unknown>)[key] !== undefined)
      .sort()
      .map((key) => [key, (item as Record<string, unknown>)[key]])
  );

/** A list's items in time order, then by their fields: two lists holding the same items in another
 * order are the same metadata */
const toCanonicalList = (items: readonly object[]) =>
  items
    .map((item) => {
      const { time, start } = item as { time?: number; start?: number };
      return { at: time ?? start ?? 0, text: toCanonicalItem(item) };
    })
    .sort((a, b) => a.at - b.at || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0))
    .map(({ text }) => text)
    .join('|');

/** Whether two values of a kind are the same metadata: the same items whatever their order and
 * their keys' order, a field left out and one undefined alike. */
export const isSameMetadataValue = (
  kind: MetadataKind,
  a: MetadataValue | undefined,
  b: MetadataValue | undefined
) => {
  if (kind === 'speed') return (a ?? null) === (b ?? null);
  return toCanonicalList((a ?? []) as object[]) === toCanonicalList((b ?? []) as object[]);
};

/** A clip's draft in a clip set, if it has one. */
export const getClipDraft = (drafts: ClipDrafts, setId: string, clipKey: string) =>
  drafts[setId]?.[clipKey];

/** The file's values with a draft over them. */
export const applyClipDraft = (
  file: MetadataValues,
  draft: ClipDraft | undefined
): MetadataValues => (draft ? { ...file, ...draft } : file);

/**
 * Writes a kind's value into a clip's draft, or takes it out when it's the file's (`fileValue`), so
 * a draft holds only what differs; an empty draft, and a set without drafts, are removed.
 */
export const setClipDraftValue = <K extends MetadataKind>(
  drafts: ClipDrafts,
  setId: string,
  clipKey: string,
  kind: K,
  value: MetadataValue<K>,
  fileValue: MetadataValue<K>
) => {
  if (!isSameMetadataValue(kind, value, fileValue)) {
    ((drafts[setId] ??= {})[clipKey] ??= {})[kind] = value;
    return;
  }
  const draft = drafts[setId]?.[clipKey];
  if (!draft) return;
  delete draft[kind];
  if (Object.keys(draft).length) return;
  delete drafts[setId][clipKey];
  if (!Object.keys(drafts[setId]).length) delete drafts[setId];
};

/**
 * Takes out of the drafts what the files now hold (a save, or a file edited by hand): `getFile`
 * gives a clip's values in a set, null when the set or the clip is gone (its draft is kept: the save
 * says why it can't be written).
 */
export const pruneClipDrafts = (
  drafts: ClipDrafts,
  getFile: (setId: string, clipKey: string) => MetadataValues | null
) => {
  for (const [setId, byClip] of Object.entries(drafts)) {
    for (const [clipKey, draft] of Object.entries(byClip)) {
      const file = getFile(setId, clipKey);
      if (!file) continue;
      for (const kind of METADATA_KINDS) {
        if (kind in draft) {
          setClipDraftValue(drafts, setId, clipKey, kind, draft[kind]!, file[kind]);
        }
      }
    }
  }
};

const pickTime = (value: unknown) => {
  const time = pickNumber(value);
  return time !== undefined && time >= 0 ? time : undefined;
};

const pickName = (value: unknown) => {
  const name = pickString(value);
  return name ? name : undefined;
};

const parseMarker = (value: unknown): ClipMarker | null => {
  if (!isPlainObject(value)) return null;
  const name = pickName(value.name);
  const time = pickTime(value.time);
  return name && time !== undefined ? { name, time } : null;
};

const parseNotify = (value: unknown): ClipNotify | null => {
  const marker = parseMarker(value);
  if (!marker || !isPlainObject(value)) return null;
  const minWeight = pickNumber(value.minWeight);
  const bone = pickName(value.bone);
  if (value.minWeight !== undefined && (minWeight === undefined || minWeight < 0)) return null;
  if (value.bone !== undefined && !bone) return null;
  return {
    ...marker,
    ...(minWeight !== undefined && { minWeight }),
    ...(bone && { bone }),
  };
};

const parseContact = (value: unknown): ClipContact | null => {
  if (!isPlainObject(value)) return null;
  const foot = pickName(value.foot);
  const start = pickTime(value.start);
  const end = pickTime(value.end);
  return foot && start !== undefined && end !== undefined ? { foot, start, end } : null;
};

/** A list whose every item reads, else none: a list with an item dropped would be another edit */
const parseList = <T>(value: unknown, parseItem: (item: unknown) => T | null): T[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const items = value.map(parseItem);
  return items.every((item) => item !== null) ? (items as T[]) : undefined;
};

const parseDraft = (value: unknown): ClipDraft => {
  if (!isPlainObject(value)) return {};
  const draft: ClipDraft = {};
  const markers = parseList(value.markers, parseMarker);
  const notifies = parseList(value.notifies, parseNotify);
  const contacts = parseList(value.contacts, parseContact);
  if (markers) draft.markers = markers;
  if (notifies) draft.notifies = notifies;
  if (contacts) draft.contacts = contacts;
  if (value.speed === null) draft.speed = null;
  else if (pickTime(value.speed) !== undefined) draft.speed = value.speed as number;
  return draft;
};

/** The drafts as LocalStorage holds them, each value checked: a kind that doesn't read is left out
 * whole. */
export const parseClipDrafts = (value: unknown): ClipDrafts => {
  const drafts: ClipDrafts = {};
  for (const [setId, byClip] of Object.entries(isPlainObject(value) ? value : {})) {
    for (const [clipKey, saved] of Object.entries(isPlainObject(byClip) ? byClip : {})) {
      const draft = parseDraft(saved);
      if (Object.keys(draft).length) (drafts[setId] ??= {})[clipKey] = draft;
    }
  }
  return drafts;
};
