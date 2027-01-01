// p383 V1, V5, V11-V14
/**
 * The animation editor, an editor view of the animation feature: an animated model on a stage of
 * its own (`_dbg__AnimationEditorStage.ts`), showing a clip through the engine's evaluator
 * (`_dbg__AnimationEditorPreview.ts`) at the transport's time (`_dbg__Transport.ts`, its bar
 * `_dbg__TransportBar.ts`), its bones over it (`_dbg__AnimationEditorSkeleton.ts`), in place or
 * travelling by its root motion (`_dbg__AnimationEditorRootMotion.ts`). The model is picked in the
 * selector (the bottom drawer, the transport over its cards), its clip and the stage's settings in
 * the right drawer (`_dbg__AnimationEditorTabs.ts`), from the project's imports
 * (`_dbg__AnimationEditorAssets.ts`); what's picked is saved (`_dbg__AnimationEditorStore.ts`). In
 * the clip's place the model can run an animation graph (`_dbg__AnimationEditorSandbox.ts`). The
 * feature's debug hook registers the view, so it's there with `animation()` only, and before the
 * saved view is restored.
 *
 * The preview lives while the view is active: made on its enter, disposed on its exit.
 *
 * Over 800 lines: it's the wiring of the editor's modules around the view's one state (the model,
 * the clip and its crossfade, the loads, the UI), which every handler here reads and writes; each
 * part's own code is in its module, and splitting the handlers off would pass that state through
 * a deps object of a dozen getters and setters.
 */
import * as THREE from 'three/webgpu';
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
import { getCanvasElem } from '../../../../kernel/render/Renderer';
import {
  getActiveViewId,
  isViewPlaying,
  registerView,
  setActiveView,
} from '../../../../kernel/render/Views';
import { getGeneratedAppData } from '../../../../kernel/scene/Scene';
import { getHUDRootCMP, KEEP_IN_VIEWS_CLASS } from '../../../../ui/core/HUD';
import { registerIcon } from '../../../../ui/core/icons/SvgIcon';
import { getDebuggerRootProps } from '../../../../ui/overlays/DebuggerRoot';
import { lerror, lwarn } from '../../../../utils/Logger';
import {
  type AnimationEditorData,
  CHARACTER_MATERIAL,
  type EditorClip,
  type EditorClipRef,
  findEditorModel,
  findMatchingClip,
  getAnimationModels,
  getClipGroups,
  getClipKey,
  getDefaultModel,
  getFirstOwnClip,
  getMaterialOptions,
  getModelEntries,
  getModelMaterial,
  getModelRig,
  isSkeletonOnly,
} from './_dbg__AnimationEditorAssets';
import type { EditorBone } from './_dbg__AnimationEditorBones';
import { hasClipDraft, registerClipDraftEdits } from './_dbg__AnimationEditorDraft';
import { createMetadataEdits, type MetadataEdits } from './_dbg__AnimationEditorMetadataEdits';
import { registerAnimationSaveSources } from './_dbg__AnimationEditorSave';
import { hasAssetDraft, registerAssetEdits } from './_dbg__AnimationEditorAssetEdits';
import { createDraftOverlay } from './_dbg__AssetDraft';
import { getClipTabCtx } from './_dbg__AnimationEditorClipTab';
import { createEditorMetadata, type EditorMetadata } from './_dbg__AnimationEditorMetadata';
import {
  type AnimationPreview,
  createAnimationPreview,
  type ShownModel,
} from './_dbg__AnimationEditorPreview';
import { createEditorRootMotion, type EditorRootMotion } from './_dbg__AnimationEditorRootMotion';
import {
  type AnimationEditorGraphDataCtx,
  getGraphDataTabGraphId,
} from './_dbg__AnimationEditorGraphDataTab';
import { createEditorMasks } from './_dbg__EditorMasks';
import type { SandboxInstance } from './_dbg__AnimationEditorGraphState';
import { createEditorIk, type EditorIk } from './_dbg__AnimationEditorIk';
import {
  closeEditorGraphTable,
  registerEditorGraphTable,
  showEditorGraphTableRow,
} from './_dbg__AnimationEditorTableWindow';
import { findItemSocket, getModelSockets, getPreviewItem } from './_dbg__AnimationEditorSocketItem';
import { getManifestBones } from '../_dbg__GuessBoneRoles';
import { getMomentControls, getMomentFacts, type InstanceGraph } from './_dbg__InstanceMoment';
import { createEditorSandbox } from './_dbg__AnimationEditorSandbox';
import { createSandboxEvents } from './_dbg__SandboxEvents';
import {
  canDrawSkeleton,
  createEditorSkeleton,
  type EditorSkeleton,
} from './_dbg__AnimationEditorSkeleton';
import {
  ANIMATION_EDITOR_VIEW_ID,
  applyModelStage,
  ensureStage,
  ensureStageEnvironment,
  ensureViewCamera,
  getViewCam,
  setTurntable,
  takeModelThumbnailAsync,
  holdTurntable,
  turnTurntable,
} from './_dbg__AnimationEditorStage';
import {
  type AnimationEditorState,
  type ClipPreviewSettings,
  createSavedCrossfade,
  keepTransportSettings,
  readAnimationEditorState,
  type SavedCrossfade,
  writeAnimationEditorState,
} from './_dbg__AnimationEditorStore';
import { createEditorNewDialogs, getNewRigOffReason } from './_dbg__AnimationEditorCreate';
import { createAnimationEditorTabs } from './_dbg__AnimationEditorTabs';
import { ANIMATION_EDITOR_CLIP_SET_TAB_ID } from './_dbg__AnimationEditorClipSetTab';
import {
  CROSSFADE,
  type CrossfadeLengths,
  type CrossfadeTiming,
  fitCrossfade,
  getCrossfadeLength,
  getDefaultCrossfade,
  readCrossfade,
} from './_dbg__Crossfade';
import { createTransport, DEFAULT_TRANSPORT } from './_dbg__Transport';
import {
  createTransportBar,
  isViewKey,
  TRANSPORT_KEY_HINTS,
  type TransportBar,
} from './_dbg__TransportBar';
import {
  BODY_KEY_HINTS,
  type BodyControls,
  createBodyKeys,
  writeBodyInput,
} from './_dbg__BodyControls';
import {
  createRagdollPlanSource,
  getRagdollDraw,
  type RagdollItemsCtx,
} from './_dbg__AnimationEditorRagdollItems';
import styles from './AnimationEditor.module.scss';

