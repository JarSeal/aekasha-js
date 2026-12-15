import { describe, expect, it } from 'vitest';
import {
  getLocomotionStance,
  LOCOMOTION_STANCE_SECONDS,
  LOCOMOTION_STANCES,
} from './animationShowcaseStances';

describe('getLocomotionStance', () => {
  it('goes round the four stances from unarmed, each for its seconds', () => {
    const at = (turn: number, into = 0.5) =>
      getLocomotionStance(turn * LOCOMOTION_STANCE_SECONDS + into, false);
    expect([0, 1, 2, 3, 4].map((turn) => at(turn))).toEqual([
      'UNARMED',
      'PISTOL',
      'CARRY',
      'CARRY_ONE_HAND',
      'UNARMED',
    ]);
    expect(at(0, LOCOMOTION_STANCE_SECONDS - 0.01)).toBe('UNARMED');
    expect(at(1, 0)).toBe('PISTOL');
  });

  it('starts at the pistol when armed first, the same order after', () => {
    const turns = LOCOMOTION_STANCES.map((_, turn) =>
      getLocomotionStance(turn * LOCOMOTION_STANCE_SECONDS, true)
    );
    expect(turns).toEqual(['PISTOL', 'CARRY', 'CARRY_ONE_HAND', 'UNARMED']);
    expect(getLocomotionStance(0, true)).toBe('PISTOL');
  });

  it('reads a time before the visit as its start', () => {
    expect(getLocomotionStance(-1, false)).toBe('UNARMED');
  });
});
