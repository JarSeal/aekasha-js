import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { z } from 'zod';
import { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type {
  CharacterBrainSpec,
  CharacterControllerFactoryOpts,
  CharacterControllerSpec,
} from './ActorTypes';
import type { CharacterObject } from './CharacterTypes';
import {
  createBrain,
  createCharacterOfKind,
  getBrainKinds,
  getCharacterBrainParamsSchema,
  getCharacterControllerParamsSchema,
  preloadControllerKindAsync,
  registerBrainKind,
  registerCharacterBrainParamsSchema,
  registerCharacterControllerParamsSchema,
  registerControllerKind,
  unregisterBrainKind,
  unregisterCharacterBrainParamsSchema,
  unregisterCharacterControllerParamsSchema,
  unregisterControllerKind,
} from './ActorKinds';

let world: ECSWorld;
beforeAll(() => {
  world = new ECSWorld({ applyGlobalPlugins: false });
});

// The kind maps are filled by declaration merging, so a test's own kinds are cast
const spec = (kind: string, params?: unknown) =>
  ({ kind, params }) as unknown as CharacterBrainSpec;

describe('brain kinds', () => {
  it('makes a brain with its kind factory, the params defaulting to {}', () => {
    const seen: unknown[] = [];
    registerBrainKind(
      'TEST_A' as never,
      ((params: unknown, characterId: string) => {
        seen.push(params, characterId);
        return { kind: 'TEST_A', think: () => {} };
      }) as never
    );
    expect(getBrainKinds()).toContain('TEST_A');
    expect(createBrain(spec('TEST_A'), 'c1').kind).toBe('TEST_A');
    createBrain(spec('TEST_A', { n: 1 }), 'c2');
    expect(seen).toEqual([{}, 'c1', { n: 1 }, 'c2']);
    expect(unregisterBrainKind('TEST_A')).toBe(true);
    expect(unregisterBrainKind('TEST_A')).toBe(false);
  });

  it('throws on an unknown kind, naming the registered ones', () => {
    registerBrainKind('TEST_B' as never, (() => ({ kind: 'TEST_B', think: () => {} })) as never);
    expect(() => createBrain(spec('NOPE'), 'c1')).toThrow(/'NOPE'.*TEST_B/);
    unregisterBrainKind('TEST_B');
  });
});

describe('controller kinds', () => {
  it('throws on an unknown controller kind before resolving the visual', async () => {
    await expect(
      createCharacterOfKind({
        id: 'c1',
        visual: 'missing',
        controller: { kind: 'NOPE' } as unknown as CharacterControllerSpec,
      })
    ).rejects.toThrow(/Unknown controller kind 'NOPE'/);
  });
});

// p846 Phase 1
describe('controller kind preloads', () => {
  it('run the preload of a registered kind, and resolve false for an unknown one', async () => {
    const preloadAsync = vi.fn(async () => {});
    registerControllerKind('TEST_PRELOAD' as never, (async () => ({})) as never, { preloadAsync });
    expect(await preloadControllerKindAsync('TEST_PRELOAD')).toBe(true);
    expect(preloadAsync).toHaveBeenCalledTimes(1);
    expect(await preloadControllerKindAsync('NOPE')).toBe(false);

    // Registered again without one, it has none; unregistered, it's unknown
    registerControllerKind('TEST_PRELOAD' as never, (async () => ({})) as never);
    expect(await preloadControllerKindAsync('TEST_PRELOAD')).toBe(true);
    expect(preloadAsync).toHaveBeenCalledTimes(1);
    expect(unregisterControllerKind('TEST_PRELOAD')).toBe(true);
    expect(await preloadControllerKindAsync('TEST_PRELOAD')).toBe(false);
  });
});

describe('params schemas', () => {
  it('are kept per brain and per controller kind until unregistered', () => {
    const brainSchema = z.object({ speed: z.number() });
    const controllerSchema = z.object({ config: z.object({}) });
    registerCharacterBrainParamsSchema('TEST_SCHEMA', brainSchema);
    registerCharacterControllerParamsSchema('TEST_SCHEMA', controllerSchema);
    expect(getCharacterBrainParamsSchema('TEST_SCHEMA')).toBe(brainSchema);
    expect(getCharacterControllerParamsSchema('TEST_SCHEMA')).toBe(controllerSchema);
    expect(unregisterCharacterBrainParamsSchema('TEST_SCHEMA')).toBe(true);
    expect(unregisterCharacterBrainParamsSchema('TEST_SCHEMA')).toBe(false);
    expect(getCharacterBrainParamsSchema('TEST_SCHEMA')).toBeUndefined();
    expect(getCharacterControllerParamsSchema('TEST_SCHEMA')).toBe(controllerSchema);
    expect(unregisterCharacterControllerParamsSchema('TEST_SCHEMA')).toBe(true);
  });
});

describe("createCharacterOfKind's pose and world bounds", () => {
  /** A controller kind that records what its factory got and the visual's pose at its call */
  const seen: { opts?: CharacterControllerFactoryOpts<unknown>; pos?: THREE.Vector3 } = {};
  const registerRecordingKind = () =>
    registerControllerKind(
      'TEST_POSE' as never,
      (async (opts: CharacterControllerFactoryOpts<unknown>) => {
        const entityId = opts.visual.userData.entityId as number;
        seen.opts = opts;
        seen.pos = world.getTransform(entityId).position.clone();
        return {} as CharacterObject;
      }) as never
    );
  const controller = { kind: 'TEST_POSE' } as unknown as CharacterControllerSpec;

  const createVisual = (appId: string) => {
    const entityId = world.createEntity({ appId });
    const object = new THREE.Group();
    object.userData = { id: appId, entityId };
    world.addComponent(entityId, ComponentType.OBJECT3D, { value: object, _lastVersion: -1 });
    return { entityId, object };
  };

  it('places the visual before the factory runs, each axis given replacing its own', async () => {
    registerRecordingKind();
    const { entityId, object } = createVisual('posed');
    object.position.set(1, 2, 3);
    await createCharacterOfKind({
      id: 'posed',
      visual: 'posed',
      controller,
      position: { x: 5, z: -4 },
      rotation: { y: Math.PI / 2 },
      worldBounds: { action: 'DISABLE' },
    });
    expect(seen.pos?.toArray()).toEqual([5, 2, -4]);
    const rot = world.getTransform(entityId).rotation;
    expect(rot.y).toBeCloseTo(Math.SQRT1_2);
    expect(rot.w).toBeCloseTo(Math.SQRT1_2);
    expect(object.position.toArray()).toEqual([5, 2, -4]);
    expect(seen.opts?.worldBounds).toEqual({ action: 'DISABLE' });
    unregisterControllerKind('TEST_POSE');
  });

  it('leaves the visual where it is without them, and passes no world bounds', async () => {
    registerRecordingKind();
    const { object } = createVisual('unposed');
    object.position.set(1, 2, 3);
    world.setTransform(object.userData.entityId as number, { pos: { x: 1, y: 2, z: 3 } });
    await createCharacterOfKind({ id: 'unposed', visual: object, controller });
    expect(seen.pos?.toArray()).toEqual([1, 2, 3]);
    expect(seen.opts?.worldBounds).toBeUndefined();
    unregisterControllerKind('TEST_POSE');
  });

  it('throws when a pose is given for a visual without an entity', async () => {
    registerRecordingKind();
    await expect(
      createCharacterOfKind({
        id: 'loose',
        visual: new THREE.Group(),
        controller,
        position: { y: 1 },
      })
    ).rejects.toThrow(/'loose' has no entity to place/);
    unregisterControllerKind('TEST_POSE');
  });
});
