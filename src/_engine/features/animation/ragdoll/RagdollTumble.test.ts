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

import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { getEventChannel, hasEventListeners } from '../../../kernel/events/EventChannel';
import { characterStepEventSystem } from '../../character/CharacterEvents';
import type { LocomotionState } from '../../character/CharacterTypes';
import { getBoneWorldMatrix } from '../AnimationPlayer';
import { PRESENTATION, type AnimationData } from '../AnimationTypes';
import { defineAnimGraph, getAnimState } from '../graph/AnimGraphApi';
import { createGraphTestInstance } from '../graph/AnimGraphTestRig';
import { DRIFT } from '../graph/AnimGraphSeam';
import {
  createRagdollAsync,
  getRagdollBodies,
  getRagdollState,
  startRagdollAsync,
  stopRagdoll,
} from './RagdollApi';
import { createHandOffRig, HAND_OFF_IMPORT_ID } from './RagdollHandOffRig';
import { getRagdollChestBody, writeGetUpSpots, writeTrunkFrame } from './RagdollGetUp';
import { POSE_FLOATS } from './RagdollStart';
import { setRagdollOnTumble } from './RagdollTumble';
import {
  GET_UP_SPOT,
  RAGDOLL_NUMBER,
  TRUNK_FRAME,
  type RagdollTumbleOptions,
} from './RagdollTypes';

// p406 Phase 5 section 1 (T1-T3): a character's tumbles shown as its VISUAL ragdoll. The capsule
// tumbles as it would without it (its path the same bit for bit), the ragdoll starts at the shown
// TUMBLE without handing the character off, is pulled toward where the get-up at the capsule will
// put its pelvis (Section 5: the get-up's pelvis spot), and at the shown GET_UP
// hands over to the graph's get-up on the capsule where it is: the pelvis where it lay, no place
// given. On `RagdollHandOffRig.ts`, the characters' shown step events told each frame.
// `AEK_RAGDOLL_FIGURES=1` prints the tether's figures.

const isPrinted = Boolean(process.env.AEK_RAGDOLL_FIGURES);
const HIPS = 1;
/** The drop's height over the ground: about 10.4 m/s at the touch, over the tumble's 9 m/s */
const DROP = 6;
/** The drop's sideways speed: the capsule rolls off along +x */
const DRIFT_SPEED = 3;
const rig = createHandOffRig(stepping);
const { world, step } = rig;

/** The hand-over tests' graph (the toolkit graph's way in and out, H7). Its `ragdoll` AnimState
 * holds the drift's yaw (`HOLD`, past no clamp): the drift runs before the rows, so the AnimState
 * that played the frame's advance turns it, and the frame after the hand-over shows the rebase
 * alone; the get-ups (`BODY`) ease it away. Under `BODY` that frame shows the ease's first step */
const GRAPH = defineAnimGraph({
  drift: { maxYaw: 180 },
  facts: {
    ragdoll: { type: 'BOOL' },
    ragdollGetUp: { type: 'ENUM', names: ['NONE', 'FRONT', 'BACK'] },
  },
  layers: [
    {
      name: 'base',
      entry: 'stand',
      states: [
        { name: 'stand', motion: { slot: 'stand' } },
        { name: 'ragdoll', motion: { slot: 'stand' }, yaw: 'HOLD' },
        { name: 'getUpFront', motion: { slot: 'getUpFront' }, loop: 'ONCE', tilt: 'UPRIGHT' },
        { name: 'getUpBack', motion: { slot: 'getUpBack' }, loop: 'ONCE', tilt: 'UPRIGHT' },
      ],
      transitions: [
        { from: '*', to: 'ragdoll', when: 'ragdoll', priority: 3, duration: 0 },
        {
          from: 'ragdoll',
          to: 'getUpFront',
          when: "!ragdoll && ragdollGetUp == 'FRONT'",
          kind: 'INERTIALIZE',
          duration: 0.4,
          priority: 3,
        },
        {
          from: 'ragdoll',
          to: 'getUpBack',
          when: "!ragdoll && ragdollGetUp == 'BACK'",
          kind: 'INERTIALIZE',
          duration: 0.4,
          priority: 3,
        },
        { from: 'ragdoll', to: 'stand', when: '!ragdoll', duration: 0.3 },
        { from: 'getUpFront', to: 'stand', when: 'phase >= 1', duration: 0.2 },
        { from: 'getUpBack', to: 'stand', when: 'phase >= 1', duration: 0.2 },
      ],
    },
  ],
});

