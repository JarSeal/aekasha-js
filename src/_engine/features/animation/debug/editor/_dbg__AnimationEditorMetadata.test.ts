import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { AnimationData } from '../../AnimationTypes';
import type { ClipSetDef } from '../../graph/AnimGraphTypes';
import type { ClipRootMotion } from '../../RootMotion';
import type { EditorClip } from './_dbg__AnimationEditorAssets';
import { createEditorMetadata } from './_dbg__AnimationEditorMetadata';
import type { CurveRow } from './_dbg__ClipCurvesChart';
import type { FootCurvesInput } from './_dbg__FootCurves';

vi.mock('../../../../kernel/assets/import/ImportRegistry', () => ({
  getImportedAnimation: (importId: string) =>
    importId === 'moves'
      ? { rig: { names: ['root'] }, clips: [{ name: 'Walk', buffer: new ArrayBuffer(8) }] }
      : undefined,
}));
const sampled: FootCurvesInput[] = [];
vi.mock('./_dbg__FootCurves', () => ({
  sampleFootCurves: (input: FootCurvesInput) => {
    sampled.push(input);
    const times = Float32Array.from([0, 1]);
    return {
      times,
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
});

const CLIP: EditorClip = {
  importId: 'moves',
  name: 'Walk',
  key: 'moves/Walk',
  duration: 2,
  frameRate: 30,
  speed: 1,
  clipSets: ['base', 'tired'],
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
    clips: { walk: { clip: 'Walk', notifies: [{ name: 'step', time: 1 }] } },
  },
};
const DATA = { rig: { names: ['root', 'foot_l', 'foot_r', 'toes_l'] } } as unknown as AnimationData;
const ROLES = { LEFT_FOOT: 'foot_l', RIGHT_FOOT: 'foot_r', LEFT_TOES: 'toes_l' };
const MOTION = {
  times: Float32Array.from([0, 2]),
  distances: Float32Array.from([0, 2]),
  yawTimes: Float32Array.from([0, 2]),
  yaws: Float32Array.from([0, 0]),
} as ClipRootMotion;

const source = (setId: string | null, motion: ClipRootMotion | null = MOTION) => ({
  modelId: 'hero',
  clip: CLIP,
  setId,
  clipSets: CLIP_SETS,
  data: DATA,
  roles: ROLES,
  motion,
});
const lastRows = (): CurveRow[] => bar.showCurves.mock.lastCall![0];

describe("the editor's metadata", () => {
  test('the set holding most of the clip, its lanes, the root and the feet it names', () => {
    const metadata = createEditorMetadata(bar, true);
    metadata.show(source(null));
    expect(metadata.getSetId()).toBe('base');
    const [sets, setId, lanes] = bar.showMetadata.mock.lastCall!;
    expect([sets, setId]).toEqual([['base', 'tired'], 'base']);
    expect(lanes.map(({ id }: { id: string }) => id)).toEqual(['markers', 'contacts:LEFT_FOOT']);
    // Only the foot its contacts name, sampled with the root's curves
    expect(sampled[0].feet.map(({ bone, toes }) => [bone, toes])).toEqual([[1, 3]]);
    expect(sampled[0].motion).toBe(MOTION);
    expect(lastRows().map(({ id }) => id)).toEqual(['root', 'foot:LEFT_FOOT']);
    expect(lastRows()[1].bands).toEqual([{ foot: 'LEFT_FOOT', start: 1.5, end: 0.25 }]);
    expect(bar.showCurves.mock.lastCall![1]).toBe(true);
  });

  test('a set picked; one no longer holding the clip is the first; no root row in place', () => {
    const metadata = createEditorMetadata(bar, true);
    metadata.show(source('tired', null));
    expect(metadata.getSetId()).toBe('tired');
    expect(bar.showMetadata.mock.lastCall![2].map(({ id }: { id: string }) => id)).toEqual([
      'notifies',
    ]);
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
    metadata.flashPassed(0.4, 0.6, 0, range);
    expect(bar.flash.mock.calls).toEqual([['markers', '0']]);
    // Round the loop's end: the contact's start, then the marker
    metadata.flashPassed(1.4, 0.6, 1, range);
    expect(bar.flash.mock.calls.slice(1)).toEqual([
      ['markers', '0'],
      ['contacts:LEFT_FOOT', '0'],
    ]);
    metadata.setCurvesShown(true);
    expect(bar.showCurves.mock.lastCall).toEqual([lastRows(), true]);
    metadata.show(null);
    expect(metadata.getSetId()).toBeNull();
    expect(bar.showMetadata.mock.lastCall).toEqual([[], null, []]);
    bar.flash.mockClear();
    metadata.flashPassed(0, 2, 2, range);
    expect(bar.flash).not.toHaveBeenCalled();
  });
});
