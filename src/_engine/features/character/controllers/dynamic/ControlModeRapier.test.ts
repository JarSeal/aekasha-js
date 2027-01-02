import { beforeAll, describe, expect, test, vi } from 'vitest';
import { initEnvironment, loadConfig } from '../../../../kernel/config/Config';
import { ECSWorld } from '../../../../kernel/ecs/ECS';
import { createGroupEntity, getGroupByAppId } from '../../../../kernel/scene/Group';
import { createRootScene } from '../../../../kernel/scene/Scene';
import { createPhysicsEntity } from '../../../physics/PhysicsEntity';
import { deleteRigidBodySync } from '../../../physics/PhysicsBodies';
import { flushPhysicsEvents } from '../../../physics/PhysicsMessaging';
import { facade, getPhysicsState } from '../../../physics/PhysicsState';
import { createPhysicsWorld, initPhysics } from '../../../physics/PhysicsWorld';
import { setControlMode } from '../../Character';
import type { LocomotionState } from '../../CharacterTypes';
import { createDynamicCharacter, type DynamicCharacter } from './DynamicCharacter';

// p406 Phase 4 (H2, H10): the control modes through the tick on a MAIN_THREAD world: HELD still
// under its input and on a hard landing, DETACHED out of the world and back, a place upright at
// its place with its velocities reset, GET_UP for gettingUpDuration and the interpolation told

const fns = vi.hoisted(() => ({ lwarn: vi.fn() }));
vi.mock(import('../../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: fns.lwarn,
}));

let world: ECSWorld;
let stepsRun = 0;
const characters: DynamicCharacter[] = [];
/** The entities the transform reset listeners were told about, in order. */
const resets: number[] = [];

const HEIGHT = 1.6;
/** The capsule's centre standing on the ground (its top at y = 0). */
const STAND_Y = HEIGHT / 2;

beforeAll(async () => {
  world = new ECSWorld();
  createRootScene();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  loadConfig({
    physics: { enabled: true, workerTarget: 'MAIN_THREAD', gravity: { x: 0, y: -9.81, z: 0 } },
  });
  await initPhysics(true);
  await createPhysicsWorld();
  ECSWorld.registerTransformResetListener((_w, entityId) => resets.push(entityId));
  await createPhysicsEntity(
    {
      colliders: { type: 'BOX', hx: 50, hy: 0.5, hz: 50, friction: 2 },
      body: { rigidType: 'FIXED', translation: { x: 0, y: -0.5, z: 0 } },
    },
    { world }
  );
});

/** A character standing (or held in the air) at x, z, y its capsule's centre. */
const makeCharacter = async (id: string, x: number, z: number, y = STAND_Y) => {
  createGroupEntity({ appId: `${id}Visual`, position: { x, y, z } });
  const dc = await createDynamicCharacter({
    id,
    visual: getGroupByAppId(`${id}Visual`)!,
    config: { height: HEIGHT, radius: 0.5 },
  });
  characters.push(dc);
  return dc;
};

/** A step as the MAIN_THREAD driver runs it: the events, every character's tick, the step. */
const step = (writeIntents?: () => void) => {
  const dt = getPhysicsState().timestepRatio;
  writeIntents?.();
  flushPhysicsEvents();
  for (const dc of characters) dc.controller.tick(dt, dc.intent, stepsRun);
  stepsRun++;
  facade.engAPI!.step();
};

const steps = (count: number, writeIntents?: () => void) => {
  for (let i = 0; i < count; i++) step(writeIntents);
};

const position = (dc: DynamicCharacter) => {
  const t = dc.character.controller!.state as { position: { x: number; y: number; z: number } };
  return { ...t.position };
};

const bodyOf = (dc: DynamicCharacter) => world.getRigidBody(dc.character.entityId)!;

const bodyPose = (dc: DynamicCharacter) => {
  const out = new Float64Array(7);
  bodyOf(dc).readPoseInto(out);
  return out;
};

/** The locomotion state after each of `count` steps. */
const statesOver = (dc: DynamicCharacter, count: number, writeIntents?: () => void) => {
  const states: LocomotionState[] = [];
  for (let i = 0; i < count; i++) {
    step(writeIntents);
    states.push(dc.controller.state.locomotionState);
  }
  return states;
};

