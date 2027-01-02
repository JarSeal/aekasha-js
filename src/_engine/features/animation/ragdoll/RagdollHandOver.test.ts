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

import { getBoneWorldMatrix } from '../AnimationPlayer';
import { PRESENTATION, type AnimationData } from '../AnimationTypes';
import { defineAnimGraph, getAnimState } from '../graph/AnimGraphApi';
import { DRIFT } from '../graph/AnimGraphSeam';
import {
  createRagdollAsync,
  deleteRagdoll,
  getRagdollBodies,
  startRagdollAsync,
  stopRagdoll,
} from './RagdollApi';
import { createHandOffRig } from './RagdollHandOffRig';
import { RAGDOLL_NUMBER, type StartRagdollOptions } from './RagdollTypes';
import { RAGDOLL_TEST_CLIPS } from './RagdollTestFigure';

// p406 Phase 4 section 3 (H5's steps 4-5, H6, H8): the hand-over to a graph that knows the
// ragdoll (its Facts `ragdoll` and `ragdollGetUp`, a `ragdoll` AnimState and `INERTIALIZE` rows
// into the get-ups, `UPRIGHT`): the rebased pose's pelvis where the ragdoll's showed, the switch,
// the stage's end, the Facts through a start, a stop and a delete, and the get-up at rest, at the
// same step on two visits of a SIMULATED ragdoll whatever the frames. On `RagdollHandOffRig.ts`.

const HIPS = 1;
const rig = createHandOffRig(stepping);
const { world, step, steps, frame } = rig;

