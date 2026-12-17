// p383 Phase 3
/**
 * The animation editor's view of a clip's metadata, read-only and pure: what a clip set holds for a
 * clip (its sync markers, notifies and feet's contacts, V7), the feet those name or the rig's roles
 * give, the timeline's lanes for them, and which of their times the playhead passed in a frame (the
 * transport's clock: a seek tells no notify, V8), with the editor's draft over the file's
 * (`_dbg__ClipDraft.ts`). A clip set's items have no ids, so a lane's item is its index in the
 * set's list.
 */
import type {
  TimelineItem,
  TimelineLane,
  TimelineRange,
} from '../../../../ui/data/timeline/TimelineTypes';
import type { AnimationRig } from '../../AnimationTypes';
import type { ClipNotify } from '../../AnimationNotifies';
import type {
  BoneRoleMap,
  ClipContact,
  ClipDef,
  ClipMarker,
  ClipSetDef,
} from '../../graph/AnimGraphTypes';
import { type EditorClipRef, getClipKey } from './_dbg__AnimationEditorAssets';
import {
  applyClipDraft,
  type ClipDrafts,
  EMPTY_METADATA,
  getClipDraft,
  type MetadataValues,
} from './_dbg__ClipDraft';

/** What a clip set holds for a clip. */
export type ClipMetadata = {
  /** The set's id */
  setId: string;
  markers: readonly ClipMarker[];
  notifies: readonly ClipNotify[];
  contacts: readonly ClipContact[];
  /** Its speed, metres a second, when the set gives one */
  speed?: number;
};

/** A foot the editor follows: its name in the data (a bone or a role), and its bone on the model. */
export type EditorFoot = {
  /** As the contacts name it, else the role */
  foot: string;
  /** The model's bone, -1 when the rig has none of that name or role */
  bone: number;
  /** Its toes' bone, the role on its side (`LEFT_TOES`), -1 without */
  toes: number;
  /** Its short name: a role's words ("Left foot"), else the bone's name */
  name: string;
  /** With its bone: "Left foot · foot_l", "foot_l (not on this model)" */
  label: string;
};

/** The lanes' ids */
export const MARKERS_LANE = 'markers';
export const NOTIFIES_LANE = 'notifies';
export const CONTACTS_LANE = 'contacts:';

/** A lane's item that the playhead may pass: a point's time, a span's start */
export type PassableItem = { lane: string; item: string; time: number };

/** A clip set's definitions naming a clip (its slots' and their variants'), in the set's order */
const listClipDefs = (set: ClipSetDef, modelId: string, key: string) => {
  const defs: ClipDef[] = [];
  for (const slot of Object.values(set.clips)) {
    if (typeof slot === 'object' && 'variants' in slot)
      defs.push(...slot.variants.map((v) => v.clip));
    else defs.push(slot);
  }
  return defs.filter((def) => {
    const clip = typeof def === 'object' && 'clip' in def ? def.clip : def;
    const ref = typeof clip === 'string' ? { importId: set.importId ?? modelId, name: clip } : clip;
    return getClipKey(ref) === key;
  });
};

const hasMetadata = (def: ClipDef) =>
  typeof def === 'object' &&
  'clip' in def &&
  Boolean(def.markers || def.notifies || def.contacts || def.speed !== undefined);

/**
 * What a clip set's file holds for a clip on a model (a bare clip name is the set's `importId`'s,
 * without one the model's): the first of its definitions naming it with metadata (a clip's metadata
 * is the clip's: another set's or slot's is warned and ignored at runtime), no metadata when none
 * has any; null when the set doesn't name the clip.
 */
export const getFileMetadata = (
  set: ClipSetDef | undefined,
  modelId: string,
  clipKey: string
): MetadataValues | null => {
  const defs = set ? listClipDefs(set, modelId, clipKey) : [];
  if (!defs.length) return null;
  const def = defs.find(hasMetadata);
  if (!def || typeof def !== 'object' || !('clip' in def)) return EMPTY_METADATA;
  return {
    markers: def.markers ?? [],
    notifies: def.notifies ?? [],
    contacts: def.contacts ?? [],
    speed: def.speed ?? null,
  };
};

/**
 * What a clip set holds for a clip on a model, with the editor's draft over the file's (Phase 4):
 * no metadata when it names the clip without any, null when it doesn't name it.
 */
