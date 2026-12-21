// p383 Phase 3 (sections 4 and 5)
/**
 * The animation editor's clip metadata and curves, shown with the transport bar: the clip sets that
 * hold the shown clip's metadata (one picked), its lanes on the timeline (`_dbg__ClipMetadata.ts`),
 * flashed as the playing transport passes them (its clock, not the evaluator's notifies: V8), and
 * the curves under it (`_dbg__ClipCurvesChart.ts`): the root's ground speed and turn, and each
 * foot's sole height and ground speed (`_dbg__SampledCurves.ts`) over its contacts.
 *
 * A crossfade (`_dbg__Crossfade.ts`) shows both clips on its timeline: the fade as a span, the first
 * clip's lanes up to the fade's end, the second's from its start (its metadata from the picked set
 * when that holds it, else its own default), the curves sampled from the blend.
 */
import { getImportedAnimation } from '../../../../kernel/assets/import/ImportRegistry';
import type { TimelineLane, TimelineRange } from '../../../../ui/data/timeline/TimelineTypes';
import type { AnimationData } from '../../AnimationTypes';
import type { BoneRoleMap, ClipSetDef } from '../../graph/AnimGraphTypes';
import { getClipRootMotion } from '../../RootMotion';
import { type EditorClip, type EditorClipRef, getClipKey } from './_dbg__AnimationEditorAssets';
import { createItemIds, type ItemIds } from './_dbg__ClipMetadataEdit';
import type { MetadataValues } from './_dbg__ClipDraft';
import { isLoopClipName } from './_dbg__FootPlants';
import type { CurveRow } from './_dbg__ClipCurvesChart';
import {
  type ClipMetadata,
  type EditorFoot,
  getClipMetadata,
  getContactsLaneId,
  getDefaultClipSet,
  getEditorFeet,
  getMetadataLanes,
  getPassableItems,
  isTimePassed,
  type PassableItem,
} from './_dbg__ClipMetadata';
import {
  type CrossfadeLengths,
  type CrossfadeTiming,
  getCrossfadeLanes,
  getCrossfadeLength,
  readCrossfade,
} from './_dbg__Crossfade';
import type { ClipDrafts } from './_dbg__ClipDraft';
import { hasRootMotion } from './_dbg__RootTravel';
import { type SampledClip, type SampledCurves, sampleClipCurves } from './_dbg__SampledCurves';
import { DEFAULT_FRAME_RATE } from './_dbg__Transport';
import type { TransportBar } from './_dbg__TransportBar';

/** What the metadata and the curves are drawn from. */
export type ClipCurvesSource = {
  /** The model's id: a clip set's bare names without an import are its */
  modelId: string;
  clip: EditorClip;
  /** The clip set picked, null for the default (`getDefaultClipSet`) */
  setId: string | null;
  clipSets: Readonly<Record<string, ClipSetDef>> | undefined;
  /** The editor's metadata edits not yet saved, over the files' (Phase 4) */
  drafts: ClipDrafts;
  /** The model's instance in the preview: its rig */
  data: AnimationData;
  /** Its rig JSON's roles */
  roles: BoneRoleMap | undefined;
  /** A crossfade to a second clip, null for the clip alone */
  crossfade: { clip: EditorClip; timing: CrossfadeTiming } | null;
};

/** The lanes' key for their items' ids: the set, the clip and the lane */
export const getLaneKey = (setId: string, clip: EditorClipRef, laneId: string) =>
  `${setId}|${getClipKey(clip)}|${laneId}`;

/** One clip's metadata in a clip set, as its editable lanes show it. */
export type MetadataEditing = {
  setId: string;
  clip: EditorClip;
  /** As shown: the file's with the draft over it */
  values: MetadataValues;
  source: ClipCurvesSource;
  /** The feet with a contacts lane */
  feet: readonly EditorFoot[];
  lanes: readonly TimelineLane[];
};

export type EditorMetadata = {
  /** Shows a clip's metadata and curves; null for none. */
  show: (source: ClipCurvesSource | null) => void;
  /** Reads the shown clip's metadata again (an edit, an undo): its lanes and its contacts' bands,
   * the curves sampled again only when the feet they follow changed. `changes`: the source's
   * parts as they are now (a clip set's document edited: the sets, the clip's sets naming it). */
  refresh: (changes?: Partial<Pick<ClipCurvesSource, 'clip' | 'clipSets' | 'crossfade'>>) => void;
  /** The clip set whose metadata shows, null for none. */
  getSetId: () => string | null;
  /** The clip set picked when it isn't the default one (`getDefaultClipSet`), else null: what's
   * saved. */
  getPickedSetId: () => string | null;
  /** The clip's metadata in its set as the lanes edit it, null while none or a crossfade shows. */
  getEditing: () => MetadataEditing | null;
  /** The lanes' items' ids, kept over the edits. */
  ids: ItemIds;
  /** Shows the curves, or hides them. */
  setCurvesShown: (isShown: boolean) => void;
  /** Flashes what the playing transport passed in a frame (`isTimePassed`). */
  flashPassed: (from: number, to: number, loops: number, range: Readonly<TimelineRange>) => void;
};

