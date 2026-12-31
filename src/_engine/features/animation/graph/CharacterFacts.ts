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
import type { Object3D } from 'three/webgpu';
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import { getConfig } from '../../../kernel/config/Config';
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
 * - `wantsCrouch`: the crouch's way, toward crouched: the last step's intent asks for it, or a
 *   stand-up waits under something (`isCrouchBlocked`). `isCrouching` lasts until the blend is back
 *   at 0, so it doesn't tell a crouch going down from one standing up.
 * - `groundSlope`: the ground's angle from level, radians (`groundNormal`).
 * - `groundGap`: how far the floor is under the capsule's bottom, m: the body's centre less half
 *   the config's `height` over the floor ray's hit's plane (along `groundNormal`) under it, which
 *   is the ray's distance less half the height while its result is fresh, and the floor's real
 *   gap when it's from before a teleport (on a slope, r (1 / cos θ − 1); a body hopping down a
 *   slope, the hop's height). Past the ray's length when it misses. Without a floor ray, 0 while
 *   grounded and `Infinity` otherwise.
 * - `fallSpeed`: the body's downward speed, m/s (`relVelocity`'s; 0 rising or still).
 * - `timeToGround`: how long the fall takes to cover `groundGap`, s, at `fallSpeed` under the
 *   config's gravity (`AppConfig.physics.gravity`, its down part). `Infinity` while the body isn't
 *   falling or the floor ray sees no floor (its reach under the capsule: 1.8 m on a 1.6 × 0.5 m
 *   body), so a landing can be met before it happens.
 * - `impactSpeed`: the speed the body will touch that floor at, m/s, as a landing's tumble reads it
 *   (`relVelocity`'s length): its ground speed with the fall grown over `groundGap`. 0 while
 *   `timeToGround` is `Infinity`.
 * - `tumbleSpeed`: the controller's `tumblingGroundSpeedThreshold`, m/s: a landing faster than it
 *   tumbles (`Infinity` for a controller without the key).
 * - `locomotionState`: the state (an `ENUM` naming any of `LocomotionState`'s names; a state it
 *   doesn't name reads -1, matching none).
 * - `locomotionStateTime`: seconds since the shown step clock reached the state's change.
 * - `takeOff`, `land`: true for the evaluation that shows a jump's take-off or a landing.
 * - `landSpeed`: the last landing's speed, m/s, positive down.
 * - `stopDistance`: how far the body still goes on the ground before it stops or reverses, m:
 *   v² / 2a. Against a move that reverses it, a is the move's acceleration (the controller's
 *   `accumulateVeloPerInterval`, × 1 + `crouchingMultiplier` crouched) and the distance gains half
 *   a step's travel (the state's velocity has the tick's change in it, its position not the step's
 *   travel). Otherwise a is the grip's: observed while the body slows without a move on the ground
 *   ({@link DEFAULT_GRIP_DECELERATION} until then), so another ground corrects it from its first
 *   stop on.
 * - `targetSpeed`: the speed the move asks for, m/s: `maxVelocity` × the run's or the crouch's
 *   multiplier (on the ground, as the controller's) × the intent's length (0-1). It tells a walk
 *   start from a jog start before the body has a speed.
 * - `turnsToMove`: the controller's `turnToMoveDirection`, the body turning to face its move (a
 *   start at an angle turns with it; a strafe or a tank's backward move doesn't).
 * - `bodyTilt`: the body's up from the world's, radians (0 upright, about π/2 lying), and
 *   `faceUp`: its forward's up component (-1 face down, 1 on its back, about 0 on its side).
 *   Both from the instance root's world matrix (the shown body, as the drift's yaw), not the state.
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
  wantsCrouch: ANIM_VALUE_KIND.BOOL,
  groundSlope: ANIM_VALUE_KIND.NUMBER,
  groundGap: ANIM_VALUE_KIND.NUMBER,
  fallSpeed: ANIM_VALUE_KIND.NUMBER,
  timeToGround: ANIM_VALUE_KIND.NUMBER,
  impactSpeed: ANIM_VALUE_KIND.NUMBER,
  tumbleSpeed: ANIM_VALUE_KIND.NUMBER,
  locomotionState: ANIM_VALUE_KIND.ENUM,
  locomotionStateTime: ANIM_VALUE_KIND.NUMBER,
  takeOff: ANIM_VALUE_KIND.TRIGGER,
  land: ANIM_VALUE_KIND.TRIGGER,
  landSpeed: ANIM_VALUE_KIND.NUMBER,
  stopDistance: ANIM_VALUE_KIND.NUMBER,
  targetSpeed: ANIM_VALUE_KIND.NUMBER,
  turnsToMove: ANIM_VALUE_KIND.BOOL,
  bodyTilt: ANIM_VALUE_KIND.NUMBER,
  faceUp: ANIM_VALUE_KIND.NUMBER,
} as const;

