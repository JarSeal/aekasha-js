// p383 Phase 5 (section 2)
/**
 * The animation editor's treadmill, its motion: a stub character for the sandbox's graph, whose
 * `state` a small kinematic body on an endless flat floor writes by the dynamic controller's rules
 * (the same keys of its config: the speeds, the acceleration, the turn, the jump's impulse over the
 * capsule's mass, the crouch's time), so the graph's character source (`CharacterFacts.ts`) fills
 * every Fact as it does in a game. No physics and no controller code: the state's shape is the
 * controller's by type only.
 *
 * - What a body needs a world for isn't here: walls, slopes, steps, a slide, and the tumble (a fall
 *   faster than `tumblingGroundSpeedThreshold` braces as the Facts say, and lands on its feet).
 * - The editor's world has no shown step clock (`readPresentationStep` is false there: physics'
 *   interpolation runs in the scene's world only), so the step events are told in the evaluation
 *   after their push and the time in a locomotion state counts on the evaluator's advance. The
 *   steps stamped here are the body's own.
 * - It starts facing the stage's front (+z), its capsule's bottom on the ground.
 *
 * `createBodyMotion` is over 150 lines: its parts are a step's rules in order, each a few lines over
 * the one state the closure holds.
 */
import { getConfig } from '../../../../kernel/config/Config';
import type {
  CharacterObject,
  CharacterStepEvent,
  CharacterStepEventType,
  LocomotionState,
} from '../../../character/CharacterTypes';
import type { DynamicCharacterState } from '../../../character/controllers/dynamic/DynamicCharacterData';
import { DEFAULT_GRIP_DECELERATION } from '../../graph/CharacterFacts';

/** The keys of a dynamic character's config the body moves by, or its Facts read. */
export type BodyConfig = {
  height: number;
  radius: number;
  maxVelocity: number;
  runningMultiplier: number;
  crouchingMultiplier: number;
  accumulateVeloPerInterval: number;
  airControl: number;
  rotateSpeed: number;
  turnToMoveDirection: boolean;
  crouchTransitionTime: number;
  fallStateDelay: number;
  jumpAmount: number;
  tumblingGroundSpeedThreshold: number;
};

/** The dynamic controller's defaults of them (its `DEFAULT_CONFIG`: animation imports no character
 * code, and the test checks they agree). */
export const DEFAULT_BODY_CONFIG: Readonly<BodyConfig> = {
  height: 1.6,
  radius: 0.5,
  maxVelocity: 3.7,
  runningMultiplier: 1.5,
  crouchingMultiplier: 0.9,
  accumulateVeloPerInterval: 30,
  airControl: 0.6,
  rotateSpeed: 5,
  turnToMoveDirection: false,
  crouchTransitionTime: 250,
  fallStateDelay: 100,
  jumpAmount: 5,
  tumblingGroundSpeedThreshold: 9,
};

/** The body's yaw at the start: its forward is +x at 0, the stage's front +z */
export const BODY_START_YAW = -Math.PI / 2;

/** The longest step a frame is cut in, seconds: physics' */
const MAX_STEP = 1 / 60;
/** As the controller's: `yawRate`'s smoothing, and the move that counts as none */
const YAW_RATE_SMOOTHING_TIME = 0.1;
const YAW_RATE_EPSILON = 1e-4;
const MOVE_EPSILON_SQ = 1e-6;
const TWO_PI = Math.PI * 2;
/** How many events the ring holds, as a controller's */
const EVENT_COUNT = 16;

/** What drives the body in a frame. */
export type BodyInput = {
  /** The move's speed at a walk, m/s: the run's and the crouch's multipliers go over it. One past
   * the config's `maxVelocity` raises that for the frame, so every ring of a graph can be reached */
  speed: number;
  /** The move's direction, its length 0-1: `x`, `z` in the world, or along the facing (`z`) and to
   * its left (`x`) with `isLocal` */
  x: number;
  z: number;
  isLocal: boolean;
  /** rad/s, positive left; over the turn to the move */
  turnRate: number;
  isRunning: boolean;
  isCrouching: boolean;
  /** The body turns to face its move */
  turnsToMove: boolean;
};

/** Where the body is: its centre and its yaw (its forward +x at 0). */
export type BodyPlace = { x: number; y: number; z: number; yaw: number };

