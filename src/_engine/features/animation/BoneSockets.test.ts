import * as THREE from 'three/webgpu';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType, Transform } from '../../kernel/ecs/ECSCoreComponents';
import { getBoneWorldMatrix, playClip } from './AnimationPlayer';
import {
  animationSystem,
  boneSocketSystem,
  detachInstanceSockets,
  getAnimationInstances,
  getBoneSocketList,
  setAnimationRuntime,
  trackBoneSocket,
  untrackBoneSocket,
} from './AnimationSystem';
import type { AnimationData } from './AnimationTypes';
import {
  attachToBone,
  detachFromBone,
  listInstanceAttachments,
  resolveRigSockets,
} from './BoneSockets';
import {
  createGraphTestInstance,
  graphTestRuntime,
  HUMANOID_ROLES,
} from './graph/AnimGraphTestRig';

// p386 U11: an entity attached to the test humanoid's bones (chest 1.45 m up, the left foot at
// 0.1, 0.05, 0 in its rest pose), placed by the socket system after the animation system.

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const sceneRig = vi.hoisted(() => ({
  roles: undefined as Record<string, string> | undefined,
  sockets: undefined as Record<string, object> | undefined,
}));
vi.mock(import('./graph/AnimGraphSceneData'), async (importOriginal) => ({
  ...(await importOriginal()),
  findSceneRigRoles: () => sceneRig.roles,
  findSceneRigSockets: () => sceneRig.sockets as never,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 16 });
let instanceId = -1;
let instance: AnimationData;
let root: THREE.Group;
let itemId = -1;
let item: THREE.Object3D;

/** An entity with an Object3D (and a `TRANSFORM`) to attach */
const createItem = () => {
  const id = world.createEntity();
  const object = new THREE.Object3D();
  world.addComponent(id, ComponentType.OBJECT3D, { value: object, _lastVersion: 0 });
  world.addComponent(id, ComponentType.TRANSFORM, new Transform());
  return { id, object };
};

/** Poses the instance (its rest, or what it plays) and places the attachments, as a frame does */
const runFrame = () => {
  instance.player.dirty = true;
  animationSystem(world, 1 / 60);
  boneSocketSystem(world);
};

const expectVector = (actual: THREE.Vector3, x: number, y: number, z: number) => {
  expect(actual.x).toBeCloseTo(x, 5);
  expect(actual.y).toBeCloseTo(y, 5);
  expect(actual.z).toBeCloseTo(z, 5);
};

beforeAll(() => {
  setAnimationRuntime(graphTestRuntime);
  // The feature's install registers these
  ECSWorld.registerComponentHooks(ComponentType.BONE_SOCKET, {
    onAddComponent: trackBoneSocket,
    onRemoveComponent: untrackBoneSocket,
    onDeleteEntity: untrackBoneSocket,
  });
  ECSWorld.registerComponentHooks(ComponentType.ANIMATION, {
    onDeleteEntity: detachInstanceSockets,
  });
});

beforeEach(() => {
  ({ id: instanceId, instance, root } = createGraphTestInstance(world, undefined, 'humanoid'));
  ({ id: itemId, object: item } = createItem());
  sceneRig.roles = undefined;
  sceneRig.sockets = undefined;
  warn.mockClear();
});

afterEach(() => {
  for (const id of [itemId, instanceId]) if (world.isAlive(id)) world.deleteEntity(id);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

describe('attachToBone', () => {
  it('places the entity at its bone after the animation, under the moved root', () => {
    root.position.set(2, 0, -1);
    expect(attachToBone(itemId, { instance: instanceId, bone: 'chest' })).toBe(true);
    runFrame();
    expectVector(item.position, 2, 1.45, -1);
    // Its TRANSFORM too, as a piece's
    const transform = world.getComponent(itemId, ComponentType.TRANSFORM)!;
    expectVector(transform.position, 2, 1.45, -1);
    expect(transform.version).toBeGreaterThan(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it('follows the pose: the bone getBoneWorldMatrix gives', () => {
    expect(attachToBone(itemId, { instance: instanceId, bone: 'footL' })).toBe(true);
    expect(playClip(instanceId, 'walk', { from: 0.5 })).toBe(true);
    runFrame();
    const foot = getBoneWorldMatrix(instanceId, 'footL', new THREE.Matrix4())!;
    const expected = new THREE.Vector3().setFromMatrixPosition(foot);
    // The stride's held foot is out of its rest place
    expect(expected.distanceTo(new THREE.Vector3(0.1, 0.05, 0))).toBeGreaterThan(0.05);
    expectVector(item.position, expected.x, expected.y, expected.z);
  });

  it('takes an offset in the bone’s space, and its parent’s space for the result', () => {
    const parent = new THREE.Group();
    parent.position.set(1, 0, 0);
    parent.add(item);
    expect(
      attachToBone(itemId, {
        instance: instanceId,
        bone: 'chest',
        offset: { position: { x: 0, y: 0, z: 0.1 }, rotation: { x: 0, y: 90, z: 0 }, scale: 2 },
      })
    ).toBe(true);
    runFrame();
    expectVector(item.position, -1, 1.45, 0.1);
    const yaw = new THREE.Euler().setFromQuaternion(item.quaternion);
    expect(THREE.MathUtils.radToDeg(yaw.y)).toBeCloseTo(90, 4);
    expectVector(item.scale, 2, 2, 2);
  });

  it('finds a rig’s socket, its role in the rig’s roles, and puts the call’s offset after it', () => {
    sceneRig.roles = HUMANOID_ROLES;
    sceneRig.sockets = {
      weaponR: {
        role: 'SPINE_3',
        position: { x: 0.1, y: 0, z: 0 },
        rotation: { x: 0, y: 90, z: 0 },
      },
    };
    expect(
      attachToBone(itemId, {
        instance: instanceId,
        socket: 'weaponR',
        offset: { position: { x: 0, y: 0, z: 0.2 } },
      })
    ).toBe(true);
    runFrame();
    // The call's +z turned 90° by the socket's: +x
    expectVector(item.position, 0.3, 1.45, 0);
    expect(world.getComponent(itemId, ComponentType.BONE_SOCKET)?.name).toBe('weaponR');
  });

  it('finds a bone by role', () => {
    sceneRig.roles = HUMANOID_ROLES;
    expect(attachToBone(itemId, { instance: instanceId, role: 'LEFT_FOOT' })).toBe(true);
    runFrame();
    expectVector(item.position, 0.1, 0.05, 0);
  });

  it('places it at once, and moves it to a new bone when attached again', () => {
    runFrame();
    expect(attachToBone(itemId, { instance: instanceId, bone: 'chest' })).toBe(true);
    expectVector(item.position, 0, 1.45, 0);
    expect(attachToBone(itemId, { instance: instanceId, bone: 'hips' })).toBe(true);
    runFrame();
    expectVector(item.position, 0, 1, 0);
    expect(getBoneSocketList(world).entityIds).toEqual([itemId]);
    expect(listInstanceAttachments(instanceId, world)).toEqual([
      { entityId: itemId, socket: expect.objectContaining({ bone: 1, name: 'hips' }) },
    ]);
  });

  it('refuses (warned) what it can’t attach', () => {
    sceneRig.roles = { HIPS: 'hips' };
    sceneRig.sockets = { back: { role: 'SPINE_3' } };
    const physical = createItem().id;
    world.addComponent(physical, ComponentType.TAG_IS_PHYSICS_OBJECT, true);
    const refusals = [
      () => attachToBone(itemId, { instance: instanceId, socket: 'nope' }),
      () => attachToBone(itemId, { instance: instanceId, socket: 'back' }),
      () => attachToBone(itemId, { instance: instanceId, role: 'HEAD' }),
      () => attachToBone(itemId, { instance: instanceId, bone: 'tail' }),
      () => attachToBone(itemId, { instance: instanceId, bone: 11 }),
      () => attachToBone(itemId, { instance: instanceId, bone: 'chest', role: 'HIPS' }),
      () => attachToBone(itemId, { instance: instanceId }),
      () => attachToBone(itemId, { instance: physical, bone: 'chest' }),
      () => attachToBone(physical, { instance: instanceId, bone: 'chest' }),
      () => attachToBone(instanceId, { instance: instanceId, bone: 'chest' }),
      () => attachToBone(999, { instance: instanceId, bone: 'chest' }),
    ];
    for (const refusal of refusals) expect(refusal()).toBe(false);
    expect(warn.mock.calls.map(([message]) => message)).toEqual([
      expect.stringContaining('has no socket "nope"'),
      expect.stringContaining("the socket \"back\"'s role SPINE_3 isn't in the rig's roles"),
      expect.stringContaining("the role HEAD isn't in the instance's roles"),
      expect.stringContaining('has no bone "tail"'),
      expect.stringContaining('no bone 11 in the rig (11 bones)'),
      expect.stringContaining('give one of socket, role or bone'),
      expect.stringContaining('give one of socket, role or bone'),
      expect.stringContaining("isn't an animated instance"),
      expect.stringContaining('has a physics body'),
      expect.stringContaining("it's the instance itself"),
      expect.stringContaining("isn't alive or has no Object3D"),
    ]);
    expect(getBoneSocketList(world).entityIds).toEqual([]);
    world.deleteEntity(physical);
  });
});

describe('resolveRigSockets', () => {
  it("resolves the scene's rig, or the one given, leaving out what isn't in the rig", () => {
    sceneRig.roles = { HIPS: 'hips' };
    sceneRig.sockets = { belt: { role: 'HIPS' }, back: { role: 'SPINE_3' } };
    expect(resolveRigSockets(instance).map(({ name }) => name)).toEqual(['belt']);
    const given = resolveRigSockets(instance, {
      roles: { SPINE_3: 'chest' },
      sockets: {
        back: { role: 'SPINE_3', position: { x: 0, y: 1, z: 0 } },
        tail: { bone: 'tail' },
      },
    });
    expect(given.map(({ name, bone }) => [name, instance.rig.names[bone]])).toEqual([
      ['back', 'chest'],
    ]);
    expect(given[0].offset[13]).toBe(1);
    expect(resolveRigSockets(instance, {})).toEqual([]);
  });
});

describe('detaching', () => {
  it('detachFromBone leaves it where it was', () => {
    attachToBone(itemId, { instance: instanceId, bone: 'chest' });
    runFrame();
    expect(detachFromBone(itemId)).toBe(true);
    expect(detachFromBone(itemId)).toBe(false);
    root.position.set(5, 0, 0);
    runFrame();
    expectVector(item.position, 0, 1.45, 0);
    expect(getBoneSocketList(world).entityIds).toEqual([]);
  });

  it('the instance’s delete detaches its attachments, which stay', () => {
    attachToBone(itemId, { instance: instanceId, bone: 'chest' });
    runFrame();
    world.deleteEntity(instanceId);
    expect(world.isAlive(itemId)).toBe(true);
    expect(world.hasComponent(itemId, ComponentType.BONE_SOCKET)).toBe(false);
    expect(getBoneSocketList(world).entityIds).toEqual([]);
    expectVector(item.position, 0, 1.45, 0);
  });

  it('the attachment’s delete unlists it', () => {
    attachToBone(itemId, { instance: instanceId, bone: 'chest' });
    world.deleteEntity(itemId);
    expect(getBoneSocketList(world).entityIds).toEqual([]);
    runFrame();
  });
});
