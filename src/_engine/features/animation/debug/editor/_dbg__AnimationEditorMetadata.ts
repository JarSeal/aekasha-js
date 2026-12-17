// p383 Phase 3
/**
 * The animation editor's clip metadata and curves, shown with the transport bar: the clip sets that
 * hold the shown clip's metadata (one picked), its lanes on the timeline (`_dbg__ClipMetadata.ts`),
 * flashed as the playing transport passes them (its clock, not the evaluator's notifies: V8), and
 * the curves under it (`_dbg__ClipCurvesChart.ts`): the root's ground speed and turn, and each
 * foot's height and ground speed (`_dbg__FootCurves.ts`) over its contacts.
 */
import type { TimelineRange } from '../../../../ui/data/timeline/TimelineTypes';
import { getImportedAnimation } from '../../../../kernel/assets/import/ImportRegistry';
import type { AnimationData } from '../../AnimationTypes';
import type { BoneRoleMap, ClipContact, ClipSetDef } from '../../graph/AnimGraphTypes';
import type { ClipRootMotion } from '../../RootMotion';
import type { EditorClip } from './_dbg__AnimationEditorAssets';
import type { CurveRow } from './_dbg__ClipCurvesChart';
import {
  type EditorFoot,
  getClipMetadata,
  getDefaultClipSet,
  getEditorFeet,
  getMetadataLanes,
  getPassableItems,
  isTimePassed,
  type PassableItem,
} from './_dbg__ClipMetadata';
import { DEFAULT_FRAME_RATE } from './_dbg__Transport';
import type { TransportBar } from './_dbg__TransportBar';
import { getRootMotionCurves } from './_dbg__RootTravel';
import { sampleFootCurves } from './_dbg__FootCurves';

/** What the curves of a clip are drawn from. */
export type ClipCurvesSource = {
  /** The model's id: a clip set's bare names without an import are its */
  modelId: string;
  clip: EditorClip;
  /** The clip set picked, null for the default (`getDefaultClipSet`) */
  setId: string | null;
  clipSets: Readonly<Record<string, ClipSetDef>> | undefined;
  /** The model's instance in the preview: its rig */
  data: AnimationData;
  /** Its rig JSON's roles */
  roles: BoneRoleMap | undefined;
  /** The clip's root curves when its root moves or turns */
  motion: ClipRootMotion | null;
};

export type EditorMetadata = {
  /** Shows a clip's metadata and curves; null for none. */
  show: (source: ClipCurvesSource | null) => void;
  /** The clip set whose metadata shows, null for none. */
  getSetId: () => string | null;
  /** The clip set picked when it isn't the default one (`getDefaultClipSet`), else null: what's
   * saved. */
  getPickedSetId: () => string | null;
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

/** The root's row: its ground speed and its turn */
const getRootRow = (motion: ClipRootMotion): CurveRow => {
  const curves = getRootMotionCurves(motion);
  const turnScale = Math.max(MIN_TURN_SCALE, curves.maxTurn);
  return {
    id: 'root',
    label: 'Root',
    series: [
      {
        label: 'Speed',
        times: curves.speedTimes,
        values: curves.speeds,
        min: 0,
        max: Math.max(MIN_SPEED_SCALE, curves.maxSpeed),
        color: 'var(--aek-chart-1)',
        format: formatSpeed,
        step: 0.01,
      },
      {
        label: 'Turn',
        times: curves.turnTimes,
        values: curves.turns,
        min: -turnScale,
        max: turnScale,
        color: 'var(--aek-chart-2)',
        format: formatTurn,
        step: 1,
      },
    ],
    zero: { series: 1, value: 0 },
  };
};

/** A row per foot: its height and its ground speed, its contacts behind them */
const getFootRows = (
  source: ClipCurvesSource,
  feet: readonly EditorFoot[],
  contacts: readonly ClipContact[]
): CurveRow[] => {
  const { clip, data, motion } = source;
  const animation = getImportedAnimation(clip.importId);
  const found = animation?.clips.find(({ name }) => name === clip.name);
  if (!animation || !found) return [];
  const curves = sampleFootCurves({
    rig: data.rig,
    buffer: found.buffer,
    clipRig: animation.rig,
    duration: clip.duration,
    frameRate: clip.frameRate || DEFAULT_FRAME_RATE,
    motion,
    feet,
  });
  let minHeight = 0;
  for (const { heights } of curves.feet)
    for (const h of heights) minHeight = Math.min(minHeight, h);
  const maxHeight = Math.max(MIN_HEIGHT_SCALE, curves.maxHeight);
  const maxSpeed = Math.max(MIN_SPEED_SCALE, curves.maxSpeed);
  return curves.feet.map(({ bone, heights, speeds }) => {
    const foot = feet.find((candidate) => candidate.bone === bone)!;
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
      bands: contacts.filter((contact) => contact.foot === foot.foot),
      duration: clip.duration,
      zero: { series: 0, value: 0 },
    };
  });
};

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

  return {
    show: (source) => {
      if (!source) {
        setId = defaultId = null;
        passable = rows = [];
        bar.showMetadata([], null, []);
        bar.showCurves([], isShown);
        return;
      }
      const sets = source.clip.clipSets;
      defaultId = getDefaultClipSet(source.clipSets, sets, source.modelId, source.clip);
      setId = source.setId && sets.includes(source.setId) ? source.setId : defaultId;
      const metadata = getClipMetadata(source.clipSets, setId, source.modelId, source.clip);
      const feet = getEditorFeet(source.data.rig, source.roles, metadata);
      const lanes = getMetadataLanes(metadata, feet);
      passable = getPassableItems(lanes);
      bar.showMetadata(sets, setId, lanes);
      rows = [
        ...(source.motion ? [getRootRow(source.motion)] : []),
        ...getFootRows(source, feet, metadata?.contacts ?? []),
      ];
      bar.showCurves(rows, isShown);
    },
    getSetId: () => setId,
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
