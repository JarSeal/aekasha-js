import * as THREE from 'three/webgpu';
import { beforeAll, describe, expect, test, vi } from 'vitest';

// p406 Phase 3 section 3: a pooled SIMULATED start on WORKER_THREAD. The real worker module and
// Rapier in Node, on this thread, behind a fake `Worker` that structured-clones every message both
// ways on a macrotask (`AnimationStepWorker.test.ts`' bridge): the start's writes, made inside a
// step's systems, are that step's captured commands, replayed by the worker before its step.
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
      void import('../../physics/worker/PhysicsWorker');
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
vi.mock('../../physics/worker/PhysicsWorker?worker', () => ({ default: bridge.InProcessWorker }));
// The logs are stand-ins (the create outside a load warns)
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: vi.fn(),
}));
// The step clock the start reads (the test runs the step's capture itself)
const stepping = vi.hoisted(() => ({ index: -1 }));
vi.mock(import('../../physics/PhysicsStepping'), async (importOriginal) => ({
  ...(await importOriginal()),
  getPhysicsSubStepIndex: () => stepping.index,
}));

import { initEnvironment, loadConfig, type AppConfig } from '../../../kernel/config/Config';
import { ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { createFeatureHost } from '../../../kernel/init/Features';
import { createRootScene } from '../../../kernel/scene/Scene';
import {
  beginSubStepCapture,
  endSubStepCapture,
  messageWorker,
} from '../../physics/PhysicsMessaging';
import { installPhysicsEntities } from '../../physics/PhysicsEntity';
import { latchPhysicsSnapshot } from '../../physics/PhysicsStepping';
import { createPhysicsWorld, flushPhysics, initPhysics } from '../../physics/PhysicsWorld';
import { PhysicsProtocolType } from '../../physics/protocol/PhysicsProtocolType';
import { animation } from '../AnimationFeature';
import { createGraphTestInstance, registerGraphTestImport } from '../graph/AnimGraphTestRig';
import { createRagdollAsync, getRagdollBodies, startRagdollAsync } from './RagdollApi';
import { createRagdollPlan, type RagdollPlan } from './RagdollPlan';
import {
  getRagdollBodyPoses,
  getRagdollReferencePoses,
  getRestWorldMatrices,
} from './RagdollPoses';
import { makeRagdollTestFigure, makeRagdollTestImport } from './RagdollTestFigure';

const IMPORT_ID = 'ragdollFigure';
let world: ECSWorld;
let plan: RagdollPlan;

beforeAll(async () => {
  world = new ECSWorld();
  createRootScene();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  // useSAB: the stubbed `self` isn't cross-origin isolated, so the transforms come by message
  loadConfig({ physics: { enabled: true, workerTarget: 'WORKER_THREAD', useSAB: true } });
  await initPhysics(true);
  await createPhysicsWorld();
  const { ctx } = createFeatureHost({} as AppConfig);
  installPhysicsEntities(ctx, world);
  animation().install(ctx);
  registerGraphTestImport(IMPORT_ID, makeRagdollTestImport());
  plan = createRagdollPlan(makeRagdollTestFigure()).plan!;
});

describe('a SIMULATED start on WORKER_THREAD', () => {
  test("its writes are the step's captured commands, the bodies there after the step", async () => {
    const made = createGraphTestInstance(world, undefined, IMPORT_ID);
    made.root.position.set(0, 2, 0);
    made.root.updateMatrixWorld(true);
    // Its TRANSFORM too: what a start reads without a root body
    world.getComponent(made.id, ComponentType.TRANSFORM)?.position.set(0, 2, 0);
    expect(await createRagdollAsync(made.id, { mode: 'SIMULATED', plan, world })).toBe(true);
    await flushPhysics();
    latchPhysicsSnapshot();
    const bodies = getRagdollBodies(made.id, world)!;
    expect(world.getRigidBody(bodies[0].entityId)!.isEnabledSync()).toBe(false);

    // Step 0's systems: the start, its commands captured
    beginSubStepCapture();
    stepping.index = 0;
    const started = startRagdollAsync(made.id, {
      mode: 'SIMULATED',
      from: 'REFERENCE',
      impulse: { value: { x: 0, y: 0, z: 5 } },
      world,
    });
    stepping.index = -1;
    const commands = endSubStepCapture()!;
    expect(await started).toBe(true);
    const count = (type: PhysicsProtocolType) =>
      commands.filter((command) => command.type === type).length;
    const n = plan.bodies.length;
    expect(count(PhysicsProtocolType.RIGID_SET_ENABLED)).toBe(n);
    expect(count(PhysicsProtocolType.RIGID_SET_TRANSLATION)).toBe(n);
    expect(count(PhysicsProtocolType.RIGID_SET_ROTATION)).toBe(n);
    expect(count(PhysicsProtocolType.RIGID_APPLY_IMPULSE)).toBe(n);
    // The velocities: the move's reset, then the start's
    expect(count(PhysicsProtocolType.RIGID_SET_LINVEL)).toBeGreaterThanOrEqual(n);
    messageWorker({
      type: PhysicsProtocolType.STEP,
      steps: 1,
      substepCommands: [commands],
      isOneWay: true,
    });
    await flushPhysics();
    latchPhysicsSnapshot();

    // After the one step: at the plan's posture under the root (a step's fall and push off it)
    const rest = getRagdollBodyPoses(plan, getRestWorldMatrices(made.instance.rig));
    const reference = getRagdollReferencePoses(plan, rest[0].position);
    bodies.forEach((b, i) => {
      const body = world.getRigidBody(b.entityId)!;
      expect(body.isEnabledSync()).toBe(true);
      const { x, y, z } = body.translation();
      const [rx, ry, rz] = reference[i].position;
      expect(new THREE.Vector3(x, y, z).distanceTo({ x: rx, y: ry + 2, z: rz })).toBeLessThan(0.05);
    });
  });
});
