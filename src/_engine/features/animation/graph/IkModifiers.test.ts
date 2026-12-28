import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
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
// humanoid's left leg (TWO_BONE_IK, by role) and the test chain (CHAIN_IK, by bone name).

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;

afterEach(() => {
  world.deleteEntity(entityId);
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