beforeAll(() => rig.setupAsync());

afterAll(() => rig.teardown());

beforeEach(() => {
  fns.lwarn.mockClear();
  rig.shown = null;
  stepping.index = -1;
});

/** A frame as the app runs it: the shown step events told (physics' interpolation is the rig's
 * copy after each step), then the instances posed */
const frame = () => {
  characterStepEventSystem(world);
  rig.frame();
};

/** A step and a frame, the shown clock at that step */
const stepAndFrame = () => {
  step();
  rig.shown = rig.stepsRun;
  frame();
};

/** The hips' world pose as shown */
const readHips = (entityId: number) => {
  const m = getBoneWorldMatrix(entityId, HIPS, new THREE.Matrix4(), world)!;
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  m.decompose(position, rotation, new THREE.Vector3());
  return { position, rotation };
};

/** A Fact's value on an instance's graph (an enum's by its name) */
const readFact = (instance: AnimationData, name: string) => {
  const graph = instance.graph!;
  const slot = graph.graph.valueSlots.get(name)!;
  const names = graph.graph.enumNames[slot];
  return names ? names[graph.values[slot]] : graph.values[slot] === 1;
};

/** The floor sensor on the floor for the rig's 0.3 m radius: at the default offset it's above it,
 * and a character is never grounded (`docs/issues/i045_small-character-never-grounded.md`: 0.6 × the radius until its fix) */
const GROUNDED = { groundDetectorOffset: 0.18 };

/** A character on the graph, lifted `DROP` m and moving sideways: it tumbles where it lands */
const makeDropAsync = async (id: string, x: number, z: number) => {
  const made = await rig.makeCharacterAsync(id, x, z, 0.4, GRAPH, GROUNDED);
  const { entityId } = made;
  world.setTransform(entityId, {
    pos: { x, y: DROP + 0.9, z },
    resetVelocity: true,
  });
  world.getRigidBody(entityId)!.setLinvel({ x: DRIFT_SPEED, y: 0, z: 0 }, true);
  return made;
};

/** The ground distance from a ragdoll's pelvis body to its get-up's pelvis spot (the capsule's
 * centre plus the side's clip offset, turned as the ragdoll lies), as the tether reads it */
const pelvisToSpot = (entityId: number) => {
  const instance = world.getComponent(entityId, ComponentType.ANIMATION)!;
  const ragdoll = instance.ragdoll!;
  const spots = new Float64Array(GET_UP_SPOT.COUNT);
  writeGetUpSpots(instance, ragdoll, spots);
  const poses = new Float64Array(POSE_FLOATS * 2);
  const bodies = getRagdollBodies(entityId, world)!;
  const chest = getRagdollChestBody(ragdoll.plan);
  world.getRigidBody(bodies[0].entityId)!.readPoseInto(poses, 0);
  world.getRigidBody(bodies[chest].entityId)!.readPoseInto(poses, POSE_FLOATS);
  const trunk = new Float64Array(2);
  writeTrunkFrame(ragdoll.plan, poses, true, trunk);
  const o = trunk[TRUNK_FRAME.FRONT] === 1 ? GET_UP_SPOT.FRONT : GET_UP_SPOT.BACK;
  expect(Number.isNaN(spots[o])).toBe(false);
  const yaw = trunk[TRUNK_FRAME.HEADING] - spots[o + 2];
  const capsule = world.getRigidBody(entityId)!.translation();
  const x = capsule.x + spots[o] * Math.cos(yaw) + spots[o + 1] * Math.sin(yaw);
  const z = capsule.z + spots[o + 1] * Math.cos(yaw) - spots[o] * Math.sin(yaw);
  return Math.hypot(poses[0] - x, poses[2] - z);
};

/** The ground distance from a ragdoll's pelvis body to its capsule's centre */
const pelvisToCapsule = (entityId: number) => {
  const pelvis = world.getRigidBody(getRagdollBodies(entityId, world)![0].entityId)!.translation();
  const capsule = world.getRigidBody(entityId)!.translation();
  return Math.hypot(pelvis.x - capsule.x, pelvis.z - capsule.z);
};

