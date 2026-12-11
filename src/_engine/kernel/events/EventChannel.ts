// The engine events (p379 E1-E3, E5-E7, E10): typed channels in the kernel, so one system tells others
// what happened without either importing the other. A `FRAME` emit tells the listeners at once,
// the channel's own in the order added, then the entity's; the lists are copied when they change,
// never when emitted, so a listener added or removed during a dispatch counts from the next one.
// Nothing the boot runs imports this: an app that emits nothing doesn't carry it. The debug env
// dispatches through its own path (folded out of a production build): each listener in a `try`,
// a throw logged with where the listener was added, the nesting watched and the stats counted.
import { IS_DEBUG_ENV } from '../config/Config';
import { getCurrentSceneId, getLoadingSceneId } from '../scene/Scene';
import { addSceneHooks } from '../scene/SceneHooks';
import { lerror, lwarn } from '../../utils/Logger';
import { readStatsClock } from '../../utils/StatsClock';
import type {
  EngineEventListener,
  EventChannel,
  EventChannelName,
  EventListenerOptions,
  EventOf,
} from './EventTypes';

/**
 * A channel's `stats` slots: events emitted, listener calls, the listeners' time (ms, a nested
 * dispatch's counted in its own channel and its emitter's too).
 * @internal
 */
export const EVENT_STAT = { EMITTED: 0, TOLD: 1, MS: 2 } as const;

/**
 * A listener as the debug env saw it added: where (an `Error` made at `onEvent`, its stack read
 * only when shown; the console maps its frames to the sources) and for which entity.
 * @internal
 */
export type EventListenerSite = {
  listener: EngineEventListener;
  entityId: number | null;
  site: Error;
  /** The times it threw (the debug env's dispatch catches each, E10). */
  throws: number;
};

/** A dispatch nested deeper than this (a listener emitting) is warned once in the debug env. */
const MAX_NESTING = 8;

const channels = new Map<string, EventChannel>();
const channelList: EventChannel[] = [];

/** A listener removed at its scene's exit: the scene it was added in (null before any). */
type SceneScoped = { sceneId: string | null; remove: () => void };
const sceneScoped = new Set<SceneScoped>();
let isSceneHookAdded = false;

/** The debug env's listener sites, by channel, in the order added */
const listenerSites = new Map<EventChannel, EventListenerSite[]>();

let statsHolds = 0;
let nesting = 0;
let isNestingWarned = false;

/** Removes the listeners added in the scene that exits (a failed load's too). */
const removeSceneScoped = (prevSceneId: string | undefined) => {
  const sceneId = prevSceneId ?? null;
  for (const scoped of sceneScoped) if (scoped.sceneId === sceneId) scoped.remove();
};

/** The channel's own listeners, or an entity's */
const getList = (channel: EventChannel, entityId: number | undefined) =>
  (entityId === undefined ? channel.listeners : channel.entityListeners.get(entityId)) ?? [];

/** Sets the channel's own listeners, or an entity's (an empty list deleted) */
const setList = (
  channel: EventChannel,
  entityId: number | undefined,
  list: readonly EngineEventListener[]
) => {
  if (entityId === undefined) channel.listeners = list;
  else if (list.length) channel.entityListeners.set(entityId, list);
  else channel.entityListeners.delete(entityId);
};

/** Keeps where a listener was added (the debug env's) */
const addListenerSite = (
  channel: EventChannel,
  entityId: number | undefined,
  listener: EngineEventListener
) => {
  let sites = listenerSites.get(channel);
  if (!sites) listenerSites.set(channel, (sites = []));
  sites.push({
    listener,
    entityId: entityId ?? null,
    site: new Error('Event listener added'),
    throws: 0,
  });
};

/** Drops a removed listener's site (the first of its function and entity: as its list's) */
const removeListenerSite = (
  channel: EventChannel,
  entityId: number | undefined,
  listener: EngineEventListener
) => {
  const sites = listenerSites.get(channel);
  if (!sites) return;
  const index = sites.findIndex(
    (s) => s.listener === listener && s.entityId === (entityId ?? null)
  );
  if (index !== -1) sites.splice(index, 1);
};

/** Calls a channel's listeners and the event's entity's, as they were when called; returns how
 * many it called. */
const tell = (channel: EventChannel, event: object) => {
  const list = channel.listeners;
  const own = channel.entityListeners.size
    ? channel.entityListeners.get((event as { entityId: number }).entityId)
    : undefined;
  for (let i = 0; i < list.length; i++) list[i](event as never);
  if (!own) return list.length;
  for (let i = 0; i < own.length; i++) own[i](event as never);
  return list.length + own.length;
};

