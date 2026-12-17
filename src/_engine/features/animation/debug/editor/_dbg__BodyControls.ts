// p383 Phase 5 (section 2)
/**
 * The animation editor's treadmill, its data and controls, pure: the body a model's graph runs on
 * (its character's config and mount, `_dbg__BodyMotion.ts` moves it), what the Graph tab's fields
 * set of it (saved with the sandbox), and the keys held, which go over the fields.
 *
 * The move is a stick: to the body's right and ahead of it, or, for a body that turns to face its
 * move, against the stage's front (the pad) or the camera (the keys), as a game's player brains
 * read it.
 */
import {
  isPlainObject,
  pickBoolean,
  pickNumber,
} from '../../../../debug/editors/_dbg__EditorUIState';
import type { DebugKeyListEntry } from '../../../../debug/DefaultDebugKeyBindings';
import type { AnimationMount } from '../../AnimationTypes';
import type { AnimationEditorData } from './_dbg__AnimationEditorAssets';
import {
  type BodyConfig,
  type BodyInput,
  DEFAULT_BODY_CONFIG,
  getJumpSpeed,
} from './_dbg__BodyMotion';

/** The fastest the speed field goes, m/s: past the toolkit graph's sprint ring (8.25). */
export const MAX_BODY_SPEED = 12;
/** The highest drop, metres */
export const MAX_DROP_HEIGHT = 6;

/** What the Graph tab's fields set of the body, saved. */
export type BodyControls = {
  /** The move: `x` right, `y` ahead, -1 to 1; 0, 0 stands */
  stick: { x: number; y: number };
  /** m/s at the stick's full length, at a walk */
  speed: number;
  /** Degrees a second, positive left */
  turnRate: number;
  isRunning: boolean;
  isCrouching: boolean;
  /** The body turns to face its move; null: as the character's */
  turnsToMove: boolean | null;
  /** Where a drop starts, metres over the floor */
  dropHeight: number;
};

export const createBodyControls = (): BodyControls => ({
  stick: { x: 0, y: 0 },
  speed: 1.4,
  turnRate: 0,
  isRunning: false,
  isCrouching: false,
  turnsToMove: null,
  dropHeight: 3,
});

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** The saved controls, each value checked. */
export const parseBodyControls = (value: unknown): BodyControls => {
  const saved = isPlainObject(value) ? value : {};
  const stick = isPlainObject(saved.stick) ? saved.stick : {};
  const defaults = createBodyControls();
  return {
    stick: {
      x: clamp(pickNumber(stick.x) ?? 0, -1, 1),
      y: clamp(pickNumber(stick.y) ?? 0, -1, 1),
    },
    speed: clamp(pickNumber(saved.speed) ?? defaults.speed, 0, MAX_BODY_SPEED),
    turnRate: pickNumber(saved.turnRate) ?? defaults.turnRate,
    isRunning: pickBoolean(saved.isRunning) ?? defaults.isRunning,
    isCrouching: pickBoolean(saved.isCrouching) ?? defaults.isCrouching,
    turnsToMove: pickBoolean(saved.turnsToMove) ?? defaults.turnsToMove,
    dropHeight: clamp(pickNumber(saved.dropHeight) ?? defaults.dropHeight, 0.1, MAX_DROP_HEIGHT),
  };
};

/** The body a model's graph runs on. */
export type SandboxBody = {
  config: BodyConfig;
  /** m/s, of the character's own capsule */
  jumpSpeed: number;
  /** The visual's mount over the body's; undefined: the body's own */
  mount: AnimationMount | undefined;
  /** The character it's from, null for the controller's defaults */
  characterId: string | null;
};

type CharacterData = NonNullable<AnimationEditorData['characters']>[string];

/** Whether a character turns to face its move: its config's, else its player brain's (the
 * directional ones' is on by default) */
const getTurnsToMove = ({ brain }: CharacterData, config: Partial<BodyConfig>) => {
  if (typeof config.turnToMoveDirection === 'boolean') return config.turnToMoveDirection;
  if (brain?.kind !== 'WORLD_FIXED' && brain?.kind !== 'CAMERA_RELATIVE') return false;
  return brain.params?.turnToMoveDirection !== false;
};

/**
 * The body for a model's graph: that of a character whose visual the model is, the one on that
 * graph when several have it, with its visual's mount. Another model's character (`characterId`,
 * the one its graph comes from) gives its speeds alone: the body is as tall as the model, at its
 * own size.
 * @param restHeight the model's height at rest, metres
 */
export const getSandboxBody = (
  data: Pick<AnimationEditorData, 'characters'>,
  modelId: string,
  graphId: string,
  characterId: string | undefined,
  restHeight: number
): SandboxBody => {
  const characters = data.characters ?? {};
  const own = Object.keys(characters).filter((id) => characters[id].visual?.mesh === modelId);
  const isOnGraph = (id: string) => characters[id].animation?.graph === graphId;
  const foundId =
    (characterId && own.includes(characterId) && isOnGraph(characterId) ? characterId : null) ??
    own.find(isOnGraph) ??
    characterId ??
    own[0];
  const character = foundId === undefined ? undefined : characters[foundId];
  const given = character?.controller?.params?.config ?? {};
  const config: BodyConfig = { ...DEFAULT_BODY_CONFIG };
  for (const key of Object.keys(config) as (keyof BodyConfig)[]) {
    if (typeof given[key] === typeof config[key])
      (config as Record<string, unknown>)[key] = given[key];
  }
  if (character) config.turnToMoveDirection = getTurnsToMove(character, given);
  const jumpSpeed = getJumpSpeed(config);
  const isOwn = foundId !== undefined && own.includes(foundId);
  if (!isOwn && restHeight > 0) {
    config.height = restHeight;
    config.radius = Math.min(config.radius, restHeight / 2);
  }
  return {
    config,
    jumpSpeed,
    mount: isOwn ? character?.animation?.mount : undefined,
    characterId: character ? foundId! : null,
  };
};

