import { describe, expect, test, vi } from 'vitest';
import { getBoneMaskWeights } from '../../graph/BoneMask';
import type { AnimationRig } from '../../AnimationTypes';
import type { BoneMaskDef } from '../../graph/AnimGraphTypes';
import { GRAPH_TEST_HUMANOID, HUMANOID, HUMANOID_ROLES } from '../../graph/AnimGraphTestRig';
import {
  describeBoneWeight,
  describeEntry,
  getOwnEntryIndex,
  removeEntry,
  resolveMask,
  setBoneWeight,
  setEntryChildren,
  setEntryTarget,
} from './_dbg__MaskEdit';

vi.mock(import('../../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: () => {},
}));

// root → hips → spine1 → spine2 → chest; hips → upperL → lowerL → footL; hips → upperR → …
const RIG = GRAPH_TEST_HUMANOID.rig;
const UPPER: BoneMaskDef = [
  { role: 'SPINE_1', weight: 0.3 },
  { role: 'SPINE_2', weight: 0.6 },
  { bone: 'chest', weight: 1 },
];

describe('resolveMask', () => {
  test('gives the runtime’s weights, overrides, `children: false` and a missing bone included', () => {
    const masks: BoneMaskDef[] = [
      UPPER,
      [
        { role: 'HIPS', weight: 1 },
        { role: 'LEFT_UPPER_LEG', weight: 0.5, children: false },
      ],
      [
        { bone: 'nope', weight: 1 },
        { role: 'LEFT_HAND', weight: 1 },
        { bone: 'spine2', weight: 0.2 },
      ],
      [
        { role: 'ROOT', weight: 0.4 },
        { role: 'HIPS', weight: 0.7 },
        { role: 'ROOT', weight: 0.1 },
      ],
      [],
    ];
    for (const mask of masks) {
      const runtime = getBoneMaskWeights(mask, RIG as unknown as AnimationRig, HUMANOID_ROLES, 'm');
      expect([...resolveMask(mask, RIG, HUMANOID_ROLES).weights]).toEqual([...runtime]);
    }
  });

  test('names each bone’s entry and each entry’s bone', () => {
    const { sources, entryBones } = resolveMask(
      [...UPPER, { bone: 'nope', weight: 1 }],
      RIG,
      HUMANOID_ROLES
    );
    expect([...entryBones]).toEqual([HUMANOID.spine1, HUMANOID.spine2, HUMANOID.chest, -1]);
    expect(sources[HUMANOID.root]).toBe(-1);
    expect(sources[HUMANOID.spine1]).toBe(0);
    expect(sources[HUMANOID.spine2]).toBe(1);
    expect(sources[HUMANOID.chest]).toBe(2);
    // A role the role map lacks finds no bone
    expect([...resolveMask(UPPER, RIG, {}).entryBones]).toEqual([-1, -1, HUMANOID.chest]);
  });
});

describe('a bone’s weight', () => {
  const resolved = resolveMask(UPPER, RIG, HUMANOID_ROLES);

  test('says where it’s from', () => {
    expect(describeBoneWeight(resolved, RIG, HUMANOID.spine1)).toBe('0.3: its own entry');
    expect(describeBoneWeight(resolved, RIG, HUMANOID.hips)).toBe('0: no entry reaches it');
    const below = resolveMask([{ role: 'SPINE_2', weight: 0.6 }], RIG, HUMANOID_ROLES);
    expect(describeBoneWeight(below, RIG, HUMANOID.chest)).toBe('0.6 from spine2');
    expect(getOwnEntryIndex(resolved, HUMANOID.chest)).toBe(2);
    expect(getOwnEntryIndex(below, HUMANOID.chest)).toBe(-1);
  });

  test('set on its own entry changes that entry only', () => {
    const bone = { index: HUMANOID.spine2, name: 'spine2', role: 'SPINE_2' as const };
    expect(setBoneWeight(UPPER, resolved, bone, 0.5)).toEqual([
      UPPER[0],
      { role: 'SPINE_2', weight: 0.5 },
      UPPER[2],
    ]);
  });

  test('set without one adds one after its source, by role, keeping the entries below it', () => {
    const mask: BoneMaskDef = [
      { role: 'HIPS', weight: 1 },
      { bone: 'chest', weight: 0.2 },
    ];
    const at = resolveMask(mask, RIG, HUMANOID_ROLES);
    const next = setBoneWeight(
      mask,
      at,
      { index: HUMANOID.spine1, name: 'spine1', role: 'SPINE_1' },
      0.4
    );
    expect(next).toEqual([mask[0], { role: 'SPINE_1', weight: 0.4 }, mask[1]]);
    const weights = resolveMask(next, RIG, HUMANOID_ROLES).weights;
    expect(weights[HUMANOID.spine2]).toBeCloseTo(0.4);
    expect(weights[HUMANOID.chest]).toBeCloseTo(0.2);
    expect(weights[HUMANOID.upperL]).toBe(1);
  });

  test('set where no entry reaches it adds one first, by name without a role', () => {
    const mask: BoneMaskDef = [{ bone: 'chest', weight: 1 }];
    const at = resolveMask(mask, RIG, HUMANOID_ROLES);
    const next = setBoneWeight(
      mask,
      at,
      { index: HUMANOID.spine2, name: 'spine2', role: null },
      0.5
    );
    expect(next).toEqual([{ bone: 'spine2', weight: 0.5 }, mask[0]]);
    expect(resolveMask(next, RIG, HUMANOID_ROLES).weights[HUMANOID.chest]).toBe(1);
  });
});

describe('an entry’s edits', () => {
  test('children, target and removal', () => {
    expect(setEntryChildren(UPPER, 0, false)[0]).toEqual({
      role: 'SPINE_1',
      weight: 0.3,
      children: false,
    });
    expect(setEntryChildren([{ bone: 'a', weight: 1, children: false }], 0, true)).toEqual([
      { bone: 'a', weight: 1 },
    ]);
    expect(setEntryTarget(UPPER, 2, { role: 'SPINE_3' })[2]).toEqual({
      role: 'SPINE_3',
      weight: 1,
    });
    expect(
      setEntryTarget([{ role: 'SPINE_1', weight: 0.3, children: false }], 0, { bone: 'spine1' })
    ).toEqual([{ bone: 'spine1', weight: 0.3, children: false }]);
    expect(removeEntry(UPPER, 1)).toEqual([UPPER[0], UPPER[2]]);
  });

  test('describes its row', () => {
    expect(describeEntry(UPPER[0], RIG, HUMANOID.spine1)).toEqual({
      title: 'SPINE_1 · spine1',
      description: '0.3 and below',
    });
    expect(
      describeEntry({ bone: 'chest', weight: 1, children: false }, RIG, HUMANOID.chest)
    ).toEqual({
      title: 'chest',
      description: '1 alone',
    });
    expect(describeEntry({ role: 'LEFT_HAND', weight: 1 }, RIG, -1).description).toBe(
      '1 · the rig has no bone for it'
    );
    expect(describeEntry({ role: 'LEFT_HAND', weight: 1 }, null, -1).title).toBe('LEFT_HAND');
  });
});
