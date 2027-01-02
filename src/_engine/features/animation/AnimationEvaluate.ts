// The animation runtime's evaluator (p382 Phase 3 step 2, E5, E7): each frame, every animated
// instance's clips advance by the animation clock (fades, loops, ping-pongs, ends), are sampled
// and blended into its pose (`PoseBlend.ts`), and its bones' matrices and its pieces' poses are
// written from the pose (Phase 4: a prop's pieces at render time).
// In the instance spawn's lazy chunk with the clip lookup: `AnimationRuntime.ts` puts both (and
// the step's evaluator, `AnimationStep.ts`) in the animation runtime, which `AnimationSpawn.ts`
// sets before it makes the first instance. Three-free (its types only).
//
// Nothing allocates per frame: the instances are arrays (`getAnimationInstances`), a clip's
// binding is made once per clip and rig, the clip events are queued into reused slots, and the
// frame's delta reaches the playbacks through `stepDelta` (a double passed to a function V8
// doesn't inline is boxed: Phase 0).
//
// Over 800 lines: the frame's loop and each instance's gates (the player's, the graph's, animation
// LOD's, a ragdoll's and a dead one's, p406) read together here; split, the order they're taken in
// would be spread over files.
import type * as THREE from 'three/webgpu';
import type { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { getImportedAnimation } from '../../kernel/assets/import/ImportRegistry';
import { lwarn } from '../../utils/Logger';
import { findSceneRigRoles } from './graph/AnimGraphSceneData';
import {
  emitAnimationNotify,
  hasAnimationNotifyListeners,
  isNotifyPassed,
  NOTIFY_SPAN,
  type AnimationNotifyEvent,
} from './AnimationNotifies';
import { emitAnimationClipEvent, hasAnimationClipListeners, PLAYBACK } from './AnimationPlayer';
import {
  beginAnimationLodFrame,
  gateAnimationLod,
  LOD_GATE,
  LOD_NUMBER,
  updateAnimationLod,
  type AnimationLodState,
} from './AnimationLod';
import { ANIMATION_COUNT, animationFrameCounts } from './AnimationStats';
import {
  getAnimationClock,
  type AnimationClock,
  type AnimationInstances,
  type AnimationRuntime,
} from './AnimationSystem';
import {
  PRESENTATION,
  type AnimationClipEvent,
  type AnimationData,
  type AnimationRig,
  type ClipPlayback,
} from './AnimationTypes';
import type { TransferableClip } from './AnimationGLTF';
import { bindClip, type BoundClip } from './ClipBinding';
import { readClipBuffer } from './ClipFormat';
import { ANIM_EVALUATED, getAnimGraphRuntime } from './graph/AnimGraphSeam';
import { getRagdollRuntime } from './ragdoll/RagdollSeam';
import { RAGDOLL_NUMBER } from './ragdoll/RagdollTypes';
import { updateAnimationBounds } from './AnimationBounds';
import { computeRigWorldMatrices, multiplyMatrices } from './RigMatrices';
import {
  accumulateClip,
  createPoseAccumulator,
  POSE_INPUT,
  resetPoseAccumulator,
  resolvePose,
} from './PoseBlend';

const MATRIX_FLOATS = 16;
/**
 * A clip event's kind in the frame's queue: a loop's wrap or a ping-pong's turn.
 * @internal
 */
export const EVENT_LOOP = 0;
/**
 * A clip event's kind in the frame's queue: a `ONCE` clip's end.
 * @internal
 */
export const EVENT_END = 1;

// p382 Phase 5's bench: copying the matrices into three's arrays cost 1.5 µs a character of a
// one-clip pose's 8.8
/**
 * Makes each bone's `matrixWorld` a view of its 16 floats of `worldMatrices` (the spawn's, once),
 * so the evaluator's write is the bones' too, with no copy. Three's skinning only reads them by
 * index, and nothing of three's writes them (the spawn's bind matrix and inverses are given, the
 * bones' auto updates off).
 * @internal
 */
export const viewBoneMatrices = (bones: readonly THREE.Bone[], worldMatrices: Float32Array) => {
  for (let i = 0; i < bones.length; i++) {
    const view = worldMatrices.subarray(i * MATRIX_FLOATS, (i + 1) * MATRIX_FLOATS);
    bones[i].matrixWorld.elements = view as unknown as THREE.Matrix4Tuple;
  }
};

/**
 * Writes an instance's bones' matrices from its pose: the rig's world matrices (in the instance
 * root's space) into `worldMatrices`, which each bone's `matrixWorld` is a view of
 * (`viewBoneMatrices`), and counts the write (`matricesVersion`), so its skeletons write their
 * skins' matrices when next drawn (the spawn's `useSkinMatrixUpdate`). Anything writing
 * `worldMatrices` goes through it.
 * @internal
 */
export const writeBoneMatrices = (data: AnimationData) => {
  computeRigWorldMatrices(data.rig.parents, data.pose, data.worldMatrices);
  data.matricesVersion++;
};

/** A piece's matrix in the root's space, then in the world's */
const pieceMatrix = new Float32Array(MATRIX_FLOATS);
const worldPieceMatrix = new Float32Array(MATRIX_FLOATS);

/** Whether the root's world matrix differs from the one the pieces were last posed under */
const hasRootMoved = (rootMatrix: Float32Array, elements: ArrayLike<number>) => {
  for (let i = 0; i < MATRIX_FLOATS; i++) {
    if (rootMatrix[i] !== Math.fround(elements[i])) return true;
  }
  return false;
};

/**
 * Writes an instance's pieces' poses from its rig's matrices (`worldMatrices`), but those with a
 * body: each its anchor's matrix × its offset, in the root's space for a piece in the root (a grouped spawn), else × the
 * root's world matrix (updated first, its parents too), into its Object3D and its `TRANSFORM`
 * (gameplay code's pose; the next `MAIN` copy writes the same values).
 * @internal
 */
export const writePieces = (data: AnimationData, world: ECSWorld) => {
  const { pieces, worldMatrices, root, rootMatrix } = data;
  const store = world.getTypedTransformStore();
  const transforms = store ? null : world.getStorage(ComponentType.TRANSFORM);
  let rootElements: ArrayLike<number> | null = null;
  for (let i = 0; i < pieces.length; i++) {
    const { entityId, object, anchor, offset, isInRoot, body } = pieces[i];
    // A body piece's mesh follows its body (the physics sync and interpolation)
    if (body || !world.isAlive(entityId)) continue;
    multiplyMatrices(worldMatrices, anchor * MATRIX_FLOATS, offset, 0, pieceMatrix, 0);
    let matrix = pieceMatrix;
    if (!isInRoot) {
      if (!rootElements) {
        root.updateWorldMatrix(true, false);
        rootElements = root.matrixWorld.elements;
        rootMatrix.set(rootElements);
      }
      multiplyMatrices(rootElements, 0, pieceMatrix, 0, worldPieceMatrix, 0);
      matrix = worldPieceMatrix;
    }
    object.matrix.fromArray(matrix);
    object.matrix.decompose(object.position, object.quaternion, object.scale);
    const { position: p, quaternion: q, scale: sc } = object;
    if (store) {
      const slot = store.getSlot(entityId);
      if (slot === -1) continue;
      store.setPosition(slot, p.x, p.y, p.z);
      store.setQuaternion(slot, q.x, q.y, q.z, q.w);
      store.setScale(slot, sc.x, sc.y, sc.z);
      continue;
    }
    const transform = transforms?.get(entityId);
    if (!transform) continue;
    transform.position.copy(p);
    transform.quaternion.copy(q);
    transform.scale.copy(sc);
    transform.setDirty();
  }
};

/**
 * The skinned meshes' transform in the root a presentation's values make, written by
 * `writePresentationTransform`: a position (x, y, z), a rotation (x, y, z, w) and a uniform scale.
 * @internal
 */
export const presentationTransform = new Float64Array(8);

/**
 * The skinned meshes' transform in the root from a presentation's values into
 * `presentationTransform`: the drift's move + the tilt × the mount's place, turned by the tilt ×
 * the mount's and the drift's yaws, at the mount's scale. A `FOOT_LOCK` composes the visual's
 * world transform from it.
 * @internal
 */
export const writePresentationTransform = (values: Float64Array) => {
  const out = presentationTransform;
  if (values[PRESENTATION.RAGDOLL] > 0) {
    // A ragdoll's place (p406 K10): under its pelvis (or held in the world after a stop), the
    // mount's scale, no drift or tilt
    out[0] = values[PRESENTATION.RAGDOLL_X];
    out[1] = values[PRESENTATION.RAGDOLL_Y];
    out[2] = values[PRESENTATION.RAGDOLL_Z];
    out[3] = values[PRESENTATION.RAGDOLL_QX];
    out[4] = values[PRESENTATION.RAGDOLL_QY];
    out[5] = values[PRESENTATION.RAGDOLL_QZ];
    out[6] = values[PRESENTATION.RAGDOLL_QW];
    out[7] = values[PRESENTATION.SCALE];
    return;
  }
  // The tilt (a unit quaternion) turns the mount's place about the root's origin, then its yaw
  const tx = values[PRESENTATION.TILT_X];
  const ty = values[PRESENTATION.TILT_Y];
  const tz = values[PRESENTATION.TILT_Z];
  const tw = values[PRESENTATION.TILT_W];
  const mx = values[PRESENTATION.X];
  const my = values[PRESENTATION.Y];
  const mz = values[PRESENTATION.Z];
  // v + 2w (t × v) + 2 t × (t × v)
  const cx = 2 * (ty * mz - tz * my);
  const cy = 2 * (tz * mx - tx * mz);
  const cz = 2 * (tx * my - ty * mx);
  out[0] = mx + tw * cx + (ty * cz - tz * cy) + values[PRESENTATION.DRIFT_X];
  out[1] = my + tw * cy + (tz * cx - tx * cz) + values[PRESENTATION.DRIFT_Y];
  out[2] = mz + tw * cz + (tx * cy - ty * cx) + values[PRESENTATION.DRIFT_Z];
  const half = (values[PRESENTATION.YAW] + values[PRESENTATION.DRIFT_YAW]) / 2;
  const sy = Math.sin(half);
  const cw = Math.cos(half);
  // tilt × yaw
  out[3] = tx * cw - tz * sy;
  out[4] = ty * cw + tw * sy;
  out[5] = tz * cw + tx * sy;
  out[6] = tw * cw - ty * sy;
  out[7] = values[PRESENTATION.SCALE];
};

/**
 * Writes an instance's presentation (its mount and drift) into its skinned meshes' transforms in
 * the root: their Object3Ds, for this frame, and their `TRANSFORM`s, the pose gameplay reads.
 * @internal
 */
export const writePresentation = (data: AnimationData, world: ECSWorld) => {
  const presentation = data.presentation!;
  presentation.dirty = false;
  writePresentationTransform(presentation.values);
  const out = presentationTransform;
  const x = out[0];
  const y = out[1];
  const z = out[2];
  const qx = out[3];
  const qy = out[4];
  const qz = out[5];
  const qw = out[6];
  const scale = out[7];
  const store = world.getTypedTransformStore();
  const transforms = store ? null : world.getStorage(ComponentType.TRANSFORM);
  const { meshEntityIds } = data;
  for (let i = 0; i < meshEntityIds.length; i++) {
    const entityId = meshEntityIds[i];
    const object = world.getComponent(entityId, ComponentType.OBJECT3D)?.value;
    if (!object) continue;
    object.position.set(x, y, z);
    object.quaternion.set(qx, qy, qz, qw);
    object.scale.set(scale, scale, scale);
    if (store) {
      const slot = store.getSlot(entityId);
      if (slot === -1) continue;
      store.setPosition(slot, x, y, z);
      store.setQuaternion(slot, qx, qy, qz, qw);
      store.setScale(slot, scale, scale, scale);
      continue;
    }
    const transform = transforms?.get(entityId);
    if (!transform) continue;
    transform.position.copy(object.position);
    transform.quaternion.copy(object.quaternion);
    transform.scale.copy(object.scale);
    transform.setDirty();
  }
};

/** Whether an idle instance's root moved since its world-space pieces were posed (they're top
 * level entities: moving the root doesn't move them) */
const hasPieceRootMoved = (data: AnimationData) => {
  if (!data.hasWorldPieces) return false;
  data.root.updateWorldMatrix(true, false);
  return hasRootMoved(data.rootMatrix, data.root.matrixWorld.elements);
};

/**
 * Writes an instance's morph target weights into its morph meshes' `morphTargetInfluences` (each
 * its node's).
 * @internal
 */
export const writeMorphWeights = (data: AnimationData) => {
  const { morphMeshes, morphWeights } = data;
  const { morphOffsets } = data.rig;
  for (let m = 0; m < morphMeshes.length; m++) {
    const { node, mesh } = morphMeshes[m];
    const influences = mesh.morphTargetInfluences!;
    const offset = morphOffsets[node];
    const count = Math.min(morphOffsets[node + 1] - offset, influences.length);
    for (let k = 0; k < count; k++) influences[k] = morphWeights[offset + k];
  }
};

/** A clip bound per rig it plays on (an import's instances share their rig) */
const boundClips = new WeakMap<AnimationRig, WeakMap<TransferableClip, BoundClip>>();

/**
 * A playback's clip bound to the instance's rig: from the cache, else bound now (the rig's
 * missing bones warned once).
 * @internal
 */
export const getBoundClip = (playback: ClipPlayback, data: AnimationData) => {
  let byClip = boundClips.get(data.rig);
  if (!byClip) boundClips.set(data.rig, (byClip = new WeakMap()));
  let bound = byClip.get(playback.clip);
  if (bound) return bound;
  bound = bindClip(readClipBuffer(playback.clip.buffer), playback.animation.rig, data.rig);
  byClip.set(playback.clip, bound);
  const clip = `animation: clip "${playback.clip.name}" of "${playback.importId}"`;
  if (bound.missingBones.length) {
    lwarn(
      `${clip} moves ${bound.missingBones.length} node(s) the rig of "${data.importId}" lacks (left out): ${bound.missingBones.join(', ')}.`
    );
  }
  if (bound.morphMismatches.length) {
    lwarn(
      `${clip} weighs morph targets the rig of "${data.importId}" has another count of (left out): ${bound.morphMismatches.join(', ')}.`
    );
  }
  return bound;
};

const acc = createPoseAccumulator();
/**
 * The advance the playbacks move by, in seconds: the frame's (the animation clock's delta), or a
 * simulated instance's step (the fixed timestep, `AnimationStep.ts`).
 * @internal
 */
export const stepDelta = new Float64Array(1);

/**
 * A playback's advance this frame on its clip's phase, for its notifies (`NOTIFY_SPAN`).
 * @internal
 */
export const notifySpan = new Float64Array(5);

// The frame's clip events and notifies, dispatched once every instance is posed (a listener may
// change the playbacks); the slots are reused
const eventEntityIds: number[] = [];
const eventPlaybacks: ClipPlayback[] = [];
const eventTypes: number[] = [];
let eventCount = 0;
const event: AnimationClipEvent = { type: 'LOOP', entityId: -1, importId: '', clip: '' };
const notifyEntityIds: number[] = [];
const notifyInstances: AnimationData[] = [];
const notifyPlaybacks: ClipPlayback[] = [];
const notifyIndices: number[] = [];
/** Each queued notify's clip weight (a typed array: no boxed double), grown by doubling */
let notifyWeights = new Float64Array(16);
let notifyCount = 0;
const notifyEvent: AnimationNotifyEvent = {
  notify: '',
  notifyId: -1,
  time: 0,
  weight: 0,
  boneIndex: -1,
  entityId: -1,
  importId: '',
  clip: '',
};
const warnedNotifyBones = new Set<string>();

/**
 * Queues a clip event ({@link EVENT_LOOP} or {@link EVENT_END}) of a playback, told after the
 * frame's last instance.
 * @internal
 */
export const queueEvent = (entityId: number, playback: ClipPlayback, type: number) => {
  eventEntityIds[eventCount] = entityId;
  eventPlaybacks[eventCount] = playback;
  eventTypes[eventCount] = type;
  eventCount++;
};

/**
 * Queues the notifies of a playback its advance passed (`notifySpan`), in the direction it
 * played, those the weight they're told at (`notifySpan[WEIGHT]`) is over.
 * @internal
 */
export const queueNotifies = (entityId: number, playback: ClipPlayback, data: AnimationData) => {
  const { notifies } = playback;
  const count = notifies.times.length;
  const weight = notifySpan[NOTIFY_SPAN.WEIGHT];
  const isForward = notifySpan[NOTIFY_SPAN.TO] >= notifySpan[NOTIFY_SPAN.FROM];
  for (let i = 0; i < count; i++) {
    const n = isForward ? i : count - 1 - i;
    if (!(weight > notifies.minWeights[n]) || !isNotifyPassed(notifies, n, notifySpan)) continue;
    if (notifyCount === notifyWeights.length) {
      const grown = new Float64Array(notifyCount * 2);
      grown.set(notifyWeights);
      notifyWeights = grown;
    }
    notifyEntityIds[notifyCount] = entityId;
    notifyInstances[notifyCount] = data;
    notifyPlaybacks[notifyCount] = playback;
    notifyIndices[notifyCount] = n;
    notifyWeights[notifyCount] = weight;
    notifyCount++;
  }
};

/** Notifies' bone indices shared by every playback of a clip registration (its `bones` list) on
 * a rig with a role map (the rig itself without one): resolved once per rig, not per instance */
const notifyBoneCache = new WeakMap<
  readonly (string | null)[],
  WeakMap<AnimationRig, WeakMap<object, Int32Array>>
>();

/** Resolves a notify list's bones on a rig: a bone name, else a role of the role map */
const resolveNotifyBones = (
  bones: readonly (string | null)[],
  data: AnimationData,
  roles: Readonly<Record<string, string>> | undefined,
  clip: string
) => {
  const { names } = data.rig;
  const indices = new Int32Array(bones.length);
  for (let i = 0; i < bones.length; i++) {
    const bone = bones[i];
    let index = bone === null ? -1 : names.indexOf(bone);
    const role = bone === null ? undefined : roles?.[bone];
    if (index < 0 && role !== undefined) index = names.indexOf(role);
    indices[i] = index;
    if (bone === null || index >= 0) continue;
    const key = `${data.importId}\n${bone}`;
    if (warnedNotifyBones.has(key)) continue;
    warnedNotifyBones.add(key);
    lwarn(
      `animation notifies: "${data.importId}" has no bone "${bone}" (nor a role of its graph or its import's rig naming one): a notify of "${clip}" is told without it.`
    );
  }
  return indices;
};

/** A playback's notifies' bone indices in its instance's rig (a bone name, else a role of the
 * instance's graph, or without one of its import's rig in the scene's data: a clip the player
 * plays), kept on the playback until the clip's notifies are registered again */
const getNotifyBones = (data: AnimationData, playback: ClipPlayback) => {
  const { bones } = playback.notifies;
  if (playback.notifyBones && playback.notifyBonesOf === bones) return playback.notifyBones;
  const roles = (data.graph ? data.graph.roles : findSceneRigRoles(data.importId)) as
    | Readonly<Record<string, string>>
    | undefined;
  let byRig = notifyBoneCache.get(bones);
  if (!byRig) notifyBoneCache.set(bones, (byRig = new WeakMap()));
  let byRoles = byRig.get(data.rig);
  if (!byRoles) byRig.set(data.rig, (byRoles = new WeakMap()));
  const rolesKey = roles ?? data.rig;
  let indices = byRoles.get(rolesKey);
  if (!indices) {
    indices = resolveNotifyBones(bones, data, roles, playback.clip.name);
    byRoles.set(rolesKey, indices);
  }
  playback.notifyBones = indices;
  playback.notifyBonesOf = bones;
  return indices;
};

const emitNotifies = () => {
  const count = notifyCount;
  notifyCount = 0;
  for (let i = 0; i < count; i++) {
    const playback = notifyPlaybacks[i];
    const n = notifyIndices[i];
    const { notifies } = playback;
    notifyEvent.notify = notifies.names[n];
    notifyEvent.notifyId = notifies.ids[n];
    notifyEvent.time = notifies.times[n];
    notifyEvent.weight = notifyWeights[i];
    notifyEvent.boneIndex =
      notifies.bones[n] === null ? -1 : getNotifyBones(notifyInstances[i], playback)[n];
    notifyEvent.entityId = notifyEntityIds[i];
    notifyEvent.importId = playback.importId;
    notifyEvent.clip = playback.clip.name;
    emitAnimationNotify(notifyEvent);
  }
  // Not kept past the frame
  for (let i = 0; i < count; i++) {
    notifyPlaybacks[i] = undefined as unknown as ClipPlayback;
    notifyInstances[i] = undefined as unknown as AnimationData;
  }
};

const emitEvents = () => {
  const count = eventCount;
  eventCount = 0;
  for (let i = 0; i < count; i++) {
    event.type = eventTypes[i] === EVENT_END ? 'END' : 'LOOP';
    event.entityId = eventEntityIds[i];
    event.importId = eventPlaybacks[i].importId;
    event.clip = eventPlaybacks[i].clip.name;
    emitAnimationClipEvent(event);
  }
  // Not kept past the frame
  for (let i = 0; i < count; i++) eventPlaybacks[i] = undefined as unknown as ClipPlayback;
};

/** Advances a playback's time by `stepDelta` by its loop mode (a ping-pong's on a phase of twice
 * its duration: forward, then back), its span on that phase into `notifySpan`. Returns -1, or the
 * event it reached. */
const advanceTime = (playback: ClipPlayback) => {
  const values = playback.values;
  const duration = values[PLAYBACK.DURATION];
  notifySpan[NOTIFY_SPAN.FROM] = 0;
  notifySpan[NOTIFY_SPAN.TO] = 0;
  notifySpan[NOTIFY_SPAN.DURATION] = duration;
  if (playback.ended || !(duration > 0)) return -1;
  const step = values[PLAYBACK.SPEED] * stepDelta[0];
  const time = values[PLAYBACK.TIME];

  if (playback.loop === 'LOOP') {
    const next = time + step;
    notifySpan[NOTIFY_SPAN.FROM] = time;
    notifySpan[NOTIFY_SPAN.TO] = next;
    notifySpan[NOTIFY_SPAN.PERIOD] = duration;
    if (next >= 0 && next < duration) {
      values[PLAYBACK.TIME] = next;
      return -1;
    }
    values[PLAYBACK.TIME] = ((next % duration) + duration) % duration;
    return EVENT_LOOP;
  }

  if (playback.loop === 'PING_PONG') {
    const period = duration + duration;
    const phase = values[PLAYBACK.DIRECTION] > 0 ? time : period - time;
    const next = phase + step;
    notifySpan[NOTIFY_SPAN.FROM] = phase;
    notifySpan[NOTIFY_SPAN.TO] = next;
    notifySpan[NOTIFY_SPAN.PERIOD] = period;
    const wrapped = ((next % period) + period) % period;
    const isForward = wrapped <= duration;
    values[PLAYBACK.TIME] = isForward ? wrapped : period - wrapped;
    values[PLAYBACK.DIRECTION] = isForward ? 1 : -1;
    // A turn: the phase crossed the end (duration) or the start (a period's multiple)
    return Math.floor(next / duration) !== Math.floor(phase / duration) ? EVENT_LOOP : -1;
  }

  // ONCE: to its end, or its start in reverse
  const next = time + step;
  notifySpan[NOTIFY_SPAN.FROM] = time;
  notifySpan[NOTIFY_SPAN.TO] = next < 0 ? 0 : next > duration ? duration : next;
  notifySpan[NOTIFY_SPAN.PERIOD] = 0;
  if (next >= duration && step > 0) {
    values[PLAYBACK.TIME] = duration;
    playback.ended = true;
    return EVENT_END;
  }
  if (next <= 0 && step < 0) {
    values[PLAYBACK.TIME] = 0;
    playback.ended = true;
    return EVENT_END;
  }
  values[PLAYBACK.TIME] = next < 0 ? 0 : next > duration ? duration : next;
  return -1;
};

/**
 * Advances an instance's playbacks by `stepDelta`: fades (a stopped one removed at 0) and times,
 * its events and notifies queued when anything listens (told at the frame's animation system).
 * @internal
 */
export const advancePlaybacks = (
  data: AnimationData,
  entityId: number,
  isListening: boolean,
  isNotifying: boolean
) => {
  const { playbacks } = data.player;
  for (let i = playbacks.length - 1; i >= 0; i--) {
    const playback = playbacks[i];
    const { values } = playback;
    const rate = values[PLAYBACK.FADE_RATE];
    if (rate !== 0) {
      const target = values[PLAYBACK.TARGET];
      let weight = values[PLAYBACK.WEIGHT] + rate * stepDelta[0];
      if (rate > 0 ? weight >= target : weight <= target) {
        weight = target;
        values[PLAYBACK.FADE_RATE] = 0;
      }
      values[PLAYBACK.WEIGHT] = weight;
    }
    if (playback.stopping && values[PLAYBACK.FADE_RATE] === 0) {
      // Faded out: removed, the ones after it moved up (the blend's order kept, no allocation)
      for (let j = i; j < playbacks.length - 1; j++) playbacks[j] = playbacks[j + 1];
      playbacks.pop();
      continue;
    }
    const reached = advanceTime(playback);
    if (reached >= 0 && isListening) queueEvent(entityId, playback, reached);
    if (isNotifying && playback.notifies.times.length) {
      notifySpan[NOTIFY_SPAN.WEIGHT] = values[PLAYBACK.WEIGHT];
      queueNotifies(entityId, playback, data);
    }
  }
};

/**
 * Samples an instance's playbacks into its pose and morph target weights.
 * @internal
 */
export const samplePose = (data: AnimationData) => {
  const { playbacks } = data.player;
  resetPoseAccumulator(acc, data.rig);
  const { input } = acc;
  for (let i = 0; i < playbacks.length; i++) {
    const playback = playbacks[i];
    const bound = playback.bound ?? (playback.bound = getBoundClip(playback, data));
    const { values } = playback;
    input[POSE_INPUT.TIME] = bound.start + values[PLAYBACK.TIME];
    input[POSE_INPUT.WEIGHT] = values[PLAYBACK.WEIGHT];
    input[POSE_INPUT.IN_PLACE] = playback.inPlace ? 1 : 0;
    accumulateClip(acc, bound);
  }
  resolvePose(acc, data.pose, data.morphWeights);
};

/** Writes an instance's bones, pieces and morph meshes from its pose */
const writePose = (data: AnimationData, world: ECSWorld) => {
  const ragdoll = data.ragdoll;
  // p406: a ragdoll showing blends the pose to its bodies' and writes the bones (the RAGDOLL
  // stage); a pooled VISUAL one keeps its bodies' shown poses (a start's velocities)
  if (ragdoll?.isPosing) getRagdollRuntime()!.applyPose(data, world);
  else writeBoneMatrices(data);
  if (ragdoll) getRagdollRuntime()?.recordPose(data, world);
  // p406 K11: bounds that follow the pose (a ragdoll's, setAnimationBounds')
  if (data.bounds) updateAnimationBounds(data, world);
  if (data.pieces.length) writePieces(data, world);
  if (data.morphMeshes.length) writeMorphWeights(data);
};

/** Runs an instance's graph and writes its pose, or off screen (`isAdvanceOnly`) advances it
 * without one (a hidden or advanced one only its pieces when its root moved): an
 * `ANIM_EVALUATED` */
const poseGraphInstance = (
  instance: AnimationData,
  entityId: number,
  world: ECSWorld,
  isListening: boolean,
  isNotifying: boolean,
  isAdvanceOnly: boolean
) => {
  const runtime = getAnimGraphRuntime();
  const result = runtime
    ? runtime.evaluate(world, instance, entityId, isListening, isNotifying, isAdvanceOnly)
    : ANIM_EVALUATED.HIDDEN;
  if (result !== ANIM_EVALUATED.POSED) {
    if (hasPieceRootMoved(instance)) writePieces(instance, world);
    return result;
  }
  writePose(instance, world);
  return result;
};

/** The frame's count of what the graph runtime did, by `ANIM_EVALUATED` */
const GRAPH_COUNTS: readonly number[] = [
  ANIMATION_COUNT.IDLE,
  ANIMATION_COUNT.POSED,
  ANIMATION_COUNT.ADVANCED,
];

/** An instance its animation LOD's rate holds this frame: its advance kept for its next
 * evaluation, its pose kept (a skin follows its root; world-space pieces are posed again when it
 * moved) */
const holdInstance = (instance: AnimationData, lod: AnimationLodState, world: ECSWorld) => {
  lod.numbers[LOD_NUMBER.PENDING] += stepDelta[0];
  if (hasPieceRootMoved(instance)) writePieces(instance, world);
  animationFrameCounts[ANIMATION_COUNT.HELD]++;
};

/** The advance the frames an animation LOD held kept, added to this evaluation's */
const takePendingAdvance = (lod: AnimationLodState) => {
  const pending = lod.numbers[LOD_NUMBER.PENDING];
  if (pending === 0) return;
  stepDelta[0] += pending;
  lod.numbers[LOD_NUMBER.PENDING] = 0;
};

// p406 Phase 5 (T6)
/** Whether an instance is dead and its ragdoll shows at weight 1: its body bones are the bodies',
 * so its graph or clips aren't run, only the ragdoll's stage (the carried bones keep their last
 * locals) */
const isDeadAtFullWeight = (instance: AnimationData) => {
  const ragdoll = instance.ragdoll;
  return (
    !!ragdoll &&
    !!instance.ragdollDeath &&
    ragdoll.isPosing &&
    (ragdoll.phase === 'ACTIVE' || ragdoll.phase === 'FROZEN') &&
    ragdoll.numbers[RAGDOLL_NUMBER.WEIGHT] >= 1
  );
};

/** One instance's advance and pose for the frame (`evaluateAnimation`'s), its frame's advance
 * from the world's clock */
const evaluateInstance = (
  world: ECSWorld,
  clock: AnimationClock,
  entityId: number,
  instance: AnimationData,
  isListening: boolean,
  isNotifying: boolean
) => {
  if (instance.presentation?.dirty) writePresentation(instance, world);
  const { player } = instance;
  // The debugger's slow motion and step (p384 G21): the instance's own advance
  const isStepping = player.paused && player.stepSeconds > 0;
  stepDelta[0] = isStepping ? player.stepSeconds : clock.delta * player.timeScale;
  // Its clock this frame, for its attachments' jiggles (p405 Phase 2), its LOD's held frames apart
  instance.frameAdvance[0] = player.paused && !isStepping ? 0 : stepDelta[0];
  // Posed at the steps (AnimationStep.ts)
  if (instance.isSimulated) return;
  // A dead ragdoll frozen where it lay (p406 Phase 5, T6): its pose held, nothing to do
  const ragdoll = instance.ragdoll;
  if (ragdoll?.phase === 'FROZEN' && ragdoll.isFrozenPosed) {
    player.stepSeconds = 0;
    if (hasPieceRootMoved(instance)) writePieces(instance, world);
    animationFrameCounts[ANIMATION_COUNT.IDLE]++;
    return;
  }
  // Its significance (p388 D8), after its presentation: its sphere is its skinned meshes'
  const lod = updateAnimationLod(instance, world);
  // Its animation LOD's gate (p388 D9, D10); the debugger's pause and step aren't gated
  let gate = player.paused ? LOD_GATE.EVALUATE : gateAnimationLod(lod, clock.frame);
  // On screen, a pose it must show now whatever its rate: a graph's first (its settle: new, or
  // shown again), or one changed or advanced off screen since (D8: no stale pose shows)
  if (
    gate === LOD_GATE.HOLD &&
    lod.isOnScreen &&
    (player.dirty || (instance.graph?.needsSettle ?? false))
  ) {
    gate = LOD_GATE.EVALUATE;
  }
  // Dead at weight 1 (T6): its ragdoll's stage alone, off screen too (its sphere follows the bodies)
  if (isDeadAtFullWeight(instance)) {
    player.stepSeconds = 0;
    if (gate === LOD_GATE.HOLD) {
      holdInstance(instance, lod, world);
      return;
    }
    writePose(instance, world);
    player.dirty = false;
    animationFrameCounts[ANIMATION_COUNT.POSED]++;
    return;
  }
  // A graph's instance: its graph runs every frame unless paused (its playbacks are the graph's)
  if (instance.graph) {
    const wantsPose = !player.paused || player.dirty || isStepping;
    if (wantsPose && gate === LOD_GATE.HOLD) {
      holdInstance(instance, lod, world);
      return;
    }
    if (!player.paused) takePendingAdvance(lod);
    const result = wantsPose
      ? poseGraphInstance(
          instance,
          entityId,
          world,
          isListening,
          isNotifying,
          gate === LOD_GATE.ADVANCE
        )
      : ANIM_EVALUATED.HIDDEN;
    // The graph's drift (p385 L18) shows in the frame it was evaluated
    if (instance.presentation?.dirty) writePresentation(instance, world);
    // An advance without a pose leaves it dirty: posed when next on screen, whatever plays
    player.dirty = result === ANIM_EVALUATED.ADVANCED;
    player.stepSeconds = 0;
    animationFrameCounts[GRAPH_COUNTS[result]]++;
    return;
  }
  player.stepSeconds = 0;
  const isMoving = (!player.paused || isStepping) && player.playbacks.length > 0;
  if (!isMoving && !player.dirty) {
    if (hasPieceRootMoved(instance)) writePieces(instance, world);
    animationFrameCounts[ANIMATION_COUNT.IDLE]++;
    return;
  }
  if (gate === LOD_GATE.HOLD) {
    holdInstance(instance, lod, world);
    return;
  }
  if (!player.paused) takePendingAdvance(lod);
  if (isMoving) advancePlaybacks(instance, entityId, isListening, isNotifying);
  if (gate === LOD_GATE.ADVANCE) {
    // Off screen (p388 D10): its playbacks alone; posed when next on screen
    if (hasPieceRootMoved(instance)) writePieces(instance, world);
    player.dirty = true;
    animationFrameCounts[ANIMATION_COUNT.ADVANCED]++;
    return;
  }
  samplePose(instance);
  writePose(instance, world);
  // A ragdoll showing is posed every frame, whatever plays
  player.dirty = instance.ragdoll?.isPosing === true;
  animationFrameCounts[ANIMATION_COUNT.POSED]++;
};

// p401 D3
/** Whether an instance's graph has an IK target reading another entity: it's posed after the
 * others, so it reads their poses of this frame */
const isLate = (instance: AnimationData) => (instance.graph?.lateTargets ?? 0) > 0;

/**
 * Advances every instance's clips by the world's animation clock and poses it (the animation
 * system, through the runtime). An instance with nothing playing, or paused, is skipped unless a
 * change wants it posed (`player.dirty`), or only its pieces are posed again when its root moved.
 * A simulated instance is left to the steps. An instance whose graph has an IK target on another
 * entity is posed after the rest. The clip events, notifies and graphs' action events
 * go out after the last instance (a simulated instance's queued at its steps too).
 * @internal
 */
export const evaluateAnimation = (world: ECSWorld, { entityIds, data }: AnimationInstances) => {
  const clock = getAnimationClock(world);
  const isListening = hasAnimationClipListeners();
  const isNotifying = hasAnimationNotifyListeners();
  const graphRuntime = getAnimGraphRuntime();
  graphRuntime?.beginActionFrame();
  beginAnimationLodFrame();
  let late = 0;
  for (let i = 0; i < data.length; i++) {
    if (isLate(data[i])) late++;
    else evaluateInstance(world, clock, entityIds[i], data[i], isListening, isNotifying);
  }
  if (late) {
    for (let i = 0; i < data.length; i++) {
      if (isLate(data[i])) {
        evaluateInstance(world, clock, entityIds[i], data[i], isListening, isNotifying);
      }
    }
  }
  if (eventCount) emitEvents();
  if (notifyCount) emitNotifies();
  // A graph's actions (p386 U19): after the notifies, so an action's last notify comes before its
  // end
  graphRuntime?.emitActionEvents();
  // The feet's casts the frame queued, in one batch (p402)
  graphRuntime?.endFrame();
};

/**
 * A loaded import's clip by name, with the import's skins and clips.
 * @internal
 */
export const findClip: AnimationRuntime['findClip'] = (importId, name) => {
  const animation = getImportedAnimation(importId);
  const clip = animation?.clips.find((candidate) => candidate.name === name);
  return animation && clip ? { animation, clip } : null;
};
