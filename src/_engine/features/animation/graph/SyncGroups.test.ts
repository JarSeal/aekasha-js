import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { PLAYBACK } from '../AnimationPlayer';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationData, ClipPlayback } from '../AnimationTypes';
import {
  defineAnimGraph,
  defineClipSet,
  getAnimState,
  setAnimationFact,
  setAnimationGraphAsync,
} from './AnimGraphApi';
import type { AnimGraphDef } from './AnimGraphTypes';
import { createGraphTestInstance, graphTestRuntime } from './AnimGraphTestRig';
import { clearClipSetMetadata } from './ClipSets';
import { syncValue, toSyncPosition } from './SyncMarkers';

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
let entityId = -1;
let data: AnimationData;

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data } = createGraphTestInstance(world));
  warn.mockClear();
});

afterEach(() => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
  clearClipSetMetadata();
});

const run = (frames: number, dt = 0.25) => {
  for (let i = 0; i < frames; i++) animationSystem(world, dt);
};

const base = () => data.graph!.layers[0];

/** walk (1 s) with its feet down evenly, run (0.5 s) unevenly; `jump` (1 s, ONCE) a stop with the
 * right foot down at 0.2 s and the left at 0.6 s; `idle` without markers */
const FEET_SET = defineClipSet({
  clips: {
    idle: 'idle',
    walk: {
      clip: 'walk',
      markers: [
        { name: 'footL', time: 0 },
        { name: 'footR', time: 0.5 },
      ],
    },
    run: {
      clip: 'run',
      markers: [
        { name: 'footL', time: 0.1 },
        { name: 'footR', time: 0.3 },
      ],
    },
    stop: {
      clip: 'jump',
      markers: [
        { name: 'footR', time: 0.2 },
        { name: 'footL', time: 0.6 },
      ],
    },
  },
});

const attach = async (graph: AnimGraphDef) => {
  expect(await setAnimationGraphAsync(entityId, graph, { clipSets: { feet: FEET_SET } })).toBe(
    true
  );
};

/** A playback's position in its sync group, at its time */
const positionOf = (playback: ClipPlayback) => {
  syncValue[0] = playback.values[PLAYBACK.TIME];
  toSyncPosition(playback.syncMap!);
  return syncValue[0];
};

/** Two positions as points of the cycle (mod 1) */
const expectSamePoint = (a: number, b: number) => {
  const delta = a - b;
  expect(delta - Math.round(delta)).toBeCloseTo(0, 6);
};

/** idle, a synced walk-run blend over `speed`, walk and run apart, and a synced ONCE stop */
const GRAPH = defineAnimGraph({
  facts: {
    speed: { type: 'NUMBER' },
    mode: { type: 'ENUM', names: ['IDLE', 'BLEND', 'WALK', 'RUN', 'STOP'] },
  },
  syncGroups: { feet: { markers: ['footL', 'footR'] } },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        {
          name: 'move',
          sync: 'feet',
          motion: {
            blend1D: {
              x: 'speed',
              points: [
                { slot: 'walk', at: 1 },
                { slot: 'run', at: 3 },
              ],
            },
          },
        },
        { name: 'walk', sync: 'feet', motion: { slot: 'walk' } },
        { name: 'run', sync: 'feet', motion: { slot: 'run' } },
        { name: 'stop', sync: 'feet', loop: 'ONCE', motion: { slot: 'stop' } },
      ],
      transitions: [
        { from: '*', to: 'move', when: "mode == 'BLEND'", duration: 0 },
        { from: '*', to: 'walk', when: "mode == 'WALK'", duration: 0 },
        { from: '*', to: 'run', when: "mode == 'RUN'", duration: 1 },
        { from: '*', to: 'stop', when: "mode == 'STOP'", duration: 0 },
      ],
    },
  ],
});

