import { beforeEach, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({
  recorded: [] as { type: string; label: string; payload: unknown; coalesceKey?: string }[],
  handlers: new Map<string, { undo: (p: unknown) => void; redo: (p: unknown) => void }>(),
}));
vi.mock(import('../../../../debug/_dbg__UndoRedo'), async (importOriginal) => ({
  ...(await importOriginal()),
  _recordUndoRedoAction: (type: string, label: string, payload: unknown) => {
    m.recorded.push({ type, label, payload: JSON.parse(JSON.stringify(payload)) });
  },
  _recordOrCoalesceUndoRedoAction: ((
    type: string,
    label: string,
    payload: { prev: unknown; next: unknown },
    coalesceKey: string
  ) => {
    const top = m.recorded.at(-1);
    if (top?.coalesceKey === coalesceKey) {
      top.payload = { ...(top.payload as object), next: payload.next };
      return;
    }
    m.recorded.push({ type, label, payload: JSON.parse(JSON.stringify(payload)), coalesceKey });
  }) as never,
  _registerUndoRedoActionHandler: ((type: string, handler: never) => {
    m.handlers.set(type, handler);
  }) as never,
}));

import type { SceneRigDef } from '../../AnimationSchema';
import { getRigRagdollPlan } from '../../ragdoll/RagdollPlanCache';
import {
  makeRagdollTestFigure,
  RAGDOLL_TEST_BONES,
  RAGDOLL_TEST_ROLES,
} from '../../ragdoll/RagdollTestFigure';
import { getAssetJson, registerAssetEdits } from './_dbg__AnimationEditorAssetEdits';
import type { EditorBone } from './_dbg__AnimationEditorBones';
import {
  getRagdollDraw,
  getRagdollFolder,
  type RagdollItemsCtx,
} from './_dbg__AnimationEditorRagdollItems';
import { type AssetDrafts, createAssetDrafts } from './_dbg__AssetDraft';

// p406 Phase 2 section 4: the Skeleton tab's Ragdoll folder, in the rig's draft, on the plan's ring
// figure (its plan the engine's cache's, by the draft's objects)

const FIGURE = makeRagdollTestFigure();
const NAMES = RAGDOLL_TEST_BONES.map(({ name }) => name);
const RIG = {
  id: 'figureRig',
  importedAsset: 'figure',
  roles: RAGDOLL_TEST_ROLES,
  __sourcePath: 'src/app/figure.rig.json',
};

let drafts: AssetDrafts;
let selected: EditorBone | null;
const notify = vi.fn();
const ctx: RagdollItemsCtx = {
  getRig: () => (getAssetJson('rigs', 'figureRig') ?? undefined) as SceneRigDef | undefined,
  getPlan: () => {
    const rig = ctx.getRig();
    return rig ? getRigRagdollPlan(FIGURE.rig, rig.roles, rig.ragdoll, () => FIGURE.meshes) : null;
  },
  getBoneNames: () => NAMES,
  getSelectedBone: () => selected,
  selectBone: (index) => select(NAMES[index]),
  notify,
};
const select = (name: string | undefined) => {
  const index = name === undefined ? -1 : NAMES.indexOf(name);
  selected = index < 0 ? null : ({ id: String(index), index, name } as unknown as EditorBone);
};

type Item = Record<string, unknown> & { label?: string; title?: string; content?: Item[] };
const folder = () => getRagdollFolder(ctx, () => {}) as unknown as Item;
const field = (name: string): Item =>
  folder().content!.find((item) => (item.label ?? item.title) === name)!;
const change = (item: Item, value: unknown, last = true) =>
  (item.onChange as (v: unknown, c: object) => void)(value, { last, prev: undefined });
const read = (name: string, key = 'get') => (field(name)[key] as () => unknown)();
const click = (name: string) => (field(name).onClick as () => void)();
const ragdoll = () => ctx.getRig()!.ragdoll;
const undo = () => {
  const last = m.recorded.pop()!;
  m.handlers.get(last.type)!.undo(last.payload);
};

beforeEach(() => {
  m.recorded.length = 0;
  drafts = createAssetDrafts();
  selected = null;
  notify.mockClear();
  registerAssetEdits({
    getDrafts: () => drafts,
    persist: () => {},
    getFileData: () => ({ rigs: { figureRig: RIG } }),
    onChange: () => {},
  });
});

test('the plan without a bone; a segment picked selects its bone', () => {
  expect(read('Plan')).toBe('14 bodies, 13 joints, 70.0 kg');
  expect(read('Segment')).toBe('');
  expect(read('Body', 'hidden')).toBe(true);
  change(field('Segment'), 'LEFT_LOWER_LEG');
  expect(selected?.name).toBe('calf_l');
  expect(read('Segment')).toBe('LEFT_LOWER_LEG');
  expect(read('Body')).toMatch(/ kg, a capsule 5\.5 cm × .*\ncarries calf_l$/);
  expect(read('Joint')).toBe('hinge 0° to 145°');
  expect(read('Twist (°)', 'hidden')).toBe(true);
  expect(read('Hinge (°)')).toEqual({ min: 0, max: 145 });
  // A segment the rig has no bone for is told
  const roles = { ...RAGDOLL_TEST_ROLES, LEFT_FOOT: undefined };
  const noFoot: RagdollItemsCtx = { ...ctx, getRig: () => ({ ...RIG, roles }) };
  change(
    getRagdollFolder(noFoot, () => {}).content.find(
      (i) => 'label' in i && i.label === 'Segment'
    ) as Item,
    'LEFT_FOOT'
  );
  expect(notify).toHaveBeenLastCalledWith('The rig has no bone for LEFT_FOOT (LEFT_FOOT)', true);
});

