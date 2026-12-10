import * as THREE from 'three/webgpu';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

// The warnings are checked
const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

// The import's clips, as the import would have kept them
const state = vi.hoisted(() => ({ prop: null as TransferableAnimation | null }));
vi.mock(import('../../kernel/assets/import/ImportRegistry'), async (importOriginal) => ({
  ...(await importOriginal()),
  getImportedAnimation: (id: string) => (id === 'stepProp' ? state.prop : null),
}));

import type { AppConfig } from '../../kernel/config/Config';
import { initEnvironment, loadConfig } from '../../kernel/config/Config';
import { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { saveBufferGeometry } from '../../kernel/assets/Geometry';
import { createMaterial } from '../../kernel/assets/Material';
import { registerImportExtension } from '../../kernel/assets/import/ImportExtensions';
import { spawnImportedAsset } from '../../kernel/assets/import/SpawnImported';
import type { SpawnImportedParams } from '../../kernel/assets/import/ImportTypes';
import { createFeatureHost } from '../../kernel/init/Features';
import { setPresentationStepSource } from '../../kernel/loop/PresentationClock';
import { setSimulationStepSource } from '../../kernel/loop/SimulationStep';
import { createRootScene } from '../../kernel/scene/Scene';
import { physicsImportExtension } from '../physics/PhysicsFeature';
import { facade } from '../physics/PhysicsState';
import { createPhysicsWorld, initPhysics } from '../physics/PhysicsWorld';
import type { TransferableAnimation } from './AnimationGLTF';
import { animation } from './AnimationFeature';
import { playClip } from './AnimationPlayer';
import { animationStepSystem, animationSystem } from './AnimationSystem';
import { createStepProp, STEP_PROP_MANIFEST, stepPropPose } from './AnimationStepTestProp';

let world: ECSWorld;
/** The step index the step system reads (physics' sub-step index, stood in for: -1 outside a
 * step), and the steps run since the test's spawn */
let stepIndex = -1;
let stepsRun = 0;

beforeAll(async () => {
  world = new ECSWorld();
  createRootScene();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  loadConfig({ physics: { enabled: true, workerTarget: 'MAIN_THREAD' } });
  await initPhysics(true);
  await createPhysicsWorld();
  registerImportExtension(physicsImportExtension);
  animation().install(createFeatureHost({} as AppConfig).ctx);
  setSimulationStepSource(() => stepIndex);
  saveBufferGeometry(new THREE.BoxGeometry(0.8, 0.4, 0.5), {
    id: 'stepProp/box',
    isPersistent: true,
  });
  createMaterial({ id: 'stepPropMat', type: 'BASIC', params: {}, isPersistent: true });
});

afterEach(() => {
  world.clearWorld();
  stepsRun = 0;
  setPresentationStepSource(null);
  warn.mockClear();
});

const DT = 1 / 60;
/** A shown step clock source at `step` */
const shownAt = (step: number) => (_world: ECSWorld, out: Float64Array) => {
  out[0] = step;
  return true;
};
const kinematic = (collider: 'CONVEXHULL' | 'BOX' = 'CONVEXHULL') => ({
  isPhysObj: true,
  keepMesh: true,
  rigidBody: { rigidType: 'POS_BASED' as const },
  collider: { type: collider },
});

/** The prop spawned at (3, 0, 0), its base and lid kinematic bodies by default */
const spawnAsync = async (
  physicsParams: SpawnImportedParams['physicsParams'] = [kinematic(), kinematic()]
) => {
  state.prop = createStepProp();
  const result = await spawnImportedAsset(STEP_PROP_MANIFEST, {
    material: 'stepPropMat',
    transform: { position: { x: 3, y: 0, z: 0 } },
    physicsParams,
  });
  const data = world.getComponent(result.animationEntityId!, ComponentType.ANIMATION)!;
  return { result, data };
};

/** Runs `count` fixed steps as the physics driver does: the step system, then the world's step */
const step = (count: number) => {
  for (let i = 0; i < count; i++) {
    stepIndex = stepsRun++;
    animationStepSystem(world, DT);
    facade.engAPI!.step();
    stepIndex = -1;
  }
};

const bodyPose = (entityId: number) => {
  const body = world.getRigidBody(entityId)!;
  const { x, y, z } = body.pos;
  const r = body.rot;
  return [x, y, z, r.x, r.y, r.z, r.w];
};

const expectClose = (actual: ArrayLike<number>, expected: ArrayLike<number>, digits = 5) => {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) expect(actual[i]).toBeCloseTo(expected[i], digits);
};

