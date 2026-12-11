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
      groundSlope: { type: 'NUMBER' },
      locomotionState: { type: 'ENUM', names: ['IDLE', 'WALK', 'JUMP', 'FALL'] },
      locomotionStateTime: { type: 'NUMBER' },
      takeOff: { type: 'TRIGGER' },
      land: { type: 'TRIGGER' },
      landSpeed: { type: 'NUMBER' },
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
  events: createCharacterStepEvents(),
});

let state = createState();
const character = (controllerState: object = state) =>
  ({
    id: 'hero',
    controller: {
      kind: 'DYNAMIC_CHARACTER',
      tick: () => {},
      state: controllerState,
      config: { values: { maxVelocity: 4 } },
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
  shown = null;
});

const read = (source: CharacterFactSource, values = GRAPH.initialValues.slice(), dt = 0.1) => {
  source.numbers[CHARACTER_FACT_NUMBER.DELTA] = dt;
  writeCharacterFacts(source, values, world, false);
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
    writeCharacterFacts(source, settled, world, true);
    expect(valueOf(settled, 'land')).toBe(0);
    expect(source.numbers[CHARACTER_FACT_NUMBER.READ]).toBe(events.written);
  });

  test('a controller without the fields reads 0 and false; none reads nothing', () => {
    const { source } = createCharacterFactSource(GRAPH, character({ isGrounded: true }));
    const values = read(source);
    expect(valueOf(values, 'speed')).toBe(0);
    expect(valueOf(values, 'moveAngle')).toBe(0);
    expect(valueOf(values, 'isGrounded')).toBe(1);
    expect(valueOf(values, 'groundSlope')).toBe(0);
    expect(valueOf(values, 'locomotionState')).toBe(-1);
    // No controller yet (its creator sets it once the character exists)
    const noController = { id: 'hero' } as unknown as CharacterObject;
    const { source: none } = createCharacterFactSource(GRAPH, noController);
    expect(read(none)).toEqual(GRAPH.initialValues);
  });
});
