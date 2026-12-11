import { describe, expect, test } from 'vitest';
import type { CharacterObject } from '../CharacterTypes';
import { describeLocomotionStateEvent, describeShownStepEvent } from './_dbg__CharacterEventsDebug';

// p379 Phase 3: the character channels' debug descriptions (the Events tab's lines and marks)

const hero = { id: 'hero', name: '' } as CharacterObject;
const named = { id: 'npc1', name: 'Guard' } as CharacterObject;

describe("the character channels' descriptions", () => {
  test("a state change's line: the character (its name, else its id), from and to", () => {
    expect(
      describeLocomotionStateEvent({
        entityId: 1,
        character: hero,
        state: 'RUN',
        prevState: 'WALK',
      } as never)
    ).toBe('hero: WALK → RUN');
  });

  test("a step event's line: a take-off's or landing's speed, a state entered", () => {
    const step = { entityId: 1, character: named, step: 40, state: 'FALL' };
    expect(describeShownStepEvent({ ...step, type: 'LAND', verticalSpeed: -4.24 } as never)).toBe(
      'Guard: LAND 4.2 m/s'
    );
    expect(describeShownStepEvent({ ...step, type: 'TAKE_OFF', verticalSpeed: 3.1 } as never)).toBe(
      'Guard: TAKE_OFF 3.1 m/s'
    );
    expect(
      describeShownStepEvent({ ...step, type: 'STATE_ENTERED', verticalSpeed: 0 } as never)
    ).toBe('Guard: entered FALL');
  });
});
