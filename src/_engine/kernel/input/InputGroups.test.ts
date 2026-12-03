import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initEnvironment } from '../config/Config';
import { lwarn } from '../../utils/Logger';
import { addInputGroups, isSameInputGroup, sortInputGroups } from './InputGroups';
import type { InputGroupDef } from './InputSharedTypes';

vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: vi.fn(),
}));

const DEBUG_ENV = { search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } };

beforeEach(() => {
  initEnvironment(DEBUG_ENV);
  vi.mocked(lwarn).mockClear();
});

describe('addInputGroups', () => {
  it('keeps the first definition of an id, warning for a different one with where it came from', () => {
    const groups = addInputGroups(new Map(), [
      { id: 'move', title: 'Movement' },
      { id: 'look', title: 'Look' },
      { id: 'move', title: 'Walking', orderNr: 2 },
    ]);
    addInputGroups(groups, [{ id: 'look', title: 'Camera' }], 'action map "player"');
    expect([...groups.values()].map((g) => g.title)).toEqual(['Movement', 'Look']);
    // Only the call that names where warns
    expect(lwarn).toHaveBeenCalledTimes(1);
    expect(vi.mocked(lwarn).mock.calls[0][0]).toContain('"look" in action map "player"');
    expect(vi.mocked(lwarn).mock.calls[0][0]).toContain('("Look")');
  });

  it('does not warn for the same definition again, nor outside the debug env', () => {
    const def: InputGroupDef = { id: 'move', title: 'Movement', orderNr: 1, hidden: false };
    const groups = addInputGroups(new Map(), [def], 'a');
    addInputGroups(groups, [{ ...def }], 'b');
    expect(lwarn).not.toHaveBeenCalled();
    initEnvironment({ search: '', env: { VITE_APP_ENV: 'production' } });
    addInputGroups(groups, [{ id: 'move', title: 'Other' }], 'c');
    expect(lwarn).not.toHaveBeenCalled();
  });

  it('compares every field', () => {
    const def: InputGroupDef = { id: 'a', title: 'A' };
    expect(isSameInputGroup(def, { id: 'a', title: 'A' })).toBe(true);
    expect(isSameInputGroup(def, { id: 'a', title: 'A', collapsed: true })).toBe(false);
    expect(isSameInputGroup(def, { id: 'a', title: 'A', icon: 'gear' })).toBe(false);
    expect(isSameInputGroup(def, { id: 'b', title: 'A' })).toBe(false);
  });
});

describe('sortInputGroups', () => {
  it('orders by orderNr (default 0), then by title, in a new array', () => {
    const groups: InputGroupDef[] = [
      { id: 'c', title: 'Camera', orderNr: 10 },
      { id: 'z', title: 'Zoom' },
      { id: 'a', title: 'Actions' },
      { id: 'f', title: 'First', orderNr: -1 },
    ];
    const sorted = sortInputGroups(groups);
    expect(sorted.map((g) => g.id)).toEqual(['f', 'a', 'z', 'c']);
    expect(groups[0].id).toBe('c');
  });
});
