import { describe, expect, test, vi } from 'vitest';
import { ECSWorld } from '../../kernel/ecs/ECS';
import { physicsInterpolationSystem, readPhysicsPresentationAdvance } from './PhysicsInterpolation';
import { getPhysicsState } from './PhysicsState';

// The stepper's clock, in steps, and its epoch (a new world or a restore bumps it)
const sim = vi.hoisted(() => ({ clock: 0, epoch: 0 }));
vi.mock(import('./PhysicsStepping'), async (importOriginal) => ({
  ...(await importOriginal()),
  getPhysicsSimClock: () => sim.clock,
  getPhysicsSimClockEpoch: () => sim.epoch,
}));

const STEP = 1 / 60;

describe("physics' presentation clock (p380 D4)", () => {
  test('how far the shown poses advanced each frame, in seconds; 0 at a start, a reset or a step back', () => {
    // 'NONE' shows the stepped poses: the stepper's clock
    Object.assign(getPhysicsState(), {
      enabled: true,
      worldStepEnabled: true,
      interpolationMode: 'NONE',
      timestepRatio: STEP,
    });
    const world = new ECSWorld({ id: 'presentationClock', maxEntities: 4 });
    const out = new Float64Array(1);
    const frame = (clock: number) => {
      sim.clock = clock;
      physicsInterpolationSystem(world);
      expect(readPhysicsPresentationAdvance(world, out)).toBe(true);
      return out[0];
    };
    expect(frame(10)).toBe(0);
    expect(frame(11.5)).toBeCloseTo(1.5 * STEP, 9);
    expect(frame(11.5)).toBe(0);
    expect(frame(11)).toBe(0);
    expect(frame(13)).toBeCloseTo(2 * STEP, 9);
    sim.epoch++;
    expect(frame(0)).toBe(0);
    expect(frame(1)).toBeCloseTo(STEP, 9);

    // Not stepping: none, the frame's delta is used
    getPhysicsState().worldStepEnabled = false;
    expect(readPhysicsPresentationAdvance(world, out)).toBe(false);
    getPhysicsState().worldStepEnabled = true;
    getPhysicsState().enabled = false;
    expect(readPhysicsPresentationAdvance(world, out)).toBe(false);
  });
});
