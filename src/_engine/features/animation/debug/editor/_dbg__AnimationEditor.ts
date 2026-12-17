// p383 V1, V5
/**
 * The animation editor, an editor view of the animation feature: an animated model on a stage of
 * its own (`_dbg__AnimationEditorStage.ts`), playing a clip through the engine's evaluator
 * (`_dbg__AnimationEditorPreview.ts`), picked from the project's imports
 * (`_dbg__AnimationEditorAssets.ts`). The feature's debug hook registers it, so it's there with
 * `animation()` only, and before the saved view is restored.
 *
 * The preview lives while the view is active: made on its enter, disposed on its exit.
 */
import { addDebugToast } from '../../../../debug/DebuggerGUI';
import { createEditorViewDebugKeys } from '../../../../debug/DefaultDebugKeyBindings';
import { isViewPlaying, registerView } from '../../../../kernel/render/Views';
import { getGeneratedAppData } from '../../../../kernel/scene/Scene';
import { registerIcon } from '../../../../ui/core/icons/SvgIcon';
import { lerror } from '../../../../utils/Logger';
import type { AnimationEventSink } from '../../AnimationEventSink';
import type { AnimationClipRef } from '../../AnimationTypes';
import {
  type AnimationEditorData,
  getAnimationModels,
  getDefaultModel,
  getModelMaterial,
} from './_dbg__AnimationEditorAssets';
import { type AnimationPreview, createAnimationPreview } from './_dbg__AnimationEditorPreview';
import {
  ANIMATION_EDITOR_VIEW_ID,
  applyModelStage,
  ensureStage,
  ensureStageEnvironment,
  ensureViewCamera,
  getViewCam,
  turnTurntable,
} from './_dbg__AnimationEditorStage';

export { ANIMATION_EDITOR_VIEW_ID } from './_dbg__AnimationEditorStage';

const TITLE = 'Animation editor';

/** A strip of film (Bootstrap Icons' `film`, MIT, as the built-ins); registered here, so it ships
 * in no build */
const ICON_ID = 'animationEditor';
const ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" viewBox="0 0 16 16"><path d="M0 1a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H1a1 1 0 0 1-1-1zm4 0v6h8V1zm8 8H4v6h8zM1 1v2h2V1zm2 3H1v2h2zM1 7v2h2V7zm2 3H1v2h2zm-2 3v2h2v-2zM15 1h-2v2h2zm-2 3v2h2V4zm2 3h-2v2h2zm-2 3v2h2v-2zm2 3h-2v2h2z"/></svg>';

// Nothing shows the events yet (p383 Phase 3 flashes them on the timeline)
/** Keeps the preview's events from the suspended scene's listeners */
const eventSink: AnimationEventSink = {
  clipEvent: () => {},
  notify: () => {},
  action: () => {},
};

let preview: AnimationPreview | null = null;
/** The model and clip to show, kept over a visit */
let modelId: string | null = null;
let clip: AnimationClipRef | null = null;

const getData = () => getGeneratedAppData() as unknown as AnimationEditorData;

const showError = (message: string, err: unknown) => {
  lerror(`${message} (the animation editor).`, err);
  const reason = err instanceof Error ? err.message : String(err);
  addDebugToast({ type: 'alert', title: TITLE, message: `${message}: ${reason}` });
};

/**
 * Plays a clip on the shown model, over and over: one of its own by name, or `{ importId, name }`
 * of a library, loaded first.
 * @returns whether this call's clip plays (a later one wins)
 */
export const playEditorClip = async (next: AnimationClipRef): Promise<boolean> => {
  clip = next;
  if (!preview) return false;
  try {
    return await preview.playClipAsync(next);
  } catch (err) {
    showError(`Could not play "${typeof next === 'string' ? next : next.name}"`, err);
    return false;
  }
};

/**
 * Shows a model of the project (an import's id) with its first clip, when it has one.
 * @returns whether this call's model is on the stage (a later one wins)
 */
export const showEditorModel = async (id: string): Promise<boolean> => {
  const data = getData();
  const model = getAnimationModels(data).find((candidate) => candidate.id === id);
  if (!model) return false;
  if (modelId !== id) clip = model.__animation?.clips[0]?.name ?? null;
  modelId = id;
  // Shown on the next enter: the preview lives while the view is active
  const current = preview;
  if (!current) return false;
  try {
    const shown = await current.showModelAsync({
      importParams: model,
      material: getModelMaterial(data, id),
    });
    if (!shown || current !== preview) return false;
    applyModelStage(id, shown.restBox);
  } catch (err) {
    if (current === preview) showError(`Could not show "${id}"`, err);
    return false;
  }
  if (clip) await playEditorClip(clip);
  return true;
};

/** The preview of this visit, null outside the view (the checks'). */
export const _getAnimationEditorPreview = () => preview;

/** Makes the preview and shows the model and clip kept */
const startPreview = () => {
  preview = createAnimationPreview({
    viewId: ANIMATION_EDITOR_VIEW_ID,
    parent: ensureStage().turntable,
    getImportParams: (importId) => getData().importedAssets?.[importId],
    sink: eventSink,
  });
  modelId ??= getDefaultModel(getAnimationModels(getData()))?.id ?? null;
  // Not awaited: the view shows the stage while the model loads
  if (modelId) void showEditorModel(modelId);
};

const onEnter = () => {
  ensureStageEnvironment();
  ensureViewCamera().onEnter();
  startPreview();
};

const onExit = () => {
  getViewCam()?.onExit();
  preview?.dispose();
  preview = null;
};

/** Registers the animation editor's view (once). */
export const _registerAnimationEditorView = () => {
  registerIcon(ICON_ID, ICON);
  registerView({
    id: ANIMATION_EDITOR_VIEW_ID,
    title: TITLE,
    icon: ICON_ID,
    orderNr: 10,
    scene: ensureStage().scene,
    getCamera: () => getViewCam()?.camera ?? null,
    getCameraRig: () => getViewCam()?.rig ?? null,
    onEnter,
    onExit,
    mainUpdate: (delta) => {
      getViewCam()?.mainUpdate();
      // A scene loaded meanwhile took its world
      if (preview && !preview.isAlive()) {
        preview.dispose();
        startPreview();
      }
      // Posed while the view is paused too (F7), its clips held
      preview?.update(isViewPlaying(ANIMATION_EDITOR_VIEW_ID) ? delta : 0);
    },
    update: turnTurntable,
    debugKeys: createEditorViewDebugKeys(TITLE),
  });
};
