import { describe, expect, it, vi } from 'vitest';
import type { DynamicCharacterContext } from './DynamicCharacterData';
import { createDynamicCharacterData } from './DynamicCharacterData';
import { updateFalling } from './Floor';
import { tryJump } from './Jump';

// p072 D8: one jump within `jumpGraceTime` of leaving walkable ground without a jump

/** 60 Hz steps. */
const STEP_MS = 1000 / 60;

/** A character standing on walkable ground (the parts tryJump and updateFalling read). */
const createContext = (jumpGraceTime: number) => {
  const data = createDynamicCharacterData({ jumpGraceTime });
  data.state.isGrounded = true;
  const setLinvel = vi.fn();
  const c = {
    ...data,
    mass: 1,
    vels: new Float64Array(6),
    body: { setLinvel },
  } as unknown as DynamicCharacterContext;
  return { c, setLinvel };
};

/** Runs the steps' falling and jump parts, the character in the air from step 10 and pressing
 * jump at `jumpSteps`; returns the steps it jumped in. */
const runSteps = (c: DynamicCharacterContext, jumpSteps: number[], lastStep = 30) => {
  const jumped: number[] = [];
  for (let step = 0; step <= lastStep; step++) {
    if (step === 10) c.state.isGrounded = false;
    updateFalling(c, step, STEP_MS);
    const jumpStep = c.internal.jumpStep;
    tryJump(c, jumpSteps.includes(step), true, step, STEP_MS);
    if (c.internal.jumpStep !== jumpStep) {
      jumped.push(step);
      // The jump phase ends at once here, so only the grace rule stops a second jump
      (c.internal as { isJumping: boolean }).isJumping = false;
    }
  }
  return jumped;
};

describe('jumpGraceTime', () => {
  it('is off at 0: no jump once the ground is gone', () => {
    const { c } = createContext(0);
    expect(runSteps(c, [10, 12])).toEqual([]);
  });

  it('lets one jump through within the grace time, at full speed', () => {
    const { c, setLinvel } = createContext(140);
    // 140 ms: 8 steps after leaving are in it (133 ms), 9 aren't (150 ms)
    expect(runSteps(c, [18, 19])).toEqual([18]);
    expect(setLinvel).toHaveBeenCalledWith({ x: 0, y: 5, z: 0 }, true);
    expect(c.internal.graceJumpUsed).toBe(true);
    const late = createContext(140).c;
    expect(runSteps(late, [19])).toEqual([]);
  });

  it('gives none off ground too steep to walk', () => {
    const { c } = createContext(150);
    c.state.groundIsWalkable = false;
    expect(runSteps(c, [12])).toEqual([]);
  });

  it('comes back on the ground', () => {
    const { c } = createContext(150);
    expect(runSteps(c, [12])).toEqual([12]);
    c.state.isGrounded = true;
    updateFalling(c, 40, STEP_MS);
    expect(c.internal.graceJumpUsed).toBe(false);
  });
});
