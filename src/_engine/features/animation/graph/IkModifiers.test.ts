import v8 from 'node:v8';
import vm from 'node:vm';
import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { playClip } from '../AnimationPlayer';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import { attachToBone } from '../BoneSockets';
import type { AnimationData } from '../AnimationTypes';
import { defineAnimGraph, setAnimationFact, setAnimationGraphAsync } from './AnimGraphApi';
import { MODIFIER_VALUE } from './AnimGraphSeam';
import type {
  AnimChainIkDef,
  AnimGraphDef,
  AnimModifierDef,
  AnimTwoBonePoleDef,
} from './AnimGraphTypes';
import {
  CHAIN,
  createGraphTestInstance,
  graphTestRuntime,
  HUMANOID,
  HUMANOID_ROLES,
} from './AnimGraphTestRig';
import { getAnimationTarget, setAnimationTarget } from './AnimTargetApi';

// p401 Phase 3: the IK modifiers through the animation system as a game runs them, on the test
// humanoid's left leg (TWO_BONE_IK, by role) and the test chain (CHAIN_IK, by bone name). Phase 6:
// no allocation in their frames, every target source at once.

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;

/** The entities a test made beside the instance, deleted after it */
const extras: number[] = [];

afterEach(() => {
  world.deleteEntity(entityId);
  for (const id of extras.splice(0)) if (world.isAlive(id)) world.deleteEntity(id);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

/** One AnimState holding `slot`'s clip, `modifiers` (each at the Fact `w`'s weight unless it has
 * its own), the targets `reach` (a point) and `grip` (a transform), and a layer `over` at the
 * Fact `on` */
const holdingGraph = (slot: string, modifiers: readonly AnimModifierDef[]): AnimGraphDef =>
  defineAnimGraph({
    facts: { w: { type: 'NUMBER', default: 1 }, on: { type: 'NUMBER', default: 1 } },
    targets: { reach: { type: 'POINT' }, grip: { type: 'TRANSFORM' }, knee: { type: 'POINT' } },
    layers: [
      { name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot } }] },
      {
        name: 'over',
        weight: 'on',
        entry: 'hold',
        states: [{ name: 'hold', motion: { slot } }],
      },
    ],
    modifiers: modifiers.map((modifier) => ({ weight: 'w', ...modifier })),
  });

const frame = () => animationSystem(world, 1 / 60);
const rootMatrix = () => {
  root.updateWorldMatrix(true, false);
  return root.matrixWorld;
};
const matrixOf = (bone: number) => new THREE.Matrix4().fromArray(data.worldMatrices, bone * 16);
/** A bone's position in the world (the root's world matrix × its own) */
const worldPositionOf = (bone: number) =>
  new THREE.Vector3().setFromMatrixPosition(matrixOf(bone)).applyMatrix4(rootMatrix());
const rotationOf = (bone: number) => new THREE.Quaternion().setFromRotationMatrix(matrixOf(bone));
const values = (m: number) => data.graph!.modifiers[m].values;
const point = (x: number, y: number, z: number) => ({ position: { x, y, z } });

