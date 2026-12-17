import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { TimelineItemRef } from '../../../../ui/data/timeline/TimelineTypes';
import type { EditorClip } from './_dbg__AnimationEditorAssets';
import type { ClipMetadataEdit } from './_dbg__AnimationEditorDraft';
import type { MetadataEditing } from './_dbg__AnimationEditorMetadata';
import { createMetadataEdits } from './_dbg__AnimationEditorMetadataEdits';
import type { MetadataValues } from './_dbg__ClipDraft';
import { createItemIds } from './_dbg__ClipMetadataEdit';
import { getContactsLaneId, getMetadataLanes, MARKERS_LANE } from './_dbg__ClipMetadata';
import type { ClipPlants } from './_dbg__FootPlants';

const edits: ClipMetadataEdit[] = [];
let isWritten = true;
vi.mock('./_dbg__AnimationEditorDraft', () => ({
  editClipMetadata: (edit: ClipMetadataEdit) => {
    edits.push(edit);
    return isWritten;
  },
}));
let hasSampledClip = true;
vi.mock('./_dbg__AnimationEditorMetadata', () => ({
  getLaneKey: (setId: string, clip: { importId: string; name: string }, laneId: string) =>
    `${setId}|${clip.importId}/${clip.name}|${laneId}`,
  getSampledClip: () => (hasSampledClip ? { duration: 1 } : null),
}));
const sampledBones: number[][] = [];
vi.mock('./_dbg__SampledCurves', () => ({
  sampleBonePositions: (
    _rig: unknown,
    _clip: unknown,
    bones: number[],
    opts: { frames: number }
  ) => {
    sampledBones.push(bones);
    return bones.map(() => new Float64Array((opts.frames + 1) * 3));
  },
}));
const PLANTS: ClipPlants = {
  markers: [
    { name: 'footL', time: 0.1 },
    { name: 'footR', time: 0.6 },
  ],
  contacts: [
    { name: 'footL', start: 0.1, end: 0.4 },
    { name: 'footR', start: 0.6, end: 0.9 },
  ],
};
const plantInputs: { duration: number; fps: number; isLoop: boolean }[] = [];
vi.mock('./_dbg__FootPlants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./_dbg__FootPlants')>()),
  findClipPlants: (_tracks: unknown, input: { duration: number; fps: number; isLoop: boolean }) => {
    plantInputs.push(input);
    return PLANTS;
  },
}));

const CLIP: EditorClip = {
  importId: 'moves',
  name: 'Walk_Loop',
  key: 'moves/Walk_Loop',
  duration: 1,
  frameRate: 30,
  speed: 1,
  clipSets: ['base'],
  namingSets: ['base'],
};
const ROLES = { LEFT_FOOT: 'foot_l', RIGHT_FOOT: 'foot_r' };
const FEET = [
  { foot: 'LEFT_FOOT', name: 'Left foot', label: 'Left foot', bone: 1, toes: -1 },
  { foot: 'RIGHT_FOOT', name: 'Right foot', label: 'Right foot', bone: 2, toes: -1 },
];
const VALUES: MetadataValues = {
  markers: [
    { name: 'footL', time: 0 },
    { name: 'mid', time: 0.5 },
  ],
  notifies: [{ name: 'step', time: 0.2, bone: 'LEFT_FOOT', minWeight: 0.5 }],
  contacts: [{ foot: 'LEFT_FOOT', start: 0, end: 0.3 }],
  speed: 1.2,
};

let selected: TimelineItemRef | null = null;
const bar = {
  getSelected: () => selected,
  setSelected: vi.fn((ref: TimelineItemRef | null) => {
    selected = ref;
  }),
};

/** The metadata view's editing state, its lanes made as the view makes them */
const createMetadata = (values = VALUES) => {
  const ids = createItemIds();
  const lanes = getMetadataLanes({ ...values, speed: undefined, setId: 'base' }, FEET, {
    isLoop: true,
    getIds: (laneId, laneValues) => ids.getIds(`base|moves/Walk_Loop|${laneId}`, laneValues),
  });
  const editing = {
    setId: 'base',
    clip: CLIP,
    values,
    source: { data: { rig: { names: ['root', 'foot_l', 'foot_r'] } }, roles: ROLES },
    feet: FEET,
    lanes,
  } as unknown as MetadataEditing;
  return { getEditing: () => editing, ids, refresh: vi.fn(), lanes };
};

const findLane = (lanes: ReturnType<typeof createMetadata>['lanes'], id: string) =>
  lanes.find((lane) => lane.id === id)!;

beforeEach(() => {
  edits.length = 0;
  sampledBones.length = 0;
  plantInputs.length = 0;
  isWritten = true;
  hasSampledClip = true;
  selected = null;
  bar.setSelected.mockClear();
});