describe('HELD', () => {
  let held: DynamicCharacter;

  beforeAll(async () => {
    held = await makeCharacter('held', 0, 0);
    steps(60);
  });

  test('still under a held move, turn, faceYaw, jump and crouch, reading none of it', () => {
    const before = position(held);
    const yaw = held.controller.state.charRotation;
    setControlMode('held', 'HELD');
    const states = statesOver(held, 90, () => {
      held.intent.moveForward = 1;
      held.intent.moveX = 1;
      held.intent.turn = 1;
      held.intent.jump = true;
      held.intent.faceYaw = yaw + 1.5;
      held.intent.crouch = true;
      held.intent.run = true;
    });
    const after = position(held);
    const { state } = held.controller;
    expect(Math.hypot(after.x - before.x, after.y - before.y, after.z - before.z)).toBeLessThan(
      1e-3
    );
    expect(state.charRotation).toBe(yaw);
    expect(state.crouchBlend).toBe(0);
    expect(new Set(states)).toEqual(new Set(['IDLE']));
    expect(state.lastIntent.moveForward).toBe(0);
    expect(state.lastIntent.moveX).toBe(0);
    expect(state.lastIntent.turn).toBe(0);
    // The capsules grip, as standing still controlled
    expect(held.controller.internal.hasGrip).toBe(true);
    // The per-step fields cleared as read
    expect(held.intent.moveForward).toBe(0);
    expect(held.intent.jump).toBe(false);
    held.intent.faceYaw = null;
    held.intent.crouch = false;
    held.intent.run = false;
  });

  test('back to CONTROLLED: no getting up, the input taken again', () => {
    setControlMode('held', 'CONTROLLED');
    const before = position(held).x;
    const states = statesOver(held, 30, () => (held.intent.moveForward = 1));
    expect(states).not.toContain('GET_UP');
    expect(states[states.length - 1]).toBe('WALK');
    // The facing is +x at yaw 0
    expect(position(held).x - before).toBeGreaterThan(0.5);
    steps(60);
  });

  test('no tumble on a hard landing, where a CONTROLLED one tumbles', async () => {
    // Both from 6 m: about 10.4 m/s at the touch, over tumblingGroundSpeedThreshold's 9
    const drop = await makeCharacter('heldDrop', 5, 0, 6 + STAND_Y);
    const control = await makeCharacter('controlDrop', -5, 0, 6 + STAND_Y);
    setControlMode('heldDrop', 'HELD');
    const heldStates = new Set<LocomotionState>();
    const controlStates = new Set<LocomotionState>();
    for (let i = 0; i < 120; i++) {
      step();
      heldStates.add(drop.controller.state.locomotionState);
      controlStates.add(control.controller.state.locomotionState);
    }
    expect(controlStates).toContain('TUMBLE');
    expect(heldStates).not.toContain('TUMBLE');
    expect(drop.controller.state.isTumbling).toBe(false);
    expect(position(drop).y).toBeCloseTo(STAND_Y, 1);
  });
});

describe('DETACHED', () => {
  test('out of the world: still, TUMBLE, a box falling through where it stands; back enabled, getting up', async () => {
    const detached = await makeCharacter('detached', 0, 10);
    steps(60);
    const before = position(detached);
    setControlMode('detached', 'DETACHED');
    step();
    expect(bodyOf(detached).isEnabledSync()).toBe(false);
    expect(detached.controller.state.locomotionState).toBe('TUMBLE');
    step();
    // Rapier ends a disabled body's touches: the floor sensor lets the ground go
    expect(detached.controller.internal.touchingGroundColliders).toEqual([]);

    // A box over the capsule's column lands on the ground, through it
    const boxId = await createPhysicsEntity(
      {
        colliders: { type: 'BOX', hx: 0.2, hy: 0.2, hz: 0.2 },
        body: { rigidType: 'DYNAMIC', translation: { x: 0, y: 3, z: 10 } },
      },
      { world }
    );
    steps(90);
    const box = new Float64Array(7);
    world.getRigidBody(boxId)!.readPoseInto(box);
    expect(box[1]).toBeCloseTo(0.2, 1);
    const pose = bodyPose(detached);
    expect(Math.hypot(pose[0] - before.x, pose[1] - before.y, pose[2] - before.z)).toBeLessThan(
      1e-6
    );
    // Its body too: the entity's delete hook is the physics feature's install, not run here
    deleteRigidBodySync(world.getRigidBody(boxId)!.id);
    world.deleteEntity(boxId);

    setControlMode('detached', 'CONTROLLED');
    const states = statesOver(detached, 90);
    expect(bodyOf(detached).isEnabledSync()).toBe(true);
    expect(states[0]).toBe('GET_UP');
    expect(states[states.length - 1]).toBe('IDLE');
    expect(position(detached).y).toBeCloseTo(STAND_Y, 1);
    // Grounded again: the floor sensor touches the ground once it's back, once
    expect(detached.controller.state.isGrounded).toBe(true);
    expect(detached.controller.internal.touchingGroundColliders).toHaveLength(1);
  });
});

