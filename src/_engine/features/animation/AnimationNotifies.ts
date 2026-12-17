// Clip notifies (p382 Phase 3 step 4): names at times of a clip (a footstep, a hand's contact),
// told as a playing clip passes them, for the presentation (a sound, a decal, a particle; never
// the simulation, which runs on the step clock). Registered from code per clip, or by a clip set
// that names them (`graph/ClipSets.ts`' `registerClipSetMetadata`): the registry, the names' ids,
// the crossing test, which the evaluator (`AnimationEvaluate.ts`) runs per playback, and the
// kernel's `animation.notify` event channel they're told on (p379).
import {
  emitEvent,
  getEventChannel,
  hasEventListeners,
  onEvent,
} from '../../kernel/events/EventChannel';
import type { EventChannel } from '../../kernel/events/EventTypes';
import { getAnimationEventSink } from './AnimationEventSink';
import type { ClipNotifyList } from './AnimationTypes';
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the JSDoc's {@link} (TypeDoc resolves a name in scope)
import type { getBoneWorldMatrix } from './AnimationPlayer';

/** A notify of {@link registerClipNotifies}: a name at a time of the clip. */
export type ClipNotify = {
  /** What it's called: the listener's `notify`. */
  name: string;
  /** Seconds from the clip's start. */
  time: number;
  /** The clip's weight it needs to be told (default 0: any weight over 0), so a clip fading out
   * of a crossfade, or a minor one of a blend, doesn't step twice. */
  minWeight?: number;
  /** The bone it happens at (a foot): a bone name, or a role (`LEFT_FOOT`) on an instance whose
   * animation graph has a role map, or, without a graph, whose import's rig is in the scene's
   * data. The event's `boneIndex`. */
  bone?: string;
};

/** A notify passed, as {@link onAnimationNotify}'s listener is told it. */
export type AnimationNotifyEvent = {
  /** The notify's name (the same string each time). */
  notify: string;
  /** The name's number ({@link getAnimationNotifyId}): compare these. */
  notifyId: number;
  /** Its time in the clip, in seconds from its start. */
  time: number;
  /** The clip's share of the pose when told, 0-1 (its weight in the player; layer weight ×
   * AnimState weight × blend weight in a graph): a volume. */
  weight: number;
  /** Its bone's index in the instance's rig, -1 without one: its position is
   * {@link getBoneWorldMatrix}'s. */
  boneIndex: number;
  /** The instance's entity (its `ANIMATION` root). */
  entityId: number;
  /** The import the clip is from. */
  importId: string;
  /** The clip's name. */
  clip: string;
};

/**
 * Clips' notify lists, by `importId\nname`.
 * @internal
 */
export type ClipNotifyLists = Map<string, ClipNotifyList>;

/** The page's: what every instance's clips tell, but those of a graph with a registry of its own */
const pageLists: ClipNotifyLists = new Map();
const notifyIds = new Map<string, number>();

const EMPTY_TIMES = new Float64Array(0);
const EMPTY_IDS = new Int32Array(0);

let channel: EventChannel<'animation.notify'> | undefined;
/** The notifies' channel, made on first use */
const getNotifyChannel = () => (channel ??= getEventChannel('animation.notify'));

/**
 * A notify name's number, the same for every clip naming it: a listener compares an event's
 * `notifyId` with it rather than the name. Given out on a name's first use (here or by a
 * registration), and kept.
 * @example
 * ```ts
 * import { getAnimationNotifyId, onAnimationNotify } from 'aekasha/animation';
 *
 * const footLeft = getAnimationNotifyId('footL');
 * const off = onAnimationNotify(({ notifyId, weight }) => {
 *   if (notifyId === footLeft) console.log('left foot', weight);
 * });
 * ```
 */
export const getAnimationNotifyId = (name: string) => {
  let id = notifyIds.get(name);
  if (id === undefined) {
    id = notifyIds.size;
    notifyIds.set(name, id);
  }
  return id;
};

/**
 * The notify list of a clip, made empty on first use and kept: a playback holds it, so a later
 * registration reaches the clips already playing.
 * @internal
 * @param lists the registry it's in (default the page's)
 */
export const getClipNotifyList = (
  importId: string,
  clip: string,
  lists: ClipNotifyLists = pageLists
): ClipNotifyList => {
  const key = `${importId}\n${clip}`;
  let list = lists.get(key);
  if (!list) {
    list = { times: EMPTY_TIMES, minWeights: EMPTY_TIMES, names: [], ids: EMPTY_IDS, bones: [] };
    lists.set(key, list);
  }
  return list;
};

/**
 * Writes a clip's notifies into its list, in place of those there, sorted by time.
 * @internal
 */
export const writeClipNotifyList = (list: ClipNotifyList, notifies: readonly ClipNotify[]) => {
  const sorted = [...notifies].sort((a, b) => a.time - b.time);
  list.times = Float64Array.from(sorted, ({ time }) => time);
  list.minWeights = Float64Array.from(sorted, ({ minWeight }) => minWeight ?? 0);
  list.names = sorted.map(({ name }) => name);
  list.ids = Int32Array.from(sorted, ({ name }) => getAnimationNotifyId(name));
  list.bones = sorted.map(({ bone }) => bone ?? null);
};

