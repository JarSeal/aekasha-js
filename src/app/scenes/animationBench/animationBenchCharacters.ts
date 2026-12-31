import * as THREE from 'three/webgpu';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import {
  createSpikeClips,
  createSpikeInstance,
  evaluateSpikePose,
  SPIKE_PATH,
  type SpikeClip,
  type SpikeInstance,
  type SpikePath,
  type SpikeRig,
  type SpikeTrack,
} from './animationBenchEvaluator';
import {
  BENCH_CLIP_NAMES,
  computeBenchWeights,
  createBenchWeights,
  getBenchClipTime,
  LAYER_CLIP,
  LAYER_TOP_BONE_NAME,
  MIXER_LAYER_WEIGHT,
  ROOT_BONE_NAME,
  type BenchWeights,
  type BenchWorkload,
} from './animationBenchWorkload';

// The animation bench's characters (p382 Phase 0): the clips and the rig bound once from the two
// GLTFs, the instances, and each path's work per frame:
// - MIXER: an AnimationMixer per instance, an action per clip, the weights set every frame;
// - EVAL: the spike evaluator (`animationBenchEvaluator.ts`), its pose written into the bones'
//   position, quaternion and scale;
// - EVAL_DIRECT: EVAL's pose, then the bones' world matrices computed here in one flat loop
//   (parents first) and written into their `matrixWorld`, three's per-object traversal skipped
//   (the bones' auto updates off).
// ENGINE (p382 Phase 5) is the engine's own evaluator on spawned imports
// (`animationBenchEngine.ts`), GRAPH (p384 Phase 3) an animation graph on them
// (`animationBenchGraph.ts`). The pose check compares EVAL's and EVAL_DIRECT's bones with the
// mixer's at the same inputs, and keeps its poses for ENGINE's check.

const TRS_FLOATS = 10;

export type BenchPath =
  | 'STATIC'
  | 'MIXER'
  | 'EVAL'
  | 'EVAL_DIRECT'
  | 'ENGINE'
  | 'GRAPH'
  | 'TOOLKIT'
  | 'CHARACTERS'
  | 'WORKER_SPIKE'
  | 'CREATURES';

/** What every instance shares: bound once from the two GLTFs */
export type BenchData = {
  template: THREE.Object3D;
  /** The template's skeleton's bones' names, in its order (every clone's order) */
  boneNames: string[];
  /** Each bone's parent bone (-1: a top bone), and the bones parents first */
  parents: Int16Array;
  order: Int16Array;
  /** The clips as three's, for the mixer (root tracks left out; the layer's filtered) */
  mixerClips: THREE.AnimationClip[];
  rig: SpikeRig;
  spikeClips: SpikeClip[];
  /** The layer's weight per bone: the mixer's share (100 / 101) on the bones its clip tracks */
  layerMask: Float32Array;
  /** Tracks left out (a bone the mannequin lacks, or another property), for the log */
  droppedTracks: number;
};

export type BenchCharacter = {
  index: number;
  root: THREE.Object3D;
  bones: THREE.Bone[];
  mixer: THREE.AnimationMixer | null;
  actions: THREE.AnimationAction[];
  spike: SpikeInstance | null;
  /** EVAL writes the pose into the bones' TRS; EVAL_DIRECT doesn't (its matrices come from the
   * pose, `writeSpikeBoneMatrices`) */
  writesBones: boolean;
};

const PATHS: Record<string, SpikePath> = {
  position: SPIKE_PATH.TRANSLATION,
  quaternion: SPIKE_PATH.ROTATION,
  scale: SPIKE_PATH.SCALE,
};

const findSkeleton = (root: THREE.Object3D) => {
  let skeleton: THREE.Skeleton | null = null;
  root.traverse((object) => {
    if (!skeleton && (object as THREE.SkinnedMesh).isSkinnedMesh) {
      skeleton = (object as THREE.SkinnedMesh).skeleton;
    }
  });
  if (!skeleton) throw new Error('Animation bench: the character has no skinned mesh.');
  return skeleton as THREE.Skeleton;
};

/** The bones at and below the layer's top bone */
const getLayerBones = (bones: THREE.Bone[]) => {
  const top = bones.find((bone) => bone.name === LAYER_TOP_BONE_NAME);
  if (!top) throw new Error(`Animation bench: no bone "${LAYER_TOP_BONE_NAME}".`);
  const layer = new Set<string>();
  top.traverse((object) => {
    if ((object as THREE.Bone).isBone) layer.add(object.name);
  });
  return layer;
};