describe('sync groups', () => {
  test("a blend's clips at the same point of the cycle at every weight", async () => {
    await attach(GRAPH);
    setAnimationFact(entityId, 'mode', 'BLEND');
    for (const speed of [1.2, 2, 2.8]) {
      setAnimationFact(entityId, 'speed', speed);
      for (let frame = 0; frame < 5; frame++) {
        run(1, 0.13);
        const [walk, runClip] = base().playbacks[1];
        expectSamePoint(positionOf(walk), positionOf(runClip));
      }
    }
    // The phase is the group's position: walk's own time through its map
    const [walk] = base().playbacks[1];
    expectSamePoint(positionOf(walk), base().activePhases[0]);
  });

  test('a row into the group lands on the same foot; the fade keeps them together', async () => {
    await attach(GRAPH);
    setAnimationFact(entityId, 'mode', 'WALK');
    run(1);
    // From idle (no group): walk at its first marker, the left foot
    expect(base().activePhases[0]).toBe(0);
    run(3, 0.2);
    const walkPosition = base().activePhases[0];
    expect(walkPosition).toBeCloseTo(0.6);
    setAnimationFact(entityId, 'mode', 'RUN');
    run(1, 0);
    // run on top at walk's point of the cycle, at weight 0
    expect(getAnimState(entityId, 'base')).toBe('run');
    expect(base().activePhases[1]).toBeCloseTo(0.6);
    const before: number[] = [];
    for (let frame = 0; frame < 6; frame++) {
      run(1, 0.2);
      const [walk, runClip] = [base().playbacks[2][0], base().playbacks[3][0]];
      if (base().activeCount === 2) expectSamePoint(positionOf(walk), positionOf(runClip));
      before.push(base().activePhases[base().activeCount - 1]);
    }
    // No jump when run takes the lead (at half weight): the position only goes on, by at most a
    // frame of the fastest segment's rate (run's 0.5 positions in 0.2 s)
    before.forEach((position, i) => {
      if (!i) return;
      const step = position - before[i - 1];
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThanOrEqual(0.5 + 1e-9);
    });
  });

  test('syncMarker: the last marker of the group passed, in a condition', async () => {
    await attach(
      defineAnimGraph({
        facts: {},
        syncGroups: { feet: { markers: ['footL', 'footR'] } },
        layers: [
          {
            name: 'base',
            entry: 'walk',
            states: [
              { name: 'walk', sync: 'feet', motion: { slot: 'walk' } },
              { name: 'idle', motion: { slot: 'idle' } },
            ],
            transitions: [{ from: 'walk', to: 'idle', when: "syncMarker == 'footR'", duration: 0 }],
          },
        ],
      })
    );
    run(2);
    expect(getAnimState(entityId, 'base')).toBe('walk');
    // 0.5: the right foot down
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('idle');
  });

  test("a ONCE target lands within its first cycle at the source's point", async () => {
    await attach(GRAPH);
    setAnimationFact(entityId, 'mode', 'WALK');
    run(3);
    expect(base().activePhases[0]).toBeCloseTo(0.5);
    setAnimationFact(entityId, 'mode', 'STOP');
    run(1, 0);
    // The stop's right foot down: 0.2 s of its 1 s
    expect(getAnimState(entityId, 'base')).toBe('stop');
    expect(base().activePhases[0]).toBeCloseTo(0.2);
    // Alone, it plays by its clip's time
    run(1, 0.25);
    expect(base().activePhases[0]).toBeCloseTo(0.45);
  });

  test('a synced clip without markers is warned and plays as one cycle', async () => {
    await attach(
      defineAnimGraph({
        facts: {},
        syncGroups: { feet: { markers: ['footL', 'footR'] } },
        layers: [
          {
            name: 'base',
            entry: 'idle',
            states: [{ name: 'idle', sync: 'feet', motion: { slot: 'idle' } }],
          },
        ],
      })
    );
    expect(warn).toHaveBeenCalledWith(
      `animation graph: the clip "idle" of "character" in the sync group "feet": it has no markers (a clip set gives them); it plays on its AnimState's phase as one cycle.`
    );
    run(3);
    expect(base().activePhases[0]).toBeCloseTo(0.5);
  });
});
