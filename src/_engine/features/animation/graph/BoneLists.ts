// Each graph layer's bone list (p388 D6, D7): the bones it samples, resolves, inertializes and
// combines.
//
// A bone that no clip of the instance tracks, no pose modifier reads and no `MESH` layer weighs
// apart from its parent keeps its rest pose in every layer: an override blends rest with rest, and
// an additive layer's difference there is 0 (its untracked channels resolve to its reference, the
// other side of the difference, in local space, in mesh space and through a rebase). In a `MESH`
// combine a child weighed as its parent keeps its local rotation too (the nlerp of two rotations
// times the same local one is their nlerp times it). So it's left out of every list, and the base
// pose holds its rest. On the MPFB human that's the face, the toes and the twist and pelvis
// helpers, about two thirds of its bones (Phase 2's count).
//
// A layer's list is its mask's bones over 0 among the rest, and in `MESH` their ancestors (the
// combine and the rebase build mesh rotations parents first). The base's is every bone a clip
// tracks, a modifier reads or a list holds: a `MESH` combine writes its list's ancestors back into
// the base, which the base then resolves afresh each frame rather than carrying the combine's
// rounding on. Made at the attach and at each clip set's swap (its clips may track other bones);
// a bone a list takes in gets its layer's reference (or the rest pose) as its history, what it
// resolved to while left out.
//
// Bone LOD (p388 D11): an animation LOD level's `drop` takes bones out of every list, so they hold
// their last pose (the combined one, in the instance's pose) and follow their parents. Resolved on
// the instance's roles when a def with drops first applies, a list per layer and level (levels
// sharing a drop share them). It never drops a bone a pose modifier's chain holds (a modifier
// writes the pose in place: a held bone would take its turn again each frame), nor an ancestor of
// a bone a `MESH` layer still poses (its combine builds mesh rotations parents first). A level's
// lists are swapped in at each pose (`updateLodBones`). A bone taken back needs no history of its
// own: a layer's last outputs are copied whole each frame, so they hold its held pose (and a
// `FROZEN` switch copies them whole). A settle, the first pose after an off-screen advance and a clip set's
// swap pose every bone once (`needsFullBones`), so a dropped bone holds a pose of now.
import { lwarn } from '../../../utils/Logger';
import { getBoundClip } from '../AnimationEvaluate';
import type { ResolvedAnimationLod } from '../AnimationLod';
import type { AnimationData, AnimationRig, ClipPlayback } from '../AnimationTypes';
import { createBoneList, type BoneList } from '../ClipBinding';
import type { AnimGraphInstance, AnimLayerInstance } from './AnimGraphSeam';
import { BONE_ROLES, type BoneMaskDef, type BoneRoleMap } from './AnimGraphTypes';

const TRS_FLOATS = 10;

let isEnabled = true;

/**
 * Turns the layers' bone lists on (the default) or off (every bone, the code without lists): for
 * the tests' and the bench's comparison. Applies to the lists made from then on.
 * @internal
 */
export const setAnimationBoneListsEnabled = (enabled: boolean) => {
  isEnabled = enabled;
};

/** Marks the bones a layer's playbacks track (every AnimState, clip position and variant) */
const markTracked = (
  data: AnimationData,
  variants: readonly (readonly ClipPlayback[])[][],
  out: Uint8Array
) => {
  for (const state of variants) {
    for (const position of state) {
      for (const playback of position) {
        const bound = playback.bound ?? (playback.bound = getBoundClip(playback, data));
        const { trackBones } = bound;
        for (let i = 0; i < trackBones.length; i++) out[trackBones[i]] = 1;
      }
    }
  }
};

/** A bone's 10 floats from `from` into `to` */
const copyBone = (from: Float32Array, to: Float32Array, b: number) => {
  const o = b * TRS_FLOATS;
  for (let c = 0; c < TRS_FLOATS; c++) to[o + c] = from[o + c];
};

/** A layer's new list set, the base's left-out bones at rest, and each bone it takes in given its
 * history (and over the base, its pose): what it resolved to while left out. A layer without a
 * list yet (the attach's: null, every bone) takes nothing in: its history is the first
 * evaluation's settle */
