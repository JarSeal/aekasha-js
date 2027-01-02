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

import { createPhysicsEntity } from '../../physics/PhysicsEntity';
import { registerClipNotifies } from '../AnimationNotifies';
import type { AnimationData } from '../AnimationTypes';
import { defineAnimGraph, getAnimState } from '../graph/AnimGraphApi';
import type { AnimGraphDef } from '../graph/AnimGraphTypes';
import {
  createRagdollAsync,
  getRagdollBodies,
  getRagdollState,
  startRagdollAsync,
  stopRagdoll,
} from './RagdollApi';
import { startRagdollDeathAsync } from './RagdollDeath';
import { createHandOffRig, HAND_OFF_IMPORT_ID, HAND_OFF_PLAIN_GRAPH } from './RagdollHandOffRig';
import { RAGDOLL_TEST_CLIPS } from './RagdollTestFigure';
import { RAGDOLL_NUMBER, type StartRagdollDeathOptions } from './RagdollTypes';

// p406 Phase 5 section 2 (T4-T7): a death. The graph's death clip to its notify, counted in steps
// from the call's: the capsule HELD at the call's step, DETACHED at the notify's, where a SIMULATED
// ragdoll starts from the clip (moving as the clip moved); a VISUAL one at the notify told, or a
// little later without it. The dead ragdoll's rest (FREEZE, SLEEP), the graph not run under it, and
// the revive. On `RagdollHandOffRig.ts` (real Rapier, MAIN_THREAD).

/** The death clip's notify: where the knees give */
const NOTIFY_TIME = 0.5;
/** The steps to it at 60 Hz */
const NOTIFY_STEPS = 30;
/** The VISUAL fallback's steps after the notify's (0.1 s) */
const FALLBACK_STEPS = 6;
const rig = createHandOffRig(stepping);
const { world, step, steps } = rig;

/** The death tests' graph: the ragdoll's way in and out (the tumble tests'), and a death AnimState
 * on `dead` (the clip to its end, duration 0 so the clip's time is the frames'), which the Fact
 * `deathBlocked` keeps out */
