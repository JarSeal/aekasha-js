// p387 N9 (Phase 1 section 3)
/**
 * The animation editor's "New…" buttons, pure over the development data: each form's preset for
 * the model shown (a rig: the model's import, named and placed after it; a clip set: the clips of
 * the model's import, else of the first library fitting its rig), why a model can't have a new
 * rig, and the sandbox's setup with a created graph or clip set in it, which the view saves before
 * the gather's reload so the reload runs it; and the openers the tabs call
 * (`createEditorNewDialogs`).
 */
import { _openCreateDialogWith, type CreateValues } from '../../../../debug/CreateForms';
import {
  type AnimationEditorData,
  getClipGroups,
  getModelRig,
} from './_dbg__AnimationEditorAssets';
import type { ClipSetTabState } from './_dbg__AnimationEditorStore';
import { getDefaultSetup, type SandboxSetup, type SandboxState } from './_dbg__SandboxData';

/** A file's folder, `/`-terminated, `''` without one */
const getFolder = (sourcePath: string | undefined) =>
  sourcePath?.includes('/') ? sourcePath.slice(0, sourcePath.lastIndexOf('/') + 1) : '';

/** Why the model can't have a new rig, null when it can. */
export const getNewRigOffReason = (data: AnimationEditorData, modelId: string | null) => {
  const model = modelId ? data.importedAssets?.[modelId] : undefined;
  if (!model) return 'No model on the stage';
  const rig = getModelRig(data, model.id);
  if (rig) return `It has a rig: ${rig.id}`;
  return model.__animation?.skins.length ? null : 'It has no skin';
};

/**
 * The rig form's preset for a model without a rig: its import, the rig named after it and beside
 * its JSON. Null when it can't have one (`getNewRigOffReason`).
 */
export const getNewRigPreset = (
  data: AnimationEditorData,
  modelId: string | null
): CreateValues | null => {
  if (getNewRigOffReason(data, modelId)) return null;
  const folder = getFolder(data.importedAssets![modelId!].__sourcePath);
  return { id: modelId, importedAsset: modelId, ...(folder ? { folder } : {}) };
};

/**
 * The clip set form's preset for a model: the clips of its own import when it has some, else of
 * the first clip library that fits its rig; none without either.
 */
export const getNewClipSetPreset = (
  data: AnimationEditorData,
  modelId: string | null
): CreateValues => {
  const [group] = modelId ? getClipGroups(data, modelId) : [];
  return group ? { importId: group.importId } : {};
};

/**
 * The sandbox's saved state with a created graph or clip set in the model's setup: a graph in its
 * place (the sandbox switched on, so the reload runs it), a clip set after the others (over them).
 * The setup the change starts from is the model's saved one, else its default.
 * @param created the new graph's or clip set's id
 */
export const addCreatedToSandbox = (
  sandbox: SandboxState,
  data: AnimationEditorData,
  modelId: string,
  created: { graph: string } | { clipSet: string }
) => {
  const fallback = getDefaultSetup(data, modelId);
  const current: SandboxSetup = sandbox.models[modelId] ?? {
    graph: fallback?.graph ?? '',
    clipSets: fallback?.clipSets ?? [],
  };
  sandbox.models[modelId] =
    'graph' in created
      ? { graph: created.graph, clipSets: [...current.clipSets] }
      : { graph: current.graph, clipSets: [...current.clipSets, created.clipSet] };
  if ('graph' in created) sandbox.isOn = true;
};

/** What the openers read and write: the view's data and state */
export type EditorNewDialogsDeps = {
  getData: () => AnimationEditorData;
  getModelId: () => string | null;
  /** The sandbox's saved state, changed in place by a create */
  getSandboxState: () => SandboxState;
  /** The Clip set tab's saved picks, changed in place by a clip set's create */
  getClipSetTabState: () => ClipSetTabState;
  /** Saves the editor's state */
  persist: () => void;
};

/**
 * The "New…" buttons' openers: each opens its form's Create dialog with the model's preset. A
 * created graph or clip set goes into the setup of the model shown at the click (saved before the
 * gather's reload, which then runs it), a clip set also the Clip set tab's pick; a new rig needs nothing kept: it's the model's rig once the
 * reload reads it.
 */
export const createEditorNewDialogs = (deps: EditorNewDialogsDeps) => {
  const openForSandbox = (type: 'animGraph' | 'clipSet', preset: CreateValues) => {
    const modelId = deps.getModelId();
    if (!modelId) return;
    _openCreateDialogWith(type, {
      ...(Object.keys(preset).length ? { preset } : {}),
      onCreated: ({ id }) => {
        addCreatedToSandbox(
          deps.getSandboxState(),
          deps.getData(),
          modelId,
          type === 'animGraph' ? { graph: id } : { clipSet: id }
        );
        // p387 Phase 2 (section 3): the Clip set tab edits it
        if (type === 'clipSet') Object.assign(deps.getClipSetTabState(), { setId: id, slot: null });
        deps.persist();
      },
    });
  };
  return {
    graph: () => openForSandbox('animGraph', {}),
    clipSet: () =>
      openForSandbox('clipSet', getNewClipSetPreset(deps.getData(), deps.getModelId())),
    rig: () => {
      const preset = getNewRigPreset(deps.getData(), deps.getModelId());
      if (preset) _openCreateDialogWith('rig', { preset });
    },
  };
};
