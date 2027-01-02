// The clip player (p382 Phase 3 step 2): the functions an app plays an animated instance's clips
// with, writing its `ANIMATION` component's `player`. Part of the install, so it stays small: the
// animation system's evaluator (`AnimationEvaluate.ts`, in the instance spawn's lazy chunk) advances
// the clips, samples them and writes the bones, and the clip lookup comes from that chunk too
// (the import registry is the import path's, loaded only for scenes with imports), through
// `getAnimationRuntime`: an instance exists only once that chunk is loaded.
import type * as THREE from 'three/webgpu';
import { getECSWorld, type ECSWorld } from '../../kernel/ecs/ECS';
import {
  emitEvent,
  getEventChannel,
  hasEventListeners,
  onEvent,
} from '../../kernel/events/EventChannel';
import type { EventChannel } from '../../kernel/events/EventTypes';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { lwarn } from '../../utils/Logger';
import type {
  AnimationClipEvent,
  AnimationClipRef,
  AnimationData,
  AnimationLoop,
  ClipPlayback,
} from './AnimationTypes';
import { getClipNotifyList } from './AnimationNotifies';
import { getAnimationEventSink } from './AnimationEventSink';
import { getAnimationRuntime } from './AnimationSystem';
import { readClipDuration } from './ClipFormat';

/**
 * `ClipPlayback.values`' slots: its time (seconds from the clip's start), speed (× the clock),
 * weight, the weight it fades to and its rate (weight a second, 0 when not fading), its direction
 * (1, or -1 on a ping-pong's way back) and its duration.
 * @internal
 */
export const PLAYBACK = {
  TIME: 0,
  SPEED: 1,
  WEIGHT: 2,
  TARGET: 3,
  FADE_RATE: 4,
  DIRECTION: 5,
  DURATION: 6,
} as const;

const PLAYBACK_SLOTS = 7;
const MATRIX_FLOATS = 16;

/** {@link playClip}'s options. */
export type PlayClipOptions = {
  /** How the clip goes on at its end (default `LOOP`). */
  loop?: AnimationLoop;
  /** Its speed, × the animation clock (default 1; a negative speed plays it in reverse). */
  speed?: number;
  /** Where it starts, in seconds from its start (default: 0, or its end for a `ONCE` clip in
   * reverse). A clip already playing keeps its time without it. */
  from?: number;
  /** Seconds its weight takes to rise to `weight` (default 0: at once). */
  fadeIn?: number;
  /** Its weight in the blend (default 1): the pose is the weighted average of the clips playing,
   * an untracked bone counting at rest. */
  weight?: number;
  /** Leave out the root motion: the top bones keep their rest position on the ground plane (x,
   * z), so the skin stays with its entity; their height and rotation play. Default true for an
   * instance with skins (a character), false for one without (a prop, whose top node's move is
   * its motion). */
  inPlace?: boolean;
  /** The instance's world (default: the default world). */
  world?: ECSWorld;
};

/** {@link crossFadeTo}'s options: {@link playClip}'s, the fade's length in place of `fadeIn`. */
export type CrossFadeOptions = Omit<PlayClipOptions, 'fadeIn'> & {
  /** Seconds the clip takes to fade in and every other one to fade out. */
  duration: number;
};

/** {@link stopClip}'s options. */
export type StopClipOptions = {
  /** Seconds its weight takes to fall to 0 before it's removed (default 0: at once). */
  fadeOut?: number;
  /** The instance's world (default: the default world). */
  world?: ECSWorld;
};

let clipEventChannel: EventChannel<'animation.clipEvent'> | undefined;
/** The clip events' channel, made on first use */
const getClipEventChannel = () => (clipEventChannel ??= getEventChannel('animation.clipEvent'));

/** The instance's data, or undefined with a warning */
const getInstance = (entityId: number, world: ECSWorld | undefined, caller: string) => {
  const data = (world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION);
  if (!data) lwarn(`${caller}: entity ${entityId} isn't an animated instance (no ANIMATION).`);
  return data;
};

/** The instance's data for a clip call, or undefined with a warning (none, or a graph drives it) */
const getPlayerInstance = (entityId: number, world: ECSWorld | undefined, caller: string) => {
  const data = getInstance(entityId, world, caller);
  if (!data?.graph) return data;
  lwarn(
    `${caller}: entity ${entityId} plays an animation graph (clearAnimationGraph hands it back to the clip player).`
  );
  return undefined;
};

