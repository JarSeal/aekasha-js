import * as THREE from 'three/webgpu';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// p398 D2: a placed decal's edits (their JSON form, in place or by placing it again, kept, undo),
// its source's fields, "Snap to target", and the Decals tab's rows. The pool's kernel and merging calls are recorded as in
// DecalSceneSpawn.test.ts; `AEK_debugDecals`, the generated data and the undo history are this
// test's.
const m = vi.hoisted(() => ({
  materials: new Map<string, { transparent: boolean }>(),
  store: {} as Record<string, unknown>,
  scenes: {} as Record<string, unknown>,
  recorded: [] as { type: string; label: string; payload: unknown }[],
  handlers: new Map<string, { undo: (p: never) => void; redo: (p: never) => void }>(),
  warn: vi.fn(),
}));
vi.mock(import('../../../kernel/config/Config'), async (importOriginal) => {
  const original = await importOriginal();
  return Object.defineProperties({ ...original }, { IS_DEBUG_ENV: { get: () => true } });
});
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: m.warn,
}));
vi.mock(import('../../../utils/LocalAndSessionStorage'), async (importOriginal) => ({
  ...(await importOriginal()),
  lsGetItem: (key: string) => structuredClone(m.store[key] ?? {}) as never,
  lsSetItem: (key: string, value: unknown) => {
    m.store[key] = structuredClone(value);
  },
  lsRemoveItem: (key: string) => {
    delete m.store[key];
  },
}));
vi.mock(import('../../../kernel/scene/Scene'), async (importOriginal) => ({
  ...(await importOriginal()),
  getGeneratedAppData: () => ({ scenes: m.scenes }) as never,
  getCurrentSceneId: () => 'scene',
}));
vi.mock(import('../../../debug/_dbg__UndoRedo'), async (importOriginal) => ({
  ...(await importOriginal()),
  _recordUndoRedoAction: (type: string, label: string, payload: unknown) => {
    m.recorded.push({ type, label, payload });
  },
  _registerUndoRedoActionHandler: ((type: string, handler: never) => {
    m.handlers.set(type, handler);
  }) as never,
}));
vi.mock(import('../../../kernel/assets/Material'), () => ({
  getMaterial: ((id: string) => m.materials.get(id)) as never,
}));
vi.mock(import('../../../kernel/assets/Geometry'), () => ({
  saveBufferGeometry: ((geometry: THREE.BufferGeometry) => geometry) as never,
}));
vi.mock(import('../../../kernel/assets/TextureAtlas'), () => ({
  getAtlasCell: ((atlas: string, cellId: string) =>
    atlas === 'walls' && (cellId === 'crack' || cellId === 'stain')
      ? { uv: [0, 0.5, 0.25, 0.75], size: [512, 512], data: { physicalSize: [0.4, 0.4] } }
      : undefined) as never,
}));
vi.mock(import('../../../kernel/mesh/Mesh'), () => ({
  createMeshEntity: ((props: MeshProps, opts: { world: ECSWorld; appId?: string }) => {
    const entityId = opts.world.createEntity({ appId: opts.appId });
    const mesh = new THREE.Mesh(props.geo as THREE.BufferGeometry);
    opts.world.addComponent(entityId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
    return entityId;
  }) as never,
}));
vi.mock(import('../../merging/MergeGroups'), () => ({
  createMergeGroup: vi.fn(),
  addToMergeGroup: vi.fn(),
  updateMergeMember: vi.fn(),
  dissolveMergeGroup: vi.fn(),
}));
vi.mock(import('../../merging/MergeMemberColor'), () => ({ setMergeMemberColor: vi.fn() }));

import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import type { MeshProps } from '../../../kernel/mesh/Mesh';
import { createDecalEntityAsync, decalSyncSystem } from '../DecalEntities';
import type { DecalEntityDef } from '../DecalSchema';
import { decalState } from '../DecalState';
import { meshDecalSurface } from '../DecalSurfaces';
import { LS_DECALS_KEY } from './DecalDebugStorage';
import {
  applyDecalEditsAsync,
  DECAL_EDIT_ACTION,
  editDecalAsync,
  finishDecalEdit,
  findDecalEntity,
  getDecalKey,
  getSceneDecalValue,
  keepDecalEdits,
  readDecalValue,
  registerDecalUndo,
  setPlacedDecalSourceField,
} from './_dbg__DecalEntityEdits';
import { findNearestDecalSurfacePoint } from './_dbg__DecalSnap';
import { getPlacedDecalListData, getPoolListData, readDecalSummary } from './_dbg__DecalsTab';
import { createDecalPool } from '../DecalPools';
import { spawnDecal } from '../DecalSpawn';

let world: ECSWorld;
beforeAll(async () => {
  await meshDecalSurface.loadAsync!();
});
beforeEach(() => {
  world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 64 });
  decalState.isInstalled = true;
  decalState.exitListeners.clear();
  m.materials.clear();
  m.materials.set('walls_cutout', { transparent: false });
  m.materials.set('walls_blend', { transparent: true });
  m.store = {};
  m.scenes = {};
  m.recorded.length = 0;
  m.warn.mockClear();
});
afterEach(() => {
  ECSWorld.deleteWorld(DEFAULT_ECS_WORLD_ID);
});

