import { expect, test } from 'vitest';
import { initEnvironment } from '../../../kernel/config/Config';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { createAnimationPlayer, PLAYBACK } from '../AnimationPlayer';
import { trackAnimationInstance, untrackAnimationInstance } from '../AnimationSystem';
import type { AnimationData, ClipPlayback } from '../AnimationTypes';
import type { AnimGraphInstance } from '../graph/AnimGraphSeam';
import { describeAnimationInstance, getAnimationTabRows } from './_dbg__AnimationTab';
import { setSkeletonShown, skeletonOverlaySettings } from './_dbg__SkeletonOverlay';

// DEBUG_DATA is stored in the debug env only
initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });

/** A playback as the tab reads it: its clip's name and its weight */
const playback = (name: string, weight: number) => {
  const values = new Float64Array(8);
  values[PLAYBACK.WEIGHT] = weight;
  return { clip: { name }, values } as unknown as ClipPlayback;
};

const addInstance = (instance: Partial<AnimationData>) => {
  const entityId = world.createEntity();
  const data = {
    importId: 'ualMannequin',
    rig: { names: new Array(65).fill('bone') },
    bones: new Array(65),
    isSimulated: false,
    player: createAnimationPlayer(),
    ...instance,
  } as AnimationData;
  world.addComponent(entityId, ComponentType.ANIMATION, data);
  trackAnimationInstance(entityId, world);
  return entityId;
};

test('the tab lists the instances: their names, rigs, clips and skeleton toggles', () => {
  const walker = addInstance({});
  world.addComponent(walker, ComponentType.DEBUG_DATA, { name: 'Walker' });
  const walkerData = world.getComponent(walker, ComponentType.ANIMATION)!;
  walkerData.player.playbacks.push(
    playback('Walk', 0.7),
    playback('Idle', 0.3),
    playback('Wave', 1),
    playback('Look', 0.5)
  );
  const chest = addInstance({
    importId: 'treasureChest',
    rig: { names: ['Body', 'Lid'] } as unknown as AnimationData['rig'],
    bones: [],
    isSimulated: true,
  });

  // The chest's skeleton shown by its own toggle
  setSkeletonShown(chest, true);
  expect(getAnimationTabRows()).toEqual([
    {
      itemId: String(walker),
      title: 'Walker',
      titlePlaceholder: false,
      subTitle: `[${world.getComponent(walker, ComponentType.APP_ID)!.id}] [${walker}]`,
      badge: undefined,
      tooltip: undefined,
      description: '65 bones · Walk 0.70, Idle 0.30, Wave 1.00, +1',
      toggleValues: [false],
    },
    {
      itemId: String(chest),
      title: 'treasureChest',
      titlePlaceholder: true,
      subTitle: `[${world.getComponent(chest, ComponentType.APP_ID)!.id}] [${chest}]`,
      badge: 'SIM',
      tooltip: 'Posed at the physics steps (kinematic bodies)',
      description: '2 nodes · at rest',
      toggleValues: [true],
    },
  ]);

  // "Skeletons" shows every instance's; a removed instance leaves the list
  skeletonOverlaySettings.showAll = true;
  walkerData.player.paused = true;
  untrackAnimationInstance(chest, world);
  expect(getAnimationTabRows()).toMatchObject([
    {
      title: 'Walker',
      description: '65 bones · paused · Walk 0.70, Idle 0.30, Wave 1.00, +1',
      toggleValues: [true],
    },
  ]);
});

test("a graph instance's row: each layer's AnimStates from the current one, held, its weight, slowed (p384 G21, p386 U3)", () => {
  /** A layer as the description reads it: its AnimStates, the active ones, the hold and its applied
   * weight */
  const layer = (
    name: string,
    states: { name: string; part: string | null }[],
    active: [number, number][],
    isHeld = false,
    weight = 1
  ) => ({
    layer: { name, states },
    activeCount: active.length,
    activeStates: Int16Array.from(active, ([state]) => state),
    activeWeights: Float64Array.from(active, ([, weight]) => weight),
    values: Float64Array.of(0, 0, 0, 0, 0, 0, 0, isHeld ? 1 : 0, weight),
  });
  const walk = { name: 'walk', part: 'loop' };
  const graph = {
    layers: [
      layer(
        'base',
        [{ name: 'idle', part: null }, walk],
        [
          [0, 0.2],
          [1, 0.8],
        ]
      ),
      layer('upper', [{ name: 'aim', part: null }], [[0, 1]], true, 0.4),
      layer('impact', [{ name: 'rest', part: null }], [[0, 1]], false, 0),
    ],
  } as unknown as AnimGraphInstance;
  const player = createAnimationPlayer();
  player.timeScale = 0.25;
  const data = {
    rig: { names: new Array(65).fill('bone') },
    bones: new Array(65),
    player,
    graph,
  } as unknown as AnimationData;
  expect(describeAnimationInstance(data)).toBe(
    '65 bones · ×0.25 · graph · base walk:loop 0.80, idle 0.20 · upper ×0.40 aim 1.00 held · impact off'
  );
  // An animation LOD's level and rate (p388), or off screen
  const lod = { lod: {}, level: 1, rate: 2, isOnScreen: true };
  const withLod = { ...data, graph: null, lod } as unknown as AnimationData;
  expect(describeAnimationInstance(withLod)).toBe('65 bones · ×0.25 · LOD 1, 1/2 · at rest');
  lod.isOnScreen = false;
  lod.rate = 4;
  expect(describeAnimationInstance(withLod)).toBe('65 bones · ×0.25 · off screen, 1/4 · at rest');
  lod.rate = 1;
  expect(describeAnimationInstance(withLod)).toBe(
    '65 bones · ×0.25 · off screen, every frame · at rest'
  );
});
