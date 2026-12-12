import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

// The logs are stand-ins; the release records what exists when stepping is released; an imported
// asset's grouped spawn is the kernel's (SpawnImported.test.ts), here a group with its params kept
const fns = vi.hoisted(() => ({
  lerror: vi.fn(),
  lwarn: vi.fn(),
  onRelease: null as null | (() => void),
  spawnParams: [] as unknown[],
}));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lerror: fns.lerror,
  lwarn: fns.lwarn,
}));
vi.mock(import('../physics/PhysicsStepping'), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    releasePhysicsStepping: () => {
      fns.onRelease?.();
      original.releasePhysicsStepping();
    },
  };
});
vi.mock(import('../../kernel/assets/import/SpawnImported'), async (importOriginal) => {
  const { createGroupEntity } = await import('../../kernel/scene/Group');
  return {
    ...(await importOriginal()),
    spawnImportedAsset: (async (id: string, params: { entityOpts: { appId: string } }) => {
      fns.spawnParams.push({ id, ...params });
      return {
        meshEntityIds: [],
        physicsEntityIds: [],
        groupEntityId: createGroupEntity({ appId: params.entityOpts.appId }),
      };
    }) as never,
  };
});

import type * as THREE from 'three/webgpu';
import { initEnvironment, loadConfig } from '../../kernel/config/Config';
import { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { createGeometry } from '../../kernel/assets/Geometry';
import { createMaterial } from '../../kernel/assets/Material';
import { createGroupEntity, getGroupByAppId } from '../../kernel/scene/Group';
import { createRootScene, type SceneData } from '../../kernel/scene/Scene';
import { physicsSceneHooks } from '../physics/PhysicsFeature';
import { getPhysicsEntityBody } from '../physics/PhysicsEntity';
import { isPhysicsSteppingHeld } from '../physics/PhysicsStepping';
import { createPhysicsWorld, initPhysics } from '../physics/PhysicsWorld';
import {
  registerBrainKind,
  registerCharacterControllerParamsSchema,
  registerControllerKind,
  unregisterCharacterControllerParamsSchema,
  unregisterControllerKind,
} from './ActorKinds';
import { getCharacterById } from './Character';
import { HUMANOID_CAPSULE } from './CharacterBodyPlans';
import { characterSceneHooks } from './CharacterFeature';
import { registerDynamicCharacterKind } from './DynamicCharacterKind';
import { registerCharacterBodyPlan, registerCharacterVisualFactory } from './CharacterRegistries';
import type { SceneCharacterDef } from './CharacterSchema';

// p846 Phase 3: a scene's JSON characters through the scene hooks, on a MAIN_THREAD physics world,
// with the DYNAMIC_CHARACTER kind and its controller. The gather's side:
// devTools/gather/characters.test.ts.

/** The params the recording brain kinds got, by character id */
const brainParams = new Map<string, unknown>();
/** The visual factory's calls: its params and context */
const factoryCalls: unknown[] = [];

let world: ECSWorld;
beforeAll(async () => {
  world = new ECSWorld();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  loadConfig({ physics: { enabled: true, workerTarget: 'MAIN_THREAD' } });
  await initPhysics(true);
  await createPhysicsWorld();
  createRootScene();
  createGeometry({ id: 'p846Box', type: 'BOX', params: {}, isPersistent: true });
  createMaterial({ id: 'p846Mat', type: 'BASIC', params: {}, isPersistent: true });
  registerDynamicCharacterKind();
  registerCharacterBodyPlan('HUMANOID_CAPSULE', HUMANOID_CAPSULE);
  // The player brains' kinds, recording their params (their input is PlayerBrains.test.ts')
  for (const kind of ['TANK', 'CAMERA_RELATIVE'] as const) {
    registerBrainKind(kind, ((params: unknown, characterId: string) => {
      brainParams.set(characterId, params);
      return { kind, think: () => {} };
    }) as never);
  }
  registerCharacterVisualFactory('p846Capsule', async (params, context) => {
    factoryCalls.push({ params, context });
    // A texture load's wait
    await Promise.resolve();
    const appId = `${context.characterId}Visual`;
    createGroupEntity({ appId });
    return getGroupByAppId(appId)!;
  });
});

afterEach(() => {
  characterSceneHooks.exit?.(undefined);
  world.clearWorld();
  brainParams.clear();
  factoryCalls.length = 0;
  fns.spawnParams.length = 0;
  fns.onRelease = null;
  fns.lerror.mockClear();
});

const DYNAMIC = { kind: 'DYNAMIC_CHARACTER' as const };
const FACTORY_VISUAL = { factory: 'p846Capsule', params: { beakColor: '#333' } };

/** A scene's data with characters (the gather's output) */
const sceneWith = (id: string, characters: unknown[]): SceneData => ({
  id,
  sceneFile: `${id}.ts`,
  characters: characters as SceneCharacterDef[],
});

/** The scene load's steps physics and characters take part in, in its order; resolves once
 * physics' `entered` has settled and released stepping */
const loadAsync = async (sceneData: SceneData) => {
  physicsSceneHooks.loadStart!();
  await physicsSceneHooks.beforeAssets!();
  await physicsSceneHooks.assetsLoaded!(sceneData);
  await characterSceneHooks.assetsLoaded!(sceneData);
  physicsSceneHooks.objectsCreated!(sceneData);
  characterSceneHooks.objectsCreated!(sceneData);
  await physicsSceneHooks.entered!();
  physicsSceneHooks.loadSettled!();
  characterSceneHooks.loadSettled!();
};

/** The character's body's position */
const getBodyPosition = (id: string) =>
  getPhysicsEntityBody(world, getCharacterById(id)!.entityId)!.pos;

describe("a scene's characters (p846 Phase 3)", () => {
  test('are made before stepping is released, controllers included, at their pose', async () => {
    let atRelease: unknown[] = [];
    fns.onRelease = () => {
      atRelease = ['runner', 'tank'].map((id) => getCharacterById(id)?.controller?.kind);
    };
    await loadAsync(
      sceneWith('p846Load', [
        {
          id: 'runner',
          controller: {
            ...DYNAMIC,
            params: { config: { height: 1.8, jumpAmount: 6 } },
          },
          visual: FACTORY_VISUAL,
          position: { x: 2, y: 1, z: -3 },
          rotation: { x: 0, y: Math.PI / 2, z: 0 },
          worldBounds: { action: 'DISABLE' },
        },
        {
          id: 'tank',
          name: 'Tank',
          controller: DYNAMIC,
          brain: { kind: 'TANK', params: { bindings: 'default', runMode: 'HOLD' } },
          visual: { mesh: 'tankMesh', __mesh: { props: { geo: 'p846Box', mat: 'p846Mat' } } },
        },
      ])
    );
    expect(fns.lerror).not.toHaveBeenCalled();
    expect(atRelease).toEqual(['DYNAMIC_CHARACTER', 'DYNAMIC_CHARACTER']);
    expect(isPhysicsSteppingHeld()).toBe(false);

    const runner = getCharacterById('runner')!;
    // The factory's visual, its params, the character's size and the scene
    expect(world.getEntityIdByAppId('runnerVisual')).toBe(runner.entityId);
    expect(factoryCalls).toEqual([
      {
        params: { beakColor: '#333' },
        context: { characterId: 'runner', sceneId: 'p846Load', height: 1.8, radius: 0.5 },
      },
    ]);
    expect(getBodyPosition('runner')).toEqual({ x: 2, y: 1, z: -3 });
    const visual = world.getComponent(runner.entityId, ComponentType.OBJECT3D)!.value;
    expect(visual.rotation.y).toBeCloseTo(Math.PI / 2);
    // Its facing is the rotation's yaw, not +x (the steps since have turned it nowhere)
    const state = runner.controller!.state as { charRotation: number };
    expect(state.charRotation).toBeCloseTo(Math.PI / 2);
    // The config, and the world bounds with the body (DYNAMIC_CHARACTER's hand-off)
    expect(
      (runner.controller as unknown as { config: { values: { jumpAmount: number } } }).config.values
        .jumpAmount
    ).toBe(6);
    expect(world.getComponent(runner.entityId, ComponentType.WORLD_BOUNDS)).toEqual({
      action: 'DISABLE',
    });

    // A mesh visual: the mesh asset made with the character's id as its app id
    const tank = getCharacterById('tank')!;
    expect(world.getEntityIdByAppId('tank')).toBe(tank.entityId);
    expect(getBodyPosition('tank')).toEqual({ x: 0, y: 0, z: 0 });
    // A bindings player brain's map is the scene's
    expect(brainParams.get('tank')).toEqual({
      bindings: 'default',
      runMode: 'HOLD',
      sceneId: 'p846Load',
    });
    // Both tagged as the scene JSON's, named
    expect(world.getComponent(tank.entityId, ComponentType.DEBUG_DATA)).toMatchObject({
      source: 'SCENE_JSON',
      name: 'Tank',
    });
    expect(world.getComponent(runner.entityId, ComponentType.DEBUG_DATA)?.source).toBe(
      'SCENE_JSON'
    );
  });

  test("hold the release for a controller that's set later than its body's create", async () => {
    // As the worker targets' mass read: the controller lands a macrotask after the body
    let isControllerSet = false;
    registerControllerKind(
      'P846_LATE' as never,
      (async ({ visual }: { visual: THREE.Object3D }) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        isControllerSet = true;
        return { entityId: visual.userData.entityId };
      }) as never
    );
    let wasSetAtRelease: boolean | undefined;
    fns.onRelease = () => {
      wasSetAtRelease = isControllerSet;
    };
    try {
      await loadAsync(
        sceneWith('p846Late', [
          { id: 'late', controller: { kind: 'P846_LATE' }, visual: FACTORY_VISUAL },
        ])
      );
    } finally {
      unregisterControllerKind('P846_LATE');
    }
    expect(wasSetAtRelease).toBe(true);
  });

  test("resolve a CAMERA_RELATIVE brain's camera by app id, and skip the brain of a missing one", async () => {
    const cameraEntityId = world.createEntity({ appId: 'p846Cam' });
    const follower = (id: string, camera: string) => ({
      id,
      controller: DYNAMIC,
      brain: { kind: 'CAMERA_RELATIVE', params: { inputMap: 'walk', cameraEntityId: camera } },
      visual: FACTORY_VISUAL,
    });
    await loadAsync(
      sceneWith('p846Cameras', [follower('seeing', 'p846Cam'), follower('blind', 'noCam')])
    );
    // An input map's brain gets no sceneId (its map's scene is its JSON's)
    expect(brainParams.get('seeing')).toEqual({ inputMap: 'walk', cameraEntityId });
    expect(getCharacterById('seeing')?.brain?.kind).toBe('CAMERA_RELATIVE');
    expect(brainParams.has('blind')).toBe(false);
    expect(getCharacterById('blind')?.brain).toBeFalsy();
    expect(fns.lerror).toHaveBeenCalledWith(
      `The scene "p846Cameras"'s character "blind" has no brain: no camera has the app id "noCam" (its CAMERA_RELATIVE brain's cameraEntityId).`
    );
  });

  test("spawn an imported visual in one group, the character's id its app id", async () => {
    await loadAsync(
      sceneWith('p846Import', [
        {
          id: 'crateMan',
          controller: DYNAMIC,
          visual: { mesh: 'crate', material: 'p846Mat', __imported: true },
        },
      ])
    );
    expect(fns.spawnParams).toEqual([
      {
        id: 'crate',
        group: true,
        material: 'p846Mat',
        castShadow: true,
        receiveShadow: true,
        entityOpts: { appId: 'crateMan' },
      },
    ]);
    expect(getCharacterById('crateMan')?.entityId).toBe(world.getEntityIdByAppId('crateMan'));
  });

  test('leave out, logged, an unknown kind or factory and params their schema refuses', async () => {
    registerCharacterControllerParamsSchema('DYNAMIC_CHARACTER', {
      safeParse: (params: { bodyPlan?: string }) =>
        params.bodyPlan === 'NOPE'
          ? { success: false, error: { issues: [{ path: ['bodyPlan'], message: 'Unknown' }] } }
          : { success: true, data: params },
    } as never);
    try {
      await loadAsync(
        sceneWith('p846Skips', [
          { id: 'hover', controller: { kind: 'HOVER' }, visual: FACTORY_VISUAL },
          { id: 'faceless', controller: DYNAMIC, visual: { factory: 'nobody' } },
          {
            id: 'planless',
            controller: { ...DYNAMIC, params: { bodyPlan: 'NOPE' } },
            visual: FACTORY_VISUAL,
          },
          { id: 'fine', controller: DYNAMIC, visual: FACTORY_VISUAL },
        ])
      );
    } finally {
      unregisterCharacterControllerParamsSchema('DYNAMIC_CHARACTER');
    }
    const errors = fns.lerror.mock.calls.map(([message]) => message as string);
    expect(errors).toEqual([
      expect.stringMatching(
        /^The scene "p846Skips"'s character "hover" wasn't made: no controller kind 'HOVER' is registered/
      ),
      expect.stringMatching(
        /^The scene "p846Skips"'s character "faceless" wasn't made: no visual factory 'nobody' is registered/
      ),
      `The scene "p846Skips"'s character "planless" wasn't made: its controller's params don't fit 'DYNAMIC_CHARACTER': bodyPlan: Unknown.`,
    ]);
    // Only the one that could be made, and no visual for the others
    expect(['hover', 'faceless', 'planless', 'fine'].map((id) => !!getCharacterById(id))).toEqual([
      false,
      false,
      false,
      true,
    ]);
    expect(factoryCalls).toHaveLength(1);
  });

  test("log a visual deleted before its character, and keep another scene's characters out", async () => {
    const sceneData = sceneWith('p846Deleted', [
      { id: 'gone', controller: DYNAMIC, visual: FACTORY_VISUAL },
    ]);
    await characterSceneHooks.assetsLoaded!(sceneData);
    world.deleteEntity(world.getEntityIdByAppId('goneVisual')!);
    characterSceneHooks.objectsCreated!(sceneData);
    expect(fns.lerror).toHaveBeenCalledWith(
      `The scene "p846Deleted"'s character "gone" wasn't made: its visual's entity was deleted before it (the scene code?).`
    );

    await characterSceneHooks.assetsLoaded!(
      sceneWith('p846Prepared', [{ id: 'stray', controller: DYNAMIC, visual: FACTORY_VISUAL }])
    );
    characterSceneHooks.objectsCreated!(sceneWith('p846Other', [{ id: 'other' }]));
    expect(getCharacterById('stray')).toBeUndefined();
  });
});
