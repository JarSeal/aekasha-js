import type * as THREE from 'three/webgpu';
import { createPhysicsEntity } from '../physics/PhysicsEntity';
import { getPhysicsSubStepIndex } from '../physics/PhysicsStepping';
import type { RigidBodyParams } from '../physics/types/PhysicsBodyTypes';
import type { ColliderParams } from '../physics/types/PhysicsColliderTypes';
import type { EntityWorldBounds } from '../physics/types/PhysicsWorldBoundsTypes';
import { type ECSWorld, getECSWorld, getEntityIdByAppId } from '../../kernel/ecs/ECS';
import type { FeatureContext } from '../../kernel/init/Features';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type {
  CharacterBodyKindField,
  CharacterControlMode,
  CharacterControlModeOptions,
  CharacterIntent,
  CharacterObject,
  LocomotionStateListener,
} from './CharacterTypes';
import { createIntent } from './CharacterIntent';
import type { ActorBrain, CharacterBrainSpec } from './ActorTypes';
import { createBrain } from './ActorKinds';
import { onEvent } from '../../kernel/events/EventChannel';
import { APP_RENDER_SYNC_ORDER, ECSSystemStage } from '../../kernel/loop/SystemStages';
import { characterStepEventSystem, getLocomotionStateChannel } from './CharacterEvents';
import { existsOrThrow } from '../../utils/Assert';
import { lerror, lwarn } from '../../utils/Logger';
import {
  loadDebugModuleAsync,
  useDebug,
  type DebugModuleRef,
} from '../../kernel/config/DebugModules';

export type {
  CharacterBodyPlan,
  CharacterConfigValues,
  CharacterControllerConfig,
  CharacterControlMode,
  CharacterController,
  CharacterIntent,
  CharacterObject,
  LocomotionState,
  LocomotionStateListener,
} from './CharacterTypes';

/** Character id → entity id, in the default ECS world (where createCharacter puts every
 * character). The characters themselves live in the CHARACTER component storage. */
const characterEntityIds = new Map<string, number>();
let onDeleteCharacter: { [characterId: string]: () => void } = {};
/** Entity id → the removers of its character's `onLocomotionStateChange` listeners (called when
 * the entity goes). */
const locomotionStateRemovers = new Map<number, (() => void)[]>();

/** After the other APP_PHYSICS_STEP systems (default order 0), so what those write to a
 * character's intent applies in the same sub-step, and after the brains. */
const CHARACTER_SYSTEM_ORDER = -10;
/** Between the app's systems (order 0) and the controllers: a brain sees what code wrote to the
 * intent this sub-step (eg. a turn overriding a player brain's heading). */
const CHARACTER_BRAIN_SYSTEM_ORDER = -5;

/** Runs every character's brain once per fixed physics sub-step, before the controllers. */
const characterBrainSystem = (world: ECSWorld, dt: number) => {
  const storage = world.getStorage(ComponentType.CHARACTER);
  const step = getPhysicsSubStepIndex();
  // keys() + get(): the storage's own iterator allocates a [key, value] pair per entry
  for (const entityId of storage.keys()) {
    const char = storage.get(entityId)!;
    char.brain?.think(char.intent, step, dt);
  }
};

/** Ticks every character's controller once per fixed physics sub-step. */
const characterControllerSystem = (world: ECSWorld, dt: number) => {
  const storage = world.getStorage(ComponentType.CHARACTER);
  const step = getPhysicsSubStepIndex();
  for (const entityId of storage.keys()) {
    const char = storage.get(entityId)!;
    char.controller?.tick(dt, char.intent, step);
  }
};

/**
 * Installs the characters' brain and controller systems and the `CHARACTER` delete hook (the
 * character feature's install).
 * @internal
 */
