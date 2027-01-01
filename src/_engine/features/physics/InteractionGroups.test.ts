import { describe, expect, it } from 'vitest';
import {
  BODY_ONLY_COLLISION_GROUPS,
  CHARACTER_COLLISION_GROUPS,
  FEET_ONLY_COLLISION_GROUPS,
  FOOT_CAST_QUERY_GROUPS,
  packInteractionGroups,
  RAGDOLL_COLLISION_GROUPS,
  RESERVED_INTERACTION_GROUPS,
} from './InteractionGroups';

describe('packInteractionGroups', () => {
  it('packs the memberships into the high 16 bits and the filter into the low 16', () => {
    expect(packInteractionGroups([0], [1])).toBe(0x0001_0002);
    expect(packInteractionGroups([1, 3], [0, 2, 2])).toBe(0x000a_0005);
    expect(packInteractionGroups([], [])).toBe(0);
  });

  it('returns group 15 unsigned, as Rapier reads its groups back', () => {
    const all = [...Array(16).keys()];
    expect(packInteractionGroups(all, all)).toBe(0xffff_ffff);
    expect(packInteractionGroups([15], [])).toBe(0x8000_0000);
  });

  it('refuses a group outside 0-15 or not an integer', () => {
    expect(() => packInteractionGroups([16], [])).toThrow(RangeError);
    expect(() => packInteractionGroups([], [-1])).toThrow('a filter group must be 0-15, got -1');
    expect(() => packInteractionGroups([1.5], [])).toThrow(RangeError);
  });
});

/** Rapier's test (`InteractionGroups::test`): each in a group the other's filter has */
const interacts = (a: number, b: number) =>
  ((a >>> 16) & b & 0xffff) !== 0 && ((b >>> 16) & a & 0xffff) !== 0;
/** Rapier's default groups: every group, filtering every group */
const DEFAULT_GROUPS = 0xffff_ffff;

describe('the reserved groups', () => {
  const { CHARACTER, FEET_ONLY, BODY_ONLY, RAGDOLL } = RESERVED_INTERACTION_GROUPS;
  const all = [...Array(16).keys()];

  it('packs each preset as packInteractionGroups would', () => {
    expect(CHARACTER_COLLISION_GROUPS).toBe(
      packInteractionGroups(
        [CHARACTER],
        all.filter((g) => g !== FEET_ONLY)
      )
    );
    expect(FEET_ONLY_COLLISION_GROUPS).toBe(packInteractionGroups([FEET_ONLY], all));
    expect(BODY_ONLY_COLLISION_GROUPS).toBe(packInteractionGroups([BODY_ONLY], all));
    expect(RAGDOLL_COLLISION_GROUPS).toBe(
      packInteractionGroups(
        [RAGDOLL],
        all.filter((g) => g !== CHARACTER)
      )
    );
    expect(FOOT_CAST_QUERY_GROUPS).toBe(
      packInteractionGroups(
        [CHARACTER],
        all.filter((g) => g !== CHARACTER && g !== BODY_ONLY)
      )
    );
  });

  it('keeps a character meeting default colliders and other characters', () => {
    expect(interacts(CHARACTER_COLLISION_GROUPS, DEFAULT_GROUPS)).toBe(true);
    expect(interacts(CHARACTER_COLLISION_GROUPS, CHARACTER_COLLISION_GROUPS)).toBe(true);
  });

  it("gives a character's body the body-only colliders and not the feet-only ones", () => {
    expect(interacts(CHARACTER_COLLISION_GROUPS, BODY_ONLY_COLLISION_GROUPS)).toBe(true);
    expect(interacts(CHARACTER_COLLISION_GROUPS, FEET_ONLY_COLLISION_GROUPS)).toBe(false);
  });

  it("gives the feet's casts the feet-only and default colliders, no capsule or body-only one", () => {
    expect(interacts(FOOT_CAST_QUERY_GROUPS, FEET_ONLY_COLLISION_GROUPS)).toBe(true);
    expect(interacts(FOOT_CAST_QUERY_GROUPS, DEFAULT_GROUPS)).toBe(true);
    expect(interacts(FOOT_CAST_QUERY_GROUPS, CHARACTER_COLLISION_GROUPS)).toBe(false);
    expect(interacts(FOOT_CAST_QUERY_GROUPS, BODY_ONLY_COLLISION_GROUPS)).toBe(false);
  });

  it('keeps a ragdoll off every character and its casts, meeting the rest and other ragdolls', () => {
    expect(RAGDOLL).toBe(12);
    expect(interacts(RAGDOLL_COLLISION_GROUPS, CHARACTER_COLLISION_GROUPS)).toBe(false);
    expect(interacts(RAGDOLL_COLLISION_GROUPS, FOOT_CAST_QUERY_GROUPS)).toBe(false);
    expect(interacts(RAGDOLL_COLLISION_GROUPS, DEFAULT_GROUPS)).toBe(true);
    expect(interacts(RAGDOLL_COLLISION_GROUPS, RAGDOLL_COLLISION_GROUPS)).toBe(true);
    expect(interacts(RAGDOLL_COLLISION_GROUPS, FEET_ONLY_COLLISION_GROUPS)).toBe(true);
    expect(interacts(RAGDOLL_COLLISION_GROUPS, BODY_ONLY_COLLISION_GROUPS)).toBe(true);
  });

  it('lets other bodies meet both the feet-only and the body-only colliders', () => {
    expect(interacts(DEFAULT_GROUPS, FEET_ONLY_COLLISION_GROUPS)).toBe(true);
    expect(interacts(DEFAULT_GROUPS, BODY_ONLY_COLLISION_GROUPS)).toBe(true);
  });
});
