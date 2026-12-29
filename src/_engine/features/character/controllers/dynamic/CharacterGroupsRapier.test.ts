import { beforeAll, describe, expect, test } from 'vitest';
import { initEnvironment, loadConfig } from '../../../../kernel/config/Config';
import { ECSWorld } from '../../../../kernel/ecs/ECS';
import { ComponentType } from '../../../../kernel/ecs/ECSCoreComponents';
import { createGroupEntity, getGroupByAppId } from '../../../../kernel/scene/Group';
import { createRootScene } from '../../../../kernel/scene/Scene';
import {
  BODY_ONLY_COLLISION_GROUPS,
  CHARACTER_COLLISION_GROUPS,
  FEET_ONLY_COLLISION_GROUPS,
} from '../../../physics/InteractionGroups';
import { createPhysicsEntity } from '../../../physics/PhysicsEntity';
import { flushPhysicsEvents } from '../../../physics/PhysicsMessaging';
import { facade, getPhysicsState } from '../../../physics/PhysicsState';
import { createPhysicsWorld, initPhysics } from '../../../physics/PhysicsWorld';
import type { InteractionGroupsAPI } from '../../../physics/types/PhysicsColliderTypes';
import { createDynamicCharacter, type DynamicCharacter } from './DynamicCharacter';

// p402 Phase 1: a character's colliders and probes in the engine's reserved groups, on real Rapier
// (MAIN_THREAD). Each character stands over a 1 m high box in a lane of its own, the ground under
// it: a `FEET_ONLY` box the body falls through, a `BODY_ONLY` one it stands on, a default one.

let world: ECSWorld;
let stepsRun = 0;
const characters: DynamicCharacter[] = [];
const BOX_TOP = 1;
const HEIGHT = 1.6;

/** A fixed box under the lane at z, its top `BOX_TOP` up */
const createBoxAsync = (z: number, collisionGroups?: InteractionGroupsAPI) =>
  createPhysicsEntity(
    {
      colliders: {
        type: 'BOX',
        hx: 2,
        hy: BOX_TOP / 2,
        hz: 2,
        ...(collisionGroups !== undefined ? { collisionGroups } : {}),
      },
      body: { rigidType: 'FIXED', translation: { x: 0, y: BOX_TOP / 2, z } },
    },
    { world }
  );

/** A character standing on the box at z */
const createAtAsync = async (id: string, z: number) => {
  createGroupEntity({
    appId: `${id}Visual`,
    position: { x: 0, y: BOX_TOP + HEIGHT / 2 + 0.02, z },
  });
  const dc = await createDynamicCharacter({
    id,
    visual: getGroupByAppId(`${id}Visual`)!,
    config: { height: HEIGHT, radius: 0.5 },
  });
  characters.push(dc);
  return dc;
};

/** One step as the MAIN_THREAD driver runs it: the events, every tick, the step */
const step = () => {
  const dt = getPhysicsState().timestepRatio;
  flushPhysicsEvents();
  for (const dc of characters) dc.controller.tick(dt, dc.intent, stepsRun);
  stepsRun++;
  facade.engAPI!.step();
};

let feetOnly: DynamicCharacter;
let bodyOnly: DynamicCharacter;
let plain: DynamicCharacter;

beforeAll(async () => {
  world = new ECSWorld();
  createRootScene();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  loadConfig({
    physics: { enabled: true, workerTarget: 'MAIN_THREAD', gravity: { x: 0, y: -9.81, z: 0 } },
  });
  await initPhysics(true);
  await createPhysicsWorld();
  // The ground, Rapier's default groups, its top at y = 0
  await createPhysicsEntity(
    {
      colliders: { type: 'BOX', hx: 50, hy: 0.5, hz: 50 },
      body: { rigidType: 'FIXED', translation: { x: 0, y: -0.5, z: 0 } },
    },
    { world }
  );
  await createBoxAsync(0, FEET_ONLY_COLLISION_GROUPS);
  await createBoxAsync(10, BODY_ONLY_COLLISION_GROUPS);
  await createBoxAsync(20);
  feetOnly = await createAtAsync('feetOnly', 0);
  bodyOnly = await createAtAsync('bodyOnly', 10);
  plain = await createAtAsync('plain', 20);
  for (let i = 0; i < 90; i++) step();
});

/** The capsule's bottom, m */
const bottomOf = (dc: DynamicCharacter) => dc.controller.state.position.y - HEIGHT / 2;

describe('a character in the reserved groups', () => {
  test("puts every collider of the body plan in the character's groups", () => {
    for (const dc of characters) {
      const colliders = world.getComponent(dc.character.entityId, ComponentType.COLLIDER)!;
      expect(colliders.length).toBeGreaterThan(0);
      for (const collider of colliders) {
        expect(collider.collisionGroupsSync()).toBe(CHARACTER_COLLISION_GROUPS);
      }
    }
  });

  test('falls through a FEET_ONLY collider to the ground, its floor ray seeing the ground', () => {
    expect(bottomOf(feetOnly)).toBeLessThan(0.05);
    expect(feetOnly.controller.state.isGrounded).toBe(true);
    const ray = feetOnly.controller.probes!.floorRay;
    expect(ray.isHit).toBe(true);
    expect(ray.point.y).toBeCloseTo(0, 2);
  });

  test('stands on a BODY_ONLY collider and on a default one alike', () => {
    for (const dc of [bodyOnly, plain]) {
      expect(bottomOf(dc)).toBeGreaterThan(BOX_TOP - 0.05);
      expect(dc.controller.state.isGrounded).toBe(true);
      expect(dc.controller.probes!.floorRay.point.y).toBeCloseTo(BOX_TOP, 2);
    }
    expect(bottomOf(bodyOnly)).toBeCloseTo(bottomOf(plain), 4);
  });
});