export const installCharacters = (ctx: FeatureContext) => {
  ctx.registerPlugin((world) => {
    world.addSystem(
      ECSSystemStage.APP_PHYSICS_STEP,
      'characterBrainSystem',
      characterBrainSystem,
      CHARACTER_BRAIN_SYSTEM_ORDER
    );
    world.addSystem(
      ECSSystemStage.APP_PHYSICS_STEP,
      'characterControllerSystem',
      characterControllerSystem,
      CHARACTER_SYSTEM_ORDER
    );
    world.addSystem(
      ECSSystemStage.APP_RENDER_SYNC,
      'characterStepEventSystem',
      characterStepEventSystem,
      APP_RENDER_SYNC_ORDER.POSE_PRODUCERS
    );
  });

  // Every way a character's entity goes (deleteCharacter, a scene change, the debugger, a direct
  // world.deleteEntity) cleans up the same way.
  ctx.registerComponentHooks(ComponentType.CHARACTER, {
    onDeleteEntity: (entityId, world) => {
      const char = world.getComponent(entityId, ComponentType.CHARACTER);
      if (!char) return;
      char.brain?.dispose?.();
      char.brain = undefined;
      char.controller?.dispose?.();
      if (characterEntityIds.get(char.id) === entityId) characterEntityIds.delete(char.id);
      const removers = locomotionStateRemovers.get(entityId);
      locomotionStateRemovers.delete(entityId);
      if (removers) for (let i = 0; i < removers.length; i++) removers[i]();
      const onDelete = onDeleteCharacter[char.id];
      delete onDeleteCharacter[char.id];
      onDelete?.();
      // The entity still exists while its hooks run
      queueCharactersDebuggerUpdate();
    },
  });
};

/** {@link createCharacter}'s options. The body's kind (eg. `'HUMANOID'`) is usually its body
 * plan's `bodyKind`. */
export type CreateCharacterOpts = CharacterBodyKindField & {
  /** The character's id: the public handle ({@link getCharacterById}, {@link deleteCharacter}). */
  id: string;
  /** A display name (the debug tools show it). */
  name?: string;
  /** The (possibly compound) physics body: colliders and an optional shared rigid body. */
  physicsParams: { colliders: ColliderParams | ColliderParams[]; rigidBody?: RigidBodyParams };
  /** The visual root (eg. a mesh or a group made with createMeshEntity or createGroupEntity), or
   * its app id: its entity becomes the character. */
  visual: THREE.Object3D | string;
  /** The intent the controller reads (default: a new one). */
  intent?: CharacterIntent;
  /** The brain that writes the intent (see {@link setCharacterBrain}), made by the controller's
   * creator (it may suggest controller configuration first). Disposed with the character; when
   * the creation rejects, it's still the caller's to dispose. */
  brain?: ActorBrain<CharacterIntent>;
  // p102
  /** The character's own world bounds (`setEntityWorldBounds`), sent with its body's create.
   * Without them it follows the scene's, deleted by default when it falls out: a player usually
   * wants `{ action: 'CALLBACK', onExit }` (its respawn; no box keeps the scene's) or
   * `{ ignore: true }`. */
  worldBounds?: EntityWorldBounds;
};

/**
 * Creates a character: adds the physics body, a `CHARACTER` component ({@link CharacterObject})
 * and `TAG_IS_CHARACTER` to the visual's entity. Deleting that entity any way deletes the
 * character and disposes of its brain and controller. An existing character with the same id is
 * replaced. Controllers build on this (eg. createDynamicCharacter): a character created here alone
 * has no controller, so nothing moves it. It rejects when the visual's entity is deleted while
 * its body is created (a scene exit), with no character made.
 * @param opts see {@link CreateCharacterOpts}
 * @returns the character ({@link CharacterObject})
 */
export const createCharacter = async (opts: CreateCharacterOpts) => {
  const { id, name, bodyKind, physicsParams, visual, intent = createIntent(), brain } = opts;
  const { worldBounds } = opts;

  if (deleteCharacter(id)) {
    lwarn(`createCharacter: replaced the existing character with id '${id}'.`);
  }

  const ecsWorld = getECSWorld();
  const visualAppId = typeof visual === 'string' ? visual : (visual.userData.id as string);
  const entityId: number = existsOrThrow(
    (typeof visual === 'string' ? undefined : visual.userData.entityId) ??
      (visualAppId !== undefined ? getEntityIdByAppId(visualAppId, ecsWorld) : undefined),
    `Could not find the entity of visual '${visualAppId}' in createCharacter.`
  );
  existsOrThrow(
    ecsWorld.getComponent(entityId, ComponentType.OBJECT3D),
    `The entity of visual '${visualAppId}' has no Object3D in createCharacter.`
  );
  const visualId = ecsWorld.getComponent(entityId, ComponentType.APP_ID)?.id ?? visualAppId;

  await createPhysicsEntity(
    { colliders: physicsParams.colliders, body: physicsParams.rigidBody, target: entityId },
    // FULL over a streaming cell's creation scope: characters have no tiers (p420 owns theirs)
    { world: ecsWorld, initialTier: 'FULL', ...(worldBounds ? { worldBounds } : {}) }
  );
  // The create's await: the visual's entity may have been deleted meanwhile (a scene exit during
  // a WORKER_THREAD create), and then it got no body. A character on it would never be cleaned up
  if (!ecsWorld.isAlive(entityId)) {
    throw new Error(
      `createCharacter: the entity of visual '${visualAppId}' was deleted while its body was created.`
    );
  }

  const char: CharacterObject = {
    id,
    name,
    bodyKind,
    entityId,
    visualId,
    intent,
    controlMode: 'CONTROLLED',
    brain,
  };
  ecsWorld.addComponent(entityId, ComponentType.CHARACTER, char);
  ecsWorld.addComponent(entityId, ComponentType.TAG_IS_CHARACTER, true);
  characterEntityIds.set(id, entityId);

  updateCharactersDebuggerGUI();

  return char;
};

