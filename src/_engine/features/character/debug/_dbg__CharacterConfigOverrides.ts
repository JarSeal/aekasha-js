import { IS_DEBUG_ENV } from '../../../kernel/config/Config';
import { lsGetItem, lsRemoveItem, lsSetItem } from '../../../utils/LocalAndSessionStorage';
import { llog, lwarn } from '../../../utils/Logger';
import { getCurrentSceneId } from '../../../kernel/scene/Scene';
import { getNextSceneId, isCurrentlyLoading } from '../../../kernel/scene/SceneLoader';
import type { CharacterObject } from '../CharacterTypes';

// p610
/**
 * Tuned character configuration (the Character state window's edits), saved per scene and
 * character id so it survives a reload: only the values that differ from the character's
 * creation-time ones (the controller's `config.initial`). Applied when the character is created,
 * debug env only. Copy changes is still the way to make the tuning permanent.
 *
 * The saved keys keep the flat data's underscore (`_maxVelocity`), the format from before the
 * controllers' `config` objects, so tuning saved earlier still applies: the functions here
 * take and give the configuration's own keys (`maxVelocity`) and map them.
 */

export const CHAR_CONFIG_LS_KEY = 'AEK_debugCharConfig';

export type SavedConfigValue = number | boolean;
type SavedCharacterConfig = Record<string, SavedConfigValue>;
type SavedConfigs = { [sceneId: string]: { [charId: string]: SavedCharacterConfig } };

/** Equal, or numbers equal but for float noise (eg. a value typed in degrees, which comes back a
 * rounding step off the code's `Math.PI / 4`). */
export const isSameConfigValue = (a: unknown, b: unknown) =>
  a === b ||
  (typeof a === 'number' &&
    typeof b === 'number' &&
    Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b)));

/** A configuration key as saved. */
const toSavedKey = (key: string) => `_${key}`;
/** Configuration keys since renamed → their new key: a value saved under the old one applies to
 * the new (`_applySavedCharacterConfig` moves it there). */
const RENAMED_CONFIG_KEYS = new Map<string, string>([['inTheAirDiminisher', 'airControl']]);

/** A saved key as a configuration key (a renamed key's new name), or null when it isn't one (no
 * single underscore). */
const fromSavedKey = (savedKey: string) => {
  if (!savedKey.startsWith('_') || savedKey.startsWith('__')) return null;
  const key = savedKey.slice(1);
  return RENAMED_CONFIG_KEYS.get(key) ?? key;
};

const isObject = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readSavedConfigs = (): SavedConfigs => {
  let saved: unknown = null;
  try {
    saved = lsGetItem(CHAR_CONFIG_LS_KEY, {});
  } catch {
    saved = null;
  }
  return isObject(saved) ? (saved as SavedConfigs) : {};
};

/** Writes the saved configs back, without the empty objects (none left: the key is removed). */
const writeSavedConfigs = (all: SavedConfigs) => {
  for (const sceneId of Object.keys(all)) {
    const scene = all[sceneId];
    if (!isObject(scene)) {
      delete all[sceneId];
      continue;
    }
    for (const charId of Object.keys(scene)) {
      if (!isObject(scene[charId]) || !Object.keys(scene[charId]).length) delete scene[charId];
    }
    if (!Object.keys(scene).length) delete all[sceneId];
  }
  if (Object.keys(all).length) lsSetItem(CHAR_CONFIG_LS_KEY, all);
  else lsRemoveItem(CHAR_CONFIG_LS_KEY);
};

/** The scene a character being created belongs to: the loading scene, else the current one. */
const getCreationSceneId = () => (isCurrentlyLoading() ? getNextSceneId() : getCurrentSceneId());

/** The scene each character was created in (set when its saved values are applied), so its edits
 * are saved there even while another scene loads. */
const characterSceneIds = new WeakMap<CharacterObject, string>();

