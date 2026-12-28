// p383 Phase 1
/**
 * The animation editor's LocalStorage, `AEK_debugAnimEditor`: the model and clip shown, the
 * selector's and the drawer's state, and the preview's settings, a clip's own per model. The
 * camera's pose per model is the view camera's own (`AEK_debugViewCams`); the clips' metadata edits
 * not yet saved are its `drafts` (`_dbg__ClipDraft.ts`), the rigs', clip sets' and graphs' its
 * `assetDrafts` (`_dbg__AssetDraft.ts`), the graph sandbox's picks its `sandbox`
 * (`_dbg__SandboxData.ts`). Every value is checked as it's read.
 */
import type { EditorDrawerState } from '../../../../debug/editors/_dbg__EditorDrawer';
import type { EditorSelectorState } from '../../../../debug/editors/_dbg__EditorSelector';
import {
  isPlainObject,
  parseEditorDrawerState,
  parseEditorSelectorState,
  pickBoolean,
  pickNumber,
  pickString,
  readLSObject,
} from '../../../../debug/editors/_dbg__EditorUIState';
import { lsSetItem } from '../../../../utils/LocalAndSessionStorage';
import type { EditorClipRef } from './_dbg__AnimationEditorAssets';
import type { TimelineRange } from '../../../../ui/data/timeline/TimelineTypes';
import {
  DEFAULT_TRANSPORT,
  type Transport,
  TRANSPORT_MODES,
  type TransportSettings,
} from './_dbg__Transport';
import { DEFAULT_SKELETON, type SkeletonSettings } from './_dbg__AnimationEditorSkeleton';
import { DEFAULT_TURNTABLE, type TurntableSettings } from './_dbg__AnimationEditorStage';
import { DEFAULT_ROOT_MOTION, type RootMotionSettings } from './_dbg__AnimationEditorRootMotion';
import { parseSocketItem, type SocketItemSettings } from './_dbg__AnimationEditorSocketItem';
import { type CrossfadeTiming, DEFAULT_CROSSFADE_DURATION } from './_dbg__Crossfade';
import { type ClipDrafts, parseClipDrafts } from './_dbg__ClipDraft';
import { type AssetDrafts, parseAssetDrafts } from './_dbg__AssetDraft';
import { parseFactValues } from './_dbg__SandboxFacts';
import { parseSetups, type SandboxState } from './_dbg__SandboxData';
import { parseSandboxTargets } from './_dbg__SandboxTargets';
import { parseBodyControls } from './_dbg__BodyControls';

export const ANIMATION_EDITOR_LS_KEY = 'AEK_debugAnimEditor';

// p383 V7
/** How a clip is previewed on a model, what differs from the defaults: never saved into a clip
 * set. */
export type ClipPreviewSettings = Partial<TransportSettings> & {
  /** The part of it that plays, when it isn't the whole clip */
  range?: TimelineRange;
  /** It travels by its root motion (else in place) */
  isTravelling?: true;
  /** The clip set whose metadata shows, when it isn't the default one */
  clipSet?: string;
  /** A crossfade from it to a second clip, once one was set up */
  crossfade?: SavedCrossfade;
};

/** A crossfade from a clip, as saved with the clip. */
export type SavedCrossfade = CrossfadeTiming & {
  /** It plays (else the clip alone) */
  isOn: boolean;
  /** The second clip, null before one is picked */
  clip: EditorClipRef | null;
  /** The part of its timeline that plays, when it isn't the whole */
  range?: TimelineRange;
};

/** A crossfade's settings before any is set up: off, the fade's start and from 0 (the editor fits
 * them to the clips) */
export const createSavedCrossfade = (): SavedCrossfade => ({
  isOn: false,
  clip: null,
  duration: DEFAULT_CROSSFADE_DURATION,
  start: 0,
  from: 0,
  isFirstLooping: true,
});

// p387 Phase 2 (section 3)
/** The Clip set tab's picks. */
export type ClipSetTabState = {
  /** The set it edits; null follows the clip shown's (the bar's), else the graph's first */
  setId: string | null;
  /** The slot selected in it */
  slot: string | null;
  /** Its slots' search */
  filter: string;
};

// p387 Phase 3 (section 2)
/** The Graph data tab's picks. */
export type GraphDataTabState = {
  /** The graph it edits; null follows the sandbox's */
  graphId: string | null;
  /** Each list's selected row by the list's id (a name, or an index as text) */
  selected: Record<string, string>;
  /** The Transition table window shows the Machine view (the node graph), not the table */
  isMachineView?: boolean;
};

