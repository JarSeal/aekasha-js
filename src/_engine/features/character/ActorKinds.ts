import type * as THREE from 'three/webgpu';
import type {
  ActorBrain,
  CharacterBrainFactory,
  CharacterBrainKinds,
  CharacterBrainSpec,
  CharacterControllerFactory,
  CharacterControllerKinds,
  CharacterControllerSpec,
} from './ActorTypes';
import type { CharacterIntent, CharacterObject } from './CharacterTypes';
import type { ZodType } from 'zod';
import type { EntityWorldBounds } from '../physics/types/PhysicsWorldBoundsTypes';
import { getECSWorld, getEntityIdByAppId } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { setTransformFromProps } from '../../kernel/ecs/ECSHelpers';
import { lwarn } from '../../utils/Logger';

/** A spec as the registries read it: any kind, its params untyped. */
type AnySpec = { kind: string; params?: unknown };

// The brain and controller kinds by name (p603 C1): the systems hold the instances, and only what
// rebuilds one from data (a save, a network message, createCharacterOfKind) needs the name.

const brainKinds = new Map<string, CharacterBrainFactory<never>>();
const controllerKinds = new Map<string, CharacterControllerFactory<never>>();
const controllerPreloads = new Map<string, () => Promise<void>>();
// p846 D2: the kinds' params schemas, registered in the debug env only (zod stays out of a build)
const brainParamsSchemas = new Map<string, ZodType>();
const controllerParamsSchemas = new Map<string, ZodType>();

/**
 * Registers a character brain kind: the factory that makes a brain from its params. Call it from
 * a feature's install (the engine's player brains are `character()`'s), so it exists before any
 * scene makes a character. A kind registered again replaces the old factory (the brains it made
 * keep running).
 * @template K the kind, a key of {@link CharacterBrainKinds} (add yours there first)
 * @param kind the name a {@link CharacterBrainSpec} gives
 * @param create makes the brain for a character
 * @example
 * ```ts
 * import { registerBrainKind } from 'aekasha/character';
 *
 * declare module 'aekasha/character' {
 *   interface CharacterBrainKinds {
 *     HOPPER: { everySteps?: number };
 *   }
 * }
 *
 * registerBrainKind('HOPPER', (params) => ({
 *   kind: 'HOPPER',
 *   think: (intent, step) => {
 *     intent.moveForward += 1; // A move lasts one step: write it every step
 *     if (step % (params.everySteps ?? 60) === 0) intent.jump = true;
 *   },
 * }));
 * ```
 */
export const registerBrainKind = <K extends keyof CharacterBrainKinds & string>(
  kind: K,
  create: CharacterBrainFactory<CharacterBrainKinds[K]>
): void => {
  if (brainKinds.has(kind)) lwarn(`registerBrainKind: replaced the brain kind '${kind}'.`);
  brainKinds.set(kind, create as CharacterBrainFactory<never>);
};

/** Removes a brain kind ({@link registerBrainKind}); the brains it made keep running. Returns false
 * when it wasn't registered. */
export const unregisterBrainKind = (kind: string): boolean => brainKinds.delete(kind);

/** The registered brain kinds, in registration order. */
export const getBrainKinds = (): string[] => [...brainKinds.keys()];

/**
 * Makes a brain from its spec with its kind's factory. Throws on a kind nobody registered.
 * @internal
 */
export const createBrain = (
  spec: CharacterBrainSpec,
  characterId: string
): ActorBrain<CharacterIntent> => {
  const { kind, params } = spec as AnySpec;
  const create = brainKinds.get(kind) as CharacterBrainFactory<unknown> | undefined;
  if (!create) {
    throw new Error(
      `Unknown brain kind '${kind}' (character '${characterId}'). Registered: ` +
        `${getBrainKinds().join(', ') || 'none'}. Register it with registerBrainKind.`
    );
  }
  return create(params ?? {}, characterId);
};

