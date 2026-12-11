// A Bone mask on a rig (p384 Phase 2): the layer's weight per bone, from the mask's entries by
// role (through the instance's role map) or by bone name. Import-free but the logger.
import { lwarn } from '../../../utils/Logger';
import type { AnimationRig } from '../AnimationTypes';
import type { BoneMaskDef, BoneRoleMap } from './AnimGraphTypes';

/** The role map of an instance given none */
const NO_ROLES: BoneRoleMap = {};

const masks = new WeakMap<AnimationRig, WeakMap<BoneRoleMap, WeakMap<BoneMaskDef, Float32Array>>>();

/**
 * A Bone mask's weight per bone of a rig (its order): each entry, in order, sets its bone's weight
 * and, with `children` (default true), every bone below it, so a later entry overrides an earlier
 * one; a bone no entry reaches is 0. An entry whose bone the rig lacks, or whose role the role
 * map doesn't name, is left out, warned once. Cached per rig, role map and mask: read it, never
 * write it.
 * @internal
 * @param name the mask's name, for the warnings
 */
export const getBoneMaskWeights = (
  mask: BoneMaskDef,
  rig: AnimationRig,
  roles: BoneRoleMap | undefined,
  name: string
): Float32Array => {
  const roleMap = roles ?? NO_ROLES;
  let byRoles = masks.get(rig);
  if (!byRoles) masks.set(rig, (byRoles = new WeakMap()));
  let byMask = byRoles.get(roleMap);
  if (!byMask) byRoles.set(roleMap, (byMask = new WeakMap()));
  let weights = byMask.get(mask);
  if (weights) return weights;

  const { names, parents } = rig;
  weights = new Float32Array(names.length);
  const isUnder = new Uint8Array(names.length);
  const missing: string[] = [];
  for (const entry of mask) {
    const boneName = entry.role !== undefined ? roleMap[entry.role] : entry.bone;
    const bone = boneName === undefined ? -1 : names.indexOf(boneName);
    if (bone < 0) {
      missing.push(
        entry.role !== undefined
          ? `role ${entry.role}${boneName === undefined ? ' (not in the role map)' : ` (bone "${boneName}")`}`
          : `bone "${entry.bone}"`
      );
      continue;
    }
    weights[bone] = entry.weight;
    if (entry.children === false) continue;
    // Parents come before their children in a rig
    isUnder.fill(0);
    isUnder[bone] = 1;
    for (let i = bone + 1; i < names.length; i++) {
      const parent = parents[i];
      if (parent >= 0 && isUnder[parent]) {
        isUnder[i] = 1;
        weights[i] = entry.weight;
      }
    }
  }
  if (missing.length) {
    lwarn(
      `animation: Bone mask "${name}" names what the rig lacks (left out): ${missing.join(', ')}.`
    );
  }
  byMask.set(mask, weights);
  return weights;
};
