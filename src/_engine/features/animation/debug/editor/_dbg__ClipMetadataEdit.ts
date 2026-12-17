// p383 Phase 4 (section 3)
/**
 * The animation editor's metadata edits, pure: a lane's items (as the timeline reports them after an
 * edit) back into the clip set's data, the items' ids kept over the edits (a clip set's items have
 * none), the history's words for an edit, and "Find the plants" (`_dbg__FootPlants.ts`) laid into
 * the clip's metadata.
 */
import type { TimelineEditAction, TimelineItem } from '../../../../ui/data/timeline/TimelineTypes';
import type { ClipNotify } from '../../AnimationNotifies';
import type { ClipContact, ClipMarker } from '../../graph/AnimGraphTypes';
import { toCanonicalItem, type MetadataValues } from './_dbg__ClipDraft';
import {
  CONTACTS_LANE,
  MARKERS_LANE,
  type MetadataLaneItem,
  NOTIFIES_LANE,
} from './_dbg__ClipMetadata';
import { type ClipPlants, toFootContacts, toFootNotifies } from './_dbg__FootPlants';
import type { MetadataChange } from './_dbg__AnimationEditorDraft';

/** What a lane of the editor's holds: a kind of the metadata, a foot's contacts with its foot. */
export type LaneTarget =
  | { kind: 'markers' | 'notifies' }
  | {
      kind: 'contacts';
      /** As the contacts name it: a bone or a role */
      foot: string;
    };

/** A lane's kind by its id, null for a lane that isn't one clip's metadata (a crossfade's). */
export const getLaneTarget = (laneId: string): LaneTarget | null => {
  if (laneId === MARKERS_LANE) return { kind: 'markers' };
  if (laneId === NOTIFIES_LANE) return { kind: 'notifies' };
  if (laneId.startsWith(CONTACTS_LANE)) {
    return { kind: 'contacts', foot: laneId.slice(CONTACTS_LANE.length) };
  }
  return null;
};

/** A notify's name and bone from its lane's text (`formatNotifyLabel`'s): `footL @LEFT_FOOT`, or
 * the name alone for none. */
export const parseNotifyLabel = (text: string): Pick<ClipNotify, 'name' | 'bone'> => {
  const at = text.lastIndexOf('@');
  const name = (at < 0 ? text : text.slice(0, at)).trim();
  const bone = at < 0 ? '' : text.slice(at + 1).trim();
  return bone ? { name, bone } : { name };
};

/** A lane item's value in the clip set's data */
const toValue = (target: LaneTarget, item: MetadataLaneItem): object => {
  if (target.kind === 'contacts') {
    return { foot: target.foot, start: item.time, end: item.end ?? item.time };
  }
  const text = item.label ?? '';
  if (target.kind === 'markers') return { name: text.trim(), time: item.time };
  const { minWeight } = item;
  return {
    ...parseNotifyLabel(text),
    time: item.time,
    ...(minWeight !== undefined && { minWeight }),
  };
};

/** A lane edit read: the kinds it changes, or why it can't be written. */
export type LaneEditResult = { values: MetadataChange } | { error: string };

/**
 * A lane's items after an edit as the clip set's data: the markers or notifies (each named), or the
 * contacts, the lane's foot's taken from its items and every other foot's kept, by their start.
 */
export const readLaneItems = (
  target: LaneTarget,
  items: readonly MetadataLaneItem[],
  current: MetadataValues
): LaneEditResult => {
  const values = items.map((item) => toValue(target, item));
  if (target.kind === 'contacts') {
    const others = current.contacts.filter(({ foot }) => foot !== target.foot);
    const contacts = [...others, ...(values as ClipContact[])].sort((a, b) => a.start - b.start);
    return { values: { contacts } };
  }
  if ((values as { name: string }[]).some(({ name }) => !name)) {
    return { error: `A ${target.kind === 'markers' ? 'marker' : 'notify'} needs a name` };
  }
  return target.kind === 'markers'
    ? { values: { markers: values as ClipMarker[] } }
    : { values: { notifies: values as ClipNotify[] } };
};

/** A lane item's value, for its id (`createItemIds`' `remember`). */
export const getLaneItemValue = (target: LaneTarget, item: MetadataLaneItem) =>
  toValue(target, item);

const ACTION_WORDS: Record<TimelineEditAction, string> = {
  add: 'add',
  move: 'move',
  resize: 'resize',
  rename: 'rename',
  delete: 'delete',
};