const getCharacterSceneId = (character: CharacterObject) =>
  characterSceneIds.get(character) ?? getCurrentSceneId();

/** A character's saved overrides by configuration key (a renamed key's value only when its new
 * key has none), or null when it has none. */
const toConfigByKey = (value: unknown): SavedCharacterConfig | null => {
  if (!isObject(value)) return null;
  const saved = value as SavedCharacterConfig;
  const byKey: SavedCharacterConfig = {};
  for (const savedKey of Object.keys(saved)) {
    const key = fromSavedKey(savedKey);
    if (key === null) continue;
    // A renamed key's value only when its new key has none
    if (
      savedKey !== toSavedKey(key) &&
      Object.prototype.hasOwnProperty.call(saved, toSavedKey(key))
    )
      continue;
    byKey[key] = saved[savedKey];
  }
  return Object.keys(byKey).length ? byKey : null;
};

/** The character's saved overrides (in the scene it was created in) by configuration key, or null
 * when it has none. */
export const getSavedCharacterConfig = (
  character: CharacterObject
): Readonly<SavedCharacterConfig> | null => {
  const sceneId = getCharacterSceneId(character);
  return sceneId ? toConfigByKey(readSavedConfigs()[sceneId]?.[character.id]) : null;
};

// p846 D4
/** Every scene's saved overrides by character id and configuration key (the "Character config"
 * save source's), the characters without any left out. */
export const getAllSavedCharacterConfigs = () => {
  const all: { [sceneId: string]: { [charId: string]: SavedCharacterConfig } } = {};
  for (const [sceneId, scene] of Object.entries(readSavedConfigs())) {
    if (!isObject(scene)) continue;
    for (const [charId, saved] of Object.entries(scene)) {
      const byKey = toConfigByKey(saved);
      if (byKey) (all[sceneId] ??= {})[charId] = byKey;
    }
  }
  return all;
};

// p846 D4
/** Removes a character's saved overrides of the keys a save wrote into its JSON (a renamed key's
 * old name too), keeping any other. */
export const clearSavedCharacterConfigKeys = (
  sceneId: string,
  charId: string,
  keys: readonly string[]
) => {
  const all = readSavedConfigs();
  const saved = all[sceneId]?.[charId];
  if (!isObject(saved)) return;
  for (const savedKey of Object.keys(saved)) {
    const key = fromSavedKey(savedKey);
    if (key !== null && keys.includes(key)) delete saved[savedKey];
  }
  writeSavedConfigs(all);
};

/** Removes the character's saved overrides (in the scene it was created in). The live values stay:
 * the code values return on its next creation. */
export const clearSavedCharacterConfig = (character: CharacterObject) => {
  const sceneId = getCharacterSceneId(character);
  if (!sceneId) return;
  const all = readSavedConfigs();
  const scene = all[sceneId];
  if (!isObject(scene) || !Object.prototype.hasOwnProperty.call(scene, character.id)) return;
  delete scene[character.id];
  writeSavedConfigs(all);
};

/** The scenes that have saved overrides (the Characters tab's clear button). */
export const getSceneIdsWithSavedConfig = () => {
  const all = readSavedConfigs();
  return Object.keys(all).filter((sceneId) => isObject(all[sceneId]));
};

/** Removes the scenes' saved overrides (every character's). The live values stay: the code values
 * return on each character's next creation. */
export const clearSavedConfigScenes = (sceneIds: string[]) => {
  const all = readSavedConfigs();
  for (const sceneId of sceneIds) delete all[sceneId];
  writeSavedConfigs(all);
};

/**
 * Saves the configuration keys' live values as the character's overrides, or clears the ones back
 * at their creation-time value (debug env only). Only values with the creation-time value's type
 * are saved, never a baked key: those are what applying can use. One LS write, only on a change.
 */
