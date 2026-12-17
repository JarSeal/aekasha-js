import { describe, expect, test, vi } from 'vitest';
import type { AnimationEditorData } from './_dbg__AnimationEditorAssets';
import {
  type BodyControls,
  createBodyControls,
  createBodyInput,
  createBodyKeys,
  getSandboxBody,
  MAX_BODY_SPEED,
  parseBodyControls,
  writeBodyInput,
} from './_dbg__BodyControls';
import { DEFAULT_BODY_CONFIG, getJumpSpeed } from './_dbg__BodyMotion';

const DATA = {
  characters: {
    strafer: {
      visual: { mesh: 'mannequin' },
      animation: { graph: 'locomotion', mount: { scale: 1 } },
      controller: {
        kind: 'DYNAMIC_CHARACTER',
        params: { config: { height: 1.8, radius: 0.3, maxVelocity: 12 } },
      },
    },
    runner: {
      visual: { mesh: 'mannequin' },
      animation: { graph: 'walkRun' },
      brain: { kind: 'WORLD_FIXED', params: {} },
    },
  },
} as unknown as Pick<AnimationEditorData, 'characters'>;

describe('getSandboxBody', () => {
  test("is the model's character's on the graph, its mount with it", () => {
    const body = getSandboxBody(DATA, 'mannequin', 'locomotion', 'strafer', 1.7);
    expect(body).toMatchObject({ characterId: 'strafer', mount: { scale: 1 } });
    expect(body.config).toMatchObject({ height: 1.8, maxVelocity: 12, rotateSpeed: 5 });
    expect(body.config.turnToMoveDirection).toBe(false);
    const other = getSandboxBody(DATA, 'mannequin', 'walkRun', 'strafer', 1.7);
    // A directional player brain turns to the move by default
    expect(other).toMatchObject({ characterId: 'runner', mount: undefined });
    expect(other.config).toEqual({ ...DEFAULT_BODY_CONFIG, turnToMoveDirection: true });
  });

  test("another model's gives its speeds; the body is the model's size, its jump as high", () => {
    const body = getSandboxBody(DATA, 'human', 'locomotion', 'strafer', 0.5);
    expect(body.config).toMatchObject({ height: 0.5, radius: 0.25, maxVelocity: 12 });
    expect(body.mount).toBeUndefined();
    expect(body.jumpSpeed).toBe(getJumpSpeed({ ...DEFAULT_BODY_CONFIG, height: 1.8, radius: 0.3 }));
    expect(getSandboxBody({}, 'human', 'locomotion', undefined, 1.8)).toMatchObject({
      characterId: null,
      config: { ...DEFAULT_BODY_CONFIG, height: 1.8 },
    });
  });
});

test('the saved controls are checked', () => {
  expect(parseBodyControls(undefined)).toEqual(createBodyControls());
  expect(
    parseBodyControls({ stick: { x: 4, y: 'a' }, speed: 99, turnsToMove: true, isRunning: 1 })
  ).toEqual({
    ...createBodyControls(),
    stick: { x: 1, y: 0 },
    speed: MAX_BODY_SPEED,
    turnsToMove: true,
  });
});

describe('the input', () => {
  const config = { rotateSpeed: 5, turnToMoveDirection: false };
  const camera = { x: 1, z: 0 };
  const read = (controls: Partial<BodyControls>, held: string[] = [], own = config) => {
    const input = createBodyInput();
    const keys = { isHeld: (key: string) => held.includes(key) };
    writeBodyInput(input, { ...createBodyControls(), ...controls }, own, keys, camera);
    return input;
  };

  test('the stick: ahead and to the left of the facing, its length up to 1', () => {
    expect(read({ stick: { x: 0, y: 0.5 } })).toMatchObject({ x: 0, z: 0.5, isLocal: true });
    const { x, z } = read({ stick: { x: 1, y: 1 } });
    expect([x, z]).toEqual([-Math.SQRT1_2, Math.SQRT1_2].map((v) => expect.closeTo(v)));
    expect(read({ turnRate: 90 }).turnRate).toBeCloseTo(Math.PI / 2);
  });

  test('the keys go over the fields, against the camera for a body that turns to its move', () => {
    const keyed = read({ stick: { x: 1, y: 0 }, turnRate: 90 }, ['w', 'e', 'shift']);
    expect(keyed).toMatchObject({ x: 0, z: 1, turnRate: -5, isRunning: true });
    // Held against each other: it stands
    expect(read({ stick: { x: 1, y: 0 } }, ['a', 'd'])).toMatchObject({ x: 0, z: 0 });
    // The camera looks along +x: its right is +z
    const turning = { ...config, turnToMoveDirection: true };
    expect(read({}, ['w'], turning)).toMatchObject({ x: 1, z: 0, isLocal: false });
    expect(read({}, ['d'], turning)).toMatchObject({ x: 0, z: 1 });
    expect(read({ turnsToMove: false }, ['w'], turning).isLocal).toBe(true);
  });

  test('the keys are held until let go; J and C once a press', () => {
    const [jump, crouch] = [vi.fn(), vi.fn()];
    const keys = createBodyKeys({ jump, crouch });
    const press = (key: string, repeat = false) => keys.press({ key, repeat });
    expect([press('W'), press('j'), press('j', true), press('c'), press('x')]).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
    expect([jump.mock.calls.length, crouch.mock.calls.length]).toEqual([1, 1]);
    expect(keys.isHeld('w')).toBe(true);
    keys.release({ key: 'w' });
    expect(keys.isHeld('w')).toBe(false);
    press('shift');
    keys.clear();
    expect(keys.isHeld('shift')).toBe(false);
  });
});
