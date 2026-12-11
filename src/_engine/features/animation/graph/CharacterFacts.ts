// The character's fact source (p384 Phase 2, G2): a graph made with `{ character }` reads the
// character's controller `state` each evaluation and writes the Facts it declares under the names
// of CHARACTER_FACTS. The state is read by its fields' names (the motion facts contract,
// `CharacterMotionFacts`, and the dynamic controller's fields): the animation feature imports no
// character code (p380 D2), and a field a controller lacks reads 0 or false.
//
// The step events (`state.events`, the controller's ring) are read once the shown step clock
// reaches the step after theirs (the snapshot stamped `step + 1` shows them), so a landing's
// trigger fires in the frame the body is shown touching down. The ring is read as
// `getCharacterStepEvent` does, inline (no character code).
//
// Facing: `charRotation` is the yaw, the facing (cos r, -sin r) on x, z, and an angle is positive
// to the left (counter-clockwise from above), as `yawRate`.
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { readPresentationStep } from '../../../kernel/loop/PresentationClock';
import { lwarn } from '../../../utils/Logger';
import type { CharacterObject, CharacterStepEvents } from '../../character/CharacterTypes';
import type { AnimationData } from '../AnimationTypes';
import type { CompiledAnimGraph } from './AnimGraphCompile';
import { ANIM_VALUE_KIND, type AnimGraphInstance } from './AnimGraphSeam';
import { mountOnCharacter } from './CharacterMount';

/**
 * The Facts the character's source fills, each name with the type a graph declares it as:
 * - `speed`: m/s on the ground plane, relative to a moving platform (`relVelocity`).
 * - `speedRatio`: `speed` over the controller's `maxVelocity`.
 * - `moveAngle`: the velocity's direction against the facing, radians, positive left (0 forward,
 *   ±π backward; 0 when still).
 * - `intentAngle`, `intentAmount`: the last step's move intent (`lastIntent`) the same way, and
 *   its length (0-1): a start reads it before the body speeds up.
 * - `velocityForward`, `velocityLeft`: the ground velocity (`speed`'s) in the facing's frame, m/s:
 *   a 2D blend space's axes over the eight directions (`moveAngle` wraps at ±π).
 * - `intentForward`, `intentLeft`: the last step's move intent the same way, its length up to 1.
 * - `yawRate`: the character's own turn, rad/s, positive left.
 * - `isGrounded`, `isRunning`, `isCrouching`, `crouchBlend`: as the state's.
 * - `groundSlope`: the ground's angle from level, radians (`groundNormal`).
 * - `locomotionState`: the state (an `ENUM` naming any of `LocomotionState`'s names; a state it
 *   doesn't name reads -1, matching none).
 * - `locomotionStateTime`: seconds since the shown step clock reached the state's change.
 * - `takeOff`, `land`: true for the evaluation that shows a jump's take-off or a landing.
 * - `landSpeed`: the last landing's speed, m/s, positive down.
 * @internal
 */
export const CHARACTER_FACTS = {
  speed: ANIM_VALUE_KIND.NUMBER,
  speedRatio: ANIM_VALUE_KIND.NUMBER,
  moveAngle: ANIM_VALUE_KIND.NUMBER,
  intentAngle: ANIM_VALUE_KIND.NUMBER,
  intentAmount: ANIM_VALUE_KIND.NUMBER,
  velocityForward: ANIM_VALUE_KIND.NUMBER,
  velocityLeft: ANIM_VALUE_KIND.NUMBER,
  intentForward: ANIM_VALUE_KIND.NUMBER,
  intentLeft: ANIM_VALUE_KIND.NUMBER,
  yawRate: ANIM_VALUE_KIND.NUMBER,
  isGrounded: ANIM_VALUE_KIND.BOOL,
  isRunning: ANIM_VALUE_KIND.BOOL,
  isCrouching: ANIM_VALUE_KIND.BOOL,
  crouchBlend: ANIM_VALUE_KIND.NUMBER,
  groundSlope: ANIM_VALUE_KIND.NUMBER,
  locomotionState: ANIM_VALUE_KIND.ENUM,
  locomotionStateTime: ANIM_VALUE_KIND.NUMBER,
  takeOff: ANIM_VALUE_KIND.TRIGGER,
  land: ANIM_VALUE_KIND.TRIGGER,
  landSpeed: ANIM_VALUE_KIND.NUMBER,
} as const;

