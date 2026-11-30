// p392 D2: the scene texts' save source. A JSON text's edits (`AEK_debugTexts`) go into its scene
// JSON's own save entry, as an item of its `texts`, which the gather merges by id over the scene's
// list (as the spatial domains', `_dbg__SpatialGridSave.ts`). An item holds its id, its font (the
// schema requires one) and the fields that differ from the file's text. A text whose file writes a
// `quaternion` gets its edited rotation as a quaternion (an entry can't take the file's away, and
// the spawn reads it over `rotation`). A text the scene JSON doesn't list has nowhere to go.
import * as THREE from 'three/webgpu';
import { registerSaveSource, type SaveChange } from '../../../debug/SaveData';
import {
  findSceneFile,
  getLatestSaveEntry,
  toSaveEntryWrite,
} from '../../../debug/_dbg__SaveEntries';
import type { TextEntityDef } from '../TextSchema';
import type { TextDebugEdits, TextEditKey } from './TextDebugStorage';
import { readTextDebugData } from './TextDebugStorage';
import {
  clearTextEdits,
  getSceneJsonText,
  getSceneTextValue,
  refreshTextDebugViews,
  type TextVec3,
} from './_dbg__TextEdits';

/** The save source's id */
export const TEXT_SAVE_SOURCE_ID = 'texts';

type TextItem = { id: string; font: string } & Record<string, unknown>;

/** Each collected change's scene, text and saved keys, for `onSaved` */
const changeKeys = new WeakMap<SaveChange, { sceneId: string; textId: string; keys: string[] }>();

const isEqual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A scene's `texts` list (a scene JSON's or an entry's), [] without one */
const getTexts = (holder: unknown): TextItem[] => {
  const list = (holder as { texts?: unknown } | undefined)?.texts;
  return Array.isArray(list) ? (list as TextItem[]) : [];
};

/** The edited keys whose values differ from the scene's text (its latest entry applied) */
const getChangedKeys = (edits: TextDebugEdits, scene: TextEntityDef) =>
  (Object.keys(edits) as TextEditKey[]).filter(
    (key) => !isEqual(edits[key], getSceneTextValue(scene, key))
  );

/** An edited rotation as the file's text takes it: a quaternion where it writes one */
const toFileRotation = (item: Record<string, unknown>, fileItem: TextItem | undefined) => {
  const rotation = item.rotation as TextVec3 | undefined;
  if (!rotation || !fileItem?.quaternion) return;
  const q = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(rotation.x, rotation.y, rotation.z)
  );
  item.quaternion = { x: q.x, y: q.y, z: q.z, w: q.w };
  delete item.rotation;
};

/**
 * The text's entry item: the latest entry's item with the edits over it, without the values the
 * file's text has (its id and font kept); null when every value is the file's.
 */
const buildItem = (edits: TextDebugEdits, entryItem: TextItem | undefined, fileItem: TextItem) => {
  const item: Record<string, unknown> = { ...entryItem, ...edits };
  toFileRotation(item, fileItem);
  const kept = Object.entries(item).filter(
    ([key, value]) => key !== 'id' && key !== 'font' && !isEqual(value, fileItem[key])
  );
  const font = (item.font as string | undefined) ?? fileItem.font;
  if (!kept.length && font === fileItem.font) return null;
  return { id: fileItem.id, font, ...Object.fromEntries(kept) } as TextItem;
};

/**
 * The scene's latest entry with the text's item in its `texts`, in the list's place; the list's
 * other items as they are, an emptied list dropped.
 */
const buildEntry = (json: unknown, sceneId: string, textId: string, edits: TextDebugEdits) => {
  const fileItem = getTexts(json).find((text) => text.id === textId);
  if (!fileItem) return null;
  const entry = getLatestSaveEntry(json, sceneId) ?? {};
  const texts = getTexts(entry);
  const index = texts.findIndex((text) => text.id === textId);
  const item = buildItem(edits, texts[index], fileItem);
  const list = texts.filter((_, i) => i !== index);
  if (item) list.splice(index === -1 ? list.length : index, 0, item);
  if (list.length) entry.texts = list;
  else delete entry.texts;
  return toSaveEntryWrite(json, sceneId, entry);
};

/** Every kept edit that changes its scene's text */
export const collectTextChanges = (): SaveChange[] => {
  const changes: SaveChange[] = [];
  for (const [sceneId, texts] of Object.entries(readTextDebugData())) {
    for (const [textId, edits] of Object.entries(texts)) {
      const scene = getSceneJsonText(sceneId, textId);
      const summary = scene ? getChangedKeys(edits, scene) : Object.keys(edits);
      if (!summary.length) continue;
      const file = findSceneFile(sceneId);
      const unsaveable =
        'unsaveable' in file
          ? file.unsaveable
          : !scene
            ? "not in the scene JSON's texts"
            : undefined;
      const change: SaveChange = {
        id: `${sceneId}:${textId}`,
        label: `Text "${textId}"`,
        scope: 'SCENE',
        sceneId,
        path: 'path' in file && !unsaveable ? file.path : null,
        ...(unsaveable ? { unsaveable } : {}),
        summary: summary.map((key) => `texts.${textId}.${key}`),
        build: ({ json }) => buildEntry(json, sceneId, textId, edits),
      };
      changeKeys.set(change, { sceneId, textId, keys: Object.keys(edits) });
      changes.push(change);
    }
  }
  return changes;
};

/** Registers the scene texts' save source (the Text tab's creation). */
export const registerTextSaveSource = () =>
  registerSaveSource({
    id: TEXT_SAVE_SOURCE_ID,
    label: 'Texts',
    collect: collectTextChanges,
    onSaved: (changes) => {
      for (const change of changes) {
        const keys = changeKeys.get(change);
        if (keys) clearTextEdits(keys.sceneId, keys.textId, keys.keys);
      }
      refreshTextDebugViews();
    },
  });
