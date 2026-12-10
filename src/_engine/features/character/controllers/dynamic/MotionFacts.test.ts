import { describe, expect, it, vi } from 'vitest';
import { clearIntentSubStep, createIntent } from '../../CharacterIntent';
import { getCharacterStepEvent } from '../../CharacterStepEvents';
import type { CharacterStepEvents } from '../../CharacterTypes';
import type { DynamicCharacterContext } from './DynamicCharacterData';
import { createDynamicCharacterData } from './DynamicCharacterData';
import { pushPendingLandEvent } from './Floor';
import { tryJump } from './Jump';
import { updateLocomotionState, updateYawRate } from './Locomotion';

// p384 G1: the motion facts the tick writes for a reader at render time, part by part (the whole
// tick on real Rapier: MotionFactsRapier.test.ts)

const DT = 1 / 60;
const STEP_MS = 1000 * DT;

/** A character standing on walkable ground (the parts these tests run read). */
const createContext = () => {
  const data = createDynamicCharacterData(undefined);
  data.state.isGrounded = true;
  return {
    ...data,
    character: { id: 'factsChar', entityId: -1 },
    mass: 1,
    vels: new Float64Array(6),
    body: { setLinvel: vi.fn() },
  } as unknown as DynamicCharacterContext;
};

/** The ring's events still in it, oldest first. */
const readEvents = (events: CharacterStepEvents) => {
  const read = [];
  for (let seq = 0; seq < events.written; seq++) {
    const event = getCharacterStepEvent(events, seq);
    if (event) read.push({ ...event });
  }
  return read;
};

describe("the intent's copy (lastIntent)", () => {
  it('keeps the step as read, then clears the per-step fields', () => {
    const intent = createIntent();
    Object.assign(intent, { moveX: 1, moveZ: -1, moveForward: 0.5, turn: -1, jump: true });
    Object.assign(intent, { run: true, crouch: true, faceYaw: 1 });
    const last = createDynamicCharacterData(undefined).state.lastIntent;
    clearIntentSubStep(intent, last);
    // Raw: the summed move isn't clamped
    expect(last).toEqual({
      moveX: 1,
      moveZ: -1,
      moveForward: 0.5,
      turn: -1,
      run: true,
      crouch: true,
    });
    expect(intent).toEqual({ ...createIntent(), run: true, crouch: true, faceYaw: 1 });
  });

  it('is optional: without one the clear is as before', () => {
    const intent = createIntent();
    intent.moveX = 1;
    clearIntentSubStep(intent);
    expect(intent.moveX).toBe(0);
  });
});

describe('the step events', () => {
  it('TAKE_OFF: at the jump, with the vertical speed it set', () => {
    const c = createContext();
    tryJump(c, true, true, 7, STEP_MS);
    expect(readEvents(c.state.events)).toEqual([
      { type: 'TAKE_OFF', step: 7, verticalSpeed: 5, state: 'IDLE' },
    ]);
    // No jump, no event
    tryJump(c, false, true, 8, STEP_MS);
    expect(c.state.events.written).toBe(1);
  });

  it('LAND: a recorded touch-down from JUMP or FALL, with its speed', () => {
    const c = createContext();
    const internal = c.internal as {
      -readonly [K in keyof typeof c.internal]: (typeof c.internal)[K];
    };
    c.state.locomotionState = 'FALL';
    internal.pendingLandEvent = true;
    internal.pendingLandSpeed = -6.5;
    pushPendingLandEvent(c, 50);
    // A jump's landing after its highest point, before the fall state
    c.state.locomotionState = 'JUMP';
    internal.pendingLandEvent = true;
    internal.pendingLandSpeed = -1;
    pushPendingLandEvent(c, 90);
    expect(readEvents(c.state.events)).toEqual([
      { type: 'LAND', step: 50, verticalSpeed: -6.5, state: 'FALL' },
      { type: 'LAND', step: 90, verticalSpeed: -1, state: 'JUMP' },
    ]);
    expect(internal.pendingLandEvent).toBe(false);
    // Nothing recorded: nothing pushed
    pushPendingLandEvent(c, 91);
    expect(c.state.events.written).toBe(2);
  });

  it('LAND: none while rising in a jump, nor from a grounded state', () => {
    const c = createContext();
    const internal = c.internal as {
      -readonly [K in keyof typeof c.internal]: (typeof c.internal)[K];
    };
    // An edge brushed on the way up
    c.state.locomotionState = 'JUMP';
    Object.assign(internal, { isJumping: true, jumpLeftGround: true });
    c.vels[1] = 2;
    internal.pendingLandEvent = true;
    pushPendingLandEvent(c, 25);
    // A step down shorter than the fall state delay, or a character made on the ground (its
    // sensor touches after the first step)
    for (const state of ['WALK', 'IDLE', 'TUMBLE'] as const) {
      c.state.locomotionState = state;
      internal.pendingLandEvent = true;
      pushPendingLandEvent(c, 30);
    }
    expect(c.state.events.written).toBe(0);
    expect(internal.pendingLandEvent).toBe(false);
  });

  it('STATE_ENTERED: each change with its step, also as locomotionStateStep', () => {
    const c = createContext();
    const state = c.state;
    updateLocomotionState(c, 3, STEP_MS, true);
    // Still IDLE: no change, no event
    expect(state.events.written).toBe(0);
    expect(state.locomotionStateStep).toBe(-1);
    state.hasMoveInput = true;
    updateLocomotionState(c, 4, STEP_MS, true);
    state.isRunning = true;
    updateLocomotionState(c, 9, STEP_MS, true);
    updateLocomotionState(c, 10, STEP_MS, true);
    expect(readEvents(state.events)).toEqual([
      { type: 'STATE_ENTERED', step: 4, verticalSpeed: 0, state: 'WALK' },
      { type: 'STATE_ENTERED', step: 9, verticalSpeed: 0, state: 'RUN' },
    ]);
    expect(state.locomotionState).toBe('RUN');
    expect(state.locomotionStateStep).toBe(9);
    expect(c.internal.locomotionStateStartStep).toBe(9);
  });
});

describe('yawRate', () => {
  it("follows a held turn's rate within a few tenths of a second, then decays to 0", () => {
    const c = createContext();
    // 5 rad/s, positive left: 0.1 s in it's about 63 % there
    for (let i = 0; i < 6; i++) updateYawRate(c, 5 * DT, DT);
    expect(c.state.yawRate).toBeGreaterThan(5 * 0.6);
    expect(c.state.yawRate).toBeLessThan(5 * 0.66);
    for (let i = 0; i < 54; i++) updateYawRate(c, 5 * DT, DT);
    expect(c.state.yawRate).toBeCloseTo(5, 3);
    // A right turn goes negative
    for (let i = 0; i < 60; i++) updateYawRate(c, -2 * DT, DT);
    expect(c.state.yawRate).toBeCloseTo(-2, 3);
    // No turn: back to exactly 0
    for (let i = 0; i < 180; i++) updateYawRate(c, 0, DT);
    expect(c.state.yawRate).toBe(0);
  });
});