export const saveCharacterConfig = (character: CharacterObject, keys: string[]) => {
  if (!IS_DEBUG_ENV) return;
  const config = character.controller?.config;
  if (!config) return;
  const sceneId = getCharacterSceneId(character);
  if (!sceneId) return;
  const all = readSavedConfigs();
  // A malformed entry (eg. hand-edited) is replaced
  if (!isObject(all[sceneId])) all[sceneId] = {};
  const scene = all[sceneId];
  if (!isObject(scene[character.id])) scene[character.id] = {};
  const saved = scene[character.id];
  const values = config.values as Record<string, unknown>;
  const initials = config.initial as Record<string, unknown>;
  let isChanged = false;
  for (const key of keys) {
    if (config.bakedKeys.has(key)) continue;
    const savedKey = toSavedKey(key);
    const value = values[key];
    const initial = initials[key];
    if (
      (typeof value === 'number' || typeof value === 'boolean') &&
      typeof value === typeof initial &&
      !isSameConfigValue(value, initial)
    ) {
      if (saved[savedKey] !== value) {
        saved[savedKey] = value;
        isChanged = true;
      }
    } else if (Object.prototype.hasOwnProperty.call(saved, savedKey)) {
      delete saved[savedKey];
      isChanged = true;
    }
  }
  if (isChanged) writeSavedConfigs(all);
};

/**
 * Applies the character's saved configuration overrides (debug env only): writes each one to the
 * controller's configuration values and lets it recompute what derives from it. A key the
 * character no longer has with the same type (eg. a renamed config key) or a baked key is skipped,
 * with one warning, and kept (it may come back). A saved value equal to the creation-time one (the
 * code caught up) is dropped, and one saved under a renamed key moves to its new key.
 */
export const _applySavedCharacterConfig = (character: CharacterObject) => {
  if (!IS_DEBUG_ENV) return;
  const sceneId = getCreationSceneId();
  if (!sceneId) return;
  characterSceneIds.set(character, sceneId);
  const all = readSavedConfigs();
  const saved = all[sceneId]?.[character.id];
  if (!isObject(saved)) return;

  const config = character.controller?.config;
  if (!config) return;
  const values = config.values as Record<string, unknown>;
  const initials = config.initial as Record<string, unknown>;
  const applied: string[] = [];
  const skipped: string[] = [];
  let isRewritten = false;
  for (const savedKey of Object.keys(saved)) {
    const value = saved[savedKey];
    const key = fromSavedKey(savedKey);
    // A renamed key's value moves to its new key, unless that has its own
    if (key !== null && savedKey !== toSavedKey(key)) {
      const hasNewKey = Object.prototype.hasOwnProperty.call(saved, toSavedKey(key));
      if (!hasNewKey) saved[toSavedKey(key)] = value;
      delete saved[savedKey];
      isRewritten = true;
      if (hasNewKey) continue;
    }
    const initial = key === null ? undefined : initials[key];
    if (
      key === null ||
      (typeof value !== 'number' && typeof value !== 'boolean') ||
      typeof initial !== typeof value ||
      config.bakedKeys.has(key)
    ) {
      skipped.push(key ?? savedKey);
      continue;
    }
    if (isSameConfigValue(value, initial)) {
      delete saved[toSavedKey(key)];
      isRewritten = true;
      continue;
    }
    values[key] = value;
    config.onChange(key);
    applied.push(key);
  }
  if (isRewritten) writeSavedConfigs(all);

  const name = `'${character.id}'`;
  if (skipped.length) {
    lwarn(
      `[Character] ${name}: skipped ${skipped.length} saved debug config ${skipped.length === 1 ? 'override' : 'overrides'} the character doesn't have (renamed, retyped or baked): ${skipped.join(', ')}`
    );
  }
  if (applied.length) {
    llog(
      `[Character] ${name}: ${applied.length} debug config ${applied.length === 1 ? 'override' : 'overrides'} applied (${applied.join(', ')})`
    );
  }
};