describe('TWO_BONE_IK', () => {
  beforeEach(() => {
    setAnimationRuntime(graphTestRuntime);
    ({
      id: entityId,
      instance: data,
      root,
    } = createGraphTestInstance(world, undefined, 'humanoid'));
    warn.mockClear();
  });

  const LEG: AnimModifierDef = {
    type: 'TWO_BONE_IK',
    root: 'LEFT_UPPER_LEG',
    mid: 'LEFT_LOWER_LEG',
    end: 'LEFT_FOOT',
    target: 'reach',
  };
  const attach = async (modifiers: readonly AnimModifierDef[]) =>
    setAnimationGraphAsync(entityId, holdingGraph('walk', modifiers), {
      clips: { walk: 'walk' },
      roles: HUMANOID_ROLES,
    });

  test('the foot follows a moving target in the world; unset, the clip shows', async () => {
    expect(await attach([LEG])).toBe(true);
    frame();
    const clipFoot = worldPositionOf(HUMANOID.footL);
    // Unset: nothing, at weight 0
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBe(0);
    expect(values(0)[MODIFIER_VALUE.IK_MISS]).toBeNaN();

    const reach = point(0.1, 0.2, 0.25);
    expect(setAnimationTarget(entityId, 'reach', reach)).toBe(true);
    frame();
    expect(
      worldPositionOf(HUMANOID.footL).distanceTo(new THREE.Vector3(0.1, 0.2, 0.25))
    ).toBeLessThan(1e-4);
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBe(1);
    expect(values(0)[MODIFIER_VALUE.IK_MISS]).toBeCloseTo(0, 5);
    // Moved: followed the next frame
    reach.position.z = -0.1;
    reach.position.y = 0.3;
    setAnimationTarget(entityId, 'reach', reach);
    frame();
    expect(
      worldPositionOf(HUMANOID.footL).distanceTo(new THREE.Vector3(0.1, 0.3, -0.1))
    ).toBeLessThan(1e-4);
    const at = { x: 0, y: 0, z: 0 };
    expect(getAnimationTarget(entityId, 'reach', at)).toBe(true);
    expect(at).toEqual({ x: 0.1, y: 0.3, z: -0.1 });

    // The body moves and turns: the target holds in the world
    root.position.set(0.3, 0, 0.1);
    root.rotation.y = 0.4;
    frame();
    expect(
      worldPositionOf(HUMANOID.footL).distanceTo(new THREE.Vector3(0.1, 0.3, -0.1))
    ).toBeLessThan(1e-4);

    // Past the reach: straight at it, the miss the rest
    setAnimationTarget(entityId, 'reach', point(0.3, -1, 0.1));
    frame();
    expect(values(0)[MODIFIER_VALUE.IK_MISS]).toBeGreaterThan(0.05);

    // Null: the clip again
    root.position.set(0, 0, 0);
    root.rotation.y = 0;
    expect(setAnimationTarget(entityId, 'reach', null)).toBe(true);
    frame();
    expect(worldPositionOf(HUMANOID.footL).distanceTo(clipFoot)).toBeLessThan(1e-5);
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBe(0);
    expect(getAnimationTarget(entityId, 'reach', at)).toBe(false);
  });

  test('the weight and its layer’s blend the rotations from the clip’s toward the solve’s', async () => {
    expect(await attach([{ ...LEG, layer: 'over' }])).toBe(true);
    const target = new THREE.Vector3(0.1, 0.2, 0.25);
    setAnimationTarget(entityId, 'reach', point(target.x, target.y, target.z));
    setAnimationFact(entityId, 'w', 0);
    frame();
    const clipDistance = worldPositionOf(HUMANOID.footL).distanceTo(target);
    expect(clipDistance).toBeGreaterThan(0.1);

    setAnimationFact(entityId, 'w', 0.5);
    frame();
    const half = worldPositionOf(HUMANOID.footL).distanceTo(target);
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBe(0.5);
    expect(half).toBeGreaterThan(0.01);
    expect(half).toBeLessThan(clipDistance);
    // The layer at half: the same as the modifier's half
    setAnimationFact(entityId, 'w', 1);
    setAnimationFact(entityId, 'on', 0.5);
    frame();
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBe(0.5);
    expect(worldPositionOf(HUMANOID.footL).distanceTo(target)).toBeCloseTo(half, 6);
    setAnimationFact(entityId, 'on', 0);
    frame();
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBe(0);
  });

  test('a pole turns the knee; matchRotation gives the foot the target’s rotation', async () => {
    const knee = async (pole: AnimTwoBonePoleDef) => {
      expect(await attach([{ ...LEG, pole }])).toBe(true);
      setAnimationTarget(entityId, 'reach', point(0.1, 0.4, 0));
      setAnimationTarget(entityId, 'knee', point(0.1, 0.7, -1));
      frame();
      return worldPositionOf(HUMANOID.lowerL).z;
    };
    // The target straight under the hip: the knee bends forward (its pole) or back
    expect(await knee({ direction: [0, 0, 1] })).toBeGreaterThan(0.1);
    expect(await knee({ direction: [0, 0, -1] })).toBeLessThan(-0.1);
    expect(await knee({ target: 'knee' })).toBeLessThan(-0.1);

    const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 0.5, 0));
    expect(await attach([{ ...LEG, target: 'grip', matchRotation: true }])).toBe(true);
    setAnimationTarget(entityId, 'grip', { position: { x: 0.1, y: 0.3, z: 0.1 }, rotation });
    frame();
    expect(rotationOf(HUMANOID.footL).angleTo(rotation)).toBeLessThan(1e-3);
    // A TRANSFORM target without a rotation is refused, warned
    expect(setAnimationTarget(entityId, 'grip', point(0, 0, 0))).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('a TRANSFORM target takes a rotation')
    );
  });

  test('refused: a role the rig lacks, bones out of order; the target calls’ refusals', async () => {
    const { LEFT_FOOT, ...withoutFoot } = HUMANOID_ROLES;
    expect(LEFT_FOOT).toBe('footL');
    const graph = holdingGraph('walk', [LEG]);
    expect(
      await setAnimationGraphAsync(entityId, graph, { clips: { walk: 'walk' }, roles: withoutFoot })
    ).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('modifiers[0] (TWO_BONE_IK) needs the bone role LEFT_FOOT')
    );
    expect(await attach([{ ...LEG, mid: 'LEFT_FOOT', end: 'LEFT_LOWER_LEG' }])).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("its root, mid and end bones aren't each below the one before")
    );
    // By name: the rig's own bones
    expect(await attach([{ ...LEG, root: 'upperR', mid: 'lowerR', end: 'footR' }])).toBe(true);
    expect(setAnimationTarget(entityId, 'nope', point(0, 0, 0))).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("the graph doesn't declare it"));
    expect(setAnimationTarget(entityId, 'reach', point(NaN, 0, 0))).toBe(false);
  });
});

