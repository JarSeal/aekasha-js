// p383 Phase 1
/**
 * The animation editor's LocalStorage, `AEK_debugAnimEditor`: the model and clip shown, the
 * selector's and the drawer's state, and the preview's settings. The camera's pose per model is the
 * view camera's own (`AEK_debugViewCams`). Every value is checked as it's read.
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
import { DEFAULT_TURNTABLE, type TurntableSettings } from './_dbg__AnimationEditorStage';

export const ANIMATION_EDITOR_LS_KEY = 'AEK_debugAnimEditor';

/** The structure of 'AEK_debugAnimEditor' in LocalStorage. */
export type AnimationEditorState = {
  modelId: string | null;
  clip: EditorClipRef | null;
  /** The Clips tab's search */
  clipFilter: string;
  turntable: TurntableSettings;
  /** A model's material by its id, when it isn't its default one */
  materials: Record<string, string>;
  selector: Partial<EditorSelectorState>;
  drawer: Partial<EditorDrawerState>;
};

const parseClip = (value: unknown): EditorClipRef | null => {
  if (!isPlainObject(value)) return null;
  const importId = pickString(value.importId);
  const name = pickString(value.name);
  return importId && name ? { importId, name } : null;
};

export const readAnimationEditorState = (): AnimationEditorState => {
  const saved = readLSObject(ANIMATION_EDITOR_LS_KEY);
  const turntable = isPlainObject(saved.turntable) ? saved.turntable : {};
  const materials = isPlainObject(saved.materials) ? saved.materials : {};
  return {
    modelId: pickString(saved.modelId) ?? null,
    clip: parseClip(saved.clip),
    clipFilter: pickString(saved.clipFilter) ?? '',
    turntable: {
      isOn: pickBoolean(turntable.isOn) ?? DEFAULT_TURNTABLE.isOn,
      speed: pickNumber(turntable.speed) ?? DEFAULT_TURNTABLE.speed,
    },
    materials: Object.fromEntries(
      Object.entries(materials).filter((entry): entry is [string, string] =>
        Boolean(pickString(entry[1]))
      )
    ),
    selector: parseEditorSelectorState(saved.selector),
    drawer: parseEditorDrawerState(saved.drawer),
  };
};

export const writeAnimationEditorState = (state: AnimationEditorState) =>
  lsSetItem(ANIMATION_EDITOR_LS_KEY, state);