/** A graph knowing the ragdoll, as the toolkit's does (H7): the stage's way in, the get-ups out */
const GRAPH = defineAnimGraph({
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
        { name: 'ragdoll', motion: { slot: 'stand' } },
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

/** A Fact's value on an instance's graph (an enum's by its name) */
const readFact = (instance: AnimationData, name: string) => {
  const graph = instance.graph!;
  const slot = graph.graph.valueSlots.get(name)!;
  const names = graph.graph.enumNames[slot];
  return names ? names[graph.values[slot]] : graph.values[slot] === 1;
};

/** The hips' world pose as shown */
const readHips = (entityId: number) => {
  const m = getBoneWorldMatrix(entityId, HIPS, new THREE.Matrix4(), world)!;
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  m.decompose(position, rotation, new THREE.Vector3());
  return { position, rotation };
};

/** The get-up's step clock: the step its capsule was put at its place */
const readGetUpStep = (instance: AnimationData) =>
  (instance.graph!.character!.character.controller!.internal as { isGettingUpStartStep: number })
    .isGettingUpStartStep;

describe('the hand-over to the graph', () => {
  test.each([
    ["on the get-up clip's first frame", 'first'],
    ['pushed over, lying where it fell', 'fallen'],
  ] as const)('%s: the pelvis where it lay, the switch, the stage ended', async (_case, how) => {
    const { entityId, instance, dc } = await rig.makeCharacterAsync(how, -10, -10, 0.7, GRAPH);
    steps(30);
    frame();
    expect(readFact(instance, 'ragdoll')).toBe(false);
    const opts: StartRagdollOptions =
      how === 'first'
        ? { mode: 'VISUAL', from: { clip: RAGDOLL_TEST_CLIPS.getUpBack, time: 0 }, world }
        : { mode: 'VISUAL', impulse: { value: { x: 40, y: 0, z: -25 }, segment: 'CHEST' }, world };
    stepping.index = rig.stepsRun;
    expect(await startRagdollAsync(entityId, opts)).toBe(true);
    stepping.index = -1;
    expect(readFact(instance, 'ragdoll')).toBe(true);
    // A step: the bodies' Object3Ds the interpolation's stand-in writes
    step();
    frame();
    expect(getAnimState(entityId, 'base', world)).toBe('ragdoll');
    if (how === 'fallen') steps(180);
    for (let i = 0; i < 10; i++) frame();
    expect(stopRagdoll(entityId, { world })).toBe(true);
    const ragdoll = instance.ragdoll!;
    const side = ragdoll.side!;
    expect(ragdoll.phase).toBe('HANDING_BACK');
    // Until the hand-over the graph still has it lying
    expect(readFact(instance, 'ragdoll')).toBe(true);
    frame();
    const lay = readHips(entityId);
    // The tick takes the place; shown there, the frame's stage hands over after its bone write
    step();
    rig.shown = readGetUpStep(instance) + 1;
    frame();
    expect(ragdoll.phase).toBe('POOLED');
    // This frame is still the ragdoll's as shown (the stage ends at the next frame's write): its
    // skin frame where it lay, not the mount's place under the snapshot's bones
    expect(ragdoll.isPosing).toBe(true);
    expect(instance.presentation!.values[PRESENTATION.RAGDOLL]).toBe(1);
    const handOver = readHips(entityId);
    expect(handOver.position.distanceTo(lay.position)).toBeLessThan(1e-4);
    expect(ragdoll.character).toBeNull();
    expect(ragdoll.numbers[RAGDOLL_NUMBER.WEIGHT]).toBe(0);
    expect(readFact(instance, 'ragdoll')).toBe(false);
    expect(readFact(instance, 'ragdollGetUp')).toBe(side);
    // On a capsule placed for the get-up the drift is the yaw's difference, nil but for rounding
    expect(Math.abs(instance.graph!.drift[DRIFT.YAW])).toBeLessThan(1e-6);
    expect(instance.graph!.drift[DRIFT.TILT_WEIGHT]).toBe(1);
    // The next frame is the graph's: into the get-up from the ragdoll's pose, the pelvis where it lay
    frame();
    expect(getAnimState(entityId, 'base', world)).toBe(
      side === 'FRONT' ? 'getUpFront' : 'getUpBack'
    );
    expect(instance.presentation!.values[PRESENTATION.RAGDOLL]).toBe(0);
    expect(ragdoll.isPosing).toBe(false);
    const hips = readHips(entityId);
    expect(hips.position.distanceTo(lay.position)).toBeLessThan(1e-3);
    expect((hips.rotation.angleTo(lay.rotation) * 180) / Math.PI).toBeLessThan(0.5);
    // And the get-up plays on to its end, the capsule getting up meanwhile
    for (let i = 0; i < 90; i++) {
      step();
      rig.shown = rig.stepsRun - 1;
      frame();
    }
    expect(getAnimState(entityId, 'base', world)).toBe('stand');
    expect(dc.controller.state.locomotionState).not.toBe('GET_UP');
    deleteRagdoll(entityId, world);
  });

  test("getUp false: the Facts at NONE at the stop, the stage's blend back, the graph standing", async () => {
    const { entityId, instance } = await rig.makeCharacterAsync('noGetUp', 10, -10, 0, GRAPH);
    steps(30);
    frame();
    expect(await startRagdollAsync(entityId, { mode: 'VISUAL', world })).toBe(true);
    frame();
    expect(stopRagdoll(entityId, { getUp: false, world })).toBe(true);
    const ragdoll = instance.ragdoll!;
    expect(ragdoll.phase).toBe('POOLED');
    expect(readFact(instance, 'ragdoll')).toBe(false);
    expect(readFact(instance, 'ragdollGetUp')).toBe('NONE');
    frame();
    expect(getAnimState(entityId, 'base', world)).toBe('stand');
    expect(ragdoll.isPosing).toBe(true);
    expect(ragdoll.numbers[RAGDOLL_NUMBER.WEIGHT]).toBeLessThan(1);
    for (let i = 0; i < 20; i++) frame();
    expect(ragdoll.isPosing).toBe(false);
    deleteRagdoll(entityId, world);
  });

  test('the Facts through a waiting start, a stop before it, a start and a delete', async () => {
    const { entityId, instance } = await rig.makeCharacterAsync('facts', 10, 10, 0, GRAPH);
    deleteRagdoll(entityId, world);
    steps(30);
    frame();
    const started = startRagdollAsync(entityId, { mode: 'VISUAL', plan: rig.plan, world });
    expect(readFact(instance, 'ragdoll')).toBe(true);
    for (let i = 0; i < 20 && !instance.ragdoll?.pendingStart; i++) await Promise.resolve();
    expect(stopRagdoll(entityId, { world })).toBe(true);
    expect(await started).toBe(false);
    expect(readFact(instance, 'ragdoll')).toBe(false);
    expect(await startRagdollAsync(entityId, { mode: 'VISUAL', plan: rig.plan, world })).toBe(true);
    expect(readFact(instance, 'ragdoll')).toBe(true);
    deleteRagdoll(entityId, world);
    expect(readFact(instance, 'ragdoll')).toBe(false);
    expect(readFact(instance, 'ragdollGetUp')).toBe('NONE');
    expect(fns.lwarn).not.toHaveBeenCalled();
  });
});

describe('the get-up at rest', () => {
  /** A visit: a SIMULATED ragdoll pushed over at a step, getting up at rest; `framesAt(i)` frames
   * after step i (their lengths uneven with it). The capsule's and the pelvis body's path step by
   * step, the stop's step, and the graph's AnimState and the stage at the end */
  const visitAsync = async (id: string, framesAt: (i: number) => number) => {
    await rig.resetWorldAsync();
    const { entityId, instance } = await rig.makeCharacterAsync(id, 0, 0, 0.3, GRAPH);
    await createRagdollAsync(entityId, { mode: 'SIMULATED', plan: rig.plan, world });
    steps(30);
    frame();
    const startStep = rig.stepsRun;
    let started: Promise<boolean> | null = null;
    step(() => {
      started = startRagdollAsync(entityId, {
        mode: 'SIMULATED',
        from: 'REFERENCE',
        impulse: { value: { x: 30, y: 0, z: -20 }, segment: 'CHEST' },
        getUp: 'AT_REST',
        world,
      });
    });
    expect(await started!).toBe(true);
    const pelvisId = getRagdollBodies(entityId, world)![0].entityId;
    const path: number[] = [];
    let stopStep = -1;
    for (let i = 0; i < 1200; i++) {
      step();
      rig.shown = rig.stepsRun - 1;
      const count = framesAt(i);
      for (let f = 0; f < count; f++) frame(1 / 60 / count);
      if (stopStep < 0 && instance.ragdoll!.phase !== 'ACTIVE') stopStep = rig.stepsRun - 1;
      const capsule = rig.bodyPosition(entityId);
      const pelvis = rig.bodyPosition(pelvisId);
      path.push(capsule.x, capsule.y, capsule.z, pelvis.x, pelvis.y, pelvis.z);
      if (stopStep >= 0 && rig.stepsRun - stopStep > 120) break;
    }
    return {
      startStep,
      stopStep,
      path,
      state: getAnimState(entityId, 'base', world),
      isPosing: instance.ragdoll!.isPosing,
    };
  };

  test('a SIMULATED ragdoll gets up at the same step on two visits, its path the same whatever the frames', async () => {
    const even = await visitAsync('rest0', () => 1);
    const uneven = await visitAsync('rest1', (i) => [0, 3, 1, 0, 2][i % 5]);
    expect(even.stopStep).toBeGreaterThan(0);
    // From 1.5 s after the start, and half a second still
    expect(even.stopStep - even.startStep).toBeGreaterThanOrEqual(90 + 30);
    expect(uneven.stopStep).toBe(even.stopStep);
    expect(uneven.path).toEqual(even.path);
    for (const visit of [even, uneven]) {
      expect(['getUpFront', 'getUpBack', 'stand']).toContain(visit.state);
      expect(visit.isPosing).toBe(false);
    }
  });
});