describe('targets on entities and bones', () => {
  beforeEach(() => {
    setAnimationRuntime(graphTestRuntime);
    ({
      id: entityId,
      instance: data,
      root,
    } = createGraphTestInstance(world, undefined, 'humanoid'));
    warn.mockClear();
  });

  const LEG: AnimModifierDef = {
    type: 'TWO_BONE_IK',
    root: 'LEFT_UPPER_LEG',
    mid: 'LEFT_LOWER_LEG',
    end: 'LEFT_FOOT',
    target: 'reach',
  };
  const attach = async () =>
    setAnimationGraphAsync(entityId, holdingGraph('walk', [LEG]), {
      clips: { walk: 'walk' },
      roles: HUMANOID_ROLES,
    });
  /** An entity with an Object3D at a world position */
  const createObject = (x: number, y: number, z: number) => {
    const id = world.createEntity();
    extras.push(id);
    const object = new THREE.Group();
    object.position.set(x, y, z);
    world.addComponent(id, ComponentType.OBJECT3D, { value: object, _lastVersion: 0 });
    return { id, object };
  };
  const offset = { position: { x: 0, y: 0.1, z: 0 } };

  test('an entity: its Object3D × the offset, followed as it moves; deleted, unset', async () => {
    expect(await attach()).toBe(true);
    const { id, object } = createObject(0.1, 0.2, 0.2);
    expect(setAnimationTarget(entityId, 'reach', { entity: id, offset })).toBe(true);
    expect(data.graph!.lateTargets).toBe(1);
    frame();
    expect(
      worldPositionOf(HUMANOID.footL).distanceTo(new THREE.Vector3(0.1, 0.3, 0.2))
    ).toBeLessThan(1e-4);
    // Turned: the offset turns with it
    object.position.set(0.1, 0.4, 0);
    object.rotation.x = Math.PI / 2;
    frame();
    expect(
      worldPositionOf(HUMANOID.footL).distanceTo(new THREE.Vector3(0.1, 0.4, 0.1))
    ).toBeLessThan(1e-4);
    const at = { x: 0, y: 0, z: 0 };
    expect(getAnimationTarget(entityId, 'reach', at)).toBe(true);
    expect(
      new THREE.Vector3(at.x, at.y, at.z).distanceTo(new THREE.Vector3(0.1, 0.4, 0.1))
    ).toBeLessThan(1e-9);

    world.deleteEntity(id);
    frame();
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBe(0);
    // Back to the world: no longer late
    setAnimationTarget(entityId, 'reach', point(0, 0.3, 0));
    expect(data.graph!.lateTargets).toBe(0);
    // Refused: an entity without an Object3D
    const bare = world.createEntity();
    extras.push(bare);
    expect(setAnimationTarget(entityId, 'reach', { entity: bare })).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("isn't alive or has no Object3D"));
  });

  test('a bone of this instance: its pose of this frame × the offset', async () => {
    expect(await attach()).toBe(true);
    root.position.set(0.5, 0, 0.5);
    root.rotation.y = 0.7;
    expect(
      setAnimationTarget(entityId, 'reach', {
        role: 'RIGHT_FOOT',
        offset: { position: { x: 0.2, y: 0.25, z: 0 } },
      })
    ).toBe(true);
    expect(data.graph!.lateTargets).toBe(0);
    frame();
    const expected = new THREE.Vector3(0.2, 0.25, 0)
      .applyMatrix4(matrixOf(HUMANOID.footR))
      .applyMatrix4(rootMatrix());
    expect(worldPositionOf(HUMANOID.footL).distanceTo(expected)).toBeLessThan(1e-4);
    expect(setAnimationTarget(entityId, 'reach', { role: 'LEFT_HAND' })).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('the role LEFT_HAND'));
  });

  test("another instance's bone: its pose of this frame, posed after it", async () => {
    expect(await attach()).toBe(true);
    // Made after this one, so first in no pass: the second pass reads its pose of this frame
    const other = createGraphTestInstance(world, undefined, 'character');
    extras.push(other.id);
    other.root.position.set(0, 0.3, 0.2);
    expect(playClip(other.id, 'walk', { loop: 'LOOP' })).toBe(true);
    // The leg's end (it turns 0-90° over a second): it moves every frame
    const legEnd = { position: { x: 0, y: -0.5, z: 0 } };
    expect(
      setAnimationTarget(entityId, 'reach', { instance: other.id, bone: 'leg', offset: legEnd })
    ).toBe(true);
    expect(data.graph!.lateTargets).toBe(1);
    for (let i = 0; i < 3; i++) {
      frame();
      other.root.updateWorldMatrix(true, false);
      const expected = new THREE.Vector3(0, -0.5, 0)
        .applyMatrix4(new THREE.Matrix4().fromArray(other.instance.worldMatrices, 3 * 16))
        .applyMatrix4(other.root.matrixWorld);
      expect(worldPositionOf(HUMANOID.footL).distanceTo(expected)).toBeLessThan(1e-4);
    }
    // The other instance deleted: unset
    world.deleteEntity(other.id);
    getAnimationInstances(world).entityIds.splice(1);
    getAnimationInstances(world).data.splice(1);
    frame();
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBe(0);
    expect(setAnimationTarget(entityId, 'reach', { instance: other.id, bone: 'leg' })).toBe(false);
  });

  test('an item held on a bone of this instance: read at its socket in this frame’s pose', async () => {
    expect(await attach()).toBe(true);
    const { id, object } = createObject(0, 0, 0);
    expect(
      attachToBone(id, {
        instance: entityId,
        role: 'RIGHT_FOOT',
        offset: { position: { x: 0.2, y: 0, z: 0 } },
      })
    ).toBe(true);
    expect(setAnimationTarget(entityId, 'reach', { entity: id, offset })).toBe(true);
    root.position.set(-0.4, 0, 0.2);
    // Its Object3D holds where the socket writer last put it: not what the target reads
    object.position.set(9, 9, 9);
    frame();
    const expected = new THREE.Vector3(0.2, 0.1, 0)
      .applyMatrix4(matrixOf(HUMANOID.footR))
      .applyMatrix4(rootMatrix());
    expect(worldPositionOf(HUMANOID.footL).distanceTo(expected)).toBeLessThan(1e-4);
  });
});

