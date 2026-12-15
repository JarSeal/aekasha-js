import type * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { setAppData } from '../../kernel/scene/AppData';
import { setLoadingSceneId, type SceneData } from '../../kernel/scene/Scene';
import type { CharacterObject } from '../character/CharacterTypes';
import { attachSceneCharacterGraphsAsync } from './AnimationSceneSpawn';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from './AnimationSystem';
import type { AnimationData } from './AnimationTypes';
import {
  getAnimState,
  getSceneAnimGraph,
  setAnimationClipSet,
  setAnimationGraphAsync,
} from './graph/AnimGraphApi';
import type { AnimGraphDef, ClipSetDef } from './graph/AnimGraphTypes';
import { createGraphTestInstance, graphTestRuntime } from './graph/AnimGraphTestRig';
import { clearClipSetMetadata } from './graph/ClipSets';

// p384 Phase 4 (G18, G19): graphs and clip sets by id in the scene's data, a rig's roles as the
// masks' default, and a scene JSON's character put on its graph before its body exists.

const warn = vi.hoisted(() => vi.fn());
const error = vi.hoisted(() => vi.fn());
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
  lerror: error,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;

/** idle and walk on `speed`, a layer masked from the spine by role */
const GRAPH = {
  id: 'walk',
  facts: { speed: { type: 'NUMBER' } },
  masks: { upper: [{ role: 'SPINE_1', weight: 1 }] },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        { name: 'walk', motion: { slot: 'walk' } },
      ],
      transitions: [
        { from: 'idle', to: 'walk', when: 'speed > 0.5', duration: 0 },
        { from: 'walk', to: 'idle', when: 'speed < 0.2', duration: 0 },
      ],
    },
    {
      name: 'upper',
      mask: 'upper',
      entry: 'wave',
      states: [{ name: 'wave', motion: { slot: 'wave' } }],
    },
  ],
} satisfies AnimGraphDef & { id: string };

const BASE = { id: 'base', clips: { idle: 'idle', walk: 'walk', wave: 'wave' } };
const RUNNING = { id: 'running', clips: { walk: 'run' } } satisfies ClipSetDef & { id: string };

/** The app's data: one scene listing the graph, the sets and the test character's rig, their
 * definitions in the data's tables by id */
const setSceneData = (scene: Partial<SceneData> = {}) => {
  setAppData({
    json: {
      scenes: {
        a: {
          id: 'a',
          animGraphs: ['walk'],
          clipSets: ['base', 'running'],
          rigs: ['characterRig'],
          ...scene,
        },
      },
      animGraphs: { walk: GRAPH },
      clipSets: { base: BASE, running: RUNNING },
      rigs: {
        characterRig: {
          id: 'characterRig',
          importedAsset: 'character',
          roles: { SPINE_1: 'spine' },
        },
      },
    },
    sceneFiles: {},
    tslMaterialFiles: {},
    postFxFiles: {},
  });
};

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data, root } = createGraphTestInstance(world));
  setSceneData();
  setLoadingSceneId('a');
  warn.mockClear();
  error.mockClear();
});

afterEach(() => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
  clearClipSetMetadata();
  setLoadingSceneId(null);
  root.removeFromParent();
});

const run = (frames: number, dt = 0.25) => {
  for (let i = 0; i < frames; i++) animationSystem(world, dt);
};

