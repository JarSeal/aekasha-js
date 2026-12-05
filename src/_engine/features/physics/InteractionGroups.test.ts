import { describe, expect, it } from 'vitest';
import { packInteractionGroups } from './InteractionGroups';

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
