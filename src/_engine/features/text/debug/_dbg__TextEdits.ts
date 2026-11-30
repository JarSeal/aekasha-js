// p392 D2, D7: what the text edit window changes and how it's kept. A field's value is the JSON
// form its scene text writes (a colour `#rrggbb`, `rotation` Euler radians, `maxWidth` and
// `lineHeight` null for none and the font's), so an edit goes as it is into `AEK_debugTexts`
// (`TextDebugStorage.ts`), the undo history and a save entry. A scene's JSON text's edits are kept
// per scene until saved; a text made in code is edited live only. The text's place is its entity's
// transform for a text entity (a JSON text's `position` and `rotation` are its entity's), else its
// own (relative to its attachment).
import * as THREE from 'three/webgpu';
import { lwarn } from '../../../utils/Logger';
import { lsRemoveItem, lsSetItem } from '../../../utils/LocalAndSessionStorage';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { getCurrentSceneId } from '../../../kernel/scene/Scene';
import { getDevScene } from '../../../debug/_dbg__SaveEntries';
import {
  _recordUndoRedoAction,
  _registerUndoRedoActionHandler,
} from '../../../debug/_dbg__UndoRedo';
import { updateDebuggerTab } from '../../../debug/DebuggerGUI';
import { updateDraggableWindowsOfKind } from '../../../ui/overlays/windows/DraggableWindow';
import type { TextObject } from '../TextObject';
import { getRegisteredText } from '../TextRegistry';
import type { TextEntityDef } from '../TextSchema';
import type { TextAlign, TextAnchor, TextBlend, TextOrientation, TextSizing } from '../TextTypes';
import {
  LS_TEXTS_KEY,
  readTextDebugData,
  type TextDebugEdits,
  type TextDebugLSData,
  type TextEditKey,
} from './TextDebugStorage';

/** The Text tab's id. */
export const TEXT_TAB_ID = 'textControls';
/** The text edit windows' kind. */
export const TEXT_EDIT_WINDOW_KIND = 'textEditWindow';
/** The undo entries' action type. */
export const TEXT_EDIT_ACTION = 'text.edit';

/** A position or an Euler in radians, as the JSON writes them. */
export type TextVec3 = { x: number; y: number; z: number };

/** An edit's undo entry: the scene and text, the field and its value before and after. */
export type TextEditPayload = {
  sceneId: string;
  textId: string;
  key: TextEditKey;
  prev: unknown;
  next: unknown;
};

const _euler = new THREE.Euler();
const _quaternion = new THREE.Quaternion();
const _color = new THREE.Color();

const isEqual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// `|| 0`: no -0 in a JSON value (an Euler's 0 from a quaternion)
const round = (value: number) => Math.round(value * 1e6) / 1e6 || 0;
const toVec3 = (v: THREE.Vector3Like): TextVec3 => ({
  x: round(v.x),
  y: round(v.y),
  z: round(v.z),
});

/** A text entity's entity (it IS the entity: its transform places it), else null. */
const getOwnEntity = (text: TextObject) =>
  text.entityBinding?.ownsEntity ? text.entityBinding : null;

/** A scene's JSON text as the development data has it (its latest save entry applied). */
export const getSceneJsonText = (sceneId: string, textId: string): TextEntityDef | undefined => {
  const texts = getDevScene(sceneId)?.texts;
  return Array.isArray(texts)
    ? (texts as TextEntityDef[]).find((def) => def.id === textId)
    : undefined;
};

/** Whether the text is one of the current scene's JSON texts (its edits are kept and saved). */
export const isCurrentSceneJsonText = (text: TextObject) => {
  const sceneId = getCurrentSceneId();
  return Boolean(sceneId && getSceneJsonText(sceneId, text.id) && getOwnEntity(text));
};

/** The text's position, relative to what places it (its entity's parent, or its attachment). */
const readPosition = (text: TextObject): TextVec3 => {
  const own = getOwnEntity(text);
  const transform = own && own.world.getComponent(own.entityId, ComponentType.TRANSFORM);
  return toVec3(transform ? transform.position : text.position);
};

