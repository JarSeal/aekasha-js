// The characters' event channels (p379 Phase 2): `character.locomotionState`, told from the
// controller's tick in the sub-step that changed the state (`onLocomotionStateChange` wraps it),
// and `character.stepEvent`, the step event ring's events told at render time once the shown step
// clock reaches each one's `step + 1`, the rule animation's character source reads the ring by
// (`features/animation/graph/CharacterFacts.ts`, which still reads it inline). Nothing is filled or
// read while a channel is unheard.
import type { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { emitEvent, getEventChannel, hasEventListeners } from '../../kernel/events/EventChannel';
import type { EventChannel } from '../../kernel/events/EventTypes';
import { readPresentationStep } from '../../kernel/loop/PresentationClock';
import type {
  CharacterLocomotionStateEvent,
  CharacterMotionFacts,
  CharacterObject,
  CharacterShownStepEvent,
  CharacterStepEvents,
  LocomotionState,
} from './CharacterTypes';

let locomotionChannel: EventChannel<'character.locomotionState'> | undefined;
let stepEventChannel: EventChannel<'character.stepEvent'> | undefined;

/**
 * The `character.locomotionState` channel, made on first use.
 * @internal
 */
export const getLocomotionStateChannel = () =>
  (locomotionChannel ??= getEventChannel('character.locomotionState'));

/** The `character.stepEvent` channel, made on first use */
const getStepEventChannel = () => (stepEventChannel ??= getEventChannel('character.stepEvent'));

const locomotionEvent: CharacterLocomotionStateEvent = {
  entityId: -1,
  character: null as unknown as CharacterObject,
  state: 'IDLE',
  prevState: 'IDLE',
};

/**
 * For controllers: tells a character's locomotion state change on its channel, from the tick.
 * @internal
 */
export const emitLocomotionStateChange = (
  char: CharacterObject,
  next: LocomotionState,
  prev: LocomotionState
) => {
  const channel = getLocomotionStateChannel();
  if (!hasEventListeners(channel)) return;
  locomotionEvent.entityId = char.entityId;
  locomotionEvent.character = char;
  locomotionEvent.state = next;
  locomotionEvent.prevState = prev;
  emitEvent(channel, locomotionEvent);
  locomotionEvent.character = null as unknown as CharacterObject;
};

const stepEvent: CharacterShownStepEvent = {
  entityId: -1,
  character: null as unknown as CharacterObject,
  type: 'NONE',
  step: -1,
  verticalSpeed: 0,
  state: 'IDLE',
};
/** The shown step clock (`readPresentationStep`) */
const shownStep = new Float64Array(1);
/** Each ring's next event to tell (a controller's new ring starts its own) */
const toldSeqs = new WeakMap<CharacterStepEvents, { seq: number }>();
/** Whether the channel was heard last frame: heard again, every ring's events so far are taken as
 * told (a listener hears from its add on, not the ring's last 16) */
let wasHeard = false;

/** Tells a character's ring's events the shown step clock has reached */
const tellStepEvents = (
  channel: EventChannel<'character.stepEvent'>,
  char: CharacterObject,
  events: CharacterStepEvents,
  hasClock: boolean,
  isFresh: boolean
) => {
  const { written, items } = events;
  let told = toldSeqs.get(events);
  if (!told) {
    // Seen first while heard: a new character's ring, its events from the start
    told = { seq: isFresh ? written : 0 };
    toldSeqs.set(events, told);
  } else if (isFresh) {
    told.seq = written;
  }
  // Past the ring (a hitch): what it still holds
  let seq = told.seq < written - items.length ? written - items.length : told.seq;
  for (; seq < written; seq++) {
    const item = items[seq % items.length];
    if (hasClock && shownStep[0] < item.step + 1) break;
    stepEvent.entityId = char.entityId;
    stepEvent.character = char;
    stepEvent.type = item.type;
    stepEvent.step = item.step;
    stepEvent.verticalSpeed = item.verticalSpeed;
    stepEvent.state = item.state;
    emitEvent(channel, stepEvent);
  }
  told.seq = seq;
  stepEvent.character = null as unknown as CharacterObject;
};

/**
 * Tells the characters' step events as they're shown (`APP_RENDER_SYNC` at `POSE_PRODUCERS`,
 * after physics' interpolation, registered before it): each once the shown step clock reaches its
 * `step + 1`, every one at once without a clock (physics not stepping).
 * @internal
 */
export const characterStepEventSystem = (world: ECSWorld) => {
  const channel = getStepEventChannel();
  if (!hasEventListeners(channel)) {
    wasHeard = false;
    return;
  }
  const isFresh = !wasHeard;
  wasHeard = true;
  const storage = world.getStorage(ComponentType.CHARACTER);
  let hasClock: boolean | undefined;
  // keys() + get(): the storage's own iterator allocates a [key, value] pair per entry
  for (const entityId of storage.keys()) {
    const char = storage.get(entityId);
    const events = (char?.controller?.state as Partial<CharacterMotionFacts> | undefined)?.events;
    if (!char || !events) continue;
    hasClock ??= readPresentationStep(world, shownStep);
    tellStepEvents(channel, char, events, hasClock, isFresh);
  }
};