const describeRef = (ref: AnimationClipRef) =>
  typeof ref === 'string' ? `"${ref}"` : `"${ref.name}" of "${ref.importId}"`;

/** The playback of a clip on an instance, if it's playing */
const findPlayback = (data: AnimationData, ref: AnimationClipRef) => {
  const importId = typeof ref === 'string' ? data.importId : ref.importId;
  const name = typeof ref === 'string' ? ref : ref.name;
  return data.player.playbacks.find(
    (playback) => playback.importId === importId && playback.clip.name === name
  );
};

/**
 * A new playback of a clip on an instance (not added to its player), or null with a warning naming
 * `caller`.
 * @internal
 */
export const createPlayback = (data: AnimationData, ref: AnimationClipRef, caller: string) => {
  const importId = typeof ref === 'string' ? data.importId : ref.importId;
  const name = typeof ref === 'string' ? ref : ref.name;
  const found = getAnimationRuntime()?.findClip(importId, name);
  if (!found) {
    lwarn(`${caller}: no clip ${describeRef(ref)} (is the import loaded?).`);
    return null;
  }
  const values = new Float64Array(PLAYBACK_SLOTS);
  values[PLAYBACK.DURATION] = readClipDuration(found.clip.buffer);
  values[PLAYBACK.DIRECTION] = 1;
  const playback: ClipPlayback = {
    importId,
    animation: found.animation,
    clip: found.clip,
    notifies: getClipNotifyList(importId, name),
    bound: null,
    loop: 'LOOP',
    inPlace: true,
    stopping: false,
    ended: false,
    values,
    notifyBones: null,
    notifyBonesOf: null,
  };
  return playback;
};

/** Fades a playback's weight to `target` over `seconds` (at once for 0) */
const fadeTo = (values: Float64Array, target: number, seconds: number) => {
  values[PLAYBACK.TARGET] = target;
  if (seconds > 0 && values[PLAYBACK.WEIGHT] !== target) {
    values[PLAYBACK.FADE_RATE] = (target - values[PLAYBACK.WEIGHT]) / seconds;
    return;
  }
  values[PLAYBACK.WEIGHT] = target;
  values[PLAYBACK.FADE_RATE] = 0;
};

/** A time within a clip of `duration`: wrapped for `LOOP`, clamped otherwise */
const toClipTime = (time: number, duration: number, loop: AnimationLoop) => {
  if (!(duration > 0)) return 0;
  if (loop === 'LOOP') return ((time % duration) + duration) % duration;
  return Math.min(Math.max(time, 0), duration);
};

/**
 * Plays a clip on an animated instance (an entity `spawnImportedAsset` made with the `animation()`
 * feature; its `animationEntityId`). Several clips play at once, the pose their weighted average.
 * A clip already playing keeps its time (unless `from` is given) and takes the new options, its
 * weight fading from where it is, and one fading out (stopped, or crossfaded from) plays on.
 * The clips advance on the animation clock (physics' render clock, else the frame's), from the
 * next frame.
 * @returns false (warned) for an entity that isn't an animated instance, one an animation graph
 * drives, or a clip not found
 * @example
 * ```ts
 * import { spawnImportedAsset } from 'aekasha';
 * import { playClip } from 'aekasha/animation';
 *
 * const { animationEntityId } = await spawnImportedAsset('ualMannequin');
 * if (animationEntityId !== undefined) {
 *   playClip(animationEntityId, { importId: 'ualHumanoid', name: 'Idle_Loop' });
 * }
 * ```
 */
export const playClip = (
  entityId: number,
  clip: AnimationClipRef,
  opts: PlayClipOptions = {}
): boolean => {
  const data = getPlayerInstance(entityId, opts.world, 'playClip');
  if (!data) return false;
  const { loop = 'LOOP', speed = 1, from, fadeIn = 0, weight = 1 } = opts;
  const inPlace = opts.inPlace ?? data.skeletons.length > 0;
  let playback = findPlayback(data, clip);
  if (!playback) {
    const created = createPlayback(data, clip, 'playClip');
    if (!created) return false;
    data.player.playbacks.push(created);
    playback = created;
    playback.values[PLAYBACK.TIME] =
      speed < 0 && loop === 'ONCE' ? created.values[PLAYBACK.DURATION] : 0;
  }
  const { values } = playback;
  playback.loop = loop;
  playback.inPlace = inPlace;
  playback.stopping = false;
  playback.ended = false;
  values[PLAYBACK.SPEED] = speed;
  values[PLAYBACK.DIRECTION] = 1;
  if (from !== undefined) values[PLAYBACK.TIME] = toClipTime(from, values[PLAYBACK.DURATION], loop);
  fadeTo(values, weight, fadeIn);
  data.player.dirty = true;
  return true;
};