export { ANIMATION_EDITOR_VIEW_ID } from './_dbg__AnimationEditorStage';

const TITLE = 'Animation editor';

/** A strip of film (Bootstrap Icons' `film`, MIT, as the built-ins); registered here, so it ships
 * in no build */
const ICON_ID = 'animationEditor';
const ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" viewBox="0 0 16 16"><path d="M0 1a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H1a1 1 0 0 1-1-1zm4 0v6h8V1zm8 8H4v6h8zM1 1v2h2V1zm2 3H1v2h2zM1 7v2h2V7zm2 3H1v2h2zm-2 3v2h2v-2zM15 1h-2v2h2zm-2 3v2h2V4zm2 3h-2v2h2zm-2 3v2h2v-2zm2 3h-2v2h2z"/></svg>';

/** Keeps the preview's events from the suspended scene's listeners, the graph's last ones for its
 * state. A clip the transport holds tells none itself: it's moved by seeks. */
const events = createSandboxEvents();

let preview: AnimationPreview | null = null;
/** What's saved: the model and clip shown, the UI's and the stage's settings; read at the
 * registration */
let state: AnimationEditorState;
let ui: {
  selector: EditorSelector;
  drawer: EditorDrawer;
  bar: TransportBar;
  skeleton: EditorSkeleton;
  rootMotion: EditorRootMotion;
  metadata: EditorMetadata;
  edits: MetadataEdits;
  ik: EditorIk;
} | null = null;
/** The clip preview's clock */
const transport = createTransport();

/** The newest model asked for: what an earlier one's load ends with is dropped */
let modelToken = 0;
let loadingModelId: string | null = null;
/** The clip whose load is running, its library's maybe */
let loadingClip: EditorClipRef | null = null;
/** Why a model isn't shown, by its id, until it's picked again */
const failures = new Map<string, string>();
/** The clip on the shown model, which the transport plays */
let playingClip: EditorClipRef | null = null;
/** The playing clip's crossfade, null while it plays alone: its second clip, the clips' lengths and
 * the fade's timing, fitted to them */
let crossfade: { clip: EditorClip; lengths: CrossfadeLengths; timing: CrossfadeTiming } | null =
  null;
/** A frame's clip times and weights in a crossfade (`readCrossfade`) */
const blend = new Float64Array(4);
/** Where the last model's clip was, for the next one's of that name */
let keptTime: { name: string; time: number } | null = null;
/** The enter's model load (`startPreview`'s), which a link waits on */
let entering: Promise<boolean> | null = null;
/** Each shown model's picture, a blob URL, for the page's life */
const thumbnails = new Map<string, string>();

/** The project's data as the files hold it */
const getFileData = () => getGeneratedAppData() as unknown as AnimationEditorData;
const draftOverlay = createDraftOverlay();
/** The project's data as the editor has it: the rigs', clip sets' and graphs' drafts over it */
const getData = () => (state ? draftOverlay(getFileData(), state.assetDrafts) : getFileData());
const getModelData = (id: string | null) => findEditorModel(getData(), id);
const getModelName = (id: string) => getModelData(id)?.debugData?.name || id;

const persist = () => writeAnimationEditorState(state);
const newDialogs = createEditorNewDialogs({
  getData,
  getModelId: () => state.modelId,
  getSandboxState: () => state.sandbox,
  getClipSetTabState: () => state.clipSetTab,
  persist,
});

/** The model on an animation graph in its clip's place */
const sandbox = createEditorSandbox({
  getPreview: () => preview,
  getData,
  getModelId: () => state.modelId,
  getState: () => state.sandbox,
  getDrafts: () => state.drafts,
  onStatusChange: () => ui?.drawer.refresh(),
  writeInput: (input, { config }) =>
    writeBodyInput(input, state.sandbox.body, config, bodyKeys, getCameraAhead()),
  placeBody: (place) => {
    if (place) holdTurntable();
    ui?.rootMotion.placeBody(place);
  },
  beforeEvaluate: () => ui?.ik.writeTargets(),
});

// p383 Phase 5 (section 4), p387 Phase 3 (section 4)
/** The Bone mask the skeleton is coloured by: the Graph tab's pick, or the Skeleton tab's */
const masks = createEditorMasks({
  getData,
  getGraphDataGraphId: () => getGraphDataTabGraphId(graphDataCtx),
  getGraphDataSelected: () => state.graphDataTab.selected,
  persist,
  getSandboxGraph: sandbox.getGraphDef,
  getInstance: () => preview?.getInstance() ?? null,
  getRoles: (importId) => getModelRig(getData(), importId)?.roles,
  setSkeletonWeights: (weights) => ui?.skeleton.setMaskWeights(weights),
  refresh: () => ui?.drawer.refresh(),
  notify: (message) => addDebugToast({ type: 'alert', title: TITLE, message }),
});

// p406 Phase 2 (section 4)
/** The Skeleton tab's Ragdoll folder: the shown model's plan as its rig is edited, which the stage
 * draws while the folder shows */
const getRagdollPlan = createRagdollPlanSource(() => preview);
let isRagdollShown = false;
const ragdollCtx: RagdollItemsCtx = {
  getRig: () => (state.modelId ? getModelRig(getData(), state.modelId) : undefined),
  getPlan: () => getRagdollPlan(ragdollCtx.getRig()),
  getBoneNames: () => preview?.getInstance()?.rig.names ?? [],
  getSelectedBone: () => ui?.skeleton.getSelected() ?? null,
  selectBone: (index) => selectBone(ui?.skeleton.getBones()[index] ?? null),
  notify: (message, isError) =>
    addDebugToast({ type: isError ? 'alert' : 'info', title: TITLE, message }),
};

const setBodyControls = (changes: Partial<BodyControls>, last: boolean) => {
  Object.assign(state.sandbox.body, changes);
  if (last) persist();
  ui?.drawer.refresh();
};