/** The text's rotation as an Euler in radians (XYZ). */
const readRotation = (text: TextObject): TextVec3 => {
  const own = getOwnEntity(text);
  const transform = own && own.world.getComponent(own.entityId, ComponentType.TRANSFORM);
  _euler.setFromQuaternion(transform ? transform.quaternion : text.quaternion);
  return toVec3(_euler);
};

/** A field's value as the text has it now, in its JSON form. */
export const readTextValue = (text: TextObject, key: TextEditKey): unknown => {
  switch (key) {
    case 'font':
      return text.font.id;
    case 'color':
      return `#${text.color.getHexString()}`;
    case 'maxWidth':
      return Number.isFinite(text.maxWidth) ? text.maxWidth : null;
    case 'lineHeight':
      return text.lineHeightOption ?? null;
    case 'position':
      return readPosition(text);
    case 'rotation':
      return readRotation(text);
    default:
      return text[key];
  }
};

/** Writes a field's JSON-form value to the text (its entity's transform for its place). */
export const applyTextValue = (text: TextObject, key: TextEditKey, value: unknown) => {
  const own = getOwnEntity(text);
  switch (key) {
    case 'text':
      return text.setText(value as string);
    case 'font':
      return text.setFont(value as string);
    case 'size':
      return text.setSize(value as number);
    case 'sizing':
      return text.setSizing(value as TextSizing);
    case 'orientation':
      return text.setOrientation(value as TextOrientation);
    case 'color':
      return text.setColor(_color.set(value as string));
    case 'opacity':
      return text.setOpacity(value as number);
    case 'align':
      return text.setAlign(value as TextAlign);
    case 'anchor':
      return text.setAnchor(value as TextAnchor);
    case 'maxWidth':
      return text.setMaxWidth(value === null ? Infinity : (value as number));
    case 'lineHeight':
      return text.setLineHeight(value === null ? undefined : (value as number));
    case 'letterSpacing':
      return text.setLetterSpacing(value as number);
    case 'depthTest':
      return text.setDepthTest(value as boolean);
    case 'renderOrder':
      return text.setRenderOrder(value as number);
    case 'blend':
      return text.setBlend(value as TextBlend);
    case 'visible':
      return text.setVisible(value as boolean);
    case 'position': {
      const pos = value as TextVec3;
      if (own) return own.world.setTransform(own.entityId, { pos });
      return text.setLocalTransform({ position: pos });
    }
    case 'rotation': {
      const rot = value as TextVec3;
      _quaternion.setFromEuler(_euler.set(rot.x, rot.y, rot.z));
      if (own) return own.world.setTransform(own.entityId, { rot: _quaternion });
      return text.setLocalTransform({ quaternion: _quaternion });
    }
  }
};

/** Writes `AEK_debugTexts`, removing it when it holds nothing */
const writeTextDebugData = (data: TextDebugLSData) => {
  if (Object.keys(data).length) lsSetItem(LS_TEXTS_KEY, data);
  else lsRemoveItem(LS_TEXTS_KEY);
};

/** Drops a scene's text's record when empty, and the scene's when that empties it */
const pruneEmpty = (data: TextDebugLSData, sceneId: string, textId: string) => {
  const scene = data[sceneId];
  if (scene?.[textId] && !Object.keys(scene[textId]).length) delete scene[textId];
  if (scene && !Object.keys(scene).length) delete data[sceneId];
};

/**
 * Keeps a scene's JSON text's edited field in `AEK_debugTexts`: its value, or nothing when it's
 * the scene's (its JSON with the latest save entry).
 */
export const keepTextEdit = (sceneId: string, textId: string, key: TextEditKey, value: unknown) => {
  const data = readTextDebugData();
  const edits: TextDebugEdits = (data[sceneId] ??= {})[textId] ?? {};
  const scene = getSceneJsonText(sceneId, textId);
  const sceneValue = scene ? getSceneTextValue(scene, key) : undefined;
  if (isEqual(value, sceneValue)) delete edits[key];
  else (edits as Record<string, unknown>)[key] = value;
  data[sceneId][textId] = edits;
  pruneEmpty(data, sceneId, textId);
  writeTextDebugData(data);
};

