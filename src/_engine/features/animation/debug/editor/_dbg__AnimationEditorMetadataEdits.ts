// p383 Phase 4 (section 3)
/**
 * The animation editor's edits of the shown clip's metadata, over its metadata view: a lane's
 * gesture (the timeline's `onChange`, written at its end: the timeline shows the drag itself), the
 * selected item's fields (the Clip tab's, each field's drag one undo entry), a contact moved to
 * another foot, a deletion, the clip's speed, and "Find the plants" (`_dbg__FootPlants.ts` on the
 * clip as the model plays it). Each goes into the draft through `editClipMetadata`, which tells the
 * view, whose refresh shows it.
 */
import type {
  TimelineItem,
  TimelineItemRef,
  TimelineItemsChange,
} from '../../../../ui/data/timeline/TimelineTypes';
import type { BoneRoleMap } from '../../graph/AnimGraphTypes';
import { editClipMetadata } from './_dbg__AnimationEditorDraft';
import { toCanonicalItem } from './_dbg__ClipDraft';
import {
  type EditorMetadata,
  getLaneKey,
  getSampledClip,
  type MetadataEditing,
} from './_dbg__AnimationEditorMetadata';
import { getContactsLaneId, type MetadataLaneItem } from './_dbg__ClipMetadata';
import {
  describeLaneEdit,
  getLaneItemValue,
  getLaneTarget,
  type LaneTarget,
  mergeFoundPlants,
  patchLaneItem,
  readLaneItems,
} from './_dbg__ClipMetadataEdit';
import {
  createFootTrack,
  findClipPlants,
  FOOT_PLANTS_FPS,
  FOOT_ROLES,
  getFootPlantFrames,
  isLoopClipName,
} from './_dbg__FootPlants';
import { sampleBonePositions } from './_dbg__SampledCurves';
import type { TransportBar } from './_dbg__TransportBar';

/** The selected lane item, as the Clip tab shows it. */
export type SelectedMetadataItem = {
  /** Its lane's id and its kind */
  lane: string;
  target: LaneTarget;
  item: MetadataLaneItem;
};

/** What "Find the plants" did, or why it didn't. */
export type FoundPlantsResult = { markers: number; contacts: number } | { error: string };

export type MetadataEdits = {
  /** The timeline's edit of a lane's items: written at the gesture's end. Returns why it wasn't
   * (taken back), null when it was or the step isn't the last. */
  onLanesChange: (items: TimelineItem[], change: TimelineItemsChange) => string | null;
  /** The selected item, null for none (or while nothing is edited). */
  getSelected: () => SelectedMetadataItem | null;
  /** Changes the selected item's fields (a field's change: its ticks one undo entry). Returns why
   * it wasn't written, null when it was. */
  editSelected: (patch: Partial<MetadataLaneItem>, field: string) => string | null;
  /** Moves the selected contact to another foot (a bone or a role), the selection with it. */
  setSelectedFoot: (foot: string) => void;
  /** Deletes the selected item. */
  deleteSelected: () => void;
  /** Sets the clip's speed in its set, null for none (a field's ticks one undo entry). */
  setSpeed: (speed: number | null) => void;
  /** Fills the markers, the footstep notifies and the feet's contacts with the plants found. */
  findPlants: () => FoundPlantsResult;
  /** Why "Find the plants" can't run on the shown clip, null when it can. */
  getFindPlantsReason: () => string | null;
};

const ROLE_SIDES = { LEFT_FOOT: 'footL', RIGHT_FOOT: 'footR' } as const;

/** A foot's bone on the rig: by its name, else by its role */
const findFootBone = (names: readonly string[], roles: BoneRoleMap | undefined, foot: string) => {
  const index = names.indexOf(foot);
  if (index >= 0) return index;
  const bone = roles?.[foot as keyof BoneRoleMap];
  return bone === undefined ? -1 : names.indexOf(bone);
};

