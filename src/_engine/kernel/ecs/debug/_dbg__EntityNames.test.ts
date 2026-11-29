import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';

const m = vi.hoisted(() => ({
  draws: [] as { at: number[]; text: string; color: unknown; anchor: unknown }[],
  overlays: [] as (() => void)[],
  removed: 0,
  hasView: true,
}));
vi.mock(import('../../../debug/DebugText'), async (importOriginal) => ({
  ...(await importOriginal()),
  drawDebugText: (position, text, opts) => {
    m.draws.push({
      at: [position.x, position.y, position.z],
      text,
      color: opts?.color,
      anchor: opts?.anchor,
    });
  },
  addDebugTextOverlay: (draw) => {
    m.overlays.push(draw);
    return () => {
      m.removed++;
    };
  },
}));
// The camera at the origin looking down -z: in view is in front, within the radius
vi.mock(import('../../../debug/_dbg__DebugTextView'), async (importOriginal) => ({
  ...(await importOriginal()),
  updateDebugTextView: () => m.hasView,
  isInDebugTextView: (point: THREE.Vector3, radius: number) =>
    point.z < 0 && point.length() <= radius,
}));

import { markDebugHelper } from '../../../debug/Profiler';
import { ECSWorld } from '../ECS';
import { ComponentType } from '../ECSCoreComponents';
import {
  drawEntityNames,
  ENTITY_NAMES_MAX_LABELS,
  entityNamesState,
  setEntityNamesShown,
} from './_dbg__EntityNames';

let world: ECSWorld;

/** An entity with an Object3D at (x, y, z), its app id when given */
const add = (x: number, y: number, z: number, appId?: string, parent?: THREE.Object3D) => {
  const object = new THREE.Object3D();
  object.position.set(x, y, z);
  (parent ?? root).add(object);
  const entityId = world.createEntity();
  world.addComponent(entityId, ComponentType.OBJECT3D, { value: object, _lastVersion: 0 });
  if (appId) world.addComponent(entityId, ComponentType.APP_ID, { id: appId, isFixed: true });
  return { entityId, object };
};

let root: THREE.Object3D;
/** What a render does to the matrices (the overlay's view test reads the last render's) */
const render = () => root.updateMatrixWorld(true);

describe('the Entity names overlay (p394 D4)', () => {
  beforeAll(() => {
    world = new ECSWorld({ maxEntities: 1000 });
  });

  beforeEach(() => {
    for (const [entityId] of [...world.getStorage(ComponentType.OBJECT3D)]) {
      world.deleteEntity(entityId);
    }
    root = new THREE.Object3D();
    m.draws.length = 0;
    m.hasView = true;
    entityNamesState.entityNamesRadius = 30;
  });

  test('each shown entity in view and within the radius: its fixed app id, else its Object3D’s name or #<id> (dimmer), at its world position this frame', () => {
    add(0, 1, -5, 'crate');
    // A generated app id (every entity has one) isn't a name
    const plain = add(2, 0, -10);
    expect(world.getComponent(plain.entityId, ComponentType.APP_ID)?.isFixed).toBe(false);
    add(-2, 0, -10).object.name = 'lamp';
    // Moved since the last render: drawn where it is now
    const parent = new THREE.Object3D();
    root.add(parent);
    parent.position.set(0, 0, -20);
    const child = add(1, 0, 0, 'child', parent);
    render();
    child.object.position.set(1, 2, 0);
    expect(drawEntityNames()).toBe(4);
    expect(m.draws).toEqual([
      { at: [0, 1, -5], text: 'crate', color: 0xffffff, anchor: 'BOTTOM_CENTER' },
      { at: [2, 0, -10], text: `#${plain.entityId}`, color: 0xa8a8a8, anchor: 'BOTTOM_CENTER' },
      { at: [-2, 0, -10], text: 'lamp', color: 0xa8a8a8, anchor: 'BOTTOM_CENTER' },
      { at: [1, 2, -20], text: 'child', color: 0xffffff, anchor: 'BOTTOM_CENTER' },
    ]);
    // The same string object each frame
    const first = m.draws[1].text;
    m.draws.length = 0;
    drawEntityNames();
    expect(m.draws[1].text).toBe(first);
  });

  test('left out: behind the camera, past the radius, hidden, a debug helper; nothing without a view', () => {
    add(0, 0, 5, 'behind');
    add(0, 0, -40, 'far');
    add(0, 0, -5, 'hidden').object.visible = false;
    markDebugHelper(add(0, 0, -5, 'helper').object);
    add(0, 0, -5, 'shown');
    // Not rendered yet: a new entity is labelled from the frame after its first render
    expect(drawEntityNames()).toBe(0);
    render();
    expect(drawEntityNames()).toBe(1);
    expect(m.draws.map((draw) => draw.text)).toEqual(['shown']);
    // A larger radius reaches the far one
    entityNamesState.entityNamesRadius = 50;
    m.draws.length = 0;
    drawEntityNames();
    expect(m.draws.map((draw) => draw.text)).toEqual(['far', 'shown']);
    m.hasView = false;
    expect(drawEntityNames()).toBe(0);
  });

  test('512 labels a frame at most', () => {
    for (let i = 0; i < ENTITY_NAMES_MAX_LABELS + 10; i++) add(0, 0, -1, `e${i}`);
    render();
    expect(drawEntityNames()).toBe(ENTITY_NAMES_MAX_LABELS);
  });

  test('shown and hidden: one overlay added, removed once', () => {
    const before = m.overlays.length;
    setEntityNamesShown(true);
    setEntityNamesShown(true);
    expect(m.overlays.length).toBe(before + 1);
    expect(m.overlays[before]).toBe(drawEntityNames);
    expect(entityNamesState.entityNames).toBe(true);
    setEntityNamesShown(false);
    setEntityNamesShown(false);
    expect(m.removed).toBe(1);
    expect(entityNamesState.entityNames).toBe(false);
  });
});
