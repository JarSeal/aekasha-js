// p383 Phase 4 (section 4)
/**
 * The Clip tab's clip set actions on the shown clip: why its set's edits can't be saved, the sync
 * groups its markers no longer make a map for, the other sets naming it with metadata that differs
 * and "Copy to them" (`copyClipMetadata`: one undo entry), and "Add to a clip set" for a clip in
 * none: the sets it can go into, one of which the Clip set tab opens on (its "Add the shown clip"
 * adds it as a draft edit).
 */
import type { AnimationEditorData, EditorClip } from './_dbg__AnimationEditorAssets';
import { copyClipMetadata, getEditedMetadata } from './_dbg__AnimationEditorDraft';
import type { MetadataEditing } from './_dbg__AnimationEditorMetadata';
import {
  type ClipSetTarget,
  getAssetSaveProblem,
  listClipSetTargets,
} from './_dbg__AnimationEditorSave';
import {
  type ClipDrafts,
  getClipDraft,
  METADATA_KINDS,
  type MetadataKind,
} from './_dbg__ClipDraft';
import { getFileMetadata } from './_dbg__ClipMetadata';
import {
  getSyncWarnings,
  listMetadataDifferences,
  type MetadataDifference,
  type SyncGroupRef,
} from './_dbg__ClipSetSave';
import { isLoopClipName } from './_dbg__FootPlants';

export type ClipSetActions = {
  /** Why the shown set's edits can't be saved, null when they can or there are none */
  getSaveProblem: () => string | null;
  /** The sync groups the shown markers no longer make a map for, each `<group>: why` */
  getSyncWarnings: () => string[];
  /** The other sets naming the shown clip (none while nothing is edited) */
  getOtherSetIds: () => string[];
  /** Those whose metadata differs from the shown set's, with the kinds that do */
  getDifferences: () => MetadataDifference[];
  /** The kinds the shown set's draft holds of the clip: what "Copy to them" copies by default */
  getDraftedKinds: () => MetadataKind[];
  /** Copies those kinds of the shown set's metadata into the other sets: the sets it changed */
  copyToOthers: (kinds: readonly MetadataKind[]) => string[];
  /** The sets the shown clip can be added to; none unless it's in no set */
  getAddTargets: () => ClipSetTarget[];
  /** Opens the Clip set tab on a set, whose "Add the shown clip" adds it */
  openInClipSetTab: (setId: string) => void;
};

/** What the actions read of the view. */
export type ClipSetActionDeps = {
  getData: () => AnimationEditorData;
  getDrafts: () => ClipDrafts;
  /** The shown clip's metadata as it's edited, null while none or a crossfade shows */
  getEditing: () => MetadataEditing | null;
  /** The clip shown, null for none or a crossfade */
  getClip: () => EditorClip | null;
  /** Opens the Clip set tab on a set */
  openInClipSetTab: (setId: string) => void;
};

/** The graphs' sync groups, one per marker list: the graphs sharing it in its name */
const listSyncGroups = (data: AnimationEditorData): SyncGroupRef[] => {
  const byMarkers = new Map<string, { names: Set<string>; markers: readonly string[] }>();
  for (const [graphId, graph] of Object.entries(data.animGraphs ?? {})) {
    for (const [name, { markers }] of Object.entries(graph.syncGroups ?? {})) {
      const entry = byMarkers.get(markers.join('\n')) ?? { names: new Set(), markers };
      entry.names.add(`${graphId}.${name}`);
      byMarkers.set(markers.join('\n'), entry);
    }
  }
  return [...byMarkers.values()].map(({ names, markers }) => ({
    id: `${markers.join(', ')} (${[...names].join(', ')})`,
    markers,
  }));
};

/** Creates the actions over the view's state. */
export const createClipSetActions = (deps: ClipSetActionDeps): ClipSetActions => {
  const getOtherSetIds = () => {
    const editing = deps.getEditing();
    return editing ? editing.clip.namingSets.filter((setId) => setId !== editing.setId) : [];
  };
  const getDifferences = () => {
    const editing = deps.getEditing();
    if (!editing) return [];
    return listMetadataDifferences(
      editing.values,
      getOtherSetIds().map((setId) => ({ setId, values: getEditedMetadata(setId, editing.clip) }))
    );
  };
  return {
    getSaveProblem: () => {
      const editing = deps.getEditing();
      return editing ? getAssetSaveProblem('clipSets', editing.setId) : null;
    },
    getSyncWarnings: () => {
      const editing = deps.getEditing();
      if (!editing) return [];
      const { clip, setId, values } = editing;
      const data = deps.getData();
      const file = getFileMetadata(data.clipSets?.[setId], clip.importId, clip.key);
      return getSyncWarnings(
        file?.markers ?? [],
        values.markers,
        listSyncGroups(data),
        clip.duration,
        isLoopClipName(clip.name)
      );
    },
    getOtherSetIds,
    getDifferences,
    getDraftedKinds: () => {
      const editing = deps.getEditing();
      if (!editing) return [];
      const draft = getClipDraft(deps.getDrafts(), editing.setId, editing.clip.key);
      return METADATA_KINDS.filter((kind) => draft?.[kind] !== undefined);
    },
    copyToOthers: (kinds) => {
      const editing = deps.getEditing();
      if (!editing || !kinds.length) return [];
      const values = Object.fromEntries(kinds.map((kind) => [kind, editing.values[kind]]));
      return copyClipMetadata(editing.clip, getOtherSetIds(), values);
    },
    getAddTargets: () => {
      const clip = deps.getClip();
      return clip && !clip.namingSets.length ? listClipSetTargets(deps.getData(), clip) : [];
    },
    openInClipSetTab: deps.openInClipSetTab,
  };
};