/**
 * Registers a zod schema for a brain kind's params: the debugger's forms read it, and a JSON
 * character's brain params are checked against it when it spawns. Register it in the debug env
 * only (a feature's `ctx.onDebug`, an app's `_dbg__` module), so zod stays out of a production
 * build, where the params go unchecked. A schema registered again replaces the old one.
 * @param kind the brain kind ({@link registerBrainKind})
 * @param schema its params' schema
 */
export const registerCharacterBrainParamsSchema = (kind: string, schema: ZodType): void => {
  brainParamsSchemas.set(kind, schema);
};

/** Removes a brain kind's params schema ({@link registerCharacterBrainParamsSchema}). Returns false
 * when it had none. */
export const unregisterCharacterBrainParamsSchema = (kind: string): boolean =>
  brainParamsSchemas.delete(kind);

/**
 * A brain kind's params schema, if one was registered (`registerCharacterBrainParamsSchema`).
 * @internal
 */
export const getCharacterBrainParamsSchema = (kind: string): ZodType | undefined =>
  brainParamsSchemas.get(kind);

/**
 * Registers a character controller kind: the factory that makes a character, its controller and
 * its body from the kind's params ({@link createCharacterOfKind}). Call it from a feature's install
 * (`DYNAMIC_CHARACTER` is `character()`'s). A kind registered again replaces the old factory.
 * @template K the kind, a key of {@link CharacterControllerKinds} (add yours there first)
 * @param kind the name a {@link CharacterControllerSpec} gives
 * @param create makes the character
 * @param opts see {@link ControllerKindOpts}
 */
export const registerControllerKind = <K extends keyof CharacterControllerKinds & string>(
  kind: K,
  create: CharacterControllerFactory<CharacterControllerKinds[K]>,
  opts?: ControllerKindOpts
): void => {
  if (controllerKinds.has(kind)) {
    lwarn(`registerControllerKind: replaced the controller kind '${kind}'.`);
  }
  controllerKinds.set(kind, create as CharacterControllerFactory<never>);
  if (opts?.preloadAsync) controllerPreloads.set(kind, opts.preloadAsync);
  else controllerPreloads.delete(kind);
};

/** {@link registerControllerKind}'s options. */
export type ControllerKindOpts = {
  /**
   * Loads what the factory loads on its first use (its code's chunk), so that after it the
   * factory starts the body's create before its first `await`: a scene's JSON characters are
   * preloaded while its assets load, then created inside the load's synchronous step, as its
   * physics bodies are (a create started after an `await` there could miss the load's settle).
   */
  preloadAsync?: () => Promise<void>;
};

/** Removes a controller kind ({@link registerControllerKind}); its characters stay. Returns false
 * when it wasn't registered. */
export const unregisterControllerKind = (kind: string): boolean => {
  controllerPreloads.delete(kind);
  return controllerKinds.delete(kind);
};

/** The registered controller kinds, in registration order. */
export const getControllerKinds = (): string[] => [...controllerKinds.keys()];

/**
 * Runs a controller kind's preload (`ControllerKindOpts.preloadAsync`), if it has one. Resolves
 * false for a kind nobody registered.
 * @internal
 */
export const preloadControllerKindAsync = async (kind: string): Promise<boolean> => {
  if (!controllerKinds.has(kind)) return false;
  await controllerPreloads.get(kind)?.();
  return true;
};

/**
 * Registers a zod schema for a controller kind's params, as
 * {@link registerCharacterBrainParamsSchema} does for a brain kind's: in the debug env only.
 * @param kind the controller kind ({@link registerControllerKind})
 * @param schema its params' schema
 */
export const registerCharacterControllerParamsSchema = (kind: string, schema: ZodType): void => {
  controllerParamsSchemas.set(kind, schema);
};

/** Removes a controller kind's params schema ({@link registerCharacterControllerParamsSchema}).
 * Returns false when it had none. */
export const unregisterCharacterControllerParamsSchema = (kind: string): boolean =>
  controllerParamsSchemas.delete(kind);

/**
 * A controller kind's params schema, if one was registered
 * (`registerCharacterControllerParamsSchema`).
 * @internal
 */