/** The keys the body takes, by what they do while held */
const HELD_KEYS = new Set(['w', 'a', 's', 'd', 'q', 'e', 'shift']);

export type BodyKeys = {
  /** Takes a keydown when it's one of the body's.
   * @returns whether it did */
  press: (e: Pick<KeyboardEvent, 'key' | 'repeat'>) => boolean;
  release: (e: Pick<KeyboardEvent, 'key'>) => void;
  /** Lets every key go (the window or the view lost the keyboard). */
  clear: () => void;
  isHeld: (key: string) => boolean;
};

/** Creates the body's held keys: W A S D the move, Q E the turn, Shift the run; J and C call. */
export const createBodyKeys = (actions: { jump: () => void; crouch: () => void }): BodyKeys => {
  const held = new Set<string>();
  return {
    press: ({ key, repeat }) => {
      const name = key.toLowerCase();
      if (HELD_KEYS.has(name)) {
        held.add(name);
        return true;
      }
      const act = name === 'j' ? actions.jump : name === 'c' ? actions.crouch : null;
      if (act && !repeat) act();
      return act !== null;
    },
    release: ({ key }) => void held.delete(key.toLowerCase()),
    clear: () => held.clear(),
    isHeld: (key) => held.has(key),
  };
};

/** The way ahead on the ground for a move in the world: a unit direction on x, z. */
export type GroundDirection = { x: number; z: number };

/**
 * Writes a frame's input from the fields and the keys held over them.
 * @param config the body's: its turn's speed and whether it faces its move
 * @param camera the way the camera looks on the ground, what the keys move against for a body that
 * turns to its move
 */
export const writeBodyInput = (
  input: BodyInput,
  controls: BodyControls,
  config: Pick<BodyConfig, 'rotateSpeed' | 'turnToMoveDirection'>,
  keys: Pick<BodyKeys, 'isHeld'>,
  camera: GroundDirection
) => {
  const axis = (more: string, less: string) =>
    Number(keys.isHeld(more)) - Number(keys.isHeld(less));
  const right = axis('d', 'a');
  const ahead = axis('w', 's');
  const isKeyed = keys.isHeld('w') || keys.isHeld('a') || keys.isHeld('s') || keys.isHeld('d');
  const turnsToMove = controls.turnsToMove ?? config.turnToMoveDirection;
  let x = isKeyed ? right : controls.stick.x;
  let y = isKeyed ? ahead : controls.stick.y;
  const length = Math.hypot(x, y);
  if (length > 1) {
    x /= length;
    y /= length;
  }
  input.isLocal = !turnsToMove;
  if (turnsToMove && isKeyed) {
    // The camera's right on the ground is (-z, x) of where it looks
    input.x = camera.x * y - camera.z * x;
    input.z = camera.z * y + camera.x * x;
  } else {
    // Against the front (+z), whose right is -x; or ahead and to the left of the facing
    input.x = x === 0 ? 0 : -x;
    input.z = y;
  }
  input.speed = controls.speed;
  const turn = axis('q', 'e');
  input.turnRate = turn ? turn * config.rotateSpeed : (controls.turnRate * Math.PI) / 180;
  input.isRunning = controls.isRunning || keys.isHeld('shift');
  input.isCrouching = controls.isCrouching;
  input.turnsToMove = turnsToMove;
};

/** An input to write into, standing. */
export const createBodyInput = (): BodyInput => ({
  speed: 0,
  x: 0,
  z: 0,
  isLocal: true,
  turnRate: 0,
  isRunning: false,
  isCrouching: false,
  turnsToMove: false,
});

const GROUP_ID = 'aek:animEditorBody';
const CONTEXT = 'A graph runs, no field or control focused';
/** The body's keys as the key shortcuts dialog lists them: they're the view's own listener's, as
 * the transport's. */
export const BODY_KEY_HINTS: readonly DebugKeyListEntry[] = [
  { type: 'GROUP', id: GROUP_ID, title: 'The graph’s body', orderNr: 6 },
  ...(
    [
      ['move', ['w', 'a', 's', 'd'], 'Move while held'],
      ['turn', ['q', 'e'], 'Turn left or right while held'],
      ['run', ['Shift'], 'Run while held'],
      ['crouch', ['c'], 'Crouch, or stand up'],
      ['jump', ['j'], 'Jump'],
    ] as const
  ).map(
    ([id, keys, name]): DebugKeyListEntry => ({
      type: 'HINT',
      id: `aek-hint-anim-body-${id}`,
      groupId: GROUP_ID,
      input: { keys: keys.map((key) => ({ key })) },
      name,
      context: CONTEXT,
    })
  ),
];