const NAMES = Object.keys(CHARACTER_FACTS) as (keyof typeof CHARACTER_FACTS)[];
const FACT = Object.fromEntries(NAMES.map((name, i) => [name, i])) as Record<
  keyof typeof CHARACTER_FACTS,
  number
>;

/**
 * `CharacterFactSource.numbers`' slots: the events read up to (the ring's count), the seconds in
 * the locomotion state without a step clock, and the frame's advance (the runtime writes it).
 * @internal
 */
export const CHARACTER_FACT_NUMBER = { READ: 0, STATE_TIME: 1, DELTA: 2 } as const;

/**
 * A graph instance's reader of a character's state.
 * @internal
 */
export type CharacterFactSource = {
  readonly character: CharacterObject;
  /** Each of {@link CHARACTER_FACTS}' value slot in the graph, -1 for one it doesn't declare. */
  readonly slots: Int32Array;
  /** The locomotion state's index in the graph's enum names, by state. */
  readonly stateIndices: ReadonlyMap<string, number>;
  /** {@link CHARACTER_FACT_NUMBER}'s slots. */
  readonly numbers: Float64Array;
  /** The locomotion state last read (the step clock's fallback). */
  lastState: string;
};

/** The state's fields the source reads, each optional (a controller may lack it) */
type ReadState = {
  relVelocity?: { x: number; z: number };
  velocity?: { x: number; z: number };
  charRotation?: number;
  isGrounded?: boolean;
  isRunning?: boolean;
  isCrouching?: boolean;
  crouchBlend?: number;
  groundNormal?: { y: number };
  yawRate?: number;
  locomotionState?: string;
  locomotionStateStep?: number;
  lastIntent?: { moveX: number; moveZ: number; moveForward: number };
  events?: CharacterStepEvents;
};

/**
 * A character's fact source for a graph: its Facts by {@link CHARACTER_FACTS}' names bound to their
 * slots, the ring's events up to now taken as read.
 * @internal
 * @returns the source, and a problem per Fact declared under a name of the source with another
 * type (left unfilled)
 */
export const createCharacterFactSource = (
  graph: CompiledAnimGraph,
  character: CharacterObject
): { source: CharacterFactSource; problems: string[] } => {
  const problems: string[] = [];
  const slots = Int32Array.from(NAMES, (name) => {
    const slot = graph.valueSlots.get(name);
    if (slot === undefined || slot >= graph.factCount) return -1;
    if (graph.valueKinds[slot] !== CHARACTER_FACTS[name]) {
      const kinds = Object.keys(ANIM_VALUE_KIND) as (keyof typeof ANIM_VALUE_KIND)[];
      problems.push(
        `Fact "${name}" is ${kinds[graph.valueKinds[slot]]}: the character fills it as ${kinds[CHARACTER_FACTS[name]]} (left unfilled)`
      );
      return -1;
    }
    return slot;
  });
  const stateSlot = slots[FACT.locomotionState];
  const names = stateSlot >= 0 ? graph.enumNames[stateSlot]! : [];
  const state = character.controller?.state as ReadState | undefined;
  const numbers = new Float64Array(3);
  numbers[CHARACTER_FACT_NUMBER.READ] = state?.events?.written ?? 0;
  return {
    source: {
      character,
      slots,
      stateIndices: new Map(names.map((name, i) => [name, i])),
      numbers,
      lastState: state?.locomotionState ?? '',
    },
    problems,
  };
};