/** The running graph's instance, in the preview's world */
const getGraphInstance = (): SandboxInstance | null => {
  const data = preview?.getInstance();
  const entityId = preview?.getShownModel()?.entityId;
  return preview && data?.graph && entityId !== undefined
    ? { world: preview.world, entityId, data }
    : null;
};

// p401 Phase 4
/** The IK's controls for the Graph tab, through the UI (made at the first enter, after the tabs'
 * context) */
const ikControls: Pick<
  EditorIk,
  'getTarget' | 'setOn' | 'setTarget' | 'putAtEnd' | 'getSockets' | 'modifierDraw'
> = {
  getTarget: (name) => ui?.ik.getTarget(name),
  setOn: (name, isOn) => ui?.ik.setOn(name, isOn),
  setTarget: (name, changes, last) => ui?.ik.setTarget(name, changes, last),
  putAtEnd: (name) => ui?.ik.putAtEnd(name),
  getSockets: () => ui?.ik.getSockets() ?? [],
  modifierDraw: {
    canDraw: () => ui?.ik.modifierDraw.canDraw() ?? false,
    isDrawn: (m) => ui?.ik.modifierDraw.isDrawn(m) ?? false,
    setDrawn: (m, isDrawn) => ui?.ik.modifierDraw.setDrawn(m, isDrawn),
  },
};

/** The keys that move the graph's body while it runs */
const bodyKeys = createBodyKeys({
  jump: () => sandbox.getMotion()?.jump(),
  crouch: () => setBodyControls({ isCrouching: !state.sandbox.body.isCrouching }, true),
});

const cameraAhead = new THREE.Vector3();
/** The way the camera looks along the ground (straight down: the stage's back) */
const getCameraAhead = () => {
  getViewCam()?.camera.getWorldDirection(cameraAhead);
  cameraAhead.y = 0;
  return cameraAhead.lengthSq() > 1e-6 ? cameraAhead.normalize() : cameraAhead.set(0, 0, -1);
};

const refreshUI = () => {
  ui?.selector.refresh();
  ui?.drawer.refresh();
};

const getReason = (err: unknown) => (err instanceof Error ? err.message : String(err));

const showError = (message: string, err: unknown) => {
  lerror(`${message} (the animation editor).`, err);
  addDebugToast({ type: 'alert', title: TITLE, message: `${message}: ${getReason(err)}` });
};

/** Keeps where the shown model's clip is, as another model takes its place */
const keepClipTime = () => {
  if (playingClip) keptTime = { name: playingClip.name, time: transport.getTime() };
};

/** The clip's data on the shown model */
const findClip = (clip: EditorClipRef) =>
  findMatchingClip(getClipGroups(getData(), state.modelId ?? ''), clip);

/** What's saved of a clip on the shown model */
const getSavedClip = (clip: EditorClipRef): ClipPreviewSettings =>
  state.clips[state.modelId ?? '']?.[getClipKey(clip)] ?? {};

/** The crossfade from the playing clip: as saved, or a new one's at the clip's end */
const getCrossfadeDraft = (): SavedCrossfade | null => {
  const clip = playingClip && findClip(playingClip);
  if (!clip) return null;
  return (
    getSavedClip(clip).crossfade ?? {
      ...createSavedCrossfade(),
      ...getDefaultCrossfade({ first: clip.duration, second: Infinity }),
    }
  );
};

/** Shows the playing clip's metadata from a clip set (null: the default) and its curves */
const showClipMetadata = (setId: string | null) => {
  if (!ui) return;
  const clip = playingClip && findClip(playingClip);
  const data = preview?.getInstance();
  const modelId = state.modelId;
  if (!clip || !data || !modelId) {
    ui.metadata.show(null);
    return;
  }
  const project = getData();
  ui.metadata.show({
    modelId,
    clip,
    setId,
    clipSets: project.clipSets,
    drafts: state.drafts,
    data,
    roles: getModelRig(project, modelId)?.roles,
    crossfade: crossfade && { clip: crossfade.clip, timing: crossfade.timing },
  });
};

/** Gives the transport, the root motion and the metadata the clip just put on the model, as it
 * was last previewed there */
const startTransport = (clip: EditorClipRef, time: number | undefined) => {
  const { duration, frameRate } = findClip(clip) ?? { duration: 0, frameRate: null };
  const saved = getSavedClip(clip);
  const { range, isTravelling = false, clipSet = null, crossfade: _, ...settings } = saved;
  const length = crossfade ? getCrossfadeLength(crossfade.timing, crossfade.lengths) : duration;
  const playing = crossfade ? saved.crossfade?.range : range;
  transport.setClip(
    { duration: length, frameRate },
    { ...DEFAULT_TRANSPORT, ...settings },
    playing,
    time
  );
  if (!ui) return;
  ui.bar.showClip(crossfade ? `${clip.name} → ${crossfade.clip.name}` : clip.name);
  // A crossfade plays in place: the root's travel is one clip's
  const motion = ui.rootMotion.setClip(crossfade ? null : clip, preview?.getInstance() ?? null);
  ui.rootMotion.setTravelling(isTravelling && !crossfade);
  const isSkinned = Boolean(preview?.getInstance()?.skeletons.length);
  ui.bar.showRootMotion({
    canTravel: ui.rootMotion.canTravel(),
    isTravelling,
    reason: crossfade
      ? 'A crossfade plays in place'
      : motion && !isSkinned
        ? 'A prop plays its nodes where its clip puts them'
        : 'No root motion in this clip',
  });
  showClipMetadata(clipSet);
};

/** Saves how the clip plays, or how fast the graph does */
const persistTransport = () => {
  if (sandbox.isActive()) {
    state.sandbox.speed = transport.getSettings().speed;
    persist();
    return;
  }
  if (!playingClip || !state.modelId) return;
  const saved = getSavedClip(playingClip);
  const clipSet = ui?.metadata.getPickedSetId();
  const isTravelling = crossfade ? saved.isTravelling : ui?.rootMotion.isTravelling();
  keepTransportSettings(state, state.modelId, getClipKey(playingClip), transport, {
    ...(isTravelling && { isTravelling: true }),
    ...(clipSet && { clipSet }),
    ...(saved.crossfade && { crossfade: saved.crossfade }),
    isCrossfading: crossfade !== null,
  });
  persist();
};