/**
 * Registers a clip's notifies (replacing any it had), for every instance playing it, those
 * already playing included. A notify is told when the clip's time passes it in the direction it
 * plays (a loop's wrap and a ping-pong's turn included; reversed, the other way), with the clip's
 * weight over its `minWeight`; a seek (`setClipTime`) passes none, and a notify at a looping
 * clip's start is told when the loop comes round, not when it starts. Several of a clip passed in
 * one frame are told by their time in the clip (reversed when it plays in reverse).
 * @example
 * ```ts
 * import { onAnimationNotify, registerClipNotifies } from 'aekasha/animation';
 *
 * registerClipNotifies({ importId: 'ualHumanoid', name: 'Walk_Fwd_Loop' }, [
 *   { name: 'footLeft', time: 0.1, minWeight: 0.5, bone: 'foot_l' },
 *   { name: 'footRight', time: 0.63, minWeight: 0.5, bone: 'foot_r' },
 * ]);
 * const off = onAnimationNotify(({ notify, entityId }) => playFootstep(entityId, notify));
 * ```
 */
export const registerClipNotifies = (
  clip: { importId: string; name: string },
  notifies: readonly ClipNotify[]
) => {
  writeClipNotifyList(getClipNotifyList(clip.importId, clip.name), notifies);
};

/** Removes a clip's notifies ({@link registerClipNotifies}). */
export const unregisterClipNotifies = (clip: { importId: string; name: string }) => {
  registerClipNotifies(clip, []);
};

/**
 * Listens to the clips' notifies, told after the animation system has posed every instance of
 * the frame, in the presentation's time (the animation clock): for sounds, decals and particles,
 * never the simulation. The `animation.notify` event channel's listener (`onEvent` with an
 * `entityId` hears one instance's).
 * @returns the remover
 * @remarks The event object is reused: read it in the call, copy what you keep. A listener may
 * play, stop or seek clips.
 */
export const onAnimationNotify = (listener: (event: Readonly<AnimationNotifyEvent>) => void) =>
  onEvent(getNotifyChannel(), listener);

/**
 * Whether anything takes the notifies, a sink (`AnimationEventSink.ts`) or a listener (the
 * evaluator tests none otherwise).
 * @internal
 */
export const hasAnimationNotifyListeners = () =>
  getAnimationEventSink() !== null || hasEventListeners(getNotifyChannel());

/**
 * Tells the sink, else the listeners, of a notify.
 * @internal
 */
export const emitAnimationNotify = (event: Readonly<AnimationNotifyEvent>) => {
  const sink = getAnimationEventSink();
  if (sink) sink.notify(event);
  else emitEvent(getNotifyChannel(), event);
};

/**
 * `NOTIFY_SPAN`'s slots: a playback's advance this frame on its clip's phase, from (excluded)
 * and to (included; less than from in reverse), and the phase's period (a looping clip's
 * duration, twice a ping-pong's, 0 for a `ONCE` clip), its duration, and the weight its notifies
 * are told at (the player's clip weight; a graph's AnimState share for a blend's heaviest clip).
 * The evaluator writes them for {@link isNotifyPassed} and `queueNotifies`: doubles kept off the
 * call boundaries.
 * @internal
 */
export const NOTIFY_SPAN = { FROM: 0, TO: 1, PERIOD: 2, DURATION: 3, WEIGHT: 4 } as const;

/**
 * Whether a notify at `list.times[index]` is passed by the advance in `span`
 * (`NOTIFY_SPAN`'s slots). On a ping-pong's phase a notify is at its time on the way there and
 * at twice the duration less it on the way back. Once at most, however far the advance.
 * @internal
 */
export const isNotifyPassed = (list: ClipNotifyList, index: number, span: Float64Array) => {
  const from = span[NOTIFY_SPAN.FROM];
  const to = span[NOTIFY_SPAN.TO];
  const period = span[NOTIFY_SPAN.PERIOD];
  const isForward = to > from;
  let at = list.times[index];
  if (!(period > 0)) return isForward ? at > from && at <= to : at < from && at >= to;
  // The occurrence of `at` (every period) first after `from` in the direction played, then a
  // ping-pong's way back (its period twice the duration) at twice the duration less `at`
  const duration = span[NOTIFY_SPAN.DURATION];
  const occurrences = period > duration && at !== duration && at !== 0 ? 2 : 1;
  for (let o = 0; o < occurrences; o++) {
    if (o === 1) at = duration + duration - at;
    if (isForward) {
      if (at + period * (Math.floor((from - at) / period) + 1) <= to) return true;
    } else if (at + period * (Math.ceil((from - at) / period) - 1) >= to) {
      return true;
    }
  }
  return false;
};