// p384 G19
/**
 * Binds the character a create has put on an instance's root (`characterRoot`) as its fact
 * source, once it's there with its controller (a scene JSON's character, whose body is made after
 * its visual's graph), and mounts the instance on its body: one lookup an evaluation until then,
 * the Facts at their defaults meanwhile.
 * @internal
 */
export const bindRootCharacter = (
  world: ECSWorld,
  data: AnimationData,
  instance: AnimGraphInstance
) => {
  const character = world.getComponent(instance.characterRoot, ComponentType.CHARACTER);
  // `createCharacter` adds `CHARACTER` with the body; a controller kind puts itself on it after
  // (the dynamic one after the body's mass, an await on WORKER_THREAD), and the mount reads the
  // controller's config: bound before it, the mount had no height, the visual a half height up
  if (!character?.controller) return;
  instance.characterRoot = -1;
  const { source, problems } = createCharacterFactSource(instance.graph, character);
  for (const problem of problems) lwarn(`animation graph of "${character.id}": ${problem}.`);
  instance.character = source;
  mountOnCharacter(data, character, instance.mount);
};

/** The shown step clock and a step's length */
const shownStep = new Float64Array(2);

/** An angle of a direction on x, z against the facing yaw, positive left, -π to π */
const angleToFacing = (x: number, z: number, yaw: number) => {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return Math.atan2(-x * sin - z * cos, x * cos - z * sin);
};

/** Reads the ring's events the shown step clock has reached into the triggers and `landSpeed`;
 * on a settle, takes them all as read (a stale landing would fire a frame late) */
const readEvents = (
  source: CharacterFactSource,
  events: CharacterStepEvents,
  values: Float64Array,
  hasClock: boolean,
  isSettling: boolean
) => {
  const { numbers, slots } = source;
  const { written, items } = events;
  if (isSettling) {
    numbers[CHARACTER_FACT_NUMBER.READ] = written;
    return;
  }
  let seq = numbers[CHARACTER_FACT_NUMBER.READ];
  // Past the ring (a hitch): what it still holds
  if (seq < written - items.length) seq = written - items.length;
  for (; seq < written; seq++) {
    const event = items[seq % items.length];
    if (hasClock && shownStep[0] < event.step + 1) break;
    if (event.type === 'TAKE_OFF') {
      if (slots[FACT.takeOff] >= 0) values[slots[FACT.takeOff]] = 1;
    } else if (event.type === 'LAND') {
      if (slots[FACT.land] >= 0) values[slots[FACT.land]] = 1;
      if (slots[FACT.landSpeed] >= 0) values[slots[FACT.landSpeed]] = -event.verticalSpeed;
    }
  }
  numbers[CHARACTER_FACT_NUMBER.READ] = seq;
};

/**
 * Writes a character's state into the graph's Facts the source binds (before the graph's rows
 * run), the events the shown step clock reached into its triggers.
 * @internal
 */
