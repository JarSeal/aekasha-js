import { beforeAll, beforeEach, expect, test, vi } from 'vitest';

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

import type { CMPHandle } from '../../../../ui/core/CMPTypes';
import { createHudRoot, getHUDRootCMP } from '../../../../ui/core/HUD';
import { registerBuiltInIcons } from '../../../../ui/core/icons/SvgIcon';
import { stubKitDomAsync } from '../../../../ui/testing/KitDom';
import type { ClipSetDef } from '../../graph/AnimGraphTypes';
import type { AnimationEditorData, EditorClip } from './_dbg__AnimationEditorAssets';
import { getAssetJson, registerAssetEdits } from './_dbg__AnimationEditorAssetEdits';
import {
  type AnimationEditorClipSetCtx,
  getClipOptions,
  getClipSetTab,
  getClipSetTabSetId,
} from './_dbg__AnimationEditorClipSetTab';
import type { ClipSetTabState } from './_dbg__AnimationEditorStore';
import { type AssetDrafts, createAssetDrafts } from './_dbg__AssetDraft';
import type { ClipDrafts } from './_dbg__ClipDraft';

beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot')! });
  registerBuiltInIcons();
});

const WALK = { clip: 'Walk', markers: [{ name: 'footL', time: 0 }] };
const SET = {
  id: 'moves',
  importId: 'moves',
  clips: { idle: 'Idle', walk: WALK },
  __sourcePath: 'src/app/moves.clipSet.json',
};
const clip = (importId: string, name: string): EditorClip => ({
  importId,
  name,
  key: `${importId}/${name}`,
  duration: 1,
  frameRate: 30,
  speed: 0,
  clipSets: [],
  namingSets: [],
});
const GROUPS = [
  { importId: 'hero', title: 'Own clips', clips: [clip('hero', 'Wave')] },
  {
    importId: 'moves',
    title: 'Moves',
    clips: ['Idle', 'Walk', 'Jog'].map((name) => clip('moves', name)),
  },
];

let drafts: AssetDrafts;
let clipDrafts: ClipDrafts;
let tab: ClipSetTabState;
let shown: EditorClip | null;
let followed: string | null;
const notify = vi.fn();
const fileData = { clipSets: { moves: SET, other: { id: 'other', clips: {} } } };
const ctx: AnimationEditorClipSetCtx = {
  getData: () =>
    ({
      clipSets: {
        moves: getAssetJson('clipSets', 'moves'),
        other: getAssetJson('clipSets', 'other'),
      },
      importedAssets: {
        moves: { id: 'moves', __animation: { clips: [{ name: 'Idle' }] } },
        rock: { id: 'rock' },
      },
    }) as unknown as AnimationEditorData,
  getDrafts: () => clipDrafts,
  getModelId: () => 'hero',
  getState: () => tab,
  persist: () => {},
  getFollowedSetId: () => followed,
  getClipGroups: () => GROUPS,
  getShownClip: () => shown,
  create: vi.fn(),
  notify,
  refresh: () => {},
};

type Item = Record<string, unknown> & { label?: string; title?: string; content?: Item[] };
let roots: CMPHandle[] = [];
/** The tab's pane items, and its list root added to the HUD */
const build = () => {
  for (const root of roots) root.remove();
  const content = (getClipSetTab(ctx).content as () => unknown[])();
  roots = content.filter((part): part is CMPHandle => !(part as { pane?: true }).pane);
  for (const root of roots) getHUDRootCMP().add(root);
  return content.flatMap((part) => (part as { pane?: true; content?: Item[] }).content ?? []);
};
const find = (items: readonly Item[], name: string): Item => {
  for (const item of items) {
    if ((item.label ?? item.title) === name) return item;
    const inner = item.content && find(item.content, name);
    if (inner) return inner;
  }
  return undefined as never;
};
const change = (item: Item, value: unknown) =>
  (item.onChange as (v: unknown, c: object) => void)(value, { last: true, prev: undefined });
const click = (item: Item) => (item.onClick as () => void)();
const read = (item: Item, key: string) => (item[key] as () => unknown)();
const set = () => getAssetJson('clipSets', 'moves') as unknown as ClipSetDef;
const undo = () => {
  const last = m.recorded.pop()!;
  m.handlers.get(last.type)!.undo(last.payload);
};

beforeEach(() => {
  m.recorded.length = 0;
  drafts = createAssetDrafts();
  clipDrafts = {};
  tab = { setId: null, slot: null, filter: '' };
  shown = null;
  followed = 'moves';
  notify.mockClear();
  registerAssetEdits({
    getDrafts: () => drafts,
    persist: () => {},
    getFileData: () => fileData,
    onChange: () => {},
  });
});

test('the set: picked, else the one it follows', () => {
  expect(getClipSetTabSetId(ctx)).toBe('moves');
  tab.setId = 'other';
  expect(getClipSetTabSetId(ctx)).toBe('other');
  // A pick the data lacks follows
  tab.setId = 'gone';
  expect(getClipSetTabSetId(ctx)).toBe('moves');
  followed = null;
  expect(getClipSetTabSetId(ctx)).toBeNull();
  const items = build();
  expect(read(find(items, 'Clips of'), 'disabled')).toBe(true);
  expect(read(find(items, 'Add the shown clip'), 'disabled')).toBe(true);
  expect(read(find(items, 'Off'), 'get')).toMatch(/^No clip set/);
});

