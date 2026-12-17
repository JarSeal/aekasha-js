import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { AnimationData } from '../../AnimationTypes';
import type { ClipSetDef } from '../../graph/AnimGraphTypes';
import type { ClipRootMotion } from '../../RootMotion';
import type { EditorClip } from './_dbg__AnimationEditorAssets';
import { createEditorMetadata } from './_dbg__AnimationEditorMetadata';
import type { ClipDrafts } from './_dbg__ClipDraft';
import type { CurveRow } from './_dbg__ClipCurvesChart';
import { CROSSFADE } from './_dbg__Crossfade';
import type { SampledCurvesInput } from './_dbg__SampledCurves';

const BUFFERS = { Walk: new ArrayBuffer(8), Stop: new ArrayBuffer(8) };
vi.mock('../../../../kernel/assets/import/ImportRegistry', () => ({
  getImportedAnimation: (importId: string) =>
    importId === 'moves'
      ? {
          rig: { names: ['root'] },
          clips: Object.entries(BUFFERS).map(([name, buffer]) => ({ name, buffer })),
        }
      : undefined,
}));
const MOTION = {
  distance: 2,
  times: Float32Array.from([0, 2]),
  distances: Float32Array.from([0, 2]),
  yawTimes: Float32Array.from([0, 2]),
  yaws: Float32Array.from([0, 0]),
} as ClipRootMotion;
const STILL = { ...MOTION, distance: 0 } as ClipRootMotion;
/** The walk moves; the stop, and the walk with `isWalkStill`, don't */
let isWalkStill = false;
vi.mock('../../RootMotion', () => ({
  getClipRootMotion: (buffer: ArrayBuffer) =>
    buffer === BUFFERS.Walk && !isWalkStill ? MOTION : STILL,
}));
const sampled: SampledCurvesInput[] = [];
vi.mock('./_dbg__SampledCurves', () => ({
  sampleClipCurves: (input: SampledCurvesInput) => {
    sampled.push(input);
    const times = Float32Array.from([0, 1]);
    const isMoving = input.clips.some(({ motion }) => motion);
    return {
      times,
      root: isMoving ? { speeds: times, turns: times, maxSpeed: 1, maxTurn: 1 } : null,
      feet: input.feet
        .filter(({ bone }) => bone >= 0)
        .map(({ bone }) => ({ bone, heights: Float32Array.from([0, 0.2]), speeds: times })),
      maxHeight: 0.2,
      maxSpeed: 1,
    };
  },
}));

const bar = { showMetadata: vi.fn(), showCurves: vi.fn(), flash: vi.fn() };
beforeEach(() => {
  bar.showMetadata.mockClear();
  bar.showCurves.mockClear();
  bar.flash.mockClear();
  sampled.length = 0;
  isWalkStill = false;
  drafts = {};
});

const CLIP: EditorClip = {
  importId: 'moves',
  name: 'Walk',
  key: 'moves/Walk',
  duration: 2,
  frameRate: 30,
  speed: 1,
  clipSets: ['base', 'tired'],
  namingSets: ['base', 'tired'],
};
const CLIP_SETS: Record<string, ClipSetDef> = {
  base: {
    importId: 'moves',
    clips: {
      walk: {
        clip: 'Walk',
        markers: [{ name: 'footL', time: 0.5 }],
        contacts: [{ foot: 'LEFT_FOOT', start: 1.5, end: 0.25 }],
      },
    },
  },
  tired: {
    importId: 'moves',
    clips: {
      walk: { clip: 'Walk', notifies: [{ name: 'step', time: 1 }] },
      stop: {
        clip: 'Stop',
        markers: [{ name: 'halt', time: 0.25 }],
        contacts: [{ foot: 'RIGHT_FOOT', start: 0.5, end: 1 }],
      },
    },
  },
};
const STOP: EditorClip = {
  ...CLIP,
  name: 'Stop',
  key: 'moves/Stop',
  duration: 1,
  clipSets: ['tired'],
  namingSets: ['tired'],
};
const DATA = { rig: { names: ['root', 'foot_l', 'foot_r', 'toes_l'] } } as unknown as AnimationData;
const ROLES = { LEFT_FOOT: 'foot_l', RIGHT_FOOT: 'foot_r', LEFT_TOES: 'toes_l' };
const TIMING = { duration: 0.5, start: 1.5, from: 0, isFirstLooping: true };