describe('CHAIN_IK', () => {
  beforeEach(() => {
    setAnimationRuntime(graphTestRuntime);
    ({ id: entityId, instance: data, root } = createGraphTestInstance(world, undefined, 'chain'));
    warn.mockClear();
  });

  const attachChain = async (
    modifier: Partial<AnimChainIkDef>,
    opts: Parameters<typeof setAnimationGraphAsync>[2] = {}
  ) =>
    setAnimationGraphAsync(
      entityId,
      holdingGraph('still', [
        {
          type: 'CHAIN_IK',
          from: 'link1',
          to: 'link4',
          solver: 'FABRIK',
          target: 'reach',
          ...modifier,
        },
      ]),
      { clips: { still: 'still' }, ...opts }
    );

  /** A point in a bone's frame, in the world */
  const worldPointOf = (bone: number, x: number, y: number, z: number) =>
    new THREE.Vector3(x, y, z).applyMatrix4(matrixOf(bone)).applyMatrix4(rootMatrix());

  test.each(['FABRIK', 'CCD'] as const)(
    '%s: the end reaches a moving target, by bone names, without roles',
    async (solver) => {
      expect(await attachChain({ solver, iterations: 50, tolerance: 1e-4 })).toBe(true);
      const target = new THREE.Vector3(0.4, 0.6, 0.2);
      setAnimationTarget(entityId, 'reach', point(target.x, target.y, target.z));
      frame();
      expect(worldPositionOf(CHAIN.link4).distanceTo(target)).toBeLessThan(2e-4);
      expect(values(0)[MODIFIER_VALUE.IK_MISS]).toBeLessThan(1e-4);
      expect(values(0)[MODIFIER_VALUE.IK_ITERATIONS]).toBeGreaterThan(0);
      // The base, above the chain, isn't turned
      expect(rotationOf(CHAIN.base).angleTo(new THREE.Quaternion())).toBeLessThan(1e-6);
      target.set(-0.3, 0.5, -0.3);
      setAnimationTarget(entityId, 'reach', point(target.x, target.y, target.z));
      frame();
      expect(worldPositionOf(CHAIN.link4).distanceTo(target)).toBeLessThan(2e-4);
    }
  );

  test('a tip: a point in the end’s frame, or a socket of the rig on it', async () => {
    const target = new THREE.Vector3(0.5, 0.7, 0);
    expect(await attachChain({ tip: [0, 0.25, 0], iterations: 50, tolerance: 1e-4 })).toBe(true);
    setAnimationTarget(entityId, 'reach', point(target.x, target.y, target.z));
    frame();
    expect(worldPointOf(CHAIN.link4, 0, 0.25, 0).distanceTo(target)).toBeLessThan(2e-4);

    const sockets = { grip: { bone: 'link4', position: { x: 0, y: 0.25, z: 0 } } };
    expect(
      await attachChain(
        { solver: 'CCD', tip: 'grip', iterations: 50, tolerance: 1e-4 },
        { sockets }
      )
    ).toBe(true);
    setAnimationTarget(entityId, 'reach', point(target.x, target.y, target.z));
    frame();
    expect(worldPointOf(CHAIN.link4, 0, 0.25, 0).distanceTo(target)).toBeLessThan(2e-4);
  });

  test('the rig’s limits hold its joints: a hinge stays on its axis and in its range', async () => {
    // Every link a hinge about x within ±30°: the chain bends in the y-z plane only
    const hinge = { hinge: 'X', twist: [-30, 30] } as const;
    const limits = { link1: hinge, link2: hinge, link3: hinge, link4: hinge };
    expect(await attachChain({ solver: 'CCD', iterations: 30 }, { limits })).toBe(true);
    // A target off the plane and past what ±30° a joint bends to
    setAnimationTarget(entityId, 'reach', point(0.3, 0.3, 0.5));
    frame();
    for (const bone of [CHAIN.link1, CHAIN.link2, CHAIN.link3, CHAIN.link4]) {
      const local = new THREE.Quaternion().fromArray(data.pose, bone * 10 + 3);
      // About x alone, within 30°
      expect(Math.abs(local.y) + Math.abs(local.z)).toBeLessThan(1e-6);
      expect(2 * Math.asin(Math.abs(local.x))).toBeLessThanOrEqual((30 * Math.PI) / 180 + 1e-6);
    }
    expect(worldPositionOf(CHAIN.link4).x).toBeCloseTo(0, 6);
    expect(values(0)[MODIFIER_VALUE.IK_MISS]).toBeGreaterThan(0.1);
  });

  test('refused: a bone the rig lacks, a role without roles, from not above to, a tip’s socket', async () => {
    expect(await attachChain({ to: 'link9' })).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(
        'modifiers[0] (CHAIN_IK) names the bone "link9", which the rig hasn\'t'
      )
    );
    expect(await attachChain({ from: 'SPINE_1' })).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('needs the bone role SPINE_1'));
    expect(await attachChain({ from: 'link3', to: 'link2' })).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("its to bone isn't from or below it")
    );
    expect(await attachChain({ tip: 'grip' })).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('its tip names the socket "grip", which the rig\'s sockets haven\'t')
    );
    const sockets = { grip: { bone: 'link3' } };
    expect(await attachChain({ tip: 'grip' }, { sockets })).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(
        'its tip\'s socket "grip" is on "link3", not on the chain\'s end "link4"'
      )
    );
    // One bone: from and to the same, turned by its tip
    expect(await attachChain({ from: 'link4', tip: [0, 0.25, 0] })).toBe(true);
    expect(data.graph!.modifiers[0].bones).toEqual(Int16Array.of(CHAIN.link4));
  });
});