describe('ids in the scene’s data', () => {
  test('a graph and its clip sets by id, the import’s rig’s roles for its masks', async () => {
    expect(await setAnimationGraphAsync(entityId, 'walk', { clipSets: { base: 'base' } })).toBe(
      true
    );
    expect(data.graph!.graph.def).toBe(GRAPH);
    // The mask from SPINE_1 by the rig's roles: the spine and the arm under it
    expect([...data.graph!.layers[1].mask!]).toEqual([0, 1, 1, 0]);
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('idle');
    // A set swapped in by id
    expect(setAnimationClipSet(entityId, 'mood', 'running')).toBe(true);
    expect(data.graph!.clipSets.map(({ set }) => set)).toEqual([BASE, RUNNING]);
  });

  test('refuses an id the scene’s data lacks, naming the list to add it to', async () => {
    expect(await setAnimationGraphAsync(entityId, 'run', { clipSets: { base: 'base' } })).toBe(
      false
    );
    expect(warn).toHaveBeenLastCalledWith(
      `setAnimationGraphAsync: entity ${entityId}: no animation graph "run" in the scene "a"'s data (list it in its animGraphs).`
    );
    expect(await setAnimationGraphAsync(entityId, GRAPH, { clipSets: { base: 'gone' } })).toBe(
      false
    );
    expect(warn.mock.lastCall![0]).toContain(
      `the clip set "base": no clip set "gone" in the scene "a"'s data (list it in its clipSets)`
    );
    expect(await setAnimationGraphAsync(entityId, GRAPH, { clipSets: { base: 'base' } })).toBe(
      true
    );
    expect(setAnimationClipSet(entityId, 'mood', 'gone')).toBe(false);
    setLoadingSceneId(null);
    expect(await setAnimationGraphAsync(entityId, 'walk', { clipSets: { base: 'base' } })).toBe(
      false
    );
    expect(warn.mock.lastCall![0]).toContain('no scene is loading or current');
  });

  test('finds an id in the data’s tables only when the scene lists it', async () => {
    expect(getSceneAnimGraph('walk')).toBe(GRAPH);
    // The data has the graph and the set (another scene lists them), this scene doesn't
    setSceneData({ animGraphs: [], clipSets: ['running'], rigs: [] });
    expect(getSceneAnimGraph('walk')).toBeUndefined();
    expect(await setAnimationGraphAsync(entityId, 'walk', { clipSets: { base: 'base' } })).toBe(
      false
    );
    expect(warn).toHaveBeenLastCalledWith(
      `setAnimationGraphAsync: entity ${entityId}: no animation graph "walk" in the scene "a"'s data (list it in its animGraphs).`
    );
    expect(await setAnimationGraphAsync(entityId, GRAPH, { clipSets: { base: 'base' } })).toBe(
      false
    );
    expect(warn.mock.lastCall![0]).toContain(
      `no clip set "base" in the scene "a"'s data (list it in its clipSets)`
    );
    expect(
      await setAnimationGraphAsync(entityId, GRAPH, { clipSets: { base: BASE, mood: 'running' } })
    ).toBe(true);
    // No rig listed: the mask's role names no bone
    expect([...data.graph!.layers[1].mask!]).toEqual([0, 0, 0, 0]);
  });

  test('given roles over the rig’s, and no rig: the role names no bone', async () => {
    expect(
      await setAnimationGraphAsync(entityId, 'walk', {
        clipSets: { base: 'base' },
        roles: { SPINE_1: 'arm' },
      })
    ).toBe(true);
    expect([...data.graph!.layers[1].mask!]).toEqual([0, 0, 1, 0]);
    setSceneData({ rigs: [] });
    expect(await setAnimationGraphAsync(entityId, 'walk', { clipSets: { base: 'base' } })).toBe(
      true
    );
    expect([...data.graph!.layers[1].mask!]).toEqual([0, 0, 0, 0]);
  });
});

describe('a scene JSON’s character (G19)', () => {
  const sceneData = (animation: unknown) =>
    ({
      id: 'a',
      characters: [{ id: 'hero', animation }],
    }) as unknown as Pick<SceneData, 'id' | 'characters'>;

  test('gets its graph before its body, its Facts from the character once it’s there', async () => {
    world.addComponent(entityId, ComponentType.APP_ID, { id: 'hero', isFixed: true });
    await attachSceneCharacterGraphsAsync(sceneData({ graph: 'walk', clipSets: ['base'] }));
    expect(data.graph!.graph.def).toBe(GRAPH);
    expect(data.graph!.streamName).toBe('anim:hero');
    expect(data.graph!.clipSets.map(({ name }) => name)).toEqual(['base']);
    run(2);
    expect(data.graph!.character).toBeNull();
    expect(getAnimState(entityId, 'base')).toBe('idle');
    // The create resolves: the character's state fills `speed` from the next frame
    const state = { relVelocity: { x: 2, y: 0, z: 0 }, charRotation: 0 };
    world.addComponent(entityId, ComponentType.CHARACTER, {
      id: 'hero',
      controller: { kind: 'DYNAMIC_CHARACTER', tick: () => {}, state },
    } as unknown as CharacterObject);
    run(1);
    expect(data.graph!.character?.character.id).toBe('hero');
    expect(data.graph!.characterRoot).toBe(-1);
    expect(getAnimState(entityId, 'base')).toBe('walk');
  });

  test('logs a character whose instance isn’t there, or whose graph doesn’t attach', async () => {
    await attachSceneCharacterGraphsAsync(sceneData({ graph: 'walk' }));
    expect(error).toHaveBeenLastCalledWith(
      `The scene "a"'s character "hero" has no animated instance for its graph "walk" (its visual wasn't made, or its import has no skins or clips).`
    );
    world.addComponent(entityId, ComponentType.APP_ID, { id: 'hero', isFixed: true });
    // No set fills its slots
    await attachSceneCharacterGraphsAsync(sceneData({ graph: 'walk' }));
    expect(error).toHaveBeenLastCalledWith(
      `The scene "a"'s character "hero"'s graph "walk" wasn't attached (see the warning).`
    );
    expect(data.graph).toBeFalsy();
  });
});