const NAMES = Object.keys(CHARACTER_FACTS) as (keyof typeof CHARACTER_FACTS)[];
const FACT = Object.fromEntries(NAMES.map((name, i) => [name, i])) as Record<
  keyof typeof CHARACTER_FACTS,
  number
>;

/**
 * `CharacterFactSource.numbers`' slots: the events read up to (the ring's count), the seconds in
 * the locomotion state without a step clock, the frame's advance (the runtime writes it), and the
 * grip's observation: its deceleration (m/s²), the time (the shown step clock's seconds, else the
 * advances' sum), the speed a stop started at (-1 outside one) and its time. Then what the drift's
 * tilt and travel read (each evaluation): the ground's normal (world), the capsule's half height
 * and radius (the config's `height` / 2 and `radius`), and the ground velocity (`relVelocity`'s x
 * and z). Then the floor the pose modifiers and the drift's height read: whether the floor ray's
 * last result hit (1 or 0), its world hit point, and `groundGap`. Then the gravity's down part,
 * m/s² (the config's, read at the source's creation), for `timeToGround`. Then the frame's own
 * figures the writes read here rather than take as arguments (a double crossing a call V8 doesn't
 * inline is boxed, an allocation a frame): the ground speed, the move's amount (up to 1) and the
 * vertical velocity. Then the character's own turn rate (the state's `yawRate`, rad/s, positive
 * left), which a `LEAN` tilt reads whether the graph declares the Fact or not.
 * @internal
 */
export const CHARACTER_FACT_NUMBER = {
  READ: 0,
  STATE_TIME: 1,
  DELTA: 2,
  GRIP: 3,
  TIME: 4,
  STOP_SPEED: 5,
  STOP_TIME: 6,
  NORMAL_X: 7,
  NORMAL_Y: 8,
  NORMAL_Z: 9,
  HALF_HEIGHT: 10,
  RADIUS: 11,
  VELOCITY_X: 12,
  VELOCITY_Z: 13,
  FLOOR_HIT: 14,
  FLOOR_X: 15,
  FLOOR_Y: 16,
  FLOOR_Z: 17,
  FLOOR_GAP: 18,
  GRAVITY: 19,
  SPEED: 20,
  AMOUNT: 21,
  VELOCITY_Y: 22,
  YAW_RATE: 23,
} as const;

/** How many slots `CharacterFactSource.numbers` has */
const NUMBER_COUNT = CHARACTER_FACT_NUMBER.YAW_RATE + 1;

/**
 * The grip's deceleration before a stop is observed, m/s²: the dynamic character's capsule on the
 * gym's ground (Coulomb friction, its 0.5 averaged with the ground's 2, × 9.81; measured by
 * `CapsuleMotionRapier.test.ts`).
 * @internal
 */
export const DEFAULT_GRIP_DECELERATION = 12.26;

/** A stop's deceleration is observed from this many seconds on (the state runs up to a step
 * ahead of the shown clock: over 0.1 s, a sixth at most) */
const GRIP_OBSERVE_SECONDS = 0.1;
/** An observed deceleration over this isn't the grip's (μ 5 × g) */
const MAX_GRIP_DECELERATION = 50;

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
  relVelocity?: { x: number; y?: number; z: number };
  velocity?: { x: number; y?: number; z: number };
  charRotation?: number;
  isGrounded?: boolean;
  isRunning?: boolean;
  isCrouching?: boolean;
  crouchBlend?: number;
  isCrouchBlocked?: boolean;
  groundNormal?: { x: number; y: number; z: number };
  position?: { x: number; y: number; z: number };
  yawRate?: number;
  locomotionState?: string;
  locomotionStateStep?: number;
  lastIntent?: { moveX: number; moveZ: number; moveForward: number; crouch?: boolean };
  hasMoveInput?: boolean;
  events?: CharacterStepEvents;
};