export const getClipMetadata = (
  clipSets: Readonly<Record<string, ClipSetDef>> | undefined,
  setId: string | null,
  modelId: string,
  clip: EditorClipRef,
  drafts?: ClipDrafts
): ClipMetadata | null => {
  if (setId === null) return null;
  const key = getClipKey(clip);
  const file = getFileMetadata(clipSets?.[setId], modelId, key);
  if (!file) return null;
  const { markers, notifies, contacts, speed } = applyClipDraft(
    file,
    drafts && getClipDraft(drafts, setId, key)
  );
  return { setId, markers, notifies, contacts, ...(speed !== null && { speed }) };
};

/** How many kinds of metadata a clip set holds for a clip: markers, notifies, contacts, a speed */
const countKinds = (metadata: ClipMetadata | null) =>
  metadata
    ? Number(metadata.markers.length > 0) +
      Number(metadata.notifies.length > 0) +
      Number(metadata.contacts.length > 0) +
      Number(metadata.speed !== undefined)
    : 0;

/**
 * The clip set the editor shows a clip's metadata from at first: of the sets holding it, the one
 * with the most kinds of it (a library's set with its contacts over an example's markers alone),
 * the first of those; null for none.
 */
export const getDefaultClipSet = (
  clipSets: Readonly<Record<string, ClipSetDef>> | undefined,
  setIds: readonly string[],
  modelId: string,
  clip: EditorClipRef,
  drafts?: ClipDrafts
) => {
  let best: string | null = null;
  let bestCount = -1;
  for (const setId of setIds) {
    const count = countKinds(getClipMetadata(clipSets, setId, modelId, clip, drafts));
    if (count > bestCount) [best, bestCount] = [setId, count];
  }
  return best;
};

const ROLE_LABELS: Record<string, string> = { LEFT_FOOT: 'Left foot', RIGHT_FOOT: 'Right foot' };

/** A bone by its name, else by a role of the rig's role map; -1 for neither */
const findBone = (rig: AnimationRig, roles: BoneRoleMap | undefined, name: string) => {
  const index = rig.names.indexOf(name);
  if (index >= 0) return index;
  const bone = roles?.[name as keyof BoneRoleMap];
  return bone === undefined ? -1 : rig.names.indexOf(bone);
};

/** A foot's toes: the toes' role on the side whose foot role is that bone; -1 for none */
const findToes = (rig: AnimationRig, roles: BoneRoleMap | undefined, bone: number) => {
  if (bone < 0 || !roles) return -1;
  for (const side of ['LEFT', 'RIGHT'] as const) {
    if (roles[`${side}_FOOT`] !== rig.names[bone]) continue;
    const toes = roles[`${side}_TOES`];
    return toes === undefined ? -1 : rig.names.indexOf(toes);
  }
  return -1;
};

/**
 * The feet a clip's curves follow: those its contacts name, in their order, else (or, editing,
 * then) the rig's `LEFT_FOOT` and `RIGHT_FOOT` roles; each once (by bone), the ones the model lacks
 * too (no bone), with their toes.
 */
export const getEditorFeet = (
  rig: AnimationRig,
  roles: BoneRoleMap | undefined,
  metadata: ClipMetadata | null,
  /** Both feet's roles too, after the contacts' feet (an editor's lanes for new contacts) */
  isEditing = false
): EditorFoot[] => {
  const footRoles = ['LEFT_FOOT', 'RIGHT_FOOT'].filter(
    (role) => roles?.[role as keyof BoneRoleMap]
  );
  const contactFeet = metadata?.contacts.map(({ foot }) => foot) ?? [];
  const names = contactFeet.length && !isEditing ? contactFeet : [...contactFeet, ...footRoles];
  const feet: EditorFoot[] = [];
  for (const foot of names) {
    if (feet.some((known) => known.foot === foot)) continue;
    const bone = findBone(rig, roles, foot);
    if (bone >= 0 && feet.some((known) => known.bone === bone)) continue;
    const role = ROLE_LABELS[foot];
    const name = role ?? foot;
    let label = bone < 0 ? `${name} (not on this model)` : name;
    if (role && bone >= 0) label = `${role} · ${rig.names[bone]}`;
    feet.push({ foot, bone, toes: findToes(rig, roles, bone), name, label });
  }
  return feet;
};

/** A foot's contacts' lane id. */
export const getContactsLaneId = (foot: string) => `${CONTACTS_LANE}${foot}`;