/** The listeners without a site that threw (added outside the debug env), logged once each */
const reportedUnsited = new WeakSet<EngineEventListener>();

/** Logs a listener's throw with its channel and where it was added, once per listener; its site
 * counts every one */
const reportListenerError = (
  channel: EventChannel,
  listener: EngineEventListener,
  entityId: number | null,
  error: unknown
) => {
  const site = listenerSites
    .get(channel)
    ?.find((s) => s.listener === listener && s.entityId === entityId);
  if (site) {
    if (site.throws++ > 0) return;
  } else {
    if (reportedUnsited.has(listener)) return;
    reportedUnsited.add(listener);
  }
  lerror(
    `[Events] A listener of '${channel.name}' threw (the others were told; logged once per listener):`,
    error,
    '\nIt was added at:',
    site?.site ?? 'unknown'
  );
};

/** Calls a list's listeners, each in a `try` of its own: a throw is reported, the rest told */
const tellEachCaught = (
  channel: EventChannel,
  list: readonly EngineEventListener[],
  entityId: number | null,
  event: object
) => {
  for (let i = 0; i < list.length; i++) {
    try {
      list[i](event as never);
    } catch (error) {
      reportListenerError(channel, list[i], entityId, error);
    }
  }
};

/** The debug env's `tell` (E10): each listener's throw caught and logged; returns the calls */
const tellCaught = (channel: EventChannel, event: object) => {
  const list = channel.listeners;
  const entityId = (event as { entityId?: number }).entityId;
  const own =
    channel.entityListeners.size && entityId !== undefined
      ? channel.entityListeners.get(entityId)
      : undefined;
  tellEachCaught(channel, list, null, event);
  if (!own) return list.length;
  tellEachCaught(channel, own, entityId as number, event);
  return list.length + own.length;
};

/** The debug env's dispatch: each listener's throw caught and logged, warns once on deep
 * nesting, counts while the stats are held. */
const tellInDebug = (channel: EventChannel, event: object) => {
  if (++nesting > MAX_NESTING && !isNestingWarned) {
    isNestingWarned = true;
    lwarn(`Events nested over ${MAX_NESTING} deep, at '${channel.name}': a listener's emit loops?`);
  }
  try {
    if (statsHolds === 0) {
      tellCaught(channel, event);
      return;
    }
    const start = readStatsClock();
    const told = tellCaught(channel, event);
    channel.stats[EVENT_STAT.MS] += readStatsClock() - start;
    channel.stats[EVENT_STAT.EMITTED]++;
    channel.stats[EVENT_STAT.TOLD] += told;
  } finally {
    nesting--;
  }
};

/**
 * A channel's handle by its name, made on its first use and kept. Look it up once (an emitter at
 * its setup, a hot listener at its add): the name isn't compared when emitting.
 * @example
 * ```ts
 * import { getEventChannel } from 'aekasha';
 *
 * declare module 'aekasha' {
 *   interface EngineEventMap {
 *     'app.footstep': { entityId: number; foot: 'LEFT' | 'RIGHT' };
 *   }
 * }
 *
 * const footstepChannel = getEventChannel('app.footstep');
 * ```
 */
export const getEventChannel = <N extends EventChannelName>(name: N): EventChannel<N> => {
  let channel = channels.get(name);
  if (!channel) {
    channel = {
      name,
      domain: 'FRAME',
      listeners: [],
      entityListeners: new Map(),
      listenerCount: 0,
      stats: new Float64Array(3),
    };
    channels.set(name, channel);
    channelList.push(channel);
  }
  return channel as unknown as EventChannel<N>;
};

/**
 * Listens to a channel's events, told when emitted: the channel's listeners in the order added,
 * then the event's entity's.
 * @param opts `entityId` tells only that entity's events (a channel whose event has one),
 * `untilSceneExit` removes the listener when the current scene exits (the loading scene's while
 * one loads; before the first, at the first load)
 * @returns the remover
 * @remarks The event is borrowed: valid during the call only, so copy what you keep. A listener
 * added or removed during a dispatch counts from the next one.
 * @example
 * ```ts
 * import { getEventChannel, onEvent } from 'aekasha';
 *
 * declare module 'aekasha' {
 *   interface EngineEventMap {
 *     'app.footstep': { entityId: number; foot: 'LEFT' | 'RIGHT' };
 *   }
 * }
 *
 * const off = onEvent(getEventChannel('app.footstep'), ({ foot }) => console.log(foot), {
 *   untilSceneExit: true,
 * });
 * ```
 */
