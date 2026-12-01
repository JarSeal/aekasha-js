import * as THREE from 'three/webgpu';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// p398 D3: the layer previews (the decal bake's comparison): on the copy only, ended by another
// material and by an edit of the layer, which then makes the copy again

const fns = vi.hoisted(() => ({
  overrides: [] as { key: string; value: unknown }[],
  previewGeometry: [] as unknown[],
}));
vi.mock(import('./_dbg__MaterialEditorAssets'), async (importOriginal) => ({
  ...(await importOriginal()),
  getMaterialBase: (() => ({ id: 'crate', type: 'STANDARD', decals: [] })) as never,
  getMaterialAssets: (() => ({ crate: { id: 'crate', type: 'STANDARD' } })) as never,
}));
vi.mock(import('./_dbg__MaterialEditorStore'), async (importOriginal) => ({
  ...(await importOriginal()),
  setMaterialOverride: ((_id: string, _section: string, key: string, value: unknown) => {
    fns.overrides.push({ key, value });
  }) as never,
}));
vi.mock(import('./_dbg__MaterialEditorStage'), async (importOriginal) => ({
  ...(await importOriginal()),
  setPreviewGeometry: ((geometry: unknown) => {
    fns.previewGeometry.push(geometry);
  }) as never,
}));

const {
  clearSelectedLayerOverride,
  editCopyLayer,
  getLayerPreviewValues,
  getSelectedLayerPreview,
  setCurrentCopy,
  setMaterialEditorHooks,
  setSelectedLayerPreview,
  setSelectedMaterialIdValue,
} = await import('./_dbg__MaterialEditorEdits');
const { registerMaterialEditorLayerTab } = await import('./_dbg__MaterialEditorLayerTabs');

const loadMaterial = vi.fn();
const updateCopy = vi.fn(() => true);
const stripe = { source: { kind: 'ATLAS', atlas: 'signs', cell: 'stripe' }, uv: {} };
const baked = { source: { kind: 'BAKED', albedo: 'b.albedo' }, uv: {} };

/** The crate selected with a copy of its decals on the stage */
const selectCrate = () => {
  setSelectedMaterialIdValue(null);
  setSelectedMaterialIdValue('crate');
  setCurrentCopy({
    materialId: 'crate',
    copyId: '__matEditor__crate',
    copy: new THREE.MeshStandardNodeMaterial(),
    baseParams: {},
    layers: { decals: [stripe] },
  });
};

beforeAll(() => {
  setMaterialEditorHooks({ loadMaterial, refreshDrawer: () => {}, isEntered: () => true });
  registerMaterialEditorLayerTab({
    id: 'decalsTab',
    createTab: () => ({ id: 'decalsTab', title: 'Decals', icon: 'material', content: () => [] }),
    layer: { key: 'decals', updateCopy },
  });
});

afterEach(() => {
  loadMaterial.mockClear();
  updateCopy.mockClear();
  fns.overrides.length = 0;
  fns.previewGeometry.length = 0;
});

describe('the layer previews', () => {
  it('sets and ends a preview, each making the copy again', () => {
    selectCrate();
    setSelectedLayerPreview('decals', [baked]);
    expect(getSelectedLayerPreview('decals')).toEqual([baked]);
    expect(getLayerPreviewValues()).toEqual({ decals: [baked] });
    expect(loadMaterial).toHaveBeenLastCalledWith('crate');
    setSelectedLayerPreview('decals', null);
    expect(getSelectedLayerPreview('decals')).toBeUndefined();
    expect(loadMaterial).toHaveBeenCalledTimes(2);
    // Ending none loads nothing
    setSelectedLayerPreview('decals', null);
    expect(loadMaterial).toHaveBeenCalledTimes(2);
    // Nothing is saved or recorded
    expect(fns.overrides).toEqual([]);
  });

  it('ends with another material, the stage’s preview geometry too', () => {
    selectCrate();
    setSelectedLayerPreview('decals', [baked]);
    fns.previewGeometry.length = 0;
    setSelectedMaterialIdValue('barrel');
    expect(getLayerPreviewValues()).toEqual({});
    expect(fns.previewGeometry).toEqual([null]);
  });

  it('an edit of the layer ends it and makes the copy again, not a uniform write', () => {
    selectCrate();
    setSelectedLayerPreview('decals', [baked]);
    loadMaterial.mockClear();
    const moved = { ...stripe, uv: { center: [0.2, 0.2] } };
    editCopyLayer('decals', [moved], {
      label: 'Decal 1: centre',
      coalesceKey: '0.center',
      last: false,
    });
    expect(getSelectedLayerPreview('decals')).toBeUndefined();
    expect(updateCopy).not.toHaveBeenCalled();
    expect(loadMaterial).toHaveBeenCalledWith('crate');
    expect(fns.overrides).toEqual([{ key: 'decals', value: [moved] }]);
    // Without a preview the same edit is live
    loadMaterial.mockClear();
    editCopyLayer('decals', [stripe], {
      label: 'Decal 1: centre',
      coalesceKey: '0.center',
      last: false,
    });
    expect(updateCopy).toHaveBeenCalled();
    expect(loadMaterial).not.toHaveBeenCalled();
  });

  it('clearing a layer’s override (an export wrote it into the file) ends its preview and makes the copy again', () => {
    selectCrate();
    setSelectedLayerPreview('decals', [baked]);
    loadMaterial.mockClear();
    clearSelectedLayerOverride('decals');
    expect(fns.overrides).toEqual([{ key: 'decals', value: undefined }]);
    expect(getSelectedLayerPreview('decals')).toBeUndefined();
    expect(loadMaterial).toHaveBeenCalledWith('crate');
  });
});