describe('a simulated prop (E6: its pieces have kinematic bodies)', () => {
  test('is posed at the steps: each body at the clip sampled at the steps × the timestep', async () => {
    const { result, data } = await spawnAsync();
    expect(data.isSimulated).toBe(true);
    expect(data.pieces.map(({ body }) => Boolean(body))).toEqual([true, true, false]);
    const [baseId, lidId] = result.meshEntityIds;
    playClip(result.animationEntityId!, 'open', { loop: 'ONCE' });
    // The animation system leaves it to the steps
    animationSystem(world, 0.25);
    expectClose(bodyPose(lidId), stepPropPose('lid', 0));
    step(41);
    // 41 steps run
    const t = 41 * DT;
    expectClose(bodyPose(baseId), stepPropPose('base', t));
    expectClose(bodyPose(lidId), stepPropPose('lid', t));
  });

  test("its bodies carry the moving platform's velocities over the last step", async () => {
    const { result } = await spawnAsync();
    playClip(result.animationEntityId!, 'open', { loop: 'ONCE' });
    step(12);
    const lid = world.getRigidBody(result.meshEntityIds[1])!;
    const userData = lid.getUserDataSync() as {
      isMovingPlatform: boolean;
      velo: { x: number; y: number; z: number };
      angVelo: { x: number; y: number; z: number };
      friction: number;
    };
    expect(userData.isMovingPlatform).toBe(true);
    // The base moves 1 m/s along x (the lid with it); the lid turns -90° a second about x
    expectClose([userData.velo.x, userData.velo.y, userData.velo.z], [1, 0, 0], 3);
    expectClose(
      [userData.angVelo.x, userData.angVelo.y, userData.angVelo.z],
      [-Math.PI / 2, 0, 0],
      3
    );
    expect(userData.friction).toBe(0.8);
    // At the clip's end it stands: zero
    step(60);
    const still = lid.getUserDataSync() as { velo: { x: number }; angVelo: { x: number } };
    expect([still.velo.x, still.angVelo.x]).toEqual([0, 0]);
  });

  test('moving its root moves its bodies at the next step, nothing playing', async () => {
    const { result } = await spawnAsync();
    step(2);
    world.setTransform(result.animationEntityId!, { pos: { x: 0, y: 2, z: 0 } });
    step(1);
    expectClose(bodyPose(result.meshEntityIds[1]), [0, 3, 0, 0, 0, 0, 1]);
  });

  test("its body-less pieces follow between two steps at the bodies' shown step clock", async () => {
    const { result } = await spawnAsync();
    const handle = world.getComponent(result.meshEntityIds[2], ComponentType.OBJECT3D)!.value;
    playClip(result.animationEntityId!, 'open', { loop: 'ONCE' });
    step(30);
    // The bodies shown half way between the snapshots after steps 27 and 28
    setPresentationStepSource(shownAt(27.5));
    animationSystem(world, DT);
    const t = 27.5 * DT;
    const lid = stepPropPose('lid', t);
    // The handle: 0.5 m along the lid's z
    const turned = new THREE.Vector3(0, 0, 0.5).applyQuaternion(
      new THREE.Quaternion(lid[3], lid[4], lid[5], lid[6])
    );
    expectClose(
      handle.position.toArray(),
      [lid[0] + turned.x, lid[1] + turned.y, lid[2] + turned.z],
      4
    );
    // Past the newest step kept: the newest; before the oldest (8 kept: 23 to 30), the oldest
    setPresentationStepSource(shownAt(99));
    animationSystem(world, DT);
    expect(handle.quaternion.x).toBeCloseTo(stepPropPose('lid', 30 * DT)[3], 5);
    setPresentationStepSource(shownAt(5));
    animationSystem(world, DT);
    expect(handle.quaternion.x).toBeCloseTo(stepPropPose('lid', 23 * DT)[3], 5);
  });

  test('a clip played between steps starts at the next step, the same steps on every run', async () => {
    const poses: number[][] = [];
    for (let run = 0; run < 2; run++) {
      const { result } = await spawnAsync();
      step(3);
      playClip(result.animationEntityId!, 'open', { loop: 'LOOP', speed: 1.5 });
      step(25);
      poses.push(bodyPose(result.meshEntityIds[1]));
      world.clearWorld();
      stepsRun = 0;
    }
    expect(poses[1]).toEqual(poses[0]);
    expectClose(poses[0], stepPropPose('lid', 25 * DT * 1.5));
  });
});

describe("a prop's bodies that can't follow", () => {
  test('a DYNAMIC body on a node a clip moves is left to physics, warned', async () => {
    const dynamic = { ...kinematic(), rigidBody: { rigidType: 'DYNAMIC' as const } };
    const { data } = await spawnAsync([kinematic(), dynamic]);
    // The lid's piece left to physics: the base's and the handle's kept, the base's moved
    expect(data.pieces.map(({ anchor, body }) => [anchor, Boolean(body)])).toEqual([
      [0, true],
      [1, false],
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("isn't POS_BASED: left to physics"));
  });

  test('a collider without its mesh on an animated node is warned', async () => {
    await spawnAsync([kinematic(), { ...kinematic(), keepMesh: false }]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("an animated node's collider without its mesh doesn't follow")
    );
  });

  test('a body whose colliders move apart is warned', async () => {
    // The lid's collider on the base's body (one index)
    const base = { ...kinematic(), index: 1 };
    const lid = { isPhysObj: true, keepMesh: true, index: 1, collider: { type: 'BOX' as const } };
    await spawnAsync([base, lid]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('has colliders on nodes that move apart')
    );
  });
});