/** A controller config's number by its key, else `fallback` */
const readConfigNumber = (
  values: Readonly<Record<string, unknown>> | undefined,
  key: string,
  fallback: number
) => {
  const value = values?.[key];
  return typeof value === 'number' ? value : fallback;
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
  const numbers = new Float64Array(NUMBER_COUNT);
  numbers[CHARACTER_FACT_NUMBER.NORMAL_Y] = 1;
  numbers[CHARACTER_FACT_NUMBER.READ] = state?.events?.written ?? 0;
  numbers[CHARACTER_FACT_NUMBER.GRIP] = DEFAULT_GRIP_DECELERATION;
  numbers[CHARACTER_FACT_NUMBER.STOP_SPEED] = -1;
  const gravity = getConfig().physics?.gravity;
  numbers[CHARACTER_FACT_NUMBER.GRAVITY] = gravity ? -gravity.y : 9.81;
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

/** The speed the move asks for (`targetSpeed`), as the controller's `applyMove` sets its max,
 * into `values` at `slot` (the move's amount from `numbers`) */
const writeTargetSpeed = (
  source: CharacterFactSource,
  state: ReadState,
  values: Float64Array,
  slot: number
) => {
  const config = source.character.controller?.config?.values;
  const max = readConfigNumber(config, 'maxVelocity', 0);
  const multiplier =
    state.isRunning && state.isGrounded && !state.isCrouching
      ? readConfigNumber(config, 'runningMultiplier', 1)
      : state.isGrounded && state.isCrouching
        ? readConfigNumber(config, 'crouchingMultiplier', 1)
        : 1;
  values[slot] = max * multiplier * source.numbers[CHARACTER_FACT_NUMBER.AMOUNT];
};

/**
 * How far the body still goes before it stops or reverses (`stopDistance`), into `values` at
 * `slot`: against a reversing move, by the move's acceleration; otherwise by the grip's
 * deceleration, which a stop without a move on the ground updates (its speed's fall over the time
 * since it started, once that's {@link GRIP_OBSERVE_SECONDS}). The speed from `numbers`.
 */
const writeStopDistance = (
  source: CharacterFactSource,
  state: ReadState,
  isReversing: boolean,
  values: Float64Array,
  slot: number
) => {
  const { numbers } = source;
  const speed = numbers[CHARACTER_FACT_NUMBER.SPEED];
  const time = numbers[CHARACTER_FACT_NUMBER.TIME];
  const isGripping = state.isGrounded === true && state.hasMoveInput === false && speed > 0.05;
  if (!isGripping) numbers[CHARACTER_FACT_NUMBER.STOP_SPEED] = -1;
  else if (numbers[CHARACTER_FACT_NUMBER.STOP_SPEED] < 0) {
    numbers[CHARACTER_FACT_NUMBER.STOP_SPEED] = speed;
    numbers[CHARACTER_FACT_NUMBER.STOP_TIME] = time;
  } else {
    const elapsed = time - numbers[CHARACTER_FACT_NUMBER.STOP_TIME];
    const fall = numbers[CHARACTER_FACT_NUMBER.STOP_SPEED] - speed;
    // A knock against something (the fall far past any grip) isn't the grip
    if (elapsed >= GRIP_OBSERVE_SECONDS && fall > 0) {
      const deceleration = fall / elapsed;
      if (deceleration <= MAX_GRIP_DECELERATION) numbers[CHARACTER_FACT_NUMBER.GRIP] = deceleration;
    }
  }
  if (!isReversing) {
    values[slot] = (speed * speed) / (2 * numbers[CHARACTER_FACT_NUMBER.GRIP]);
    return;
  }
  const config = source.character.controller?.config?.values;
  const crouch = state.isCrouching ? readConfigNumber(config, 'crouchingMultiplier', 0) + 1 : 1;
  const acceleration = readConfigNumber(config, 'accumulateVeloPerInterval', 0) * crouch;
  values[slot] =
    acceleration > 0 ? (speed * speed) / (2 * acceleration) + (speed * shownStep[1]) / 2 : 0;
};

/** The floor ray's record's fields the source reads (`probes.floorRay`, by its fields' names) */
type ReadFloorRay = {
  resolvedAtStep?: number;
  isHit?: boolean;
  distance?: number;
  maxDistance?: number;
  point?: { x: number; y: number; z: number };
};

/** A ground normal flatter than this (its up component) gives its plane no height under a point */
const MIN_FLOOR_NORMAL_Y = 1e-3;

/**
 * The floor under the body from the floor ray's last result: the hit and `groundGap`, the capsule's
 * bottom over the hit's plane (along `groundNormal`) under the body's centre where it is now. Fresh,
 * that's the ray's distance less half the height (the ray is straight down from the centre); a
 * result from before a teleport (the worker targets' rays land a step or more late) reads the
 * floor it hit, far from the body, not the old distance.
 */
const writeFloorNumbers = (source: CharacterFactSource, state: ReadState) => {
  const { numbers } = source;
  const probes = source.character.controller?.probes as { floorRay?: ReadFloorRay } | undefined;
  const ray = probes?.floorRay;
  const half = numbers[CHARACTER_FACT_NUMBER.HALF_HEIGHT];
  if (!ray || (ray.resolvedAtStep ?? -1) < 0) {
    numbers[CHARACTER_FACT_NUMBER.FLOOR_HIT] = 0;
    numbers[CHARACTER_FACT_NUMBER.FLOOR_GAP] = state.isGrounded ? 0 : Infinity;
    return;
  }
  const point = ray.point;
  const isHit = ray.isHit === true && point !== undefined;
  numbers[CHARACTER_FACT_NUMBER.FLOOR_HIT] = isHit ? 1 : 0;
  if (isHit) {
    numbers[CHARACTER_FACT_NUMBER.FLOOR_X] = point.x;
    numbers[CHARACTER_FACT_NUMBER.FLOOR_Y] = point.y;
    numbers[CHARACTER_FACT_NUMBER.FLOOR_Z] = point.z;
  }
  const { position, groundNormal: n } = state;
  if (!isHit || !position) {
    numbers[CHARACTER_FACT_NUMBER.FLOOR_GAP] =
      (isHit ? ray.distance ?? 0 : ray.maxDistance ?? 0) - half;
    return;
  }
  let floor = point.y;
  if (n && n.y > MIN_FLOOR_NORMAL_Y) {
    floor -= (n.x * (position.x - point.x) + n.z * (position.z - point.z)) / n.y;
  }
  numbers[CHARACTER_FACT_NUMBER.FLOOR_GAP] = position.y - half - floor;
};

/** The fall toward the floor the ray sees: `fallSpeed`, `timeToGround`, `impactSpeed` */
const writeFallFacts = (source: CharacterFactSource, values: Float64Array) => {
  const { numbers, slots } = source;
  const groundSpeed = numbers[CHARACTER_FACT_NUMBER.SPEED];
  const vy = numbers[CHARACTER_FACT_NUMBER.VELOCITY_Y];
  const fall = vy < 0 ? -vy : 0;
  if (slots[FACT.fallSpeed] >= 0) values[slots[FACT.fallSpeed]] = fall;
  if (slots[FACT.timeToGround] < 0 && slots[FACT.impactSpeed] < 0) return;
  let time = Infinity;
  let impact = 0;
  if (fall > 0 && numbers[CHARACTER_FACT_NUMBER.FLOOR_HIT] === 1) {
    const gap = Math.max(numbers[CHARACTER_FACT_NUMBER.FLOOR_GAP], 0);
    const gravity = Math.max(numbers[CHARACTER_FACT_NUMBER.GRAVITY], 0);
    // The fall's speed at the floor, v² + 2 g d; the time 2 d / (v + v₁), which is d / v without
    // gravity and doesn't cancel as (v₁ - v) / g would
    const landing = Math.sqrt(fall * fall + 2 * gravity * gap);
    time = (2 * gap) / (fall + landing);
    impact = Math.sqrt(groundSpeed * groundSpeed + landing * landing);
  }
  if (slots[FACT.timeToGround] >= 0) values[slots[FACT.timeToGround]] = time;
  if (slots[FACT.impactSpeed] >= 0) values[slots[FACT.impactSpeed]] = impact;
};

/** What the drift's tilt and travel read: the ground's normal, the capsule's size, the velocity,
 * the turn rate */
const writeBodyNumbers = (
  source: CharacterFactSource,
  state: ReadState,
  velocity: { x: number; y?: number; z: number } | undefined
) => {
  const { numbers } = source;
  const normal = state.groundNormal;
  numbers[CHARACTER_FACT_NUMBER.NORMAL_X] = normal ? normal.x : 0;
  numbers[CHARACTER_FACT_NUMBER.NORMAL_Y] = normal ? normal.y : 1;
  numbers[CHARACTER_FACT_NUMBER.NORMAL_Z] = normal ? normal.z : 0;
  const values = source.character.controller?.config?.values;
  numbers[CHARACTER_FACT_NUMBER.HALF_HEIGHT] = readConfigNumber(values, 'height', 0) / 2;
  numbers[CHARACTER_FACT_NUMBER.RADIUS] = readConfigNumber(values, 'radius', 0);
  numbers[CHARACTER_FACT_NUMBER.VELOCITY_X] = velocity ? velocity.x : 0;
  numbers[CHARACTER_FACT_NUMBER.VELOCITY_Z] = velocity ? velocity.z : 0;
  numbers[CHARACTER_FACT_NUMBER.VELOCITY_Y] = velocity?.y ?? 0;
  numbers[CHARACTER_FACT_NUMBER.YAW_RATE] = state.yawRate ?? 0;
  writeFloorNumbers(source, state);
};

/** The shown body's tilt and the up component of its forward (+x), from the root's world matrix
 * (its scale divided out) */
const readBodyLie = (source: CharacterFactSource, values: Float64Array, root: Object3D) => {
  const { slots } = source;
  root.updateWorldMatrix(true, false);
  const e = root.matrixWorld.elements;
  if (slots[FACT.bodyTilt] >= 0) {
    const length = Math.sqrt(e[4] * e[4] + e[5] * e[5] + e[6] * e[6]);
    const y = length > 0 ? e[5] / length : 1;
    values[slots[FACT.bodyTilt]] = Math.acos(y > 1 ? 1 : y < -1 ? -1 : y);
  }
  if (slots[FACT.faceUp] >= 0) {
    const length = Math.sqrt(e[0] * e[0] + e[1] * e[1] + e[2] * e[2]);
    values[slots[FACT.faceUp]] = length > 0 ? e[1] / length : 0;
  }
};

/**
 * Writes a character's state into the graph's Facts the source binds (before the graph's rows
 * run), the events the shown step clock reached into its triggers; `root` is the instance's,
 * whose shown pose `bodyTilt` and `faceUp` read.
 * @internal
 */
export const writeCharacterFacts = (
  source: CharacterFactSource,
  values: Float64Array,
  world: ECSWorld,
  root: Object3D,
  isSettling: boolean
) => {
  const { slots, numbers } = source;
  const controller = source.character.controller;
  const state = controller?.state as ReadState | undefined;
  if (!state) return;
  // A source that doesn't write a step's length leaves 0: the time then counts frames
  shownStep[1] = 0;
  const hasClock = readPresentationStep(world, shownStep);
  // The grip's observation counts on the shown step clock, else on the frames' advances
  numbers[CHARACTER_FACT_NUMBER.TIME] =
    hasClock && shownStep[1] > 0
      ? shownStep[0] * shownStep[1]
      : numbers[CHARACTER_FACT_NUMBER.TIME] + numbers[CHARACTER_FACT_NUMBER.DELTA];
  const yaw = state.charRotation ?? 0;

  const velocity = state.relVelocity ?? state.velocity;
  const vx = velocity ? velocity.x : 0;
  const vz = velocity ? velocity.z : 0;
  writeBodyNumbers(source, state, velocity);
  const speed = Math.sqrt(vx * vx + vz * vz);
  numbers[CHARACTER_FACT_NUMBER.SPEED] = speed;
  if (slots[FACT.speed] >= 0) values[slots[FACT.speed]] = speed;
  if (slots[FACT.speedRatio] >= 0) {
    const max = controller?.config?.values.maxVelocity;
    values[slots[FACT.speedRatio]] = typeof max === 'number' && max > 0 ? speed / max : 0;
  }
  // The facing's forward is (cos yaw, -sin yaw), its left (-sin yaw, -cos yaw); an angle against
  // it is atan2(left, forward), positive left, -π to π
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const forward = vx * cos - vz * sin;
  const left = -vx * sin - vz * cos;
  // Still: forward (atan2 of zeros is ±0)
  if (slots[FACT.moveAngle] >= 0) {
    values[slots[FACT.moveAngle]] = speed > 0 ? Math.atan2(left, forward) : 0;
  }
  if (slots[FACT.velocityForward] >= 0) values[slots[FACT.velocityForward]] = forward;
  if (slots[FACT.velocityLeft] >= 0) values[slots[FACT.velocityLeft]] = left;

  const intent = state.lastIntent;
  if (
    slots[FACT.intentAngle] >= 0 ||
    slots[FACT.intentAmount] >= 0 ||
    slots[FACT.intentForward] >= 0 ||
    slots[FACT.intentLeft] >= 0 ||
    slots[FACT.stopDistance] >= 0 ||
    slots[FACT.targetSpeed] >= 0
  ) {
    // The world move and the move along the facing, as the controller adds them
    const ix = intent ? intent.moveX + intent.moveForward * cos : 0;
    const iz = intent ? intent.moveZ - intent.moveForward * sin : 0;
    const amount = Math.sqrt(ix * ix + iz * iz);
    numbers[CHARACTER_FACT_NUMBER.AMOUNT] = amount > 1 ? 1 : amount;
    if (slots[FACT.stopDistance] >= 0) {
      const isReversing = ix * vx + iz * vz < 0;
      writeStopDistance(source, state, isReversing, values, slots[FACT.stopDistance]);
    }
    if (slots[FACT.targetSpeed] >= 0) {
      writeTargetSpeed(source, state, values, slots[FACT.targetSpeed]);
    }
    const intentForward = ix * cos - iz * sin;
    const intentLeft = -ix * sin - iz * cos;
    if (slots[FACT.intentAngle] >= 0) {
      values[slots[FACT.intentAngle]] = amount > 0 ? Math.atan2(intentLeft, intentForward) : 0;
    }
    if (slots[FACT.intentAmount] >= 0) values[slots[FACT.intentAmount]] = amount > 1 ? 1 : amount;
    // Up to length 1, as the controller clamps the move
    const scale = amount > 1 ? 1 / amount : 1;
    if (slots[FACT.intentForward] >= 0) values[slots[FACT.intentForward]] = intentForward * scale;
    if (slots[FACT.intentLeft] >= 0) values[slots[FACT.intentLeft]] = intentLeft * scale;
  }

  if (slots[FACT.turnsToMove] >= 0) {
    const turns = controller?.config?.values.turnToMoveDirection;
    values[slots[FACT.turnsToMove]] = turns === true ? 1 : 0;
  }
  if (slots[FACT.yawRate] >= 0) values[slots[FACT.yawRate]] = state.yawRate ?? 0;
  if (slots[FACT.isGrounded] >= 0) values[slots[FACT.isGrounded]] = state.isGrounded ? 1 : 0;
  if (slots[FACT.isRunning] >= 0) values[slots[FACT.isRunning]] = state.isRunning ? 1 : 0;
  if (slots[FACT.isCrouching] >= 0) values[slots[FACT.isCrouching]] = state.isCrouching ? 1 : 0;
  if (slots[FACT.crouchBlend] >= 0) values[slots[FACT.crouchBlend]] = state.crouchBlend ?? 0;
  if (slots[FACT.wantsCrouch] >= 0) {
    const wants = state.lastIntent?.crouch === true || state.isCrouchBlocked === true;
    values[slots[FACT.wantsCrouch]] = wants ? 1 : 0;
  }
  if (slots[FACT.groundSlope] >= 0) {
    const y = state.groundNormal ? state.groundNormal.y : 1;
    values[slots[FACT.groundSlope]] = Math.acos(y > 1 ? 1 : y < -1 ? -1 : y);
  }
  if (slots[FACT.groundGap] >= 0) {
    values[slots[FACT.groundGap]] = numbers[CHARACTER_FACT_NUMBER.FLOOR_GAP];
  }
  writeFallFacts(source, values);
  if (slots[FACT.tumbleSpeed] >= 0) {
    const config = controller?.config?.values;
    const threshold = readConfigNumber(config, 'tumblingGroundSpeedThreshold', Infinity);
    values[slots[FACT.tumbleSpeed]] = threshold;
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

  if (slots[FACT.bodyTilt] >= 0 || slots[FACT.faceUp] >= 0) readBodyLie(source, values, root);

  if (state.events) readEvents(source, state.events, values, hasClock, isSettling);
};
