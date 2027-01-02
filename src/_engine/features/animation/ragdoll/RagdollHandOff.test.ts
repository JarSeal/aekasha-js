import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';

// The logs are stand-ins
const fns = vi.hoisted(() => ({ lwarn: vi.fn(), lerror: vi.fn() }));
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: fns.lwarn,
  lerror: fns.lerror,
}));
// The step clock: the tests step the world themselves, so they say when a call is inside a step
const stepping = vi.hoisted(() => ({ index: -1 }));
vi.mock(import('../../physics/PhysicsStepping'), async (importOriginal) => ({
  ...(await importOriginal()),
  getPhysicsSubStepIndex: () => stepping.index,
}));

import {
  createRagdollAsync,
  deleteRagdoll,
  getRagdollBodies,
  startRagdollAsync,
  stopRagdoll,
} from './RagdollApi';
import { createHandOffRig, HAND_OFF_HEIGHT as HEIGHT } from './RagdollHandOffRig';
import { RAGDOLL_NUMBER } from './RagdollTypes';
import { RAGDOLL_TEST_CLIPS, RAGDOLL_TEST_GET_UP_TRAVEL } from './RagdollTestFigure';

// p406 Phase 4 section 2 (H1, H3-H5's steps 1-3): a dynamic character whose visual is the ring
// figure on a small graph (its get-up slots the figure's clips), on real Rapier (MAIN_THREAD): the
// start's hand-off of the capsule, the side by facing, the capsule's place at the stop, and the
// stage holding the ragdoll's last pose in the world until the capsule shows at its place. The
// harness is `RagdollHandOffRig.ts`; this graph knows nothing of the ragdoll (no Facts), so the
// hand-over is the stage's blend back (section 3's graph is `RagdollHandOver.test.ts`').

const TRS = 10;
const rig = createHandOffRig(stepping);
const { world, step, steps, frame, bodyPosition, lowestPoint, clipStartBodies } = rig;
const makeCharacter = (id: string, x: number, z: number, yaw: number, isGraph = true) =>
  rig.makeCharacterAsync(id, x, z, yaw, isGraph ? undefined : null);

beforeAll(() => rig.setupAsync());

afterAll(() => rig.teardown());

beforeEach(() => {
  fns.lwarn.mockClear();
  rig.shown = null;
  stepping.index = -1;
});

/** A direction's heading on the ground (0 along +z, positive toward +x) */
const headingOf = (x: number, z: number) => Math.atan2(x, z);

/** The angle between two headings, degrees */
const headingError = (a: number, b: number) =>
  (Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) * 180) / Math.PI;

const CHEST = () => rig.plan.bodies.findIndex((body) => body.segment === 'CHEST');