const setLayerList = (
  data: AnimationData,
  layer: AnimLayerInstance,
  includes: Uint8Array,
  isBase: boolean
) => {
  const { restTRS } = data.rig;
  // At full detail (`updateBoneLists` swapped a LOD level's out first)
  const old = layer.bones;
  const fill = layer.reference ?? restTRS;
  for (let b = 0; b < includes.length; b++) {
    if (!includes[b]) {
      if (isBase) copyBone(restTRS, layer.pose, b);
      continue;
    }
    if (!old || old.includes[b]) continue;
    copyBone(fill, layer.previous, b);
    copyBone(fill, layer.beforePrevious, b);
    if (layer.frozen) copyBone(fill, layer.frozen, b);
    if (!isBase) copyBone(fill, layer.pose, b);
  }
  layer.bones = createBoneList(includes);
};

/**
 * Makes an instance's layers' bone lists (see the header) from the playbacks they play
 * (`variants`, per layer: the layers' own at the attach, a clip set swap's new ones), and puts the
 * base's left-out bones at rest. With the lists off, every layer's is null (every bone).
 * @internal
 */
export const updateBoneLists = (
  data: AnimationData,
  instance: AnimGraphInstance,
  variants: readonly (readonly (readonly ClipPlayback[])[][])[]
) => {
  const { layers, modifiers } = instance;
  instance.lodBones = null;
  instance.lodBonesFor = null;
  instance.needsFullBones = true;
  if (!isEnabled) {
    for (const layer of layers) layer.bones = null;
    instance.fullBones = layers.map(() => null);
    return;
  }
  // Back to full detail: a bone a LOD level dropped isn't one the new lists take in
  for (let l = 0; l < instance.fullBones.length; l++) layers[l].bones = instance.fullBones[l];
  const { parents } = data.rig;
  const count = parents.length;
  const used = new Uint8Array(count);
  for (const layerVariants of variants) markTracked(data, layerVariants, used);
  for (const modifier of modifiers) {
    for (const bone of modifier.chain) if (bone >= 0) used[bone] = 1;
  }
  for (const { layer, mask } of layers) {
    if (!layer.isMeshSpace || !mask) continue;
    for (let b = 0; b < count; b++) {
      if (parents[b] >= 0 && mask[b] !== mask[parents[b]]) used[b] = 1;
    }
  }

  const base = used.slice();
  const lists = layers.map(({ layer, mask }, l) => {
    if (l === 0) return base;
    const includes = new Uint8Array(count);
    for (let b = 0; b < count; b++) includes[b] = used[b] && (!mask || mask[b] > 0) ? 1 : 0;
    // Parents come before their children: from the last, each one's parent in
    if (layer.isMeshSpace) {
      for (let b = count - 1; b >= 0; b--) {
        if (includes[b] && parents[b] >= 0) includes[parents[b]] = 1;
      }
    }
    for (let b = 0; b < count; b++) if (includes[b]) base[b] = 1;
    return includes;
  });
  layers.forEach((layer, l) => setLayerList(data, layer, lists[l], l === 0));
  instance.fullBones = layers.map((layer) => layer.bones);
};

// --- Bone LOD ---

const ROLES = new Set<string>(BONE_ROLES);

const drops = new WeakMap<AnimationRig, WeakMap<BoneRoleMap, WeakMap<BoneMaskDef, Uint8Array>>>();

/** The role map of an instance given none */
const NO_ROLES: BoneRoleMap = {};

/** A level's drop on a rig: a byte a bone, 1 dropped (a Bone mask's entries, a bone over 0
 * dropped). A role the role map doesn't name drops nothing, unwarned (a def serves rigs with and
 * without twist bones); a name that isn't a role, or a bone the rig lacks, is warned once. Cached
 * per rig, role map and drop. */