type DropRun = {
  /** The capsule's pose each step */
  path: number[];
  /** The locomotion state each step */
  states: LocomotionState[];
  /** The pelvis' ground distance from the capsule at the shown GET_UP's stop (NaN: none) */
  distanceAtStop: number;
  /** The pelvis' ground distance from its get-up's spot there (NaN: none) */
  spotDistanceAtStop: number;
};

/** Drops a character on a fresh world (a scene's visit), bound with `opts` (undefined: unbound),
 * stepping and framing until it has been up for a while */
const runDropAsync = async (opts: RagdollTumbleOptions | undefined): Promise<DropRun> => {
  await rig.resetWorldAsync();
  const { entityId, dc } = await makeDropAsync('drop', 0, 0);
  if (opts) expect(setRagdollOnTumble(entityId, opts, world)).toBe(true);
  const path: number[] = [];
  const states: LocomotionState[] = [];
  let distanceAtStop = NaN;
  let spotDistanceAtStop = NaN;
  for (let i = 0; i < 600; i++) {
    step();
    const { x, y, z } = world.getRigidBody(entityId)!.translation();
    const r = world.getRigidBody(entityId)!.rotation();
    path.push(x, y, z, r.x, r.y, r.z, r.w);
    states.push(dc.controller.state.locomotionState);
    rig.shown = rig.stepsRun;
    const wasGoing = getRagdollState(entityId, world)?.isActive;
    const distance = wasGoing ? pelvisToCapsule(entityId) : NaN;
    const spotDistance = wasGoing ? pelvisToSpot(entityId) : NaN;
    frame();
    if (wasGoing && !getRagdollState(entityId, world)?.isActive) {
      distanceAtStop = distance;
      spotDistanceAtStop = spotDistance;
    }
  }
  return { path, states, distanceAtStop, spotDistanceAtStop };
};

