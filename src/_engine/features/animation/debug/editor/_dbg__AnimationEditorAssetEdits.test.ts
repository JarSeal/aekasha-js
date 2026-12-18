import { beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({
  recorded: [] as { type: string; label: string; payload: unknown; coalesceKey?: string }[],
  handlers: new Map<string, { undo: (p: unknown) => void; redo: (p: unknown) => void }>(),
}));
vi.mock(import('../../../../debug/_dbg__UndoRedo'), async (importOriginal) => ({
  ...(await importOriginal()),
  _recordUndoRedoAction: (type: string, label: string, payload: unknown) => {
    // The history keeps its payloads as JSON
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
vi.mock(import('../../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: vi.fn(),
}));

import { lwarn } from '../../../../utils/Logger';
import {
  discardAssetDraft,
  editAsset,
  getAssetJson,
  hasAssetDraft,
  registerAssetEdits,
  UNDO_DISCARD_DRAFT,
  UNDO_EDIT_ASSET,
} from './_dbg__AnimationEditorAssetEdits';
import { type AssetDrafts, createAssetDrafts } from './_dbg__AssetDraft';

const RIG = {
  id: 'heroRig',
  importedAsset: 'hero',
  roles: { HIPS: 'pelvis' },
  sockets: { weaponR: { role: 'RIGHT_HAND', scale: 1 } },
  __sourcePath: 'src/app/hero.rig.json',
};
/** The rig's file JSON: the data's without its path */
const { __sourcePath: _, ...FILE } = RIG;

let drafts: AssetDrafts;
let fileData: { rigs: Record<string, object> };
const persist = vi.fn();
const onChange = vi.fn();
const register = () =>
  registerAssetEdits({
    getDrafts: () => drafts,
    persist,
    getFileData: () => fileData,
    onChange,
  });
const last = () => m.recorded.at(-1)!;
const undo = () => m.handlers.get(last().type)!.undo(last().payload);
const redo = () => m.handlers.get(last().type)!.redo(last().payload);

beforeEach(() => {
  m.recorded.length = 0;
  m.handlers.clear();
  drafts = createAssetDrafts();
  fileData = { rigs: { heroRig: RIG } };
  persist.mockClear();
  onChange.mockClear();
  register();
});

describe('an edit', () => {
  test("goes into the asset's draft as one undo entry holding its path's values", () => {
    expect(getAssetJson('rigs', 'heroRig')).toEqual(FILE);
    const edit = { type: 'rigs' as const, id: 'heroRig', label: 'set NECK' };
    expect(editAsset({ ...edit, path: ['roles', 'NECK'], value: 'neck' })).toBe(null);
    expect(hasAssetDraft('rigs', 'heroRig')).toBe(true);
    expect(getAssetJson('rigs', 'heroRig')?.roles).toEqual({ HIPS: 'pelvis', NECK: 'neck' });
    expect(last()).toEqual({
      type: UNDO_EDIT_ASSET,
      label: 'heroRig: set NECK',
      payload: { type: 'rigs', id: 'heroRig', path: ['roles', 'NECK'], prev: [], next: ['neck'] },
    });
    expect(persist).toHaveBeenCalled();
    expect(onChange).toHaveBeenLastCalledWith('rigs', 'heroRig', false);
    // The same value again records nothing
    expect(editAsset({ ...edit, path: ['roles', 'NECK'], value: 'neck' })).toBe(null);
    expect(m.recorded).toHaveLength(1);
  });

  test("a drag's ticks merged by their key, the first value kept", () => {
    const edit = { type: 'rigs' as const, id: 'heroRig', label: 'scale', coalesceKey: 'scale' };
    const path = ['sockets', 'weaponR', 'scale'];
    for (const value of [1.1, 1.2, 1.3]) editAsset({ ...edit, path, value });
    expect(m.recorded).toHaveLength(1);
    expect(last().payload).toMatchObject({ prev: [1], next: [1.3] });
  });

  test('refused for an asset without a file or a path that leads nowhere', () => {
    expect(editAsset({ type: 'rigs', id: 'gone', path: [], value: {}, label: 'x' })).toBe(
      'No file has the Rig "gone"'
    );
    expect(
      editAsset({
        type: 'rigs',
        id: 'heroRig',
        path: ['sockets', 'x', 'scale'],
        value: 2,
        label: 'x',
      })
    ).toMatch(/^sockets\.x\.scale: there's no object/);
    expect(m.recorded).toHaveLength(0);
    expect(hasAssetDraft('rigs', 'heroRig')).toBe(false);
  });
});

describe('undo and redo', () => {
  test('write the value back where the other still is, the draft dropped at its base', () => {
    editAsset({ type: 'rigs', id: 'heroRig', path: ['roles', 'NECK'], value: 'neck', label: 'x' });
    undo();
    expect(hasAssetDraft('rigs', 'heroRig')).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith('rigs', 'heroRig', true);
    redo();
    expect(getAssetJson('rigs', 'heroRig')?.roles).toEqual({ HIPS: 'pelvis', NECK: 'neck' });
  });

  test('throw when the value at the path changed since, so the pointer stays', () => {
    editAsset({ type: 'rigs', id: 'heroRig', path: ['roles', 'NECK'], value: 'neck', label: 'x' });
    const entry = last();
    editAsset({
      type: 'rigs',
      id: 'heroRig',
      path: ['roles'],
      value: { HIPS: 'root' },
      label: 'y',
    });
    expect(() => m.handlers.get(UNDO_EDIT_ASSET)!.undo(entry.payload)).toThrow(
      'The Rig "heroRig" changed at roles.NECK since'
    );
    fileData = { rigs: {} };
    expect(() => undo()).toThrow('No file has the Rig "heroRig" any more');
  });

  test('of a saved edit begin a draft again over the file', () => {
    editAsset({ type: 'rigs', id: 'heroRig', path: ['roles', 'NECK'], value: 'neck', label: 'x' });
    // Saved: the file holds the document, the draft taken out
    fileData = { rigs: { heroRig: { ...RIG, roles: { HIPS: 'pelvis', NECK: 'neck' } } } };
    delete drafts.rigs.heroRig;
    undo();
    expect(drafts.rigs.heroRig.base.roles).toEqual({ HIPS: 'pelvis', NECK: 'neck' });
    expect(drafts.rigs.heroRig.json.roles).toEqual({ HIPS: 'pelvis' });
  });
});

describe('a discard', () => {
  test('takes the draft out as one entry, its undo the whole draft back', () => {
    editAsset({ type: 'rigs', id: 'heroRig', path: ['roles', 'NECK'], value: 'neck', label: 'x' });
    const draft = structuredClone(drafts.rigs.heroRig);
    expect(discardAssetDraft('rigs', 'heroRig')).toBe(true);
    expect(last().type).toBe(UNDO_DISCARD_DRAFT);
    expect(hasAssetDraft('rigs', 'heroRig')).toBe(false);
    expect(discardAssetDraft('rigs', 'heroRig')).toBe(false);
    undo();
    expect(drafts.rigs.heroRig).toEqual(draft);
    redo();
    expect(hasAssetDraft('rigs', 'heroRig')).toBe(false);
    // An edit since: its undo would overwrite it
    editAsset({ type: 'rigs', id: 'heroRig', path: ['roles', 'HEAD'], value: 'head', label: 'y' });
    const discard = m.recorded.find(({ type }) => type === UNDO_DISCARD_DRAFT)!;
    expect(() => m.handlers.get(UNDO_DISCARD_DRAFT)!.undo(discard.payload)).toThrow(/edited since/);
  });
});

test('the registration drops the drafts the files hold or whose file is gone', () => {
  const edited = { ...FILE, roles: { HIPS: 'root' } };
  drafts.rigs = {
    heroRig: { base: FILE, json: edited },
    gone: { base: FILE, json: edited },
  };
  fileData = { rigs: { heroRig: { ...RIG, roles: { HIPS: 'root' } } } };
  register();
  expect(drafts.rigs).toEqual({});
  expect(persist).toHaveBeenCalledOnce();
  expect(lwarn).toHaveBeenCalledWith(expect.stringContaining('"gone" has no file any more'));
});