export const writeCharacterFacts = (
  source: CharacterFactSource,
  values: Float64Array,
  world: ECSWorld,
  isSettling: boolean
) => {
  const { slots, numbers } = source;
  const controller = source.character.controller;
  const state = controller?.state as ReadState | undefined;
  if (!state) return;
  // A source that doesn't write a step's length leaves 0: the time then counts frames
  shownStep[1] = 0;
  const hasClock = readPresentationStep(world, shownStep);
  const yaw = state.charRotation ?? 0;

  const velocity = state.relVelocity ?? state.velocity;
  const vx = velocity ? velocity.x : 0;
  const vz = velocity ? velocity.z : 0;
  const speed = Math.sqrt(vx * vx + vz * vz);
  if (slots[FACT.speed] >= 0) values[slots[FACT.speed]] = speed;
  if (slots[FACT.speedRatio] >= 0) {
    const max = controller?.config?.values.maxVelocity;
    values[slots[FACT.speedRatio]] = typeof max === 'number' && max > 0 ? speed / max : 0;
  }
  // Still: forward (atan2 of zeros is ±0)
  if (slots[FACT.moveAngle] >= 0) {
    values[slots[FACT.moveAngle]] = speed > 0 ? angleToFacing(vx, vz, yaw) : 0;
  }
  // The facing's forward is (cos yaw, -sin yaw), its left (-sin yaw, -cos yaw)
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  if (slots[FACT.velocityForward] >= 0) values[slots[FACT.velocityForward]] = vx * cos - vz * sin;
  if (slots[FACT.velocityLeft] >= 0) values[slots[FACT.velocityLeft]] = -vx * sin - vz * cos;

  const intent = state.lastIntent;
  if (
    slots[FACT.intentAngle] >= 0 ||
    slots[FACT.intentAmount] >= 0 ||
    slots[FACT.intentForward] >= 0 ||
    slots[FACT.intentLeft] >= 0
  ) {
    // The world move and the move along the facing, as the controller adds them
    const ix = intent ? intent.moveX + intent.moveForward * cos : 0;
    const iz = intent ? intent.moveZ - intent.moveForward * sin : 0;
    const amount = Math.sqrt(ix * ix + iz * iz);
    if (slots[FACT.intentAngle] >= 0) {
      values[slots[FACT.intentAngle]] = amount > 0 ? angleToFacing(ix, iz, yaw) : 0;
    }
    if (slots[FACT.intentAmount] >= 0) values[slots[FACT.intentAmount]] = amount > 1 ? 1 : amount;
    // Up to length 1, as the controller clamps the move
    const scale = amount > 1 ? 1 / amount : 1;
    if (slots[FACT.intentForward] >= 0) {
      values[slots[FACT.intentForward]] = (ix * cos - iz * sin) * scale;
    }
    if (slots[FACT.intentLeft] >= 0)
      values[slots[FACT.intentLeft]] = (-ix * sin - iz * cos) * scale;
  }

  if (slots[FACT.yawRate] >= 0) values[slots[FACT.yawRate]] = state.yawRate ?? 0;
  if (slots[FACT.isGrounded] >= 0) values[slots[FACT.isGrounded]] = state.isGrounded ? 1 : 0;
  if (slots[FACT.isRunning] >= 0) values[slots[FACT.isRunning]] = state.isRunning ? 1 : 0;
  if (slots[FACT.isCrouching] >= 0) values[slots[FACT.isCrouching]] = state.isCrouching ? 1 : 0;
  if (slots[FACT.crouchBlend] >= 0) values[slots[FACT.crouchBlend]] = state.crouchBlend ?? 0;
  if (slots[FACT.groundSlope] >= 0) {
    const y = state.groundNormal ? state.groundNormal.y : 1;
    values[slots[FACT.groundSlope]] = Math.acos(y > 1 ? 1 : y < -1 ? -1 : y);
  }

  const locomotionState = state.locomotionState ?? '';
  if (slots[FACT.locomotionState] >= 0) {
    values[slots[FACT.locomotionState]] = source.stateIndices.get(locomotionState) ?? -1;
  }
  // Without a step clock, the time in the state counts on the animation clock
  if (locomotionState !== source.lastState) {
    source.lastState = locomotionState;
    numbers[CHARACTER_FACT_NUMBER.STATE_TIME] = 0;
  } else numbers[CHARACTER_FACT_NUMBER.STATE_TIME] += numbers[CHARACTER_FACT_NUMBER.DELTA];
  if (slots[FACT.locomotionStateTime] >= 0) {
    let time = numbers[CHARACTER_FACT_NUMBER.STATE_TIME];
    const changed = state.locomotionStateStep ?? -1;
    if (hasClock && changed >= 0 && shownStep[1] > 0) {
      time = (shownStep[0] - (changed + 1)) * shownStep[1];
    }
    values[slots[FACT.locomotionStateTime]] = time > 0 ? time : 0;
  }

  if (state.events) readEvents(source, state.events, values, hasClock, isSettling);
};