describe('createMetadataEdits', () => {
  test("writes a lane's gesture at its end only, labelled by the item", () => {
    const metadata = createMetadata();
    const lane = findLane(metadata.lanes, MARKERS_LANE);
    const moved = lane.items.map((item) => (item.label === 'mid' ? { ...item, time: 0.6 } : item));
    const mid = lane.items[1].id;
    const editsApi = createMetadataEdits(metadata, bar);
    const change = {
      lane: MARKERS_LANE,
      item: mid,
      action: 'move' as const,
      prev: [...lane.items],
    };
    expect(editsApi.onLanesChange(moved, { ...change, last: false })).toBeNull();
    expect(edits).toHaveLength(0);
    expect(editsApi.onLanesChange(moved, { ...change, last: true })).toBeNull();
    expect(edits).toEqual([
      {
        setId: 'base',
        clip: CLIP,
        values: {
          markers: [
            { name: 'footL', time: 0 },
            { name: 'mid', time: 0.6 },
          ],
        },
        label: 'move marker mid',
      },
    ]);
    // The moved item keeps its id in the lane made from what was written
    const next = metadata.ids.getIds(`base|moves/Walk_Loop|${MARKERS_LANE}`, [
      { name: 'footL', time: 0 },
      { name: 'mid', time: 0.6 },
    ]);
    expect(next).toEqual(lane.items.map(({ id }) => id));
  });

  test('takes back an unnamed marker or a write the set refuses', () => {
    const metadata = createMetadata();
    const lane = findLane(metadata.lanes, MARKERS_LANE);
    const editsApi = createMetadataEdits(metadata, bar);
    const added = [...lane.items, { id: 'new', time: 0.8, label: '' }];
    const change = {
      lane: MARKERS_LANE,
      item: 'new',
      action: 'add' as const,
      prev: [...lane.items],
    };
    expect(editsApi.onLanesChange(added, { ...change, last: true })).toBe('A marker needs a name');
    expect(edits).toHaveLength(0);
    expect(metadata.refresh).toHaveBeenCalledTimes(1);
    isWritten = false;
    const named = [...lane.items, { id: 'new', time: 0.8, label: 'x' }];
    expect(editsApi.onLanesChange(named, { ...change, last: true })).toContain(
      "isn't in the clip set"
    );
    expect(metadata.refresh).toHaveBeenCalledTimes(2);
  });

  test("edits the selected item's fields, a field's drag one coalesced entry", () => {
    const metadata = createMetadata();
    const lane = findLane(metadata.lanes, 'notifies');
    selected = { lane: 'notifies', item: lane.items[0].id };
    const editsApi = createMetadataEdits(metadata, bar);
    expect(editsApi.getSelected()).toMatchObject({
      lane: 'notifies',
      target: { kind: 'notifies' },
      item: { label: 'step @LEFT_FOOT', minWeight: 0.5 },
    });
    expect(editsApi.editSelected({ minWeight: 0.8 }, 'min weight')).toBeNull();
    expect(edits[0]).toMatchObject({
      values: { notifies: [{ name: 'step', time: 0.2, bone: 'LEFT_FOOT', minWeight: 0.8 }] },
      label: 'min weight notify step @LEFT_FOOT',
      coalesceKey: `notifies/${lane.items[0].id}/min weight`,
    });
  });

  test('moves the selected contact to the other foot, the selection with it', () => {
    const metadata = createMetadata();
    const left = getContactsLaneId('LEFT_FOOT');
    const right = getContactsLaneId('RIGHT_FOOT');
    const id = findLane(metadata.lanes, left).items[0].id;
    selected = { lane: left, item: id };
    createMetadataEdits(metadata, bar).setSelectedFoot('RIGHT_FOOT');
    expect(edits[0]).toMatchObject({
      values: { contacts: [{ foot: 'RIGHT_FOOT', start: 0, end: 0.3 }] },
      label: 'move contact to RIGHT_FOOT',
    });
    expect(selected).toEqual({ lane: right, item: id });
    const ids = metadata.ids.getIds(`base|moves/Walk_Loop|${right}`, [
      { foot: 'RIGHT_FOOT', start: 0, end: 0.3 },
    ]);
    expect(ids).toEqual([id]);
  });

  test('deletes the selected item and sets the speed', () => {
    const metadata = createMetadata();
    const lane = findLane(metadata.lanes, MARKERS_LANE);
    selected = { lane: MARKERS_LANE, item: lane.items[0].id };
    const editsApi = createMetadataEdits(metadata, bar);
    editsApi.deleteSelected();
    expect(selected).toBeNull();
    expect(edits[0]).toMatchObject({
      values: { markers: [{ name: 'mid', time: 0.5 }] },
      label: 'delete marker footL',
    });
    editsApi.setSpeed(null);
    expect(edits[1]).toMatchObject({
      values: { speed: null },
      label: 'no speed',
      coalesceKey: 'speed',
    });
  });

  test('finds the plants on the feet by role and merges them, the rest kept', () => {
    const metadata = createMetadata();
    const editsApi = createMetadataEdits(metadata, bar);
    expect(editsApi.getFindPlantsReason()).toBeNull();
    expect(editsApi.findPlants()).toEqual({ markers: 2, contacts: 2 });
    expect(sampledBones).toEqual([[1, 2]]);
    expect(plantInputs).toEqual([{ duration: 1, fps: 60, isLoop: true }]);
    expect(edits[0]).toMatchObject({
      label: 'find the plants',
      values: {
        markers: [
          { name: 'footL', time: 0.1 },
          { name: 'mid', time: 0.5 },
          { name: 'footR', time: 0.6 },
        ],
        notifies: [
          { name: 'footL', time: 0.1, bone: 'LEFT_FOOT', minWeight: 0.5 },
          { name: 'step', time: 0.2, bone: 'LEFT_FOOT', minWeight: 0.5 },
          { name: 'footR', time: 0.6, bone: 'RIGHT_FOOT', minWeight: 0.5 },
        ],
        contacts: [
          { foot: 'LEFT_FOOT', start: 0.1, end: 0.4 },
          { foot: 'RIGHT_FOOT', start: 0.6, end: 0.9 },
        ],
      },
    });
  });

  test("says why the plants can't be found", () => {
    const metadata = createMetadata();
    const editsApi = createMetadataEdits(metadata, bar);
    hasSampledClip = false;
    expect(editsApi.getFindPlantsReason()).toBe("The clip's import hasn't loaded");
    expect(editsApi.findPlants()).toEqual({ error: "The clip's import hasn't loaded" });
    const none = createMetadataEdits({ ...metadata, getEditing: () => null }, bar);
    expect(none.getFindPlantsReason()).toContain('Pick a clip in a clip set');
    expect(edits).toHaveLength(0);
  });
});