describe('the hand-off', () => {
  test('a VISUAL start holds the capsule (HELD), still; a push on it going leaves the mode', async () => {
    const { entityId, dc } = await makeCharacter('held', 0, 0, 0);
    steps(30);
    frame();
    const before = bodyPosition(entityId);
    expect(await startRagdollAsync(entityId, { mode: 'VISUAL', world })).toBe(true);
    expect(dc.character.controlMode).toBe('HELD');
    for (let i = 0; i < 30; i++) step(() => (dc.intent.moveForward = 1));
    expect(bodyPosition(entityId).distanceTo(before)).toBeLessThan(1e-3);
    dc.character.controlMode = 'HELD';
    expect(
      await startRagdollAsync(entityId, {
        mode: 'VISUAL',
        impulse: { value: { x: 0, y: 0, z: 5 } },
        world,
      })
    ).toBe(true);
    expect(dc.character.controlMode).toBe('HELD');
    deleteRagdoll(entityId, world);
    // A delete gives the character back where it stands
    expect(dc.character.controlMode).toBe('CONTROLLED');
    expect(dc.character.controlPlace).toBeUndefined();
  });

  test('a SIMULATED start at a step takes the capsule out (DETACHED) in that step', async () => {
    const { entityId, dc } = await makeCharacter('detached', 5, 0, 0);
    await createRagdollAsync(entityId, { mode: 'SIMULATED', plan: rig.plan, world });
    steps(30);
    frame();
    let started: Promise<boolean> | null = null;
    step(() => {
      started = startRagdollAsync(entityId, { mode: 'SIMULATED', from: 'REFERENCE', world });
    });
    expect(await started!).toBe(true);
    expect(dc.character.controlMode).toBe('DETACHED');
    expect(world.getRigidBody(entityId)!.isEnabledSync()).toBe(false);
    deleteRagdoll(entityId, world);
  });

  test('handOff false leaves the character alone', async () => {
    const { entityId, dc } = await makeCharacter('standing', -5, 0, 0);
    steps(30);
    frame();
    expect(await startRagdollAsync(entityId, { mode: 'VISUAL', handOff: false, world })).toBe(true);
    expect(dc.character.controlMode).toBe('CONTROLLED');
    expect(stopRagdoll(entityId, { world })).toBe(true);
    expect(dc.character.controlPlace).toBeUndefined();
    deleteRagdoll(entityId, world);
  });

  test("a start that waits for its ragdoll holds the character at its call; stopped first, it's given back", async () => {
    const { entityId, instance, dc } = await makeCharacter('waiting', 0, 5, 0);
    deleteRagdoll(entityId, world);
    steps(30);
    frame();
    const started = startRagdollAsync(entityId, { mode: 'VISUAL', plan: rig.plan, world });
    expect(dc.character.controlMode).toBe('HELD');
    // Until its create is on its way (a microtask later) and waiting for its bodies
    for (let i = 0; i < 20 && !instance.ragdoll?.pendingStart; i++) await Promise.resolve();
    expect(stopRagdoll(entityId, { world })).toBe(true);
    expect(await started).toBe(false);
    expect(dc.character.controlMode).toBe('CONTROLLED');
    deleteRagdoll(entityId, world);
  });
});