const formatSpeed = (speed: number) => `${speed.toFixed(2)} m/s`;
const formatTurn = (turn: number) =>
  `${Math.abs(turn)}°/s${turn > 0 ? ' left' : turn < 0 ? ' right' : ''}`;
const formatHeight = (height: number) => `${(height * 100).toFixed(1)} cm`;

/** The smallest scales, so an idle's sway isn't drawn as a run: m/s, °/s, m */
const MIN_SPEED_SCALE = 0.5;
const MIN_TURN_SCALE = 45;
const MIN_HEIGHT_SCALE = 0.1;

/** A clip as the samplers take it: its buffer, and its root's curves when it moves or turns; null
 * before its import has loaded. */
export const getSampledClip = ({ importId, name, duration }: EditorClip): SampledClip | null => {
  const animation = getImportedAnimation(importId);
  const found = animation?.clips.find((candidate) => candidate.name === name);
  if (!animation || !found) return null;
  const motion = getClipRootMotion(found.buffer, animation.rig);
  return {
    buffer: found.buffer,
    clipRig: animation.rig,
    duration,
    motion: hasRootMotion(motion) ? motion : null,
  };
};

/** The root's row: its ground speed and its turn */
const getRootRow = ({ times, root }: SampledCurves): CurveRow[] => {
  if (!root) return [];
  const turnScale = Math.max(MIN_TURN_SCALE, root.maxTurn);
  return [
    {
      id: 'root',
      label: 'Root',
      series: [
        {
          label: 'Speed',
          times,
          values: root.speeds,
          min: 0,
          max: Math.max(MIN_SPEED_SCALE, root.maxSpeed),
          color: 'var(--aek-chart-1)',
          format: formatSpeed,
          step: 0.01,
        },
        {
          label: 'Turn',
          times,
          values: root.turns,
          min: -turnScale,
          max: turnScale,
          color: 'var(--aek-chart-2)',
          format: formatTurn,
          step: 1,
        },
      ],
      zero: { series: 1, value: 0 },
    },
  ];
};

/** A row per foot: its sole's height and its ground speed, its contacts' lane's spans behind */
const getFootRows = (
  curves: SampledCurves,
  feet: readonly EditorFoot[],
  lanes: readonly TimelineLane[],
  duration: number
): CurveRow[] => {
  let minHeight = 0;
  for (const { heights } of curves.feet)
    for (const h of heights) minHeight = Math.min(minHeight, h);
  const maxHeight = Math.max(MIN_HEIGHT_SCALE, curves.maxHeight);
  const maxSpeed = Math.max(MIN_SPEED_SCALE, curves.maxSpeed);
  return curves.feet.map(({ bone, heights, speeds }) => {
    const foot = feet.find((candidate) => candidate.bone === bone)!;
    const contacts = lanes.find(({ id }) => id === getContactsLaneId(foot.foot));
    return {
      id: `foot:${foot.foot}`,
      label: foot.label,
      series: [
        {
          label: 'Sole height',
          times: curves.times,
          values: heights,
          min: minHeight,
          max: maxHeight,
          color: 'var(--aek-chart-4)',
          format: formatHeight,
          step: 0.001,
        },
        {
          label: 'Ground speed',
          times: curves.times,
          values: speeds,
          min: 0,
          max: maxSpeed,
          color: 'var(--aek-chart-5)',
          format: formatSpeed,
          step: 0.01,
        },
      ],
      bands: (contacts?.items ?? []).map(({ time, end }) => ({ start: time, end: end ?? time })),
      duration,
      zero: { series: 0, value: 0 },
    };
  });
};

/** Both clips' contacts, for their feet */
const joinContacts = (first: ClipMetadata | null, second: ClipMetadata | null) =>
  first && second ? { ...first, contacts: [...first.contacts, ...second.contacts] } : first;