export const getCharacterControllerParamsSchema = (kind: string): ZodType | undefined =>
  controllerParamsSchemas.get(kind);

/** {@link createCharacterOfKind}'s options: plain data apart from an `Object3D` visual. */
export type CreateCharacterOfKindOpts = {
  /** The character's id. An existing character with it is replaced. */
  id: string;
  /** A display name (the debug tools show it). */
  name?: string;
  /** The visual root the body moves, or its app id (its entity becomes the character). */
  visual: THREE.Object3D | string;
  /** The controller's kind and params. */
  controller: CharacterControllerSpec;
  /** The brain's kind and params (none: code drives the character through its intent). */
  brain?: CharacterBrainSpec;
  /** Where the character starts: each axis given replaces the visual's own, set on its entity
   * before the body is made (the body starts at the entity's transform). */
  position?: { x?: number; y?: number; z?: number };
  /** Its starting rotation, Euler angles in radians (XYZ order), each axis given replacing the
   * visual's own, as `position`. A character's body doesn't rotate by contacts, so only its yaw
   * (`y`) usually differs. */
  rotation?: { x?: number; y?: number; z?: number };
  /** The character's own world bounds, sent with its body's create (`createCharacter`'s
   * `worldBounds`). */
  worldBounds?: EntityWorldBounds;
};

/**
 * Makes a character from data: its controller kind's factory ({@link registerControllerKind})
 * makes the character, the controller and the body, with the brain the spec names, at `position`
 * and `rotation` when given. What rebuilds a character from a save or a network message, and what
 * a scene's JSON characters are made with. Throws on an unknown kind or visual.
 * @returns the character once it exists
 * @example
 * ```ts
 * import { createCharacterOfKind } from 'aekasha/character';
 *
 * const character = await createCharacterOfKind({
 *   id: 'player',
 *   visual: 'playerMesh',
 *   controller: { kind: 'DYNAMIC_CHARACTER', params: { config: { height: 1.6 } } },
 *   brain: {
 *     kind: 'WORLD_FIXED',
 *     params: {
 *       bindings: {
 *         move: [{ device: 'KEYBOARD', up: ['w'], down: ['s'], left: ['a'], right: ['d'] }],
 *         jump: [{ device: 'KEYBOARD', keys: [' '] }],
 *       },
 *     },
 *   },
 * });
 * ```
 */
export const createCharacterOfKind = async (
  opts: CreateCharacterOfKindOpts
): Promise<CharacterObject> => {
  const { id, name, visual, brain, position, rotation, worldBounds } = opts;
  const controller = opts.controller as AnySpec;
  const create = controllerKinds.get(controller.kind) as
    | CharacterControllerFactory<unknown>
    | undefined;
  if (!create) {
    throw new Error(
      `Unknown controller kind '${controller.kind}' (character '${id}'). Registered: ` +
        `${getControllerKinds().join(', ') || 'none'}. Register it with registerControllerKind.`
    );
  }
  const world = getECSWorld();
  let object3D: THREE.Object3D | undefined;
  let entityId: number | undefined;
  if (typeof visual === 'string') {
    entityId = getEntityIdByAppId(visual, world);
    object3D =
      entityId === undefined
        ? undefined
        : (world.getComponent(entityId, ComponentType.OBJECT3D)?.value as
            | THREE.Object3D
            | undefined);
    if (!object3D) {
      throw new Error(`createCharacterOfKind: no Object3D with the app id '${visual}' ('${id}').`);
    }
  } else {
    object3D = visual;
    entityId = visual.userData.entityId as number | undefined;
  }
  if (position || rotation) {
    if (entityId === undefined || !world.isAlive(entityId)) {
      throw new Error(`createCharacterOfKind: the visual of '${id}' has no entity to place.`);
    }
    setTransformFromProps(entityId, object3D, { position, rotation }, world);
  }
  return create({
    id,
    name,
    visual: object3D,
    params: controller.params ?? {},
    brain,
    worldBounds,
  });
};
