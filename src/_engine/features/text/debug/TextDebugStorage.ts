// p392 D2, D7: a scene's JSON texts' unsaved edits (the Text tab's edit window), kept in
// `AEK_debugTexts` per scene and text id until the Æ menu saves them into the scene's save entry.
// Not a `_dbg__` module: the scene texts' spawn (TextSceneSpawn.ts) reads it, behind
// `IS_DEBUG_ENV`, so a production build folds the call and drops the module (as lights'
// LightDebugStorage.ts). The writes are `_dbg__TextEdits.ts`'.
import { lsGetItem } from '../../../utils/LocalAndSessionStorage';
import type { TextEntityDef } from '../TextSchema';

/**
 * The localStorage key of the texts' edits.
 * @internal
 */
export const LS_TEXTS_KEY = 'AEK_debugTexts';

/**
 * The fields of a scene's text the edit window edits, in its order: each saved as the scene JSON
 * writes it (a colour `#rrggbb`, `rotation` Euler radians, `maxWidth` and `lineHeight` null for
 * none and the font's).
 * @internal
 */
export const TEXT_EDIT_KEYS = [
  'text',
  'font',
  'size',
  'sizing',
  'orientation',
  'color',
  'opacity',
  'align',
  'anchor',
  'maxWidth',
  'lineHeight',
  'letterSpacing',
  'depthTest',
  'renderOrder',
  'blend',
  'visible',
  'position',
  'rotation',
] as const;

/**
 * An edited field's key.
 * @internal
 */
export type TextEditKey = (typeof TEXT_EDIT_KEYS)[number];

/**
 * A text's edited fields, as its JSON entry writes them.
 * @internal
 */
export type TextDebugEdits = Partial<Pick<TextEntityDef, TextEditKey>>;

/**
 * `AEK_debugTexts`: per scene, each text's edits by its id.
 * @internal
 */
export type TextDebugLSData = { [sceneId: string]: { [textId: string]: TextDebugEdits } };

/**
 * Every scene's texts' edits.
 * @internal
 */
export const readTextDebugData = () => lsGetItem(LS_TEXTS_KEY, {}) as TextDebugLSData;

/**
 * A scene's text's edits, or undefined without any.
 * @internal
 */
export const readTextDebugEdits = (sceneId: string, textId: string): TextDebugEdits | undefined =>
  readTextDebugData()[sceneId]?.[textId];

/**
 * A scene's JSON text with its edits over it (an edited `rotation` replaces a `quaternion`): what
 * the scene texts' spawn makes in the debug env.
 * @internal
 */
export const applyTextDebugEdits = (sceneId: string, def: TextEntityDef): TextEntityDef => {
  const edits = readTextDebugEdits(sceneId, def.id);
  if (!edits) return def;
  const merged = { ...def, ...edits };
  if (edits.rotation) delete merged.quaternion;
  return merged;
};