describe("setControlMode's place", () => {
  test('upright at its place, velocities reset, GET_UP for gettingUpDuration, the interpolation told', async () => {
    const placed = await makeCharacter('placed', 0, -10);
    steps(60);
    setControlMode('placed', 'HELD');
    step();
    // Moving when it's placed: the place resets it
    bodyOf(placed).setLinvel({ x: 3, y: 0, z: 1 }, true);
    step();
    const place = { position: { x: 4, y: STAND_Y + 0.02, z: -12 }, yaw: 1.2 };
    resets.length = 0;
    expect(setControlMode('placed', 'CONTROLLED', { place })).toBe(true);
    // The caller's object is theirs: a change after the call isn't the place
    place.position.x = 100;
    const dt = getPhysicsState().timestepRatio;
    flushPhysicsEvents();
    placed.controller.tick(dt, placed.intent, stepsRun);
    stepsRun++;
    expect(resets).toEqual([placed.character.entityId]);
    const pose = bodyPose(placed);
    expect([pose[0], pose[1], pose[2]]).toEqual(
      [4, STAND_Y + 0.02, -12].map((v) => Math.fround(v))
    );
    expect(pose[3]).toBeCloseTo(0, 6);
    expect(pose[4]).toBeCloseTo(Math.sin(0.6), 6);
    expect(pose[5]).toBeCloseTo(0, 6);
    expect(pose[6]).toBeCloseTo(Math.cos(0.6), 6);
    const { state } = placed.controller;
    expect(state.velocity.x).toBe(0);
    expect(state.velocity.z).toBe(0);
    expect(state.charRotation).toBe(1.2);
    expect(state.locomotionState).toBe('GET_UP');
    expect(placed.character.controlPlace).toBeUndefined();
    // The other characters' ticks and the step of that tick
    for (const dc of characters) if (dc !== placed) dc.controller.tick(dt, dc.intent, stepsRun - 1);
    facade.engAPI!.step();

    // GET_UP lasts gettingUpDuration in whole steps, upright all along: no turn
    const getUpSteps = Math.round(placed.controller.config.values.gettingUpDuration / (dt * 1000));
    const states = statesOver(placed, getUpSteps + 5);
    expect(states.indexOf('IDLE')).toBe(getUpSteps - 1);
    expect(state.charRotation).toBeCloseTo(1.2, 6);
    const after = position(placed);
    expect(Math.hypot(after.x - 4, after.z + 12)).toBeLessThan(1e-3);
    expect(after.y).toBeCloseTo(STAND_Y, 2);
    expect(resets).toEqual([placed.character.entityId]);
  });

  test('a place with another mode than CONTROLLED is refused, warned, nothing changed', () => {
    fns.lwarn.mockClear();
    const place = { position: { x: 0, y: 1, z: 0 }, yaw: 0 };
    expect(setControlMode('placed', 'HELD', { place })).toBe(false);
    expect(fns.lwarn).toHaveBeenCalledTimes(1);
    const placed = characters.find((dc) => dc.character.id === 'placed')!;
    expect(placed.character.controlMode).toBe('CONTROLLED');
    expect(placed.character.controlPlace).toBeUndefined();
    expect(setControlMode('nobody', 'HELD')).toBe(false);
  });
});

describe('PHYSICS_ONLY', () => {
  test('into HELD gets up first, as into CONTROLLED', async () => {
    const free = await makeCharacter('free', 10, 10);
    steps(60);
    setControlMode('free', 'PHYSICS_ONLY');
    const physicsStates = statesOver(free, 10);
    expect(new Set(physicsStates)).toEqual(new Set(['TUMBLE']));
    setControlMode('free', 'HELD');
    const states = statesOver(free, 90);
    expect(states[0]).toBe('GET_UP');
    expect(states[states.length - 1]).toBe('IDLE');
  });
});
