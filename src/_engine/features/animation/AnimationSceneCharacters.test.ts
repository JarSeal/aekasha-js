import { beforeAll, expect, test, vi } from 'vitest';

// The logs are stand-ins; an imported asset's grouped spawn is the kernel's
// (SpawnImported.test.ts), here a group carrying the animation test rig's instance
const fns = vi.hoisted(() => ({ lerror: vi.fn(), lwarn: vi.fn(), step: -1 }));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lerror: fns.lerror,
  lwarn: fns.lwarn,
}));
// The step clock: a SIMULATED ragdoll's start and stop are at a step
vi.mock(import('../physics/PhysicsStepping'), async (importOriginal) => ({
  ...(await importOriginal()),
  getPhysicsSubStepIndex: () => fns.step,
}));
vi.mock(import('../../kernel/assets/import/SpawnImported'), async (importOriginal) => {
  const { createGroupEntity } = await import('../../kernel/scene/Group');
  const { getECSWorld } = await import('../../kernel/ecs/ECS');
  const { createGraphTestInstance } = await import('./graph/AnimGraphTestRig');
  const { skinRagdollTestFigure } = await import('./ragdoll/RagdollHandOffRig');
  return {
    ...(await importOriginal()),
    spawnImportedAsset: (async (id: string, params: { entityOpts: { appId: string } }) => {
      const groupEntityId = createGroupEntity({ appId: params.entityOpts.appId });
      // The ring figure's import as a skinned mesh, else the graph rig's character
      const isFigure = id === 'ragdollFigure';
      const { instance } = createGraphTestInstance(
        getECSWorld(),
        groupEntityId,
        isFigure ? id : undefined
      );
      if (isFigure) {
        skinRagdollTestFigure(getECSWorld(), instance);
        // A rest height to fit to (the generated figure's is left at 0)
        (instance as { restHeight: number }).restHeight = 1.6;
      }
      return { meshEntityIds: [], physicsEntityIds: [], groupEntityId };
    }) as never,
  };
});

