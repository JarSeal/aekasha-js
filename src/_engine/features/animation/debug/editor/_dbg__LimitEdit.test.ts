import { expect, test } from 'vitest';
import {
  formatLimit,
  formatLimitSource,
  getBoneLimit,
  getLimitKinds,
  getShownKind,
  getSwingPair,
  setBoneLimit,
  toKind,
  toSwing,
} from './_dbg__LimitEdit';

// p401 Phase 4: a bone's limit in a rig, and the rig's limits edited

const ROLES = { LEFT_LOWER_LEG: 'shinL', HIPS: 'pelvis' } as const;

test("a bone's limit: its role's default, its own entry by role or name over it, none", () => {
  const knee = getBoneLimit('shinL', ROLES, undefined);
  expect(knee).toMatchObject({
    ownKey: null,
    defaultRole: 'LEFT_LOWER_LEG',
    key: 'LEFT_LOWER_LEG',
  });
  expect(formatLimit(knee.limit)).toBe('hinge about X, -10° to 160°');
  expect(formatLimitSource(knee)).toBe('the humanoid default for LEFT_LOWER_LEG');
  expect(getShownKind(knee)).toBe('DEFAULT');
  expect(getLimitKinds(knee)).toEqual(['DEFAULT', 'FREE', 'SWING_TWIST', 'HINGE']);

  const byName = getBoneLimit('shinL', ROLES, { shinL: { hinge: 'Z', twist: [0, 90] } });
  expect(byName).toMatchObject({ ownKey: 'shinL', key: 'shinL' });
  expect(formatLimitSource(byName)).toBe("the rig's, by shinL");
  expect(getShownKind(byName)).toBe('HINGE');

  // Free: the empty entry takes the default off
  const freed = getBoneLimit('shinL', ROLES, { LEFT_LOWER_LEG: {} });
  expect(getShownKind(freed)).toBe('FREE');
  expect(formatLimit(freed.limit)).toBe('free');

  // The hips and a bone without a role have no default
  const hips = getBoneLimit('pelvis', ROLES, undefined);
  expect(hips).toMatchObject({ limit: undefined, defaultRole: null, key: 'HIPS' });
  expect(getLimitKinds(hips)).toEqual(['FREE', 'SWING_TWIST', 'HINGE']);
  expect(getBoneLimit('tail', ROLES, undefined).key).toBe('tail');
  expect(formatLimitSource(hips)).toBe('none: a free joint');
  expect(formatLimit({ swing: [60, 35], twist: [-40, 40] })).toBe('swing 60° × 35°, twist ±40°');
  expect(formatLimit({ swing: 30 })).toBe('swing 30°, any twist');
});

test("another kind keeps its ranges where they mean the same; a rig's limits with one changed", () => {
  expect(toKind('HINGE', { swing: 30, twist: [-20, 50] })).toEqual({
    hinge: 'X',
    twist: [-20, 50],
  });
  expect(toKind('SWING_TWIST', { hinge: 'Y', twist: [0, 90] })).toEqual({
    swing: 45,
    twist: [0, 90],
  });
  expect(toKind('SWING_TWIST', undefined)).toEqual({ swing: 45, twist: [-45, 45] });
  expect(toKind('FREE', { swing: 30 })).toEqual({});

  const limits = { a: { swing: 10 }, b: { hinge: 'X' as const } };
  expect(setBoneLimit(limits, 'a', { swing: 20 })).toEqual({ a: { swing: 20 }, b: { hinge: 'X' } });
  expect(Object.keys(setBoneLimit(limits, 'c', {})!)).toEqual(['a', 'b', 'c']);
  expect(setBoneLimit(limits, 'a', undefined)).toEqual({ b: { hinge: 'X' } });
  expect(setBoneLimit({ a: { swing: 10 } }, 'a', undefined)).toBeUndefined();
  expect(setBoneLimit(undefined, 'a', undefined)).toBeUndefined();
});

test('the swing field: a cone as both, both alike back to one, clamped', () => {
  expect(getSwingPair({ swing: 30 })).toEqual({ x: 30, y: 30 });
  expect(getSwingPair({ swing: [60, 35] })).toEqual({ x: 60, y: 35 });
  expect(getSwingPair({})).toEqual({ x: 180, y: 180 });
  expect(toSwing({ x: 40, y: 40 })).toBe(40);
  expect(toSwing({ x: 200, y: -5 })).toEqual([180, 0]);
});