/**
 * Binds the clips to the character's skeleton by bone name: three's clips for the mixer and the
 * spike's from the same tracks (`root`'s left out on both, the layer clip filtered to the layer's
 * bones on both).
 * @throws for a clip of `BENCH_CLIP_NAMES` the library lacks, or a character without a skin
 */
export const bindBenchData = (character: GLTF, library: GLTF): BenchData => {
  const template = character.scene;
  const { bones } = findSkeleton(template);
  const boneNames = bones.map((bone) => bone.name);
  const boneIndex = new Map(boneNames.map((name, i) => [name, i]));
  const parents = Int16Array.from(bones, (bone) => bones.indexOf(bone.parent as THREE.Bone));
  const depth = (i: number): number => (parents[i] < 0 ? 0 : 1 + depth(parents[i]));
  const order = Int16Array.from(bones.keys()).sort((a, b) => depth(a) - depth(b));
  const restTRS = new Float32Array(bones.length * TRS_FLOATS);
  bones.forEach((bone, i) => {
    bone.position.toArray(restTRS, i * TRS_FLOATS);
    bone.quaternion.toArray(restTRS, i * TRS_FLOATS + 3);
    bone.scale.toArray(restTRS, i * TRS_FLOATS + 7);
  });
  const layerBones = getLayerBones(bones);
  const layerMask = new Float32Array(bones.length);
  const layerShare = MIXER_LAYER_WEIGHT / (MIXER_LAYER_WEIGHT + 1);

  let droppedTracks = 0;
  const mixerClips: THREE.AnimationClip[] = [];
  const spikeClips: { duration: number; tracks: SpikeTrack[] }[] = [];
  BENCH_CLIP_NAMES.forEach((name, c) => {
    const clip = library.animations.find((animation) => animation.name === name);
    if (!clip) throw new Error(`Animation bench: no clip "${name}" in the library.`);
    const kept: THREE.KeyframeTrack[] = [];
    const tracks: SpikeTrack[] = [];
    for (const track of clip.tracks) {
      const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(track.name);
      const bone = boneIndex.get(nodeName);
      const path = PATHS[propertyName];
      if (nodeName === ROOT_BONE_NAME) continue;
      if (bone === undefined || path === undefined) {
        droppedTracks++;
        continue;
      }
      if (c === LAYER_CLIP && !layerBones.has(nodeName)) continue;
      if (c === LAYER_CLIP) layerMask[bone] = layerShare;
      kept.push(track);
      tracks.push({
        bone,
        path,
        step: track.getInterpolation() === THREE.InterpolateDiscrete,
        times: track.times as Float32Array,
        values: track.values as Float32Array,
      });
    }
    mixerClips.push(new THREE.AnimationClip(name, clip.duration, kept));
    spikeClips.push({ duration: clip.duration, tracks });
  });

  return {
    template,
    boneNames,
    parents,
    order,
    mixerClips,
    rig: { boneCount: bones.length, restTRS },
    spikeClips: createSpikeClips(spikeClips),
    layerMask,
    droppedTracks,
  };
};

/** A clone of the character with its path's state. Its root's world matrix is set here: it never
 * moves. */
export const createBenchCharacter = (
  data: BenchData,
  index: number,
  path: BenchPath,
  position: THREE.Vector3
): BenchCharacter => {
  const root = cloneSkinned(data.template);
  root.position.copy(position);
  root.updateMatrixWorld(true);
  root.traverse((object) => {
    object.frustumCulled = false;
  });
  const { bones } = findSkeleton(root);
  const character: BenchCharacter = {
    index,
    root,
    bones,
    mixer: null,
    actions: [],
    spike: null,
    writesBones: path === 'EVAL',
  };
  if (path === 'MIXER') {
    const mixer = new THREE.AnimationMixer(root);
    character.mixer = mixer;
    character.actions = data.mixerClips.map((clip) => {
      const action = mixer.clipAction(clip);
      action.setEffectiveWeight(0);
      action.play();
      return action;
    });
    // The clock starts at 0: each action at its instance's offset
    const weights = createBenchWeights();
    weights.time = 0;
    computeBenchWeights('FULL', index, weights);
    character.actions.forEach((action, c) => {
      action.time = getBenchClipTime(data.mixerClips[c].duration, 0, weights.timeOffset);
    });
  } else if (path === 'EVAL' || path === 'EVAL_DIRECT') {
    character.spike = createSpikeInstance(data.rig, data.spikeClips);
  }
  if (path === 'EVAL_DIRECT') {
    // The bones' matrices are this module's: three's traversal composes and multiplies none
    for (const bone of bones) {
      bone.matrixAutoUpdate = false;
      bone.matrixWorldAutoUpdate = false;
    }
  }
  return character;
};

