// The terrain feature's debug tools (p843 D4, D5): the decal set's create form, on the Plus menu
// and the Decals tab (the `decals()` feature's, when it's installed), and the terrain block's, on
// the Plus menu (no tab is the blocks'), its generators read from the registry whenever the dialog
// asks. Loaded by `TerrainFeature.ts`' debug hook.
import { registerCreateForm } from '../../../debug/CreateForms';
import { DECALS_TAB_ID } from '../../decals/debug/_dbg__DecalEntityEdits';
import { getTerrainGeneratorIds } from '../TerrainGenerators';
import { decalSetCreateForm } from './_dbg__DecalSetCreateForm';
import { createTerrainBlockCreateForm } from './_dbg__TerrainBlockCreateForm';

/** Registers the terrain feature's debug tools: the `terrain()` feature's `onDebug` hook's. */
export const _registerTerrainDebug = () => {
  registerCreateForm({ ...decalSetCreateForm, tabIds: [DECALS_TAB_ID] });
  registerCreateForm(createTerrainBlockCreateForm(getTerrainGeneratorIds));
};
