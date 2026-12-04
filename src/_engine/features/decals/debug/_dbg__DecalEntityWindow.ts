// p398 D2: a placed decal's edit window, one per decal (a window kind keyed by the decal's key: its
// app id, else `#<entityId>`). Its target (an entity picker), placement (position, normal, up,
// rotation, size, depth; "Snap to target"), source and look (`_dbg__DecalEntityItems.ts`), its pool
// and whether it's drawn, where its values come from, and "Select in scene" (the debug camera
// framing it). A field applies on every write; at its gesture's end it's recorded for undo and,
// for a scene's JSON decal, kept in `AEK_debugDecals` until the Æ menu saves it
// (`_dbg__DecalEntityEdits.ts`, `_dbg__DecalSave.ts`). An edit that places the decal again (another
// pool) rebuilds the window, and a decal keyed by its entity id gets a new window.
import * as THREE from 'three/webgpu';
import { CMP } from '../../../ui/core/CMP';
import type { PropertyGridItem } from '../../../ui/forms/PropertyGridItems';
import {
  closeDraggableWindow,
  getDraggableWindowsOfKind,
  getKindWindowId,
  toggleDraggableWindow,
  updateDraggableWindow,
} from '../../../ui/overlays/windows/DraggableWindow';
import { updateDebuggerTab } from '../../../debug/DebuggerGUI';
import {
  createDebugWindowGrid,
  getEntityInfoItems,
  getInfoRowItem,
  getReasonedButtonItem,
  getValueSourceItems,
} from '../../../debug/_dbg__DebugWindowGrid';
import { findSceneEntrySource, getDevScene } from '../../../debug/_dbg__SaveEntries';
import { _toggleDebugCameraWithToast } from '../../../debug/_dbg__OnScreenTools';
import { isDebugCameraActive } from '../../../kernel/camera/Camera';
import { moveDebugCameraTo } from '../../../kernel/camera/debug/_dbg__DebugCamera';
import { getECSWorld, type ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { getCurrentSceneId } from '../../../kernel/scene/Scene';
import { lwarn } from '../../../utils/Logger';
import { getDecalEntityPlace } from '../DecalEntities';
import { getPoolState } from '../DecalPools';
import type { DecalEntityDef } from '../DecalSchema';
import { TEXT_DECAL_DEFAULTS, type TextDecalBlend } from '../TextDecalSource';
import { readDecalDebugEdits, type DecalDebugEdits, type DecalEditKey } from './DecalDebugStorage';
import {
  applyDecalEditsAsync,
  clearDecalEdits,
  DECAL_EDIT_WINDOW_KIND,
  DECALS_TAB_ID,
  editDecalAsync,
  findDecalEntity,
  finishDecalEdit,
  getCurrentSceneJsonDecal,
  getDecalData,
  getDecalKey,
  getFixedAppId,
  getTargetKey,
  readDecalValue,
  readDecalValues,
  setPlacedDecalSourceField,
} from './_dbg__DecalEntityEdits';
import {
  createDecalWindowTarget,
  getDrawnNoteItem,
  getLookItems,
  getPlacementItems,
  getSourceItems,
  type DecalItemsContext,
  type DecalWindowTarget,
} from './_dbg__DecalEntityItems';
import { findNearestDecalSurfacePoint } from './_dbg__DecalSnap';
import { getDecalAtlases } from './_dbg__MaterialDecalEdits';
import { getDecalFonts } from './_dbg__MaterialTextDecalEdits';
import { fillTextDecalTarget, getFontLineHeight } from './_dbg__MaterialTextDecalItems';

/** The read rate of the window's live rows (the pool's places, whether it's drawn) */
const LIVE_MS = 250;

const round = (value: number) => Math.round(value * 1e6) / 1e6 || 0;

/** The target's values from the decal now */
const fillTarget = (t: DecalWindowTarget, entityId: number, world: ECSWorld) => {
  const read = (key: DecalEditKey) => readDecalValue(entityId, key, world);
  const data = getDecalData(entityId, world)!;
  const place = getDecalEntityPlace(entityId, world);
  t.targetKey = read('target') as string;
  t.position = read('position') as DecalWindowTarget['position'];
  t.normal = read('normal') as DecalWindowTarget['normal'];
  t.up = read('up') as DecalWindowTarget['up'];
  t.rotation = read('rotation') as number;
  const size = data.size;
  t.sizeMode = size === undefined ? 'SOURCE' : typeof size === 'number' ? 'WIDTH' : 'BOTH';
  t.width = round(place?.width ?? 1);
  t.height = round(place?.height ?? 1);
  t.ownDepth = data.depth !== undefined;
  t.depth = data.depth ?? round(Math.max(t.width, t.height));
  const source = read('source') as DecalEntityDef['source'];
  t.kind = source.kind;
  if (source.kind === 'ATLAS') {
    t.atlas = source.atlas;
    t.cell = typeof source.cell === 'string' ? source.cell : source.cell[0];
    t.material = (read('material') as string | null) ?? '';
  } else {
    fillTextDecalTarget(t.text, { source } as never);
    t.blend = (source.blend as TextDecalBlend | undefined) ?? TEXT_DECAL_DEFAULTS.blend;
  }
  t.color = read('color') as string;
  t.opacity = read('opacity') as number;
  t.visible = !(read('disabled') as boolean);
};

/** The entities a decal can be placed on: a fixed app id (not a pool place's), an Object3D with
 * a mesh in it, not a decal; the decal's own target first */
const getTargetOptions = (entityId: number, world: ECSWorld) => {
  const options: { text: string; value: string }[] = [];
  const data = getDecalData(entityId, world);
  const current = data ? getTargetKey(data.target, world) : '';
  if (current) options.push({ text: current, value: current });
  for (const [id, { value }] of world.getStorage(ComponentType.OBJECT3D)) {
    if (world.hasComponent(id, ComponentType.DECAL)) continue;
    const appId = getFixedAppId(id, world);
    if (!appId || appId === current) continue;
    let hasMesh = false;
    value.traverse((object) => {
      hasMesh ||= (object as THREE.Mesh).isMesh === true;
    });
    if (hasMesh) options.push({ text: appId, value: appId });
  }
  return options.sort((a, b) =>
    a.value === current ? -1 : b.value === current ? 1 : a.text.localeCompare(b.text)
  );
};

/** The materials an atlas decal can be drawn with: the current scene's (its own first) */
const getMaterialOptions = (t: DecalWindowTarget) => {
  const sceneId = getCurrentSceneId();
  const list = (sceneId && getDevScene(sceneId)?.materials) || [];
  const ids = new Set<string>(t.material ? [t.material] : []);
  if (Array.isArray(list)) {
    for (const entry of list) {
      const id = typeof entry === 'string' ? entry : (entry as { id?: unknown })?.id;
      if (typeof id === 'string') ids.add(id);
    }
  }
  return [...ids].map((id) => ({ text: id, value: id }));
};

/** The material a decal switched to an atlas cell gets: its scene's atlas decals' first, else the
 * scene's first material whose id says it's a decal material */
const guessDecalMaterial = (t: DecalWindowTarget) => {
  const sceneId = getCurrentSceneId();
  const decals = sceneId ? getDevScene(sceneId)?.decals : undefined;
  if (Array.isArray(decals)) {
    const used = (decals as DecalEntityDef[]).find((def) => def.source.kind === 'ATLAS');
    if (used?.material) return used.material;
  }
  return getMaterialOptions(t).find((option) => /decal/i.test(option.value))?.value ?? null;
};

/** The font a decal switched to text gets: its scene's text decals' first, else the scene's first
 * font with an output (a font of every letter, not a digits-only one, is the likelier) */
const guessDecalFont = () => {
  const sceneId = getCurrentSceneId();
  const fonts = getDecalFonts(sceneId).filter((font) => font.hasOutput);
  const decals = sceneId ? getDevScene(sceneId)?.decals : undefined;
  if (Array.isArray(decals)) {
    for (const def of decals as DecalEntityDef[]) {
      const id = def.source.kind === 'TEXT' ? def.source.font : undefined;
      if (id && fonts.some((font) => font.id === id)) return id;
    }
  }
  return fonts[0]?.id;
};

/** Opens the window of a decal under its key now (a re-placed decal keyed by its entity id) */
const reopenWindow = (oldKey: string, newKey: string) => {
  closeDraggableWindow(getKindWindowId(DECAL_EDIT_WINDOW_KIND, oldKey));
  toggleDecalEditWindow(newKey);
};

/** After an edit: the window rebuilt when the decal was placed again (another entity) */
const afterEdit = (key: string, entityId: number, result: number | undefined) => {
  if (result === undefined || result === entityId) return false;
  const newKey = getDecalKey(result);
  if (newKey !== key) reopenWindow(key, newKey);
  else updateDraggableWindow(getKindWindowId(DECAL_EDIT_WINDOW_KIND, key));
  updateDebuggerTab(DECALS_TAB_ID);
  return true;
};

/** The world point and normal of the decal's centre */
const getWorldPlacement = (entityId: number, world: ECSWorld) => {
  const data = getDecalData(entityId, world);
  const object = data && world.getComponent(data.target, ComponentType.OBJECT3D)?.value;
  if (!data || !object) return null;
  object.updateWorldMatrix(true, false);
  const { position, normal } = data;
  const point = new THREE.Vector3(position.x, position.y, position.z).applyMatrix4(
    object.matrixWorld
  );
  const n = new THREE.Vector3(normal.x, normal.y, normal.z)
    .applyMatrix3(new THREE.Matrix3().getNormalMatrix(object.matrixWorld))
    .normalize();
  return { point, normal: n };
};

/**
 * Frames the decal in the debug camera (switched to it when the app's camera is active): in front
 * of it along its normal, at three times its larger side (at least 0.6 m), a little above.
 */
export const selectDecalInScene = (entityId: number, world: ECSWorld = getECSWorld()) => {
  const placement = getWorldPlacement(entityId, world);
  const place = getDecalEntityPlace(entityId, world);
  if (!placement || !place) return;
  if (!isDebugCameraActive()) _toggleDebugCameraWithToast();
  const distance = Math.max(0.6, 3 * Math.max(place.width, place.height));
  const eye = placement.point
    .clone()
    .addScaledVector(placement.normal, distance)
    .add(new THREE.Vector3(0, distance * 0.25, 0));
  if (!moveDebugCameraTo(eye, placement.point, world)) {
    lwarn('[Decals] Select in scene: the scene has no debug camera.');
  }
};

/** "Snap to target": the decal's centre and normal onto the target's surface nearest it */
const snapToTargetAsync = async (key: string, entityId: number, world: ECSWorld) => {
  const data = getDecalData(entityId, world);
  const object = data && world.getComponent(data.target, ComponentType.OBJECT3D)?.value;
  const snap = data && object && findNearestDecalSurfacePoint(object, data.position);
  if (!snap) {
    lwarn(`[Decals] Snap to target: the decal "${key}"'s target has no mesh triangles.`);
    return;
  }
  const vec = (v: { x: number; y: number; z: number }) => ({
    x: round(v.x),
    y: round(v.y),
    z: round(v.z),
  });
  const result = await editDecalAsync(
    entityId,
    { position: vec(snap.position), normal: vec(snap.normal) },
    world
  );
  afterEdit(key, entityId, result);
};

/** The pool's and the decal's state: the pool's id and places, whether it's drawn */
const getStateItems = (entityId: number, world: ECSWorld): PropertyGridItem[] => {
  const data = getDecalData(entityId, world)!;
  const state = getPoolState(data.pool);
  return [
    { type: 'separator' },
    getInfoRowItem('Pool', data.pool.id),
    {
      label: 'Pool places',
      get: () =>
        state
          ? `${state.heldCount} placed, ${state.orderCount} spawned, of ${data.pool.maxDecals}`
          : 'gone',
      readonly: true,
      interval: LIVE_MS,
    },
    getInfoRowItem('Pool material', data.pool.material),
    {
      label: 'Drawn',
      get: () => (getDecalData(entityId, world)?.isDrawn ? 'Yes' : 'No'),
      readonly: true,
      interval: LIVE_MS,
    },
    getDrawnNoteItem(() => getDecalData(entityId, world)?.isDrawn ?? true) as PropertyGridItem,
  ];
};

/** The entity's rows, where its values come from, the clear button and the camera button */
const getSourceInfoItems = (
  key: string,
  entityId: number,
  world: ECSWorld,
  refresh: () => void
): PropertyGridItem[] => {
  const sceneId = getCurrentSceneId();
  const isJson = Boolean(getCurrentSceneJsonDecal(entityId, world));
  const debugData = world.getComponent(entityId, ComponentType.DEBUG_DATA);
  const getEdits = () => (sceneId && isJson ? readDecalDebugEdits(sceneId, key) : undefined);
  return [
    ...getEntityInfoItems({
      entityId,
      appId: getFixedAppId(entityId, world),
      type: 'Placed decal',
      name: debugData?.name,
      description: debugData?.description,
    }),
    ...getValueSourceItems({
      source: isJson ? 'SCENE_JSON' : 'CODE',
      persistable: isJson,
      getOverriddenKeys: () => Object.keys(getEdits() ?? {}),
      file: isJson && sceneId ? findSceneEntrySource(sceneId, key) : null,
    }),
    getReasonedButtonItem({
      title: 'Clear local storage',
      getDisabledReason: () => (getEdits() ? null : 'No kept edits for this decal'),
      onClick: () => {
        if (sceneId) clearDecalEdits(sceneId, key);
        refresh();
      },
    }),
  ];
};

/** The window's write: each write applied at once, the gesture recorded at its end */
const createWrite = (key: string, entityId: number, world: ECSWorld, t: DecalWindowTarget) => {
  let prev: DecalDebugEdits = {};
  let next: DecalDebugEdits = {};
  return (edits: DecalDebugEdits, last: boolean) => {
    const keys = (Object.keys(edits) as DecalEditKey[]).filter((k) => !(k in prev));
    Object.assign(prev, readDecalValues(entityId, keys, world));
    Object.assign(next, edits);
    const applied = applyDecalEditsAsync(key, edits, world);
    if (!last) return;
    const [gesturePrev, gestureNext] = [prev, next];
    prev = {};
    next = {};
    void applied.then((result) => {
      if (result !== undefined) finishDecalEdit(result, gesturePrev, gestureNext, world);
      if (!afterEdit(key, entityId, result) && getDecalData(entityId, world)) {
        // Read back what the decal took (a failed edit: what it kept)
        fillTarget(t, entityId, world);
        updateDraggableWindow(getKindWindowId(DECAL_EDIT_WINDOW_KIND, key));
      }
      updateDebuggerTab(DECALS_TAB_ID);
    });
  };
};

/** The context the fields read and write through */
const createItemsContext = (
  key: string,
  entityId: number,
  world: ECSWorld,
  t: DecalWindowTarget
): DecalItemsContext => ({
  target: t,
  base: structuredClone(t),
  write: createWrite(key, entityId, world, t),
  sourceWith: (field, value) => {
    const source = readDecalValue(entityId, 'source', world) as DecalEntityDef['source'];
    return setPlacedDecalSourceField(source, field, value, getFontLineHeight(t.text.font));
  },
  getTargetOptions: () => getTargetOptions(entityId, world),
  getMaterialOptions: () => getMaterialOptions(t),
  atlases: getDecalAtlases(),
  fonts: () => getDecalFonts(getCurrentSceneId()),
  setKind: (kind) => {
    const source = readDecalValue(entityId, 'source', world) as
      | DecalEntityDef['source']
      | undefined;
    if (kind === source?.kind) return;
    void setKindAsync(key, entityId, world, t, kind);
  },
});

/** Switches the source's kind: an atlas's first cell (in its scene's decal material), or a text
 * in the scene's first font */
const setKindAsync = async (
  key: string,
  entityId: number,
  world: ECSWorld,
  t: DecalWindowTarget,
  kind: 'ATLAS' | 'TEXT'
) => {
  let edits: DecalDebugEdits;
  if (kind === 'ATLAS') {
    const atlas = getDecalAtlases()[0];
    const material = guessDecalMaterial(t);
    if (!atlas || !material) {
      lwarn('[Decals] No atlas cell: the scene has no DECAL atlas or no decal material.');
      updateDraggableWindow(getKindWindowId(DECAL_EDIT_WINDOW_KIND, key));
      return;
    }
    const cell = Object.keys(atlas.cells)[0];
    edits = { source: { kind: 'ATLAS', atlas: atlas.id, cell }, material };
  } else {
    const font = guessDecalFont();
    if (!font) {
      lwarn('[Decals] No text: no font has an output (yarn assets).');
      updateDraggableWindow(getKindWindowId(DECAL_EDIT_WINDOW_KIND, key));
      return;
    }
    // The material too (none), so the undo entry has the atlas decal's to go back to
    edits = { source: { kind: 'TEXT', text: 'TEXT', font }, material: null };
  }
  const result = await editDecalAsync(entityId, edits, world);
  if (!afterEdit(key, entityId, result)) {
    updateDraggableWindow(getKindWindowId(DECAL_EDIT_WINDOW_KIND, key));
  }
};

/** A decal window's content (the kind's), or a line saying the decal is gone. */
export const createDecalEditContent = (data?: { [key: string]: unknown }) => {
  const key = String(data?.key);
  const world = getECSWorld();
  const entityId = findDecalEntity(key, world);
  if (entityId === undefined) return CMP({ text: 'The decal no longer exists.' });
  const t = createDecalWindowTarget();
  fillTarget(t, entityId, world);
  const ctx = createItemsContext(key, entityId, world, t);
  let refreshGrid = () => {};
  const { cmp, grid } = createDebugWindowGrid({
    items: [
      ...getPlacementItems(ctx),
      getReasonedButtonItem({
        title: 'Snap to target',
        getDisabledReason: () => null,
        onClick: () => void snapToTargetAsync(key, entityId, world),
      }),
      ...getSourceItems(ctx),
      ...getLookItems(ctx),
      getReasonedButtonItem({
        title: 'Select in scene',
        getDisabledReason: () => null,
        onClick: () => selectDecalInScene(entityId, world),
      }),
      ...getStateItems(entityId, world),
      ...getSourceInfoItems(key, entityId, world, () => refreshGrid()),
    ],
  });
  refreshGrid = grid.refresh;
  // The content is built before the window is open: the list's selection after it
  queueMicrotask(() => updateDebuggerTab(DECALS_TAB_ID));
  return cmp;
};

/** The open decal windows' keys (the Decals tab's selected rows). */
export const getOpenDecalWindowKeys = () =>
  getDraggableWindowsOfKind(DECAL_EDIT_WINDOW_KIND).map((win) => String(win.data?.key));

/** A decal's window's title: its debug name, else its key */
const getWindowTitle = (key: string, world: ECSWorld) => {
  const entityId = findDecalEntity(key, world);
  const name =
    entityId === undefined
      ? undefined
      : world.getComponent(entityId, ComponentType.DEBUG_DATA)?.name;
  return `Edit decal: ${name || key}`;
};

/** Opens a decal's window, brings it to the front, or closes it when it's on top. */
export const toggleDecalEditWindow = (key: string, world: ECSWorld = getECSWorld()) => {
  if (findDecalEntity(key, world) === undefined) return;
  toggleDraggableWindow({
    id: getKindWindowId(DECAL_EDIT_WINDOW_KIND, key),
    kind: DECAL_EDIT_WINDOW_KIND,
    title: getWindowTitle(key, world),
    icon: 'texture',
    isDebugWindow: true,
    // Wider and taller than the 320 px default: three vectors of three decimals, and a long grid
    size: { w: 400, h: 560 },
    data: { key },
    closeOnSceneChange: true,
    saveToLS: true,
  });
};