/** Removes a character from its parent and stops its mixer (the clone shares the template's
 * geometries and materials, which the scene's exit disposes) */
export const deleteBenchCharacter = (character: BenchCharacter) => {
  character.mixer?.stopAllAction();
  character.mixer?.uncacheRoot(character.root);
  character.root.removeFromParent();
};

/** MIXER: the weights onto the actions (the layer's at MIXER_LAYER_WEIGHT), then the mixer's
 * update by `weights.dt` (0 poses at the actions' current times). */
export const animateMixerCharacter = (character: BenchCharacter, weights: BenchWeights) => {
  const { actions, mixer } = character;
  for (let c = 0; c < actions.length; c++) {
    const w = weights.weights[c];
    actions[c].setEffectiveWeight(c === LAYER_CLIP ? w * MIXER_LAYER_WEIGHT : w);
  }
  mixer!.update(weights.dt);
};

const clipTimes = new Float32Array(BENCH_CLIP_NAMES.length);

/** EVAL and EVAL_DIRECT: the spike's pose at the clock time (`weights.time`), and EVAL's into the
 * bones' TRS */
export const animateSpikeCharacter = (
  data: BenchData,
  character: BenchCharacter,
  weights: BenchWeights
) => {
  // getBenchClipTime inlined: its double result would be boxed if V8 didn't inline it
  const shifted = weights.time + weights.timeOffset;
  for (let c = 0; c < data.spikeClips.length; c++) {
    const duration = data.spikeClips[c].duration;
    clipTimes[c] = duration > 0 ? shifted % duration : 0;
  }
  const spike = character.spike!;
  evaluateSpikePose(
    data.rig,
    data.spikeClips,
    spike,
    clipTimes,
    weights.weights,
    LAYER_CLIP,
    data.layerMask
  );
  if (!character.writesBones) return;
  const { pose } = spike;
  const { bones } = character;
  for (let b = 0; b < bones.length; b++) {
    const o = b * TRS_FLOATS;
    const bone = bones[b];
    bone.position.set(pose[o], pose[o + 1], pose[o + 2]);
    bone.quaternion.set(pose[o + 3], pose[o + 4], pose[o + 5], pose[o + 6]);
    bone.scale.set(pose[o + 7], pose[o + 8], pose[o + 9]);
  }
};

const _position = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _local = new THREE.Matrix4();

/** EVAL_DIRECT's matrices: each bone's world matrix from the spike's pose, parents first, a top
 * bone's from its parent object's (static: set at the character's creation) */
export const writeSpikeBoneMatrices = (data: BenchData, character: BenchCharacter) => {
  const pose = character.spike!.pose;
  const { bones } = character;
  const { order, parents } = data;
  for (let i = 0; i < order.length; i++) {
    const b = order[i];
    const o = b * TRS_FLOATS;
    _position.set(pose[o], pose[o + 1], pose[o + 2]);
    _quaternion.set(pose[o + 3], pose[o + 4], pose[o + 5], pose[o + 6]);
    _scale.set(pose[o + 7], pose[o + 8], pose[o + 9]);
    _local.compose(_position, _quaternion, _scale);
    const parent = parents[b] >= 0 ? bones[parents[b]] : bones[b].parent;
    if (parent) bones[b].matrixWorld.multiplyMatrices(parent.matrixWorld, _local);
    else bones[b].matrixWorld.copy(_local);
  }
};

/** A path's largest gap (metres) from the mixer's bones (ENGINE's workload part: from EVAL's,
 * the same method; null where it isn't measured) */
export type BenchPoseGap = { eval: number; evalDirect: number; engine: number | null };

/** One pose of the check: its part, the clock time and the clips' offset, their weights, and the
 * mixer's and EVAL's bones' world positions there (x, y, z a bone, `boneNames`' order), for
 * ENGINE's check (`animationBenchEngine.ts`), which poses an instance a frame */
export type BenchCheckPose = {
  part: 'exact' | 'workload';
  time: number;
  timeOffset: number;
  weights: Float32Array;
  mixer: Float32Array;
  spike: Float32Array;
};

/** The pose check: `exact` where the mixer's pose and the spike's agree mathematically (one clip,
 * or two at 50/50, on the clips' keys), `workload` on the workload's poses, which differ by the
 * method: the mixer's successive slerps aren't linear in the weights, and between two keys it
 * slerps where the spike nlerps (2.5 mm on `Jog_Fwd_Loop`, whose knee turns 61° in a key) */
export type BenchPoseCheck = { exact: BenchPoseGap; workload: BenchPoseGap; poses: number };