/** Stops a playback: fades it out, or removes it at once */
const stopPlayback = (data: AnimationData, playback: ClipPlayback, fadeOut: number) => {
  data.player.dirty = true;
  if (fadeOut > 0 && playback.values[PLAYBACK.WEIGHT] > 0) {
    playback.stopping = true;
    fadeTo(playback.values, 0, fadeOut);
    return;
  }
  const { playbacks } = data.player;
  playbacks.splice(playbacks.indexOf(playback), 1);
};

/**
 * Fades a clip in over `duration` and every other clip on the instance out (each removed when
 * its weight reaches 0): {@link playClip} with `fadeIn`, then a fading {@link stopClip} of the
 * rest. A `duration` of 0 switches at once.
 * @returns false (warned) for an entity that isn't an animated instance, or a clip not found (the
 * others keep playing)
 */
export const crossFadeTo = (entityId: number, clip: AnimationClipRef, opts: CrossFadeOptions) => {
  const { duration, ...playOpts } = opts;
  if (!playClip(entityId, clip, { ...playOpts, fadeIn: duration })) return false;
  const data = (opts.world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION)!;
  const kept = findPlayback(data, clip);
  for (const playback of [...data.player.playbacks]) {
    if (playback !== kept) stopPlayback(data, playback, duration);
  }
  return true;
};

/**
 * Stops a clip on an instance: removed at once, or fading out over `fadeOut` and removed then.
 * The bones a clip no longer moves go back to their rest pose. A clip that isn't playing is a
 * no-op.
 * @returns false for an entity that isn't an animated instance (warned) or a clip that isn't
 * playing
 */
export const stopClip = (
  entityId: number,
  clip: AnimationClipRef,
  opts: StopClipOptions = {}
): boolean => {
  const data = getPlayerInstance(entityId, opts.world, 'stopClip');
  const playback = data && findPlayback(data, clip);
  if (!playback) return false;
  stopPlayback(data, playback, opts.fadeOut ?? 0);
  return true;
};

/**
 * Seeks a playing clip, in seconds from its start (wrapped for a `LOOP` clip, else clamped to its
 * duration). The pose follows at the next frame, paused or not.
 * @returns false for an entity that isn't an animated instance (warned) or a clip that isn't
 * playing
 */
export const setClipTime = (
  entityId: number,
  clip: AnimationClipRef,
  time: number,
  world?: ECSWorld
): boolean => {
  const data = getPlayerInstance(entityId, world, 'setClipTime');
  const playback = data && findPlayback(data, clip);
  if (!playback) return false;
  const { values } = playback;
  values[PLAYBACK.TIME] = toClipTime(time, values[PLAYBACK.DURATION], playback.loop);
  playback.ended = false;
  data.player.dirty = true;
  return true;
};

/**
 * A playing clip's time, in seconds from its start.
 * @returns the time, or undefined for a clip that isn't playing (or an entity that isn't a
 * animated instance)
 */
export const getClipTime = (
  entityId: number,
  clip: AnimationClipRef,
  world?: ECSWorld
): number | undefined => {
  const data = (world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION);
  return data && findPlayback(data, clip)?.values[PLAYBACK.TIME];
};

/**
 * Sets a playing clip's weight at once (a fade in progress ends). A weight of 0 keeps it playing
 * unseen: its time goes on.
 * @returns false for an entity that isn't an animated instance (warned) or a clip that isn't
 * playing
 */
export const setClipWeight = (
  entityId: number,
  clip: AnimationClipRef,
  weight: number,
  world?: ECSWorld
): boolean => {
  const data = getPlayerInstance(entityId, world, 'setClipWeight');
  const playback = data && findPlayback(data, clip);
  if (!playback) return false;
  playback.stopping = false;
  fadeTo(playback.values, Math.max(weight, 0), 0);
  data.player.dirty = true;
  return true;
};

