// The characters' config save source (p846 D4): the state window's config edits that
// `AEK_debugCharConfig` keeps per scene and character id go into the character asset's
// `controller.params.config`, as the scene's save entry in the asset's file (the latest entry with
// the edits over it, pruned against the file: Phase 3's merge reads a controller of the same kind
// key by key). A character the scene JSON doesn't have (made in code) or writes inline isn't
// saveable: the state window's "Copy changes" stays for those. The file links of a character's
// edit window come from here too.
import { registerSaveSource, type SaveChange } from '../../../debug/SaveData';
import {
  findSceneEntrySource,
  getDevScene,
  getLatestSaveEntry,
  pruneSaveEntry,
  toSaveEntryWrite,
  type SourceFileRef,
} from '../../../debug/_dbg__SaveEntries';
import { getGeneratedAppData } from '../../../kernel/scene/Scene';
import {
  clearSavedCharacterConfigKeys,
  getAllSavedCharacterConfigs,
  type SavedConfigValue,
} from './_dbg__CharacterConfigOverrides';

/** The save source's id */
export const CHARACTER_SAVE_SOURCE_ID = 'characterConfig';

/** The controller whose config the save writes */
const DYNAMIC = 'DYNAMIC_CHARACTER';

type Obj = Record<string, unknown>;

const isObj = (value: unknown): value is Obj =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A scene's character entry as the development data has it: an asset's named by `character`, an
 * inline one without it, its controller resolved (the asset's latest save entry in it) */
const getDevSceneCharacters = (sceneId: string): Obj[] => {
  const characters = getDevScene(sceneId)?.characters;
  return Array.isArray(characters) ? (characters as unknown[]).filter(isObj) : [];
};

const getDevSceneCharacter = (sceneId: string, charId: string) =>
  getDevSceneCharacters(sceneId).find((item) => item.id === charId);

/** A character asset's file in the development data */
const getAssetFile = (assetId: string) => {
  const registry = (getGeneratedAppData() as unknown as { characters?: Obj }).characters;
  const asset = registry?.[assetId];
  return isObj(asset) && typeof asset.__sourcePath === 'string' ? asset.__sourcePath : null;
};

/**
 * Where a scene character's config is saved: its asset's file, with the controller's kind the
 * entry writes (the resolved one), or why it can't be.
 */
export const findCharacterConfigFile = (
  sceneId: string,
  charId: string
): { path: string; kind: string } | { unsaveable: string } => {
  if (!getDevScene(sceneId)) return { unsaveable: 'scene not found' };
  const entry = getDevSceneCharacter(sceneId, charId);
  if (!entry) return { unsaveable: 'not in the scene JSON (made in code: Copy changes)' };
  const kind = isObj(entry.controller) ? entry.controller.kind : undefined;
  if (kind !== DYNAMIC) return { unsaveable: `its controller is ${String(kind)}, not ${DYNAMIC}` };
  if (typeof entry.character !== 'string') {
    return { unsaveable: 'inline in the scene JSON: give it a *.character.json (Copy changes)' };
  }
  // A save entry is the asset's in the scene: every character naming it would get the edits
  const sharing = getDevSceneCharacters(sceneId).filter(
    (one) => one.character === entry.character
  ).length;
  if (sharing > 1) {
    return {
      unsaveable: `its asset "${entry.character}" is shared by ${sharing} characters in the scene, which a save would all tune (Copy changes)`,
    };
  }
  const path = getAssetFile(entry.character);
  return path ? { path, kind } : { unsaveable: `no file for the asset "${entry.character}"` };
};

/**
 * A scene character's file links: its asset's file (null for an inline one) and its entry in the
 * scene JSON (`"id": "<id>"`); both null for a character the scene JSON doesn't have.
 */
export const findCharacterSources = (
  sceneId: string,
  charId: string
): { asset: SourceFileRef | null; entry: SourceFileRef | null } => {
  const entry = getDevSceneCharacter(sceneId, charId);
  if (!entry) return { asset: null, entry: null };
  const assetPath = typeof entry.character === 'string' ? getAssetFile(entry.character) : null;
  return {
    asset: assetPath ? { path: assetPath } : null,
    entry: findSceneEntrySource(sceneId, charId),
  };
};

/** A file's character as the gather reads it without a save entry */
const getFileDef = (json: unknown) => {
  const { __saveData: _saveData, $schema: _schema, ...def } = json as Obj;
  return def;
};

/**
 * The scene's new save entry: its latest with the config edits in its controller (the latest's
 * when of the same kind, else a new one of the resolved kind), pruned against the file, the
 * controller's `kind` kept (an entry's controller needs it).
 */
const buildEntry = (
  json: unknown,
  sceneId: string,
  kind: string,
  overrides: Readonly<Record<string, SavedConfigValue>>
) => {
  const latest = getLatestSaveEntry(json, sceneId) ?? {};
  const controller =
    isObj(latest.controller) && latest.controller.kind === kind ? latest.controller : {};
  const params = isObj(controller.params) ? controller.params : {};
  const config = isObj(params.config) ? params.config : {};
  const entry = pruneSaveEntry(
    {
      ...latest,
      controller: {
        ...controller,
        kind,
        params: { ...params, config: { ...config, ...overrides } },
      },
    },
    getFileDef(json)
  );
  if (isObj(entry.controller)) entry.controller = { kind, ...entry.controller };
  return entry;
};

/** Each collected change's scene, character and keys, for `onSaved` */
const changeKeys = new WeakMap<SaveChange, { sceneId: string; charId: string; keys: string[] }>();

const collectCharacterChanges = (): SaveChange[] => {
  const changes: SaveChange[] = [];
  for (const [sceneId, characters] of Object.entries(getAllSavedCharacterConfigs())) {
    for (const [charId, overrides] of Object.entries(characters)) {
      const file = findCharacterConfigFile(sceneId, charId);
      const keys = Object.keys(overrides);
      const change: SaveChange = {
        id: `${sceneId}:${charId}`,
        label: `Character "${charId}" config`,
        scope: 'SCENE',
        sceneId,
        ...('unsaveable' in file
          ? { path: null, unsaveable: file.unsaveable }
          : { path: file.path }),
        summary: keys.map((key) => `controller.params.config.${key}`),
        build: ({ json }) => {
          if ('unsaveable' in file) return null;
          return toSaveEntryWrite(json, sceneId, buildEntry(json, sceneId, file.kind, overrides));
        },
      };
      changeKeys.set(change, { sceneId, charId, keys });
      changes.push(change);
    }
  }
  return changes;
};

/** Registers the characters' config save source (the Characters tab's creation). */
export const registerCharacterSaveSource = () =>
  registerSaveSource({
    id: CHARACTER_SAVE_SOURCE_ID,
    label: 'Character config',
    collect: collectCharacterChanges,
    onSaved: (changes) => {
      for (const change of changes) {
        const saved = changeKeys.get(change);
        if (saved) clearSavedCharacterConfigKeys(saved.sceneId, saved.charId, saved.keys);
      }
    },
  });
