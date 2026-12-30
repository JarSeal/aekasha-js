import v8 from 'node:v8';
import vm from 'node:vm';
import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationData, BoneSocketOffset } from '../AnimationTypes';
import { attachToBone } from '../BoneSockets';
import { defineAnimGraph, setAnimationFact, setAnimationGraphAsync } from './AnimGraphApi';
import { MODIFIER_VALUE } from './AnimGraphSeam';
import type { AnimAimIkDef, AnimModifierDef } from './AnimGraphTypes';
import {
  createGraphTestInstance,
  graphTestRuntime,
  HUMANOID_FULL as BONE,
  HUMANOID_FULL_ROLES,
} from './AnimGraphTestRig';
import { setAnimationTarget } from './AnimTargetApi';
import { clearClipSetMetadata } from './ClipSets';

// p403 Phase 2: `AIM_IK` on the full test humanoid (standing straight, its arms hanging from the
// chest), a pistol-like item in its right hand (the muzzle 12 cm ahead of the wrist, the barrel
// along the hand's +z, a little off unless a test says), through the animation system as a game
// runs it, no character (the rig's space the root's: the world here).

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
/** The entities a test made beside the instance, deleted after it */
const extras: number[] = [];
const DEGREES = Math.PI / 180;

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  clearClipSetMetadata();
  ({ id: entityId, instance: data } = createGraphTestInstance(world, undefined, 'humanoidFull'));
  warn.mockClear();
});