/** The history's words for an edit of a lane's item ("move marker footL", "add contact"). */
export const describeLaneEdit = (
  target: LaneTarget,
  action: TimelineEditAction,
  item: MetadataLaneItem | undefined
) => {
  const noun = { markers: 'marker', notifies: 'notify', contacts: 'contact' }[target.kind];
  const name = target.kind === 'contacts' || !item?.label ? '' : ` ${item.label}`;
  return `${ACTION_WORDS[action]} ${noun}${name}`;
};

/**
 * The ids of lanes' items, which a clip set's data doesn't have: an item keeps its id while its value
 * is the same (an edit elsewhere, a refresh), and an edited one takes the id the timeline gave it, so
 * its focus and the selection stay on it; any other gets a new one.
 */
export const createItemIds = () => {
  const byLane = new Map<string, { id: string; text: string }[]>();
  let next = 0;
  return {
    /** A lane's values' ids, in their order (kept for the next call) */
    getIds: (laneKey: string, values: readonly object[]) => {
      const known = [...(byLane.get(laneKey) ?? [])];
      const entries = values.map((value) => {
        const text = toCanonicalItem(value);
        const at = known.findIndex((entry) => entry.text === text);
        const id = at < 0 ? `i${next++}` : known.splice(at, 1)[0].id;
        return { id, text };
      });
      byLane.set(laneKey, entries);
      return entries.map(({ id }) => id);
    },
    /** Keeps the ids an edit's items had, for the lane made from what it wrote */
    remember: (laneKey: string, items: readonly { id: string; value: object }[]) =>
      byLane.set(
        laneKey,
        items.map(({ id, value }) => ({ id, text: toCanonicalItem(value) }))
      ),
  };
};

export type ItemIds = ReturnType<typeof createItemIds>;

/** The feet "Find the plants" writes, and how a foot the data names is told to be one of them. */
export type PlantFeet = {
  /** What the new notifies and contacts name each foot by: its role, else its bone */
  names: { footL: string; footR: string };
  /** Which of the two a bone or role the data names is, null for neither */
  sideOf: (foot: string) => 'footL' | 'footR' | null;
};

/** A time as the clip sets hold it: to the millisecond, well under a frame. */
export const roundMetadataTime = (time: number) => Math.round(time * 1000) / 1000;

/** A footstep notify is told for the AnimState in front of a crossfade only */
const FOOTSTEP_MIN_WEIGHT = 0.5;

/**
 * "Find the plants" laid into a clip's metadata: the `footL` and `footR` markers and footstep
 * notifies replaced by the plants found (each notify at its foot, `minWeight` 0.5, as the toolkit's
 * sets have them), the two feet's contacts by those found, their times to the millisecond
 * (`roundMetadataTime`); every other marker, notify and contact kept.
 */
export const mergeFoundPlants = (
  current: MetadataValues,
  found: ClipPlants,
  feet: PlantFeet
): Required<Pick<MetadataChange, 'markers' | 'notifies' | 'contacts'>> => {
  const isFootName = (name: string) => name === 'footL' || name === 'footR';
  const byTime =
    <T>(time: (item: T) => number) =>
    (a: T, b: T) =>
      time(a) - time(b);
  const plants = found.markers.map(({ name, time }) => ({ name, time: roundMetadataTime(time) }));
  const markers = [...current.markers.filter(({ name }) => !isFootName(name)), ...plants];
  const notifies = [
    ...current.notifies.filter(({ name }) => !isFootName(name)),
    ...toFootNotifies(plants, feet.names).map((notify) => ({
      ...notify,
      minWeight: FOOTSTEP_MIN_WEIGHT,
    })),
  ];
  const contacts = [
    ...current.contacts.filter(({ foot }) => feet.sideOf(foot) === null),
    ...toFootContacts(found.contacts, feet.names).map(({ foot, start, end }) => ({
      foot,
      start: roundMetadataTime(start),
      end: roundMetadataTime(end),
    })),
  ];
  return {
    markers: markers.sort(byTime((item: ClipMarker) => item.time)),
    notifies: notifies.sort(byTime((item: ClipNotify) => item.time)),
    contacts: contacts.sort(byTime((item: ClipContact) => item.start)),
  };
};

/** Patches one of a lane's items (the Clip tab's fields), the others as they are. */
export const patchLaneItem = (
  items: readonly TimelineItem[],
  id: string,
  patch: Partial<MetadataLaneItem>
): MetadataLaneItem[] => items.map((item) => (item.id === id ? { ...item, ...patch } : item));