/** How a body is going as it starts, its velocity against its facing. */
export type BodyStart = {
  /** m/s */
  forward: number;
  left: number;
  crouchBlend: number;
  isRunning: boolean;
  isInAir: boolean;
  /** In the air: how far its feet are over the floor, metres, and how fast it falls, m/s */
  gap: number;
  fallSpeed: number;
};

export type BodyMotion = {
  /** What the graph is attached with. */
  character: CharacterObject;
  /** The body's place now (mutated in place). */
  place: BodyPlace;
  state: DynamicCharacterState;
  /** Moves the body `delta` seconds on. */
  update: (delta: number, input: BodyInput) => void;
  /** Puts the body, where it stands, on its way as a running one's was; no event is told of it. */
  start: (start: BodyStart) => void;
  /** Jumps at the next step: from the ground, standing. */
  jump: () => void;
  /** Lifts the body over the floor and lets it fall, as off a ledge. */
  drop: (height: number) => void;
};

const wrapToPi = (angle: number) => {
  const wrapped = (((angle + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI;
  return wrapped - Math.PI;
};

/** The capsule's volume: its mass at the density 1 the controller's colliders have */
const getCapsuleMass = ({ height, radius }: Pick<BodyConfig, 'height' | 'radius'>) => {
  const cylinder = Math.max(0, height - 2 * radius);
  return Math.PI * radius * radius * (cylinder + (4 / 3) * radius);
};

/** A jump's speed, m/s: the impulse over the mass. */
export const getJumpSpeed = (config: BodyConfig) => config.jumpAmount / getCapsuleMass(config);

const createState = (): DynamicCharacterState => ({
  locomotionState: 'IDLE',
  locomotionStateStep: -1,
  lastIntent: { moveX: 0, moveZ: 0, moveForward: 0, turn: 0, run: false, crouch: false },
  yawRate: 0,
  events: {
    written: 0,
    items: Array.from(
      { length: EVENT_COUNT },
      (): CharacterStepEvent => ({ type: 'NONE', step: -1, verticalSpeed: 0, state: 'IDLE' })
    ),
  },
  position: { x: 0, y: 0, z: 0 },
  velocity: { x: 0, y: 0, z: 0, length: 0 },
  relVelocity: { x: 0, y: 0, z: 0, length: 0 },
  angularVelocity: { x: 0, y: 0, z: 0, length: 0 },
  charRotation: BODY_START_YAW,
  isAwake: true,
  hasMoveInput: false,
  isGrounded: true,
  isFalling: false,
  isRunning: false,
  isCrouching: false,
  crouchBlend: 0,
  isCrouchBlocked: false,
  isNearWall: false,
  isOnStairs: false,
  isOnMovingPlatform: false,
  isSliding: false,
  isTumbling: false,
  isGettingUp: false,
  groundIsWalkable: true,
  isMovingTowardsImpossibleSlope: false,
  groundNormal: { x: 0, y: 1, z: 0 },
});

/**
 * Creates the stub character and its body, standing at the stage's middle.
 * @param id the character's id: the stream its graph draws its variants from
 * @param config the body's; its `height` is the capsule's, what the visual is mounted on
 * @param jumpSpeed default the config's (`getJumpSpeed`)
 */
export const createBodyMotion = (
  id: string,
  config: BodyConfig,
  jumpSpeed = getJumpSpeed(config)
): BodyMotion => {
  const half = config.height / 2;
  const state = createState();
  const place: BodyPlace = { x: 0, y: half, z: 0, yaw: BODY_START_YAW };
  state.position.y = half;
  /** Read by the Facts each evaluation: `maxVelocity` and the turn are the input's */
  const values = { ...config };
  const floorRay = {
    resolvedAtStep: 0,
    isHit: true,
    distance: half,
    // The humanoid body plan's ray
    maxDistance: config.height + 2 * config.radius,
    point: { x: 0, y: 0, z: 0 },
  };
  const gravity = Math.max(0, -(getConfig().physics?.gravity?.y ?? -9.81));
  let step = 0;
  let isJumpWanted = false;
  let isJumping = false;
  let airTime = 0;

  const pushEvent = (type: CharacterStepEventType, verticalSpeed: number) => {
    const { events } = state;
    const item = events.items[events.written % EVENT_COUNT];
    item.type = type;
    item.step = step;
    item.verticalSpeed = verticalSpeed;
    item.state = state.locomotionState;
    events.written++;
  };

  const turn = (dt: number, input: BodyInput) => {
    const { lastIntent } = state;
    const maxTurn = values.rotateSpeed * dt;
    let amount = input.turnRate * dt;
    if (!amount && input.turnsToMove && !input.isLocal && state.hasMoveInput) {
      const to = Math.atan2(-input.z, input.x);
      amount = Math.max(-maxTurn, Math.min(maxTurn, wrapToPi(to - state.charRotation)));
    }
    state.charRotation += amount;
    lastIntent.turn = maxTurn > 0 ? Math.max(-1, Math.min(1, (input.turnRate * dt) / maxTurn)) : 0;
    const share = 1 - Math.exp(-dt / YAW_RATE_SMOOTHING_TIME);
    const yawRate = state.yawRate + (amount / dt - state.yawRate) * share;
    state.yawRate = Math.abs(yawRate) < YAW_RATE_EPSILON ? 0 : yawRate;
  };

  /** The world move into `lastIntent`, at its share of the top speed */
  const writeIntent = (input: BodyInput) => {
    const { lastIntent } = state;
    const cos = Math.cos(state.charRotation);
    const sin = Math.sin(state.charRotation);
    // The facing's forward is (cos, -sin), its left (-sin, -cos)
    const x = input.isLocal ? input.z * cos - input.x * sin : input.x;
    const z = input.isLocal ? -input.z * sin - input.x * cos : input.z;
    const share = values.maxVelocity > 0 ? input.speed / values.maxVelocity : 0;
    lastIntent.moveX = x * share;
    lastIntent.moveZ = z * share;
    lastIntent.run = input.isRunning;
    lastIntent.crouch = input.isCrouching;
  };

  /** The controller's `applyMove` on level ground, or the grip slowing a body without a move */
  const move = (dt: number) => {
    const { velocity, lastIntent, isGrounded, isCrouching, isRunning } = state;
    const length = Math.hypot(lastIntent.moveX, lastIntent.moveZ);
    if (!state.hasMoveInput) {
      if (!isGrounded) return;
      const speed = Math.hypot(velocity.x, velocity.z);
      const kept = speed > 0 ? Math.max(0, speed - DEFAULT_GRIP_DECELERATION * dt) / speed : 0;
      velocity.x *= kept;
      velocity.z *= kept;
      return;
    }
    const dirX = lastIntent.moveX / length;
    const dirZ = lastIntent.moveZ / length;
    const multiplier = !isGrounded
      ? 1
      : isCrouching
        ? values.crouchingMultiplier
        : isRunning
          ? values.runningMultiplier
          : 1;
    const maxSpeed = values.maxVelocity * multiplier * Math.min(1, length);
    const acceleration =
      values.accumulateVeloPerInterval *
      (isGrounded ? 1 : values.airControl) *
      (isCrouching ? values.crouchingMultiplier + 1 : 1) *
      dt;
    const along = velocity.x * dirX + velocity.z * dirZ;
    // Over the top speed: cut at once on the ground, kept in the air
    const over = isGrounded ? Math.max(0, along - maxSpeed) : 0;
    const target = isGrounded ? maxSpeed : Math.max(maxSpeed, along);
    const startX = velocity.x - over * dirX;
    const startZ = velocity.z - over * dirZ;
    let stepX = dirX * target - startX;
    let stepZ = dirZ * target - startZ;
    const stepLength = Math.hypot(stepX, stepZ);
    if (stepLength > acceleration) {
      stepX *= acceleration / stepLength;
      stepZ *= acceleration / stepLength;
    }
    velocity.x = startX + stepX;
    velocity.z = startZ + stepZ;
  };

  const crouch = (dt: number, wantsCrouch: boolean) => {
    const change = values.crouchTransitionTime > 0 ? (dt * 1000) / values.crouchTransitionTime : 1;
    const blend = state.crouchBlend + (wantsCrouch ? change : -change);
    state.crouchBlend = blend > 1 ? 1 : blend > 1e-6 ? blend : 0;
    state.isCrouching = wantsCrouch || state.crouchBlend > 0;
  };

  const jump = () => {
    const isTaken = isJumpWanted && state.isGrounded && !state.isCrouching && jumpSpeed > 0;
    isJumpWanted = false;
    if (!isTaken) return;
    state.velocity.y = jumpSpeed;
    state.isGrounded = false;
    isJumping = true;
    airTime = 0;
    pushEvent('TAKE_OFF', jumpSpeed);
  };

  /** The flight and the landing; `y` and the vertical speed */
  const fall = (dt: number) => {
    const { velocity, position } = state;
    if (state.isGrounded) return;
    airTime += dt;
    const before = velocity.y;
    velocity.y -= gravity * dt;
    position.y += ((before + velocity.y) / 2) * dt;
    if (velocity.y <= 0) isJumping = false;
    if (velocity.y > 0 || position.y > half) return;
    const { locomotionState } = state;
    // As the controller: a step down too short to be a fall isn't a landing
    if (locomotionState === 'JUMP' || locomotionState === 'FALL') pushEvent('LAND', velocity.y);
    position.y = half;
    velocity.y = 0;
    state.isGrounded = true;
  };

  const getLocomotionState = (): LocomotionState => {
    if (isJumping) return 'JUMP';
    if (!state.isGrounded && airTime * 1000 >= values.fallStateDelay) return 'FALL';
    if (state.isCrouching) return state.hasMoveInput ? 'CROUCH_WALK' : 'CROUCH';
    if (state.hasMoveInput) return state.isRunning ? 'RUN' : 'WALK';
    return 'IDLE';
  };

  const updateStep = (dt: number, input: BodyInput) => {
    const { velocity, relVelocity, position } = state;
    step++;
    state.hasMoveInput = input.speed > 0 && input.x * input.x + input.z * input.z > MOVE_EPSILON_SQ;
    state.isRunning = input.isRunning;
    crouch(dt, input.isCrouching);
    turn(dt, input);
    writeIntent(input);
    const { x, z } = velocity;
    move(dt);
    position.x += ((x + velocity.x) / 2) * dt;
    position.z += ((z + velocity.z) / 2) * dt;
    jump();
    fall(dt);
    const next = getLocomotionState();
    if (next !== state.locomotionState) {
      state.locomotionState = next;
      state.locomotionStateStep = step;
      pushEvent('STATE_ENTERED', 0);
    }
    velocity.length = Math.hypot(velocity.x, velocity.y, velocity.z);
    Object.assign(relVelocity, velocity);
  };

  const writePlace = () => {
    const { x, y, z } = state.position;
    place.x = x;
    place.y = y;
    place.z = z;
    place.yaw = state.charRotation;
    floorRay.resolvedAtStep = step;
    floorRay.distance = y;
    floorRay.isHit = y <= floorRay.maxDistance;
    floorRay.point.x = x;
    floorRay.point.z = z;
  };

  const start = ({ forward, left, gap, ...from }: BodyStart) => {
    const { velocity, relVelocity } = state;
    const cos = Math.cos(state.charRotation);
    const sin = Math.sin(state.charRotation);
    velocity.x = forward * cos - left * sin;
    velocity.z = -forward * sin - left * cos;
    state.hasMoveInput = Math.hypot(forward, left) > 0;
    state.isRunning = from.isRunning;
    state.crouchBlend = from.crouchBlend;
    state.isCrouching = from.crouchBlend > 0;
    state.isGrounded = !from.isInAir;
    state.position.y = half + (from.isInAir ? gap : 0);
    velocity.y = from.isInAir ? -from.fallSpeed : 0;
    isJumping = false;
    // Long enough to be a fall, so it lands
    airTime = from.isInAir ? values.fallStateDelay / 1000 : 0;
    state.locomotionState = getLocomotionState();
    velocity.length = Math.hypot(velocity.x, velocity.y, velocity.z);
    Object.assign(relVelocity, velocity);
    writePlace();
  };

  return {
    character: {
      id,
      bodyKind: 'HUMANOID',
      controller: {
        kind: 'DYNAMIC_CHARACTER',
        tick: () => {},
        state,
        probes: { floorRay },
        config: { values },
      },
    } as unknown as CharacterObject,
    place,
    state,
    update: (delta, input) => {
      values.maxVelocity = Math.max(config.maxVelocity, input.speed);
      values.turnToMoveDirection = input.turnsToMove;
      const steps = Math.ceil(delta / MAX_STEP - 1e-9);
      for (let i = 0; i < steps; i++) updateStep(delta / steps, input);
      writePlace();
    },
    start,
    jump: () => {
      isJumpWanted = true;
    },
    drop: (height) => {
      state.position.y = half + height;
      state.velocity.y = 0;
      state.isGrounded = false;
      isJumping = false;
      airTime = 0;
      writePlace();
    },
  };
};