const resolveDrop = (drop: BoneMaskDef, rig: AnimationRig, roles: BoneRoleMap | undefined) => {
  const roleMap = roles ?? NO_ROLES;
  let byRoles = drops.get(rig);
  if (!byRoles) drops.set(rig, (byRoles = new WeakMap()));
  let byDrop = byRoles.get(roleMap);
  if (!byDrop) byRoles.set(roleMap, (byDrop = new WeakMap()));
  let dropped = byDrop.get(drop);
  if (dropped) return dropped;

  const { names, parents } = rig;
  dropped = new Uint8Array(names.length);
  const isUnder = new Uint8Array(names.length);
  const missing: string[] = [];
  for (const entry of drop) {
    if (entry.role !== undefined && !ROLES.has(entry.role)) {
      missing.push(`role ${entry.role} (not a bone role)`);
      continue;
    }
    const boneName = entry.role !== undefined ? roleMap[entry.role] : entry.bone;
    if (boneName === undefined) continue;
    const bone = names.indexOf(boneName);
    if (bone < 0) {
      missing.push(`bone "${boneName}"`);
      continue;
    }
    const value = entry.weight > 0 ? 1 : 0;
    dropped[bone] = value;
    if (entry.children === false) continue;
    // Parents come before their children in a rig
    isUnder.fill(0);
    isUnder[bone] = 1;
    for (let i = bone + 1; i < names.length; i++) {
      const parent = parents[i];
      if (parent >= 0 && isUnder[parent]) {
        isUnder[i] = 1;
        dropped[i] = value;
      }
    }
  }
  if (missing.length) {
    lwarn(
      `animation: an animation LOD's drop names what the rig lacks (left out): ${missing.join(', ')}.`
    );
  }
  byDrop.set(drop, dropped);
  return dropped;
};

/** Each layer's list less a drop (a list it leaves whole kept as it is), past the bones a
 * modifier reads and the ancestors a `MESH` layer needs (see the header) */
const createDroppedLists = (
  data: AnimationData,
  instance: AnimGraphInstance,
  drop: BoneMaskDef
) => {
  const { parents } = data.rig;
  const { fullBones, layers } = instance;
  const dropped = resolveDrop(drop, data.rig, instance.roles).slice();
  for (const modifier of instance.modifiers) {
    for (const bone of modifier.chain) if (bone >= 0) dropped[bone] = 0;
  }
  // Children come after their parents: from the last, a posed bone's parent kept
  layers.forEach(({ layer }, l) => {
    const full = fullBones[l];
    if (!layer.isMeshSpace || !full) return;
    for (let b = parents.length - 1; b >= 0; b--) {
      const parent = parents[b];
      if (parent >= 0 && full.includes[b] && !dropped[b]) dropped[parent] = 0;
    }
  });
  return fullBones.map((full) => {
    if (!full) return null;
    let isCut = false;
    const includes = full.includes.slice();
    for (let b = 0; b < includes.length; b++) {
      if (includes[b] && dropped[b]) {
        includes[b] = 0;
        isCut = true;
      }
    }
    return isCut ? createBoneList(includes) : full;
  });
};

/** The instance's lists per level of a def (levels sharing a drop share them) */
const createLodBones = (
  data: AnimationData,
  instance: AnimGraphInstance,
  lod: ResolvedAnimationLod
) => {
  const byDrop = new Map<BoneMaskDef, readonly (BoneList | null)[]>();
  instance.lodBones = lod.drops.map((drop) => {
    if (!drop) return instance.fullBones;
    let lists = byDrop.get(drop);
    if (!lists) byDrop.set(drop, (lists = createDroppedLists(data, instance, drop)));
    return lists;
  });
  instance.lodBonesFor = lod;
};

/**
 * Puts the lists of the instance's animation LOD level on its layers before a pose: every bone
 * (`fullBones`) without a def that drops some, or once when `needsFullBones` asks; else the
 * level's, made when its def first applies. Nothing allocated a frame.
 * @internal
 */
export const updateLodBones = (data: AnimationData, instance: AnimGraphInstance) => {
  const state = data.lod;
  const lod = state?.lod;
  let lists = instance.fullBones;
  if (instance.needsFullBones) {
    instance.needsFullBones = false;
  } else if (lod?.hasDrops && state!.level >= 0 && lists[0]) {
    if (instance.lodBonesFor !== lod) createLodBones(data, instance, lod);
    lists = instance.lodBones![state!.level];
  }
  const { layers } = instance;
  for (let l = 0; l < layers.length; l++) layers[l].bones = lists[l];
};
