// The decals feature's debug tools (p398), loaded by its install's `onDebug` hook: the material
// editor's Decals tab (D1), a layer tab the editor shows between Params and Settings, and the
// preparer handing the fonts its text decals loaded to the current scene (Phase 2).
import { registerMaterialEditorLayerTab } from '../../../debug/editors/material/_dbg__MaterialEditorLayerTabs';
import { registerMaterialEditorPreparer } from '../../../debug/editors/material/_dbg__MaterialEditorPreparers';
import { materialDecalFontsPreparer } from './_dbg__MaterialDecalFonts';
import { MATERIAL_DECALS_LAYER_KEY, updateMaterialDecalUniforms } from './_dbg__MaterialDecalEdits';
import { createMaterialDecalsTab, MATERIAL_DECALS_TAB_ID } from './_dbg__MaterialEditorDecals';

/**
 * Registers the decals' debug tools: the material editor's Decals tab and its fonts' preparer.
 * @internal
 */
export const _registerDecalsDebug = () => {
  registerMaterialEditorLayerTab({
    id: MATERIAL_DECALS_TAB_ID,
    createTab: createMaterialDecalsTab,
    layer: { key: MATERIAL_DECALS_LAYER_KEY, updateCopy: updateMaterialDecalUniforms },
  });
  registerMaterialEditorPreparer(materialDecalFontsPreparer);
};
