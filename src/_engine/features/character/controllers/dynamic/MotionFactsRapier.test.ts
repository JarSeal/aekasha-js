import { beforeAll, describe, expect, test } from 'vitest';
import { initEnvironment, loadConfig } from '../../../../kernel/config/Config';
import { ECSWorld } from '../../../../kernel/ecs/ECS';
import { createGroupEntity, getGroupByAppId } from '../../../../kernel/scene/Group';
import { createRootScene } from '../../../../kernel/scene/Scene';
import { createPhysicsEntity } from '../../../physics/PhysicsEntity';
import { flushPhysicsEvents } from '../../../physics/PhysicsMessaging';
import { facade, getPhysicsState } from '../../../physics/PhysicsState';
import { createPhysicsWorld, initPhysics } from '../../../physics/PhysicsWorld';
import { getCharacterStepEvent } from '../../CharacterStepEvents';
import { createDynamicCharacter, type DynamicCharacter } from './DynamicCharacter';

// p384 G1: the motion facts from the whole tick, on a MAIN_THREAD world (the parts:
// MotionFacts.test.ts)

let world: ECSWorld;
let dc: DynamicCharacter;
let stepsRun = 0;

beforeAll(async () => {
  world = new ECSWorld();
  createRootScene();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  loadConfig({ physics: { enabled: true, workerTarget: 'MAIN_THREAD' } });
  await initPhysics(true);
  await createPhysicsWorld();
  // A floor, its top at y = 0
  await createPhysicsEntity(
    {
      colliders: { type: 'BOX', hx: 20, hy: 0.5, hz: 20 },
      body: { rigidType: 'FIXED', translation: { x: 0, y: -0.5, z: 0 } },
    },
    { world }
  );
  createGroupEntity({ appId: 'factsCharVisual', position: { x: 0, y: 0.82, z: 0 } });
  dc = await createDynamicCharacter({
    id: 'factsChar',
    visual: getGroupByAppId('factsCharVisual')!,
  });
});

/** Runs `count` fixed steps as the MAIN_THREAD driver does: the events, the tick, the step. */
const step = (count: number) => {
  const dt = getPhysicsState().timestepRatio;
  for (let i = 0; i < count; i++) {
    flushPhysicsEvents();
    dc.controller.tick(dt, dc.intent, stepsRun++);
    facade.engAPI!.step();
  }
};

/** The events from `from` on, as `TYPE` or `STATE_ENTERED:STATE`, with their steps and speeds. */
const readEvents = (from: number) => {
  const { events } = dc.controller.state;
  const read = [];
  for (let seq = from; seq < events.written; seq++) {
    const e = getCharacterStepEvent(events, seq)!;
    const name = e.type === 'STATE_ENTERED' ? `STATE_ENTERED:${e.state}` : e.type;
    read.push({ name, step: e.step, verticalSpeed: e.verticalSpeed });
  }
  return read;
};

describe('the motion facts on real physics', () => {
  test('a jump: TAKE_OFF, JUMP, FALL, LAND with its speed, IDLE, the steps rising', () => {
    const { state } = dc.controller;
    // Settled on the floor: made touching it (the sensor tells it after the first step), so no
    // landing
    step(30);
    expect(state.isGrounded).toBe(true);
    expect(readEvents(0).filter((e) => e.name === 'LAND')).toEqual([]);

    const from = state.events.written;
    dc.intent.jump = true;
    const jumpStep = stepsRun;
    step(120);
    const events = readEvents(from);
    expect(events.map((e) => e.name)).toEqual([
      'TAKE_OFF',
      'STATE_ENTERED:JUMP',
      'STATE_ENTERED:FALL',
      'LAND',
      'STATE_ENTERED:IDLE',
    ]);
    expect(events[0].step).toBe(jumpStep);
    expect(events[0].verticalSpeed).toBeGreaterThan(1);
    for (let i = 1; i < events.length; i++) {
      expect(events[i].step).toBeGreaterThanOrEqual(events[i - 1].step);
    }
    // Coming down at about the speed it went up with
    const land = events[3];
    expect(land.verticalSpeed).toBeLessThan(-0.5 * events[0].verticalSpeed);
    expect(state.locomotionState).toBe('IDLE');
    expect(state.locomotionStateStep).toBe(events[4].step);
  });

  test("a held turn: lastIntent keeps it after the clear, yawRate reaches the turn's rate", () => {
    const { state, config } = dc.controller;
    for (let i = 0; i < 60; i++) {
      dc.intent.turn = 1;
      step(1);
    }
    expect(dc.intent.turn).toBe(0);
    expect(state.lastIntent.turn).toBe(1);
    expect(state.yawRate).toBeCloseTo(config.values.rotateSpeed, 2);
    // Locked rotations: the body's angular velocity doesn't show the turn
    expect(Math.abs(state.angularVelocity.y)).toBeLessThan(0.01);
    step(120);
    expect(state.lastIntent.turn).toBe(0);
    expect(state.yawRate).toBe(0);
  });
});