/** Deletes a character's entity: its physics body, mesh and bindings go with it (the CHARACTER
 * delete hook). Returns false when no character has this id. */
export const deleteCharacter = (id: string) => {
  const entityId = characterEntityIds.get(id);
  if (entityId === undefined) return false;
  getECSWorld().deleteEntity(entityId);
  return true;
};

/** Deletes all characters of the world (default: the default ECS world). */
export const deleteAllCharacters = (world: ECSWorld = getECSWorld()) => {
  const entityIds = [...world.getEntitiesWith(ComponentType.CHARACTER)];
  for (let i = 0; i < entityIds.length; i++) world.deleteEntity(entityIds[i]);
  onDeleteCharacter = {};
};

/** Calls `fn` when the character with this id is deleted (any way). One function per id: a new
 * one replaces the old. */
export const registerOnDeleteCharacter = (id: string, fn: () => void) =>
  (onDeleteCharacter[id] = fn);

/** Every character of the world (default: the default ECS world), as a new array. */
export const getCharacters = (world: ECSWorld = getECSWorld()): CharacterObject[] => {
  const storage = world.getStorage(ComponentType.CHARACTER);
  const characters: CharacterObject[] = [];
  for (const entityId of storage.keys()) characters.push(storage.get(entityId)!);
  return characters;
};

/** The character with this id, or undefined. */
export const getCharacterById = (id: string): CharacterObject | undefined => {
  const entityId = characterEntityIds.get(id);
  if (entityId === undefined) return undefined;
  return getECSWorld().getComponent(entityId, ComponentType.CHARACTER);
};

/**
 * Sets who moves a character's body ({@link CharacterControlMode}): `PHYSICS_ONLY` hands it to
 * physics alone, `HELD` keeps it still where it stands, `DETACHED` takes it out of the simulation,
 * and `CONTROLLED` gives it back to the controller (from `PHYSICS_ONLY` or `DETACHED`, the
 * character gets up first). With `opts.place` (into `CONTROLLED` only) the body is put there
 * upright and gets up. The controller applies the change on its next tick (this step's, from an
 * `APP_PHYSICS_STEP` system of order above -10), so nothing outside the tick touches the body. A
 * later call before that tick wins, its place with it (none clears an earlier one's).
 * @returns false when no character has this id, or for a place with another mode than
 * `CONTROLLED` (warned; nothing changes)
 * @example
 * ```ts
 * import { setControlMode } from 'aekasha/character';
 *
 * setControlMode('player', 'HELD'); // a cutscene holds the player still
 * setControlMode('player', 'CONTROLLED', { place: { position: { x: 2, y: 0.9, z: 0 }, yaw: 0 } });
 * ```
 */
export const setControlMode = (
  id: string,
  mode: CharacterControlMode,
  opts?: CharacterControlModeOptions
) => {
  const char = getCharacterById(id);
  if (!char) return false;
  const place = opts?.place;
  if (place && mode !== 'CONTROLLED') {
    lwarn(
      `[Character] setControlMode: a place goes with 'CONTROLLED' only, not '${mode}' (character '${id}'). Nothing changed.`
    );
    return false;
  }
  char.controlMode = mode;
  // A copy: the caller's objects are theirs (plain data, read at the tick)
  char.controlPlace = place
    ? {
        position: { x: place.position.x, y: place.position.y, z: place.position.z },
        yaw: place.yaw,
      }
    : undefined;
  return true;
};

