import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';

const m = vi.hoisted(() => ({
  draws: [] as { at: number[]; text: string; color: unknown }[],
  overlays: [] as (() => void)[],
  removed: 0,
  workerTarget: 'MAIN_THREAD',
  flags: new Map<number, number>(),
  tracked: [] as number[][],
}));
vi.mock(import('../../../debug/DebugText'), async (importOriginal) => ({
  ...(await importOriginal()),
  drawDebugText: (position, text, opts) => {
    m.draws.push({ at: [position.x, position.y, position.z], text, color: opts?.color });
  },
  addDebugTextOverlay: (draw) => {
    m.overlays.push(draw);
    return () => {
      m.removed++;
    };
  },
}));
vi.mock(import('../../../debug/_dbg__DebugTextView'), async (importOriginal) => ({
  ...(await importOriginal()),
  updateDebugTextView: () => true,
  isInDebugTextView: (point: THREE.Vector3, radius: number) =>
    point.z < 0 && point.length() <= radius,
}));
vi.mock(
  import('./_dbg__PhysicsDebugDraw'),
  () =>
    ({
      _getTrackedBodyFlags: (bodyId: number) => m.flags.get(bodyId) ?? 0,
      _setExtraTrackedBodies: (ids: readonly number[]) => {
        m.tracked.push([...ids]);
      },
      getWireframeColors: () => ({
        tierDisabled: 1,
        tierStatic: 2,
        disabled: 3,
        sensor: 4,
        sleeping: 5,
        kinematic: 6,
        fixed: 7,
        awake: 8,
      }),
    }) as never
);
vi.mock(import('../PhysicsState'), async (importOriginal) => ({
  ...(await importOriginal()),
  getPhysicsState: () => ({ workerTarget: m.workerTarget }) as never,
}));

import { toDebugTextColor } from '../../../debug/_dbg__DebugTextView';
import { ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType, Transform } from '../../../kernel/ecs/ECSCoreComponents';
import { DebugBodyFlag } from '../PhysicsDebugStateBuffer';
import type { RigidBodyAPI } from '../types/PhysicsBodyTypes';
import { drawBodyNames, setBodyNamesShown } from './_dbg__PhysicsBodyNames';

let world: ECSWorld;

type BodyState = { enabled?: boolean; sleeping?: boolean; kinematic?: boolean; fixed?: boolean };
const fakeBody = (id: number, state: BodyState = {}) =>
  ({
    id,
    isEnabledSync: () => state.enabled ?? true,
    isSleepingSync: () => state.sleeping ?? false,
    isKinematicSync: () => state.kinematic ?? false,
    isFixedSync: () => state.fixed ?? false,
  }) as unknown as RigidBodyAPI;

/** A physics entity: colliders, a body when given, at z -5 + `i`'s step left (an Object3D unless
 * headless) */
const addBody = (
  i: number,
  body?: RigidBodyAPI,
  opts: { name?: string; appId?: string; headless?: boolean } = {}
) => {
  const entityId = world.createEntity();
  const position = new THREE.Vector3(-i, 0, -5);
  if (opts.headless) {
    const transform = new Transform();
    transform.position.copy(position);
    world.addComponent(entityId, ComponentType.TRANSFORM, transform);
  } else {
    const object = new THREE.Object3D();
    object.position.copy(position);
    object.name = opts.name ?? '';
    world.addComponent(entityId, ComponentType.OBJECT3D, { value: object, _lastVersion: 0 });
  }
  if (opts.appId) {
    world.addComponent(entityId, ComponentType.APP_ID, { id: opts.appId, isFixed: true });
  }
  world.addComponent(entityId, ComponentType.COLLIDER, []);
  if (body) world.addComponent(entityId, ComponentType.BODY_DYNAMIC_VISUAL, body);
  return entityId;
};

