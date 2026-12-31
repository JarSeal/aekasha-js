import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { ECSWorld } from '../../../kernel/ecs/ECS';
import { setPresentationStepSource } from '../../../kernel/loop/PresentationClock';
import {
  createCharacterStepEvents,
  pushCharacterStepEvent,
} from '../../character/CharacterStepEvents';
import type { CharacterObject } from '../../character/CharacterTypes';
import { defineAnimGraph } from './AnimGraphApi';
import { compileAnimGraph } from './AnimGraphCompile';
import {
  CHARACTER_FACT_NUMBER,
  DEFAULT_GRIP_DECELERATION,
  createCharacterFactSource,
  writeCharacterFacts,
  type CharacterFactSource,
} from './CharacterFacts';

const world = new ECSWorld({ id: 'characterFacts', maxEntities: 4 });

const GRAPH = compileAnimGraph(
  defineAnimGraph({
    facts: {
      speed: { type: 'NUMBER' },
      speedRatio: { type: 'NUMBER' },
      moveAngle: { type: 'NUMBER' },
      intentAngle: { type: 'NUMBER' },
      intentAmount: { type: 'NUMBER' },
      velocityForward: { type: 'NUMBER' },
      velocityLeft: { type: 'NUMBER' },
      intentForward: { type: 'NUMBER' },
      intentLeft: { type: 'NUMBER' },
      yawRate: { type: 'NUMBER' },
      isGrounded: { type: 'BOOL' },
      isCrouching: { type: 'BOOL' },
      crouchBlend: { type: 'NUMBER' },
      wantsCrouch: { type: 'BOOL' },
      groundSlope: { type: 'NUMBER' },
      groundGap: { type: 'NUMBER' },
      fallSpeed: { type: 'NUMBER' },
      timeToGround: { type: 'NUMBER' },
      impactSpeed: { type: 'NUMBER' },
      tumbleSpeed: { type: 'NUMBER' },
      locomotionState: { type: 'ENUM', names: ['IDLE', 'WALK', 'JUMP', 'FALL'] },
      locomotionStateTime: { type: 'NUMBER' },
      takeOff: { type: 'TRIGGER' },
      land: { type: 'TRIGGER' },
      landSpeed: { type: 'NUMBER' },
      stopDistance: { type: 'NUMBER' },
      targetSpeed: { type: 'NUMBER' },
      turnsToMove: { type: 'BOOL' },
      bodyTilt: { type: 'NUMBER' },
      faceUp: { type: 'NUMBER' },
      // Under a source's name with another type: left unfilled
      isRunning: { type: 'NUMBER', default: 7 },
      stance: { type: 'NUMBER', default: 3 },
    },
    layers: [{ name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'idle' } }] }],
  })
);

const valueOf = (values: Float64Array, name: string) => values[GRAPH.valueSlots.get(name)!];

/** A dynamic character's state as the controller's tick leaves it: facing +x, still */
const createState = () => ({
  relVelocity: { x: 0, y: 0, z: 0 },
  velocity: { x: 0, y: 0, z: 0 },
  charRotation: 0,
  isGrounded: true,
  isRunning: false,
  isCrouching: false,
  crouchBlend: 0,
  groundNormal: { x: 0, y: 1, z: 0 },
  yawRate: 0,
  locomotionState: 'IDLE',
  locomotionStateStep: -1,
  lastIntent: { moveX: 0, moveZ: 0, moveForward: 0, turn: 0, run: false, crouch: false },
  hasMoveInput: false,
  events: createCharacterStepEvents(),
});

let state = createState();
/** The instance's root: the shown body (a character's body faces +x) */
let root = new THREE.Group();
/** The floor ray's last result, as the dynamic controller's probes hold it: none yet */
const createFloorRay = () => ({
  resolvedAtStep: -1,
  isHit: false,
  distance: 0,
  maxDistance: 2.6,
  point: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 1, z: 0 },
});

let floorRay = createFloorRay();

const character = (controllerState: object = state, probes: object | null = { floorRay }) =>
  ({
    id: 'hero',
    controller: {
      kind: 'DYNAMIC_CHARACTER',
      tick: () => {},
      state: controllerState,
      probes,
      config: {
        values: {
          height: 1.6,
          maxVelocity: 4,
          runningMultiplier: 1.5,
          crouchingMultiplier: 0.5,
          accumulateVeloPerInterval: 30,
          turnToMoveDirection: true,
          tumblingGroundSpeedThreshold: 9,
        },
      },
    },
  }) as unknown as CharacterObject;

