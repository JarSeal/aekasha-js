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

import type { DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import type { SceneRigDef } from '../../AnimationSchema';
import { getAssetJson, registerAssetEdits } from './_dbg__AnimationEditorAssetEdits';
import type { EditorBone } from './_dbg__AnimationEditorBones';
import {
  getBoneRoleItems,
  getRigDraftItems,
  getSocketsFolder,
  type RigItemsCtx,
} from './_dbg__AnimationEditorRigItems';
import { type AssetDrafts, createAssetDrafts } from './_dbg__AssetDraft';

const RIG = {
  id: 'heroRig',
  importedAsset: 'hero',
  roles: { HIPS: 'pelvis', RIGHT_HAND: 'hand_r' },
  sockets: { weaponR: { role: 'RIGHT_HAND' }, holsterR: { role: 'HIPS' } },
  __sourcePath: 'src/app/hero.rig.json',
};
const BONES = ['pelvis', 'spine_01', 'neck_01', 'head', 'hand_r', 'hand_l'];
const DEPTHS = [0, 1, 2, 3, 3, 3];

let drafts: AssetDrafts;
let selected: EditorBone | null;
let socket: string | null;
const notify = vi.fn();
const ctx: RigItemsCtx = {
  getRig: () => (getAssetJson('rigs', 'heroRig') ?? undefined) as SceneRigDef | undefined,
  getManifestBones: () => BONES.map((name, i) => ({ name, depth: DEPTHS[i] })),
  getBoneNames: () => BONES,
  getSelectedBone: () => selected,
  getSocket: () => socket,
  selectSocket: (name) => {
    socket = name;
  },
  notify,
};
const select = (name: string) => {
  const index = BONES.indexOf(name);
  selected = { id: String(index), index, name, roles: [], sockets: [] } as unknown as EditorBone;
};

type Item = Record<string, unknown> & { label?: string; title?: string; content?: Item[] };
const find = (items: readonly (DebuggerPaneItem | Item)[], name: string): Item => {
  for (const item of items as unknown as Item[]) {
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
const rig = () => ctx.getRig()!;
const undo = () => {
  const last = m.recorded.pop()!;
  m.handlers.get(last.type)!.undo(last.payload);
};

beforeEach(() => {
  m.recorded.length = 0;
  drafts = createAssetDrafts();
  selected = null;
  socket = null;
  notify.mockClear();
  registerAssetEdits({
    getDrafts: () => drafts,
    persist: () => {},
    getFileData: () => ({ rigs: { heroRig: RIG } }),
    onChange: () => {},
  });
});

test('a bone’s role: one a bone, moved from another, an undo each', () => {
  const role = find(getBoneRoleItems(ctx), 'Role');
  expect(read(role, 'disabled')).toBe(true);
  select('hand_l');
  expect(read(role, 'get')).toBe('');
  change(role, 'RIGHT_HAND');
  expect(rig().roles).toEqual({ HIPS: 'pelvis', RIGHT_HAND: 'hand_l' });
  expect(m.recorded.at(-1)!.label).toBe('heroRig: hand_l as RIGHT_HAND');
  expect(read(role, 'get')).toBe('RIGHT_HAND');
  change(role, '');
  expect(rig().roles).toEqual({ HIPS: 'pelvis' });
  undo();
  undo();
  expect(rig().roles).toEqual(RIG.roles);
  // Back at the file: no draft
  expect(drafts.rigs).toEqual({});
});

test('Find roles by name adds the missing ones in one entry, and says when there are none', () => {
  click(find(getRigDraftItems(ctx), 'Find roles by name'));
  expect(m.recorded).toHaveLength(1);
  expect(rig().roles).toMatchObject({ ...RIG.roles, NECK: 'neck_01', LEFT_HAND: 'hand_l' });
  expect(notify).toHaveBeenLastCalledWith(expect.stringMatching(/^Found \d+: /), false);
  click(find(getRigDraftItems(ctx), 'Find roles by name'));
  expect(m.recorded).toHaveLength(1);
  expect(notify).toHaveBeenLastCalledWith(expect.stringMatching(/^No role to add/), false);
  expect(read(find(getRigDraftItems(ctx), 'Edits'), 'get')).toBeTruthy();
});

test('sockets: added at a bone, renamed in place, moved, offset, removed', () => {
  const folder = [getSocketsFolder(ctx)];
  const add = find(folder, 'Add at the selected bone');
  expect(read(add, 'disabled')).toBe(true);
  select('hand_r');
  click(add);
  expect(socket).toBe('rightHand');
  expect(rig().sockets!.rightHand).toEqual({ role: 'RIGHT_HAND' });
  select('spine_01');
  click(add);
  expect(socket).toBe('socket');
  expect(rig().sockets!.socket).toEqual({ bone: 'spine_01' });

  // A taken or malformed name is refused with why
  const name = find(folder, 'Name');
  change(name, 'weaponR');
  expect(notify).toHaveBeenLastCalledWith('The rig has a socket “weaponR”', true);
  change(name, 'spineMount');
  expect(Object.keys(rig().sockets!)).toEqual(['weaponR', 'holsterR', 'rightHand', 'spineMount']);
  expect(socket).toBe('spineMount');

  change(find(folder, 'On'), 'role:HIPS');
  expect(rig().sockets!.spineMount).toEqual({ role: 'HIPS' });
  expect(read(find(folder, 'On'), 'get')).toBe('role:HIPS');
  const position = find(folder, 'Position (m)');
  change(position, { x: 0, y: 0.1, z: 0 });
  change(position, { x: 0, y: 0.2, z: 0 });
  // A drag's ticks: one entry
  expect(m.recorded.filter(({ label }) => label === 'heroRig: spineMount position')).toHaveLength(
    1
  );
  const scale = find(folder, 'Scale');
  change(scale, 2);
  expect(rig().sockets!.spineMount).toEqual({
    role: 'HIPS',
    position: { x: 0, y: 0.2, z: 0 },
    scale: 2,
  });
  change(scale, 1);
  expect(rig().sockets!.spineMount).toEqual({ role: 'HIPS', position: { x: 0, y: 0.2, z: 0 } });

  click(find(folder, 'Remove the socket'));
  expect(Object.keys(rig().sockets!)).toEqual(['weaponR', 'holsterR', 'rightHand']);
  expect(socket).toBe('weaponR');
  expect(read(find(folder, 'Name'), 'get')).toBe('weaponR');
});

test('the last socket removed takes the key out, and a rig-less model shows none', () => {
  const folder = [getSocketsFolder(ctx)];
  socket = 'weaponR';
  click(find(folder, 'Remove the socket'));
  click(find(folder, 'Remove the socket'));
  expect(rig().sockets).toBeUndefined();
  expect(socket).toBeNull();
  expect(read(find(folder, 'Name'), 'disabled')).toBe(true);
  expect(read(folder[0] as Item, 'hidden')).toBe(false);
  registerAssetEdits({
    getDrafts: () => drafts,
    persist: () => {},
    getFileData: () => ({ rigs: {} }),
    onChange: () => {},
  });
  expect(read(folder[0] as Item, 'hidden')).toBe(true);
});
