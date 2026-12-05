// The instancing feature's debug tools (p843 D5): the scatter's create form, on the Plus menu (no
// tab is the scatters'), its generators read from the registry whenever the dialog asks. Loaded
// by `InstancingFeature.ts`' debug hook.
import { registerCreateForm } from '../../../debug/CreateForms';
import { getScatterGeneratorIds } from '../ScatterGenerators';
import { createScatterCreateForm } from './_dbg__ScatterCreateForm';

/** Registers the instancing feature's debug tools: the `instancing()` feature's `onDebug` hook's. */
export const _registerInstancingDebug = () => {
  registerCreateForm(createScatterCreateForm(getScatterGeneratorIds));
};
