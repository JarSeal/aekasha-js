import { describe, expect, test, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../character/controllers/dynamic/DynamicCharacterData';
import { DEFAULT_GRIP_DECELERATION } from '../../graph/CharacterFacts';
import { createBodyInput } from './_dbg__BodyControls';
import {
  BODY_START_YAW,
  type BodyConfig,
  type BodyInput,
  createBodyMotion,
  DEFAULT_BODY_CONFIG,
  getJumpSpeed,
} from './_dbg__BodyMotion';

vi.mock(import('../../../../kernel/config/Config'), async (importOriginal) => ({
  ...(await importOriginal()),
  getConfig: () => ({ physics: { gravity: { x: 0, y: -10, z: 0 } } }),
}));

const FRAME = 1 / 60;

const create = (config: Partial<BodyConfig> = {}) => {
  const motion = createBodyMotion('hero', { ...DEFAULT_BODY_CONFIG, ...config });
  const input: BodyInput = createBodyInput();
  return {
    ...motion,
    input,
    run: (seconds: number, changes: Partial<BodyInput> = {}) => {
      Object.assign(input, changes);
      for (let i = 0; i < Math.round(seconds / FRAME); i++) motion.update(FRAME, input);
    },
    events: () =>
      motion.state.events.items
        .filter(({ type }) => type === 'TAKE_OFF' || type === 'LAND')
        .map(({ type, verticalSpeed }) => [type, Math.round(verticalSpeed * 10) / 10]),
  };
};

test("its defaults are the controller's", () => {
  for (const [key, value] of Object.entries(DEFAULT_BODY_CONFIG)) {
    expect([key, DEFAULT_CONFIG[key as keyof BodyConfig]]).toEqual([key, value]);
  }
});

describe('the move', () => {
  test('starts at the front, walks ahead at its speed and stops in the distance the Facts give', () => {
    const { run, state, place } = create();
    expect([place.x, place.y, place.z]).toEqual([0, 0.8, 0]);
    run(1, { speed: 1.4, z: 1 });
    expect(state.locomotionState).toBe('WALK');
    expect(state.velocity.z).toBeCloseTo(1.4);
    expect(state.velocity.x).toBeCloseTo(0);
    const from = place.z;
    run(1, { z: 0 });
    expect(state.locomotionState).toBe('IDLE');
    expect(place.z - from).toBeCloseTo(1.4 ** 2 / (2 * DEFAULT_GRIP_DECELERATION), 1);
  });

  test('runs and crouches by its multipliers; a speed past its top is reached', () => {
    const { run, state, character } = create();
    run(1, { speed: 2, z: 1, isRunning: true });
    expect([state.locomotionState, state.velocity.length]).toEqual(['RUN', 3]);
    run(1, { isCrouching: true });
    expect(state.velocity.length).toBeCloseTo(1.8);
    expect([state.locomotionState, state.crouchBlend]).toEqual(['CROUCH_WALK', 1]);
    // Half its time: still crouched
    run(0.1, { isCrouching: false });
    expect(state.isCrouching).toBe(true);
    expect(state.crouchBlend).toBeCloseTo(0.6);
    run(0.2, {});
    expect([state.isCrouching, state.crouchBlend]).toEqual([false, 0]);
    run(1, { speed: 8.25, isRunning: false });
    expect(state.velocity.length).toBeCloseTo(8.25);
    expect(character.controller!.config!.values.maxVelocity).toBe(8.25);
  });

  test('strafes to its left; turning, its move goes round with it', () => {
    const { run, state, place } = create();
    run(1, { speed: 1, x: 1 });
    // Its left facing +z
    expect(place.x).toBeGreaterThan(0.9);
    expect(place.z).toBeCloseTo(0);
    run(1, { x: 0, z: 1, turnRate: Math.PI / 2 });
    expect(state.charRotation - BODY_START_YAW).toBeCloseTo(Math.PI / 2);
    expect(state.yawRate).toBeCloseTo(Math.PI / 2, 2);
    expect(state.velocity.x).toBeCloseTo(1);
  });

  test('a body that faces its move turns at its own speed, the short way', () => {
    const { run, state } = create({ rotateSpeed: 4 });
    run(0.25, { speed: 1, x: -1, isLocal: false, turnsToMove: true });
    expect(state.charRotation - BODY_START_YAW).toBeCloseTo(-1);
    run(1);
    // Along -x
    expect(Math.cos(state.charRotation)).toBeCloseTo(-1);
    expect(state.velocity.x).toBeCloseTo(-1);
  });

  test('covers the same ground at any frame rate', () => {
    const [a, b] = [create(), create()];
    const input = { ...createBodyInput(), speed: 3, z: 1 };
    for (let i = 0; i < 10; i++) a.update(0.1, input);
    for (let i = 0; i < 144; i++) b.update(1 / 144, input);
    expect(a.place.z).toBeCloseTo(b.place.z, 2);
    a.update(0, input);
    expect(a.state.velocity.z).toBeCloseTo(3);
  });
});

describe('the jump and the drop', () => {
  test('a jump takes off at its speed, falls and lands as fast', () => {
    const { run, state, place, jump, events } = create();
    const speed = getJumpSpeed(DEFAULT_BODY_CONFIG);
    expect(speed).toBeCloseTo(5.03, 2);
    jump();
    run(0.1);
    expect([state.isGrounded, state.locomotionState]).toEqual([false, 'JUMP']);
    expect(place.y).toBeGreaterThan(1.2);
    run(0.6);
    expect(state.locomotionState).toBe('FALL');
    run(0.5);
    expect([state.isGrounded, state.locomotionState, place.y]).toEqual([true, 'IDLE', 0.8]);
    const [off, land] = events();
    expect(off).toEqual(['TAKE_OFF', 5]);
    expect(land[0]).toBe('LAND');
    expect(Math.abs((land[1] as number) + speed)).toBeLessThan(0.25);
  });

  test('crouched it does not jump; its wish is not kept', () => {
    const { run, events, jump } = create();
    run(0.5, { isCrouching: true });
    jump();
    run(1);
    run(1, { isCrouching: false });
    expect(events()).toEqual([]);
  });

  test('a drop falls from its height, the floor under it seen when the ray reaches it', () => {
    const { run, state, character, drop, events } = create();
    const { floorRay } = character.controller!.probes!;
    drop(5);
    expect([floorRay.isHit, floorRay.distance]).toEqual([false, 5.8]);
    run(0.15);
    expect(state.locomotionState).toBe('FALL');
    run(0.8);
    expect(floorRay.isHit).toBe(true);
    run(0.3);
    expect(state.isGrounded).toBe(true);
    expect(events()[0][1]).toBeCloseTo(-10, 0);
  });
});

describe('a start on its way', () => {
  const START = {
    ...{ forward: 2, left: 0.5, crouchBlend: 0, isRunning: false },
    ...{ isInAir: false, gap: 0, fallSpeed: 0 },
  };

  test('goes at once as it went, against its facing, with no event of it', () => {
    const { state, start, run } = create();
    start(START);
    // Facing +z, its left +x
    expect(state.velocity.z).toBeCloseTo(2);
    expect(state.velocity.x).toBeCloseTo(0.5);
    expect([state.locomotionState, state.events.written]).toEqual(['WALK', 0]);
    run(1);
    expect(state.locomotionState).toBe('IDLE');
  });

  test('crouched, and falling onto the floor', () => {
    const { state, place, start, run, events } = create();
    start({ ...START, crouchBlend: 1 });
    expect([state.isCrouching, state.locomotionState]).toEqual([true, 'CROUCH_WALK']);
    start({ ...START, isInAir: true, gap: 1, fallSpeed: 3 });
    expect([place.y, state.locomotionState]).toEqual([1.8, 'FALL']);
    run(1);
    expect(state.isGrounded).toBe(true);
    expect(events()).toEqual([['LAND', expect.closeTo(-5.5, 0)]]);
  });
});