/** A notify as its lane shows it: its name, and its bone after an `@` (`footL @LEFT_FOOT`). */
export const formatNotifyLabel = ({ name, bone }: Pick<ClipNotify, 'name' | 'bone'>) =>
  bone ? `${name} @${bone}` : name;

/** A lane's item with the fields of the metadata the timeline keeps beside its own. */
export type MetadataLaneItem = TimelineItem & {
  /** A notify's */
  minWeight?: number;
};

/** How an editor's lanes are made: editable, each kind's even without items. */
export type LaneEditing = {
  /** The clip loops: a contact may run over its end */
  isLoop: boolean;
  /** The ids of a lane's items, by the lane's id and the items' values in the lane's order */
  getIds: (laneId: string, values: readonly object[]) => string[];
};

/** A lane's ids: the caller's, else each item's index in the set's list */
const getLaneIds = (editing: LaneEditing | undefined, laneId: string, values: readonly object[]) =>
  editing ? editing.getIds(laneId, values) : values.map((_, i) => String(i));

/**
 * The timeline's lanes for a clip's metadata: the markers, the notifies (a bone after the name) and
 * a lane of contacts per foot; none for a kind the set doesn't hold, unless `editing`: then every
 * kind's, editable (the markers' and notifies' named, the contacts spans, across a loop's end).
 */
export const getMetadataLanes = (
  metadata: ClipMetadata | null,
  feet: readonly EditorFoot[],
  editing?: LaneEditing
): TimelineLane[] => {
  if (!metadata) return [];
  const lanes: TimelineLane[] = [];
  if (metadata.markers.length || editing) {
    const ids = getLaneIds(editing, MARKERS_LANE, metadata.markers);
    lanes.push({
      id: MARKERS_LANE,
      label: 'Markers',
      shape: 'diamond',
      color: 'var(--aek-chart-1)',
      items: metadata.markers.map(({ name, time }, i) => ({ id: ids[i], time, label: name })),
      ...(editing && { editable: true, named: true }),
    });
  }
  if (metadata.notifies.length || editing) {
    const ids = getLaneIds(editing, NOTIFIES_LANE, metadata.notifies);
    lanes.push({
      id: NOTIFIES_LANE,
      label: 'Notifies',
      shape: 'circle',
      color: 'var(--aek-chart-2)',
      items: metadata.notifies.map(
        (notify, i): MetadataLaneItem => ({
          id: ids[i],
          time: notify.time,
          label: formatNotifyLabel(notify),
          ...(notify.minWeight !== undefined && { minWeight: notify.minWeight }),
        })
      ),
      ...(editing && { editable: true, named: true }),
    });
  }
  for (const { foot, name } of feet) {
    const contacts = metadata.contacts.flatMap((contact, i) =>
      contact.foot === foot ? [{ contact, i }] : []
    );
    if (!contacts.length && !editing) continue;
    const laneId = getContactsLaneId(foot);
    const ids = editing
      ? editing.getIds(
          laneId,
          contacts.map(({ contact }) => contact)
        )
      : contacts.map(({ i }) => String(i));
    lanes.push({
      id: laneId,
      label: `Contacts: ${name}`,
      shape: 'square',
      color: 'var(--aek-chart-3)',
      items: contacts.map(({ contact }, k) => ({
        id: ids[k],
        time: contact.start,
        end: contact.end,
      })),
      ...(editing && { editable: true, adds: 'span' as const, wraps: editing.isLoop }),
    });
  }
  return lanes;
};

/** The lanes' items the playhead can pass: a point at its time, a span at its start. */
export const getPassableItems = (lanes: readonly TimelineLane[]): PassableItem[] =>
  lanes.flatMap((lane) => lane.items.map(({ id, time }) => ({ lane: lane.id, item: id, time })));

/**
 * Whether the playhead passed a time in a frame that took it from `from` to `to`, going round the
 * range `loops` times (negative: backwards; `LOOP`'s wraps). Without a loop it passed what's
 * between them, the way it went: after `from` up to `to`.
 */
export const isTimePassed = (
  time: number,
  from: number,
  to: number,
  loops: number,
  { start, end }: Readonly<TimelineRange>
) => {
  if (loops > 1 || loops < -1) return time >= start && time <= end;
  if (loops === 1) return (time > from && time <= end) || (time >= start && time <= to);
  if (loops === -1) return (time < from && time >= start) || (time <= end && time >= to);
  return to >= from ? time > from && time <= to : time < from && time >= to;
};
