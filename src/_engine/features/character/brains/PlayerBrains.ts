import type * as THREE from 'three/webgpu';
import type {
  ActionBindings,
  ActionDefs,
  ActionMap,
  ActionState,
  InputMapDefs,
} from '../../../kernel/input/ActionTypes';
import { createActionMap, getActionMap } from '../../../kernel/input/Actions';
import { getMainCamera } from '../../../kernel/camera/Camera';
import { getECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { addIntentMove, yawFromDirection } from '../CharacterIntent';
import type { CharacterConfigValues, CharacterIntent } from '../CharacterTypes';
import type { ActorBrain } from '../ActorTypes';
import { registerBrainKind } from '../ActorKinds';
import { getCharacterById } from '../Character';

// The engine's player brains (p603 C4, p610 D5): each reads an action map at the step, so the
// intent is written once per fixed step from the same sample on every run: its own
// (`<characterId>:input`, GAMEPLAY context) built from its `bindings`, or an input map JSON's
// (`inputMap`, p771), which the scene load creates and the brain only reads. They write the intent
// only; the controller's tick is what moves the body.

/** `TOGGLE`: a press switches the state (default). `HOLD`: on while the binding is held. */
export type PlayerBrainHoldMode = 'TOGGLE' | 'HOLD';

/** The actions every player brain has besides its movement: part of {@link TankBrainActions} and
 * {@link DirectionalBrainActions}. */
export type PlayerBrainCommonActions = {
  /** A press jumps (on the step it's sampled for). */
  jump: { type: 'BUTTON' };
  /** Run (see `runMode`). */
  run: { type: 'BUTTON' };
  /** Crouch (see `crouchMode`). */
  crouch: { type: 'BUTTON' };
};

/** The `TANK` brain's movement actions: `turn` positive to the left (counter-clockwise, as the
 * intent's `turn`) and `forward` positive forward, both -1 to 1. */
export type TankBrainMoveActions = {
  turn: { type: 'AXIS_1D' };
  forward: { type: 'AXIS_1D' };
};

/** The `TANK` brain's actions: {@link TankBrainMoveActions} and the common ones. */
export type TankBrainActions = PlayerBrainCommonActions & TankBrainMoveActions;

/** The `WORLD_FIXED` and `CAMERA_RELATIVE` brains' movement action: `move` up = North
 * (`WORLD_FIXED`) or screen-up (`CAMERA_RELATIVE`), right = East or screen-right. */
export type DirectionalBrainMoveActions = {
  move: { type: 'AXIS_2D' };
};

/** The `WORLD_FIXED` and `CAMERA_RELATIVE` brains' actions: {@link DirectionalBrainMoveActions}
 * and the common ones. */
export type DirectionalBrainActions = PlayerBrainCommonActions & DirectionalBrainMoveActions;

/**
 * The input maps a player brain can read (`inputMap`): the ids in `TDefs` (default
 * `InputMapDefs`, the gathered `*.inputMap.json`s) whose map has the brain's movement actions,
 * and whose `jump`, `run` and `crouch`, the ones it has, are `BUTTON`s. None before a map is
 * declared.
 * @template TMoveActions the brain's movement actions ({@link TankBrainMoveActions},
 * {@link DirectionalBrainMoveActions})
 * @template TDefs the maps' action types by id
 */
export type PlayerBrainInputMapId<TMoveActions, TDefs = InputMapDefs> = {
  [K in keyof TDefs]: TDefs[K] extends TMoveActions & Partial<PlayerBrainCommonActions> ? K : never;
}[keyof TDefs] &
  string;

/**
 * Where a player brain's actions come from: `bindings` for a map of its own, or `inputMap` for
 * an input map JSON's.
 * @template TActions the brain's actions
 * @template TMoveActions its movement actions, which an input map must have
 */
export type PlayerBrainInput<TActions extends ActionDefs, TMoveActions> =
  | {
      /** Each action's bindings (an action without any reads idle), in the brain's own action map
       * `<characterId>:input`, which it deletes with itself. `'default'`: the engine's keyboard
       * and gamepad set for the brain's actions ({@link DEFAULT_TANK_BRAIN_BINDINGS},
       * {@link DEFAULT_DIRECTIONAL_BRAIN_BINDINGS}). */
      bindings: ActionBindings<TActions> | 'default';
      inputMap?: never;
    }
  | {
      /**
       * An input map JSON's id (`*.inputMap.json`) in place of `bindings`: the brain reads that
       * map, which the scene load creates for a scene whose JSON names it (the boot for an
       * app-wide one), so a help view (`getInputHelp`) lists the player's controls and a rebind
       * (`getActionMap(id).setBindings`) changes them. The map needs the brain's movement actions,
       * and its `jump`, `run` and `crouch` are `BUTTON`s (one it hasn't reads idle); the brain
       * throws at its creation otherwise, and when the map isn't created. The brain neither owns
       * nor deletes it, and the map's scene is its JSON's, so there's no `sceneId`. While the map
       * doesn't exist (a character kept into a scene that doesn't name it) the brain reads nothing.
       */
      inputMap: PlayerBrainInputMapId<TMoveActions>;
      bindings?: never;
      sceneId?: never;
    };

/** The params every player brain has. */
export type PlayerBrainCommonParams = {
  /** How the run binding works (default `TOGGLE`). */
  runMode?: PlayerBrainHoldMode;
  /** How the crouch binding works (default `TOGGLE`). */
  crouchMode?: PlayerBrainHoldMode;
  /** Turn toward the move direction while moving: sets the controller's `turnToMoveDirection`
   * unless the character's `config` gives it. Default: off for `TANK`, on for the others. */
  turnToMoveDirection?: boolean;
  /** With `bindings`: the brain's action map is active only while this scene is the current one
   * (and listed under it in the debugger's key shortcuts). Leave it out for a character that lives
   * across scenes. (An `inputMap`'s scene is its JSON's.) */
  sceneId?: string;
};

/**
 * The `TANK` player brain's params: turn bindings turn the character, forward bindings move it
 * along its facing. Its action map is `<characterId>:input`, or the `inputMap` it names.
 * @example
 * ```ts
 * const params: TankBrainParams = {
 *   bindings: {
 *     turn: [
 *       { device: 'KEYBOARD', negative: ['d'], positive: ['a'] },
 *       { device: 'GAMEPAD', axis: 'LEFT_X', invert: true },
 *     ],
 *     forward: [
 *       { device: 'KEYBOARD', negative: ['s'], positive: ['w'] },
 *       { device: 'GAMEPAD', axis: 'LEFT_Y' },
 *     ],
 *     jump: [{ device: 'KEYBOARD', keys: [' '] }, { device: 'GAMEPAD', button: 'SOUTH' }],
 *   },
 * };
 * ```
 */
export type TankBrainParams = PlayerBrainCommonParams &
  PlayerBrainInput<TankBrainActions, TankBrainMoveActions>;

/** The `WORLD_FIXED` player brain's params: `move` goes North (-Z), South, West (-X) and East.
 * Its action map is `<characterId>:input`, or the `inputMap` it names. */
export type WorldFixedBrainParams = PlayerBrainCommonParams &
  PlayerBrainInput<DirectionalBrainActions, DirectionalBrainMoveActions> &
  WorldFixedBrainTurnParams;

/** The `WORLD_FIXED` and `CAMERA_RELATIVE` brains' turn params. */
export type WorldFixedBrainTurnParams = {
  /** When the move stops, keep turning in place (at `rotateSpeed`) until the character faces the
   * last direction it moved in: a tap turns it all the way. Sets the controller's
   * `turnToLastMoveDirection` unless the character's `config` gives it; the brain reads the
   * controller's at the release (a debug edit counts), and acts only while its
   * `turnToMoveDirection` is on too (it finishes that turn). Default true. */
  turnToLastMoveDirection?: boolean;
  /**
   * With `turnToLastMoveDirection`: a diagonal held this long (ms, counted in steps) before the
   * move stops is the last direction, so keys of a diagonal let go a step or two apart don't end
   * on one of its two directions. Default 80, 0 turns it off.
   */
  releaseGraceMs?: number;
};

/** The `CAMERA_RELATIVE` player brain's params: as `WORLD_FIXED`, with `move` along the camera's
 * view on the ground (up = screen-up), read at the step. */
export type CameraRelativeBrainParams = WorldFixedBrainParams & {
  /** The camera's entity (default: the main camera, also while the debug camera is on). */
  cameraEntityId?: number;
};

const COMMON_ACTIONS = {
  jump: { type: 'BUTTON', name: 'Jump' },
  run: { type: 'BUTTON', name: 'Run' },
  crouch: { type: 'BUTTON', name: 'Crouch' },
} as const satisfies ActionDefs;

const TANK_ACTIONS = {
  turn: { type: 'AXIS_1D', name: 'Turn', description: 'Positive turns left' },
  forward: { type: 'AXIS_1D', name: 'Forward', description: 'Positive moves forward' },
  ...COMMON_ACTIONS,
} as const satisfies ActionDefs;

const DIRECTIONAL_ACTIONS = {
  move: { type: 'AXIS_2D', name: 'Move' },
  ...COMMON_ACTIONS,
} as const satisfies ActionDefs;

// p846 D1: the bindings a JSON character's brain gets with `bindings: 'default'`
const COMMON_DEFAULT_BINDINGS = {
  jump: [
    { device: 'KEYBOARD', keys: [' '] },
    { device: 'GAMEPAD', button: 'SOUTH' },
  ],
  run: [
    { device: 'KEYBOARD', keys: ['Shift'] },
    { device: 'GAMEPAD', button: 'LEFT_STICK' },
  ],
  crouch: [
    { device: 'KEYBOARD', keys: ['Control'] },
    { device: 'GAMEPAD', button: 'EAST' },
  ],
} as const satisfies ActionBindings<typeof COMMON_ACTIONS>;

/**
 * The `TANK` brain's default bindings (`bindings: 'default'`): A and D or the left stick turn, W
 * and S or the left stick move, Space or South jumps, Shift or the left stick's press runs, Control
 * or East crouches.
 */
export const DEFAULT_TANK_BRAIN_BINDINGS: Readonly<ActionBindings<TankBrainActions>> = {
  turn: [
    { device: 'KEYBOARD', negative: ['d'], positive: ['a'] },
    { device: 'GAMEPAD', axis: 'LEFT_X', invert: true },
  ],
  forward: [
    { device: 'KEYBOARD', negative: ['s'], positive: ['w'] },
    { device: 'GAMEPAD', axis: 'LEFT_Y' },
  ],
  ...COMMON_DEFAULT_BINDINGS,
};

/**
 * The `WORLD_FIXED` and `CAMERA_RELATIVE` brains' default bindings (`bindings: 'default'`): W, A,
 * S and D or the left stick move, Space or South jumps, Shift or the left stick's press runs,
 * Control or East crouches.
 */
export const DEFAULT_DIRECTIONAL_BRAIN_BINDINGS: Readonly<ActionBindings<DirectionalBrainActions>> =
  {
    move: [
      { device: 'KEYBOARD', up: ['w'], down: ['s'], left: ['a'], right: ['d'] },
      { device: 'GAMEPAD', stick: 'LEFT' },
    ],
    ...COMMON_DEFAULT_BINDINGS,
  };

/** A player brain's own action map's id (with `bindings`): `<characterId>:input`. */
export const getPlayerBrainActionMapId = (characterId: string) => `${characterId}:input`;

/** A run or crouch action into the intent: `HOLD` follows the binding, `TOGGLE` switches on each
 * press (two presses in one sample switch twice). */
const applyStateAction = (
  intent: CharacterIntent,
  key: 'run' | 'crouch',
  action: Readonly<ActionState>,
  mode: PlayerBrainHoldMode
) => {
  if (mode === 'HOLD') intent[key] = action.isDown;
  else if (action.pressedCount % 2 === 1) intent[key] = !intent[key];
};

/** The map a brain reads at each step, and its disposal. */
type BrainMapSource<TActions extends ActionDefs> = {
  /** Undefined: no map to read now (an input map not created in the current scene). */
  get: () => ActionMap<TActions> | undefined;
  dispose: () => void;
};

/** The brain's own map, built from its `bindings` and deleted with it. */
const createOwnMapSource = <TActions extends ActionDefs>(
  characterId: string,
  actions: TActions,
  params: PlayerBrainCommonParams & { bindings?: ActionBindings<TActions> }
): BrainMapSource<TActions> => {
  const map: ActionMap<TActions> = createActionMap({
    id: getPlayerBrainActionMapId(characterId),
    actions,
    bindings: params.bindings ?? {},
    sceneId: params.sceneId,
    // Its bindings are the brain's params, so no input map JSON declares it (p771 D5): a brain
    // that a help view lists takes an `inputMap`
    listed: false,
  });
  return { get: () => map, dispose: () => map.delete() };
};

// p771
/** An input map JSON's map: checked now (it exists, its movement actions are there and every
 * action the brain reads has its type), then found by id at each step, so a scene's next load,
 * which creates it again, is read too. Never deleted by the brain. */
const createInputMapSource = <TActions extends ActionDefs>(
  kind: string,
  mapId: string,
  actions: TActions,
  moveActionIds: readonly string[]
): BrainMapSource<TActions> => {
  const where = `The ${kind} brain's input map "${mapId}"`;
  const map = getActionMap(mapId);
  if (!map) {
    throw new Error(
      `${where} isn't created: name it in the scene JSON's inputMaps (the scene load creates it), or in none for a map in every scene.`
    );
  }
  for (const [actionId, { type }] of Object.entries(actions)) {
    const def = map.actions[actionId] as ActionDefs[string] | undefined;
    if (!def && moveActionIds.includes(actionId)) {
      throw new Error(`${where} has no "${actionId}" action (${type}), which the brain moves by.`);
    }
    if (def && def.type !== type) {
      throw new Error(`${where}: "${actionId}" is ${def.type}, where the brain reads ${type}.`);
    }
  }
  return {
    get: () => getActionMap(mapId) as ActionMap<TActions> | undefined,
    dispose: () => {},
  };
};

/** The parts every player brain has: its map, jump, run and crouch, and its config defaults. */
const createPlayerBrain = <TActions extends ActionDefs & typeof COMMON_ACTIONS>(
  kind: string,
  characterId: string,
  actions: TActions,
  defaultBindings: Readonly<ActionBindings<TActions>>,
  moveActionIds: readonly (keyof TActions & string)[],
  params: PlayerBrainCommonParams & {
    bindings?: ActionBindings<TActions> | 'default';
    inputMap?: string;
  },
  configDefaults: CharacterConfigValues,
  thinkMove: (map: ActionMap<TActions>, intent: CharacterIntent, step: number, dt: number) => void
): ActorBrain<CharacterIntent> => {
  const source =
    params.inputMap === undefined
      ? createOwnMapSource(characterId, actions, {
          ...params,
          bindings: params.bindings === 'default' ? defaultBindings : params.bindings,
        })
      : createInputMapSource(kind, params.inputMap, actions, moveActionIds);
  const runMode = params.runMode ?? 'TOGGLE';
  const crouchMode = params.crouchMode ?? 'TOGGLE';
  return {
    kind,
    configDefaults: Object.freeze(configDefaults),
    think: (intent, step, dt) => {
      const map = source.get();
      if (!map) return;
      thinkMove(map, intent, step, dt);
      // The actions every player brain has (a generic map can't name them)
      const common = map as unknown as ActionMap<typeof COMMON_ACTIONS>;
      if (common.read('jump').pressedCount > 0) intent.jump = true;
      applyStateAction(intent, 'run', common.read('run'), runMode);
      applyStateAction(intent, 'crouch', common.read('crouch'), crouchMode);
    },
    dispose: source.dispose,
  };
};

const _cameraForward = { x: 0, z: -1 };
/** The camera's screen-up direction on the ground, into _cameraForward (North without one). */
const readCameraForward = (cameraEntityId?: number) => {
  const camera =
    cameraEntityId === undefined
      ? getMainCamera()
      : (getECSWorld().getComponent(cameraEntityId, ComponentType.OBJECT3D)?.value as
          | THREE.Object3D
          | undefined);
  _cameraForward.x = 0;
  _cameraForward.z = -1;
  if (!camera) return _cameraForward;
  const e = camera.matrixWorld.elements;
  // The view direction (-Z axis) on the ground, or the up axis for a camera looking straight down
  let x = -e[8];
  let z = -e[10];
  let length = Math.hypot(x, z);
  if (length < 1e-4) {
    x = e[4];
    z = e[6];
    length = Math.hypot(x, z);
  }
  if (length < 1e-4) return _cameraForward;
  _cameraForward.x = x / length;
  _cameraForward.z = z / length;
  return _cameraForward;
};

/** {@link WorldFixedBrainParams.releaseGraceMs}' default. */
const DEFAULT_RELEASE_GRACE_MS = 80;

/** The last heading's per-step update: this step's `move` action and the world move the brain
 * made of it (0, 0 without one). */
type LastHeadingFn = (
  intent: CharacterIntent,
  step: number,
  dt: number,
  move: Readonly<ActionState>,
  worldX: number,
  worldZ: number
) => void;

/** A turn setting of the character's controller (a debug edit included), or `fallback` for a
 * controller without the key, or before the character exists. */
const readControllerFlag = (characterId: string, key: string, fallback: boolean) => {
  const value = getCharacterById(characterId)?.controller?.config?.values[key];
  return typeof value === 'boolean' ? value : fallback;
};

/** The `WORLD_FIXED` and `CAMERA_RELATIVE` brains' config defaults: both turns on unless the
 * params turn them off. */
const getDirectionalConfigDefaults = (params: WorldFixedBrainParams): CharacterConfigValues => ({
  turnToMoveDirection: params.turnToMoveDirection ?? true,
  turnToLastMoveDirection: params.turnToLastMoveDirection ?? true,
});

/**
 * The turn to the last heading (`turnToLastMoveDirection`, on by default). While there's move
 * input it remembers the move's yaw and leaves `faceYaw` to the controller's
 * turn toward the move; on the first step without one it writes the last heading to `faceYaw`,
 * which the controller turns toward until it's reached. The last heading is the last diagonal when
 * one was held within `releaseGraceMs` (counted in steps) of the move's last step, else the last
 * move. A turn in the intent (code, before the brain) cancels it, and a `faceYaw` written by
 * anyone else is left alone (and kept over the last heading). At the release it writes nothing
 * unless the character's controller has `turnToLastMoveDirection` and `turnToMoveDirection` on
 * (the params' values for a controller without the keys).
 */
const createLastHeading = (params: WorldFixedBrainParams, characterId: string): LastHeadingFn => {
  const defaults = getDirectionalConfigDefaults(params);
  const graceMs = Math.max(0, params.releaseGraceMs ?? DEFAULT_RELEASE_GRACE_MS);
  let isMoving = false;
  let lastStep = -1;
  let lastYaw = 0;
  let diagonalStep = -1;
  let diagonalYaw = 0;
  /** The faceYaw this brain wrote, while the intent still holds it. */
  let writtenYaw: number | null = null;

  const clearWrittenYaw = (intent: CharacterIntent) => {
    if (writtenYaw !== null && intent.faceYaw === writtenYaw) intent.faceYaw = null;
    writtenYaw = null;
  };

  return (intent, step, dt, move, worldX, worldZ) => {
    if (intent.turn !== 0) {
      isMoving = false;
      clearWrittenYaw(intent);
      return;
    }
    if (move.value !== 0) {
      const yaw = yawFromDirection(worldX, worldZ);
      lastStep = step;
      lastYaw = yaw;
      if (move.x !== 0 && move.y !== 0) {
        diagonalStep = step;
        diagonalYaw = yaw;
      }
      isMoving = true;
      clearWrittenYaw(intent);
      return;
    }
    if (!isMoving) return;
    isMoving = false;
    // Someone else's heading wins (eg. code aiming the character)
    if (intent.faceYaw !== null) return;
    // Off, or no turn toward the move to finish
    if (
      !readControllerFlag(
        characterId,
        'turnToLastMoveDirection',
        !!defaults.turnToLastMoveDirection
      ) ||
      !readControllerFlag(characterId, 'turnToMoveDirection', !!defaults.turnToMoveDirection)
    ) {
      return;
    }
    const isDiagonalRecent = diagonalStep >= 0 && (lastStep - diagonalStep) * dt * 1000 <= graceMs;
    writtenYaw = isDiagonalRecent ? diagonalYaw : lastYaw;
    intent.faceYaw = writtenYaw;
  };
};

/** Makes a `TANK` player brain ({@link TankBrainParams}). */
export const createTankBrain = (
  params: TankBrainParams,
  characterId: string
): ActorBrain<CharacterIntent> =>
  createPlayerBrain(
    'TANK',
    characterId,
    TANK_ACTIONS,
    DEFAULT_TANK_BRAIN_BINDINGS,
    ['turn', 'forward'],
    params,
    { turnToMoveDirection: params.turnToMoveDirection ?? false },
    (map, intent) => {
      intent.turn += map.read('turn').value;
      intent.moveForward += map.read('forward').value;
    }
  );

/** Makes a `WORLD_FIXED` player brain ({@link WorldFixedBrainParams}): up is North (-Z). */
export const createWorldFixedBrain = (
  params: WorldFixedBrainParams,
  characterId: string
): ActorBrain<CharacterIntent> => {
  const lastHeading = createLastHeading(params, characterId);
  return createPlayerBrain(
    'WORLD_FIXED',
    characterId,
    DIRECTIONAL_ACTIONS,
    DEFAULT_DIRECTIONAL_BRAIN_BINDINGS,
    ['move'],
    params,
    getDirectionalConfigDefaults(params),
    (map, intent, step, dt) => {
      const move = map.read('move');
      if (move.value !== 0) addIntentMove(intent, move.x, -move.y);
      lastHeading(intent, step, dt, move, move.x, -move.y);
    }
  );
};

/** Makes a `CAMERA_RELATIVE` player brain ({@link CameraRelativeBrainParams}): the camera is
 * read at the step, so the intent (and a recording of it) carries the world move, not the camera. */
export const createCameraRelativeBrain = (
  params: CameraRelativeBrainParams,
  characterId: string
): ActorBrain<CharacterIntent> => {
  const cameraEntityId = params.cameraEntityId;
  const lastHeading = createLastHeading(params, characterId);
  return createPlayerBrain(
    'CAMERA_RELATIVE',
    characterId,
    DIRECTIONAL_ACTIONS,
    DEFAULT_DIRECTIONAL_BRAIN_BINDINGS,
    ['move'],
    params,
    getDirectionalConfigDefaults(params),
    (map, intent, step, dt) => {
      const move = map.read('move');
      if (move.value === 0) {
        lastHeading(intent, step, dt, move, 0, 0);
        return;
      }
      // Up = the camera's forward f, right = f turned 90° clockwise seen from above: (-f.z, f.x)
      const f = readCameraForward(cameraEntityId);
      const worldX = f.x * move.y - f.z * move.x;
      const worldZ = f.z * move.y + f.x * move.x;
      addIntentMove(intent, worldX, worldZ);
      lastHeading(intent, step, dt, move, worldX, worldZ);
    }
  );
};

/**
 * Registers the engine's player brain kinds, `TANK`, `WORLD_FIXED` and `CAMERA_RELATIVE` (the
 * character feature's install).
 * @internal
 */
export const registerPlayerBrains = () => {
  registerBrainKind('TANK', createTankBrain);
  registerBrainKind('WORLD_FIXED', createWorldFixedBrain);
  registerBrainKind('CAMERA_RELATIVE', createCameraRelativeBrain);
};