/** What a scene text's spawn gives a field it leaves out (`size` by its sizing: see below) */
const SCENE_TEXT_DEFAULTS: Partial<Record<TextEditKey, unknown>> = {
  text: '',
  sizing: 'WORLD',
  orientation: 'PLANE',
  color: '#ffffff',
  opacity: 1,
  align: 'CENTER',
  anchor: 'MIDDLE_CENTER',
  maxWidth: null,
  lineHeight: null,
  letterSpacing: 0,
  depthTest: true,
  renderOrder: 0,
  blend: 'AUTO',
  visible: true,
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0 },
};

/**
 * A scene JSON text's field as its spawn makes it, in the edit's form, so an edit back to it is no
 * change: the defaults filled in where the scene text leaves one out and the text's is fixed
 * (`rotation` from a `quaternion`, `size` by `sizing`; `lineHeight` null, the font's own).
 */
export const getSceneTextValue = (def: TextEntityDef, key: TextEditKey): unknown => {
  const value = def[key];
  if (key === 'rotation' && !value && def.quaternion) {
    _euler.setFromQuaternion(_quaternion.copy(def.quaternion as THREE.QuaternionLike));
    return toVec3(_euler);
  }
  if (key === 'color' && value !== undefined) {
    return `#${_color.set(value as THREE.ColorRepresentation).getHexString()}`;
  }
  if (value !== undefined) return value;
  if (key === 'size') return def.sizing === 'SCREEN' ? 16 : 1;
  return SCENE_TEXT_DEFAULTS[key];
};

/** Clears a scene's text's kept edits (the edit window's clear button; the save's `onSaved`). */
export const clearTextEdits = (sceneId: string, textId: string, keys?: readonly string[]) => {
  const data = readTextDebugData();
  const edits = data[sceneId]?.[textId];
  if (!edits) return;
  if (keys) for (const key of keys) delete edits[key as TextEditKey];
  else delete data[sceneId][textId];
  pruneEmpty(data, sceneId, textId);
  writeTextDebugData(data);
};

/** Refreshes the open text windows and the tab after an edit from elsewhere (undo, the list) */
export const refreshTextDebugViews = () => {
  updateDraggableWindowsOfKind(TEXT_EDIT_WINDOW_KIND);
  updateDebuggerTab(TEXT_TAB_ID);
};

/**
 * A finished edit (a field's gesture end): kept for a JSON text of the current scene, and
 * recorded for undo with the value before the gesture.
 */
export const finishTextEdit = (
  text: TextObject,
  key: TextEditKey,
  prev: unknown,
  next: unknown
) => {
  const sceneId = getCurrentSceneId();
  if (!sceneId || isEqual(prev, next)) return;
  if (isCurrentSceneJsonText(text)) keepTextEdit(sceneId, text.id, key, next);
  const payload: TextEditPayload = { sceneId, textId: text.id, key, prev, next };
  _recordUndoRedoAction(TEXT_EDIT_ACTION, `Text "${text.id}": ${key}`, payload);
};

/** An undo or redo: the value on the text, if it's there, kept as an edit would be */
const applyRecorded = (payload: TextEditPayload, value: unknown) => {
  const text = getRegisteredText(payload.textId);
  if (!text) {
    lwarn(`[Text] Can't undo or redo the edit of text "${payload.textId}": it's gone.`);
    return;
  }
  applyTextValue(text, payload.key, value);
  if (isCurrentSceneJsonText(text)) keepTextEdit(payload.sceneId, text.id, payload.key, value);
  refreshTextDebugViews();
};

/** Registers the edits' undo handler (the Text tab's creation). */
export const registerTextUndo = () =>
  _registerUndoRedoActionHandler<TextEditPayload>(TEXT_EDIT_ACTION, {
    undo: (payload) => applyRecorded(payload, payload.prev),
    redo: (payload) => applyRecorded(payload, payload.next),
  });