/** The structure of 'AEK_debugAnimEditor' in LocalStorage. */
export type AnimationEditorState = {
  modelId: string | null;
  clip: EditorClipRef | null;
  /** The Clips tab's search */
  clipFilter: string;
  turntable: TurntableSettings;
  skeleton: SkeletonSettings;
  rootMotion: RootMotionSettings;
  /** What the model holds at a socket */
  socketItem: SocketItemSettings;
  /** The Clip set tab's set (null: the clip's, else the graph's first) and its selected slot, and
   * its slots' search */
  clipSetTab: ClipSetTabState;
  /** The Graph data tab's graph (null: the sandbox's) and its lists' selections */
  graphDataTab: GraphDataTabState;
  /** The selected bone's name, kept over the models that have one of it */
  bone: string | null;
  /** A model's material by its id, when it isn't its default one */
  materials: Record<string, string>;
  /** The clips' preview settings by model, then by the clip's key */
  clips: Record<string, Record<string, ClipPreviewSettings>>;
  /** The clips' metadata edits not yet saved, by clip set and clip (whatever model shows it) */
  drafts: ClipDrafts;
  /** The rigs', clip sets' and graphs' edits not yet saved: each a document draft, by type and id */
  assetDrafts: AssetDrafts;
  /** The graph sandbox: whether it runs, its speed, each model's graph and clip sets, what moves
   * its character, and the Facts set and the IK targets held by graph */
  sandbox: SandboxState;
  selector: Partial<EditorSelectorState>;
  drawer: Partial<EditorDrawerState>;
};

const parseClip = (value: unknown): EditorClipRef | null => {
  if (!isPlainObject(value)) return null;
  const importId = pickString(value.importId);
  const name = pickString(value.name);
  return importId && name ? { importId, name } : null;
};

const parseRange = (value: unknown): TimelineRange | undefined => {
  if (!isPlainObject(value)) return undefined;
  const start = pickNumber(value.start);
  const end = pickNumber(value.end);
  return start !== undefined && end !== undefined && start < end ? { start, end } : undefined;
};

const parseCrossfade = (value: unknown): SavedCrossfade | undefined => {
  if (!isPlainObject(value)) return undefined;
  const defaults = createSavedCrossfade();
  const pickTime = (key: string) => {
    const time = pickNumber(value[key]);
    return time !== undefined && time >= 0 ? time : undefined;
  };
  const range = parseRange(value.range);
  return {
    isOn: pickBoolean(value.isOn) ?? defaults.isOn,
    clip: parseClip(value.clip),
    duration: pickTime('duration') ?? defaults.duration,
    start: pickTime('start') ?? defaults.start,
    from: pickTime('from') ?? defaults.from,
    isFirstLooping: pickBoolean(value.isFirstLooping) ?? defaults.isFirstLooping,
    ...(range && { range }),
  };
};

const parseClipSettings = (value: unknown): ClipPreviewSettings => {
  const saved = isPlainObject(value) ? value : {};
  const mode = TRANSPORT_MODES.find((known) => known === saved.mode);
  const speed = pickNumber(saved.speed);
  const isReversed = pickBoolean(saved.isReversed);
  const range = parseRange(saved.range);
  const clipSet = pickString(saved.clipSet);
  const crossfade = parseCrossfade(saved.crossfade);
  return {
    ...(mode && { mode }),
    ...(speed !== undefined && { speed }),
    ...(isReversed !== undefined && { isReversed }),
    ...(range && { range }),
    ...(saved.isTravelling === true && { isTravelling: true }),
    ...(clipSet && { clipSet }),
    ...(crossfade && { crossfade }),
  };
};

const parseClips = (value: unknown) => {
  const clips: AnimationEditorState['clips'] = {};
  for (const [modelId, byClip] of Object.entries(isPlainObject(value) ? value : {})) {
    for (const [key, saved] of Object.entries(isPlainObject(byClip) ? byClip : {})) {
      writeClipSettings(clips, modelId, key, parseClipSettings(saved));
    }
  }
  return clips;
};

/** Keeps a clip's preview settings on a model, or none. */
const writeClipSettings = (
  clips: AnimationEditorState['clips'],
  modelId: string,
  key: string,
  settings: ClipPreviewSettings
) => {
  if (Object.keys(settings).length) {
    (clips[modelId] ??= {})[key] = settings;
    return;
  }
  delete clips[modelId]?.[key];
  if (clips[modelId] && !Object.keys(clips[modelId]).length) delete clips[modelId];
};

/** What `keepTransportSettings` keeps besides the transport's settings. */
export type KeptClipSettings = Pick<
  ClipPreviewSettings,
  'isTravelling' | 'clipSet' | 'crossfade'
> & {
  /** The transport plays the crossfade's timeline: its loop range is the crossfade's, and the
   * clip's own stays as saved */
  isCrossfading?: boolean;
};

/** Keeps how the transport plays a clip on a model, whether it travels, the clip set picked and its
 * crossfade, what differs from the defaults. */