/** Creates the editor's metadata view on the transport bar (nothing shown). */
export const createEditorMetadata = (
  bar: Pick<TransportBar, 'showMetadata' | 'showCurves' | 'flash'>,
  isCurvesShown: boolean
): EditorMetadata => {
  let setId: string | null = null;
  let defaultId: string | null = null;
  let passable: PassableItem[] = [];
  let rows: CurveRow[] = [];
  let isShown = isCurvesShown;
  /** A crossfade's clip times and weights, for its sampler */
  const blend = new Float64Array(4);

  /** The lanes' items' ids, over the edits */
  const ids = createItemIds();
  /** The clip's metadata edited, null while none or a crossfade shows */
  let editing: MetadataEditing | null = null;

  /** What's shown: its source, the feet its curves follow (by their bones) and the curves */
  let shown: { source: ClipCurvesSource; feetKey: string; curves: SampledCurves | null } | null =
    null;

  /** `sameAs`: the source shown, for a refresh of it (its curves kept while the feet are) */
  const show = (source: ClipCurvesSource, sameAs?: ClipCurvesSource) => {
    const { modelId, clip, clipSets, drafts, crossfade } = source;
    const sets = clip.namingSets;
    defaultId = getDefaultClipSet(clipSets, sets, modelId, clip, drafts);
    setId = source.setId && sets.includes(source.setId) ? source.setId : defaultId;
    const first = getClipMetadata(clipSets, setId, modelId, clip, drafts);
    const second =
      crossfade &&
      getClipMetadata(
        clipSets,
        setId && crossfade.clip.namingSets.includes(setId)
          ? setId
          : getDefaultClipSet(clipSets, crossfade.clip.namingSets, modelId, crossfade.clip, drafts),
        modelId,
        crossfade.clip,
        drafts
      );
    // One clip's metadata in a set is edited; a crossfade's lanes are two clips' (read-only)
    const isEditing = !crossfade && first !== null;
    const feet = getEditorFeet(
      source.data.rig,
      source.roles,
      joinContacts(first, second),
      isEditing
    );
    const lengths: CrossfadeLengths = {
      first: clip.duration,
      second: crossfade?.clip.duration ?? 0,
    };
    const lanes = crossfade
      ? getCrossfadeLanes(
          getMetadataLanes(first, feet),
          getMetadataLanes(second, feet),
          crossfade.timing,
          lengths,
          crossfade.clip.name
        )
      : getMetadataLanes(
          first,
          feet,
          isEditing
            ? {
                isLoop: isLoopClipName(clip.name),
                getIds: (laneId, values) =>
                  ids.getIds(getLaneKey(first.setId, clip, laneId), values),
              }
            : undefined
        );
    editing =
      isEditing && first
        ? {
            setId: first.setId,
            clip,
            values: {
              markers: first.markers,
              notifies: first.notifies,
              contacts: first.contacts,
              speed: first.speed ?? null,
            },
            source,
            feet,
            lanes,
          }
        : null;
    passable = getPassableItems(lanes);
    bar.showMetadata(sets, setId, lanes);

    const duration = crossfade ? getCrossfadeLength(crossfade.timing, lengths) : clip.duration;
    const feetKey = feet.map(({ bone, toes }) => `${bone}:${toes}`).join(',');
    let curves =
      sameAs && shown?.source === sameAs && shown.feetKey === feetKey ? shown.curves : null;
    if (!curves) {
      const sampled = [clip, ...(crossfade ? [crossfade.clip] : [])].map(getSampledClip);
      curves = sampled.every((one) => one)
        ? sampleClipCurves({
            rig: source.data.rig,
            clips: sampled as SampledClip[],
            duration,
            frameRate: clip.frameRate || DEFAULT_FRAME_RATE,
            feet,
            ...(crossfade && {
              readClips: (time: number, out: Float64Array) => {
                readCrossfade(crossfade.timing, lengths, time, blend);
                out.set(blend);
              },
            }),
          })
        : null;
    }
    // A refresh's source with the set as it was picked (null: the default), its data as now
    shown = { source: sameAs ? { ...source, setId: sameAs.setId } : source, feetKey, curves };
    rows = curves ? [...getRootRow(curves), ...getFootRows(curves, feet, lanes, duration)] : [];
    bar.showCurves(rows, isShown);
  };

  return {
    show: (source) => {
      if (source) {
        show(source);
        return;
      }
      setId = defaultId = null;
      shown = editing = null;
      passable = rows = [];
      bar.showMetadata([], null, []);
      bar.showCurves([], isShown);
    },
    refresh: (changes) => {
      // The same source: its set as shown, so a draft giving another set more kinds doesn't
      // switch the lanes under the edit
      if (shown) show({ ...shown.source, ...changes, setId }, shown.source);
    },
    getSetId: () => setId,
    getEditing: () => editing,
    ids,
    getPickedSetId: () => (setId === defaultId ? null : setId),
    setCurvesShown: (next) => {
      isShown = next;
      bar.showCurves(rows, isShown);
    },
    flashPassed: (from, to, loops, range) => {
      if (from === to && !loops) return;
      for (const { lane, item, time } of passable) {
        if (isTimePassed(time, from, to, loops, range)) bar.flash(lane, item);
      }
    },
  };
};
