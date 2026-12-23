import { beforeAll, expect, test, vi } from 'vitest';

// The logs are stand-ins; an imported asset's grouped spawn is the kernel's
// (SpawnImported.test.ts), here a group carrying the animation test rig's instance
const fns = vi.hoisted(() => ({ lerror: vi.fn(), lwarn: vi.fn() }));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lerror: fns.lerror,
  lwarn: fns.lwarn,
}));
vi.mock(import('../../kernel/assets/import/SpawnImported'), async (importOriginal) => {
  const { createGroupEntity } = await import('../../kernel/scene/Group');
  const { getECSWorld } = await import('../../kernel/ecs/ECS');
  const { createGraphTestInstance } = await import('./graph/AnimGraphTestRig');
  return {
    ...(await importOriginal()),
    spawnImportedAsset: (async (_id: string, params: { entityOpts: { appId: string } }) => {
      const groupEntityId = createGroupEntity({ appId: params.entityOpts.appId });
      createGraphTestInstance(getECSWorld(), groupEntityId);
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
import { registerDynamicCharacterKind } from '../character/DynamicCharacterKind';
import { physicsSceneHooks } from '../physics/PhysicsFeature';
import { createPhysicsWorld, initPhysics } from '../physics/PhysicsWorld';
import { attachSceneCharacterGraphsAsync } from './AnimationSceneSpawn';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from './AnimationSystem';
import { PRESENTATION } from './AnimationTypes';
import { getAnimState } from './graph/AnimGraphApi';
import { graphTestRuntime } from './graph/AnimGraphTestRig';

// p384 Phase 4 (G19): a scene JSON's character on an animated imported visual through a scene
// load's steps, on a MAIN_THREAD physics world with the DYNAMIC_CHARACTER kind: its graph attached
// before its body exists, the character's state bound once its create has put it on the group.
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
 * feature's `assetsLoaded` after the character's: the install order) */
const loadAsync = async (sceneData: SceneData) => {
  setLoadingSceneId(sceneData.id);
  physicsSceneHooks.loadStart!();
  await physicsSceneHooks.beforeAssets!();
  await physicsSceneHooks.assetsLoaded!(sceneData);
  await characterSceneHooks.assetsLoaded!(sceneData);
  await attachSceneCharacterGraphsAsync(sceneData);
  physicsSceneHooks.objectsCreated!(sceneData);
  characterSceneHooks.objectsCreated!(sceneData);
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