/**
 * Pauses an instance's clips: their times and fades stand still (a seek or a new clip still
 * shows) until {@link resumeAnimation}. A paused instance with nothing changed costs no
 * evaluation. An instance an animation graph drives pauses its graph: its AnimStates, fades and
 * clips stand still.
 */
export const pauseAnimation = (entityId: number, world?: ECSWorld) => {
  const data = getInstance(entityId, world, 'pauseAnimation');
  if (data) data.player.paused = true;
};

/** Resumes an instance's clips after {@link pauseAnimation}. */
export const resumeAnimation = (entityId: number, world?: ECSWorld) => {
  const data = getInstance(entityId, world, 'resumeAnimation');
  if (data) data.player.paused = false;
};

/** Whether an instance's clips are paused ({@link pauseAnimation}). */
export const isAnimationPaused = (entityId: number, world?: ECSWorld) =>
  (world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION)?.player.paused ?? false;

/**
 * A bone's index in an instance's rig, by its name in the file: what a per-frame
 * {@link getBoneWorldMatrix} caller keeps.
 * @returns the index, or -1 for a name the rig lacks (or an entity that isn't an animated instance)
 */
export const getBoneIndex = (entityId: number, name: string, world?: ECSWorld) =>
  (world ?? getECSWorld())
    .getComponent(entityId, ComponentType.ANIMATION)
    ?.rig.names.indexOf(name) ?? -1;

/**
 * A bone's world matrix into `out`, where its skin draws it: the world matrix of the instance's
 * first skinned mesh (the root's, for a prop or a mesh at the root's origin) × the bone's matrix
 * in the root's space (its pose's, current after the animation system: read it in
 * `APP_RENDER_SYNC`'s `POSE_CONSUMERS` order or later for this frame's). For a socket, an
 * attachment, an IK target or a footstep; a prop's node (it has no bones) answers too.
 * @param bone the bone's index ({@link getBoneIndex}; no lookup) or its name
 * @returns `out`, or null for an entity that isn't an animated instance or a bone it lacks
 * @remarks The bones aren't in the scene graph, and their own `matrixWorld` is in the root's
 * space: three's `getWorldPosition` on a bone gives that, not the world's. A skinned mesh moved
 * in its root (a character visual's offset) moves its bones with it. This updates the skinned
 * mesh's world matrix (and its parents') first, so it's right before the render's update too.
 */
export const getBoneWorldMatrix = (
  entityId: number,
  bone: number | string,
  out: THREE.Matrix4,
  world?: ECSWorld
): THREE.Matrix4 | null => {
  const ecsWorld = world ?? getECSWorld();
  const data = ecsWorld.getComponent(entityId, ComponentType.ANIMATION);
  if (!data) return null;
  const index = typeof bone === 'number' ? bone : data.rig.names.indexOf(bone);
  if (index < 0 || index >= data.rig.names.length) return null;
  const { skinFrame } = data;
  skinFrame.updateWorldMatrix(true, false);
  return out
    .fromArray(data.worldMatrices, index * MATRIX_FLOATS)
    .premultiply(skinFrame.matrixWorld);
};

/**
 * Listens to the clips' events (a loop's wrap, a `ONCE` clip's end), told after the animation
 * system has posed every instance of the frame. The `animation.clipEvent` event channel's
 * listener (`onEvent` with an `entityId` hears one instance's).
 * @returns the remover
 * @remarks The event object is reused: read it in the call, copy what you keep. A listener may
 * play, stop or seek clips.
 */
export const onAnimationClipEvent = (listener: (event: Readonly<AnimationClipEvent>) => void) =>
  onEvent(getClipEventChannel(), listener);

/**
 * Whether anything takes the clips' events, a sink (`AnimationEventSink.ts`) or a listener (the
 * evaluator queues none otherwise).
 * @internal
 */
export const hasAnimationClipListeners = () =>
  getAnimationEventSink() !== null || hasEventListeners(getClipEventChannel());

/**
 * Tells the sink, else the listeners, of a clip event.
 * @internal
 */
export const emitAnimationClipEvent = (event: Readonly<AnimationClipEvent>) => {
  const sink = getAnimationEventSink();
  if (sink) sink.clipEvent(event);
  else emitEvent(getClipEventChannel(), event);
};

/**
 * A new instance's player: nothing playing.
 * @internal
 */
export const createAnimationPlayer = (): AnimationData['player'] => ({
  playbacks: [],
  paused: false,
  dirty: false,
  timeScale: 1,
  stepSeconds: 0,
});
