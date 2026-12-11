import type {
  CharacterStepEvent,
  CharacterStepEventType,
  CharacterStepEvents,
  LocomotionState,
} from './CharacterTypes';

// A character's step event ring (p384 G1): written by its controller's tick, read at render time
// by the animation graph or app code. Its items are made once and mutated in place, so a push
// allocates nothing.

/** How many events a ring holds: more than a frame's steps make in practice (a few each at most),
 * and a hitch past it is seen by the reader through `written`. */
const CHARACTER_STEP_EVENT_COUNT = 16;

/**
 * A new ring, its items unused (`NONE`).
 * @internal
 */
export const createCharacterStepEvents = (): CharacterStepEvents => {
  const items: CharacterStepEvent[] = [];
  for (let i = 0; i < CHARACTER_STEP_EVENT_COUNT; i++) {
    items.push({ type: 'NONE', step: -1, verticalSpeed: 0, state: 'IDLE' });
  }
  return { written: 0, items };
};

/**
 * Pushes an event into the ring, over its oldest item once the ring is full. Controllers call it
 * from their tick.
 * @internal
 */
export const pushCharacterStepEvent = (
  events: CharacterStepEvents,
  type: CharacterStepEventType,
  step: number,
  verticalSpeed: number,
  state: LocomotionState
) => {
  const item = events.items[events.written % events.items.length];
  item.type = type;
  item.step = step;
  item.verticalSpeed = verticalSpeed;
  item.state = state;
  events.written++;
};

/**
 * The ring's event number `seq` (0 for the first ever pushed), or null when it isn't in the ring:
 * not pushed yet, or overwritten by later ones (more events than the ring holds since the reader
 * last looked). The item is mutated in place by later pushes: read its fields, don't keep it.
 * @example
 * ```ts
 * // At render time, the events since this reader's last frame (`lastRead`, kept by the reader)
 * const state = getCharacterById('player')?.controller?.state as
 *   | Partial<CharacterMotionFacts>
 *   | undefined;
 * const events = state?.events;
 * if (events) {
 *   for (let seq = lastRead; seq < events.written; seq++) {
 *     const event = getCharacterStepEvent(events, seq);
 *     if (event?.type === 'LAND' && event.verticalSpeed < -6) spawnDust();
 *   }
 *   lastRead = events.written;
 * }
 * ```
 */
export const getCharacterStepEvent = (
  events: CharacterStepEvents,
  seq: number
): CharacterStepEvent | null => {
  if (seq < 0 || seq >= events.written || seq < events.written - events.items.length) return null;
  return events.items[seq % events.items.length];
};
