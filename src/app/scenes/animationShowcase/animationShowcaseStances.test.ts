import { describe, expect, it } from 'vitest';
import {
  AIM_TARGET,
  getLocomotionStance,
  LOCOMOTION_STANCE_SECONDS,
  LOCOMOTION_STANCES,
  parseHeldStance,
  writeAimTargetOffset,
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

describe('parseHeldStance', () => {
  it('holds a stance by its name, none for anything else', () => {
    expect(parseHeldStance('PISTOL')).toBe('PISTOL');
    expect(parseHeldStance('CARRY_ONE_HAND')).toBe('CARRY_ONE_HAND');
    expect(parseHeldStance('RIFLE')).toBeNull();
    expect(parseHeldStance('pistol')).toBeNull();
    expect(parseHeldStance(null)).toBeNull();
  });
});

describe('writeAimTargetOffset', () => {
  const degrees = (radians: number) => (radians * 180) / Math.PI;
  /** The offset's yaw from +z (toward +x) and its pitch from the target's height at 0 */
  const anglesAt = (seconds: number, isMirrored = false) => {
    const { x, y, z } = writeAimTargetOffset(seconds, isMirrored, { x: 0, y: 0, z: 0 });
    return {
      distance: Math.hypot(x, z),
      yaw: degrees(Math.atan2(x, z)),
      pitch: degrees(Math.atan2(y - AIM_TARGET.height, Math.hypot(x, z))),
    };
  };

  it('starts ahead at the pitch’s centre, and keeps its distance on the ground', () => {
    const start = anglesAt(0);
    expect(start.yaw).toBeCloseTo(0);
    expect(start.pitch).toBeCloseTo(AIM_TARGET.pitchCentre);
    for (const t of [1, 2.3, 7.7, 30]) expect(anglesAt(t).distance).toBeCloseTo(4);
  });

  it('sweeps its yaw and pitch within their swings, the mirrored copy’s the other way', () => {
    const quarter = AIM_TARGET.yawPeriod / 4;
    expect(anglesAt(quarter).yaw).toBeCloseTo(AIM_TARGET.yawSwing);
    expect(anglesAt(3 * quarter).yaw).toBeCloseTo(-AIM_TARGET.yawSwing);
    expect(anglesAt(quarter, true).yaw).toBeCloseTo(-AIM_TARGET.yawSwing);
    expect(anglesAt(AIM_TARGET.pitchPeriod / 4).pitch).toBeCloseTo(
      AIM_TARGET.pitchCentre + AIM_TARGET.pitchSwing
    );
    for (let t = 0; t < 60; t += 0.37) {
      const { yaw, pitch } = anglesAt(t);
      expect(Math.abs(yaw)).toBeLessThanOrEqual(AIM_TARGET.yawSwing + 1e-9);
      expect(pitch).toBeGreaterThanOrEqual(AIM_TARGET.pitchCentre - AIM_TARGET.pitchSwing - 1e-9);
      expect(pitch).toBeLessThanOrEqual(AIM_TARGET.pitchCentre + AIM_TARGET.pitchSwing + 1e-9);
    }
  });

  it('never goes under the ground at its lowest', () => {
    const lowest = writeAimTargetOffset(AIM_TARGET.pitchPeriod * 0.75, false, { x: 0, y: 0, z: 0 });
    // Over the body's centre: its feet are bodyCentre under it
    expect(lowest.y + AIM_TARGET.bodyCentre).toBeGreaterThan(0.05);
  });
});