describe("the stop's place", () => {
  /** Started on the get-up clip's first frame, then stopped at once: the place is the clip's own,
   * exactly (the capsule where it stood, moved along the clip's root path, facing as it did) */
  test.each([
    ['BACK', RAGDOLL_TEST_CLIPS.getUpBack, RAGDOLL_TEST_GET_UP_TRAVEL.getUpBack, 'VISUAL'],
    ['FRONT', RAGDOLL_TEST_CLIPS.getUpFront, RAGDOLL_TEST_GET_UP_TRAVEL.getUpFront, 'SIMULATED'],
  ] as const)(
    'on its %s: the side, the clip, the place and the yaw from its first frame',
    async (side, clip, travel, mode) => {
      const yaw = 0.7;
      const { entityId, instance, dc } = await makeCharacter(`lies${side}`, 10, 10, yaw);
      if (mode === 'SIMULATED') await createRagdollAsync(entityId, { mode, plan: rig.plan, world });
      steps(30);
      frame();
      const capsule = bodyPosition(entityId);
      const yawNow = dc.controller.state.charRotation;
      stepping.index = rig.stepsRun;
      expect(
        await startRagdollAsync(entityId, { mode, from: { clip, time: 0 }, blendTime: 0, world })
      ).toBe(true);
      expect(stopRagdoll(entityId, { world })).toBe(true);
      stepping.index = -1;
      const ragdoll = instance.ragdoll!;
      expect(ragdoll.side).toBe(side);
      expect(ragdoll.phase).toBe('HANDING_BACK');
      expect(dc.character.controlMode).toBe('CONTROLLED');
      const place = dc.character.controlPlace!;
      // The clip's root path turned by the visual's yaw (the body's yaw and the mount's quarter)
      const turn = yawNow + Math.PI / 2;
      const [tx, tz] = travel;
      expect(place.position.x).toBeCloseTo(
        capsule.x + tx * Math.cos(turn) + tz * Math.sin(turn),
        4
      );
      expect(place.position.z).toBeCloseTo(
        capsule.z + tz * Math.cos(turn) - tx * Math.sin(turn),
        4
      );
      expect(place.yaw).toBeCloseTo(yawNow, 5);
      expect(place.position.y).toBeCloseTo(lowestPoint(entityId) + HEIGHT / 2 + 0.02, 5);
      deleteRagdoll(entityId, world);
    }
  );

  test('lying where it fell: the clip start pelvis on the ragdoll within 1 cm, the trunk within 1°', async () => {
    const { entityId, instance, dc } = await makeCharacter('fallen', -10, 10, -0.4);
    steps(30);
    frame();
    // Pushed over sideways and left to lie
    expect(
      await startRagdollAsync(entityId, {
        mode: 'VISUAL',
        impulse: { value: { x: 40, y: 0, z: -25 }, segment: 'CHEST' },
        world,
      })
    ).toBe(true);
    steps(180);
    frame();
    const pelvis = bodyPosition(getRagdollBodies(entityId, world)![0].entityId);
    const chest = bodyPosition(getRagdollBodies(entityId, world)![CHEST()].entityId);
    expect(stopRagdoll(entityId, { world })).toBe(true);
    const side = instance.ragdoll!.side!;
    const place = dc.character.controlPlace!;
    const [height, degrees] = side === 'BACK' ? [0.15, -90] : [0.2, 90];
    const start = clipStartBodies(height, degrees);
    const [tx, tz] = RAGDOLL_TEST_GET_UP_TRAVEL[side === 'BACK' ? 'getUpBack' : 'getUpFront'];
    // The visual's yaw: the place's and the mount's; its origin the clip's path back from the place
    const visualYaw = place.yaw + Math.PI / 2;
    const turn = (x: number, z: number) =>
      new THREE.Vector2(
        x * Math.cos(visualYaw) + z * Math.sin(visualYaw),
        z * Math.cos(visualYaw) - x * Math.sin(visualYaw)
      );
    const end = turn(tx, tz);
    const origin = new THREE.Vector2(place.position.x - end.x, place.position.z - end.y);
    const clipPelvis = turn(start[0].position[0], start[0].position[2]).add(origin);
    expect(Math.hypot(clipPelvis.x - pelvis.x, clipPelvis.y - pelvis.z)).toBeLessThan(0.01);
    const clipChest = turn(start[CHEST()].position[0], start[CHEST()].position[2]).add(origin);
    const clipTrunk = headingOf(clipChest.x - clipPelvis.x, clipChest.y - clipPelvis.y);
    const trunk = headingOf(chest.x - pelvis.x, chest.z - pelvis.z);
    expect(headingError(clipTrunk, trunk)).toBeLessThan(1);
    deleteRagdoll(entityId, world);
  });

  test('getUp false: under the pelvis along the trunk, the blend back at once', async () => {
    const { entityId, instance, dc } = await makeCharacter('noGetUp', 20, 0, 0);
    steps(30);
    frame();
    stepping.index = rig.stepsRun;
    await startRagdollAsync(entityId, {
      mode: 'VISUAL',
      from: { clip: RAGDOLL_TEST_CLIPS.getUpBack, time: 0 },
      world,
    });
    const pelvis = bodyPosition(getRagdollBodies(entityId, world)![0].entityId);
    const chest = bodyPosition(getRagdollBodies(entityId, world)![CHEST()].entityId);
    expect(stopRagdoll(entityId, { getUp: false, world })).toBe(true);
    const ragdoll = instance.ragdoll!;
    expect(ragdoll.phase).toBe('POOLED');
    expect(ragdoll.side).toBeNull();
    expect(ragdoll.numbers[RAGDOLL_NUMBER.TARGET]).toBe(0);
    const place = dc.character.controlPlace!;
    expect(place.position.x).toBeCloseTo(pelvis.x, 5);
    expect(place.position.z).toBeCloseTo(pelvis.z, 5);
    // The visual's yaw is the trunk's heading, the body's a quarter less
    expect(
      headingError(place.yaw + Math.PI / 2, headingOf(chest.x - pelvis.x, chest.z - pelvis.z))
    ).toBeLessThan(1e-3);
    expect(fns.lwarn).not.toHaveBeenCalled();
    deleteRagdoll(entityId, world);
  });

  test('an instance whose graph plays no get-up: under the pelvis, warned once', async () => {
    const { entityId, instance, dc } = await makeCharacter('noClip', 20, 10, 0, false);
    steps(30);
    frame();
    for (let i = 0; i < 2; i++) {
      await startRagdollAsync(entityId, { mode: 'VISUAL', world });
      expect(stopRagdoll(entityId, { world })).toBe(true);
    }
    expect(instance.ragdoll!.phase).toBe('POOLED');
    const pelvis = bodyPosition(getRagdollBodies(entityId, world)![0].entityId);
    expect(dc.character.controlPlace!.position.x).toBeCloseTo(pelvis.x, 5);
    expect(fns.lwarn).toHaveBeenCalledTimes(1);
    expect(fns.lwarn.mock.calls[0][0]).toContain('getUpBack');
    deleteRagdoll(entityId, world);
  });
});

