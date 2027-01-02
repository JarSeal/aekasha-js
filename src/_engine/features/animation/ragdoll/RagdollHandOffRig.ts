// The ragdoll hand-off tests' harness (p406 Phase 4; tests only): dynamic characters whose visual
// is the ring figure on a small graph (its get-up slots the figure's clips), on real Rapier
// (MAIN_THREAD), stepped by the test as the MAIN_THREAD driver would (the animation step system at
// its order, the controllers' ticks, the step) and posed by the animation system. Physics'
// interpolation doesn't run: the bodies' poses are copied into their Object3Ds, as it would. The
// shown step clock is the test's own (`rig.shown`, null for none), and the step index the caller's
// mocked one (`stepping`, `vi.mock`ed in the test file: a mock is hoisted per file).
import * as THREE from 'three/webgpu';
import { initEnvironment, loadConfig, type AppConfig } from '../../../kernel/config/Config';
import { ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { createFeatureHost } from '../../../kernel/init/Features';
import { setPresentationStepSource } from '../../../kernel/loop/PresentationClock';
import { createGroupEntity } from '../../../kernel/scene/Group';
import { createRootScene } from '../../../kernel/scene/Scene';
import {
  createDynamicCharacter,
  type DynamicCharacter,
} from '../../character/controllers/dynamic/DynamicCharacter';
import type { DynamicCharacterConfig } from '../../character/controllers/dynamic/DynamicCharacterData';
import { createPhysicsEntity, installPhysicsEntities } from '../../physics/PhysicsEntity';
import { flushPhysicsEvents } from '../../physics/PhysicsMessaging';
import { facade, getPhysicsState } from '../../physics/PhysicsState';
import { createPhysicsWorld, initPhysics, resetPhysicsWorld } from '../../physics/PhysicsWorld';
import { animation } from '../AnimationFeature';
import { animationStepSystem, animationSystem, setAnimationRuntime } from '../AnimationSystem';
import { defineAnimGraph, setAnimationGraphAsync } from '../graph/AnimGraphApi';
import {
  createGraphTestInstance,
  graphTestRuntime,
  registerGraphTestImport,
} from '../graph/AnimGraphTestRig';
import type { AnimGraphDef } from '../graph/AnimGraphTypes';
import type { AnimationData } from '../AnimationTypes';
import { resetRandomStreams } from '../../../utils/RandomStreams';
import { computeRigWorldMatrices } from '../RigMatrices';
import { createRagdollAsync, getRagdollBodies } from './RagdollApi';
import { createRagdollPlan, type RagdollPlan } from './RagdollPlan';
import { getRagdollBodyPoses } from './RagdollPoses';
import {
  makeRagdollTestFigure,
  makeRagdollTestImport,
  RAGDOLL_TEST_CLIPS,
} from './RagdollTestFigure';

/**
 * Gives an instance of the figure's import its ring mesh as a real skinned mesh on the instance's
 * bones (its skin frame too), so a ragdoll's default plan is fitted to it as to an import's (the
 * scene load's pool, with the rig's roles in the scene's data).
 * @internal
 */
export const skinRagdollTestFigure = (world: ECSWorld, instance: AnimationData) => {
  const [figure] = makeRagdollTestFigure().meshes;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(figure.positions, 3));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(figure.skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(figure.skinWeight, 4));
  const bones = Array.from(figure.joints, (j) => instance.bones[j]);
  const inverses = bones.map((_, j) =>
    new THREE.Matrix4().fromArray(figure.inverseBindMatrices, j * 16)
  );
  const mesh = new THREE.SkinnedMesh(geometry);
  mesh.bind(new THREE.Skeleton(bones, inverses), new THREE.Matrix4());
  instance.root.add(mesh);
  const meshId = world.createEntity();
  world.addComponent(meshId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
  (instance as { skinFrame: THREE.Object3D }).skinFrame = mesh;
  (instance.meshEntityIds as number[]).push(meshId);
  return mesh;
};

/** The figure's import, its clips included */
export const HAND_OFF_IMPORT_ID = 'ragdollFigureClips';
/** The characters' capsule height */
export const HAND_OFF_HEIGHT = 1.8;
const TRS = 10;

/** A graph playing the figure's three clips, no rows: it knows nothing of the ragdoll */
export const HAND_OFF_PLAIN_GRAPH = defineAnimGraph({
  facts: {},
  layers: [
    {
      name: 'base',
      entry: 'stand',
      states: [
        { name: 'stand', motion: { slot: 'stand' } },
        { name: 'getUpFront', motion: { slot: 'getUpFront' } },
        { name: 'getUpBack', motion: { slot: 'getUpBack' } },
      ],
      transitions: [],
    },
  ],
});

/** The clips by the graphs' slots */
export const HAND_OFF_CLIPS = {
  stand: RAGDOLL_TEST_CLIPS.stand,
  death: RAGDOLL_TEST_CLIPS.death,
  getUpFront: RAGDOLL_TEST_CLIPS.getUpFront,
  getUpBack: RAGDOLL_TEST_CLIPS.getUpBack,
};

/** A test's characters, world and clocks */
export type HandOffRig = {
  readonly world: ECSWorld;
  readonly plan: RagdollPlan;
  /** The step the shown clock is at (null: no clock). */
  shown: number | null;
  /** The steps run since the physics world was made. */
  readonly stepsRun: number;
  /** Physics, the animation feature, the figure's import and a ground (the tests' `beforeAll`). */
  setupAsync: () => Promise<void>;
  /** The shown clock's source dropped (the tests' `afterAll`). */
  teardown: () => void;
  /** Every character deleted, the random streams restarted and the physics world made again with
   * its ground, the step count back at 0: a scene's visit again. */
  resetWorldAsync: () => Promise<void>;
  /** A character facing `yaw`, standing at x, z, its visual the figure on `graph` (null: none),
   * its skin frame a stand-in skinned mesh the presentation places, and a `VISUAL` ragdoll;
   * `config` over the rig's size. */
  makeCharacterAsync: (
    id: string,
    x: number,
    z: number,
    yaw: number,
    graph?: AnimGraphDef | null,
    config?: Partial<DynamicCharacterConfig>
  ) => Promise<{
    entityId: number;
    instance: AnimationData;
    mesh: THREE.SkinnedMesh;
    dc: DynamicCharacter;
  }>;
  /** A step as the MAIN_THREAD driver runs it (the animation step system, the events, the ticks,
   * the step), `inStep` run first as an APP_PHYSICS_STEP system at order 0 would be. */
  step: (inStep?: () => void) => void;
  steps: (count: number) => void;
  /** A frame: the animation system poses the instances. */
  frame: (dt?: number) => void;
  bodyPosition: (entityId: number) => THREE.Vector3;
  /** The ragdoll's lowest capsule point (world y). */
  lowestPoint: (entityId: number) => number;
  /** A get-up clip's first frame by hand (the rest pose, the hips' translation and turn about x
   * the clip's keys): each body's pose in the rig's space. */
  clipStartBodies: (height: number, degrees: number) => ReturnType<typeof getRagdollBodyPoses>;
};

/**
 * The hand-off tests' harness; `stepping` is the test file's mocked step index.
 * @internal
 */
export const createHandOffRig = (stepping: { index: number }): HandOffRig => {
  const world = new ECSWorld();
  let plan: RagdollPlan;
  let stepsRun = 0;
  const characters: DynamicCharacter[] = [];

  const makeGround = () =>
    createPhysicsEntity(
      {
        colliders: { type: 'BOX', hx: 50, hy: 0.5, hz: 50, friction: 2 },
        body: { rigidType: 'FIXED', translation: { x: 0, y: -0.5, z: 0 } },
      },
      { world }
    );

  /** Each character's capsule and each ragdoll's bodies into their Object3Ds */
  const syncObjects = () => {
    for (const { character } of characters) {
      if (!world.isAlive(character.entityId)) continue;
      const body = world.getRigidBody(character.entityId)!;
      const object = world.getComponent(character.entityId, ComponentType.OBJECT3D)!.value;
      const { x, y, z } = body.translation();
      const r = body.rotation();
      object.position.set(x, y, z);
      object.quaternion.set(r.x, r.y, r.z, r.w);
      for (const b of getRagdollBodies(character.entityId, world) ?? []) {
        const rb = world.getRigidBody(b.entityId)!;
        const bodyObject = world.getComponent(b.entityId, ComponentType.OBJECT3D)!.value;
        const t = rb.translation();
        const q = rb.rotation();
        bodyObject.position.set(t.x, t.y, t.z);
        bodyObject.quaternion.set(q.x, q.y, q.z, q.w);
      }
    }
  };

  const rig: HandOffRig = {
    world,
    get plan() {
      return plan;
    },
    shown: null,
    get stepsRun() {
      return stepsRun;
    },
    setupAsync: async () => {
      createRootScene();
      initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
      loadConfig({
        physics: { enabled: true, workerTarget: 'MAIN_THREAD', gravity: { x: 0, y: -9.81, z: 0 } },
      });
      await initPhysics(true);
      await createPhysicsWorld();
      const { ctx } = createFeatureHost({} as AppConfig);
      installPhysicsEntities(ctx, world);
      animation().install(ctx);
      setAnimationRuntime(graphTestRuntime);
      registerGraphTestImport(HAND_OFF_IMPORT_ID, makeRagdollTestImport(undefined, true));
      plan = createRagdollPlan(makeRagdollTestFigure()).plan!;
      setPresentationStepSource((_world, out) => {
        if (rig.shown === null) return false;
        out[0] = rig.shown;
        if (out.length > 1) out[1] = getPhysicsState().timestepRatio;
        return true;
      });
      await makeGround();
    },
    teardown: () => setPresentationStepSource(null),
    resetWorldAsync: async () => {
      for (const { character } of characters.splice(0)) {
        if (world.isAlive(character.entityId)) world.deleteEntity(character.entityId);
      }
      // As a scene load does: the random streams restarted (a tumble's push draws from its
      // character's), a fresh Rapier world, none of the last one's history
      resetRandomStreams();
      await resetPhysicsWorld();
      stepsRun = 0;
      await makeGround();
    },
    makeCharacterAsync: async (id, x, z, yaw, graph = HAND_OFF_PLAIN_GRAPH, config) => {
      const entityId = createGroupEntity(
        {
          appId: `${id}Visual`,
          position: { x, y: HAND_OFF_HEIGHT / 2, z },
          rotation: { x: 0, y: yaw, z: 0 },
        },
        { world }
      );
      const { instance, root } = createGraphTestInstance(world, entityId, HAND_OFF_IMPORT_ID);
      const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry());
      root.add(mesh);
      const meshId = world.createEntity();
      world.addComponent(meshId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
      (instance as { skinFrame: THREE.Object3D }).skinFrame = mesh;
      (instance.meshEntityIds as number[]).push(meshId);
      const dc = await createDynamicCharacter({
        id,
        visual: root,
        config: { height: HAND_OFF_HEIGHT, radius: 0.3, ...config },
      });
      characters.push(dc);
      if (graph) {
        const opts = { clips: HAND_OFF_CLIPS, character: dc.character, world };
        if (!(await setAnimationGraphAsync(entityId, graph, opts))) {
          throw new Error(`the graph wasn't attached to ${id}`);
        }
      }
      await createRagdollAsync(entityId, { mode: 'VISUAL', plan, world });
      return { entityId, instance, mesh, dc };
    },
    step: (inStep) => {
      stepping.index = stepsRun;
      inStep?.();
      animationStepSystem(world, getPhysicsState().timestepRatio);
      flushPhysicsEvents();
      for (const dc of characters) {
        if (world.isAlive(dc.character.entityId)) {
          dc.controller.tick(getPhysicsState().timestepRatio, dc.intent, stepsRun);
        }
      }
      stepping.index = -1;
      stepsRun++;
      facade.engAPI!.step();
      syncObjects();
    },
    steps: (count) => {
      for (let i = 0; i < count; i++) rig.step();
    },
    frame: (dt = 1 / 60) => animationSystem(world, dt),
    bodyPosition: (entityId) => {
      const t = world.getRigidBody(entityId)!.translation();
      return new THREE.Vector3(t.x, t.y, t.z);
    },
    lowestPoint: (entityId) =>
      Math.min(
        ...getRagdollBodies(entityId, world)!.map((b, i) => {
          const rb = world.getRigidBody(b.entityId)!;
          const r = rb.rotation();
          const axis = new THREE.Vector3(0, plan.bodies[i].halfHeight, 0).applyQuaternion(
            new THREE.Quaternion(r.x, r.y, r.z, r.w)
          );
          return rb.translation().y - Math.abs(axis.y) - plan.bodies[i].radius;
        })
      ),
    clipStartBodies: (height, degrees) => {
      const { rig: figure } = makeRagdollTestFigure();
      const pose = Float32Array.from(figure.restTRS);
      const half = (degrees * Math.PI) / 360;
      pose.set([0, height, 0, Math.sin(half), 0, 0, Math.cos(half)], 1 * TRS);
      const matrices = new Float32Array(figure.parents.length * 16);
      computeRigWorldMatrices(figure.parents, pose, matrices);
      return getRagdollBodyPoses(plan, matrices);
    },
  };
  return rig;
};