/** The shown step clock (null: none) and its step's length */
let shown: number | null = null;

beforeEach(() => {
  setPresentationStepSource((_world, out) => {
    if (shown === null) return false;
    out[0] = shown;
    if (out.length > 1) out[1] = 0.25;
    return true;
  });
});

afterEach(() => {
  setPresentationStepSource(null);
  state = createState();
  floorRay = createFloorRay();
  root = new THREE.Group();
  shown = null;
});

const read = (source: CharacterFactSource, values = GRAPH.initialValues.slice(), dt = 0.1) => {
  source.numbers[CHARACTER_FACT_NUMBER.DELTA] = dt;
  writeCharacterFacts(source, values, world, root, false);
  return values;
};

describe("the character's fact source", () => {
  test('binds the Facts the graph declares, a type mismatch left unfilled', () => {
    const { source, problems } = createCharacterFactSource(GRAPH, character());
    expect(problems).toEqual([
      'Fact "isRunning" is NUMBER: the character fills it as BOOL (left unfilled)',
    ]);
    state.isRunning = true;
    const values = read(source);
    expect(valueOf(values, 'isRunning')).toBe(7);
    expect(valueOf(values, 'stance')).toBe(3);
  });

  test('speed relative to the platform, its ratio, and the angles against the facing', () => {
    const { source } = createCharacterFactSource(GRAPH, character());
    state.velocity.x = 9;
    state.relVelocity.z = -2;
    let values = read(source);
    expect(valueOf(values, 'speed')).toBe(2);
    expect(valueOf(values, 'speedRatio')).toBe(0.5);
    // Facing +x, moving to -z: to the left
    expect(valueOf(values, 'moveAngle')).toBeCloseTo(Math.PI / 2);
    state.relVelocity.z = 2;
    expect(valueOf(read(source), 'moveAngle')).toBeCloseTo(-Math.PI / 2);
    // Facing -z (a quarter turn left), moving to -z: forward
    state.charRotation = Math.PI / 2;
    state.relVelocity.z = -2;
    expect(valueOf(read(source), 'moveAngle')).toBeCloseTo(0);

    // The intent: forward along the facing (-z), then a world move to +z: backward
    state.lastIntent.moveForward = 1;
    values = read(source);
    expect(valueOf(values, 'intentAngle')).toBeCloseTo(0);
    expect(valueOf(values, 'intentAmount')).toBeCloseTo(1);
    state.lastIntent.moveForward = 0;
    state.lastIntent.moveZ = 0.5;
    values = read(source);
    expect(Math.abs(valueOf(values, 'intentAngle'))).toBeCloseTo(Math.PI);
    expect(valueOf(values, 'intentAmount')).toBeCloseTo(0.5);
  });

  test("the velocity and the intent in the facing's frame", () => {
    const { source } = createCharacterFactSource(GRAPH, character());
    // Facing +x, moving forward and to the left (-z)
    state.relVelocity.x = 3;
    state.relVelocity.z = -1;
    let values = read(source);
    expect(valueOf(values, 'velocityForward')).toBeCloseTo(3);
    expect(valueOf(values, 'velocityLeft')).toBeCloseTo(1);
    // Facing -z (a quarter turn left): +x is to the right, -z forward
    state.charRotation = Math.PI / 2;
    values = read(source);
    expect(valueOf(values, 'velocityForward')).toBeCloseTo(1);
    expect(valueOf(values, 'velocityLeft')).toBeCloseTo(-3);

    // The intent: forward along the facing plus a world move to -x (the facing's left), clamped
    // to length 1
    state.lastIntent.moveForward = 1;
    state.lastIntent.moveX = -1;
    values = read(source);
    expect(valueOf(values, 'intentForward')).toBeCloseTo(Math.SQRT1_2);
    expect(valueOf(values, 'intentLeft')).toBeCloseTo(Math.SQRT1_2);
    state.lastIntent.moveForward = 0;
    state.lastIntent.moveX = 0.5;
    values = read(source);
    expect(valueOf(values, 'intentForward')).toBeCloseTo(0);
    expect(valueOf(values, 'intentLeft')).toBeCloseTo(-0.5);
  });

  test('the flags, the blend, the slope, the state by its enum names', () => {
    const { source } = createCharacterFactSource(GRAPH, character());
    state.isGrounded = false;
    state.isCrouching = true;
    state.crouchBlend = 0.25;
    state.yawRate = -1.5;
    state.groundNormal = { x: 0.5, y: Math.cos(Math.PI / 6), z: 0 };
    state.locomotionState = 'JUMP';
    const values = read(source);
    expect(valueOf(values, 'isGrounded')).toBe(0);
    expect(valueOf(values, 'isCrouching')).toBe(1);
    expect(valueOf(values, 'crouchBlend')).toBe(0.25);
    expect(valueOf(values, 'yawRate')).toBe(-1.5);
    expect(valueOf(values, 'groundSlope')).toBeCloseTo(Math.PI / 6);
    expect(valueOf(values, 'locomotionState')).toBe(2);
    // A state the enum doesn't name matches none
    state.locomotionState = 'TUMBLE';
    expect(valueOf(read(source), 'locomotionState')).toBe(-1);
  });

  // p405 Phase 4
  test("the turn rate in the numbers (a LEAN tilt's), whether the graph declares the Fact or not", () => {
    const { source } = createCharacterFactSource(GRAPH, character());
    state.yawRate = 2.5;
    read(source);
    expect(source.numbers[CHARACTER_FACT_NUMBER.YAW_RATE]).toBe(2.5);
    const bare = compileAnimGraph(
      defineAnimGraph({
        facts: {},
        layers: [{ name: 'base', entry: 'a', states: [{ name: 'a', motion: { slot: 'a' } }] }],
      })
    );
    const { source: undeclared } = createCharacterFactSource(bare, character());
    state.yawRate = -0.75;
    read(undeclared, bare.initialValues.slice());
    expect(undeclared.numbers[CHARACTER_FACT_NUMBER.YAW_RATE]).toBe(-0.75);
  });

  test("the crouch's way: the intent's crouch, or a stand-up blocked", () => {
    const { source } = createCharacterFactSource(GRAPH, character());
    state.isCrouching = true;
    state.crouchBlend = 0.6;
    expect(valueOf(read(source), 'wantsCrouch')).toBe(0);
    state.lastIntent.crouch = true;
    expect(valueOf(read(source), 'wantsCrouch')).toBe(1);
    state.lastIntent.crouch = false;
    Object.assign(state, { isCrouchBlocked: true });
    expect(valueOf(read(source), 'wantsCrouch')).toBe(1);
  });

  test("the floor from the ray's last result: the gap under the capsule and the hit", () => {
    const { source } = createCharacterFactSource(GRAPH, character());
    const { numbers } = source;
    // No result yet: grounded reads 0, else past any reach
    expect(valueOf(read(source), 'groundGap')).toBe(0);
    expect(numbers[CHARACTER_FACT_NUMBER.FLOOR_HIT]).toBe(0);
    state.isGrounded = false;
    expect(valueOf(read(source), 'groundGap')).toBe(Infinity);
    // On a 25° slope: the capsule's lowest point r (1 / cos θ − 1) over it (radius 0.5)
    floorRay.resolvedAtStep = 10;
    floorRay.isHit = true;
    floorRay.distance = 0.852;
    floorRay.point = { x: 4, y: 0.95, z: -2 };
    state.isGrounded = true;
    expect(valueOf(read(source), 'groundGap')).toBeCloseTo(0.052);
    expect(numbers[CHARACTER_FACT_NUMBER.FLOOR_HIT]).toBe(1);
    expect([
      numbers[CHARACTER_FACT_NUMBER.FLOOR_X],
      numbers[CHARACTER_FACT_NUMBER.FLOOR_Y],
      numbers[CHARACTER_FACT_NUMBER.FLOOR_Z],
    ]).toEqual([4, 0.95, -2]);
    // A miss: past the ray's length, the last hit kept
    floorRay.isHit = false;
    expect(valueOf(read(source), 'groundGap')).toBeCloseTo(1.8);
    expect(numbers[CHARACTER_FACT_NUMBER.FLOOR_HIT]).toBe(0);
    expect(numbers[CHARACTER_FACT_NUMBER.FLOOR_Y]).toBe(0.95);
    // A controller without a floor ray: by `isGrounded`
    const { source: noRay } = createCharacterFactSource(GRAPH, character(state, null));
    expect(valueOf(read(noRay), 'groundGap')).toBe(0);
  });

  test("the gap with the body's position: the hit's plane under it, a result from before a teleport far", () => {
    const { source } = createCharacterFactSource(GRAPH, character());
    floorRay.resolvedAtStep = 10;
    floorRay.isHit = true;
    floorRay.distance = 0.85;
    floorRay.point = { x: 4, y: 0, z: -2 };
    // Fresh: the ray's distance less half the height (0.8)
    Object.assign(state, { position: { x: 4, y: 0.85, z: -2 } });
    expect(valueOf(read(source), 'groundGap')).toBeCloseTo(0.05);
    // Put 3 m up before the next result: the old floor, 3 m farther
    Object.assign(state, { position: { x: 4, y: 3.85, z: -2 } });
    expect(valueOf(read(source), 'groundGap')).toBeCloseTo(3.05);
    // On a 25° slope rising toward +x, 0.1 m uphill of the hit: its plane 0.1 tan 25° higher
    const angle = (25 * Math.PI) / 180;
    state.groundNormal = { x: -Math.sin(angle), y: Math.cos(angle), z: 0 };
    Object.assign(state, { position: { x: 4.1, y: 0.85, z: -2 } });
    expect(valueOf(read(source), 'groundGap')).toBeCloseTo(0.05 - 0.1 * Math.tan(angle));
  });

  test('the fall toward the floor the ray sees: its speed, its time, the speed it lands at', () => {
    const { source } = createCharacterFactSource(GRAPH, character());
    // No config loaded: the default gravity
    expect(source.numbers[CHARACTER_FACT_NUMBER.GRAVITY]).toBe(9.81);
    // Standing: not falling
    floorRay.resolvedAtStep = 10;
    floorRay.isHit = true;
    floorRay.distance = 0.8;
    let values = read(source);
    expect(valueOf(values, 'fallSpeed')).toBe(0);
    expect(valueOf(values, 'timeToGround')).toBe(Infinity);
    expect(valueOf(values, 'impactSpeed')).toBe(0);
    expect(valueOf(values, 'tumbleSpeed')).toBe(9);
    // Falling at 5 m/s and moving at 3, the floor 2 m under the capsule: 5 t + g t² / 2 = 2
    state.isGrounded = false;
    state.relVelocity = { x: 3, y: -5, z: 0 };
    floorRay.distance = 2.8;
    values = read(source);
    expect(valueOf(values, 'fallSpeed')).toBe(5);
    expect(valueOf(values, 'timeToGround')).toBeCloseTo((Math.sqrt(25 + 2 * 9.81 * 2) - 5) / 9.81);
    expect(valueOf(values, 'impactSpeed')).toBeCloseTo(Math.sqrt(9 + 25 + 2 * 9.81 * 2));
    // Without gravity, the gap over the speed
    source.numbers[CHARACTER_FACT_NUMBER.GRAVITY] = 0;
    expect(valueOf(read(source), 'timeToGround')).toBeCloseTo(0.4);
    source.numbers[CHARACTER_FACT_NUMBER.GRAVITY] = 9.81;
    // Rising: not falling yet
    state.relVelocity.y = 2;
    values = read(source);
    expect(valueOf(values, 'fallSpeed')).toBe(0);
    expect(valueOf(values, 'timeToGround')).toBe(Infinity);
    // Falling with no floor in the ray's reach
    state.relVelocity.y = -5;
    floorRay.isHit = false;
    values = read(source);
    expect(valueOf(values, 'fallSpeed')).toBe(5);
    expect(valueOf(values, 'timeToGround')).toBe(Infinity);
    expect(valueOf(values, 'impactSpeed')).toBe(0);
    // A controller without a floor ray never sees one
    const { source: noRay } = createCharacterFactSource(GRAPH, character(state, null));
    expect(valueOf(read(noRay), 'timeToGround')).toBe(Infinity);
  });

  test("the body's tilt and its forward's up component, from the root's shown pose", () => {
    const { source } = createCharacterFactSource(GRAPH, character());
    let values = read(source);
    expect(valueOf(values, 'bodyTilt')).toBe(0);
    expect(valueOf(values, 'faceUp')).toBe(0);
    // On its back: forward (+x) turned up, about z; scaled (the scale divided out)
    root.rotation.set(0, 0, Math.PI / 2);
    root.scale.setScalar(2);
    values = read(source);
    expect(valueOf(values, 'bodyTilt')).toBeCloseTo(Math.PI / 2);
    expect(valueOf(values, 'faceUp')).toBeCloseTo(1);
    // Face down, through a parent: the root's world pose counts
    const parent = new THREE.Group();
    parent.add(root);
    parent.rotation.set(0, 0, -Math.PI);
    values = read(source);
    expect(valueOf(values, 'bodyTilt')).toBeCloseTo(Math.PI / 2);
    expect(valueOf(values, 'faceUp')).toBeCloseTo(-1);
    // On its side, tilted 60° about its forward: facing level
    parent.rotation.set(0, 0, 0);
    root.rotation.set(Math.PI / 3, 0, 0);
    values = read(source);
    expect(valueOf(values, 'bodyTilt')).toBeCloseTo(Math.PI / 3);
    expect(valueOf(values, 'faceUp')).toBeCloseTo(0);
  });

  test('the time in the locomotion state: from the shown step clock, else counted', () => {
    const { source } = createCharacterFactSource(GRAPH, character());
    // No clock: frames on the animation clock, from the change
    let values = read(source);
    values = read(source, values);
    expect(valueOf(values, 'locomotionStateTime')).toBeCloseTo(0.2);
    state.locomotionState = 'WALK';
    expect(valueOf(read(source, values), 'locomotionStateTime')).toBe(0);
    // A clock: changed in step 5, shown from 6, steps of 0.25 s
    state.locomotionStateStep = 5;
    shown = 9;
    expect(valueOf(read(source, values), 'locomotionStateTime')).toBe(0.75);
    shown = 5.5;
    expect(valueOf(read(source, values), 'locomotionStateTime')).toBe(0);
  });

  test('the events, each once the shown step clock reaches the step after it', () => {
    const { events } = state;
    pushCharacterStepEvent(events, 'LAND', 2, -3, 'FALL');
    // Before the attach: taken as read
    const { source } = createCharacterFactSource(GRAPH, character());
    pushCharacterStepEvent(events, 'TAKE_OFF', 10, 4.5, 'IDLE');
    pushCharacterStepEvent(events, 'LAND', 14, -6.25, 'FALL');
    shown = 10.5;
    let values = read(source);
    expect(valueOf(values, 'takeOff')).toBe(0);
    shown = 11;
    values = read(source);
    expect(valueOf(values, 'takeOff')).toBe(1);
    expect(valueOf(values, 'land')).toBe(0);
    shown = 15.2;
    values = read(source);
    expect(valueOf(values, 'takeOff')).toBe(0);
    expect(valueOf(values, 'land')).toBe(1);
    expect(valueOf(values, 'landSpeed')).toBe(6.25);
    // Read once
    expect(valueOf(read(source), 'land')).toBe(0);
  });

  test('a hitch past the ring reads what it holds; a settle takes everything as read', () => {
    const { events } = state;
    const { source } = createCharacterFactSource(GRAPH, character());
    pushCharacterStepEvent(events, 'TAKE_OFF', 1, 4, 'IDLE');
    for (let i = 0; i < 20; i++) pushCharacterStepEvent(events, 'STATE_ENTERED', 2 + i, 0, 'WALK');
    pushCharacterStepEvent(events, 'LAND', 30, -2, 'FALL');
    const values = read(source);
    // The take-off was overwritten; the landing is in the ring (no clock: read at once)
    expect(valueOf(values, 'takeOff')).toBe(0);
    expect(valueOf(values, 'land')).toBe(1);
    expect(source.numbers[CHARACTER_FACT_NUMBER.READ]).toBe(events.written);

    pushCharacterStepEvent(events, 'LAND', 31, -9, 'FALL');
    const settled = GRAPH.initialValues.slice();
    writeCharacterFacts(source, settled, world, root, true);
    expect(valueOf(settled, 'land')).toBe(0);
    expect(source.numbers[CHARACTER_FACT_NUMBER.READ]).toBe(events.written);
  });

  test("the move's target speed: the max × the run's or the crouch's multiplier × the intent", () => {
    const { source } = createCharacterFactSource(GRAPH, character());
    expect(valueOf(read(source), 'targetSpeed')).toBe(0);
    state.lastIntent.moveForward = 0.5;
    expect(valueOf(read(source), 'targetSpeed')).toBe(2);
    state.isRunning = true;
    expect(valueOf(read(source), 'targetSpeed')).toBe(3);
    // Crouching wins over running, as the controller's; off the ground, neither
    state.isCrouching = true;
    expect(valueOf(read(source), 'targetSpeed')).toBe(1);
    state.isGrounded = false;
    expect(valueOf(read(source), 'targetSpeed')).toBe(2);
    // A move over length 1 asks for the max
    state.lastIntent.moveX = 3;
    expect(valueOf(read(source), 'targetSpeed')).toBe(4);
    expect(valueOf(read(source), 'turnsToMove')).toBe(1);
  });

  test("the stop's distance: the grip's deceleration without a move, the move's against it", () => {
    const { source } = createCharacterFactSource(GRAPH, character());
    // Moving along +x with the move: the distance were the move to stop now, by the default grip
    state.relVelocity.x = 4;
    state.hasMoveInput = true;
    state.lastIntent.moveForward = 1;
    expect(valueOf(read(source), 'stopDistance')).toBeCloseTo(16 / (2 * DEFAULT_GRIP_DECELERATION));
    // A move against the velocity: the move's acceleration, half a step's travel on (the shown
    // step clock's step is 0.25 s here)
    state.lastIntent.moveForward = -1;
    shown = 0;
    expect(valueOf(read(source), 'stopDistance')).toBeCloseTo(16 / 60 + (4 * 0.25) / 2);
    // Crouched: × 1 + crouchingMultiplier
    state.isCrouching = true;
    expect(valueOf(read(source), 'stopDistance')).toBeCloseTo(16 / 90 + (4 * 0.25) / 2);
    // Still: 0
    state.relVelocity.x = 0;
    expect(valueOf(read(source), 'stopDistance')).toBe(0);
  });

  test("the grip's deceleration observed from a stop's speed, from 0.1 s on, a knock left out", () => {
    const { source } = createCharacterFactSource(GRAPH, character());
    state.relVelocity.x = 6;
    shown = 0;
    read(source);
    // Under 0.1 s (a step's 0.25 s, but the clock at 0.2 steps): the default kept
    shown = 0.2;
    state.relVelocity.x = 5.9;
    read(source);
    expect(source.numbers[CHARACTER_FACT_NUMBER.GRIP]).toBe(DEFAULT_GRIP_DECELERATION);
    // 2 m/s off in 0.25 s
    shown = 1;
    state.relVelocity.x = 4;
    expect(valueOf(read(source), 'stopDistance')).toBeCloseTo(16 / (2 * 8));
    expect(source.numbers[CHARACTER_FACT_NUMBER.GRIP]).toBeCloseTo(8);
    // A move ends the stop; the next starts from its own speed, the grip kept meanwhile
    state.hasMoveInput = true;
    state.relVelocity.x = 3;
    read(source);
    expect(source.numbers[CHARACTER_FACT_NUMBER.STOP_SPEED]).toBe(-1);
    expect(source.numbers[CHARACTER_FACT_NUMBER.GRIP]).toBeCloseTo(8);
    // Without a step clock, the time is the frames' advances: 1 m/s off in 0.2 s
    shown = null;
    state.hasMoveInput = false;
    read(source, undefined, 0.1);
    state.relVelocity.x = 2;
    read(source, undefined, 0.1);
    read(source, undefined, 0.1);
    expect(source.numbers[CHARACTER_FACT_NUMBER.GRIP]).toBeCloseTo(5);

    // A knock: 5.8 m/s off in 0.11 s, over 50 m/s²: not the grip
    const { source: knocked } = createCharacterFactSource(GRAPH, character());
    state.relVelocity.x = 6;
    shown = 0;
    read(knocked);
    shown = 0.44;
    state.relVelocity.x = 0.2;
    read(knocked);
    expect(knocked.numbers[CHARACTER_FACT_NUMBER.GRIP]).toBe(DEFAULT_GRIP_DECELERATION);
  });

  test('a controller without the fields reads 0 and false; none reads nothing', () => {
    const { source } = createCharacterFactSource(GRAPH, character({ isGrounded: true }));
    const values = read(source);
    expect(valueOf(values, 'speed')).toBe(0);
    expect(valueOf(values, 'moveAngle')).toBe(0);
    expect(valueOf(values, 'isGrounded')).toBe(1);
    expect(valueOf(values, 'groundSlope')).toBe(0);
    expect(valueOf(values, 'locomotionState')).toBe(-1);
    expect(valueOf(values, 'fallSpeed')).toBe(0);
    expect(valueOf(values, 'timeToGround')).toBe(Infinity);
    // No controller yet (its creator sets it once the character exists)
    const noController = { id: 'hero' } as unknown as CharacterObject;
    const { source: none } = createCharacterFactSource(GRAPH, noController);
    expect(read(none)).toEqual(GRAPH.initialValues);
  });
});
