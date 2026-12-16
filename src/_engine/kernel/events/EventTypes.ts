// The engine events' types (p379 E2, E4, E6): the channel map the engine, the toolkit and the
// app merge their channels into, and a channel's handle. The functions are EventChannel.ts'.
// The engine's channels name their features' event types (types only: the kernel imports no
// feature code, p612 D2); the stage each fires at is `kernel/events/CLAUDE.md`'s table.
import type { AnimationNotifyEvent } from '../../features/animation/AnimationNotifies';
import type {
  AnimationActionEvent,
  AnimationClipEvent,
} from '../../features/animation/AnimationTypes';
import type {
  CharacterLocomotionStateEvent,
  CharacterShownStepEvent,
} from '../../features/character/CharacterTypes';
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the JSDoc's {@link}s (TypeDoc resolves a name in scope)
import type { getEventChannel, onEvent } from './EventChannel';

/**
 * The event channels by name, each name's event type: the engine declares its own here (its
 * features' events), the toolkit and the app add theirs by declaration merging. A name is
 * `<owner>.<event>`: a feature's id (`animation.notify`), `toolkit.<…>` or `app.<…>`.
 * @example
 * ```ts
 * declare module 'aekasha' {
 *   interface EngineEventMap {
 *     'app.footstep': { entityId: number; foot: 'LEFT' | 'RIGHT' };
 *   }
 * }
 * ```
 */
export interface EngineEventMap {
  /** A clip's notify passed (`animation()`; `onAnimationNotify`), told after the frame's clip
   * events. */
  'animation.notify': AnimationNotifyEvent;
  /** A clip's loop or end (`animation()`; `onAnimationClipEvent`), told once every instance of the
   * frame is posed. */
  'animation.clipEvent': AnimationClipEvent;
  /** An action of a graph started, ended, was cut or refused (`animation()`;
   * `requestAnimationAction`), told after the frame's notifies. */
  'animation.action': AnimationActionEvent;
  /** A character's locomotion state change (`character()`; `onLocomotionStateChange`), told from
   * its controller's tick, inside the physics sub-step. */
  'character.locomotionState': CharacterLocomotionStateEvent;
  /** A character's take-off, landing or state entered, told at render time once the bodies are
   * shown at its step (`character()`). */
  'character.stepEvent': CharacterShownStepEvent;
}

/** Any channel name the program knows: the engine's and every merged one. */
export type EventChannelName = keyof EngineEventMap & string;

/**
 * A channel's event type, by its name.
 * @template N the channel's name
 */
export type EventOf<N extends EventChannelName> = EngineEventMap[N];

/**
 * When a channel's events are told: `FRAME`, the presentation's (what's shown: sounds, decals,
 * particles, UI), at once when emitted.
 */
export type EventDomain = 'FRAME';

/**
 * A listener of a channel's events. The event is borrowed: valid during the call only, so the
 * listener copies what it keeps.
 * @template N the channel's name
 */
export type EngineEventListener<N extends EventChannelName = EventChannelName> = (
  event: Readonly<EventOf<N>>
) => void;

/**
 * A channel's handle, from {@link getEventChannel}: made on its name's first use and kept, so an
 * emitter or a hot listener looks it up once.
 * @template N the channel's name
 */
export type EventChannel<N extends EventChannelName = EventChannelName> = {
  /** The channel's name. */
  readonly name: N;
  /** When its events are told. */
  readonly domain: EventDomain;
  /**
   * The channel's own listeners, in the order added (a new array on each change, never on an emit).
   * @internal
   */
  listeners: readonly EngineEventListener<N>[];
  /**
   * The listeners of one entity's events, by its id (each list a new array on each change; an
   * empty one deleted).
   * @internal
   */
  readonly entityListeners: Map<number, readonly EngineEventListener<N>[]>;
  /**
   * Every listener, the entities' included: what `hasEventListeners` reads.
   * @internal
   */
  listenerCount: number;
  /**
   * Events emitted and listener calls since the stats were first held (`EVENT_STAT`'s slots),
   * counted only while held.
   * @internal
   */
  readonly stats: Float64Array;
};

/**
 * {@link onEvent}'s options.
 * @template N the channel's name
 */
export type EventListenerOptions<N extends EventChannelName = EventChannelName> = {
  /** Tell only this entity's events: only on a channel whose event has an `entityId`. */
  entityId?: EventOf<N> extends { readonly entityId: number } ? number : never;
  /** Remove the listener when the current scene exits (the loading one's, while a scene loads). */
  untilSceneExit?: boolean;
};