let drafts: ClipDrafts = {};
const source = (setId: string | null, isCrossfade = false) => ({
  modelId: 'hero',
  clip: CLIP,
  setId,
  clipSets: CLIP_SETS,
  drafts,
  data: DATA,
  roles: ROLES,
  crossfade: isCrossfade ? { clip: STOP, timing: TIMING } : null,
});
const lastRows = (): CurveRow[] => bar.showCurves.mock.lastCall![0];
type ShownLane = { id: string; editable?: boolean; items: { id: string; time: number }[] };
const lastLanes = (): ShownLane[] => bar.showMetadata.mock.lastCall![2];
const laneOf = (id: string) => lastLanes().find((lane) => lane.id === id)!;
const EVERY_LANE = ['markers', 'notifies', 'contacts:LEFT_FOOT', 'contacts:RIGHT_FOOT'];

describe("the editor's metadata", () => {
  test('the set holding most of the clip, its lanes, the root and the feet it names', () => {
    const metadata = createEditorMetadata(bar, true);
    metadata.show(source(null));
    expect(metadata.getSetId()).toBe('base');
    const [sets, setId, lanes] = bar.showMetadata.mock.lastCall!;
    expect([sets, setId]).toEqual([['base', 'tired'], 'base']);
    // One clip's: every kind's lane, editable, a contacts lane per foot role too
    expect(lanes.map(({ id }: ShownLane) => id)).toEqual(EVERY_LANE);
    expect(lanes.every(({ editable }: ShownLane) => editable)).toBe(true);
    expect(metadata.getEditing()).toMatchObject({ setId: 'base', clip: CLIP });
    // The foot its contacts name, then the other's role, sampled with the root's curves
    expect(sampled[0].feet.map(({ bone, toes }) => [bone, toes])).toEqual([
      [1, 3],
      [2, -1],
    ]);
    expect(sampled[0].clips.map(({ motion }) => motion)).toEqual([MOTION]);
    expect(sampled[0].duration).toBe(2);
    expect(lastRows().map(({ id }) => id)).toEqual(['root', 'foot:LEFT_FOOT', 'foot:RIGHT_FOOT']);
    expect(lastRows()[1].bands).toEqual([{ start: 1.5, end: 0.25 }]);
    expect(lastRows()[1].duration).toBe(2);
    expect(bar.showCurves.mock.lastCall![1]).toBe(true);
  });

  test('a set picked; one no longer holding the clip is the first; no root row in place', () => {
    const metadata = createEditorMetadata(bar, true);
    isWalkStill = true;
    metadata.show(source('tired'));
    expect(metadata.getSetId()).toBe('tired');
    expect(lastLanes().map(({ id }) => id)).toEqual(EVERY_LANE);
    expect(laneOf('notifies').items.map(({ time }) => time)).toEqual([1]);
    // Without contacts the rig's feet by role
    expect(sampled[0].feet.map(({ bone }) => bone)).toEqual([1, 2]);
    expect(lastRows().map(({ id }) => id)).toEqual(['foot:LEFT_FOOT', 'foot:RIGHT_FOOT']);
    expect(metadata.getPickedSetId()).toBe('tired');
    metadata.show(source('gone'));
    expect(metadata.getSetId()).toBe('base');
    expect(metadata.getPickedSetId()).toBe(null);
  });

  test('flashes what the playing transport passed, the curves shown or not, none cleared', () => {
    const metadata = createEditorMetadata(bar, false);
    metadata.show(source(null));
    expect(bar.showCurves.mock.lastCall![1]).toBe(false);
    const range = { start: 0, end: 2 };
    const marker = laneOf('markers').items[0].id;
    const contact = laneOf('contacts:LEFT_FOOT').items[0].id;
    metadata.flashPassed(0.4, 0.6, 0, range);
    expect(bar.flash.mock.calls).toEqual([['markers', marker]]);
    // Round the loop's end: the contact's start, then the marker
    metadata.flashPassed(1.4, 0.6, 1, range);
    expect(bar.flash.mock.calls.slice(1)).toEqual([
      ['markers', marker],
      ['contacts:LEFT_FOOT', contact],
    ]);
    metadata.setCurvesShown(true);
    expect(bar.showCurves.mock.lastCall).toEqual([lastRows(), true]);
    metadata.show(null);
    expect(metadata.getSetId()).toBeNull();
    expect(bar.showCurves.mock.lastCall).toEqual([[], true]);
    expect(bar.showMetadata.mock.lastCall).toEqual([[], null, []]);
    bar.flash.mockClear();
    metadata.flashPassed(0, 2, 2, range);
    expect(bar.flash).not.toHaveBeenCalled();
  });

  test("a crossfade: the fade's span, each clip's lanes on its part, the blend sampled", () => {
    const metadata = createEditorMetadata(bar, true);
    metadata.show(source(null, true));
    // The walk's set has no stop: the stop's metadata is its own default's
    const lanes = bar.showMetadata.mock.lastCall![2];
    expect(
      lanes.map(({ id, items }: { id: string; items: { id: string; time: number }[] }) => [
        id,
        items.map(({ id: item, time }) => `${item}@${time}`),
      ])
    ).toEqual([
      ['crossfade', ['0@1.5']],
      ['markers', ['a:0@0.5', 'b:0@1.75']],
      ['contacts:LEFT_FOOT', ['a:0:0@1.5', 'a:0:1@0']],
      ['contacts:RIGHT_FOOT', ['b:0@2']],
    ]);
    const input = sampled[0];
    expect(input.clips.map(({ duration }) => duration)).toEqual([2, 1]);
    expect(input.duration).toBe(2.5);
    const out = new Float64Array(4);
    input.readClips!(1.75, out);
    expect(out[CROSSFADE.SECOND_TIME]).toBeCloseTo(0.25);
    expect(out[CROSSFADE.SECOND_WEIGHT]).toBeCloseTo(0.5);
    expect(lastRows().map(({ id }) => id)).toEqual(['root', 'foot:LEFT_FOOT', 'foot:RIGHT_FOOT']);
    expect(lastRows()[2].bands).toEqual([{ start: 2, end: 2.5 }]);
  });

  test('a draft over the file: an edit read again by a refresh, the curves sampled again only for new feet', () => {
    const metadata = createEditorMetadata(bar, true);
    metadata.show(source('base'));
    expect(sampled).toHaveLength(1);
    drafts.base = {
      'moves/Walk': { contacts: [{ foot: 'LEFT_FOOT', start: 1.25, end: 0.5 }] },
    };
    metadata.refresh();
    expect(sampled).toHaveLength(1);
    expect(metadata.getSetId()).toBe('base');
    expect(laneOf('contacts:LEFT_FOOT').items).toMatchObject([{ time: 1.25, end: 0.5 }]);
    expect(lastRows()[1].bands).toEqual([{ start: 1.25, end: 0.5 }]);
    // A contact of a foot by its bone: the feet change, so the curves are sampled again
    drafts.base['moves/Walk'].contacts = [{ foot: 'foot_r', start: 0, end: 1 }];
    metadata.refresh();
    expect(sampled).toHaveLength(2);
    expect(lastRows().map(({ id }) => id)).toEqual(['root', 'foot:foot_r', 'foot:LEFT_FOOT']);
    // Nothing shown: nothing to read
    metadata.show(null);
    metadata.refresh();
    expect(bar.showMetadata.mock.lastCall).toEqual([[], null, []]);
  });
});
