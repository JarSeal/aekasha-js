import { afterEach, describe, expect, test, vi } from 'vitest';
import type { AnimationRig } from '../AnimationTypes';
import type { BoneMaskDef, BoneRoleMap } from './AnimGraphTypes';
import { getBoneMaskWeights } from './BoneMask';

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

/** A humanoid's chain: root → pelvis → spine 1-3 → neck → head, both arms off spine_03 and both
 * legs off the pelvis */
const BONES: [string, string | null][] = [
  ['root', null],
  ['pelvis', 'root'],
  ['spine_01', 'pelvis'],
  ['spine_02', 'spine_01'],
  ['spine_03', 'spine_02'],
  ['neck', 'spine_03'],
  ['head', 'neck'],
  ['upperarm_l', 'spine_03'],
  ['hand_l', 'upperarm_l'],
  ['upperarm_r', 'spine_03'],
  ['hand_r', 'upperarm_r'],
  ['thigh_l', 'pelvis'],
  ['thigh_r', 'pelvis'],
];
const names = BONES.map(([name]) => name);
const RIG: AnimationRig = {
  names,
  parents: Int16Array.from(BONES, ([, parent]) => (parent ? names.indexOf(parent) : -1)),
  restTRS: new Float32Array(BONES.length * 10),
  morphOffsets: new Uint16Array(BONES.length + 1),
  restWeights: new Float32Array(0),
};
const ROLES: BoneRoleMap = {
  HIPS: 'pelvis',
  SPINE_1: 'spine_01',
  SPINE_2: 'spine_02',
  SPINE_3: 'spine_03',
  HEAD: 'head',
  LEFT_UPPER_ARM: 'upperarm_l',
};

const weightsOf = (mask: BoneMaskDef, roles: BoneRoleMap | undefined = ROLES) =>
  Object.fromEntries(
    [...getBoneMaskWeights(mask, RIG, roles, 'test')].map((w, i) => [names[i], w])
  );

afterEach(() => warn.mockClear());

describe('Bone masks', () => {
  test('an entry takes its bone and everything below it', () => {
    // In BONES' order: everything from spine_01 up, the arms included; not the pelvis or legs
    expect([...getBoneMaskWeights([{ role: 'SPINE_1', weight: 1 }], RIG, ROLES, 'test')]).toEqual([
      0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0,
    ]);
  });

  test('a later entry overrides the subtree; children: false takes the bone alone', () => {
    const weights = weightsOf([
      { role: 'SPINE_1', weight: 0.3 },
      { role: 'SPINE_2', weight: 0.6, children: false },
      { role: 'SPINE_3', weight: 1 },
      { role: 'LEFT_UPPER_ARM', weight: 0 },
      { bone: 'hand_l', weight: 0.5 },
    ]);
    expect(weights.spine_01).toBeCloseTo(0.3);
    expect(weights.spine_02).toBeCloseTo(0.6);
    expect(weights.spine_03).toBe(1);
    expect(weights.head).toBe(1);
    expect(weights.upperarm_l).toBe(0);
    expect(weights.hand_l).toBe(0.5);
    expect(weights.hand_r).toBe(1);
    expect(weights.pelvis).toBe(0);
  });

  test('a role the map lacks, or a bone the rig lacks, is left out and warned once', () => {
    const mask: BoneMaskDef = [
      { role: 'NECK', weight: 1 },
      { bone: 'tail', weight: 1 },
      { role: 'HEAD', weight: 0.5 },
    ];
    const weights = getBoneMaskWeights(mask, RIG, ROLES, 'upper');
    expect(weights[names.indexOf('neck')]).toBe(0);
    expect(weights[names.indexOf('head')]).toBe(0.5);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toBe(
      'animation: Bone mask "upper" names what the rig lacks (left out): role NECK (not in the role map), bone "tail".'
    );
    // Cached: the same array, no second warning
    expect(getBoneMaskWeights(mask, RIG, ROLES, 'upper')).toBe(weights);
    expect(warn).toHaveBeenCalledOnce();
  });

  test('per role map: another map is another mask', () => {
    const mask: BoneMaskDef = [{ role: 'HEAD', weight: 1 }];
    expect(weightsOf(mask).head).toBe(1);
    expect(weightsOf(mask, { HEAD: 'neck' }).neck).toBe(1);
    // No role map: no role reaches a bone
    expect(getBoneMaskWeights(mask, RIG, undefined, 'test')[names.indexOf('head')]).toBe(0);
  });
});
