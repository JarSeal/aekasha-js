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
import { getLimitFolder } from './_dbg__AnimationEditorLimitItems';
import type { RigItemsCtx } from './_dbg__AnimationEditorRigItems';
import { type AssetDrafts, createAssetDrafts } from './_dbg__AssetDraft';

const RIG = {
  id: 'heroRig',
  importedAsset: 'hero',
  roles: { HIPS: 'pelvis', RIGHT_HAND: 'hand_r', RIGHT_LOWER_ARM: 'forearm_r' },
  limits: { tail: { swing: 10 } },
  sockets: { weaponR: { role: 'RIGHT_HAND' }, holsterR: { role: 'HIPS' } },
  __sourcePath: 'src/app/hero.rig.json',
};
const BONES = ['pelvis', 'spine', 'forearm_r', 'hand_r', 'tail'];
const DEPTHS = [0, 1, 2, 3, 1];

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

// p401 Phase 4: the Skeleton tab's joint limit of the selected bone, in the rig's draft

const limit = () => find([getLimitFolder(ctx)], 'Joint limit').content!;
const field = (label: string) => find(limit(), label);

test("a role's default shown, read-only; another kind starts from it, then its ranges", () => {
  expect(read(field('Limit'), 'get')).toBe('No bone selected');
  select('forearm_r');
  expect(read(field('Limit'), 'get')).toBe(
    'hinge about X, -15° to 155°\nthe humanoid default for RIGHT_LOWER_ARM'
  );
  expect(read(field('Kind'), 'get')).toBe('DEFAULT');
  expect(read(field('Twist (°)'), 'disabled')).toBe(true);
  expect(read(field('Twist (°)'), 'get')).toEqual({ min: -15, max: 155 });
  expect(read(field('Swing (°)'), 'hidden')).toBe(true);

  // A hinge of its own, from the default's values, under its role
  change(field('Kind'), 'HINGE');
  expect(rig().limits).toEqual({
    tail: { swing: 10 },
    RIGHT_LOWER_ARM: { hinge: 'X', twist: [-15, 155] },
  });
  expect(read(field('Twist (°)'), 'disabled')).toBe(false);
  change(field('Twist (°)'), { min: -20.4, max: 120 });
  change(field('Hinge axis'), 'Z');
  expect(rig().limits!.RIGHT_LOWER_ARM).toEqual({ hinge: 'Z', twist: [-20, 120] });
  expect(read(field('Limit'), 'get')).toBe(
    "hinge about Z, -20° to 120°\nthe rig's, by RIGHT_LOWER_ARM"
  );

  // Swing and twist: the range kept, a cone; then an ellipse
  change(field('Kind'), 'SWING_TWIST');
  expect(rig().limits!.RIGHT_LOWER_ARM).toEqual({ swing: 45, twist: [-20, 120] });
  change(field('Swing (°)'), { x: 60, y: 30 });
  expect(rig().limits!.RIGHT_LOWER_ARM).toEqual({ swing: [60, 30], twist: [-20, 120] });

  // Free takes the default off; the default again takes the entry out
  change(field('Kind'), 'FREE');
  expect(rig().limits!.RIGHT_LOWER_ARM).toEqual({});
  expect(read(field('Twist (°)'), 'hidden')).toBe(true);
  change(field('Kind'), 'DEFAULT');
  expect(rig().limits).toEqual({ tail: { swing: 10 } });
  // One undo each
  undo();
  expect(rig().limits!.RIGHT_LOWER_ARM).toEqual({});
});

test('a bone without a role: its own entry by name, its kinds without the default', () => {
  select('tail');
  expect(read(field('Limit'), 'get')).toBe("swing 10°, any twist\nthe rig's, by tail");
  const kinds = (read(field('Kind'), 'options') as { value: string }[]).map(({ value }) => value);
  expect(kinds).toEqual(['FREE', 'SWING_TWIST', 'HINGE']);
  // Its last entry taken out: the rig's limits with it
  change(field('Kind'), 'FREE');
  expect(rig().limits).toEqual({ tail: {} });
  select('spine');
  expect(read(field('Kind'), 'get')).toBe('FREE');
  change(field('Kind'), 'HINGE');
  expect(rig().limits).toEqual({ tail: {}, spine: { hinge: 'X', twist: [-90, 90] } });
});