import { initEnvironment, loadConfig } from '../../kernel/config/Config';
import { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { setAppData } from '../../kernel/scene/AppData';
import { createRootScene, setLoadingSceneId, type SceneData } from '../../kernel/scene/Scene';
import { getCharacterById } from '../character/Character';
import { HUMANOID_CAPSULE } from '../character/CharacterBodyPlans';
import { characterSceneHooks } from '../character/CharacterFeature';
import { registerCharacterBodyPlan } from '../character/CharacterRegistries';
import { DEFAULT_CONFIG } from '../character/controllers/dynamic/DynamicCharacterData';
import { registerDynamicCharacterKind } from '../character/DynamicCharacterKind';
import { physicsSceneHooks } from '../physics/PhysicsFeature';
import { createPhysicsWorld, initPhysics } from '../physics/PhysicsWorld';
import { animationSceneHooks } from './AnimationFeature';
import { DYNAMIC_CHARACTER_DEFAULT_HEIGHT } from './AnimationSceneSpawn';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from './AnimationSystem';
import { PRESENTATION } from './AnimationTypes';
import { getAnimState } from './graph/AnimGraphApi';
import { graphTestRuntime, registerGraphTestImport } from './graph/AnimGraphTestRig';
import { getRagdollBodies, startRagdollAsync, stopRagdoll } from './ragdoll/RagdollApi';
import { startRagdollDeathAsync } from './ragdoll/RagdollDeath';
import { makeRagdollTestImport, RAGDOLL_TEST_ROLES } from './ragdoll/RagdollTestFigure';

// p384 Phase 4 (G19): a scene JSON's character on an animated imported visual through a scene
// load's steps, on a MAIN_THREAD physics world with the DYNAMIC_CHARACTER kind: its graph attached
// before its body exists, the character's state bound once its create has put it on the group;
// p406 Phase 4 (H9): a character's ragdoll pooled in the load, after the bodies, before the first
// step.
// This side imports the character feature (the animation feature names only its types), so its
// tests may: the other way would be a feature cycle. The hooks' own cases: AnimationSceneSpawn.test.ts.

let world: ECSWorld;
beforeAll(async () => {
  world = new ECSWorld();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  loadConfig({ physics: { enabled: true, workerTarget: 'MAIN_THREAD' } });
  await initPhysics(true);
  await createPhysicsWorld();
  createRootScene();
  registerDynamicCharacterKind();
  registerCharacterBodyPlan('HUMANOID_CAPSULE', HUMANOID_CAPSULE);
  setAnimationRuntime(graphTestRuntime);
  registerGraphTestImport('ragdollFigure', makeRagdollTestImport(undefined, true));
});

/** The data's graph and its set, by id, as the gather writes them */
const ANIMATION_TABLES = {
  animGraphs: {
    walk: {
      id: 'walk',
      facts: { speed: { type: 'NUMBER' } },
      layers: [
        {
          name: 'base',
          entry: 'idle',
          states: [
            { name: 'idle', motion: { slot: 'idle' } },
            { name: 'walk', motion: { slot: 'walk' } },
          ],
          transitions: [{ from: 'idle', to: 'walk', when: 'speed > 0.5', duration: 0 }],
        },
      ],
    },
  },
  clipSets: { base: { id: 'base', clips: { idle: 'idle', walk: 'walk' } } },
};

/** The scene's data as the gather writes it: a character on the graph, the ids it lists */
const SCENE = {
  id: 'p384Graph',
  sceneFile: 'p384Graph.ts',
  characters: [
    {
      id: 'animatedMan',
      controller: { kind: 'DYNAMIC_CHARACTER' },
      visual: { mesh: 'animated', __imported: true },
      animation: { graph: 'walk', clipSets: ['base'], mount: { scale: 0.5 }, lod: 'NONE' },
    },
  ],
  animGraphs: ['walk'],
  clipSets: ['base'],
} as SceneData;

/** The load's steps physics, characters and animation take part in, in its order (the animation
 * feature's hooks after the character's: the install order) */
const loadAsync = async (sceneData: SceneData) => {
  setLoadingSceneId(sceneData.id);
  physicsSceneHooks.loadStart!();
  await physicsSceneHooks.beforeAssets!();
  await physicsSceneHooks.assetsLoaded!(sceneData);
  await characterSceneHooks.assetsLoaded!(sceneData);
  await animationSceneHooks.assetsLoaded!(sceneData);
  physicsSceneHooks.objectsCreated!(sceneData);
  characterSceneHooks.objectsCreated!(sceneData);
  animationSceneHooks.objectsCreated!(sceneData);
  setLoadingSceneId(null);
  await physicsSceneHooks.entered!();
  physicsSceneHooks.loadSettled!();
  characterSceneHooks.loadSettled!();
};

test("a scene's character gets its graph, its Facts from its state once it's made", async () => {
  setAppData({
    json: { scenes: { [SCENE.id]: SCENE }, ...ANIMATION_TABLES },
    sceneFiles: {},
    tslMaterialFiles: {},
    postFxFiles: {},
  });
  await loadAsync(SCENE);
  const entityId = world.getEntityIdByAppId('animatedMan')!;
  const instance = world.getComponent(entityId, ComponentType.ANIMATION)!;
  expect(instance.graph?.streamName).toBe('anim:animatedMan');
  expect(instance.graph?.characterRoot).toBe(entityId);
  expect(getCharacterById('animatedMan')?.entityId).toBe(entityId);
  // Bound at the first evaluation after its create
  animationSystem(world, 1 / 60);
  expect(instance.graph?.character?.character.id).toBe('animatedMan');
  expect(instance.graph?.characterRoot).toBe(-1);
  expect(getAnimState(entityId, 'base')).toBe('idle');
  // Mounted on its body as it's bound: half the default 1.6 m down, a quarter turn, the asset's
  // scale over the fit
  const mount = instance.presentation!.values;
  expect(mount[PRESENTATION.Y]).toBeCloseTo(-0.8);
  expect(mount[PRESENTATION.YAW]).toBeCloseTo(Math.PI / 2);
  expect(mount[PRESENTATION.SCALE]).toBe(0.5);
  expect(instance.graph?.visualScale).toBe(0.5);
  // Its animation LOD (p388 D12)
  expect(instance.lodSource).toBe('NONE');
  expect(fns.lerror).not.toHaveBeenCalled();
  characterSceneHooks.exit?.(undefined);
  world.clearWorld();
  // No animation() install here to unlist the instance with its entity
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

/** The figure's graph (its stand) and set, and its rig, by id, as the gather writes them */
const RAGDOLL_TABLES = {
  animGraphs: {
    stand: {
      id: 'stand',
      facts: {},
      layers: [
        { name: 'base', entry: 'stand', states: [{ name: 'stand', motion: { slot: 'stand' } }] },
      ],
    },
  },
  clipSets: { figure: { id: 'figure', clips: { stand: 'stand' } } },
  rigs: {
    figureRig: { id: 'figureRig', importedAsset: 'ragdollFigure', roles: RAGDOLL_TEST_ROLES },
  },
};

/** A scene with a character on the ring figure, its ragdoll SIMULATED, getting up at rest by
 * default; its data lists the figure's rig (the gather lists a ragdoll's) */
const RAGDOLL_SCENE = {
  id: 'p406Ragdoll',
  sceneFile: 'p406Ragdoll.ts',
  characters: [
    {
      id: 'fallingMan',
      controller: { kind: 'DYNAMIC_CHARACTER', params: { config: { height: 1.8, radius: 0.3 } } },
      visual: { mesh: 'ragdollFigure', __imported: true },
      animation: { graph: 'stand', clipSets: ['figure'] },
      ragdoll: { mode: 'SIMULATED', totalMass: 60, getUp: 'AT_REST' },
    },
  ],
  animGraphs: ['stand'],
  clipSets: ['figure'],
  rigs: ['figureRig'],
} as SceneData;

test("a scene's character's ragdoll is pooled in the load after the bodies, its getUp its starts' default", async () => {
  setAppData({
    json: { scenes: { [RAGDOLL_SCENE.id]: RAGDOLL_SCENE }, ...RAGDOLL_TABLES },
    sceneFiles: {},
    tslMaterialFiles: {},
    postFxFiles: {},
  });
  fns.lwarn.mockClear();
  fns.lerror.mockClear();
  await loadAsync(RAGDOLL_SCENE);
  const entityId = world.getEntityIdByAppId('fallingMan')!;
  const instance = world.getComponent(entityId, ComponentType.ANIMATION)!;
  const character = getCharacterById('fallingMan')!;
  expect(character.entityId).toBe(entityId);
  // Pooled before the first step (the load's settle waited for it), of the key's mode and mass
  const ragdoll = instance.ragdoll!;
  expect(ragdoll).toMatchObject({ mode: 'SIMULATED', phase: 'POOLED' });
  expect(ragdoll.plan.totalMass).toBeCloseTo(60);
  // p406 Phase 5 (Section 5): pooled at the mount's scale (the config's height over the rest
  // height), before the body's bind mounts it with the same values
  const fit = 1.8 / instance.restHeight;
  expect(Math.abs(fit - 1)).toBeGreaterThan(0.05);
  expect(ragdoll.scale).toBeCloseTo(fit, 9);
  expect(instance.presentation!.values[PRESENTATION.SCALE]).toBeCloseTo(fit, 9);
  expect(instance.presentation!.values[PRESENTATION.Y]).toBeCloseTo(-0.9, 9);
  const mounted = Array.from(instance.presentation!.values.subarray(0, PRESENTATION.SCALE + 1));
  animationSystem(world, 1 / 60);
  expect(instance.graph!.character).not.toBeNull();
  expect(Array.from(instance.presentation!.values.subarray(0, PRESENTATION.SCALE + 1))).toEqual(
    mounted
  );
  const bodies = getRagdollBodies(entityId, world)!;
  expect(bodies.length).toBe(14);
  for (const body of bodies) expect(world.getRigidBody(body.entityId)!.isEnabledSync()).toBe(false);
  // After the character's body in the fresh world (the load's order: the list's characters first)
  const capsule = world.getRigidBody(entityId)!.id;
  expect(ragdoll.bodyIds.every((id) => id > capsule)).toBe(true);
  // The world's PGS iterations told at the load, after the scene code
  expect(fns.lwarn).toHaveBeenCalledWith(
    expect.stringContaining(
      `The scene "p406Ragdoll"'s character "fallingMan": the world steps 1 internal PGS iteration(s)`
    )
  );
  expect(fns.lerror).not.toHaveBeenCalled();

  // A start on the character gets up at rest by default; one giving its getUp keeps it
  fns.step = 0;
  expect(await startRagdollAsync(entityId, { mode: 'SIMULATED', from: 'REFERENCE' })).toBe(true);
  expect(character.controlMode).toBe('DETACHED');
  expect(ragdoll.atRest).not.toBeNull();
  expect(stopRagdoll(entityId, { getUp: false })).toBe(true);
  expect(
    await startRagdollAsync(entityId, { mode: 'SIMULATED', from: 'REFERENCE', getUp: 'MANUAL' })
  ).toBe(true);
  expect(ragdoll.atRest).toBeNull();
  expect(instance.ragdoll).toBe(ragdoll);
  fns.step = -1;
  characterSceneHooks.exit?.(undefined);
  world.clearWorld();
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

// p406 Phase 5 (T8)
test("a scene's character's onTumble binds its tumbles in the load, its onDeath its deaths' defaults", async () => {
  const scene = {
    ...RAGDOLL_SCENE,
    id: 'p406Tumble',
    characters: [
      {
        ...RAGDOLL_SCENE.characters![0],
        // No height (the dynamic controller's default) and the asset's mount scale over the fit
        controller: { kind: 'DYNAMIC_CHARACTER' },
        animation: { graph: 'stand', clipSets: ['figure'], mount: { scale: 0.9 } },
        ragdoll: {
          mode: 'VISUAL',
          onTumble: 'VISUAL',
          onDeath: { slot: 'fall', rest: 'SLEEP', atRest: { minTime: 3 } },
        },
      },
    ],
  } as SceneData;
  setAppData({
    json: { scenes: { [scene.id]: scene }, ...RAGDOLL_TABLES },
    sceneFiles: {},
    tslMaterialFiles: {},
    postFxFiles: {},
  });
  fns.lwarn.mockClear();
  fns.lerror.mockClear();
  await loadAsync(scene);
  const entityId = world.getEntityIdByAppId('fallingMan')!;
  const instance = world.getComponent(entityId, ComponentType.ANIMATION)!;
  expect(instance.ragdoll).toMatchObject({ mode: 'VISUAL', phase: 'POOLED' });
  // Pooled at the asset's mount's scale, down half the controller's default height
  expect(instance.ragdoll!.scale).toBeCloseTo(0.9, 9);
  expect(instance.presentation!.values[PRESENTATION.Y]).toBeCloseTo(
    -DYNAMIC_CHARACTER_DEFAULT_HEIGHT / 2,
    9
  );
  expect(DYNAMIC_CHARACTER_DEFAULT_HEIGHT).toBe(DEFAULT_CONFIG.height);
  // Bound in the load by the instance's entity, the character's (its body came after)
  expect(instance.ragdollTumble?.tumble.characterEntityId).toBe(entityId);
  expect(getCharacterById('fallingMan')!.entityId).toBe(entityId);
  // (The test before leaves its character registered: replaced, warned)
  expect(fns.lwarn).not.toHaveBeenCalledWith(expect.stringMatching(/ragdoll|Ragdoll/));
  expect(fns.lerror).not.toHaveBeenCalled();

  // A death from code takes the key's slot (the graph has none: at once), rest and atRest; its
  // own options win
  expect(await startRagdollDeathAsync(entityId)).toBe(true);
  expect(fns.lwarn).toHaveBeenCalledWith(
    expect.stringContaining('its graph has no slot "fall": the ragdoll starts at once.')
  );
  expect(instance.ragdollDeath).toMatchObject({ rest: 'SLEEP', opts: { atRest: { minTime: 3 } } });
  expect(stopRagdoll(entityId, { getUp: false })).toBe(true);
  expect(await startRagdollDeathAsync(entityId, { slot: 'stand', rest: 'FREEZE' })).toBe(true);
  expect(instance.ragdollDeath).toMatchObject({ rest: 'FREEZE', opts: { slot: 'stand' } });
  expect(stopRagdoll(entityId, { getUp: false })).toBe(true);

  characterSceneHooks.exit?.(undefined);
  world.clearWorld();
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});
