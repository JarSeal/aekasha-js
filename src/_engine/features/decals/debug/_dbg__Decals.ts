// The decals feature's debug tools (p398), loaded by its install's `onDebug` hook: the material
// editor's Decals tab (D1), a layer tab the editor shows between Params and Settings, and the
// preparer handing the fonts its text decals loaded to the current scene (Phase 2) and the one
// disposing its decal bake on the editor's exit (Phase 4); the placed
// decals' edit window (D2: its kind, the edits' undo, the save source and the profiler's entity
// window opener) and the Decals drawer tab.
import { registerEntityWindowOpener } from '../../../debug/Profiler';
import { registerMaterialEditorLayerTab } from '../../../debug/editors/material/_dbg__MaterialEditorLayerTabs';
import { registerMaterialEditorPreparer } from '../../../debug/editors/material/_dbg__MaterialEditorPreparers';
import { updateDebuggerTab } from '../../../debug/DebuggerGUI';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { registerDraggableWindowKind } from '../../../ui/overlays/windows/DraggableWindow';
import {
  DECAL_EDIT_WINDOW_KIND,
  DECALS_TAB_ID,
  findDecalEntity,
  getDecalKey,
  registerDecalUndo,
} from './_dbg__DecalEntityEdits';
import { createDecalEditContent, toggleDecalEditWindow } from './_dbg__DecalEntityWindow';
import { registerDecalSaveSource } from './_dbg__DecalSave';
import { createDecalsTab } from './_dbg__DecalsTab';
import { materialDecalBakePreparer } from './_dbg__MaterialDecalBake';
import { materialDecalFontsPreparer } from './_dbg__MaterialDecalFonts';
import { MATERIAL_DECALS_LAYER_KEY, updateMaterialDecalUniforms } from './_dbg__MaterialDecalEdits';
import { createMaterialDecalsTab, MATERIAL_DECALS_TAB_ID } from './_dbg__MaterialEditorDecals';

/** The placed decals' window kind, undo, save source and the profiler's opener */
const registerPlacedDecalsDebug = () => {
  registerDraggableWindowKind(DECAL_EDIT_WINDOW_KIND, {
    content: createDecalEditContent,
    onClose: () => updateDebuggerTab(DECALS_TAB_ID),
    // Kept on a scene change when the next scene has a decal with the same key
    sceneTargetResolver: (data) => findDecalEntity(String(data?.key)) !== undefined,
  });
  registerDecalUndo();
  registerDecalSaveSource();
  registerEntityWindowOpener({
    id: 'decal',
    label: 'Edit decal',
    canOpen: (world, entityId) => world.hasComponent(entityId, ComponentType.DECAL),
    toggle: (world, entityId) => toggleDecalEditWindow(getDecalKey(entityId, world), world),
  });
};

/**
 * Registers the decals' debug tools: the material editor's Decals tab and its fonts' preparer,
 * the placed decals' edit window and the Decals drawer tab.
 * @internal
 */
export const _registerDecalsDebug = () => {
  registerMaterialEditorLayerTab({
    id: MATERIAL_DECALS_TAB_ID,
    createTab: createMaterialDecalsTab,
    layer: { key: MATERIAL_DECALS_LAYER_KEY, updateCopy: updateMaterialDecalUniforms },
  });
  registerMaterialEditorPreparer(materialDecalFontsPreparer);
  // Disposes the tab's decal bake on the editor's exit
  registerMaterialEditorPreparer(materialDecalBakePreparer);
  registerPlacedDecalsDebug();
  createDecalsTab();
};