describe('the bodies’ names overlay (p394 D4)', () => {
  beforeAll(() => {
    world = new ECSWorld({ maxEntities: 100 });
  });

  beforeEach(() => {
    for (const entityId of [...world.getStorage(ComponentType.COLLIDER).keys()]) {
      world.deleteEntity(entityId);
    }
    m.draws.length = 0;
    m.tracked.length = 0;
    m.flags.clear();
    m.workerTarget = 'MAIN_THREAD';
  });

  test('MAIN_THREAD: each body’s name and state from its getters, in the wireframes’ colour', () => {
    addBody(0, fakeBody(1), { appId: 'crate' });
    addBody(1, fakeBody(2, { sleeping: true }), { name: 'barrel' });
    const plain = addBody(2, fakeBody(3, { kinematic: true }));
    addBody(3, fakeBody(4, { enabled: false }));
    addBody(4, fakeBody(5, { fixed: true }), { headless: true, name: 'unused' });
    // Colliders without a body
    addBody(5, undefined, { name: 'wall' });
    // Behind the camera
    const behind = addBody(6, fakeBody(7));
    world.getComponent(behind, ComponentType.OBJECT3D)!.value.position.z = 5;
    expect(drawBodyNames()).toBe(6);
    expect(m.draws).toEqual([
      { at: [-0, 0, -5], text: 'crate\nawake', color: toDebugTextColor(8) },
      { at: [-1, 0, -5], text: 'barrel\nsleeping', color: toDebugTextColor(5) },
      { at: [-2, 0, -5], text: `#${plain}\nkinematic`, color: toDebugTextColor(6) },
      {
        at: [-3, 0, -5],
        text: expect.stringMatching(/^#\d+\ndisabled$/),
        color: toDebugTextColor(3),
      },
      { at: [-4, 0, -5], text: expect.stringMatching(/^#\d+\nfixed$/), color: toDebugTextColor(7) },
      { at: [-5, 0, -5], text: 'wall\nfixed', color: toDebugTextColor(7) },
    ]);
    // Nothing tracked on MAIN_THREAD
    expect(m.tracked).toEqual([]);
    // The same text object while nothing changed
    const first = m.draws[0].text;
    m.draws.length = 0;
    drawBodyNames();
    expect(m.draws[0].text).toBe(first);
  });

  test('a tier’s state over the body’s', () => {
    const disabled = addBody(0, fakeBody(1), { appId: 'a' });
    const frozen = addBody(1, fakeBody(2), { appId: 'b' });
    const tier = (target: number, value: 'DISABLED' | 'STATIC') =>
      world.addComponent(target, ComponentType.PHYSICS_SIM_TIER, {
        tier: value,
        target: value,
      } as never);
    tier(disabled, 'DISABLED');
    tier(frozen, 'STATIC');
    drawBodyNames();
    expect(m.draws.map((draw) => [draw.text, draw.color])).toEqual([
      ['a\ntier: disabled', toDebugTextColor(1)],
      ['b\ntier: static', toDebugTextColor(2)],
    ]);
  });

  test('WORKER_THREAD: the tracked flags (? until written), the bodies tracked again only when they change', () => {
    m.workerTarget = 'WORKER_THREAD';
    addBody(0, fakeBody(10), { appId: 'a' });
    addBody(1, fakeBody(11), { appId: 'b' });
    addBody(2, undefined, { appId: 'c' });
    m.flags.set(10, DebugBodyFlag.VALID | DebugBodyFlag.ENABLED | DebugBodyFlag.SLEEPING);
    drawBodyNames();
    expect(m.tracked).toEqual([[10, 11]]);
    expect(m.draws.map((draw) => [draw.text, draw.color])).toEqual([
      ['a\nsleeping', toDebugTextColor(5)],
      ['b\n?', 0xa8a8a8],
      ['c\nfixed', toDebugTextColor(7)],
    ]);
    drawBodyNames();
    expect(m.tracked).toHaveLength(1);
    addBody(3, fakeBody(12), { appId: 'd' });
    drawBodyNames();
    expect(m.tracked).toEqual([
      [10, 11],
      [10, 11, 12],
    ]);
  });

  test('shown and hidden: one overlay; hidden, the extra tracking cleared', () => {
    const before = m.overlays.length;
    setBodyNamesShown(true);
    setBodyNamesShown(true);
    expect(m.overlays.length).toBe(before + 1);
    setBodyNamesShown(false);
    expect(m.removed).toBe(1);
    expect(m.tracked).toEqual([[]]);
  });
});
