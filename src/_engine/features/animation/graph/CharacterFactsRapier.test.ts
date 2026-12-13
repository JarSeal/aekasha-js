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
import { createPhysicsEntity } from '../../physics/PhysicsEntity';
import { flushPhysicsEvents } from '../../physics/PhysicsMessaging';
import { facade, getPhysicsState } from '../../physics/PhysicsState';
import { createPhysicsWorld, initPhysics } from '../../physics/PhysicsWorld';
import { defineAnimGraph } from './AnimGraphApi';
import { compileAnimGraph } from './AnimGraphCompile';
import {
  CHARACTER_FACT_NUMBER,
  createCharacterFactSource,
  writeCharacterFacts,
  type CharacterFactSource,
} from './CharacterFacts';

// p385 Phase 2: `stopDistance` against where a dynamic character on the gym's ground (its friction
// 2, the gym's config) really stops or turns, on a MAIN_THREAD world (the controller's own figures:
// `CapsuleMotionRapier.test.ts`)

let world: ECSWorld;
let dc: DynamicCharacter;
let source: CharacterFactSource;
let stepsRun = 0;

const GRAPH = compileAnimGraph(
  defineAnimGraph({
    facts: { stopDistance: { type: 'NUMBER' }, speed: { type: 'NUMBER' } },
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
