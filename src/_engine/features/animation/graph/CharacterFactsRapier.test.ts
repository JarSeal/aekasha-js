import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { initEnvironment, loadConfig } from '../../../kernel/config/Config';
import { ECSWorld } from '../../../kernel/ecs/ECS';
import { setPresentationStepSource } from '../../../kernel/loop/PresentationClock';
import { createGroupEntity, getGroupByAppId } from '../../../kernel/scene/Group';
import { createRootScene } from '../../../kernel/scene/Scene';
import {
  createDynamicCharacter,
  type DynamicCharacter,
} from '../../character/controllers/dynamic/DynamicCharacter';
import type { DynamicCharacterConfig } from '../../character/controllers/dynamic/DynamicCharacterData';
import { createPhysicsEntity } from '../../physics/PhysicsEntity';
import { flushPhysicsEvents } from '../../physics/PhysicsMessaging';
import { facade, getPhysicsState } from '../../physics/PhysicsState';
import { createPhysicsWorld, initPhysics } from '../../physics/PhysicsWorld';
import { defineAnimGraph } from './AnimGraphApi';
import { compileAnimGraph } from './AnimGraphCompile';
import { CHARACTER_FACT_NUMBER } from './AnimGraphSeam';
import {
  createCharacterFactSource,
  writeCharacterFacts,
  type CharacterFactSource,
} from './CharacterFacts';

// p385 Phase 2: `stopDistance` against where a dynamic character on the gym's ground (its friction
// 2, the gym's config) really stops or turns, on a MAIN_THREAD world (the controller's own figures:
// `CapsuleMotionRapier.test.ts`). Phase 4: `timeToGround` and `impactSpeed` against a drop's
// landing

let world: ECSWorld;
let dc: DynamicCharacter;
let source: CharacterFactSource;
let stepsRun = 0;

const GRAPH = compileAnimGraph(
  defineAnimGraph({
    facts: {
      stopDistance: { type: 'NUMBER' },
      speed: { type: 'NUMBER' },
      fallSpeed: { type: 'NUMBER' },
      timeToGround: { type: 'NUMBER' },
      impactSpeed: { type: 'NUMBER' },
      tumbleSpeed: { type: 'NUMBER' },
    },
    layers: [{ name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'idle' } }] }],
  })
);
const values = GRAPH.initialValues.slice();

beforeAll(async () => {
  world = new ECSWorld();
  createRootScene();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  loadConfig({
    physics: { enabled: true, workerTarget: 'MAIN_THREAD', gravity: { x: 0, y: -9.81, z: 0 } },
  });
  await initPhysics(true);
  await createPhysicsWorld();
  await createPhysicsEntity(
    {
      colliders: { type: 'BOX', hx: 50, hy: 0.5, hz: 50, friction: 2 },
      body: { rigidType: 'FIXED', translation: { x: 0, y: -0.5, z: 0 } },
    },
    { world }
  );
  createGroupEntity({ appId: 'stopVisual', position: { x: 0, y: 0.82, z: 0 } });
  dc = await createDynamicCharacter({
    id: 'stopper',
    visual: getGroupByAppId('stopVisual')!,
    config: { height: 1.6, radius: 0.5 },
  });
  // The shown step clock: the steps run, each its real length
  setPresentationStepSource((_world, out) => {
    out[0] = stepsRun;
    if (out.length > 1) out[1] = getPhysicsState().timestepRatio;
    return true;
  });
  source = createCharacterFactSource(GRAPH, dc.character).source;
});

afterAll(() => setPresentationStepSource(null));

/** A step as the MAIN_THREAD driver runs it, the intent written first, then the Facts read from
 * the state the tick left (its position the body's before the step) */
const step = (moveForward = 0) => {
  dc.intent.moveForward = moveForward;
  flushPhysicsEvents();
  dc.controller.tick(getPhysicsState().timestepRatio, dc.intent, stepsRun++);
  facade.engAPI!.step();
  writeCharacterFacts(source, values, world, getGroupByAppId('stopVisual')!, false);
  return values[GRAPH.valueSlots.get('stopDistance')!];
};

/** Steps with the move until the body's x velocity holds `isDone`, and returns how far it went
 * along x from the state's position as the first step's tick read it */
const goUntil = (moveForward: number, isDone: (vx: number) => boolean) => {
  const { state } = dc.controller;
  const x0 = state.position.x;
  let farthest = x0;
  for (let i = 0; i < 300 && !isDone(state.velocity.x); i++) {
    step(moveForward);
    farthest = Math.max(farthest, state.position.x);
  }
  return farthest - x0;
};