/** A 2 m wall facing +z at (0, 1, 0) */
const addWall = (appId = 'wall') => {
  const entityId = world.createEntity({ appId });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  mesh.position.set(0, 1, 0);
  world.addComponent(entityId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
  return entityId;
};

/** The scene JSON's decal "crack" on the wall */
const crackDef = (fields: Partial<DecalEntityDef> = {}): DecalEntityDef => ({
  id: 'crack',
  target: 'wall',
  position: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 1 },
  source: { kind: 'ATLAS', atlas: 'walls', cell: 'crack' },
  material: 'walls_cutout',
  ...fields,
});

/** The decal placed as the scene's (its JSON in the generated data) or by code (no app id) */
const placeCrack = async (opts: { isJson?: boolean; userData?: Record<string, unknown> } = {}) => {
  const target = world.getEntityIdByAppId('wall') ?? addWall();
  const isJson = opts.isJson ?? true;
  if (isJson) m.scenes = { scene: { decals: [crackDef()] } };
  return (await createDecalEntityAsync(
    {
      target,
      position: { x: 0, y: 0, z: 0 },
      normal: { x: 0, y: 0, z: 1 },
      source: { kind: 'ATLAS', atlas: 'walls', cell: 'crack' },
      material: 'walls_cutout',
    },
    { world, ...(isJson ? { appId: 'crack' } : {}), userData: opts.userData }
  ))!;
};

describe('the JSON form', () => {
  it("reads each field as the scene JSON writes it, a code decal's key its entity", async () => {
    const id = await placeCrack();
    expect(getDecalKey(id, world)).toBe('crack');
    expect(findDecalEntity('crack', world)).toBe(id);
    const read = (key: Parameters<typeof readDecalValue>[1]) => readDecalValue(id, key, world);
    expect(read('target')).toBe('wall');
    expect(read('position')).toEqual({ x: 0, y: 0, z: 0 });
    expect(read('up')).toEqual({ x: 0, y: 1, z: 0 });
    expect([read('size'), read('depth'), read('rotation')]).toEqual([null, null, 0]);
    expect(read('material')).toBe('walls_cutout');
    expect([read('color'), read('opacity'), read('disabled')]).toEqual(['#ffffff', 1, false]);
    expect(read('source')).toEqual({ kind: 'ATLAS', atlas: 'walls', cell: 'crack' });

    const code = await placeCrack({ isJson: false });
    expect(getDecalKey(code, world)).toBe(`#${code}`);
    expect(findDecalEntity(`#${code}`, world)).toBe(code);
  });

  it("gives a scene decal's defaults in the same form, so an edit back to them is no change", () => {
    const def = crackDef({ normal: { x: 0, y: 0, z: 2 }, color: { r: 255, g: 0, b: 0 } });
    expect(getSceneDecalValue(def, 'normal')).toEqual({ x: 0, y: 0, z: 1 });
    expect(getSceneDecalValue(def, 'up')).toEqual({ x: 0, y: 1, z: 0 });
    expect(getSceneDecalValue(def, 'color')).toBe('#ff0000');
    expect(getSceneDecalValue(def, 'size')).toBeNull();
    expect(getSceneDecalValue(def, 'disabled')).toBe(false);
    expect(
      getSceneDecalValue(
        crackDef({ source: { kind: 'TEXT', text: 'A', font: 'f' }, material: undefined }),
        'material'
      )
    ).toBeNull();
  });
});

