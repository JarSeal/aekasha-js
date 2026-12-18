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

import { CMP } from '../../../../ui/core/CMP';
import { createHudRoot, getHUDRootCMP } from '../../../../ui/core/HUD';
import { registerBuiltInIcons } from '../../../../ui/core/icons/SvgIcon';
import { dispatchKey, stubKitDomAsync } from '../../../../ui/testing/KitDom';
import type { AnimGraphDef, BoneMaskEntry } from '../../graph/AnimGraphTypes';
import { GRAPH_TEST_HUMANOID, HUMANOID, HUMANOID_ROLES } from '../../graph/AnimGraphTestRig';
import { editAsset, getAssetJson, registerAssetEdits } from './_dbg__AnimationEditorAssetEdits';
import { type BoneMaskItemsCtx, getBoneMaskFolder } from './_dbg__AnimationEditorBoneMaskItems';
import type { EditorBone } from './_dbg__AnimationEditorBones';
import { type AssetDrafts, createAssetDrafts } from './_dbg__AssetDraft';
import { resolveMask } from './_dbg__MaskEdit';

const RIG = GRAPH_TEST_HUMANOID.rig;
const GRAPH = {
  id: 'g',
  facts: {},
  masks: {
    upperBody: [
      { role: 'SPINE_1', weight: 0.3 },
      { bone: 'chest', weight: 1 },
    ],
    legs: [{ role: 'LEFT_UPPER_LEG', weight: 1 }],
  },
  layers: [
    { name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'idle' } }] },
    {
      name: 'upper',
      mask: 'upperBody',
      entry: 'idle',
      states: [{ name: 'idle', motion: { slot: 'idle' } }],
    },
  ],
  __sourcePath: 'src/app/g.animGraph.json',
};

let drafts: AssetDrafts;
let selected: EditorBone | null;
let maskName: string | null;
const notify = vi.fn();
const selectBone = vi.fn((index: number) => select(RIG.names[index]));
const graph = () => getAssetJson('animGraphs', 'g') as unknown as AnimGraphDef;
const mask = (): readonly BoneMaskEntry[] => graph().masks![maskName!];
const ctx: BoneMaskItemsCtx = {
  getGraphId: () => 'g',
  getGraph: graph,
  getMaskName: () => maskName,
  selectMask: (name) => {
    maskName = name;
  },
  editMask: (name, value, label, coalesceKey) =>
    editAsset({ type: 'animGraphs', id: 'g', path: ['masks', name], value, label, coalesceKey }) ===
    null,
  getRig: () => RIG,
  getRoles: () => HUMANOID_ROLES,
  getSelectedBone: () => selected,
  selectBone,
  getWeights: () => resolveMask(mask(), RIG, HUMANOID_ROLES).weights,
  notify,
};
function select(name: string) {
  const index = RIG.names.indexOf(name);
  selected = { id: String(index), index, name, roles: [], sockets: [], children: [] };
}

type Item = Record<string, unknown> & {
  label?: string;
  title?: string;
  type?: string;
  content?: Item[];
  build?: (c: ReturnType<typeof CMP>) => () => void;
};
const folder = () => getBoneMaskFolder(ctx, () => {}) as unknown as Item;
const find = (name: string): Item =>
  folder().content!.find((item) => (item.label ?? item.title) === name)!;
const change = (item: Item, value: unknown) =>
  (item.onChange as (v: unknown, c: object) => void)(value, { last: true, prev: undefined });
const read = (item: Item, key: string) => (item[key] as () => unknown)();
const undo = () => {
  const last = m.recorded.pop()!;
  m.handlers.get(last.type)!.undo(last.payload);
};

beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot')! });
  registerBuiltInIcons();
});

beforeEach(() => {
  m.recorded.length = 0;
  drafts = createAssetDrafts();
  selected = null;
  maskName = 'upperBody';
  notify.mockClear();
  selectBone.mockClear();
  registerAssetEdits({
    getDrafts: () => drafts,
    persist: () => {},
    getFileData: () => ({ animGraphs: { g: GRAPH } }),
    onChange: () => {},
  });
});

test('says why there’s nothing to paint, and offers the graph’s masks with their layers', () => {
  expect(read(find('Mask'), 'options')).toEqual([
    { label: 'upperBody (upper)', value: 'upperBody' },
    { label: 'legs (no layer)', value: 'legs' },
  ]);
  change(find('Mask'), 'legs');
  expect(maskName).toBe('legs');
  maskName = null;
  expect(read(find('Mask'), 'disabled')).toBe(true);
  expect(read(find('Weight'), 'disabled')).toBe(true);
  const container = CMP();
  getHUDRootCMP().add(container);
  folder().content![0].build!(container);
  expect(container.elem.textContent).toBe('Pick a mask.');
  container.remove();
});

