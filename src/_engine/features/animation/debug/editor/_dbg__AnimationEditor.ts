// p383 V1, V5, V11-V14
/**
 * The animation editor, an editor view of the animation feature: an animated model on a stage of
 * its own (`_dbg__AnimationEditorStage.ts`), playing a clip through the engine's evaluator
 * (`_dbg__AnimationEditorPreview.ts`). The model is picked in the selector (the bottom drawer), its
 * clip and the stage's settings in the right drawer (`_dbg__AnimationEditorTabs.ts`), from the
 * project's imports (`_dbg__AnimationEditorAssets.ts`); what's picked is saved
 * (`_dbg__AnimationEditorStore.ts`). The feature's debug hook registers it, so it's there with
 * `animation()` only, and before the saved view is restored.
 *
 * The preview lives while the view is active: made on its enter, disposed on its exit.
 */
import { addDebugToast } from '../../../../debug/DebuggerGUI';
import { createEditorViewDebugKeys } from '../../../../debug/DefaultDebugKeyBindings';
import {
  createEditorDrawer,
  type EditorDrawer,
} from '../../../../debug/editors/_dbg__EditorDrawer';
import {
  createEditorSelector,
  type EditorSelector,
} from '../../../../debug/editors/_dbg__EditorSelector';
import { isViewPlaying, registerView } from '../../../../kernel/render/Views';
import { getGeneratedAppData } from '../../../../kernel/scene/Scene';
import { getHUDRootCMP, KEEP_IN_VIEWS_CLASS } from '../../../../ui/core/HUD';
import { registerIcon } from '../../../../ui/core/icons/SvgIcon';
import { getDebuggerRootProps } from '../../../../ui/overlays/DebuggerRoot';
import { lerror, lwarn } from '../../../../utils/Logger';
import type { AnimationEventSink } from '../../AnimationEventSink';
import { getClipTime } from '../../AnimationPlayer';
import {
  type AnimationEditorData,
  CHARACTER_MATERIAL,
  type EditorClipRef,
  findMatchingClip,
  getAnimationModels,
  getClipGroups,
  getClipKey,
  getDefaultModel,
  getFirstOwnClip,
  getMaterialOptions,
  getModelEntries,
  getModelMaterial,
} from './_dbg__AnimationEditorAssets';
import {
  type AnimationPreview,
  createAnimationPreview,
  type ShownModel,
} from './_dbg__AnimationEditorPreview';
import {
  ANIMATION_EDITOR_VIEW_ID,
  applyModelStage,
  ensureStage,
  ensureStageEnvironment,
  ensureViewCamera,
  getViewCam,
  setTurntable,
  takeModelThumbnailAsync,
  turnTurntable,
} from './_dbg__AnimationEditorStage';
import {
  type AnimationEditorState,
  readAnimationEditorState,
  writeAnimationEditorState,
} from './_dbg__AnimationEditorStore';
import { createAnimationEditorTabs } from './_dbg__AnimationEditorTabs';
import styles from './AnimationEditor.module.scss';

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
/** What's saved: the model and clip shown, the UI's and the stage's settings; read at the
 * registration */
let state: AnimationEditorState;
let ui: { selector: EditorSelector; drawer: EditorDrawer } | null = null;

/** The newest model asked for: what an earlier one's load ends with is dropped */
let modelToken = 0;
let loadingModelId: string | null = null;
/** The clip whose load is running, its library's maybe */
let loadingClip: EditorClipRef | null = null;
/** Why a model isn't shown, by its id, until it's picked again */
const failures = new Map<string, string>();
/** The clip playing on the shown model */
let playingClip: EditorClipRef | null = null;
/** Where the last model's clip was, for the next one's of that name */
let keptTime: { name: string; time: number } | null = null;
/** Each shown model's picture, a blob URL, for the page's life */
const thumbnails = new Map<string, string>();

const getData = () => getGeneratedAppData() as unknown as AnimationEditorData;
const getModelData = (id: string | null) =>
  getAnimationModels(getData()).find((model) => model.id === id);
const getModelName = (id: string) => getModelData(id)?.debugData?.name || id;

const persist = () => writeAnimationEditorState(state);

const refreshUI = () => {
  ui?.selector.refresh();
  ui?.drawer.refresh();
};

const getReason = (err: unknown) => (err instanceof Error ? err.message : String(err));

const showError = (message: string, err: unknown) => {
  lerror(`${message} (the animation editor).`, err);
  addDebugToast({ type: 'alert', title: TITLE, message: `${message}: ${getReason(err)}` });
};

/** Keeps where the shown model's clip is, before another model takes its place */
const keepClipTime = () => {
  const shown = preview?.getShownModel();
  if (!shown || !playingClip) return;
  const time = getClipTime(shown.entityId, playingClip, preview!.world);
  if (time !== undefined) keptTime = { name: playingClip.name, time };
};