/** The bench's bars for the pose check: under them, a path does the mixer's work */
export const POSE_CHECK_LIMITS = { exact: 0.0001, workload: 0.025 };

const CHECK_INSTANCES = [0, 1, 2, 3];
const CHECK_TIMES = [0, 0.4, 1.1, 1.7, 2.3, 3.6, 4.2, 5.9, 7.3, 9.8];
/** The clips' keys are 1/30 s apart (the asset pipeline's resampling) and their durations whole
 * frames: the exact part's times, at no offset, land on keys */
const KEY_RATE = 30;
/** The exact part's clip pairs at 50/50 (walk and jog directions; the layer at 50/50 with Idle on
 * its bones would be the mixer's 100 / 101, so it's left to the workload part) */
const EXACT_PAIRS = [
  [1, 5],
  [3, 7],
  [1, 3],
  [9, 13],
  [0, 2],
];

/**
 * Poses check clones (outside the scene) at the same inputs on the mixer and on the spike, and
 * measures the bones' world positions' largest gap (`BenchPoseCheck`): the same work, so a cheaper
 * path isn't cheaper by doing less. Each pose is added to `keptPoses` when given (ENGINE's check).
 */
export const checkBenchPoses = (
  data: BenchData,
  workload: BenchWorkload,
  keptPoses?: BenchCheckPose[]
): BenchPoseCheck => {
  const origin = new THREE.Vector3();
  const mixer = createBenchCharacter(data, 0, 'MIXER', origin);
  const spike = createBenchCharacter(data, 0, 'EVAL', origin);
  const direct = createBenchCharacter(data, 0, 'EVAL_DIRECT', origin);
  const weights = createBenchWeights();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const result: BenchPoseCheck = {
    exact: { eval: 0, evalDirect: 0, engine: null },
    workload: { eval: 0, evalDirect: 0, engine: null },
    poses: 0,
  };
  const keep = (part: BenchCheckPose['part'], time: number) => {
    const pose: BenchCheckPose = {
      part,
      time,
      timeOffset: weights.timeOffset,
      weights: weights.weights.slice(),
      mixer: new Float32Array(mixer.bones.length * 3),
      spike: new Float32Array(spike.bones.length * 3),
    };
    for (let bone = 0; bone < mixer.bones.length; bone++) {
      a.setFromMatrixPosition(mixer.bones[bone].matrixWorld).toArray(pose.mixer, bone * 3);
      b.setFromMatrixPosition(spike.bones[bone].matrixWorld).toArray(pose.spike, bone * 3);
    }
    keptPoses!.push(pose);
  };
  const measure = (time: number, gap: BenchPoseGap, part: BenchCheckPose['part']) => {
    mixer.actions.forEach((action, c) => {
      action.time = getBenchClipTime(data.mixerClips[c].duration, time, weights.timeOffset);
    });
    weights.time = time;
    weights.dt = 0;
    animateMixerCharacter(mixer, weights);
    mixer.root.updateMatrixWorld(true);
    animateSpikeCharacter(data, spike, weights);
    spike.root.updateMatrixWorld(true);
    animateSpikeCharacter(data, direct, weights);
    writeSpikeBoneMatrices(data, direct);
    for (let bone = 0; bone < mixer.bones.length; bone++) {
      a.setFromMatrixPosition(mixer.bones[bone].matrixWorld);
      b.setFromMatrixPosition(spike.bones[bone].matrixWorld);
      gap.eval = Math.max(gap.eval, a.distanceTo(b));
      b.setFromMatrixPosition(direct.bones[bone].matrixWorld);
      gap.evalDirect = Math.max(gap.evalDirect, a.distanceTo(b));
    }
    if (keptPoses) keep(part, time);
    result.poses++;
  };
  for (const index of CHECK_INSTANCES) {
    for (const time of CHECK_TIMES) {
      const keyTime = Math.round((time + index) * KEY_RATE) / KEY_RATE;
      weights.time = keyTime;
      computeBenchWeights('SINGLE', index, weights);
      weights.timeOffset = 0;
      measure(keyTime, result.exact, 'exact');
      for (const [first, second] of EXACT_PAIRS) {
        weights.weights.fill(0);
        weights.weights[first] = 0.5;
        weights.weights[second] = 0.5;
        measure(keyTime, result.exact, 'exact');
      }
      weights.time = time;
      computeBenchWeights(workload, index, weights);
      measure(time, result.workload, 'workload');
    }
  }
  for (const character of [mixer, spike, direct]) deleteBenchCharacter(character);
  return result;
};