afterEach(() => {
  world.deleteEntity(entityId);
  for (const id of extras.splice(0)) if (world.isAlive(id)) world.deleteEntity(id);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

/** The muzzle in the hand's frame, and the barrel turned a little off the hand's +z (2° left, 1.5°
 * down: what the coarse aim leaves) */
const MUZZLE: BoneSocketOffset = {
  position: { x: 0, y: -0.05, z: 0.12 },
  rotation: { x: 1.5, y: 2, z: 0 },
};

/** A bone's matrix in the root's space (the world here) */
const matrixOf = (bone: number) => new THREE.Matrix4().fromArray(data.worldMatrices, bone * 16);
/** A bone's yaw in the root's space, degrees, positive left */
const yawOf = (bone: number) => {
  const look = new THREE.Vector3(0, 0, 1).applyQuaternion(
    new THREE.Quaternion().setFromRotationMatrix(matrixOf(bone))
  );
  return Math.atan2(look.x, look.z) / DEGREES;
};
/** The muzzle and the barrel's direction from the right hand's pose and an offset */
const barrelOf = (offset: BoneSocketOffset = MUZZLE, bone: number = BONE.handR) => {
  const { x, y, z } = offset.rotation ?? { x: 0, y: 0, z: 0 };
  const turn = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(x * DEGREES, y * DEGREES, z * DEGREES)
  );
  const local = new THREE.Matrix4().compose(
    new THREE.Vector3(offset.position?.x, offset.position?.y, offset.position?.z),
    turn,
    new THREE.Vector3(1, 1, 1)
  );
  const matrix = matrixOf(bone).multiply(local);
  const muzzle = new THREE.Vector3().setFromMatrixPosition(matrix);
  const direction = new THREE.Vector3(0, 0, 1).transformDirection(matrix);
  return { muzzle, direction };
};
/** The angle (degrees) from the barrel to the point */
const missOf = (point: THREE.Vector3, offset?: BoneSocketOffset) => {
  const { muzzle, direction } = barrelOf(offset);
  return direction.angleTo(point.clone().sub(muzzle)) / DEGREES;
};
/** A point `distance` metres from the muzzle as the pose has it now, `degrees` left and `up`
 * degrees over the level */
const pointFromMuzzle = (degrees: number, up = 0, distance = 5) => {
  const { muzzle } = barrelOf();
  const flat = Math.cos(up * DEGREES);
  return new THREE.Vector3(
    muzzle.x + distance * Math.sin(degrees * DEGREES) * flat,
    muzzle.y + distance * Math.sin(up * DEGREES),
    muzzle.z + distance * Math.cos(degrees * DEGREES) * flat
  );
};

/** The `AIM_IK`'s values (the last modifier's), the angles in degrees */
const aimValues = () => {
  const values = data.graph!.modifiers.at(-1)!.values;
  return {
    weight: values[MODIFIER_VALUE.WEIGHT],
    error: values[MODIFIER_VALUE.AIM_ERROR] / DEGREES,
    yaw: values[MODIFIER_VALUE.AIM_ERROR_YAW] / DEGREES,
    pitch: values[MODIFIER_VALUE.AIM_ERROR_PITCH] / DEGREES,
    correction: values[MODIFIER_VALUE.AIM_CORRECTION] / DEGREES,
    miss: values[MODIFIER_VALUE.AIM_MISS] / DEGREES,
  };
};

/** `walk` (the spine straight, the arms hanging) with an `AIM_IK` at the Fact `w`'s weight (its
 * targets `aim` and `barrel`), after the modifiers `before`, and an `aim` layer at the Fact `aim` */
const attachAim = (aim: Partial<AnimAimIkDef> = {}, before: readonly AnimModifierDef[] = []) =>
  setAnimationGraphAsync(
    entityId,
    defineAnimGraph({
      facts: {
        w: { type: 'NUMBER', default: 1 },
        aim: { type: 'NUMBER', default: 1 },
        aimYaw: { type: 'NUMBER' },
      },
      targets: { aim: { type: 'POINT' }, barrel: { type: 'TRANSFORM' } },
      layers: [
        { name: 'base', entry: 'walk', states: [{ name: 'walk', motion: { slot: 'walk' } }] },
        {
          name: 'aim',
          weight: 'aim',
          weightBlendTime: 0,
          entry: 'walk',
          states: [{ name: 'walk', motion: { slot: 'walk' } }],
        },
      ],
      modifiers: [
        ...before,
        { type: 'AIM_IK', target: 'aim', barrel: 'barrel', weight: 'w', ...aim },
      ],
    }),
    { clips: { walk: 'walk' }, roles: HUMANOID_FULL_ROLES }
  );

const frame = () => animationSystem(world, 1 / 60);

/** An entity with an Object3D, attached to the instance's bone by role with an offset */
const createItem = (role: 'RIGHT_HAND' | 'HIPS', offset: BoneSocketOffset = MUZZLE) => {
  const id = world.createEntity();
  extras.push(id);
  world.addComponent(id, ComponentType.OBJECT3D, { value: new THREE.Group(), _lastVersion: 0 });
  expect(attachToBone(id, { instance: entityId, role, offset })).toBe(true);
  return id;
};

/** The pistol in the right hand as the barrel, settled a frame, then the aim point set */
const aimAt = (point: THREE.Vector3) => {
  const item = createItem('RIGHT_HAND');
  expect(setAnimationTarget(entityId, 'barrel', { entity: item })).toBe(true);
  expect(setAnimationTarget(entityId, 'aim', { position: point })).toBe(true);
  frame();
  return item;
};

describe('AIM_IK', () => {
  test('puts the barrel on the point, the spine turned in even shares, the hips kept', async () => {
    expect(await attachAim()).toBe(true);
    frame();
    // The error the item's own turn leaves, then a point 3° left and 2° up of where it points
    const point = pointFromMuzzle(5, 0.5);
    aimAt(point);
    expect(missOf(point)).toBeLessThan(0.01);
    const values = aimValues();
    expect(values.weight).toBe(1);
    expect(values.error).toBeGreaterThan(3);
    expect(values.yaw).toBeGreaterThan(2);
    expect(values.pitch).toBeGreaterThan(1);
    expect(values.miss).toBeLessThan(0.01);
    // About the error: the muzzle moves as the spine turns, so not exactly it
    expect(Math.abs(values.correction - values.error)).toBeLessThan(0.2);
    // The yaw shared about evenly by the three spine bones; the hips and legs not turned
    const chest = yawOf(BONE.chest);
    expect(chest).toBeGreaterThan(2);
    expect(yawOf(BONE.spine1)).toBeCloseTo(chest / 3, 1);
    expect(yawOf(BONE.spine2)).toBeCloseTo((chest * 2) / 3, 1);
    expect(yawOf(BONE.hips)).toBeCloseTo(0, 6);
    expect(yawOf(BONE.footL)).toBeCloseTo(0, 6);
  });

  test('after AIM_YAW: the coarse turn first, the rest closed within 0.1°', async () => {
    const aimYaw: AnimModifierDef = { type: 'AIM_YAW', yaw: 'aimYaw', layer: 'aim' };
    expect(await attachAim({ layer: 'aim' }, [aimYaw])).toBe(true);
    // AIM_YAW turns the chest 40° left; the point is 46° left of the muzzle at rest and 4° up
    setAnimationFact(entityId, 'aimYaw', 40 * DEGREES);
    frame();
    const point = pointFromMuzzle(46, 4, 8);
    aimAt(point);
    expect(missOf(point)).toBeLessThan(0.1);
    expect(aimValues().error).toBeLessThan(10);
    expect(yawOf(BONE.chest)).toBeGreaterThan(40);
    // Without it, the coarse turn alone misses by degrees
    expect(await attachAim({ layer: 'aim', weight: 0 }, [aimYaw])).toBe(true);
    setAnimationFact(entityId, 'aimYaw', 40 * DEGREES);
    frame();
    expect(missOf(point)).toBeGreaterThan(2);
  });

  test('turns at most maxCorrection', async () => {
    expect(await attachAim()).toBe(true);
    frame();
    const point = pointFromMuzzle(25);
    aimAt(point);
    expect(aimValues().correction).toBeCloseTo(10, 1);
    expect(aimValues().miss).toBeGreaterThan(10);
    expect(missOf(point)).toBeCloseTo(aimValues().miss, 1);
    expect(await attachAim({ maxCorrection: 40 })).toBe(true);
    frame();
    aimAt(point);
    expect(missOf(point)).toBeLessThan(0.01);
  });

  test('follows the item between sockets: in the hand corrected, on the hips none', async () => {
    expect(await attachAim()).toBe(true);
    frame();
    const point = pointFromMuzzle(4, 1);
    const item = aimAt(point);
    expect(missOf(point)).toBeLessThan(0.01);
    // Holstered: the spine doesn't turn the hips
    expect(attachToBone(item, { instance: entityId, role: 'HIPS', offset: MUZZLE })).toBe(true);
    frame();
    expect(aimValues()).toMatchObject({ weight: 0 });
    expect(aimValues().error).toBeNaN();
    expect(yawOf(BONE.chest)).toBeCloseTo(0, 6);
    // Drawn again
    expect(attachToBone(item, { instance: entityId, role: 'RIGHT_HAND', offset: MUZZLE })).toBe(
      true
    );
    frame();
    expect(missOf(point)).toBeLessThan(0.01);
  });

  test('a socket target on the hand corrects; a world barrel or a free entity none', async () => {
    expect(await attachAim()).toBe(true);
    frame();
    const point = pointFromMuzzle(-3, 2);
    expect(setAnimationTarget(entityId, 'aim', { position: point })).toBe(true);
    expect(setAnimationTarget(entityId, 'barrel', { role: 'RIGHT_HAND', offset: MUZZLE })).toBe(
      true
    );
    frame();
    expect(missOf(point)).toBeLessThan(0.01);
    // A world place: nothing the spine moves
    const { muzzle } = barrelOf();
    expect(
      setAnimationTarget(entityId, 'barrel', {
        position: muzzle,
        rotation: new THREE.Quaternion(),
      })
    ).toBe(true);
    frame();
    expect(aimValues().weight).toBe(0);
    // An entity not attached to a bone
    const free = world.createEntity();
    extras.push(free);
    world.addComponent(free, ComponentType.OBJECT3D, { value: new THREE.Group(), _lastVersion: 0 });
    expect(setAnimationTarget(entityId, 'barrel', { entity: free })).toBe(true);
    frame();
    expect(aimValues().weight).toBe(0);
  });

  test('its weight and its layer’s: a share of the correction; unset aim: none', async () => {
    expect(await attachAim({ layer: 'aim' })).toBe(true);
    frame();
    const point = pointFromMuzzle(4, 1);
    aimAt(point);
    const whole = yawOf(BONE.chest);
    setAnimationFact(entityId, 'w', 0.5);
    frame();
    expect(aimValues().weight).toBe(0.5);
    expect(yawOf(BONE.chest)).toBeCloseTo(whole / 2, 1);
    setAnimationFact(entityId, 'w', 1);
    setAnimationFact(entityId, 'aim', 0.25);
    frame();
    expect(aimValues().weight).toBe(0.25);
    expect(yawOf(BONE.chest)).toBeCloseTo(whole / 4, 1);
    setAnimationFact(entityId, 'aim', 1);
    expect(setAnimationTarget(entityId, 'aim', null)).toBe(true);
    frame();
    expect(aimValues().weight).toBe(0);
    expect(yawOf(BONE.chest)).toBeCloseTo(0, 6);
  });

  test('nothing allocated a frame', async () => {
    const FRAMES = 10_000;
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as () => void;
    /** The heap's growth over `FRAMES` frames after as many to warm up */
    const measure = () => {
      for (let i = 0; i < FRAMES; i++) animationSystem(world, 1 / 60);
      gc();
      const before = process.memoryUsage().heapUsed;
      for (let i = 0; i < FRAMES; i++) animationSystem(world, 1 / 60);
      return process.memoryUsage().heapUsed - before;
    };
    expect(await attachAim({ weight: 0.8 })).toBe(true);
    frame();
    const unset = measure();
    aimAt(pointFromMuzzle(6, 2));
    const aiming = measure();
    expect(aimValues().correction).toBeGreaterThan(0);
    // A boxed double a frame would be 10 000 × 16 B: 160 KB
    expect(aiming - unset).toBeLessThan(64 * 1024);
  });
});