/** Creates the edits over the metadata view and the bar's timeline (its selection). */
export const createMetadataEdits = (
  metadata: Pick<EditorMetadata, 'getEditing' | 'ids' | 'refresh'>,
  bar: Pick<TransportBar, 'getSelected' | 'setSelected'>
): MetadataEdits => {
  /** Writes a lane's items as the clip set's data, the items' ids kept for the lanes made from it */
  const writeLane = (
    editing: MetadataEditing,
    laneId: string,
    items: readonly MetadataLaneItem[],
    label: string,
    coalesceKey?: string
  ) => {
    const target = getLaneTarget(laneId);
    if (!target) return 'Not a lane of the clip';
    const result = readLaneItems(target, items, editing.values);
    if ('error' in result) {
      // The timeline showed it: taken back
      metadata.refresh();
      return result.error;
    }
    const laneKey = getLaneKey(editing.setId, editing.clip, laneId);
    metadata.ids.remember(
      laneKey,
      items.map((item) => ({ id: item.id, value: getLaneItemValue(target, item) }))
    );
    const isWritten = editClipMetadata({
      setId: editing.setId,
      clip: editing.clip,
      values: result.values,
      label,
      ...(coalesceKey !== undefined && { coalesceKey }),
    });
    if (!isWritten) metadata.refresh();
    return isWritten ? null : `"${editing.clip.name}" isn't in the clip set "${editing.setId}"`;
  };

  const findSelected = () => {
    const editing = metadata.getEditing();
    const selected: TimelineItemRef | null = bar.getSelected();
    if (!editing || !selected) return null;
    const lane = editing.lanes.find(({ id }) => id === selected.lane);
    const target = lane && getLaneTarget(lane.id);
    const item = lane?.items.find(({ id }) => id === selected.item) as MetadataLaneItem | undefined;
    return lane && target && item ? { editing, lane, target, item } : null;
  };

  const getFindPlantsReason = () => {
    const editing = metadata.getEditing();
    if (!editing) return 'Pick a clip in a clip set (a crossfade shows two)';
    const { roles, data } = editing.source;
    const missing = Object.keys(ROLE_SIDES).filter(
      (role) => findFootBone(data.rig.names, roles, role) < 0
    );
    if (missing.length) return `The model's rig JSON has no ${missing.join(' or ')} role`;
    if (!getSampledClip(editing.clip)) return "The clip's import hasn't loaded";
    return null;
  };

  return {
    onLanesChange: (items, change) => {
      const editing = metadata.getEditing();
      const target = getLaneTarget(change.lane);
      if (!change.last || !editing || !target) return null;
      const item = (items.find(({ id }) => id === change.item) ??
        change.prev.find(({ id }) => id === change.item)) as MetadataLaneItem | undefined;
      return writeLane(editing, change.lane, items, describeLaneEdit(target, change.action, item));
    },
    getSelected: () => {
      const found = findSelected();
      return found && { lane: found.lane.id, target: found.target, item: found.item };
    },
    editSelected: (patch, field) => {
      const found = findSelected();
      if (!found) return null;
      const { editing, lane, target, item } = found;
      const items = patchLaneItem(lane.items, item.id, patch);
      const label = describeLaneEdit(target, 'rename', item).replace('rename', field);
      return writeLane(editing, lane.id, items, label, `${lane.id}/${item.id}/${field}`);
    },
    setSelectedFoot: (foot) => {
      const found = findSelected();
      if (!found || found.target.kind !== 'contacts' || found.target.foot === foot) return;
      const { editing, item } = found;
      const text = toCanonicalItem(getLaneItemValue(found.target, item));
      const index = editing.values.contacts.findIndex(
        (contact) => toCanonicalItem(contact) === text
      );
      if (index < 0) return;
      const contacts = editing.values.contacts.map((contact, i) =>
        i === index ? { ...contact, foot } : contact
      );
      // Its id kept on its new lane, so it stays selected, and that lane's items keep theirs
      const laneId = getContactsLaneId(foot);
      const target: LaneTarget = { kind: 'contacts', foot };
      const lane = editing.lanes.find(({ id }) => id === laneId);
      metadata.ids.remember(getLaneKey(editing.setId, editing.clip, laneId), [
        ...(lane?.items ?? []).map((one) => ({ id: one.id, value: getLaneItemValue(target, one) })),
        { id: item.id, value: getLaneItemValue(target, item) },
      ]);
      bar.setSelected({ lane: laneId, item: item.id });
      editClipMetadata({
        setId: editing.setId,
        clip: editing.clip,
        values: { contacts },
        label: `move contact to ${foot}`,
      });
    },
    deleteSelected: () => {
      const found = findSelected();
      if (!found) return;
      const { editing, lane, target, item } = found;
      const items = lane.items.filter(({ id }) => id !== item.id) as MetadataLaneItem[];
      bar.setSelected(null);
      writeLane(editing, lane.id, items, describeLaneEdit(target, 'delete', item));
    },
    setSpeed: (speed) => {
      const editing = metadata.getEditing();
      if (!editing) return;
      editClipMetadata({
        setId: editing.setId,
        clip: editing.clip,
        values: { speed },
        label: speed === null ? 'no speed' : 'speed',
        coalesceKey: 'speed',
      });
    },
    getFindPlantsReason,
    findPlants: () => {
      const reason = getFindPlantsReason();
      const editing = metadata.getEditing();
      const sampled = editing && getSampledClip(editing.clip);
      if (reason || !editing || !sampled)
        return { error: reason ?? 'Nothing to find the plants in' };
      const { clip } = editing;
      const { data, roles } = editing.source;
      const bones = [
        findFootBone(data.rig.names, roles, 'LEFT_FOOT'),
        findFootBone(data.rig.names, roles, 'RIGHT_FOOT'),
      ];
      const isLoop = isLoopClipName(clip.name);
      const fps = FOOT_PLANTS_FPS;
      const frames = getFootPlantFrames(clip.duration, fps, isLoop);
      const [left, right] = sampleBonePositions(data.rig, sampled, bones, { frames, fps }).map(
        (positions) => createFootTrack(positions, frames, fps)
      );
      const found = findClipPlants([left, right], { duration: clip.duration, fps, isLoop });
      const merged = mergeFoundPlants(editing.values, found, {
        names: FOOT_ROLES,
        sideOf: (foot) => {
          const bone = findFootBone(data.rig.names, roles, foot);
          return bone === bones[0] ? 'footL' : bone === bones[1] ? 'footR' : null;
        },
      });
      editClipMetadata({
        setId: editing.setId,
        clip,
        values: merged,
        label: 'find the plants',
      });
      return { markers: found.markers.length, contacts: found.contacts.length };
    },
  };
};