describe('applyDecalEditsAsync', () => {
  it('changes the placement and look in place, the same entity', async () => {
    const id = await placeCrack();
    const result = await applyDecalEditsAsync(
      'crack',
      { position: { x: 0.5, y: 0, z: 0 }, color: '#ff0000', opacity: 0.5, size: 0.6 },
      world
    );
    expect(result).toBe(id);
    expect(world.getComponent(id, ComponentType.DECAL)).toMatchObject({
      position: { x: 0.5, y: 0, z: 0 },
      opacity: 0.5,
      size: 0.6,
    });
    expect(readDecalValue(id, 'color', world)).toBe('#ff0000');
    await applyDecalEditsAsync('crack', { disabled: true }, world);
    expect(readDecalValue(id, 'disabled', world)).toBe(true);
  });

  it('places the decal again for another material or a field back to its default, keeping its app id and data', async () => {
    const id = await placeCrack({ userData: { note: 'kept' } });
    await applyDecalEditsAsync('crack', { size: 0.6 }, world);
    const next = (await applyDecalEditsAsync('crack', { material: 'walls_blend' }, world))!;
    expect(next).not.toBe(id);
    expect(world.isAlive(id)).toBe(false);
    expect(world.getEntityIdByAppId('crack')).toBe(next);
    expect(world.getComponent(next, ComponentType.USER_DATA)).toEqual({ note: 'kept' });
    expect(readDecalValue(next, 'material', world)).toBe('walls_blend');
    expect(readDecalValue(next, 'size', world)).toBe(0.6);

    const last = (await applyDecalEditsAsync('crack', { size: null }, world))!;
    expect(last).not.toBe(next);
    expect(readDecalValue(last, 'size', world)).toBeNull();
    expect(readDecalValue(last, 'material', world)).toBe('walls_blend');
  });

  it('applies one decal’s edits in order, and warns and changes nothing for an edit that fails', async () => {
    const id = await placeCrack();
    const first = applyDecalEditsAsync('crack', { material: 'walls_blend' }, world);
    const second = applyDecalEditsAsync('crack', { opacity: 0.3 }, world);
    const [placed, changed] = await Promise.all([first, second]);
    expect(changed).toBe(placed);
    expect(readDecalValue(placed!, 'opacity', world)).toBe(0.3);

    expect(await applyDecalEditsAsync('crack', { target: 'nope' }, world)).toBeUndefined();
    expect(await applyDecalEditsAsync('crack', { material: 'notLoaded' }, world)).toBeUndefined();
    expect(m.warn).toHaveBeenCalledTimes(2);
    expect(String(m.warn.mock.calls[0][0])).toMatch(
      /"crack" wasn't changed: .*"nope" is no entity/
    );
    expect(world.getEntityIdByAppId('crack')).toBe(placed);
    expect(await applyDecalEditsAsync(`#${id}`, { opacity: 1 }, world)).toBeUndefined();
    expect(String(m.warn.mock.calls[2][0])).toMatch(/it's gone/);
  });
});

describe('kept edits and undo', () => {
  it("keeps a JSON decal's finished edit, drops one back to the scene's value, and keeps none for a code decal", async () => {
    const id = await placeCrack();
    finishDecalEdit(id, { opacity: 1 }, { opacity: 0.5 }, world);
    expect(m.store[LS_DECALS_KEY]).toEqual({ scene: { crack: { opacity: 0.5 } } });
    expect(m.recorded).toEqual([
      {
        type: DECAL_EDIT_ACTION,
        label: 'Decal "crack": opacity',
        payload: {
          sceneId: 'scene',
          decalKey: 'crack',
          prev: { opacity: 1 },
          next: { opacity: 0.5 },
        },
      },
    ]);
    keepDecalEdits('scene', 'crack', { opacity: 1, up: { x: 0, y: 1, z: 0 } });
    expect(m.store[LS_DECALS_KEY]).toBeUndefined();
    // No change, no entry
    finishDecalEdit(id, { opacity: 1 }, { opacity: 1 }, world);
    expect(m.recorded).toHaveLength(1);

    const code = await placeCrack({ isJson: false });
    finishDecalEdit(code, { opacity: 1 }, { opacity: 0.2 }, world);
    expect(m.store[LS_DECALS_KEY]).toBeUndefined();
    expect(m.recorded).toHaveLength(2);
  });

  it('undoes and redoes an edit that placed the decal again, through its key', async () => {
    registerDecalUndo();
    const id = await placeCrack();
    const placed = (await editDecalAsync(id, { material: 'walls_blend' }, world))!;
    expect(m.store[LS_DECALS_KEY]).toEqual({ scene: { crack: { material: 'walls_blend' } } });
    const payload = m.recorded[0].payload as never;
    const handler = m.handlers.get(DECAL_EDIT_ACTION)!;
    handler.undo(payload);
    await vi.waitFor(() => expect(world.isAlive(placed)).toBe(false));
    const undone = world.getEntityIdByAppId('crack')!;
    expect(readDecalValue(undone, 'material', world)).toBe('walls_cutout');
    expect(m.store[LS_DECALS_KEY]).toBeUndefined();
    handler.redo(payload);
    await vi.waitFor(() => expect(world.isAlive(undone)).toBe(false));
    expect(readDecalValue(world.getEntityIdByAppId('crack')!, 'material', world)).toBe(
      'walls_blend'
    );
  });
});

describe('setPlacedDecalSourceField', () => {
  it("sets an atlas decal's cell, a text decal's blend and text fields, defaults left out", () => {
    const atlas = { kind: 'ATLAS', atlas: 'walls', cell: 'crack' } as const;
    expect(setPlacedDecalSourceField(atlas, 'cell', 'stain')).toEqual({ ...atlas, cell: 'stain' });
    expect(setPlacedDecalSourceField(atlas, 'blend', 'CUTOUT')).toEqual(atlas);
    const text = { kind: 'TEXT', text: 'A', font: 'f' } as const;
    const cutout = setPlacedDecalSourceField(text, 'blend', 'CUTOUT');
    expect(cutout).toEqual({ ...text, blend: 'CUTOUT' });
    expect(setPlacedDecalSourceField(cutout, 'blend', 'BLEND')).toEqual(text);
    expect(setPlacedDecalSourceField(text, 'fontSize', 0.2)).toEqual({ ...text, fontSize: 0.2 });
    expect(setPlacedDecalSourceField(text, 'fontSize', 0.1)).toEqual(text);
    expect(setPlacedDecalSourceField(text, 'wear', true)).toEqual({ ...text, wear: {} });
    // The source given isn't written
    expect(text).toEqual({ kind: 'TEXT', text: 'A', font: 'f' });
  });
});

describe('findNearestDecalSurfacePoint', () => {
  it("finds the nearest point of a child mesh's face and its normal, in the target's space", () => {
    const target = new THREE.Group();
    target.position.set(10, 0, 0);
    target.rotation.y = Math.PI / 2;
    const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
    box.position.set(0, 1, 0);
    target.add(box);
    // Instanced meshes are skipped
    target.add(new THREE.InstancedMesh(new THREE.BoxGeometry(10, 10, 10), undefined, 1));
    const snap = findNearestDecalSurfacePoint(target, { x: 0.3, y: 1.2, z: 1.4 })!;
    expect(snap.position.x).toBeCloseTo(0.3, 6);
    expect(snap.position.y).toBeCloseTo(1.2, 6);
    expect(snap.position.z).toBeCloseTo(1, 6);
    expect([snap.normal.x, snap.normal.y, snap.normal.z].map((v) => Math.round(v) || 0)).toEqual([
      0, 0, 1,
    ]);
    expect(snap.distance).toBeCloseTo(0.4, 6);
    expect(findNearestDecalSurfacePoint(new THREE.Group(), { x: 0, y: 0, z: 0 })).toBeNull();
  });
});

describe('the Decals tab', () => {
  it('sums the pools and decals, and lists the placed decals, searched, a missing one marked', async () => {
    const id = await placeCrack();
    await placeCrack({ isJson: false });
    world.addComponent(id, ComponentType.DEBUG_DATA, { name: 'Wall crack' });
    // Off the wall: it misses, hidden until it hits
    const missing = (await applyDecalEditsAsync(
      'crack',
      { position: { x: 5, y: 0, z: 0 } },
      world
    ))!;
    decalSyncSystem(world);
    expect(readDecalSummary(world)).toEqual({
      pools: '1 (2 of 1024 places used)',
      placed: '2 (1 drawn)',
      spawned: '0',
    });
    const rows = getPlacedDecalListData('', world);
    expect(rows.map((row) => [row.itemId, row.title, row.badge, row.suffix])).toEqual([
      ['crack', 'Wall crack', 'AT', 'misses its target'],
      [expect.stringMatching(/^#\d+$/), expect.stringMatching(/^#\d+$/), 'AT', undefined],
    ]);
    expect(rows[0].description).toBe('crack on wall · decals:walls_cutout');
    // The app's disabled decal is a dimmed row with its toggle off; a missing one isn't
    expect([rows[0].toggleValues, rows[0].disabled]).toEqual([[true], false]);
    expect(missing).toBe(id);
    expect(getPlacedDecalListData('wall CRACK', world).map((row) => row.itemId)).toEqual(['crack']);
    expect(getPlacedDecalListData('nothing', world)).toEqual([]);
  });

  it("lists the live pools with their places, and the FIFO's pressure while full", () => {
    const wall = addWall();
    const pool = createDecalPool({
      id: 'prints',
      material: 'walls_cutout',
      atlas: 'walls',
      maxDecals: 2,
      world,
    });
    const spawn = () =>
      spawnDecal(pool, {
        target: wall,
        position: { x: 0, y: 1, z: 0 },
        normal: { x: 0, y: 0, z: 1 },
        source: { kind: 'ATLAS', cell: 'crack' },
      });
    spawn();
    const row = () => getPoolListData(performance.now(), world).find((r) => r.itemId === 'prints')!;
    expect(row()).toMatchObject({
      suffix: '1 of 2',
      description: '0 placed, 1 spawned · walls_cutout',
    });
    spawn();
    expect(row().suffix).toBe('2 of 2, full');
    // Full and taking the oldest's place: the warning and the rate
    spawn();
    spawn();
    const pressed = getPoolListData(performance.now() + 1000, world).find(
      (r) => r.itemId === 'prints'
    )!;
    expect(pressed.icon).toBe('warning');
    expect(pressed.suffix).toMatch(/^2 of 2, FIFO \d+\.\d\/s$/);
    expect(pressed.tooltip).toMatch(/^2 spawns took the oldest decal's place/);
    pool.dispose();
    expect(
      getPoolListData(performance.now(), world).find((r) => r.itemId === 'prints')
    ).toBeUndefined();
  });
});
