// p398 D2: what a placed decal's edit window changes and how it's kept. A field's value is the
// JSON form its scene decal writes (`DecalDebugStorage.ts`' keys: the target an app id, a colour
// `#rrggbb`, `disabled` its `entityOpts`', null for the default `up`, `size`, `depth` and
// `material`), so an edit goes as it is into `AEK_debugDecals`, the undo history and a save entry.
// A scene's JSON decal's edits are kept per scene until saved; a decal placed by code is edited
// live only. Most edits go through `updateDecalEntity`; one it can't make (another pool: an atlas
// decal's material, a text decal's font, blend or effects; a field back to its default) places the
// decal again: a new entity with the old one's app id, data and state, the old one deleted. A
// decal is found by its key: its fixed app id, else `#<entityId>` (a re-placed one's changes).
import { getECSWorld, type ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { toThreeColor } from '../../../kernel/render/ThreeMath';
import { getCurrentSceneId } from '../../../kernel/scene/Scene';
import { lsRemoveItem, lsSetItem } from '../../../utils/LocalAndSessionStorage';
import { lwarn } from '../../../utils/Logger';
import { getDevScene } from '../../../debug/_dbg__SaveEntries';
import {
  _recordUndoRedoAction,
  _registerUndoRedoActionHandler,
} from '../../../debug/_dbg__UndoRedo';
import { updateDebuggerTab } from '../../../debug/DebuggerGUI';
import { updateDraggableWindowsOfKind } from '../../../ui/overlays/windows/DraggableWindow';
import {
  createDecalEntityAsync,
  updateDecalEntity,
  type CreateDecalEntityProps,
  type UpdateDecalEntityProps,
} from '../DecalEntities';
import { isDecalPlaceAppId } from '../DecalPools';
import type { DecalEntityDef } from '../DecalSchema';
import type { DecalSource } from '../DecalSources';
import type { DecalData, DecalVector } from '../DecalTypes';
import { TEXT_DECAL_DEFAULTS } from '../TextDecalSource';
import {
  LS_DECALS_KEY,
  readDecalDebugData,
  type DecalDebugEdits,
  type DecalDebugLSData,
  type DecalEditKey,
} from './DecalDebugStorage';
import {
  setTextSourceField,
  toHexColor,
  type TextDecalField,
  type TextSourceJSON,
} from './_dbg__MaterialTextDecalEdits';

/** The Decals tab's id. */
export const DECALS_TAB_ID = 'decalsControls';
/** The placed decals' edit windows' kind. */
export const DECAL_EDIT_WINDOW_KIND = 'decalEditWindow';
/** The undo entries' action type. */
export const DECAL_EDIT_ACTION = 'decal.edit';

/** An edit's undo entry: the scene and decal, the fields' values before and after. */
export type DecalEditPayload = {
  sceneId: string;
  decalKey: string;
  prev: DecalDebugEdits;
  next: DecalDebugEdits;
};

type Vec3 = { x: number; y: number; z: number };
type Fields = Record<string, unknown>;

const isEqual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// `|| 0`: no -0 in a JSON value
const round = (value: number) => Math.round(value * 1e6) / 1e6 || 0;
const toVec3 = (v: DecalVector): Vec3 => ({ x: round(v.x), y: round(v.y), z: round(v.z) });
const toUnitVec3 = (v: DecalVector): Vec3 => {
  const length = Math.hypot(v.x, v.y, v.z) || 1;
  return toVec3({ x: v.x / length, y: v.y / length, z: v.z / length });
};

/** A placed decal's data, or undefined for an entity that isn't one. */
export const getDecalData = (entityId: number, world: ECSWorld = getECSWorld()) =>
  world.isAlive(entityId) ? world.getComponent(entityId, ComponentType.DECAL) : undefined;

/**
 * An entity's fixed app id (a scene's or an app's), else undefined: every entity has one made, and
 * a decal's pool place has its own (`decalPool/<pool>/<place>`), which isn't the decal's.
 */
export const getFixedAppId = (entityId: number, world: ECSWorld) => {
  const appId = world.getComponent(entityId, ComponentType.APP_ID);
  return appId?.isFixed && !isDecalPlaceAppId(appId.id) ? appId.id : undefined;
};

/** A placed decal's key: its fixed app id, else `#<entityId>`. */
export const getDecalKey = (entityId: number, world: ECSWorld = getECSWorld()) =>
  getFixedAppId(entityId, world) ?? `#${entityId}`;

/** The placed decal a key names now, or undefined. */
export const findDecalEntity = (key: string, world: ECSWorld = getECSWorld()) => {
  const entityId = key.startsWith('#') ? Number(key.slice(1)) : world.getEntityIdByAppId(key);
  return entityId !== undefined && getDecalData(entityId, world) ? entityId : undefined;
};

/** A target's key as a decal's `target` names it: its fixed app id, else `#<entityId>`. */
export const getTargetKey = (target: number, world: ECSWorld) =>
  getFixedAppId(target, world) ?? `#${target}`;

/** The entity a target key names, or undefined. */
const findTarget = (key: string, world: ECSWorld) => {
  const entityId = key.startsWith('#') ? Number(key.slice(1)) : world.getEntityIdByAppId(key);
  return entityId !== undefined && world.isAlive(entityId) ? entityId : undefined;
};

/** A scene's JSON decal as the development data has it (its latest save entry applied). */
export const getSceneJsonDecal = (sceneId: string, decalId: string) => {
  const decals = getDevScene(sceneId)?.decals;
  return Array.isArray(decals)
    ? (decals as DecalEntityDef[]).find((def) => def.id === decalId)
    : undefined;
};

/** The current scene's JSON decal a placed decal is, or undefined (one placed by code). */
export const getCurrentSceneJsonDecal = (entityId: number, world: ECSWorld = getECSWorld()) => {
  const sceneId = getCurrentSceneId();
  const appId = getFixedAppId(entityId, world);
  return sceneId && appId ? getSceneJsonDecal(sceneId, appId) : undefined;
};

/** A source as plain JSON (a copy: an edit never writes the decal's own) */
const toSourceJSON = (source: DecalSource) => structuredClone(source) as Fields;

/** A field's value as the decal has it now, in its JSON form. */
export const readDecalValue = (
  entityId: number,
  key: DecalEditKey,
  world: ECSWorld = getECSWorld()
): unknown => {
  const data = getDecalData(entityId, world);
  if (!data) return undefined;
  switch (key) {
    case 'target':
      return getTargetKey(data.target, world);
    case 'position':
      return toVec3(data.position);
    case 'normal':
    case 'up':
      return toVec3(data[key]);
    case 'rotation':
      return round(data.rotation);
    case 'size':
      return typeof data.size === 'object' ? [...data.size] : data.size ?? null;
    case 'depth':
      return data.depth ?? null;
    case 'source':
      return toSourceJSON(data.source);
    case 'material':
      return data.source.kind === 'ATLAS' ? data.pool.material : null;
    case 'color':
      return toHexColor(data.color, '#ffffff');
    case 'opacity':
      return data.opacity;
    case 'disabled':
      // A decal hidden because it misses its target isn't the app's disabled one
      return world.isDisabled(entityId) && data.isDrawn;
  }
};

/** Every field's value now (the undo's `prev` for a gesture that changes several). */
export const readDecalValues = (
  entityId: number,
  keys: readonly DecalEditKey[],
  world: ECSWorld = getECSWorld()
): DecalDebugEdits =>
  Object.fromEntries(keys.map((key) => [key, readDecalValue(entityId, key, world)]));

/**
 * A scene JSON decal's field as its spawn places it, in the edit's form, so an edit back to it is
 * no change: the defaults filled in (`up` the target's +y, `rotation` 0, white, opacity 1, null
 * for none), the normal and up unit length as the decal keeps them.
 */
export const getSceneDecalValue = (def: DecalEntityDef, key: DecalEditKey): unknown => {
  switch (key) {
    case 'normal':
      return toUnitVec3(def.normal);
    case 'up':
      return toUnitVec3(def.up ?? { x: 0, y: 1, z: 0 });
    case 'position':
      return toVec3(def.position);
    case 'rotation':
      return round(def.rotation ?? 0);
    case 'size':
    case 'depth':
      return def[key] ?? null;
    case 'material':
      return def.source.kind === 'ATLAS' ? def.material ?? null : null;
    case 'color':
      return toHexColor(def.color, '#ffffff');
    case 'opacity':
      return def.opacity ?? 1;
    case 'disabled':
      return def.entityOpts?.disabled ?? false;
    default:
      return def[key];
  }
};

/** Writes `AEK_debugDecals`, removing it when it holds nothing */
const writeDecalDebugData = (data: DecalDebugLSData) => {
  if (Object.keys(data).length) lsSetItem(LS_DECALS_KEY, data);
  else lsRemoveItem(LS_DECALS_KEY);
};

/** Drops a scene's decal's record when empty, and the scene's when that empties it */
const pruneEmpty = (data: DecalDebugLSData, sceneId: string, decalId: string) => {
  const scene = data[sceneId];
  if (scene?.[decalId] && !Object.keys(scene[decalId]).length) delete scene[decalId];
  if (scene && !Object.keys(scene).length) delete data[sceneId];
};

/**
 * Keeps a scene's JSON decal's edited fields in `AEK_debugDecals`: each value, or nothing when
 * it's the scene's (its JSON with the latest save entry).
 */
export const keepDecalEdits = (sceneId: string, decalId: string, edits: DecalDebugEdits) => {
  const data = readDecalDebugData();
  const kept: Fields = (data[sceneId] ??= {})[decalId] ?? {};
  const scene = getSceneJsonDecal(sceneId, decalId);
  for (const [key, value] of Object.entries(edits)) {
    const sceneValue = scene ? getSceneDecalValue(scene, key as DecalEditKey) : undefined;
    if (isEqual(value, sceneValue)) delete kept[key];
    else kept[key] = value;
  }
  data[sceneId][decalId] = kept;
  pruneEmpty(data, sceneId, decalId);
  writeDecalDebugData(data);
};

/** Clears a scene's decal's kept edits (the edit window's clear button; the save's `onSaved`). */
export const clearDecalEdits = (sceneId: string, decalId: string, keys?: readonly string[]) => {
  const data = readDecalDebugData();
  const edits = data[sceneId]?.[decalId] as Fields | undefined;
  if (!edits) return;
  if (keys) for (const key of keys) delete edits[key];
  else delete data[sceneId][decalId];
  pruneEmpty(data, sceneId, decalId);
  writeDecalDebugData(data);
};

/** Refreshes the open decal windows and the tab after an edit from elsewhere (undo, the list). */
export const refreshDecalDebugViews = () => {
  updateDraggableWindowsOfKind(DECAL_EDIT_WINDOW_KIND);
  updateDebuggerTab(DECALS_TAB_ID);
};

/** Whether an edit needs the decal placed again: a field back to its default, or another pool */
const needsReplace = (data: DecalData, edits: DecalDebugEdits) => {
  if (edits.up === null || edits.size === null || edits.depth === null) return true;
  if (edits.material !== undefined) {
    const now = data.source.kind === 'ATLAS' ? data.pool.material : null;
    if (edits.material !== now) return true;
  }
  return Boolean(edits.source && edits.source.kind !== data.source.kind);
};

/** The edits `updateDecalEntity` makes, in its props' form */
const toUpdateProps = (edits: DecalDebugEdits, world: ECSWorld): UpdateDecalEntityProps => {
  const changes: { -readonly [K in keyof UpdateDecalEntityProps]: UpdateDecalEntityProps[K] } = {};
  if (edits.target !== undefined) {
    const target = findTarget(edits.target, world);
    if (target === undefined) throw new Error(`the target "${edits.target}" is no entity`);
    changes.target = target;
  }
  if (edits.position) changes.position = edits.position;
  if (edits.normal) changes.normal = edits.normal;
  if (edits.up) changes.up = edits.up;
  if (edits.rotation !== undefined) changes.rotation = edits.rotation;
  if (edits.size != null) changes.size = edits.size;
  if (edits.depth != null) changes.depth = edits.depth;
  if (edits.source) changes.source = edits.source as DecalSource;
  if (edits.color !== undefined) changes.color = toThreeColor(edits.color);
  if (edits.opacity !== undefined) changes.opacity = edits.opacity;
  return changes;
};

/** The decal's props now with the edits over them (null: the default), for placing it again */
const toCreateProps = (
  data: DecalData,
  edits: DecalDebugEdits,
  world: ECSWorld
): CreateDecalEntityProps => {
  const pick = <K extends 'up' | 'size' | 'depth'>(key: K) =>
    edits[key] === null ? undefined : edits[key] ?? data[key] ?? undefined;
  const source = (edits.source as DecalSource | undefined) ?? data.source;
  const material =
    edits.material !== undefined
      ? edits.material
      : data.source.kind === 'ATLAS'
        ? data.pool.material
        : null;
  if (source.kind === 'ATLAS' && !material) {
    throw new Error('an atlas decal needs a material (a decal material the scene lists)');
  }
  const update = toUpdateProps(edits, world);
  return {
    target: update.target ?? data.target,
    position: update.position ?? data.position,
    normal: update.normal ?? data.normal,
    up: pick('up') as DecalVector | undefined,
    rotation: update.rotation ?? data.rotation,
    size: pick('size') as CreateDecalEntityProps['size'],
    depth: pick('depth') as number | undefined,
    source,
    // A text decal's pool is its source's (by its font, blend and effects); an atlas decal's
    // the pool of the same material it was in (an app's own pool kept), else the scene's
    ...(source.kind === 'TEXT'
      ? {}
      : material === data.pool.material && data.source.kind === 'ATLAS'
        ? { pool: data.pool }
        : { material: material! }),
    color: update.color ?? data.color,
    opacity: update.opacity ?? data.opacity,
  };
};

/**
 * Places the decal again with the edits: a new entity with its app id, user data, debug data and
 * state, the old one deleted once the new one is placed. Throws (the old one kept) when it misses
 * or can't be placed.
 */
const replaceDecalAsync = async (entityId: number, edits: DecalDebugEdits, world: ECSWorld) => {
  const data = getDecalData(entityId, world)!;
  const props = toCreateProps(data, edits, world);
  const userData = world.getComponent(entityId, ComponentType.USER_DATA);
  const debugData = world.getComponent(entityId, ComponentType.DEBUG_DATA);
  const appId = getFixedAppId(entityId, world);
  const disabled = edits.disabled ?? readDecalValue(entityId, 'disabled', world);
  const next = await createDecalEntityAsync(props, {
    world,
    ...(userData ? { userData: { ...userData } } : {}),
    ...(debugData ? { debugData: { ...debugData } } : {}),
    disabled: Boolean(disabled),
  });
  if (next === null) throw new Error("it misses its target's surface there");
  // The old one went meanwhile (its scene left, deleted): the new one goes too
  if (!getDecalData(entityId, world)) {
    world.deleteEntity(next);
    throw new Error('it was deleted during the edit');
  }
  world.deleteEntity(entityId);
  if (appId) world.addComponent(next, ComponentType.APP_ID, { id: appId, isFixed: true });
  return next;
};

/** Each decal's edits in turn: a re-placing edit is async, and the next one must see its entity */
const queues = new Map<string, Promise<unknown>>();

/**
 * Applies edits (their JSON form) to a placed decal: in place through `updateDecalEntity`, or by
 * placing it again (another pool, a field back to its default). Edits to one decal apply in the
 * order made. Resolves to the decal's entity (a new one when it was placed again), or undefined
 * when the decal is gone or the edit failed (warned, the decal as it was).
 */
export const applyDecalEditsAsync = (
  decalKey: string,
  edits: DecalDebugEdits,
  world: ECSWorld = getECSWorld()
): Promise<number | undefined> => {
  const run = async () => {
    const entityId = findDecalEntity(decalKey, world);
    const data = entityId === undefined ? undefined : getDecalData(entityId, world);
    if (entityId === undefined || !data) {
      lwarn(`[Decals] Can't edit the decal "${decalKey}": it's gone.`);
      return undefined;
    }
    try {
      if (needsReplace(data, edits)) return await replaceDecalAsync(entityId, edits, world);
      try {
        updateDecalEntity(entityId, toUpdateProps(edits, world), world);
      } catch (error) {
        // A source another pool draws (a text decal's font, blend or effects)
        if (!edits.source) throw error;
        return await replaceDecalAsync(entityId, edits, world);
      }
      if (edits.disabled !== undefined) world.setDisabled(entityId, edits.disabled);
      return entityId;
    } catch (error) {
      lwarn(`[Decals] The decal "${decalKey}" wasn't changed: ${String(error)}`);
      return undefined;
    }
  };
  const result = (queues.get(decalKey) ?? Promise.resolve()).then(run);
  const settled = result.catch(() => {});
  queues.set(decalKey, settled);
  void settled.then(() => {
    if (queues.get(decalKey) === settled) queues.delete(decalKey);
  });
  return result;
};

/** The label of an edit's undo entry */
const describeEdit = (decalKey: string, edits: DecalDebugEdits) =>
  `Decal "${decalKey}": ${Object.keys(edits).join(', ')}`;

/**
 * A finished edit (a field's gesture end, a button): kept for a JSON decal of the current scene
 * and recorded for undo with the values before it. The values are already on the decal (a field
 * applies on every write, through {@link applyDecalEditsAsync}).
 */
export const finishDecalEdit = (
  entityId: number,
  prev: DecalDebugEdits,
  next: DecalDebugEdits,
  world: ECSWorld = getECSWorld()
) => {
  const sceneId = getCurrentSceneId();
  if (!sceneId || isEqual(prev, next)) return;
  const decalKey = getDecalKey(entityId, world);
  if (getCurrentSceneJsonDecal(entityId, world)) keepDecalEdits(sceneId, decalKey, next);
  const payload: DecalEditPayload = { sceneId, decalKey, prev, next };
  _recordUndoRedoAction(DECAL_EDIT_ACTION, describeEdit(decalKey, next), payload);
};

/**
 * Applies edits and finishes them (one undo entry): a button's, or a field whose change places
 * the decal again. Resolves to the decal's entity, as {@link applyDecalEditsAsync}.
 */
export const editDecalAsync = async (
  entityId: number,
  next: DecalDebugEdits,
  world: ECSWorld = getECSWorld()
) => {
  const keys = Object.keys(next) as DecalEditKey[];
  const prev = readDecalValues(entityId, keys, world);
  const decalKey = getDecalKey(entityId, world);
  const result = await applyDecalEditsAsync(decalKey, next, world);
  if (result !== undefined) finishDecalEdit(result, prev, next, world);
  refreshDecalDebugViews();
  return result;
};

/** An undo or redo: the values on the decal, if it's there, kept as an edit would be */
const applyRecordedAsync = async (payload: DecalEditPayload, edits: DecalDebugEdits) => {
  const entityId = await applyDecalEditsAsync(payload.decalKey, edits);
  if (entityId !== undefined && getCurrentSceneJsonDecal(entityId)) {
    keepDecalEdits(payload.sceneId, payload.decalKey, edits);
  }
  refreshDecalDebugViews();
};

/** Registers the edits' undo handler (the Decals tab's creation). */
export const registerDecalUndo = () =>
  _registerUndoRedoActionHandler<DecalEditPayload>(DECAL_EDIT_ACTION, {
    undo: (payload) => void applyRecordedAsync(payload, payload.prev),
    redo: (payload) => void applyRecordedAsync(payload, payload.next),
  });

/** A placed decal's source field: an atlas decal's atlas or cell, a text decal's blend, or a
 * text field the material decals share. */
export type PlacedDecalSourceField = 'atlas' | 'cell' | 'blend' | TextDecalField;

/**
 * A copy of a placed decal's source with one field set: an atlas decal's `atlas` (its cell kept)
 * and `cell`, a text decal's `blend` (left out at its default) and the text fields
 * (`setTextSourceField`'s rules; `fontSize` in metres per em). A field of the other kind changes
 * nothing.
 */
export const setPlacedDecalSourceField = (
  source: DecalEntityDef['source'],
  field: PlacedDecalSourceField,
  value: unknown,
  fontLineHeight?: number
): DecalEntityDef['source'] => {
  const next = structuredClone(source) as Fields;
  if (next.kind === 'ATLAS') {
    if (field === 'atlas' || field === 'cell') next[field] = String(value);
  } else if (field === 'blend') {
    if (value === TEXT_DECAL_DEFAULTS.blend || value == null) delete next.blend;
    else next.blend = value;
  } else if (field !== 'atlas' && field !== 'cell') {
    setTextSourceField(next as TextSourceJSON, field, value, fontLineHeight);
  }
  return next as DecalEntityDef['source'];
};