/**
 * Plays the playing clip's crossfade when it's on (its second clip shown beside it, its library
 * loaded first), else the clip alone; then the transport from `time`.
 */
const showCrossfadeAsync = async (clip: EditorClipRef, time: number | undefined) => {
  const first = findClip(clip);
  const saved = getSavedClip(clip).crossfade;
  const second = saved?.isOn && saved.clip ? findClip(saved.clip) : null;
  const target = second && first && second.key !== first.key ? second : null;
  const isShown = (await preview?.showSecondClipAsync(target)) ?? false;
  // Overtaken by another clip or model
  if (playingClip !== clip) return;
  crossfade = isShown && first && target && saved ? getCrossfade(first, target, saved) : null;
  startTransport(clip, time);
};

const getCrossfade = (first: EditorClip, second: EditorClip, timing: CrossfadeTiming) => {
  const lengths: CrossfadeLengths = { first: first.duration, second: second.duration };
  return { clip: second, lengths, timing: fitCrossfade(timing, lengths) };
};

/** Changes the playing clip's crossfade: its timing at once, its second clip or switch through a
 * load */
const setCrossfade = (changes: Partial<SavedCrossfade>, last: boolean) => {
  const clip = playingClip;
  const draft = getCrossfadeDraft();
  if (!clip || !draft || !state.modelId) return;
  const next = { ...draft, ...changes };
  const isTimingOnly = !('isOn' in changes) && !('clip' in changes);
  const saved = getSavedClip(clip);
  keepTransportSettings(state, state.modelId, getClipKey(clip), transport, {
    isTravelling: saved.isTravelling,
    clipSet: saved.clipSet,
    crossfade: next,
    isCrossfading: crossfade !== null,
  });
  if (last) persist();
  const time = transport.getTime();
  if (isTimingOnly && crossfade) {
    crossfade = getCrossfade(findClip(clip)!, crossfade.clip, next);
    startTransport(clip, time);
  } else if (!isTimingOnly) {
    void showCrossfadeAsync(
      clip,
      crossfade && !next.isOn ? Math.min(time, findClip(clip)!.duration) : time
    );
  }
  ui?.drawer.refresh();
};

// p387 Phase 2 (section 3)
/** Opens the Clip set tab on a set (the Clip tab's "Add to a clip set") */
const openInClipSetTab = (setId: string) => {
  state.clipSetTab.setId = setId;
  state.clipSetTab.slot = null;
  persist();
  ui?.drawer.openTab(ANIMATION_EDITOR_CLIP_SET_TAB_ID);
  ui?.drawer.refresh();
};

/** Reads the shown clip's metadata again, from the clip sets as edited now (a set's document
 * edited: the clip's sets naming it, their slots) */
const refreshClipMetadata = () => {
  const clip = playingClip && findClip(playingClip);
  if (!ui || !clip) return;
  const second = crossfade && findClip(crossfade.clip);
  ui.metadata.refresh({
    clip,
    clipSets: getData().clipSets,
    ...(crossfade && second && { crossfade: { clip: second, timing: crossfade.timing } }),
  });
};

/** Shows the clip's metadata from another clip set */
const setClipSet = (setId: string) => {
  showClipMetadata(setId);
  persistTransport();
};

/** A clip's metadata in a set was edited: shown again where it shows, else an undo shows it */
const onDraftChange = async (setId: string, clip: EditorClipRef, isUndo: boolean) => {
  // A graph plays on with the change: an undo shows no clip in its place
  if (sandbox.isActive()) {
    sandbox.refreshDrafts(setId);
    return;
  }
  const key = getClipKey(clip);
  const shown = [playingClip, crossfade?.clip].some((one) => one && getClipKey(one) === key);
  ui?.bar.refreshClipSets();
  if (shown && ui?.metadata.getSetId() === setId) refreshClipMetadata();
  // Another model's clip is left as it is: the undo's toast names it
  else if (isUndo && (shown || (findClip(clip) && (await playEditorClip(clip))))) setClipSet(setId);
  ui?.drawer.refresh();
};

/** Puts the clip in place, or travelling */
const setTravelling = (isTravelling: boolean) => {
  ui?.rootMotion.setTravelling(isTravelling);
  persistTransport();
};

// p383 Phase 5
/** Runs the model's graph in its clip's place: the clip's parts of the UI go, the transport keeps
 * play and the speed */
const startSandbox = () => {
  keepClipTime();
  playingClip = crossfade = null;
  loadingClip = null;
  ui?.rootMotion.setClip(null, null);
  ui?.metadata.show(null);
  const { speed } = state.sandbox;
  transport.setClip({ duration: 0, frameRate: null }, { ...DEFAULT_TRANSPORT, speed });
  const alone = sandbox.solo.isAlone() && sandbox.solo.getPicked();
  ui?.bar.showGraph(alone ? alone.label : sandbox.getSetup()?.graph ?? '');
  events.clear();
  return sandbox.startAsync();
};

/** What the model shows besides its pose at rest: its graph while the sandbox is on, else the clip
 * kept, where it was */
const showPoseAsync = async () => {
  if (sandbox.isActive()) return startSandbox();
  const { clip } = state;
  if (clip) return playClipAsync(clip, keptTime?.name === clip.name ? keptTime.time : undefined);
  ui?.bar.showClip(null);
  return (await preview?.showGraphAsync(null)) ?? false;
};

/** Turns the sandbox on, or back to the clip */
const setSandboxOn = (isOn: boolean) => {
  state.sandbox.isOn = isOn;
  persist();
  void showPoseAsync().then(refreshUI);
};

/**
 * Shows a clip on the shown model: one of its own or a library's, which is loaded first. The graph
 * sandbox is turned off.
 * @param time where, in seconds, whether it plays left as it was (a model's switch); without it
 * the clip plays from its start
 * @returns whether this call's clip shows (a later one wins)
 */
export const playEditorClip = (next: EditorClipRef, time?: number): Promise<boolean> => {
  state.sandbox.isOn = false;
  return playClipAsync(next, time);
};