/**
 * Plays a clip on the shown model, over and over: one of its own or a library's, which is loaded
 * first.
 * @param from where it starts, in seconds
 * @returns whether this call's clip plays (a later one wins)
 */
export const playEditorClip = async (next: EditorClipRef, from = 0): Promise<boolean> => {
  const clip = { importId: next.importId, name: next.name };
  state.clip = clip;
  persist();
  const current = preview;
  if (!current) return false;
  loadingClip = clip;
  refreshUI();
  let isPlaying = false;
  try {
    isPlaying = await current.playClipAsync(clip, { from });
    if (isPlaying) playingClip = clip;
  } catch (err) {
    // Not the clip shown any more, so picking it again tries it again
    if (state.clip === clip) state.clip = null;
    if (current === preview) showError(`Could not play "${clip.name}"`, err);
  }
  if (loadingClip === clip) loadingClip = null;
  refreshUI();
  return isPlaying;
};

/** Takes the picture of a model just shown, for its card */
const takeThumbnailAsync = async (current: AnimationPreview, { importId, restBox }: ShownModel) => {
  try {
    // Posed first: no frame has drawn it yet
    current.update(0);
    const url = await takeModelThumbnailAsync(restBox);
    const old = thumbnails.get(importId);
    thumbnails.set(importId, url);
    ui?.selector.setPreview(importId, url);
    if (old) URL.revokeObjectURL(old);
  } catch (err) {
    lwarn(`No thumbnail of "${importId}" (the animation editor).`, err);
  }
};

// p383 V11
/**
 * Shows a model of the project (an import's id). The clip and its time are kept when the model has
 * a clip of that name, else it plays its own first one, or stands at rest without one.
 * @returns whether this call's model is on the stage (a later one wins)
 */
export const showEditorModel = async (id: string): Promise<boolean> => {
  const data = getData();
  const model = getModelData(id);
  if (!model) return false;
  keepClipTime();
  if (state.modelId !== id) {
    const groups = getClipGroups(data, id);
    const clip =
      (state.clip && findMatchingClip(groups, state.clip)) ?? getFirstOwnClip(groups, id);
    state.clip = clip && { importId: clip.importId, name: clip.name };
    state.modelId = id;
    persist();
    // The tabs are the model's
    ui?.drawer.rebuild();
  }
  // Shown on the next enter: the preview lives while the view is active
  const current = preview;
  if (!current) return false;
  const token = ++modelToken;
  failures.delete(id);
  loadingModelId = id;
  refreshUI();
  let shown: ShownModel | null = null;
  try {
    shown = await current.showModelAsync({
      importParams: model,
      material: getModelMaterial(data, id, state.materials[id]),
    });
  } catch (err) {
    if (token === modelToken && state.materials[id]) {
      // The material's fault, maybe: the default one instead, now and on the next visit
      showError(`Could not show "${getModelName(id)}" with "${state.materials[id]}"`, err);
      delete state.materials[id];
      persist();
      return showEditorModel(id);
    }
    if (token === modelToken) {
      failures.set(id, getReason(err));
      showError(`Could not show "${getModelName(id)}"`, err);
      // Not the last model under this one's name
      void current.showModelAsync(null);
    }
  }
  if (token !== modelToken) return false;
  loadingModelId = null;
  playingClip = null;
  refreshUI();
  if (!shown) return false;
  applyModelStage(id, shown.restBox);
  void takeThumbnailAsync(current, shown);
  const { clip } = state;
  if (clip) await playEditorClip(clip, keptTime?.name === clip.name ? keptTime.time : 0);
  return true;
};

/** What the editor is doing, for the Clips tab */
const getStatus = () => {
  const { modelId } = state;
  if (!modelId) return 'No model selected.';
  if (loadingModelId) return `Loading ${getModelName(loadingModelId)}…`;
  const failure = failures.get(modelId);
  if (failure) return `Not shown: ${failure}`;
  return loadingClip && `Loading ${loadingClip.name}…`;
};

/** Draws a model with another material (the default one's choice isn't kept) */
const setModelMaterial = (choice: string) => {
  const { modelId } = state;
  if (!modelId) return;
  if (choice === CHARACTER_MATERIAL) delete state.materials[modelId];
  else state.materials[modelId] = choice;
  persist();
  void showEditorModel(modelId);
};

const getDrawerTabs = () =>
  createAnimationEditorTabs({
    getGroups: () => (state.modelId ? getClipGroups(getData(), state.modelId) : []),
    getClipKey: () => state.clip && getClipKey(state.clip),
    playClip: (clip) => void playEditorClip(clip),
    getStatus,
    getFilter: () => state.clipFilter,
    setFilter: (query) => {
      state.clipFilter = query;
      persist();
    },
    getMaterialOptions: () => getMaterialOptions(getData(), state.modelId ?? ''),
    getMaterial: () => state.materials[state.modelId ?? ''] ?? CHARACTER_MATERIAL,
    setMaterial: setModelMaterial,
    getTurntable: () => state.turntable,
    setTurntable: (settings, last) => {
      state.turntable = settings;
      setTurntable(settings);
      if (last) persist();
    },
    getViewCamera: getViewCam,
    refresh: () => ui?.drawer.refresh(),
  });

