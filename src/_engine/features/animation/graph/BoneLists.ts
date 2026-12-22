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
import { getBoundClip } from '../AnimationEvaluate';
import type { AnimationData, ClipPlayback } from '../AnimationTypes';
import { createBoneList } from '../ClipBinding';
import type { AnimGraphInstance, AnimLayerInstance } from './AnimGraphSeam';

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
  if (!isEnabled) {
    for (const layer of layers) layer.bones = null;
    return;
  }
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
};