/** `playEditorClip`, the sandbox's switch left as it is (a model without a graph) */
const playClipAsync = async (next: EditorClipRef, time?: number): Promise<boolean> => {
  const clip = { importId: next.importId, name: next.name };
  state.clip = clip;
  persist();
  const current = preview;
  if (!current) return false;
  loadingClip = clip;
  refreshUI();
  let isShown = false;
  try {
    isShown = await current.showClipAsync(clip, time);
    if (isShown) {
      playingClip = clip;
      crossfade = null;
      await showCrossfadeAsync(clip, time);
      if (time === undefined && playingClip === clip) transport.play();
    }
  } catch (err) {
    // Not the clip shown any more, so picking it again tries it again
    if (state.clip === clip) state.clip = null;
    if (current === preview) showError(`Could not play "${clip.name}"`, err);
  }
  if (loadingClip === clip) loadingClip = null;
  refreshUI();
  return isShown;
};

/** Takes the picture of a model just shown, for its card */
const takeThumbnailAsync = async (current: AnimationPreview, { importId, restBox }: ShownModel) => {
  try {
    // Posed first: no frame has drawn it yet
    current.update(0);
    ui?.skeleton.update();
    const hasSkeleton = Boolean(ui?.skeleton.getModel()?.isSkeletonOnly);
    const url = await takeModelThumbnailAsync(restBox, hasSkeleton);
    const old = thumbnails.get(importId);
    thumbnails.set(importId, url);
    ui?.selector.setPreview(importId, url);
    if (old) URL.revokeObjectURL(old);
  } catch (err) {
    lwarn(`No thumbnail of "${importId}" (the animation editor).`, err);
  }
};

/** Gives the stage's skeleton the shown model, the bone kept when it has one of that name */
const showSkeleton = () => {
  const data = preview?.getInstance();
  const model = getModelData(data?.importId ?? null);
  if (!ui) return;
  const { skeleton } = ui;
  const rig = model && getModelRig(getData(), model.id);
  skeleton.setModel(data && model ? { data, rig, isSkeletonOnly: isSkeletonOnly(model) } : null);
  skeleton.setSelected(skeleton.getBones().findIndex(({ name }) => name === state.bone));
  skeleton.setMaskWeights(masks.getWeights());
};

// p387 Phase 2 (section 2), Phase 3 (section 5), N4
/** The model's rig was edited: its roles and sockets drawn again, the item at its socket as it is
 * now, and a running graph attached again when what its attach reads changed (the roles place its
 * masks and modifiers; an IK modifier reads the limits and a tip's socket: the sandbox compares
 * them), at the moment it was at */
const onRigChange = () => {
  showSkeleton();
  void showSocketItemAsync();
  if (sandbox.isActive()) sandbox.refreshGraph();
};

/** Why the Transition table window's graph isn't the one the sandbox runs (one runs) */
const describeNotLive = (graphId: string) => {
  if (sandbox.getSetup()?.graph !== graphId) return 'the Graph tab runs another graph';
  if (sandbox.solo.isAlone()) return 'one AnimState of it plays alone in the Graph tab';
  const reason = sandbox.getStaleReason();
  return `the Graph tab runs it as it was before the last edits${reason ? `: ${reason}` : ''}`;
};

// p383 Phase 5 (section 5)
let isItemLoading = false;
/** The newest item asked for: what an earlier one's load ends with is dropped */
let itemCall = 0;

/** Puts the item picked at the shown model's socket, or takes it off; one that doesn't load isn't
 * kept */
const showSocketItemAsync = async () => {
  const current = preview;
  const item = getPreviewItem(getData(), state.modelId, state.socketItem);
  if (!current?.getShownModel()) return;
  const call = ++itemCall;
  isItemLoading = item !== null && 'model' in item;
  ui?.drawer.refresh();
  try {
    await current.showItemAsync(item);
  } catch (err) {
    if (call !== itemCall || current !== preview) return;
    showError(`Could not put "${state.socketItem.item}" at the socket`, err);
    state.socketItem.item = null;
    persist();
  }
  if (call !== itemCall) return;
  isItemLoading = false;
  ui?.drawer.refresh();
};

