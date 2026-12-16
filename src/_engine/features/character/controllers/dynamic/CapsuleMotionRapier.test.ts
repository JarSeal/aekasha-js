import { beforeAll, describe, expect, test } from 'vitest';
import { initEnvironment, loadConfig } from '../../../../kernel/config/Config';
import { ECSWorld } from '../../../../kernel/ecs/ECS';
import { createGroupEntity, getGroupByAppId } from '../../../../kernel/scene/Group';
import { createRootScene } from '../../../../kernel/scene/Scene';
import { createPhysicsEntity } from '../../../physics/PhysicsEntity';
import { flushPhysicsEvents } from '../../../physics/PhysicsMessaging';
import { facade, getPhysicsState } from '../../../physics/PhysicsState';
import { createPhysicsWorld, initPhysics } from '../../../physics/PhysicsWorld';
import { createDynamicCharacter, type DynamicCharacter } from './DynamicCharacter';

// p385 Phase 2: how the capsule starts, stops, reverses and turns on the gym's ground (its friction
// 2, the gym's character config), the figures the locomotion graph's distance matching is built
// against (the plan's Phase 2 "Measured")

let world: ECSWorld;
let dc: DynamicCharacter;
let stepsRun = 0;

beforeAll(async () => {
  world = new ECSWorld();
  createRootScene();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  loadConfig({
    physics: { enabled: true, workerTarget: 'MAIN_THREAD', gravity: { x: 0, y: -9.81, z: 0 } },
  });
  await initPhysics(true);
  await createPhysicsWorld();
  // The gym's ground: a box, friction 2, its top at y = 0
  await createPhysicsEntity(
    {
      colliders: { type: 'BOX', hx: 50, hy: 0.5, hz: 50, friction: 2 },
      body: { rigidType: 'FIXED', translation: { x: 0, y: -0.5, z: 0 } },
    },
    { world }
  );
  createGroupEntity({ appId: 'capsuleVisual', position: { x: 0, y: 0.82, z: 0 } });
  dc = await createDynamicCharacter({
    id: 'capsule',
    visual: getGroupByAppId('capsuleVisual')!,
    config: { height: 1.6, radius: 0.5 },
  });
});

/** A tick's state: the velocity along x and the position */
type Sample = { vx: number; x: number };

/**
 * Runs a step as the MAIN_THREAD driver does (the events, the tick, the step), the intent written
 * first, and returns the state the tick left: the position where the step before left the body
 * (read at the tick's start), the velocity with the tick's move in it (friction acts in the step).
 * So a phase's first call returns its start.
 */
const step = (writeIntent?: () => void): Sample => {
  const dt = getPhysicsState().timestepRatio;
  writeIntent?.();
  flushPhysicsEvents();
  dc.controller.tick(dt, dc.intent, stepsRun++);
  facade.engAPI!.step();
  const { velocity, position } = dc.controller.state;
  return { vx: velocity.x, x: position.x };
};

const forward = () => {
  dc.intent.moveForward = 1;
};
const backward = () => {
  dc.intent.moveForward = -1;
};

/** Steps with `writeIntent` until `isDone` holds for a read (at most 300), and returns the
 * phase's reads, its start's first */
const runUntil = (writeIntent: (() => void) | undefined, isDone: (s: Sample) => boolean) => {
  const reads = [step(writeIntent)];
  while (!isDone(reads[reads.length - 1]) && reads.length < 300) reads.push(step(writeIntent));
  return reads;
};

/** The distance and steps from a phase's first read to its last */
const span = (reads: Sample[]) => ({
  steps: reads.length - 1,
  distance: reads[reads.length - 1].x - reads[0].x,
});

/** The gym's facing at yaw 0 is +x: every move here is along x */
describe('the capsule on the gym ground (gym config: walk 3.7 m/s, run 5.55 m/s)', () => {
  const measured: Record<string, { steps: number; distance: number }> = {};

  beforeAll(() => {
    for (let i = 0; i < 30; i++) step();
    for (const [label, run, top] of [
      ['walk', false, 3.7],
      ['run', true, 5.55],
    ] as const) {
      dc.intent.run = run;
      measured[`${label} start`] = span(runUntil(forward, (s) => s.vx >= top - 1e-3));
      for (let i = 0; i < 30; i++) step(forward);
      measured[`${label} stop`] = span(runUntil(undefined, (s) => s.vx < 1e-3));
      for (let i = 0; i < 30; i++) step();
    }
    // The reversal at the run's speed: to the turning point (the read whose velocity is no longer
    // forward), then back up to speed
    dc.intent.run = true;
    for (let i = 0; i < 60; i++) step(forward);
    const reversal = runUntil(backward, (s) => s.vx <= 0);
    measured['run reversal'] = span(reversal);
    measured['run reversal, back to speed'] = span([
      reversal[reversal.length - 1],
      ...runUntil(backward, (s) => s.vx <= -5.55 + 1e-3).slice(1),
    ]);
    for (let i = 0; i < 60; i++) step();
    dc.intent.run = false;
  });

  // Measured 2026-12-12: walk 7 steps 0.233 m, run 11 steps 0.544 m
  test("a start is the move's acceleration (30 m/s²): the speed in 0.12 / 0.19 s", () => {
    const dt = getPhysicsState().timestepRatio;
    expect(measured['walk start'].steps).toBeLessThanOrEqual(Math.ceil(3.7 / (30 * dt)));
    expect(measured['run start'].steps).toBeLessThanOrEqual(Math.ceil(5.55 / (30 * dt)));
    expect(measured['walk start'].distance).toBeCloseTo(0.233, 2);
    expect(measured['run start'].distance).toBeCloseTo(0.544, 2);
  });

  // Measured 2026-12-12: walk 19 steps 0.555 m, run 28 steps 1.251 m. Coulomb friction: the
  // capsule's grip (0.5) averaged with the ground's (2) is μ 1.25, × g
  test("a stop is the grip's friction: a constant 12.26 m/s², v² / 2a within 1 cm", () => {
    const a = 1.25 * 9.81;
    const dt = getPhysicsState().timestepRatio;
    for (const [label, v] of [
      ['walk stop', 3.7],
      ['run stop', 5.55],
    ] as const) {
      const { steps, distance } = measured[label];
      expect(steps).toBe(Math.ceil(v / (a * dt)));
      expect(Math.abs(distance - (v * v) / (2 * a))).toBeLessThan(0.01);
    }
  });

  // Measured 2026-12-12: 11 steps, 0.4675 m on before it turns; 0.54 m back up to speed
  test("a reversal is the move's acceleration: v² / 2a less half a step's travel", () => {
    const dt = getPhysicsState().timestepRatio;
    const { steps, distance } = measured['run reversal'];
    expect(steps).toBeLessThanOrEqual(Math.ceil(5.55 / (30 * dt)));
    // The move's change is written before the step: the step moves at the new speed
    expect(Math.abs(distance - ((5.55 * 5.55) / 60 - (5.55 * dt) / 2))).toBeLessThan(0.01);
    expect(measured['run reversal, back to speed'].distance).toBeCloseTo(-0.54, 1);
  });

  test('a 90° turn by faceYaw takes 19 steps (rotateSpeed 5 rad/s: 0.31 s)', () => {
    const { state } = dc.controller;
    const yaw0 = state.charRotation;
    dc.intent.faceYaw = yaw0 + Math.PI / 2;
    let n = 0;
    while (Math.abs(state.charRotation - yaw0 - Math.PI / 2) > 1e-3 && n < 200) {
      step();
      n++;
    }
    expect(n).toBe(19);
  });
});