/** The HUD: a debugger root kept in views, shown only in this one, with the selector and the
 * drawer */
const createUI = () => {
  const hud = getHUDRootCMP().add({
    ...getDebuggerRootProps(),
    class: [styles.hud, KEEP_IN_VIEWS_CLASS],
  });
  const selector = createEditorSelector({
    parent: hud,
    entries: getModelEntries(getData()),
    texts: {
      singular: 'model',
      plural: 'models',
      empty: 'No animated imports (*.importedAsset.json) found.',
    },
    initialState: state.selector,
    onSelect: (id) => void showEditorModel(id),
    getSelectedId: () => state.modelId,
    getLoadingId: () => loadingModelId,
    getFailure: (id) => failures.get(id),
    onStateChange: (selectorState) => {
      state.selector = selectorState;
      persist();
    },
  });
  const drawer = createEditorDrawer({
    id: ANIMATION_EDITOR_VIEW_ID,
    parent: hud.elem,
    togglerText: 'Animation',
    headingLabel: 'Model',
    initialState: state.drawer,
    onStateChange: (drawerState) => {
      state.drawer = drawerState;
      persist();
    },
    getTitle: () => (state.modelId ? getModelName(state.modelId) : 'No model selected'),
    getTabs: getDrawerTabs,
  });
  return { selector, drawer };
};

/** The preview of this visit, null outside the view (the checks'). */
export const _getAnimationEditorPreview = () => preview;

/** What the test bridge marks. */
export const _getAnimationEditorTestInfo = () => ({
  selectorElement: ui?.selector.elem ?? null,
  modelId: state.modelId,
});

/**
 * Shows a model (the one kept without `model`) and plays a clip by its name, the view entered: the
 * test bridge's.
 * @returns null once they're on the stage, else why not
 */
export const _openInAnimationEditorAsync = async (opts: {
  model?: string;
  clip?: string;
}): Promise<string | null> => {
  const id = opts.model ?? state.modelId;
  if (!id || !getModelData(id)) return `no model "${id}" in the animation editor`;
  const clip =
    opts.clip === undefined
      ? null
      : findMatchingClip(getClipGroups(getData(), id), { importId: id, name: opts.clip });
  if (opts.clip !== undefined && !clip) return `no clip "${opts.clip}" for the model "${id}"`;
  if (!(await showEditorModel(id))) {
    return `the model "${id}" wasn't shown: ${failures.get(id) ?? 'another one was picked'}`;
  }
  if (clip && !(await playEditorClip(clip))) return `the clip "${clip.name}" doesn't play`;
  return null;
};

/** Makes the preview and shows the model and clip kept */
const startPreview = () => {
  preview = createAnimationPreview({
    viewId: ANIMATION_EDITOR_VIEW_ID,
    parent: ensureStage().turntable,
    getImportParams: (importId) => getData().importedAssets?.[importId],
    sink: eventSink,
  });
  playingClip = null;
  const modelId = state.modelId ?? getDefaultModel(getAnimationModels(getData()))?.id;
  // Not awaited: the view shows the stage while the model loads
  if (modelId) void showEditorModel(modelId);
};

const onEnter = () => {
  ensureStageEnvironment();
  ensureViewCamera().onEnter();
  ui ??= createUI();
  // Before the selector's scroll: an open drawer narrows the selector, and a scroll restored at
  // its full width would be clamped and saved that way
  ui.drawer.setActive(true);
  // Hidden outside the view, it lost its scroll position
  ui.selector.restoreScroll();
  startPreview();
};

const onExit = () => {
  getViewCam()?.onExit();
  // Where the clip is, for the next visit
  keepClipTime();
  preview?.dispose();
  preview = null;
  modelToken++;
  loadingModelId = loadingClip = playingClip = null;
  ui?.drawer.setActive(false);
};

/** The saved state; a model or a clip that's gone from the project isn't kept */
const readState = () => {
  const saved = readAnimationEditorState();
  const model = getModelData(saved.modelId);
  const groups = model ? getClipGroups(getData(), model.id) : [];
  const clip = saved.clip && findMatchingClip(groups, saved.clip);
  saved.modelId = model?.id ?? null;
  saved.clip = clip && { importId: clip.importId, name: clip.name };
  return saved;
};

/** Registers the animation editor's view (once). */
export const _registerAnimationEditorView = () => {
  state = readState();
  setTurntable(state.turntable);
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
    toggleDrawer: () => ui?.drawer.toggle(),
    update: turnTurntable,
    debugKeys: createEditorViewDebugKeys(TITLE),
  });
};
