import type { Vector3 } from 'three/webgpu';
import type { EventChannelName, EventOf } from '../kernel/events/EventTypes';

// p379 E9
/**
 * A channel's debug description: how the debugger's Events tab, its recorder and its world marks
 * show the channel's events. Its owner registers it from its debug hook, so none of it ships. The
 * registry is kept here, not in the tab's module, so a description registered before the tab loads
 * counts.
 */

/**
 * How the debugger shows a channel's events (`registerEventChannelDebug`).
 * @template N the channel's name
 */
export type EventChannelDebug<N extends EventChannelName = EventChannelName> = {
  /** A one-line summary of an event (default: its fields as `name: value`, its `entityId` left
   * out). The event is borrowed: read it, keep nothing. */
  describe?: (event: Readonly<EventOf<N>>) => string;
  /** Where the event happened in the world, written into `out`: false when it has no place (a
   * world mark is then left out). */
  position?: (event: Readonly<EventOf<N>>, out: Vector3) => boolean;
};

const descriptions = new Map<string, EventChannelDebug>();

/**
 * Registers how the debugger describes a channel's events (the Events tab's recorder, its world
 * marks), or replaces the channel's. A no-op in a production build. Returns its remover.
 * @param debug its `describe` and `position`
 * @example
 * ```ts
 * import { registerEventChannelDebug } from 'aekasha/debug';
 *
 * declare module 'aekasha' {
 *   interface EngineEventMap {
 *     'app.doorOpened': { entityId: number; door: string; x: number; z: number };
 *   }
 * }
 *
 * registerEventChannelDebug('app.doorOpened', {
 *   describe: ({ door }) => `${door} opened`,
 *   position: ({ x, z }, out) => {
 *     out.set(x, 0, z);
 *     return true;
 *   },
 * });
 * ```
 */
export const registerEventChannelDebug = <N extends EventChannelName>(
  name: N,
  debug: EventChannelDebug<N>
): (() => void) => {
  // Folds the registry out of a production build
  if (!__AEK_DEBUG__) return () => undefined;
  const entry = debug as unknown as EventChannelDebug;
  descriptions.set(name, entry);
  return () => {
    if (descriptions.get(name) === entry) descriptions.delete(name);
  };
};

/**
 * A channel's registered description, if any (the Events tab's, read at each use).
 * @internal
 */
export const _getEventChannelDebug = (name: string): EventChannelDebug | undefined =>
  descriptions.get(name);