/**
 * Switches a character's brain, eg. for a cutscene, a possession or a disconnected player handed
 * to an AI: makes the new brain from its spec ({@link CharacterBrainSpec}, a kind registered with
 * `registerBrainKind`), disposes the old one and sets the new one's configuration defaults on the
 * controller (a debug edit of those keys is overwritten). The intent's persistent fields (`run`,
 * `crouch`, `faceYaw`) are left as they are. Takes effect from the next brain run (this sub-step's
 * when called from an `APP_PHYSICS_STEP` system of order above -5).
 * @param spec the new brain, or null for none (code drives the character)
 * @returns false when no character has this id
 * @example
 * ```ts
 * import { setCharacterBrain } from 'aekasha/character';
 *
 * setCharacterBrain('player', null); // a cutscene drives it through its intent
 * ```
 */
export const setCharacterBrain = (id: string, spec: CharacterBrainSpec | null): boolean => {
  const char = getCharacterById(id);
  if (!char) return false;
  // Before the old one goes: a factory that throws leaves the character as it was
  const next = spec ? createBrain(spec, id) : undefined;
  char.brain?.dispose?.();
  char.brain = next;
  if (next?.configDefaults) char.controller?.config?.applyDefaults?.(next.configDefaults);
  updateCharactersDebuggerGUI('WINDOW');
  return true;
};

/**
 * Calls `listener` once per change of a character's locomotion state ({@link LocomotionState}),
 * from its controller's tick: the `character.locomotionState` event channel's listener for the
 * character's entity, a throw logged without stopping the others or the physics sub-step. The
 * listener goes with the character (a new character with the same id needs a new one). Returns a
 * function that removes it (a no-op when no character has this id).
 */
export const onLocomotionStateChange = (id: string, listener: LocomotionStateListener) => {
  const entityId = characterEntityIds.get(id);
  if (entityId === undefined) {
    lwarn(`onLocomotionStateChange: no character with id '${id}'.`);
    return () => {};
  }
  const remove = onEvent(
    getLocomotionStateChannel(),
    ({ state, prevState, character }) => {
      try {
        listener(state, prevState, character);
      } catch (err) {
        lerror(`Locomotion state listener of character '${character.id}' threw:`, err);
      }
    },
    { entityId }
  );
  let removers = locomotionStateRemovers.get(entityId);
  if (!removers) {
    removers = [];
    locomotionStateRemovers.set(entityId, removers);
  }
  removers.push(remove);
  return () => {
    remove();
    const list = locomotionStateRemovers.get(entityId);
    const index = list ? list.indexOf(remove) : -1;
    if (index !== -1) list!.splice(index, 1);
  };
};

// Debugger stuff for characters
// *****************************

type CharacterDebugModule = typeof import('./debug/_dbg__Character');
let debugGUI: DebugModuleRef<CharacterDebugModule> | null = null;

/** Loads the characters' debug tools (debug environment only; `InitEngine` calls it). */
export const registerCharacterTools = async () => {
  debugGUI = await loadDebugModuleAsync(() => import('./debug/_dbg__Character'), true);
  // The character channels' descriptions for the Events tab (the hook runs in the debug env only)
  useDebug(debugGUI)?._registerCharacterEventsDebug();
};

/** Creates the Characters debugger tab (debug environment only; `InitEngine` calls it). */
export const createCharactersDebuggerGUI = () => {
  useDebug(debugGUI, true)?._createCharactersDebuggerGUI();
};

/**
 * For controllers: applies the character's saved debug config overrides (the Character state
 * window's tuned values; debug environment only, a no-op elsewhere). Call it once, right after
 * assigning `character.controller`, so its `config.onChange` recomputes what derives from them.
 * The controller's `config.initial` never contains them.
 */
export const applySavedCharacterConfig = (char: CharacterObject) => {
  useDebug(debugGUI)?._applySavedCharacterConfig(char);
};

/** Refreshes the Characters debugger tab's list and the open character window, or only one of
 * them (a no-op outside the debug environment). */
export const updateCharactersDebuggerGUI = (only?: 'LIST' | 'WINDOW') => {
  useDebug(debugGUI, true)?._updateCharactersDebuggerGUI(only);
};

let isCharactersDebuggerUpdateQueued = false;
/** One debugger update after the current task's deletions (eg. a whole scene's characters). */
const queueCharactersDebuggerUpdate = () => {
  if (!debugGUI || isCharactersDebuggerUpdateQueued) return;
  isCharactersDebuggerUpdateQueued = true;
  queueMicrotask(() => {
    isCharactersDebuggerUpdateQueued = false;
    updateCharactersDebuggerGUI();
  });
};
