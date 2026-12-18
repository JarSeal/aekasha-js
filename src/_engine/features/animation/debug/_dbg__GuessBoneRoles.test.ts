import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AnimationManifest } from '../../../schemas/AnimationManifestSchema';
import type { BoneRoleMap } from '../graph/AnimGraphTypes';
import { getManifestBones, guessBoneRoles, type GuessBone } from './_dbg__GuessBoneRoles';

// p387 N9: the committed rigs' roles found again from their imports' bones (the development
// data's manifests), and the other naming schemes the guess knows

const readJson = <T>(path: string) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T;

const data = readJson<{
  importedAssets: Record<string, { __animation?: AnimationManifest }>;
}>('../../../../generated/generatedAppData.json');

const readRig = (category: string, id: string) =>
  readJson<{ importedAsset: string; roles: BoneRoleMap }>(
    `../../../../toolkit/models/${category}/${id}/${id}.rig.json`
  );

/** A chain of bones, each the child of the one before */
const chain = (...names: string[]): GuessBone[] => names.map((name, depth) => ({ name, depth }));

describe('guessBoneRoles', () => {
  it.each([
    ['ualMannequin', []],
    ['aekashaMannequin', []],
    // MPFB's has no toes role (five toes a foot, no one toe bone), and the guess finds none
    ['mpfbHuman', []],
  ])('finds %s’s committed roles from its import’s bones', (id, missing: string[]) => {
    const rig = readRig('characters', id);
    const manifest = data.importedAssets[rig.importedAsset].__animation;
    expect(manifest).toBeDefined();
    const found = guessBoneRoles(getManifestBones(manifest!));
    const expected = { ...rig.roles };
    for (const role of missing) delete expected[role as keyof BoneRoleMap];
    expect(found).toEqual(expected);
  });

  it('reads Mixamo’s names, its prefix and its Left / Right words', () => {
    const bones = [
      ...chain(
        'mixamorig:Hips',
        'mixamorig:Spine',
        'mixamorig:Spine1',
        'mixamorig:Spine2',
        'mixamorig:Neck',
        'mixamorig:Head',
        'mixamorig:HeadTop_End'
      ),
      ...chain('mixamorig:LeftShoulder', 'mixamorig:LeftArm', 'mixamorig:LeftForeArm').map(
        (bone) => ({ ...bone, depth: bone.depth + 4 })
      ),
      { name: 'mixamorig:LeftHand', depth: 7 },
      { name: 'mixamorig:LeftHandThumb1', depth: 8 },
      { name: 'mixamorig:LeftHandIndex2', depth: 9 },
      { name: 'mixamorig:LeftHandIndex4', depth: 11 },
      ...chain('mixamorig:RightUpLeg', 'mixamorig:RightLeg', 'mixamorig:RightFoot').map((bone) => ({
        ...bone,
        depth: bone.depth + 1,
      })),
      { name: 'mixamorig:RightToeBase', depth: 4 },
    ];
    expect(guessBoneRoles(bones)).toEqual({
      HIPS: 'mixamorig:Hips',
      SPINE_1: 'mixamorig:Spine',
      SPINE_2: 'mixamorig:Spine1',
      SPINE_3: 'mixamorig:Spine2',
      NECK: 'mixamorig:Neck',
      HEAD: 'mixamorig:Head',
      LEFT_SHOULDER: 'mixamorig:LeftShoulder',
      LEFT_UPPER_ARM: 'mixamorig:LeftArm',
      LEFT_LOWER_ARM: 'mixamorig:LeftForeArm',
      LEFT_HAND: 'mixamorig:LeftHand',
      LEFT_THUMB_1: 'mixamorig:LeftHandThumb1',
      LEFT_INDEX_2: 'mixamorig:LeftHandIndex2',
      RIGHT_UPPER_LEG: 'mixamorig:RightUpLeg',
      RIGHT_LOWER_LEG: 'mixamorig:RightLeg',
      RIGHT_FOOT: 'mixamorig:RightFoot',
      RIGHT_TOES: 'mixamorig:RightToeBase',
    });
  });

  it('reads Blender’s .L / .R names and twists by word', () => {
    const bones = [
      ...chain('hips', 'spine', 'chest'),
      ...chain('shoulder.L', 'upper_arm.L', 'upper_arm_twist.L', 'forearm.L', 'hand.L'),
      { name: 'f_ring.01.L', depth: 5 },
      ...chain('thigh.R', 'shin.R', 'foot.R', 'toe.R'),
    ];
    expect(guessBoneRoles(bones)).toEqual({
      HIPS: 'hips',
      SPINE_1: 'spine',
      LEFT_SHOULDER: 'shoulder.L',
      LEFT_UPPER_ARM: 'upper_arm.L',
      LEFT_UPPER_ARM_TWIST: 'upper_arm_twist.L',
      LEFT_LOWER_ARM: 'forearm.L',
      LEFT_HAND: 'hand.L',
      LEFT_RING_1: 'f_ring.01.L',
      RIGHT_UPPER_LEG: 'thigh.R',
      RIGHT_LOWER_LEG: 'shin.R',
      RIGHT_FOOT: 'foot.R',
      RIGHT_TOES: 'toe.R',
    });
  });

  it('reads l_ and _r sides and leaves a name it doesn’t know out', () => {
    expect(
      guessBoneRoles([
        { name: 'l_hand', depth: 3 },
        { name: 'leg_r', depth: 1 },
        { name: 'tail_01', depth: 1 },
        { name: 'legacy', depth: 0 },
      ])
    ).toEqual({ LEFT_HAND: 'l_hand', RIGHT_LOWER_LEG: 'leg_r' });
  });

  it('gives a bone one role, the best candidate taking it', () => {
    // MPFB's `shoulder01` and `clavicle`: the clavicle is the shoulder
    expect(
      guessBoneRoles([
        { name: 'shoulder01.L', depth: 4 },
        { name: 'clavicle.L', depth: 3 },
      ])
    ).toEqual({ LEFT_SHOULDER: 'clavicle.L' });
  });
});

describe('getManifestBones', () => {
  it('lists the skins’ joints with their depths', () => {
    const node = (name: string, parent: number) => ({
      name,
      index: 0,
      parent,
      translation: [0, 0, 0] as [number, number, number],
      rotation: [0, 0, 0, 1] as [number, number, number, number],
      scale: [1, 1, 1] as [number, number, number],
    });
    const manifest = {
      nodes: [node('hand', 2), node('Armature', -1), node('arm', 3), node('root', 1)],
      skins: [{ name: 'skin', joints: [3, 2, 0], root: 3 }],
      clips: [],
    } as unknown as AnimationManifest;
    expect(getManifestBones(manifest)).toEqual([
      { name: 'hand', depth: 3 },
      { name: 'arm', depth: 2 },
      { name: 'root', depth: 1 },
    ]);
  });
});