describe("stopDistance against the body's own stop", () => {
  test('a stop from the walk and from the run: within 2 %, the grip observed at 12.26 m/s²', () => {
    for (const run of [false, true]) {
      dc.intent.run = run;
      for (let i = 0; i < 40; i++) step(1);
      // The stop's first step: the predicted distance from its read on
      const predicted = step(0);
      const went = goUntil(0, (vx) => vx < 1e-3);
      expect(Math.abs(predicted - went) / went).toBeLessThan(0.02);
      for (let i = 0; i < 30; i++) step(0);
    }
    expect(source.numbers[CHARACTER_FACT_NUMBER.GRIP]).toBeCloseTo(1.25 * 9.81, 0);
  });

  test("a reversal at the run's speed: within 2 % of the turning point", () => {
    dc.intent.run = true;
    for (let i = 0; i < 40; i++) step(1);
    const predicted = step(-1);
    const went = goUntil(-1, (vx) => vx <= 0);
    expect(Math.abs(predicted - went) / went).toBeLessThan(0.02);
    for (let i = 0; i < 60; i++) step(0);
  });
});

/** A drop: its character and fact source, and a row a step, each from the state that step's tick
 * left: the floor's gap, the Facts and the body's whole speed */
type Drop = {
  dc: DynamicCharacter;
  source: CharacterFactSource;
  values: Float64Array;
  rows: { gap: number; time: number; impact: number; speed: number }[];
  /** The row whose tick first read the body grounded */
  grounded: number;
};

/** A character 5.5 m up, still */
const createDropAsync = async (id: string, x: number, config: Partial<DynamicCharacterConfig>) => {
  const height = config.height!;
  createGroupEntity({ appId: id, position: { x, y: 5.5 + height / 2 + 0.02, z: 0 } });
  const dropper = await createDynamicCharacter({ id, visual: getGroupByAppId(id)!, config });
  const drop: Drop = {
    dc: dropper,
    source: createCharacterFactSource(GRAPH, dropper.character).source,
    values: GRAPH.initialValues.slice(),
    rows: [],
    grounded: -1,
  };
  return drop;
};

/** Steps every drop with a move forward, as the MAIN_THREAD driver ticks every character, until
 * each tick has read its body grounded */
const runDrops = (drops: Drop[]) => {
  const dt = getPhysicsState().timestepRatio;
  const slot = (name: string) => GRAPH.valueSlots.get(name)!;
  for (let i = 0; i < 120 && drops.some((d) => d.grounded < 0); i++) {
    flushPhysicsEvents();
    for (const d of drops) {
      d.dc.intent.moveForward = 1;
      d.dc.controller.tick(dt, d.dc.intent, stepsRun);
      // The driver's sub-step index stamps the ray's result; outside it the stamp is -1, which
      // the source takes for no result yet
      d.dc.controller.probes!.floorRay!.resolvedAtStep = stepsRun;
      if (d.grounded < 0 && d.dc.controller.state.isGrounded) d.grounded = i;
    }
    stepsRun++;
    facade.engAPI!.step();
    for (const d of drops) {
      writeCharacterFacts(d.source, d.values, world, getGroupByAppId(d.dc.character.id)!, false);
      d.rows.push({
        gap: d.source.numbers[CHARACTER_FACT_NUMBER.FLOOR_GAP],
        time: d.values[slot('timeToGround')],
        impact: d.values[slot('impactSpeed')],
        speed: d.dc.controller.state.relVelocity.length,
      });
    }
  }
};

describe("the fall's Facts against a drop's landing", () => {
  test('5.5 m at a run: the time to the touch within a step, the speed it lands at', async () => {
    // The gym's capsule (its ray 1.8 m under its bottom) and the showcase's locomotion row's (1.5
    // m; its config's ground detector and tumble speed)
    const gym = await createDropAsync('gymDropper', 20, { height: 1.6, radius: 0.5 });
    const row = await createDropAsync('rowDropper', 30, {
      height: 1.8,
      radius: 0.3,
      groundDetectorOffset: 0.18,
      tumblingGroundSpeedThreshold: 10,
    });
    runDrops([gym, row]);
    const slot = (name: string) => GRAPH.valueSlots.get(name)!;
    expect(gym.values[slot('tumbleSpeed')]).toBe(9);
    expect(row.values[slot('tumbleSpeed')]).toBe(10);
    const dt = getPhysicsState().timestepRatio;
    const reaches = [gym, row].map(({ rows, grounded }) => {
      // The capsule's bottom reaches the floor in the step after the last row over it; the tick
      // reads the floor sensor's touch a step later
      const touch = rows.findIndex((r) => r.gap <= 0);
      expect(grounded).toBe(touch + 1);
      const first = rows.findIndex((r) => r.time < Infinity);
      const landing = rows[touch].speed;
      for (let i = first; i < touch; i++) {
        const steps = rows[i].time / dt;
        expect(steps).toBeGreaterThanOrEqual(touch - 1 - i);
        expect(steps).toBeLessThanOrEqual(touch - i);
        // The speed the tumble's test reads at the touch: within 1 %
        expect(Math.abs(rows[i].impact - landing) / landing).toBeLessThan(0.01);
      }
      // Both land at 11.10 m/s: 10.46 down, 3.7 forward
      expect(landing).toBeCloseTo(11.1, 1);
      return rows[first].time;
    });
    // Measured 2026-12-13: the floor first in the ray's reach 0.177 s before the touch on the gym's
    // capsule, 0.145 s on the row's
    expect(reaches[0]).toBeCloseTo(0.177, 2);
    expect(reaches[1]).toBeCloseTo(0.145, 2);
  });
});