describe('a character whose tumbles show as its ragdoll', () => {
  test("the capsule's path is the same bit for bit with and without it", async () => {
    const plain = await runDropAsync(undefined);
    expect(plain.states).toContain('TUMBLE');
    expect(plain.states).toContain('GET_UP');
    expect(plain.states[plain.states.length - 1]).toBe('IDLE');
    const shown = await runDropAsync({});
    expect(shown.path).toEqual(plain.path);
    expect(shown.states).toEqual(plain.states);
    expect(shown.distanceAtStop).toBeGreaterThanOrEqual(0);
    const untethered = await runDropAsync({ tether: false });
    expect(untethered.path).toEqual(plain.path);
    // The tether keeps the ragdoll nearer where the get-up will put its pelvis (the figure lies still
    // in a few tenths of a second, its ground's friction over the pull's cap, and the capsule rolls
    // on after: 0.52 m tethered, 0.72 not)
    expect(shown.spotDistanceAtStop).toBeLessThan(untethered.spotDistanceAtStop);
    if (isPrinted) {
      // eslint-disable-next-line no-console -- the figures AEK_RAGDOLL_FIGURES asks for
      console.log(
        `at the get-up, the pelvis from its spot: ${shown.spotDistanceAtStop.toFixed(3)} m tethered, ${untethered.spotDistanceAtStop.toFixed(3)} m not; from the capsule: ${shown.distanceAtStop.toFixed(3)} m, ${untethered.distanceAtStop.toFixed(3)} m`
      );
    }
    // The rig's visits make the character again under its id (its delete hook isn't installed)
    const warnings = fns.lwarn.mock.calls.filter(([text]) => !/replaced the existing/.test(text));
    expect(warnings).toEqual([]);
  });

  test('the start at the shown TUMBLE, the stop at the shown GET_UP, the get-up on the capsule', async () => {
    await rig.resetWorldAsync();
    const { entityId, instance, dc } = await makeDropAsync('tumbler', 5, 5);
    const { character } = dc;
    expect(setRagdollOnTumble(entityId, {}, world)).toBe(true);
    const ragdoll = instance.ragdoll!;
    // Falling: nothing yet
    let steps = 0;
    for (; steps < 120; steps++) {
      step();
      if (dc.controller.state.locomotionState === 'TUMBLE') break;
      rig.shown = rig.stepsRun;
      frame();
    }
    expect(dc.controller.state.locomotionState).toBe('TUMBLE');
    expect(ragdoll.phase).toBe('POOLED');
    // The frame whose clock shows the step the tumble started in
    rig.shown = rig.stepsRun - 1;
    frame();
    expect(ragdoll.phase).toBe('POOLED');
    const before = readHips(entityId).position;
    rig.shown = rig.stepsRun;
    frame();
    expect(ragdoll.phase).toBe('ACTIVE');
    // The start's frame shows the bodies where they were put, not where they were pooled (their
    // Object3Ds moved with them: physics' copy of the poses comes at the next step)
    expect(readHips(entityId).position.distanceTo(before)).toBeLessThan(0.5);
    expect(ragdoll.tumble?.characterEntityId).toBe(character.entityId);
    expect(ragdoll.character).toBeNull();
    expect(character.controlMode).toBe('CONTROLLED');
    expect(readFact(instance, 'ragdoll')).toBe(true);
    // From the pose as shown, at weight 1 at once
    expect(ragdoll.numbers[RAGDOLL_NUMBER.WEIGHT]).toBe(1);
    // Lying through the tumble; the capsule still the controller's
    for (; steps < 600; steps++) {
      step();
      expect(character.controlPlace).toBeUndefined();
      if (dc.controller.state.locomotionState !== 'TUMBLE') break;
      rig.shown = rig.stepsRun;
      frame();
      expect(getAnimState(entityId, 'base', world)).toBe('ragdoll');
    }
    expect(dc.controller.state.locomotionState).toBe('GET_UP');
    // A frame still showing the tumble: the ragdoll's
    rig.shown = rig.stepsRun - 1;
    frame();
    expect(ragdoll.phase).toBe('ACTIVE');
    const lay = readHips(entityId);
    // The shown GET_UP: the stop, handed over in the same frame (frame k), the capsule left alone
    rig.shown = rig.stepsRun;
    const capsuleBefore = rig.bodyPosition(entityId);
    frame();
    expect(ragdoll.phase).toBe('POOLED');
    expect(ragdoll.tumble).toBeNull();
    expect(ragdoll.isPosing).toBe(true);
    expect(ragdoll.numbers[RAGDOLL_NUMBER.WEIGHT]).toBe(0);
    expect(readFact(instance, 'ragdoll')).toBe(false);
    const side = readFact(instance, 'ragdollGetUp');
    expect(['FRONT', 'BACK']).toContain(side);
    expect(character.controlMode).toBe('CONTROLLED');
    expect(character.controlPlace).toBeUndefined();
    expect(readHips(entityId).position.distanceTo(lay.position)).toBeLessThan(1e-4);
    // The drift's yaw turns the visual to lie as the ragdoll lies: its heading the stop's
    const drift = instance.graph!.drift;
    const values = instance.presentation!.values;
    expect(values[PRESENTATION.DRIFT_YAW]).toBe(drift[DRIFT.YAW]);
    // Frame k + 1: the graph's get-up from the ragdoll's pose, the pelvis where it lay
    frame();
    expect(getAnimState(entityId, 'base', world)).toBe(
      side === 'FRONT' ? 'getUpFront' : 'getUpBack'
    );
    expect(values[PRESENTATION.RAGDOLL]).toBe(0);
    expect(ragdoll.isPosing).toBe(false);
    const shown = readHips(entityId);
    expect(shown.position.distanceTo(lay.position)).toBeLessThan(1e-3);
    expect(THREE.MathUtils.radToDeg(shown.rotation.angleTo(lay.rotation))).toBeLessThan(0.5);
    // No step moved the capsule meanwhile: it's where the controller has it
    expect(rig.bodyPosition(entityId).distanceTo(capsuleBefore)).toBe(0);
    // The get-up plays on to its end, the drift eased away (at most half a turn at 180°/s)
    for (let i = 0; i < 150; i++) stepAndFrame();
    expect(getAnimState(entityId, 'base', world)).toBe('stand');
    expect(drift[DRIFT.YAW]).toBe(0);
    expect(fns.lwarn).not.toHaveBeenCalled();
  });

  test("a ragdoll the app has going is left alone; a later tumble's is the binding's", async () => {
    await rig.resetWorldAsync();
    const { entityId, instance, dc } = await makeDropAsync('app', -5, 5);
    expect(setRagdollOnTumble(entityId, {}, world)).toBe(true);
    const ragdoll = instance.ragdoll!;
    await startRagdollAsync(entityId, { mode: 'VISUAL', handOff: false, world });
    let steps = 0;
    while (dc.controller.state.locomotionState !== 'GET_UP' && steps++ < 600) stepAndFrame();
    expect(dc.controller.state.locomotionState).toBe('GET_UP');
    stepAndFrame();
    // Not the binding's: the tumble's states don't stop it
    expect(ragdoll.tumble).toBeNull();
    expect(ragdoll.phase).toBe('ACTIVE');
    expect(stopRagdoll(entityId, { world })).toBe(true);
  });

  test('at the capsule on a character the start held: given back where it stands', async () => {
    await rig.resetWorldAsync();
    const { entityId, instance, dc } = await rig.makeCharacterAsync('held', 3, -6, 0.2, GRAPH);
    const ragdoll = instance.ragdoll!;
    rig.steps(10);
    frame();
    const stood = rig.bodyPosition(entityId);
    await startRagdollAsync(entityId, {
      mode: 'VISUAL',
      impulse: { value: { x: 30, y: 0, z: 10 }, segment: 'CHEST' },
      world,
    });
    expect(dc.character.controlMode).toBe('HELD');
    for (let i = 0; i < 120; i++) stepAndFrame();
    expect(stopRagdoll(entityId, { getUp: { at: 'CAPSULE' }, world })).toBe(true);
    expect(dc.character.controlMode).toBe('CONTROLLED');
    expect(dc.character.controlPlace).toBeUndefined();
    expect(ragdoll.phase).toBe('HANDING_BACK');
    expect(ragdoll.isGetUpAtCapsule).toBe(true);
    frame();
    expect(ragdoll.phase).toBe('POOLED');
    expect(['FRONT', 'BACK']).toContain(readFact(instance, 'ragdollGetUp'));
    stepAndFrame();
    expect(getAnimState(entityId, 'base', world)).toMatch(/^getUp/);
    expect(rig.bodyPosition(entityId).distanceTo(stood)).toBeLessThan(1e-3);
  });

  test('the refusals, null, and the binding gone with the instance', async () => {
    await rig.resetWorldAsync();
    const channel = getEventChannel('character.stepEvent');
    // Not an animated instance
    const plainId = world.createEntity();
    expect(setRagdollOnTumble(plainId, {}, world)).toBe(false);
    expect(fns.lwarn).toHaveBeenLastCalledWith(expect.stringContaining('no ANIMATION'));
    expect(setRagdollOnTumble(plainId, null, world)).toBe(true);
    // Not a character's
    const loneId = world.createEntity();
    world.addComponent(loneId, ComponentType.TRANSFORM, {
      position: new THREE.Vector3(),
      quaternion: new THREE.Quaternion(),
      scale: new THREE.Vector3(1, 1, 1),
    } as never);
    createGraphTestInstance(world, loneId, HAND_OFF_IMPORT_ID);
    expect(setRagdollOnTumble(loneId, {}, world)).toBe(false);
    expect(fns.lwarn).toHaveBeenLastCalledWith(expect.stringContaining("isn't a character's"));
    // A SIMULATED ragdoll
    const { entityId: simId } = await rig.makeCharacterAsync('sim', 8, 8, 0, GRAPH);
    await createRagdollAsync(simId, { mode: 'SIMULATED', plan: rig.plan, world });
    expect(setRagdollOnTumble(simId, {}, world)).toBe(false);
    expect(fns.lwarn).toHaveBeenLastCalledWith(expect.stringContaining('SIMULATED'));
    // Set, set again (the first's listener removed), null
    const { entityId, instance, dc } = await rig.makeCharacterAsync('bound', -8, -8, 0, GRAPH);
    expect(setRagdollOnTumble(entityId, {}, world)).toBe(true);
    const first = instance.ragdollTumble;
    expect(setRagdollOnTumble(entityId, { tether: false }, world)).toBe(true);
    expect(instance.ragdollTumble).not.toBe(first);
    expect(instance.ragdollTumble!.tumble.tether).toBeNull();
    expect(channel.entityListeners.get(dc.character.entityId)).toHaveLength(1);
    expect(setRagdollOnTumble(entityId, null, world)).toBe(true);
    expect(instance.ragdollTumble).toBeNull();
    expect(hasEventListeners(channel)).toBe(false);
    // The instance's delete takes its binding
    expect(setRagdollOnTumble(entityId, {}, world)).toBe(true);
    expect(hasEventListeners(channel)).toBe(true);
    world.deleteEntity(entityId);
    expect(instance.ragdollTumble).toBeNull();
    expect(hasEventListeners(channel)).toBe(false);
  });
});