export const onEvent = <N extends EventChannelName>(
  channel: EventChannel<N>,
  listener: EngineEventListener<N>,
  opts?: EventListenerOptions<N>
) => {
  const entityId = opts?.entityId as number | undefined;
  const target = channel as unknown as EventChannel;
  setList(target, entityId, [...getList(target, entityId), listener as EngineEventListener]);
  channel.listenerCount++;
  if (IS_DEBUG_ENV) addListenerSite(target, entityId, listener as EngineEventListener);

  let scoped: SceneScoped | undefined;
  let isRemoved = false;
  const remove = () => {
    if (isRemoved) return;
    isRemoved = true;
    channel.listenerCount--;
    if (scoped) sceneScoped.delete(scoped);
    if (IS_DEBUG_ENV) removeListenerSite(target, entityId, listener as EngineEventListener);
    const list = getList(target, entityId);
    const index = list.indexOf(listener as EngineEventListener);
    setList(
      target,
      entityId,
      list.filter((_, i) => i !== index)
    );
  };

  if (opts?.untilSceneExit) {
    if (!isSceneHookAdded) {
      isSceneHookAdded = true;
      addSceneHooks({ exit: removeSceneScoped });
    }
    scoped = { sceneId: getLoadingSceneId() ?? getCurrentSceneId(), remove };
    sceneScoped.add(scoped);
  }
  return remove;
};

/**
 * Tells a channel's listeners an event, at once. Fill the event only when
 * {@link hasEventListeners} says one listens, and reuse its object: it's borrowed for the calls.
 * @remarks A listener that throws: in the debug env it's logged once, with its channel and where
 * it was added, and the other listeners are told; elsewhere the throw reaches the emitter, and
 * the listeners after it aren't told.
 * @example
 * ```ts
 * import { emitEvent, getEventChannel, hasEventListeners } from 'aekasha';
 *
 * declare module 'aekasha' {
 *   interface EngineEventMap {
 *     'app.footstep': { entityId: number; foot: 'LEFT' | 'RIGHT' };
 *   }
 * }
 *
 * const footstepChannel = getEventChannel('app.footstep');
 * const footstep = { entityId: 0, foot: 'LEFT' as 'LEFT' | 'RIGHT' };
 *
 * const tellFootstep = (entityId: number, foot: 'LEFT' | 'RIGHT') => {
 *   if (!hasEventListeners(footstepChannel)) return;
 *   footstep.entityId = entityId;
 *   footstep.foot = foot;
 *   emitEvent(footstepChannel, footstep);
 * };
 * ```
 */
export const emitEvent = <N extends EventChannelName>(
  channel: EventChannel<N>,
  event: Readonly<EventOf<N>>
) => {
  if (channel.listenerCount === 0) return;
  if (IS_DEBUG_ENV) tellInDebug(channel as unknown as EventChannel, event as object);
  else tell(channel as unknown as EventChannel, event as object);
};

/**
 * Whether anything listens to a channel (an entity's listeners included): an emitter checks it
 * before it fills its event or queues anything.
 * @example
 * ```ts
 * import { getEventChannel, hasEventListeners } from 'aekasha';
 *
 * declare module 'aekasha' {
 *   interface EngineEventMap {
 *     'app.footstep': { entityId: number; foot: 'LEFT' | 'RIGHT' };
 *   }
 * }
 *
 * const isHeard = hasEventListeners(getEventChannel('app.footstep'));
 * ```
 */
export const hasEventListeners = <N extends EventChannelName>(channel: EventChannel<N>) =>
  channel.listenerCount > 0;

/**
 * Every channel made so far, in the order made (the debugger's list).
 * @internal
 */
export const getEventChannels = (): readonly EventChannel[] => channelList;

/**
 * Where each of a channel's listeners was added, in the order added (the debug env's; empty
 * elsewhere).
 * @internal
 */
export const getEventListenerSites = <N extends EventChannelName>(
  channel: EventChannel<N>
): readonly EventListenerSite[] => listenerSites.get(channel as unknown as EventChannel) ?? [];

/**
 * Holds the channels' stats (refcounted; counted in the debug env only): the first hold zeroes
 * every channel's.
 * @internal
 */
export const acquireEventStats = () => {
  if (statsHolds++ === 0) for (let i = 0; i < channelList.length; i++) channelList[i].stats.fill(0);
};

/**
 * Releases a hold of the stats.
 * @internal
 */
export const releaseEventStats = () => {
  if (statsHolds > 0) statsHolds--;
};