/** Selects a bone, picked in the stage or in the tree */
const selectBone = (bone: EditorBone | null) => {
  state.bone = bone?.name ?? null;
  ui?.skeleton.setSelected(bone?.index ?? -1);
  persist();
  ui?.drawer.refresh();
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
  // The model before this one played on until now
  keepClipTime();
  playingClip = crossfade = null;
  ui?.rootMotion.setClip(null, null);
  ui?.metadata.show(null);
  showSkeleton();
  refreshUI();
  if (!shown) return false;
  applyModelStage(id, shown.restBox);
  void takeThumbnailAsync(current, shown);
  await showPoseAsync();
  void showSocketItemAsync();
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
    bones: {
      getSkeleton: () => ui?.skeleton ?? null,
      getSettings: () => state.skeleton,
      setSettings: (settings, last) => {
        state.skeleton = settings;
        ui?.skeleton.setSettings(settings);
        if (last) persist();
      },
      selectBone,
      rig: {
        getId: () => (state.modelId ? getModelRig(getData(), state.modelId)?.id ?? null : null),
        getNewOffReason: () => getNewRigOffReason(getData(), state.modelId),
        create: newDialogs.rig,
        edits: {
          getRig: () => (state.modelId ? getModelRig(getData(), state.modelId) : undefined),
          getManifestBones: () => {
            const manifest = getModelData(state.modelId)?.__animation;
            return manifest ? getManifestBones(manifest) : [];
          },
          getBoneNames: () => preview?.getInstance()?.rig.names ?? [],
          getSelectedBone: () => ui?.skeleton.getSelected() ?? null,
          getSocket: () => findItemSocket(getData(), state.modelId, state.socketItem)?.name ?? null,
          selectSocket: (socket) => {
            state.socketItem.socket = socket;
            persist();
            void showSocketItemAsync();
            ui?.drawer.refresh();
          },
          notify: (message, isError) =>
            addDebugToast({ type: isError ? 'alert' : 'info', title: TITLE, message }),
        },
      },
      boneMask: {
        ...masks.boneMask,
        getRig: () => preview?.getInstance()?.rig ?? null,
        getRoles: () => (state.modelId ? getModelRig(getData(), state.modelId)?.roles : undefined),
        getSelectedBone: () => ui?.skeleton.getSelected() ?? null,
        selectBone: (index) => selectBone(ui?.skeleton.getBones()[index] ?? null),
        notify: (message, isError) =>
          addDebugToast({ type: isError ? 'alert' : 'info', title: TITLE, message }),
      },
      ragdoll: {
        ...ragdollCtx,
        setShown: (isShown) => {
          isRagdollShown = isShown;
        },
      },
      item: {
        getData,
        getModelId: () => state.modelId,
        getSettings: () => state.socketItem,
        setSettings: (changes, last) => {
          Object.assign(state.socketItem, changes);
          if (last) persist();
          void showSocketItemAsync();
        },
        isLoading: () => isItemLoading,
      },
    },
    clip: getClipTabCtx({
      getUI: () => ui,
      getClip: () => playingClip && findClip(playingClip),
      isCrossfading: () => crossfade !== null,
      getRig: () => preview?.getInstance()?.rig ?? null,
      getRoles: () => (state.modelId ? getModelRig(getData(), state.modelId)?.roles : undefined),
      notify: (message, isError) =>
        addDebugToast({ type: isError ? 'alert' : 'info', title: TITLE, message }),
      rebuild: () => ui?.drawer.rebuild(),
      getData,
      getDrafts: () => state.drafts,
      openInClipSetTab,
    }),
    clipSet: {
      getData,
      getDrafts: () => state.drafts,
      getModelId: () => state.modelId,
      getState: () => state.clipSetTab,
      persist,
      getFollowedSetId: () => ui?.metadata.getSetId() ?? sandbox.getSetup()?.clipSets[0] ?? null,
      getClipGroups: () => (state.modelId ? getClipGroups(getData(), state.modelId) : []),
      getShownClip: () => (playingClip && findClip(playingClip)) ?? null,
      create: newDialogs.clipSet,
      notify: (message, isError) =>
        addDebugToast({ type: isError ? 'alert' : 'info', title: TITLE, message }),
      refresh: () => ui?.drawer.refresh(),
    },
    graphData: graphDataCtx,
    graph: {
      sandbox,
      getData,
      create: { graph: newDialogs.graph, clipSet: newDialogs.clipSet },
      setOn: setSandboxOn,
      setSetup: (changes) => {
        sandbox.setSetup(changes);
        persist();
        // Another graph may have no mask of that name
        masks.refresh();
        if (sandbox.isActive()) void startSandbox();
        ui?.drawer.refresh();
      },
      body: {
        getControls: () => state.sandbox.body,
        setControls: setBodyControls,
        getBody: sandbox.getBody,
        getMotion: sandbox.getMotion,
        restart: () => void startSandbox(),
      },
      state: {
        getGraphDef: sandbox.getGraphDef,
        getInstance: getGraphInstance,
        createRecorder: events.createRecorder,
        facts: {
          getValues: sandbox.getFacts,
          setValues: (changes, last) => {
            sandbox.setFacts(changes);
            if (last) persist();
          },
          setTrigger: sandbox.setTrigger,
          reset: () => {
            sandbox.setFacts(null);
            persist();
            ui?.drawer.refresh();
          },
          isRunning: sandbox.isRunning,
        },
        masks: { ...masks.graphTab, canDraw: canDrawSkeleton },
        targets: { ik: ikControls, isRunning: sandbox.isRunning },
        modifierDraw: ikControls.modifierDraw,
        solo: {
          solo: sandbox.solo,
          pick: (key) => {
            sandbox.solo.pick(key);
            if (sandbox.solo.isAlone() && sandbox.isActive()) void startSandbox();
            ui?.drawer.refresh();
          },
          setAlone: (isAlone) => {
            sandbox.solo.setAlone(isAlone);
            // Alone it's the graph's part: the sandbox goes on with it
            if (sandbox.isActive()) void startSandbox();
            else if (isAlone) setSandboxOn(true);
            ui?.drawer.refresh();
          },
          getClipName: sandbox.getClipName,
        },
      },
    },
    getGroups: () => (state.modelId ? getClipGroups(getData(), state.modelId) : []),
    // None while a graph runs: a click on the clip shown before it shows it again
    getClipKey: () => (state.clip && !sandbox.isActive() ? getClipKey(state.clip) : null),
    playClip: (clip) => void playEditorClip(clip),
    getCrossfade: getCrossfadeDraft,
    setCrossfade,
    getCrossfadeOptions: () =>
      getClipGroups(getData(), state.modelId ?? '').flatMap(({ clips }) =>
        clips
          .filter(({ key }) => !playingClip || key !== getClipKey(playingClip))
          .map(({ key, name }) => ({ label: name, value: key }))
      ),
    setCrossfadeClip: (key) => {
      const groups = getClipGroups(getData(), state.modelId ?? '');
      const clip = groups.flatMap(({ clips }) => clips).find((one) => one.key === key);
      if (clip) setCrossfade({ clip: { importId: clip.importId, name: clip.name } }, true);
    },
    getStatus,
    getFilter: () => state.clipFilter,
    setFilter: (query) => {
      state.clipFilter = query;
      persist();
    },
    getMaterialOptions: () => getMaterialOptions(getData(), state.modelId ?? ''),
    getMaterial: () => state.materials[state.modelId ?? ''] ?? CHARACTER_MATERIAL,
    setMaterial: setModelMaterial,
    getRootMotion: () => state.rootMotion,
    setRootMotion: (settings) => {
      state.rootMotion = settings;
      persist();
      if (!ui) return;
      ui.rootMotion.setSettings(settings);
      ui.metadata.setCurvesShown(settings.hasCurves);
    },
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
  // First, so the drawers are over the joints' names
  const skeleton = createEditorSkeleton({
    group: ensureStage().overlay,
    hud,
    canvas: getCanvasElem(),
    getCamera: () => getViewCam()?.camera ?? null,
    settings: state.skeleton,
    onPick: selectBone,
    getRagdoll: () => (isRagdollShown ? getRagdollDraw(ragdollCtx) : null),
  });
  const stage = ensureStage();
  const rootMotion = createEditorRootMotion({
    mover: stage.mover,
    guides: stage.guides,
    getViewCam,
    settings: state.rootMotion,
  });
  const bar = createTransportBar({
    transport,
    onSettingsChange: persistTransport,
    onTravelChange: setTravelling,
    onTravelReset: rootMotion.reset,
    onClipSetChange: setClipSet,
    getClipSetLabel: (setId) =>
      (playingClip && hasClipDraft(setId, playingClip)) || hasAssetDraft('clipSets', setId)
        ? `${setId} (edited)`
        : setId,
    onLanesChange: (items, change) => {
      const error = ui?.edits.onLanesChange(items, change);
      if (error) addDebugToast({ type: 'alert', title: TITLE, message: error });
    },
    onSelectionChange: () => ui?.drawer.refresh(),
    onGraphStep: sandbox.step,
  });
  const metadata = createEditorMetadata(bar, state.rootMotion.hasCurves);
  const edits = createMetadataEdits(metadata, bar);
  const selector = createEditorSelector({
    parent: hud,
    top: bar.cmp,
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
  const ik = createEditorIk({
    group: stage.overlay,
    canvas: getCanvasElem(),
    getCamera: () => getViewCam()?.camera ?? null,
    getInstance: getGraphInstance,
    getGraphId: () => sandbox.getSetup()?.graph ?? null,
    getTargets: () => state.sandbox.targets,
    getSockets: () => getModelSockets(getData(), state.modelId),
    onChange: (last) => {
      if (last) persist();
      ui?.drawer.refresh();
    },
  });
  return { selector, drawer, bar, skeleton, rootMotion, metadata, edits, ik };
};

/** The preview of this visit, null outside the view (the checks'). */
export const _getAnimationEditorPreview = () => preview;

/** What the test bridge marks and opens. */
export const _getAnimationEditorTestInfo = () => ({
  isActive: getActiveViewId() === ANIMATION_EDITOR_VIEW_ID,
  selectorElement: ui?.selector.elem ?? null,
  drawerElement: ui?.drawer.cmp.elem ?? null,
  mountedId: ui?.drawer.getMountedId() ?? null,
  tabIds: getDrawerTabs().map((def) => def.id),
  modelId: state.modelId,
});

// p387 (Before Phase 1)
/** Opens the editor drawer on a tab (the view entered): the test bridge's. False without it. */
export const _openAnimationEditorTab = (id: string) => ui?.drawer.openTab(id) ?? false;

// p387: `time`
/**
 * Shows a model (the one kept without `model`) and plays a clip by its name, the view entered: the
 * test bridge's. With `time` the clip is held there, the transport paused.
 * @returns null once they're on the stage, else why not
 */
export const _openInAnimationEditorAsync = async (opts: {
  model?: string;
  clip?: string;
  time?: number;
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
  if (clip && !(await playEditorClip(clip, opts.time))) {
    return `the clip "${clip.name}" doesn't play`;
  }
  if (opts.time !== undefined) {
    // Again after the pause: a frame may have played since the clip showed
    transport.pause();
    transport.seek(opts.time);
    refreshUI();
  }
  return null;
};

/** Enters the view on the model, clip and sandbox picked, or shows them in it
 * @returns whether the model is on the stage with them */
const openPickedAsync = async (id: string) => {
  persist();
  // The tabs are the model's
  ui?.drawer.rebuild();
  if (getActiveViewId() === ANIMATION_EDITOR_VIEW_ID) return showEditorModel(id);
  return (await setActiveView(ANIMATION_EDITOR_VIEW_ID)) && Boolean(await entering);
};

// p383 Phase 5 (section 6)
/** Opens the view with the sandbox on an instance's graph, sets and Facts, held at its moment */
const openInstanceGraphAsync = async (
  id: string,
  clip: EditorClipRef | null,
  { setup, missingSets, moment }: InstanceGraph
): Promise<string | null> => {
  state.modelId = id;
  if (clip) state.clip = clip;
  state.sandbox.isOn = true;
  sandbox.solo.setAlone(false);
  sandbox.setSetup(setup);
  sandbox.setFacts(null);
  sandbox.setFacts(getMomentFacts(moment));
  const body = sandbox.getBody();
  if (body) Object.assign(state.sandbox.body, getMomentControls(moment, body.config));
  sandbox.setStartMoment(moment);
  // Before it starts: a frame played would go on from the moment
  transport.pause();
  let isShown: boolean;
  try {
    isShown = await openPickedAsync(id);
  } finally {
    sandbox.setStartMoment(null);
  }
  refreshUI();
  if (!isShown)
    return `"${getModelName(id)}" wasn't shown: ${failures.get(id) ?? 'another one was picked'}`;
  const problem = sandbox.getProblem();
  if (problem) return `${setup.graph} doesn't run: ${problem}`;
  return missingSets.length
    ? `Without its clip sets made in code: ${missingSets.join(', ')}`
    : null;
};

// p383 V4
/**
 * Opens the view on a model with a clip held at a time, or running an instance's graph held at its
 * moment (the clip then shows once the graph is turned off): the entity windows' link from an
 * animated instance. Outside the view they're picked before its enter, so the enter loads them.
 * @returns null once they're on the stage, else why not (a clip not found: the model without it)
 */
export const _openInstanceInAnimationEditorAsync = async (opts: {
  model: string;
  clip: EditorClipRef | null;
  time: number;
  graph: InstanceGraph | null;
}): Promise<string | null> => {
  const { model: id, time, graph } = opts;
  if (!getModelData(id)) return `"${id}" isn't a model of the project's data`;
  const found = opts.clip && findMatchingClip(getClipGroups(getData(), id), opts.clip);
  const clip = found && { importId: found.importId, name: found.name };
  if (graph) return openInstanceGraphAsync(id, clip, graph);
  let isShown: boolean;
  if (getActiveViewId() === ANIMATION_EDITOR_VIEW_ID) {
    isShown = await showEditorModel(id);
    if (isShown && clip) isShown = await playEditorClip(clip, time);
  } else {
    if (state.modelId !== id) ui?.drawer.rebuild();
    state.sandbox.isOn = false;
    state.modelId = id;
    if (clip) {
      state.clip = clip;
      // The enter's load plays it from there (`showEditorModel`)
      keptTime = { name: clip.name, time };
    }
    persist();
    if (!(await setActiveView(ANIMATION_EDITOR_VIEW_ID))) return 'the view did not open';
    isShown = Boolean(await entering) && (!clip || playingClip?.name === clip.name);
  }
  if (!isShown)
    return `"${getModelName(id)}" wasn't shown: ${failures.get(id) ?? 'another one was picked'}`;
  // The instance's moment, held
  transport.pause();
  refreshUI();
  return opts.clip && !clip ? `"${opts.clip.name}" isn't one of its clips here` : null;
};

/** Makes the preview and shows the model and clip kept */
const startPreview = () => {
  preview = createAnimationPreview({
    viewId: ANIMATION_EDITOR_VIEW_ID,
    parent: ensureStage().mover,
    itemParent: ensureStage().items,
    getImportParams: (importId) => getData().importedAssets?.[importId],
    sink: events.sink,
  });
  playingClip = crossfade = null;
  const modelId = state.modelId ?? getDefaultModel(getAnimationModels(getData()))?.id;
  // Not awaited: the view shows the stage while the model loads
  entering = modelId ? showEditorModel(modelId) : null;
};

const onKeyDown = (e: KeyboardEvent) => {
  const isPlain = !e.defaultPrevented && !e.ctrlKey && !e.metaKey && !e.altKey;
  if (isPlain && sandbox.getMotion() && isViewKey(e) && bodyKeys.press(e)) e.preventDefault();
  else ui?.bar.handleKey(e);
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
  window.addEventListener('keydown', onKeyDown);
  // Wherever the focus went meanwhile: a key let go is let go
  window.addEventListener('keyup', bodyKeys.release);
  window.addEventListener('blur', bodyKeys.clear);
  ui.skeleton.setActive(true);
  ui.ik.setActive(true);
  startPreview();
};

const onExit = () => {
  getViewCam()?.onExit();
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('keyup', bodyKeys.release);
  window.removeEventListener('blur', bodyKeys.clear);
  bodyKeys.clear();
  closeEditorGraphTable();
  // Where the clip is, for the next visit
  keepClipTime();
  preview?.dispose();
  preview = null;
  showSkeleton();
  ui?.skeleton.setActive(false);
  ui?.ik.setActive(false);
  // The stage as it was, for the next visit and the thumbnails
  ui?.rootMotion.setClip(null, null);
  ui?.rootMotion.follow();
  modelToken++;
  loadingModelId = loadingClip = playingClip = crossfade = null;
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

/** The Graph data tab's context, its Transition table window's too */
const graphDataCtx: AnimationEditorGraphDataCtx = {
  getData,
  getState: () => state.graphDataTab,
  persist,
  getFollowedGraphId: () => sandbox.getSetup()?.graph ?? null,
  notify: (message, isError) =>
    addDebugToast({ type: isError ? 'alert' : 'info', title: TITLE, message }),
  // Its graph or mask picked: the Skeleton tab's mask may be another
  refresh: () => {
    masks.refresh();
    ui?.drawer.refresh();
  },
  rebuild: () => {
    masks.refresh();
    ui?.drawer.rebuild();
  },
  showTableRow: showEditorGraphTableRow,
};

/** Registers the animation editor's view (once). */
export const _registerAnimationEditorView = () => {
  state = readState();
  // First: the metadata drafts are pruned against the sets as drafted
  registerAssetEdits({
    getDrafts: () => state.assetDrafts,
    persist,
    getFileData,
    onChange: (type, id) => {
      // A set's slots and clips too: in place on a running graph, else on the clip shown
      if (type === 'clipSets' && sandbox.isActive()) sandbox.refreshDrafts(id);
      else if (type === 'clipSets') refreshClipMetadata();
      if (type === 'rigs') onRigChange();
      else if (type === 'animGraphs') {
        masks.refresh();
        // At the moment it's at
        if (sandbox.isActive()) sandbox.refreshGraph();
      }
      ui?.bar.refreshClipSets();
      ui?.drawer.refresh();
    },
  });
  registerClipDraftEdits({
    getDrafts: () => state.drafts,
    persist,
    getClipSets: () => getData().clipSets,
    onChange: (setId, clip, isUndo) => void onDraftChange(setId, clip, isUndo),
  });
  registerAnimationSaveSources({
    getDrafts: () => state.drafts,
    getAssetDrafts: () => state.assetDrafts,
    persist,
    getFileData,
  });
  setTurntable(state.turntable);
  registerEditorGraphTable({
    graphData: graphDataCtx,
    getInstance: getGraphInstance,
    describeNotLive,
  });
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
        keepClipTime();
        preview.dispose();
        startPreview();
        showSkeleton();
      }
      // Posed while the view is paused too (F7): the clip stands still, and a scrub still shows
      const step = isViewPlaying(ANIMATION_EDITOR_VIEW_ID) ? delta : 0;
      if (playingClip) {
        const before = transport.getTime();
        // Its own playing only: a seek or a scrub flashes nothing (the clip's ONCE end included)
        const isPlaying = step > 0 && transport.isPlaying();
        transport.advance(step);
        const time = transport.getTime();
        const loops = transport.takeLoops();
        const range = transport.readRange();
        ui?.rootMotion.update(time, loops, range);
        if (isPlaying) ui?.metadata.flashPassed(before, time, loops, range);
        if (crossfade) {
          readCrossfade(crossfade.timing, crossfade.lengths, time, blend);
          preview?.setBlend(
            blend[CROSSFADE.FIRST_TIME],
            blend[CROSSFADE.SECOND_TIME],
            blend[CROSSFADE.SECOND_WEIGHT]
          );
        } else preview?.setTime(time);
      }
      if (sandbox.isRunning()) {
        sandbox.update(transport.isPlaying() ? step * transport.getSettings().speed : 0);
      } else preview?.update(step);
      ui?.skeleton.update();
      ui?.ik.update();
      ui?.bar.update();
    },
    toggleDrawer: () => ui?.drawer.toggle(),
    update: (delta) => {
      // A body's way is the stage's: it turns under a clip and an AnimState alone only
      if (!sandbox.getMotion()) turnTurntable(delta);
      ui?.rootMotion.follow();
    },
    debugKeys: [...createEditorViewDebugKeys(TITLE), ...TRANSPORT_KEY_HINTS, ...BODY_KEY_HINTS],
  });
};