describe('no allocation', () => {
  const FRAMES = 10_000;
  /** The heap's growth over `FRAMES` frames after as many to warm up, collected before (`gc`
   * exposed) */
  const measure = (frameOnce: (i: number) => void) => {
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as () => void;
    for (let i = 0; i < FRAMES; i++) frameOnce(i);
    gc();
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < FRAMES; i++) frameOnce(i);
    return process.memoryUsage().heapUsed - before;
  };
  // A boxed double a frame would be 10 000 × 16 B: 160 KB
  const MAX_GROWTH = 64 * 1024;

  test('the IK modifiers add nothing to a frame: every target source, both chain solvers, blended', async () => {
    setAnimationRuntime(graphTestRuntime);
    ({
      id: entityId,
      instance: data,
      root,
    } = createGraphTestInstance(world, undefined, 'humanoid'));
    const chain = createGraphTestInstance(world, undefined, 'chain');
    extras.push(chain.id);
    const item = world.createEntity();
    extras.push(item);
    const object = new THREE.Group();
    world.addComponent(item, ComponentType.OBJECT3D, { value: object, _lastVersion: 0 });
    // The humanoid: the left leg to a moving world point, its knee to a bone of its own; the right
    // leg to an entity, turned as it is
    expect(
      await setAnimationGraphAsync(
        entityId,
        holdingGraph('walk', [
          {
            type: 'TWO_BONE_IK',
            root: 'LEFT_UPPER_LEG',
            mid: 'LEFT_LOWER_LEG',
            end: 'LEFT_FOOT',
            target: 'reach',
            pole: { target: 'knee' },
            softReach: 0.05,
          },
          {
            type: 'TWO_BONE_IK',
            root: 'RIGHT_UPPER_LEG',
            mid: 'RIGHT_LOWER_LEG',
            end: 'RIGHT_FOOT',
            target: 'grip',
            matchRotation: true,
          },
        ]),
        { clips: { walk: 'walk' }, roles: HUMANOID_ROLES }
      )
    ).toBe(true);
    // The chain: FABRIK to a moving world point, then CCD to the humanoid's foot (the second pass)
    const link = { from: 'link1', to: 'link4', tolerance: 0 } as const;
    expect(
      await setAnimationGraphAsync(
        chain.id,
        holdingGraph('still', [
          { type: 'CHAIN_IK', ...link, solver: 'FABRIK', target: 'reach' },
          { type: 'CHAIN_IK', ...link, solver: 'CCD', target: 'grip' },
        ]),
        { clips: { still: 'still' } }
      )
    ).toBe(true);
    const reach = point(0.1, 0.2, 0.25);
    const chainReach = point(0.4, 0.6, 0.2);
    const step = (i: number) => {
      const t = (i % 100) * 0.001;
      reach.position.x = 0.1 + t;
      chainReach.position.z = 0.2 - t;
      object.position.set(-0.1, 0.25 + t, 0.15);
      object.updateMatrixWorld();
    };
    // Under weight 1: the rotations blended from the clip's toward the solve's
    setAnimationFact(entityId, 'w', 0.7);
    setAnimationFact(chain.id, 'w', 0.7);
    const unset = measure((i) => {
      step(i);
      frame();
    });
    expect(
      setAnimationTarget(entityId, 'knee', {
        bone: 'hips',
        offset: { position: { x: 0, y: 0, z: 1 } },
      })
    ).toBe(true);
    expect(setAnimationTarget(entityId, 'grip', { entity: item })).toBe(true);
    expect(setAnimationTarget(chain.id, 'grip', { instance: entityId, role: 'LEFT_FOOT' })).toBe(
      true
    );
    const set = measure((i) => {
      step(i);
      setAnimationTarget(entityId, 'reach', reach);
      setAnimationTarget(chain.id, 'reach', chainReach);
      frame();
    });
    // Every modifier ran
    for (const instance of [data, chain.instance]) {
      for (const modifier of instance.graph!.modifiers) {
        expect(modifier.values[MODIFIER_VALUE.WEIGHT]).toBeCloseTo(0.7);
      }
    }
    expect(set - unset).toBeLessThan(MAX_GROWTH);
  });
});
