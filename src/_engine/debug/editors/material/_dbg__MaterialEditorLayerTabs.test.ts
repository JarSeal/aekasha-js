import { describe, expect, it } from 'vitest';
import {
  getMaterialEditorLayerKeys,
  getMaterialEditorLayerTab,
  getMaterialEditorLayerTabs,
  isSameLayerValue,
  registerMaterialEditorLayerTab,
  type MaterialEditorLayerTab,
} from './_dbg__MaterialEditorLayerTabs';

const tab = (id: string, key: string, orderNr?: number): MaterialEditorLayerTab => ({
  id,
  orderNr,
  createTab: () => ({ id, title: id, icon: 'material', content: () => [] }),
  layer: { key, updateCopy: () => true },
});

describe('the material editor’s layer tabs (p398 D1)', () => {
  it('lists them by orderNr, then registration; an id again replaces; the remover is its own', () => {
    const removers = [
      registerMaterialEditorLayerTab(tab('b', 'bKey', 10)),
      registerMaterialEditorLayerTab(tab('a', 'aKey')),
      registerMaterialEditorLayerTab(tab('c', 'cKey', 10)),
    ];
    expect(getMaterialEditorLayerTabs().map((t) => t.id)).toEqual(['a', 'b', 'c']);
    const replacement = tab('a', 'decals');
    const removeReplacement = registerMaterialEditorLayerTab(replacement);
    expect(getMaterialEditorLayerTab('decals')).toBe(replacement);
    expect(getMaterialEditorLayerKeys()).toEqual(new Set(['decals', 'bKey', 'cKey']));
    // The first registration's remover leaves its replacement
    removers[1]();
    expect(getMaterialEditorLayerTab('decals')).toBe(replacement);
    removeReplacement();
    removers[0]();
    removers[2]();
    expect(getMaterialEditorLayerTabs()).toEqual([]);
  });

  it('isSameLayerValue: by value, none, null and an empty list alike', () => {
    expect(isSameLayerValue(undefined, [])).toBe(true);
    expect(isSameLayerValue(null, undefined)).toBe(true);
    expect(isSameLayerValue([], [{ a: 1 }])).toBe(false);
    expect(isSameLayerValue([{ a: 1, b: [1, 2] }], [{ b: [1, 2], a: 1 }])).toBe(true);
    expect(isSameLayerValue([{ a: 1, c: undefined }], [{ a: 1 }])).toBe(true);
    expect(isSameLayerValue([{ a: [1, 2] }], [{ a: [2, 1] }])).toBe(false);
    expect(isSameLayerValue([{ a: {} }], [{ a: [] }])).toBe(false);
  });
});
