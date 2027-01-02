// A character's tumbles shown as its ragdoll (p406 Phase 5, T1): the API's chunk. The capsule tumbles
// as the controller has it (the simulation unchanged), and the instance's `VISUAL` ragdoll takes the
// visual's place from the frame that first shows the tumble (`character.stepEvent`'s
// `STATE_ENTERED` `TUMBLE`, told once the shown step clock reaches it) to the frame that first shows
// it getting up (any other state), where the get-up plays on the capsule (`getUp.at: 'CAPSULE'`).
// The start is from the shown pose, moving as it moved (its last two frames' records), at weight 1 at
// once: the bodies are where the pose is, pulled toward where the get-up will start (the tether,
// `RagdollTether.ts`). It doesn't hand the character off, and a ragdoll the app
// has going is left alone. Each binding is a listener on the character's entity, removed with the
// instance (the feature's dispose hook) or by `setRagdollOnTumble(…, null)`.
import { getECSWorld, type ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { getEventChannel, onEvent } from '../../../kernel/events/EventChannel';
import { lwarn } from '../../../utils/Logger';
import type { CharacterShownStepEvent } from '../../character/CharacterTypes';
import type { AnimationData } from '../AnimationTypes';
import { loadRagdollRuntimeAsync, startRagdollAsync, stopRagdoll } from './RagdollApi';
import { findRagdollCharacter } from './RagdollCharacter';
import {
  GET_UP_SPOT,
  TETHER,
  type RagdollTetherOptions,
  type RagdollTumble,
  type RagdollTumbleOptions,
} from './RagdollTypes';

/** The tether's defaults (`RagdollTetherOptions`) */
const DEFAULT_SLACK = 0.1;
const DEFAULT_TIME = 0.3;
const DEFAULT_MAX_ACCELERATION = 12;

/**
 * A tumble's tether's numbers (`TETHER`'s slots) from its options, null for `false`.
 * @internal
 */
export const createTetherNumbers = (
  opts: RagdollTetherOptions | false | undefined
): Float64Array | null => {
  if (opts === false) return null;
  const numbers = new Float64Array(3);
  numbers[TETHER.SLACK] = opts?.slack ?? DEFAULT_SLACK;
  numbers[TETHER.TIME] = opts?.time ?? DEFAULT_TIME;
  numbers[TETHER.MAX_ACCELERATION] = opts?.maxAcceleration ?? DEFAULT_MAX_ACCELERATION;
  return numbers;
};

/** A tumble's stop: its get-up where the capsule is */
const GET_UP_AT_CAPSULE = { at: 'CAPSULE' } as const;

/** What a binding's listener does with its character's shown step events */
const createTumbleListener = (
  entityId: number,
  world: ECSWorld,
  data: AnimationData,
  tumble: RagdollTumble
) => {
  /** A tumble's start waiting for its ragdoll to be made (no pool) */
  let isStarting = false;
  const markTumble = () => {
    const ragdoll = data.ragdoll;
    if (ragdoll?.phase !== 'ACTIVE' || ragdoll.tumble) return;
    ragdoll.tumble = tumble;
    // The get-up's spots read again at the tether's first pull (the graph's clips may have changed)
    tumble.hasSpots = false;
  };
  return (event: CharacterShownStepEvent) => {
    if (event.type !== 'STATE_ENTERED') return;
    if (world.getComponent(entityId, ComponentType.ANIMATION) !== data) return;
    const ragdoll = data.ragdoll;
    if (event.state === 'TUMBLE') {
      // A ragdoll already going or waiting (the app's, a death) keeps the visual
      if (ragdoll && (ragdoll.phase === 'ACTIVE' || ragdoll.pendingStart)) return;
      const started = startRagdollAsync(entityId, {
        mode: 'VISUAL',
        from: 'SHOWN',
        blendTime: 0,
        handOff: false,
        world,
      });
      // A pooled start is made in the call; a fallback's once its bodies exist
      markTumble();
      if (data.ragdoll?.tumble === tumble) return;
      isStarting = true;
      void started.then((isStarted) => {
        isStarting = false;
        if (isStarted) markTumble();
      });
      return;
    }
    // Getting up (or any state but the tumble): the ragdoll's get-up on the capsule
    if (ragdoll?.tumble === tumble && ragdoll.phase === 'ACTIVE') {
      stopRagdoll(entityId, { getUp: GET_UP_AT_CAPSULE, world });
    } else if (isStarting && ragdoll?.pendingStart) {
      // Up before its ragdoll was made: the start dropped
      isStarting = false;
      stopRagdoll(entityId, { world });
    }
  };
};

/**
 * Shows an animated character's tumbles as its `VISUAL` ragdoll: from the frame that first shows the
 * controller's tumble (the locomotion state `TUMBLE`) the ragdoll takes the visual's place, starting
 * from the pose as shown and moving as it moved, pulled toward where the get-up at the tumbling
 * capsule will put its pelvis (`tether`), and
 * from the frame that shows it getting up the graph's get-up plays where the capsule is
 * (`stopRagdoll`'s `getUp.at: 'CAPSULE'`), the side the ragdoll lies on picking the clip. The
 * capsule tumbles as it would without it: the simulation doesn't change. A ragdoll the app has going
 * (or waiting for its create) when a tumble starts is left as it is. `null` stops it.
 *
 * Make the instance's `VISUAL` ragdoll first (`createRagdollAsync`, in the scene's load code): a
 * tumble without one makes it, and shows it a frame or more late.
 * @param entityId the character's animated instance (its root the character's entity, or its graph
 * attached with `character`)
 * @param opts the tumbles' settings, or null to show them by the graph again
 * @param world the instance's world (default: the default world, the only one with physics)
 * @returns whether it was set: false (warned) for an entity that isn't an animated instance of the
 * default world, an instance that isn't a character's, or one whose ragdoll is `SIMULATED` (an
 * instance's ragdoll has one mode); `null` is always taken
 * @remarks The graph needs nothing new: the ragdoll's Facts (`ragdoll`, `ragdollGetUp`) take it into
 * its ragdoll AnimState and out into the get-up by the side, as any ragdoll's do. The binding goes
 * with the instance.
 * @example
 * ```ts
 * import { createRagdollAsync, setRagdollOnTumble } from 'aekasha/animation';
 *
 * // In the scene's load code, on the player's animated visual
 * await createRagdollAsync(playerVisualId, { mode: 'VISUAL' });
 * setRagdollOnTumble(playerVisualId, {});
 * ```
 */
export const setRagdollOnTumble = (
  entityId: number,
  opts: RagdollTumbleOptions | null,
  world?: ECSWorld
): boolean => {
  const ecsWorld = world ?? getECSWorld();
  const label = `setRagdollOnTumble (entity ${entityId})`;
  const data = ecsWorld.getComponent(entityId, ComponentType.ANIMATION);
  if (!data) {
    if (opts) lwarn(`${label}: not set: it isn't an animated instance (no ANIMATION).`);
    return !opts;
  }
  data.ragdollTumble?.remove();
  if (!opts) return true;
  const character = findRagdollCharacter(data, entityId, ecsWorld);
  const why =
    ecsWorld !== getECSWorld()
      ? "it isn't in the default world (physics' only one)"
      : !character
        ? "it isn't a character's instance (its root a character's entity, or its graph attached with `character`)"
        : data.ragdoll?.mode === 'SIMULATED'
          ? 'its ragdoll is SIMULATED (a tumble shows a VISUAL one, and an instance has one mode)'
          : undefined;
  if (why) {
    lwarn(`${label}: not set: ${why}.`);
    return false;
  }
  bindRagdollTumble(data, entityId, character!.entityId, opts, ecsWorld);
  return true;
};

// p406 Phase 5 (T8)
/**
 * Binds an instance's tumbles to its `VISUAL` ragdoll by its character's entity, unchecked: a JSON
 * character's `ragdoll.onTumble` in the scene's load, before its body (and so its `CHARACTER`)
 * exists. `setRagdollOnTumble` after its checks. A binding before is removed.
 * @internal
 */
export const bindRagdollTumble = (
  data: AnimationData,
  entityId: number,
  characterEntityId: number,
  opts: RagdollTumbleOptions,
  ecsWorld: ECSWorld
) => {
  data.ragdollTumble?.remove();
  const tumble: RagdollTumble = {
    characterEntityId,
    tether: createTetherNumbers(opts.tether),
    spots: new Float64Array(GET_UP_SPOT.COUNT),
    hasSpots: false,
  };
  const removeListener = onEvent(
    getEventChannel('character.stepEvent'),
    createTumbleListener(entityId, ecsWorld, data, tumble),
    { entityId: tumble.characterEntityId }
  );
  const binding = {
    tumble,
    remove: () => {
      removeListener();
      if (data.ragdollTumble === binding) data.ragdollTumble = null;
    },
  };
  data.ragdollTumble = binding;
  // The first tumble's start taken in its call
  void loadRagdollRuntimeAsync();
};