describe('the hand-back', () => {
  test('the meshes held where the ragdoll lay until the capsule shows at its place, then the blend back', async () => {
    const { entityId, instance, mesh, dc } = await makeCharacter('handBack', 0, -10, 1.1);
    steps(30);
    frame();
    stepping.index = rig.stepsRun;
    await startRagdollAsync(entityId, {
      mode: 'VISUAL',
      from: { clip: RAGDOLL_TEST_CLIPS.getUpBack, time: 0 },
      blendTime: 0,
      world,
    });
    stepping.index = -1;
    frame();
    rig.shown = rig.stepsRun;
    expect(stopRagdoll(entityId, { world })).toBe(true);
    const ragdoll = instance.ragdoll!;
    const held = mesh.getWorldPosition(new THREE.Vector3());
    const heldRotation = mesh.getWorldQuaternion(new THREE.Quaternion());
    frame();
    expect(ragdoll.phase).toBe('HANDING_BACK');
    // The tick takes the place: the capsule moves and turns, the meshes stay
    step();
    const getUpStep = (dc.controller.internal as { isGettingUpStartStep: number })
      .isGettingUpStartStep;
    expect(getUpStep).toBe(rig.stepsRun - 1);
    expect(dc.controller.state.locomotionState).toBe('GET_UP');
    const place = dc.character.controlPlace;
    expect(place).toBeUndefined();
    for (const at of [getUpStep - 1, getUpStep]) {
      rig.shown = at;
      frame();
      expect(ragdoll.phase).toBe('HANDING_BACK');
      expect(ragdoll.numbers[RAGDOLL_NUMBER.WEIGHT]).toBe(1);
      expect(mesh.getWorldPosition(new THREE.Vector3()).distanceTo(held)).toBeLessThan(1e-5);
      const rotation = mesh.getWorldQuaternion(new THREE.Quaternion());
      expect(Math.abs(rotation.dot(heldRotation))).toBeGreaterThan(1 - 1e-9);
      // The body bones at the stop's pose
      for (const body of rig.plan.bodies) {
        const o = body.bone * TRS;
        for (let k = 0; k < 7; k++) {
          expect(instance.pose[o + k]).toBeCloseTo(ragdoll.snapshot[o + k], 5);
        }
      }
    }
    // Shown at its place: this frame the ragdoll's last, then the blend back from the stop's pose
    rig.shown = getUpStep + 1;
    frame();
    expect(ragdoll.phase).toBe('POOLED');
    expect(ragdoll.character).toBeNull();
    expect(ragdoll.numbers[RAGDOLL_NUMBER.WEIGHT]).toBe(1);
    frame();
    expect(ragdoll.numbers[RAGDOLL_NUMBER.WEIGHT]).toBeLessThan(1);
    deleteRagdoll(entityId, world);
  });

  test('without a shown step clock the hand-over is at once after the tick took the place', async () => {
    const { entityId, instance } = await makeCharacter('noClock', 10, -10, 0);
    steps(30);
    frame();
    stepping.index = rig.stepsRun;
    await startRagdollAsync(entityId, {
      mode: 'VISUAL',
      from: { clip: RAGDOLL_TEST_CLIPS.getUpFront, time: 0 },
      world,
    });
    stepping.index = -1;
    expect(stopRagdoll(entityId, { world })).toBe(true);
    const ragdoll = instance.ragdoll!;
    frame();
    // The place not taken yet: still held
    expect(ragdoll.phase).toBe('HANDING_BACK');
    step();
    frame();
    expect(ragdoll.phase).toBe('POOLED');
    deleteRagdoll(entityId, world);
  });
});