test('the slots listed with their clips and the metadata their clips hold, drafts counted', () => {
  clipDrafts = { moves: { 'moves/Idle': { notifies: [{ name: 'blink', time: 0.5 }] } } };
  build();
  const text = roots.map((root) => root.elem.textContent).join('');
  expect(text).toContain('idleIdlenotifies');
  expect(text).toContain('walkWalkmarkers');
});

test('the shown clip added as a slot, renamed in place, removed: an undo each', () => {
  const items = build();
  shown = clip('hero', 'Wave');
  click(find(items, 'Add the shown clip'));
  expect(set().clips.wave).toEqual({ importId: 'hero', name: 'Wave' });
  expect(tab.slot).toBe('wave');
  expect(m.recorded.at(-1)!.label).toBe('moves: add wave');
  // Again: another name
  click(find(items, 'Add the shown clip'));
  expect(Object.keys(set().clips)).toEqual(['idle', 'walk', 'wave', 'wave2']);

  tab.slot = 'wave';
  const name = find(items, 'Slot');
  change(name, 'idle');
  expect(notify).toHaveBeenLastCalledWith('The set has a slot “idle”', true);
  change(name, 'greet');
  expect(Object.keys(set().clips)).toEqual(['idle', 'walk', 'greet', 'wave2']);
  expect(tab.slot).toBe('greet');
  click(find(items, 'Remove the slot'));
  expect(Object.keys(set().clips)).toEqual(['idle', 'walk', 'wave2']);
  expect(tab.slot).toBeNull();
  expect(read(find(items, 'Slot'), 'disabled')).toBe(true);
  for (let i = 0; i < 4; i++) undo();
  expect(drafts.clipSets).toEqual({});
});

test("a slot's clip: its metadata kept while it's the clip, variants added, weighted, removed", () => {
  const items = build();
  tab.slot = 'walk';
  const clipField = find(items, 'Clip');
  expect(read(clipField, 'get')).toBe('moves/Walk');
  expect(read(find(items, 'Its metadata'), 'get')).toBe('markers');
  expect(read(find(items, 'Weight'), 'hidden')).toBe(true);
  // The shown clip, which the slot hasn't, is the new variant
  shown = clip('moves', 'Jog');
  click(find(items, 'Add a variant'));
  expect(set().clips.walk).toEqual({ variants: [{ clip: WALK }, { clip: 'Jog' }] });
  expect(read(find(items, 'Weight'), 'hidden')).toBe(false);
  // The fields edit the new one
  expect(read(clipField, 'get')).toBe('moves/Jog');
  const weight = find(items, 'Weight');
  change(weight, 2);
  change(weight, 3);
  expect(m.recorded.filter(({ label }) => label === 'moves: walk weight')).toHaveLength(1);
  change(clipField, 'hero/Wave');
  expect(set().clips.walk).toEqual({
    variants: [{ clip: WALK }, { clip: { importId: 'hero', name: 'Wave' }, weight: 3 }],
  });
  click(find(items, 'Remove the variant'));
  expect(set().clips.walk).toEqual(WALK);
  // Another clip: the metadata was Walk's
  change(clipField, 'moves/Idle');
  expect(set().clips.walk).toBe('Idle');
  expect(read(find(items, 'Its metadata'), 'get')).toBe('None');
});

test("the set's import changed with every clip kept, in one entry", () => {
  const items = build();
  expect(read(find(items, 'Clips of'), 'options')).toEqual([
    { label: 'None: the model’s own', value: '' },
    { label: 'moves', value: 'moves' },
  ]);
  change(find(items, 'Clips of'), '');
  expect(set()).toEqual({
    id: 'moves',
    clips: {
      idle: { importId: 'moves', name: 'Idle' },
      walk: { ...WALK, clip: { importId: 'moves', name: 'Walk' } },
    },
  });
  expect(m.recorded).toHaveLength(1);
  undo();
  expect(drafts.clipSets).toEqual({});
});

test("the clips offered: the model's and its libraries', then the slot's others", () => {
  expect(getClipOptions(GROUPS, ['moves/Walk', 'elf/Dance'], 'hero')).toEqual([
    { label: 'Wave', value: 'hero/Wave' },
    { label: 'Idle (Moves)', value: 'moves/Idle' },
    { label: 'Walk (Moves)', value: 'moves/Walk' },
    { label: 'Jog (Moves)', value: 'moves/Jog' },
    { label: 'elf/Dance (not this model’s)', value: 'elf/Dance' },
  ]);
  // A set of the library's: its clips bare, the model's own with their title
  expect(getClipOptions(GROUPS, [], 'moves').slice(0, 2)).toEqual([
    { label: 'Wave (Own clips)', value: 'hero/Wave' },
    { label: 'Idle', value: 'moves/Idle' },
  ]);
});
