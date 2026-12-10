import * as THREE from 'three/webgpu';
import { beforeAll, describe, expect, test, vi } from 'vitest';

// A simulated prop on WORKER_THREAD (p382 Phase 4): the real worker module and Rapier in Node, on
// this thread, behind a fake `Worker` that structured-clones every message both ways on a
// macrotask (`PhysicsWorkerRequests.test.ts`' bridge, without its holds). The step system's
// kinematic targets are captured per sub-step and replayed by the worker before their step, as
// the driver sends them.
const bridge = vi.hoisted(() => {
  type Listener = (event: { data: unknown }) => unknown;
  class InProcessWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((err: unknown) => void) | null = null;
    private listeners: Listener[] = [];
    private mainListeners: Listener[] = [];
    constructor() {
      vi.stubGlobal('self', {
        crossOriginIsolated: false,
        // Rapier's step reads its clock through `self`
        performance: globalThis.performance,
        addEventListener: (_type: string, fn: Listener) => this.listeners.push(fn),
        removeEventListener: () => {},
        postMessage: (message: unknown) => {
          const copy = structuredClone(message);
          setTimeout(() => {
            this.onmessage?.({ data: copy });
            this.mainListeners.forEach((fn) => fn({ data: copy }));
          });
        },
      });
      void import('../physics/worker/PhysicsWorker');
    }
    addEventListener(_type: string, fn: Listener) {
      this.mainListeners.push(fn);
    }
    removeEventListener() {}
    postMessage(message: unknown) {
      const copy = structuredClone(message);
      setTimeout(() => this.listeners.forEach((fn) => fn({ data: copy })));
    }
    terminate() {}
  }
  return { InProcessWorker };
});
vi.mock('../physics/worker/PhysicsWorker?worker', () => ({ default: bridge.InProcessWorker }));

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
import { createFeatureHost } from '../../kernel/init/Features';
import { setSimulationStepSource } from '../../kernel/loop/SimulationStep';
import { createRootScene } from '../../kernel/scene/Scene';
import { physicsImportExtension } from '../physics/PhysicsFeature';
import { beginSubStepCapture, endSubStepCapture, messageWorker } from '../physics/PhysicsMessaging';
import { latchPhysicsSnapshot } from '../physics/PhysicsStepping';
import { createPhysicsWorld, flushPhysics, initPhysics } from '../physics/PhysicsWorld';
import { PhysicsProtocolType } from '../physics/protocol/PhysicsProtocolType';
import type { TransferableAnimation } from './AnimationGLTF';
import { animation } from './AnimationFeature';
import { playClip } from './AnimationPlayer';
import { animationStepSystem } from './AnimationSystem';
import { createStepProp, STEP_PROP_MANIFEST, stepPropPose } from './AnimationStepTestProp';

const DT = 1 / 60;
let world: ECSWorld;
let stepIndex = -1;

beforeAll(async () => {
  world = new ECSWorld();
  createRootScene();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  // useSAB: the stubbed `self` isn't cross-origin isolated, so the transforms come by message
  loadConfig({ physics: { enabled: true, workerTarget: 'WORKER_THREAD', useSAB: true } });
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

/** Runs `count` fixed steps as the driver does on WORKER_THREAD: each step's system with its
 * commands captured, sent with the step; then waits for the transforms, latched as a frame */
const stepAsync = async (count: number) => {
  for (let i = 0; i < count; i++) {
    beginSubStepCapture();
    stepIndex = i;
    animationStepSystem(world, DT);
    const commands = endSubStepCapture();
    stepIndex = -1;
    messageWorker({
      type: PhysicsProtocolType.STEP,
      steps: 1,
      substepCommands: commands ? [commands] : undefined,
      isOneWay: true,
    });
  }
  await flushPhysics();
  latchPhysicsSnapshot();
};

describe('a simulated prop on WORKER_THREAD', () => {
  test('its bodies follow the clip sampled at the steps, as on MAIN_THREAD; its velocities ride along', async () => {
    state.prop = createStepProp();
    const kinematic = {
      isPhysObj: true,
      keepMesh: true,
      rigidBody: { rigidType: 'POS_BASED' as const },
      collider: { type: 'CONVEXHULL' as const },
    };
    const result = await spawnImportedAsset(STEP_PROP_MANIFEST, {
      material: 'stepPropMat',
      transform: { position: { x: 3, y: 0, z: 0 } },
      physicsParams: [kinematic, kinematic],
    });
    const data = world.getComponent(result.animationEntityId!, ComponentType.ANIMATION)!;
    expect(data.isSimulated).toBe(true);
    playClip(result.animationEntityId!, 'open', { loop: 'ONCE' });
    await stepAsync(41);

    const pose = new Float64Array(7);
    const t = 41 * DT;
    for (const [i, node] of [
      [0, 'base'],
      [1, 'lid'],
    ] as const) {
      world.getRigidBody(result.meshEntityIds[i])!.readPoseInto(pose);
      stepPropPose(node, t).forEach((value, c) => expect(pose[c]).toBeCloseTo(value, 5));
    }
    // The proxy's copy of the user data: the last write the step sent
    const userData = world.getRigidBody(result.meshEntityIds[1])!.getUserDataSync() as {
      velo: { x: number };
      angVelo: { x: number };
    };
    expect(userData.velo.x).toBeCloseTo(1, 3);
    expect(userData.angVelo.x).toBeCloseTo(-Math.PI / 2, 3);
  });
});
