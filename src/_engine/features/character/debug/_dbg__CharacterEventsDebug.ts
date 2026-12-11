// The character channels' debug descriptions (p379 Phase 3): how the Events tab's recorder and
// world marks show `character.locomotionState` and `character.stepEvent`, each at the character's
// entity. Registered by the character debug hook.
import { registerEventChannelDebug } from '../../../debug/EventChannelDebug';
import { setFromEntityPosition } from '../../../kernel/events/debug/_dbg__EventPositions';
import type {
  CharacterLocomotionStateEvent,
  CharacterObject,
  CharacterShownStepEvent,
} from '../CharacterTypes';

/** A character's name in a line: its display name, else its id */
const getCharacterLabel = (character: CharacterObject) => character.name || character.id;

/**
 * A locomotion state change's line: "hero: WALK → RUN".
 * @internal
 */
export const describeLocomotionStateEvent = (event: Readonly<CharacterLocomotionStateEvent>) =>
  `${getCharacterLabel(event.character)}: ${event.prevState} → ${event.state}`;

/**
 * A shown step event's line: "hero: LAND 4.2 m/s", "hero: TAKE_OFF 3.1 m/s", "hero: entered RUN".
 * @internal
 */
export const describeShownStepEvent = (event: Readonly<CharacterShownStepEvent>) => {
  const who = getCharacterLabel(event.character);
  if (event.type === 'STATE_ENTERED') return `${who}: entered ${event.state}`;
  return `${who}: ${event.type} ${Math.abs(event.verticalSpeed).toFixed(1)} m/s`;
};

/**
 * Registers the character channels' debug descriptions (the character debug hook).
 * @internal
 */
export const _registerCharacterEventsDebug = () => {
  registerEventChannelDebug('character.locomotionState', {
    describe: describeLocomotionStateEvent,
    position: (event, out) => setFromEntityPosition(event.entityId, out),
  });
  registerEventChannelDebug('character.stepEvent', {
    describe: describeShownStepEvent,
    position: (event, out) => setFromEntityPosition(event.entityId, out),
  });
};
