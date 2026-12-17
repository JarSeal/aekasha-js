// p383 Phase 1
/**
 * The animation editor's LocalStorage, `AEK_debugAnimEditor`: the model and clip shown, the
 * selector's and the drawer's state, and the preview's settings, a clip's own per model. The
 * camera's pose per model is the view camera's own (`AEK_debugViewCams`). Every value is checked as
 * it's read.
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
  /** The selected bone's name, kept over the models that have one of it */
  bone: string | null;
  /** A model's material by its id, when it isn't its default one */
  materials: Record<string, string>;
  /** The clips' preview settings by model, then by the clip's key */
  clips: Record<string, Record<string, ClipPreviewSettings>>;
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

const parseClipSettings = (value: unknown): ClipPreviewSettings => {
  const saved = isPlainObject(value) ? value : {};
  const mode = TRANSPORT_MODES.find((known) => known === saved.mode);
  const speed = pickNumber(saved.speed);
  const isReversed = pickBoolean(saved.isReversed);
  const range = parseRange(saved.range);
  const clipSet = pickString(saved.clipSet);
  return {
    ...(mode && { mode }),
    ...(speed !== undefined && { speed }),
    ...(isReversed !== undefined && { isReversed }),
    ...(range && { range }),
    ...(saved.isTravelling === true && { isTravelling: true }),
    ...(clipSet && { clipSet }),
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

/** Keeps how the transport plays a clip on a model, whether it travels and the clip set picked,
 * what differs from the defaults. */
export const keepTransportSettings = (
  { clips }: AnimationEditorState,
  modelId: string,
  key: string,
  transport: Transport,
  { isTravelling, clipSet }: Pick<ClipPreviewSettings, 'isTravelling' | 'clipSet'> = {}
) => {
  const { mode, speed, isReversed } = transport.getSettings();
  const range = transport.getRange();
  writeClipSettings(clips, modelId, key, {
    ...(mode !== DEFAULT_TRANSPORT.mode && { mode }),
    ...(speed !== DEFAULT_TRANSPORT.speed && { speed }),
    ...(isReversed !== DEFAULT_TRANSPORT.isReversed && { isReversed }),
    ...(range && { range }),
    ...(isTravelling && { isTravelling }),
    ...(clipSet && { clipSet }),
  });
};

export const readAnimationEditorState = (): AnimationEditorState => {
  const saved = readLSObject(ANIMATION_EDITOR_LS_KEY);
  const turntable = isPlainObject(saved.turntable) ? saved.turntable : {};
  const skeleton = isPlainObject(saved.skeleton) ? saved.skeleton : {};
  const rootMotion = isPlainObject(saved.rootMotion) ? saved.rootMotion : {};
  const materials = isPlainObject(saved.materials) ? saved.materials : {};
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
    bone: pickString(saved.bone) ?? null,
    materials: Object.fromEntries(
      Object.entries(materials).filter((entry): entry is [string, string] =>
        Boolean(pickString(entry[1]))
      )
    ),
    clips: parseClips(saved.clips),
    selector: parseEditorSelectorState(saved.selector),
    drawer: parseEditorDrawerState(saved.drawer),
  };
};

export const writeAnimationEditorState = (state: AnimationEditorState) =>
  lsSetItem(ANIMATION_EDITOR_LS_KEY, state);
