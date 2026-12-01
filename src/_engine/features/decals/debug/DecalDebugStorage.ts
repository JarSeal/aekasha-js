// p398 D2: a scene's JSON decals' unsaved edits (the placed decal's edit window), kept in
// `AEK_debugDecals` per scene and decal id until the Æ menu saves them into the scene's save entry.
// Not a `_dbg__` module: the scene decals' spawn (DecalSceneSpawn.ts) reads it, behind
// `IS_DEBUG_ENV`, so a production build folds the call and drops the module (as the texts'
// TextDebugStorage.ts). The writes are `_dbg__DecalEntityEdits.ts`'.
import { lsGetItem } from '../../../utils/LocalAndSessionStorage';
import type { DecalEntityDef } from '../DecalSchema';

/**
 * The localStorage key of the placed decals' edits.
 * @internal
 */
export const LS_DECALS_KEY = 'AEK_debugDecals';

/**
 * The fields of a scene's decal the edit window edits, in its order: each kept as the scene JSON
 * writes it (a colour a `ColorJSON`; `disabled` is its `entityOpts.disabled`).
 * @internal
 */
export const DECAL_EDIT_KEYS = [
  'target',
  'position',
  'normal',
  'up',
  'rotation',
  'size',
  'depth',
  'source',
  'material',
  'color',
  'opacity',
  'disabled',
] as const;

/**
 * An edited field's key.
 * @internal
 */
export type DecalEditKey = (typeof DECAL_EDIT_KEYS)[number];

/**
 * A decal's edited fields, as its JSON entry writes them (`disabled` its `entityOpts`'; a field
 * the JSON leaves out set back to its default is null).
 * @internal
 */
export type DecalDebugEdits = Partial<
  Omit<Pick<DecalEntityDef, Exclude<DecalEditKey, 'disabled'>>, 'up' | 'size' | 'depth'> & {
    up: DecalEntityDef['up'] | null;
    size: DecalEntityDef['size'] | null;
    depth: DecalEntityDef['depth'] | null;
    disabled: boolean;
  }
>;

/**
 * `AEK_debugDecals`: per scene, each decal's edits by its id.
 * @internal
 */
export type DecalDebugLSData = { [sceneId: string]: { [decalId: string]: DecalDebugEdits } };

/**
 * Every scene's decals' edits.
 * @internal
 */
export const readDecalDebugData = () => lsGetItem(LS_DECALS_KEY, {}) as DecalDebugLSData;

/**
 * A scene's decal's edits, or undefined without any.
 * @internal
 */
export const readDecalDebugEdits = (
  sceneId: string,
  decalId: string
): DecalDebugEdits | undefined => readDecalDebugData()[sceneId]?.[decalId];

/**
 * A scene's JSON decal with its edits over it: what the scene decals' spawn places in the debug
 * env. A null edit drops the field (its default), `disabled` goes into `entityOpts`, and a source
 * turned `TEXT` drops the `material` (the schema refuses one with it).
 * @internal
 */
export const applyDecalDebugEdits = (sceneId: string, def: DecalEntityDef): DecalEntityDef => {
  const edits = readDecalDebugEdits(sceneId, def.id);
  if (!edits) return def;
  const { disabled, ...fields } = edits;
  const merged: Record<string, unknown> = { ...def, ...fields };
  for (const [key, value] of Object.entries(fields)) if (value === null) delete merged[key];
  if (disabled !== undefined) merged.entityOpts = { ...def.entityOpts, disabled };
  if ((merged.source as DecalEntityDef['source']).kind === 'TEXT') delete merged.material;
  return merged as DecalEntityDef;
};