test('a bone’s weight: from above, set on a new entry after its source, then on its own', () => {
  select('spine2');
  expect(read(find('From'), 'get')).toBe('0.3 from spine1');
  expect(read(find('Weight'), 'get')).toBeCloseTo(0.3);
  expect(read(find('Its children too'), 'disabled')).toBe(true);
  const weight = find('Weight');
  change(weight, 0.6);
  change(weight, 0.7);
  // The drag: one entry, a new one for it by its role, after the one it took its weight from
  expect(m.recorded).toHaveLength(1);
  expect(m.recorded[0].label).toBe('g: upperBody: spine2 at 0.6');
  expect(mask()).toEqual([
    { role: 'SPINE_1', weight: 0.3 },
    { role: 'SPINE_2', weight: 0.7 },
    { bone: 'chest', weight: 1 },
  ]);
  expect(read(find('From'), 'get')).toBe('0.7: its own entry');
  change(weight, 0.5);
  expect(mask()[1]).toEqual({ role: 'SPINE_2', weight: 0.5 });
  undo();
  expect(graph().masks).toEqual(GRAPH.masks);
  expect(drafts.animGraphs).toEqual({});
});

test('its entry: alone or with its children, by role or name, removed', () => {
  select('spine1');
  change(find('Its children too'), false);
  expect(mask()[0]).toEqual({ role: 'SPINE_1', weight: 0.3, children: false });
  expect(read(find('Its children too'), 'get')).toBe(false);
  expect(read(find('By'), 'options')).toEqual([
    { label: 'Role: SPINE_1', value: 'role' },
    { label: 'Name: spine1', value: 'bone' },
  ]);
  change(find('By'), 'bone');
  expect(mask()[0]).toEqual({ bone: 'spine1', weight: 0.3, children: false });
  expect(read(find('By'), 'get')).toBe('bone');
  (find('Remove its entry').onClick as () => void)();
  expect(mask()).toEqual([{ bone: 'chest', weight: 1 }]);
  expect(read(find('From'), 'get')).toBe('0: no entry reaches it');
  expect(m.recorded).toHaveLength(3);
});

test('the entries: in order, the selected bone’s own one selected, a pick selecting its bone, moved by Alt + arrow', () => {
  const container = CMP();
  getHUDRootCMP().add(container);
  // The note, the list and the legend
  const refreshes = folder()
    .content!.filter((item) => item.type === 'custom')
    .map((item) => item.build!(container));
  const rows = () => [...container.elem.querySelectorAll<HTMLElement>('[role="option"]')];
  expect(rows().map((row) => row.textContent)).toEqual([
    'SPINE_1 · spine10.3 and below',
    'chest1 and below',
  ]);
  select('chest');
  refreshes.forEach((refresh) => refresh?.());
  expect(rows().map((row) => row.getAttribute('aria-selected'))).toEqual(['false', 'true']);
  rows()[0].click();
  expect(selectBone).toHaveBeenLastCalledWith(HUMANOID.spine1);
  refreshes.forEach((refresh) => refresh?.());
  dispatchKey(rows()[0], 'keydown', 'ArrowDown', { altKey: true });
  expect(mask()).toEqual([
    { bone: 'chest', weight: 1 },
    { role: 'SPINE_1', weight: 0.3 },
  ]);
  expect(m.recorded.at(-1)!.label).toBe('g: upperBody: move an entry');
  // An entry whose bone the rig lacks is told, not selected
  editAsset({
    type: 'animGraphs',
    id: 'g',
    path: ['masks', 'upperBody'],
    value: [...mask(), { role: 'LEFT_HAND', weight: 1 }],
    label: 'add',
  });
  refreshes.forEach((refresh) => refresh?.());
  expect(rows()[2].textContent).toBe('LEFT_HAND1 · the rig has no bone for it');
  selectBone.mockClear();
  rows()[2].click();
  expect(selectBone).not.toHaveBeenCalled();
  expect(notify).toHaveBeenLastCalledWith('The model’s rig has no bone for this entry', true);
  container.remove();
});

test('the legend counts the bones at each weight', () => {
  const container = CMP();
  getHUDRootCMP().add(container);
  const legend = folder().content!.at(-1)!;
  legend.build!(container);
  expect([...container.elem.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
    '1 · 1 bone',
    '0.3 · 2 bones',
    '0 · 8 bones',
  ]);
  container.remove();
});