test("a joint's range and the capsule's size, a drag one entry, each undone", () => {
  select('lowerarm_l');
  // A drag's ticks, then its end at the last tick's value (a slider's), one entry
  change(field('Hinge (°)'), { min: 4, max: 130 }, false);
  change(field('Hinge (°)'), { min: 5.4, max: 120 }, false);
  change(field('Hinge (°)'), { min: 5.4, max: 120 });
  expect(ragdoll()).toEqual({ segments: { LEFT_LOWER_ARM: { joint: { hinge: [5, 120] } } } });
  expect(m.recorded).toHaveLength(1);
  // The plan made again from the draft
  expect(read('Hinge (°)')).toEqual({ min: 5, max: 120 });
  expect(
    ctx.getPlan()!.plan!.joints.some((j) => Array.isArray(j.ranges) && j.ranges[0] === 5)
  ).toBe(true);

  change(field('Radius (m)'), 0.05);
  expect(read('Radius (m)')).toBe(0.05);
  expect(read('Body')).toContain("the rig's size");
  expect(read('Fit again', 'disabled')).toBe(false);
  click('Fit again');
  expect(ragdoll()).toEqual({ segments: { LEFT_LOWER_ARM: { joint: { hinge: [5, 120] } } } });
  expect(read('Radius (m)')).toBeCloseTo(0.04, 6);
  click('Reset the segment');
  expect(ragdoll()).toBeUndefined();
  undo();
  expect(ragdoll()).toEqual({ segments: { LEFT_LOWER_ARM: { joint: { hinge: [5, 120] } } } });
});

test('a hand turned on, a required segment held on, the capsule, the share and the mass', () => {
  select('hand_l');
  expect(read('Body')).toBe('Off: its bones in LEFT_LOWER_ARM');
  expect(read('On')).toBe(false);
  expect(read('Radius (m)', 'disabled')).toBe(true);
  change(field('On'), true);
  expect(ragdoll()).toEqual({ segments: { LEFT_HAND: { enabled: true } } });
  expect(read('Plan')).toBe('15 bodies, 14 joints, 70.0 kg');
  expect(read('Body')).toMatch(/\ncarries hand_l, finger_l$/);
  // The wrist: a ball joint's three ranges
  expect(read('Twist (°)')).toEqual({ min: -45, max: 45 });
  expect(read('Hinge (°)', 'hidden')).toBe(true);

  select('hips');
  expect(read('On', 'disabled')).toBe(true);
  expect(read('Joint')).toBe('none (the root)');
  change(field('Capsule'), 'ALONG');
  change(field('Mass share (%)'), 12);
  change(field('Total mass (kg)'), 80);
  expect(ragdoll()).toEqual({
    totalMass: 80,
    segments: { PELVIS: { capsule: 'ALONG', massPercent: 12 }, LEFT_HAND: { enabled: true } },
  });
  expect(read('Plan')).toBe('15 bodies, 14 joints, 80.0 kg');
  // Back to the defaults: nothing of the pelvis's left
  change(field('Capsule'), 'ACROSS');
  change(field('Mass share (%)'), 11.17);
  expect(ragdoll()).toEqual({ totalMass: 80, segments: { LEFT_HAND: { enabled: true } } });
});

test("the chest's ranges on the pelvis without an abdomen; the stage's draw", () => {
  select('spine1');
  change(field('On'), false);
  select('spine3');
  expect(read('Joint')).toBe(
    "ball: twist ±30°, swing Y -30° to 50°, swing Z ±30°\nthe whole spine's: no abdomen"
  );
  change(field('Swing Y (°)'), { min: -30, max: 50 });
  expect(ragdoll()).toEqual({ segments: { ABDOMEN: { enabled: false } } });

  // What the stage draws: the plan, the selected segment's body; the same object while neither
  // changes
  const plan = ctx.getPlan()!.plan!;
  const draw = getRagdollDraw(ctx)!;
  expect(draw.plan).toBe(plan);
  expect(plan.bodies[draw.selected].segment).toBe('CHEST');
  expect(getRagdollDraw(ctx)).toBe(draw);
  select('root');
  expect(getRagdollDraw(ctx)!.selected).toBe(-1);
});

test('without a rig JSON, the note says why and nothing is drawn', () => {
  const none: RagdollItemsCtx = { ...ctx, getRig: () => undefined, getPlan: () => null };
  const items = getRagdollFolder(none, () => {}).content as unknown as Item[];
  expect(items.find((i) => i.label === 'Plan')!.hidden).toBeTypeOf('function');
  expect(getRagdollDraw(none)).toBeNull();
  expect((items.find((i) => i.label === 'Segment')!.disabled as () => boolean)()).toBe(true);
});