const GRAPH = defineAnimGraph({
  drift: { maxYaw: 180 },
  facts: {
    ragdoll: { type: 'BOOL' },
    ragdollGetUp: { type: 'ENUM', names: ['NONE', 'FRONT', 'BACK'] },
    dead: { type: 'BOOL' },
    deathBlocked: { type: 'BOOL' },
  },
  layers: [
    {
      name: 'base',
      entry: 'stand',
      states: [
        { name: 'stand', motion: { slot: 'stand' } },
        { name: 'death', motion: { slot: 'death' }, loop: 'ONCE' },
        { name: 'ragdoll', motion: { slot: 'stand' }, yaw: 'HOLD' },
        { name: 'getUpFront', motion: { slot: 'getUpFront' }, loop: 'ONCE', tilt: 'UPRIGHT' },
        { name: 'getUpBack', motion: { slot: 'getUpBack' }, loop: 'ONCE', tilt: 'UPRIGHT' },
      ],
      transitions: [
        { from: '*', to: 'ragdoll', when: 'ragdoll', priority: 3, duration: 0 },
        {
          from: '*',
          to: 'death',
          when: 'dead && !ragdoll && !deathBlocked',
          priority: 2,
          duration: 0,
        },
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

beforeAll(async () => {
  await rig.setupAsync();
  registerClipNotifies({ importId: HAND_OFF_IMPORT_ID, name: RAGDOLL_TEST_CLIPS.death }, [
    { name: 'ragdoll', time: NOTIFY_TIME },
  ]);
});

afterAll(() => rig.teardown());

beforeEach(async () => {
  fns.lwarn.mockClear();
  rig.shown = null;
  stepping.index = -1;
  await rig.resetWorldAsync();
});

/** A step and a frame, the shown clock at that step */
const stepAndFrame = () => {
  step();
  rig.shown = rig.stepsRun;
  rig.frame();
};

/** A Fact's value on an instance's graph (an enum's by its name) */
const readFact = (instance: AnimationData, name: string) => {
  const graph = instance.graph!;
  const slot = graph.graph.valueSlots.get(name)!;
  const names = graph.graph.enumNames[slot];
  return names ? names[graph.values[slot]] : graph.values[slot] === 1;
};

/** A Fact written straight into an instance's graph */
const writeFact = (instance: AnimationData, name: string, value: number) => {
  const graph = instance.graph!;
  graph.values[graph.graph.valueSlots.get(name)!] = value;
};

/** A character on the death graph, standing still for half a second, its ragdoll `mode`'s */
const makeDyingAsync = async (
  id: string,
  mode: 'VISUAL' | 'SIMULATED',
  graph: AnimGraphDef = GRAPH
) => {
  const made = await rig.makeCharacterAsync(id, 0, 0, 0.3, graph);
  if (mode === 'SIMULATED') {
    await createRagdollAsync(made.entityId, { mode, plan: rig.plan, world });
  }
  steps(30);
  rig.frame();
  return made;
};

/** A death called inside a step (the rig's step n), its promise */
const dieAtStep = (entityId: number, opts: StartRagdollDeathOptions = {}) => {
  let dead: Promise<boolean> | null = null;
  step(() => {
    dead = startRagdollDeathAsync(entityId, { world, ...opts });
  });
  return dead!;
};

/** The ragdoll's bodies' positions and rotations, flat */
const readBodies = (entityId: number) =>
  getRagdollBodies(entityId, world)!.flatMap((body) => {
    const rb = world.getRigidBody(body.entityId)!;
    const t = rb.translation();
    const r = rb.rotation();
    return [t.x, t.y, t.z, r.x, r.y, r.z, r.w];
  });

describe("a death's timeline", () => {
  test('SIMULATED: HELD at the call, DETACHED and started from the clip at the notify step', async () => {
    const { entityId, instance, dc } = await makeDyingAsync('dieSim', 'SIMULATED');
    const n = rig.stepsRun;
    const dead = dieAtStep(entityId);
    expect(dc.character.controlMode).toBe('HELD');
    expect(readFact(instance, 'dead')).toBe(true);
    expect(getRagdollState(entityId, world)!.isDead).toBe(true);
    let resolved: boolean | null = null;
    void dead.then((value) => (resolved = value));
    for (let s = n + 1; s < n + NOTIFY_STEPS; s++) {
      stepAndFrame();
      expect(instance.ragdoll!.phase).toBe('POOLED');
      expect(dc.character.controlMode).toBe('HELD');
    }
    expect(getAnimState(entityId, 'base', world)).toBe('death');
    step();
    expect(rig.stepsRun - 1).toBe(n + NOTIFY_STEPS);
    expect(dc.character.controlMode).toBe('DETACHED');
    expect(instance.ragdoll!.phase).toBe('ACTIVE');
    expect(await dead).toBe(true);
    expect(resolved).toBe(true);
    // Dead at once: the ragdoll holds the character, its rest SLEEP (no freeze asked for)
    expect(instance.ragdoll!.character).toBe(dc.character);
    expect(instance.ragdoll!.atRest).toBeNull();
    expect(getRagdollState(entityId, world)).toMatchObject({ isDead: true, isFrozen: false });
  });

  test("a clip start's velocities are the clip's motion (T5): every body turning with the hips", async () => {
    const { entityId, instance } = await makeDyingAsync('clipVelocity', 'SIMULATED');
    step(() => {
      void startRagdollAsync(entityId, {
        mode: 'SIMULATED',
        from: { clip: RAGDOLL_TEST_CLIPS.death, time: NOTIFY_TIME },
        blendTime: 0,
        handOff: false,
        world,
      });
      // Read at the start, before the step: the clip turns the whole figure about its hips at
      // 90°/s (the capsule still: no root velocity)
      const bodies = getRagdollBodies(entityId, world)!.map((b) => world.getRigidBody(b.entityId)!);
      const w = bodies.map((rb) => new THREE.Vector3().copy(rb.angvel()));
      const v = bodies.map((rb) => new THREE.Vector3().copy(rb.linvel()));
      const p = bodies.map((rb) => new THREE.Vector3().copy(rb.translation()));
      for (const omega of w) {
        expect(omega.length()).toBeCloseTo(Math.PI / 2, 3);
        expect(omega.distanceTo(w[0])).toBeLessThan(1e-3);
      }
      // Rigid: each body's velocity the pelvis' plus the turn about it, within the secant's error
      // (a point's move over the step is its chord, half a step's turn off its tangent: r ω² dt / 2,
      // 2 cm a second at a metre from the pelvis)
      for (let b = 1; b < bodies.length; b++) {
        const expected = v[0].clone().add(w[0].clone().cross(p[b].clone().sub(p[0])));
        const r = p[b].distanceTo(p[0]);
        expect(v[b].distanceTo(expected)).toBeLessThan(0.025 * r + 1e-3);
      }
    });
    expect(instance.ragdoll!.phase).toBe('ACTIVE');
  });

  test('SIMULATED: the same steps and bodies on two visits whatever the frames', async () => {
    const visitAsync = async (id: string, framesAt: (i: number) => number) => {
      await rig.resetWorldAsync();
      const { entityId, instance } = await makeDyingAsync(id, 'SIMULATED');
      const n = rig.stepsRun;
      void dieAtStep(entityId, { impulse: { value: { x: 0, y: 0, z: -20 }, segment: 'CHEST' } });
      let startStep = -1;
      for (let i = 0; i < 90; i++) {
        step();
        rig.shown = rig.stepsRun - 1;
        const count = framesAt(i);
        for (let f = 0; f < count; f++) rig.frame(1 / 60 / count);
        if (startStep < 0 && instance.ragdoll!.phase === 'ACTIVE') startStep = rig.stepsRun - 1 - n;
      }
      return { startStep, bodies: readBodies(entityId) };
    };
    const even = await visitAsync('dieTwice0', () => 1);
    const uneven = await visitAsync('dieTwice1', (i) => [0, 3, 1, 0, 2][i % 5]);
    expect(even.startStep).toBe(NOTIFY_STEPS);
    expect(uneven.startStep).toBe(even.startStep);
    expect(uneven.bodies).toEqual(even.bodies);
  });

  test('VISUAL: started in the frame the notify is told, DETACHED at its step', async () => {
    const { entityId, instance, dc } = await makeDyingAsync('dieVisual', 'VISUAL');
    const n = rig.stepsRun;
    const dead = dieAtStep(entityId);
    let startFrame = -1;
    let detachStep = -1;
    for (let i = 0; i < NOTIFY_STEPS + FALLBACK_STEPS - 1 && startFrame < 0; i++) {
      step();
      if (detachStep < 0 && dc.character.controlMode === 'DETACHED') detachStep = rig.stepsRun - 1;
      rig.shown = rig.stepsRun;
      expect(instance.ragdoll!.phase).toBe('POOLED');
      rig.frame();
      if (instance.ragdoll!.phase === 'ACTIVE') startFrame = i;
    }
    expect(detachStep).toBe(n + NOTIFY_STEPS);
    // The clip entered at the frame after the call at its time 0 (its rows run after the advance),
    // then 1/60 s a frame: its notify passed in the 31st or 32nd frame (30 sums of 1/60 fall just
    // short of 0.5), before the fallback's step
    expect(startFrame).toBeGreaterThanOrEqual(NOTIFY_STEPS);
    expect(startFrame).toBeLessThanOrEqual(NOTIFY_STEPS + 1);
    expect(await dead).toBe(true);
    // From the shown pose at weight 1 from the next frame (no blend: the bodies are where the pose
    // was; the start was after this frame's pose)
    expect(instance.ragdoll!.numbers[RAGDOLL_NUMBER.TARGET]).toBe(1);
    rig.frame();
    expect(instance.ragdoll!.numbers[RAGDOLL_NUMBER.WEIGHT]).toBe(1);
    expect(instance.ragdoll!.character).toBe(dc.character);
    // FREEZE by default
    expect(instance.ragdoll!.atRest?.isFreeze).toBe(true);
  });

  test('VISUAL: without the notify (the clip never played), started a little after its step', async () => {
    const { entityId, instance } = await makeDyingAsync('dieUnseen', 'VISUAL');
    writeFact(instance, 'deathBlocked', 1);
    const n = rig.stepsRun;
    const dead = dieAtStep(entityId);
    while (rig.stepsRun < n + NOTIFY_STEPS + FALLBACK_STEPS) {
      stepAndFrame();
      expect(instance.ragdoll!.phase).toBe('POOLED');
    }
    expect(getAnimState(entityId, 'base', world)).toBe('stand');
    step();
    expect(instance.ragdoll!.phase).toBe('ACTIVE');
    expect(await dead).toBe(true);
  });

  test('straight away: no death slot on the graph, warned; started at the call', async () => {
    const { entityId, instance, dc } = await makeDyingAsync(
      'dieNow',
      'VISUAL',
      HAND_OFF_PLAIN_GRAPH
    );
    const dead = startRagdollDeathAsync(entityId, { world });
    expect(fns.lwarn).toHaveBeenCalledWith(expect.stringMatching(/no slot "death"/));
    expect(instance.ragdoll!.phase).toBe('ACTIVE');
    expect(dc.character.controlMode).toBe('DETACHED');
    expect(await dead).toBe(true);
    // A second call while dead: the first's
    expect(await startRagdollDeathAsync(entityId, { world })).toBe(true);
  });

  test('on a ragdoll already going (a tumble’s, handOff false): dead at once', async () => {
    const { entityId, instance, dc } = await makeDyingAsync('dieGoing', 'VISUAL');
    await startRagdollAsync(entityId, { mode: 'VISUAL', handOff: false, world });
    expect(dc.character.controlMode).toBe('CONTROLLED');
    expect(await startRagdollDeathAsync(entityId, { world })).toBe(true);
    expect(dc.character.controlMode).toBe('DETACHED');
    expect(instance.ragdoll!.character).toBe(dc.character);
    expect(instance.ragdoll!.atRest?.isFreeze).toBe(true);
    expect(getRagdollState(entityId, world)!.isDead).toBe(true);
  });

  test('refused: no mode without a pool, a SIMULATED death outside a step', async () => {
    const made = await rig.makeCharacterAsync('dieRefused', 0, 0, 0, GRAPH);
    // Its VISUAL pool: a SIMULATED death from frame code
    expect(await startRagdollDeathAsync(made.entityId, { mode: 'SIMULATED', world })).toBe(false);
    expect(fns.lwarn).toHaveBeenCalledWith(expect.stringMatching(/APP_PHYSICS_STEP/));
    expect(made.instance.ragdollDeath ?? null).toBeNull();
    expect(readFact(made.instance, 'dead')).toBe(false);
  });
});

describe("the dead ragdoll's rest", () => {
  /** A death at a step, then steps (and a frame each) until it's frozen: its freeze's step after
   * the call's, the bodies at it */
  const freezeAsync = async (id: string, opts: StartRagdollDeathOptions) => {
    await rig.resetWorldAsync();
    const made = await makeDyingAsync(id, opts.mode ?? 'VISUAL');
    const n = rig.stepsRun;
    void dieAtStep(made.entityId, opts);
    let freezeStep = -1;
    for (let i = 0; i < 1500 && freezeStep < 0; i++) {
      stepAndFrame();
      if (made.instance.ragdoll!.phase === 'FROZEN') freezeStep = rig.stepsRun - 1 - n;
    }
    return { ...made, freezeStep, bodies: readBodies(made.entityId) };
  };

  test('FREEZE: at rest the bodies disabled, posed once, then the instance skipped', async () => {
    const { entityId, instance, freezeStep } = await freezeAsync('freeze', {
      impulse: { value: { x: 0, y: 0, z: -20 }, segment: 'CHEST' },
    });
    expect(freezeStep).toBeGreaterThan(NOTIFY_STEPS + 90);
    const ragdoll = instance.ragdoll!;
    for (const body of ragdoll.bodies) {
      expect(world.getRigidBody(body.entityId)!.isEnabledSync()).toBe(false);
    }
    // The frame after the freeze posed it (the step's frame above) and held it
    expect(ragdoll.isFrozenPosed).toBe(true);
    expect(getRagdollState(entityId, world)).toMatchObject({
      isActive: false,
      isFrozen: true,
      isDead: true,
    });
    const version = instance.matricesVersion;
    const matrices = Float32Array.from(instance.worldMatrices);
    const skin = instance.skinFrame.matrixWorld.clone();
    for (let i = 0; i < 10; i++) stepAndFrame();
    expect(instance.matricesVersion).toBe(version);
    expect(Float32Array.from(instance.worldMatrices)).toEqual(matrices);
    expect(instance.skinFrame.matrixWorld.equals(skin)).toBe(true);
  });

  test('FREEZE on a SIMULATED ragdoll: the same step and bodies on two visits', async () => {
    const opts = { mode: 'SIMULATED', rest: 'FREEZE' } as const;
    const first = await freezeAsync('freezeSim0', opts);
    const second = await freezeAsync('freezeSim1', opts);
    expect(first.freezeStep).toBeGreaterThan(0);
    expect(second.freezeStep).toBe(first.freezeStep);
    expect(second.bodies).toEqual(first.bodies);
  });

  test('SLEEP: the graph not run at weight 1; the bodies asleep, woken by a box', async () => {
    const { entityId, instance } = await makeDyingAsync('sleep', 'SIMULATED');
    void dieAtStep(entityId);
    for (let i = 0; i < NOTIFY_STEPS + 2; i++) stepAndFrame();
    expect(instance.ragdoll!.numbers[RAGDOLL_NUMBER.WEIGHT]).toBe(1);
    expect(getAnimState(entityId, 'base', world)).toBe('ragdoll');
    // A Fact that would take the graph out of its ragdoll AnimState: not read while it's dead
    writeFact(instance, 'ragdoll', 0);
    stepAndFrame();
    expect(getAnimState(entityId, 'base', world)).toBe('ragdoll');
    writeFact(instance, 'ragdoll', 1);
    const count = instance.ragdoll!.bodies.length;
    let asleep = false;
    for (let i = 0; i < 1500 && !asleep; i++) {
      stepAndFrame();
      asleep = getRagdollState(entityId, world)!.sleeping === count;
    }
    expect(asleep).toBe(true);
    expect(instance.ragdoll!.phase).toBe('ACTIVE');
    const pelvis = rig.bodyPosition(getRagdollBodies(entityId, world)![0].entityId);
    await createPhysicsEntity(
      {
        colliders: { type: 'BOX', hx: 0.2, hy: 0.2, hz: 0.2, density: 200 },
        body: { rigidType: 'DYNAMIC', translation: { x: pelvis.x, y: pelvis.y + 1, z: pelvis.z } },
      },
      { world }
    );
    let woken = false;
    for (let i = 0; i < 60 && !woken; i++) {
      stepAndFrame();
      woken = getRagdollState(entityId, world)!.sleeping! < count;
    }
    expect(woken).toBe(true);
  });
});

describe('the revive', () => {
  /** A frozen VISUAL corpse on its back (the clip's fall, pushed back) */
  const makeCorpseAsync = async (id: string) => {
    const made = await makeDyingAsync(id, 'VISUAL');
    void dieAtStep(made.entityId, { impulse: { value: { x: 0, y: 0, z: -10 }, segment: 'CHEST' } });
    for (let i = 0; i < 1500 && made.instance.ragdoll!.phase !== 'FROZEN'; i++) stepAndFrame();
    stepAndFrame();
    expect(made.instance.ragdoll!.isFrozenPosed).toBe(true);
    return made;
  };

  test('a frozen corpse gets up at the ragdoll: placed, handed over once shown, no longer dead', async () => {
    const { entityId, instance, dc } = await makeCorpseAsync('reviveRagdoll');
    expect(stopRagdoll(entityId, { world })).toBe(true);
    expect(readFact(instance, 'dead')).toBe(false);
    expect(getRagdollState(entityId, world)).toMatchObject({ isDead: false, isFrozen: false });
    expect(dc.character.controlMode).toBe('CONTROLLED');
    expect(dc.character.controlPlace).toBeDefined();
    expect(instance.ragdoll!.phase).toBe('HANDING_BACK');
    for (let i = 0; i < 10 && instance.ragdoll!.phase === 'HANDING_BACK'; i++) stepAndFrame();
    expect(instance.ragdoll!.phase).toBe('POOLED');
    stepAndFrame();
    expect(['getUpFront', 'getUpBack']).toContain(getAnimState(entityId, 'base', world));
    expect(readFact(instance, 'ragdoll')).toBe(false);
  });

  test('a frozen corpse gets up at the capsule: handed over at once, the capsule where it is', async () => {
    const { entityId, instance, dc } = await makeCorpseAsync('reviveCapsule');
    const capsule = rig.bodyPosition(entityId);
    expect(stopRagdoll(entityId, { getUp: { at: 'CAPSULE' }, world })).toBe(true);
    expect(dc.character.controlMode).toBe('CONTROLLED');
    expect(dc.character.controlPlace).toBeUndefined();
    rig.frame();
    expect(instance.ragdoll!.phase).toBe('POOLED');
    rig.frame();
    expect(['getUpFront', 'getUpBack']).toContain(getAnimState(entityId, 'base', world));
    expect(rig.bodyPosition(entityId).distanceTo(capsule)).toBe(0);
  });

  test('a stop while the clip plays cancels the death: given back where it stands, never started', async () => {
    const { entityId, instance, dc } = await makeDyingAsync('cancel', 'VISUAL');
    const dead = dieAtStep(entityId);
    for (let i = 0; i < 10; i++) stepAndFrame();
    expect(getAnimState(entityId, 'base', world)).toBe('death');
    expect(stopRagdoll(entityId, { world })).toBe(true);
    expect(await dead).toBe(false);
    expect(dc.character.controlMode).toBe('CONTROLLED');
    expect(readFact(instance, 'dead')).toBe(false);
    expect(instance.ragdollDeath ?? null).toBeNull();
    for (let i = 0; i < NOTIFY_STEPS + FALLBACK_STEPS; i++) stepAndFrame();
    expect(instance.ragdoll!.phase).toBe('POOLED');
  });
});