export const keepTransportSettings = (
  { clips }: AnimationEditorState,
  modelId: string,
  key: string,
  transport: Transport,
  { isTravelling, clipSet, crossfade, isCrossfading = false }: KeptClipSettings = {}
) => {
  const { mode, speed, isReversed } = transport.getSettings();
  const range = transport.getRange();
  const ownRange = isCrossfading ? clips[modelId]?.[key]?.range : range;
  let kept = crossfade;
  if (crossfade && isCrossfading) {
    const { range: _old, ...rest } = crossfade;
    kept = { ...rest, ...(range && { range }) };
  }
  writeClipSettings(clips, modelId, key, {
    ...(mode !== DEFAULT_TRANSPORT.mode && { mode }),
    ...(speed !== DEFAULT_TRANSPORT.speed && { speed }),
    ...(isReversed !== DEFAULT_TRANSPORT.isReversed && { isReversed }),
    ...(ownRange && { range: ownRange }),
    ...(isTravelling && { isTravelling }),
    ...(clipSet && { clipSet }),
    ...(kept && { crossfade: kept }),
  });
};

export const readAnimationEditorState = (): AnimationEditorState => {
  const saved = readLSObject(ANIMATION_EDITOR_LS_KEY);
  const turntable = isPlainObject(saved.turntable) ? saved.turntable : {};
  const skeleton = isPlainObject(saved.skeleton) ? saved.skeleton : {};
  const rootMotion = isPlainObject(saved.rootMotion) ? saved.rootMotion : {};
  const materials = isPlainObject(saved.materials) ? saved.materials : {};
  const sandbox = isPlainObject(saved.sandbox) ? saved.sandbox : {};
  const clipSetTab = isPlainObject(saved.clipSetTab) ? saved.clipSetTab : {};
  const graphDataTab = isPlainObject(saved.graphDataTab) ? saved.graphDataTab : {};
  const graphSelected = isPlainObject(graphDataTab.selected) ? graphDataTab.selected : {};
  return {
    modelId: pickString(saved.modelId) ?? null,
    clip: parseClip(saved.clip),
    clipFilter: pickString(saved.clipFilter) ?? '',
    turntable: {
      isOn: pickBoolean(turntable.isOn) ?? DEFAULT_TURNTABLE.isOn,
      speed: pickNumber(turntable.speed) ?? DEFAULT_TURNTABLE.speed,
    },
    skeleton: {
      isShown: pickBoolean(skeleton.isShown) ?? DEFAULT_SKELETON.isShown,
      isOnTop: pickBoolean(skeleton.isOnTop) ?? DEFAULT_SKELETON.isOnTop,
      hasSockets: pickBoolean(skeleton.hasSockets) ?? DEFAULT_SKELETON.hasSockets,
      tickLength: pickNumber(skeleton.tickLength) ?? DEFAULT_SKELETON.tickLength,
    },
    rootMotion: {
      isFollowing: pickBoolean(rootMotion.isFollowing) ?? DEFAULT_ROOT_MOTION.isFollowing,
      hasPath: pickBoolean(rootMotion.hasPath) ?? DEFAULT_ROOT_MOTION.hasPath,
      hasCurves: pickBoolean(rootMotion.hasCurves) ?? DEFAULT_ROOT_MOTION.hasCurves,
    },
    socketItem: parseSocketItem(saved.socketItem),
    clipSetTab: {
      setId: pickString(clipSetTab.setId) || null,
      slot: pickString(clipSetTab.slot) || null,
      filter: pickString(clipSetTab.filter) ?? '',
    },
    graphDataTab: {
      graphId: pickString(graphDataTab.graphId) || null,
      selected: Object.fromEntries(
        Object.entries(graphSelected).filter((entry): entry is [string, string] =>
          Boolean(pickString(entry[1]))
        )
      ),
      ...(pickBoolean(graphDataTab.isMachineView) && { isMachineView: true }),
    },
    bone: pickString(saved.bone) ?? null,
    materials: Object.fromEntries(
      Object.entries(materials).filter((entry): entry is [string, string] =>
        Boolean(pickString(entry[1]))
      )
    ),
    clips: parseClips(saved.clips),
    drafts: parseClipDrafts(saved.drafts),
    assetDrafts: parseAssetDrafts(saved.assetDrafts),
    sandbox: {
      isOn: pickBoolean(sandbox.isOn) ?? false,
      speed: pickNumber(sandbox.speed) ?? DEFAULT_TRANSPORT.speed,
      models: parseSetups(sandbox.models),
      body: parseBodyControls(sandbox.body),
      facts: parseFactValues(sandbox.facts),
      targets: parseSandboxTargets(sandbox.targets),
    },
    selector: parseEditorSelectorState(saved.selector),
    drawer: parseEditorDrawerState(saved.drawer),
  };
};

export const writeAnimationEditorState = (state: AnimationEditorState) =>
  lsSetItem(ANIMATION_EDITOR_LS_KEY, state);
