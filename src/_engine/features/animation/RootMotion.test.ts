import { describe, expect, test } from 'vitest';
import { CLIP_INTERPOLATION, CLIP_TRACK_PATH, writeClipBuffer } from './ClipFormat';
import { GRAPH_TEST_CHARACTER } from './graph/AnimGraphTestRig';
import {
  findRootDistanceTime,
  getClipRootMotion,
  readRootDistance,
  readRootYaw,
  rootValue,
} from './RootMotion';

const { rig } = GRAPH_TEST_CHARACTER;
const stride = GRAPH_TEST_CHARACTER.clips.find(({ name }) => name === 'stride')!.buffer;
const walk = GRAPH_TEST_CHARACTER.clips.find(({ name }) => name === 'walk')!.buffer;
const halt = GRAPH_TEST_CHARACTER.clips.find(({ name }) => name === 'halt')!.buffer;
const pivot = GRAPH_TEST_CHARACTER.clips.find(({ name }) => name === 'pivot')!.buffer;

const at = (read: () => void, value: number) => {
  rootValue[0] = value;
  read();
  return rootValue[0];
};

describe('a clip’s root motion', () => {
  test('its ground path, speed and turn from the top bone’s tracks', () => {
    const motion = getClipRootMotion(stride, rig);
    expect(motion.distance).toBeCloseTo(2);
    expect(motion.speed).toBeCloseTo(2);
    // A quarter turn about y, +z towards +x: left
    expect(motion.turn).toBeCloseTo(Math.PI / 2);
    // From its start (0, 0) to its end (1, 1): a diagonal
    expect(motion.directionX).toBeCloseTo(Math.SQRT1_2);
    expect(motion.directionZ).toBeCloseTo(Math.SQRT1_2);
    expect(getClipRootMotion(stride, rig)).toBe(motion);
  });

  test('its travel end and its turning point', () => {
    // A stop: 1 m in 0.5 s, then still; it turns back nowhere, so its turn is where it stops
    const stop = getClipRootMotion(halt, rig);
    expect(stop.distance).toBeCloseTo(1);
    expect(stop.travelEndTime).toBeCloseTo(0.5);
    expect(stop.turnTime).toBeCloseTo(0.5);
    // A pivot: 1 m out and back; its travel ends at its end, its turn halfway
    const turnBack = getClipRootMotion(pivot, rig);
    expect(turnBack.distance).toBeCloseTo(2);
    expect(turnBack.travelEndTime).toBeCloseTo(1);
    expect(turnBack.turnTime).toBeCloseTo(0.5);
    expect(turnBack.turnDistance).toBeCloseTo(1);
    // Without a path: 0s
    const still = getClipRootMotion(walk, rig);
    expect([still.travelEndTime, still.turnTime, still.turnDistance]).toEqual([0, 0, 0]);
  });

  test('the curves: the path and the yaw at a time, the time at a distance', () => {
    const motion = getClipRootMotion(stride, rig);
    const distance = () => readRootDistance(motion);
    expect(at(distance, 0)).toBe(0);
    expect(at(distance, 0.25)).toBeCloseTo(0.5);
    expect(at(distance, 0.75)).toBeCloseTo(1.5);
    expect(at(distance, 2)).toBeCloseTo(2);
    expect(at(distance, -1)).toBe(0);
    expect(at(() => readRootYaw(motion), 0.5)).toBeCloseTo(Math.PI / 4);
    const time = () => findRootDistanceTime(motion);
    expect(at(time, 0)).toBe(0);
    expect(at(time, 0.5)).toBeCloseTo(0.25);
    expect(at(time, 1.5)).toBeCloseTo(0.75);
    expect(at(time, 3)).toBeCloseTo(1);
  });

  test('a clip without a track on a top bone has none', () => {
    const motion = getClipRootMotion(walk, rig);
    expect(motion).toMatchObject({ distance: 0, speed: 0, turn: 0, directionX: 0, directionZ: 0 });
    expect(at(() => readRootDistance(motion), 0.5)).toBe(0);
    expect(at(() => findRootDistanceTime(motion), 0.5)).toBe(0);
  });

  test("a yaw past half a turn unwraps, and a later start counts from the clip's start", () => {
    const quarter = (k: number) => [0, Math.sin((k * Math.PI) / 4), 0, Math.cos((k * Math.PI) / 4)];
    const buffer = writeClipBuffer([
      {
        target: 0,
        path: CLIP_TRACK_PATH.ROTATION,
        interpolation: CLIP_INTERPOLATION.LINEAR,
        // 0°, 90°, 180°, 270° about y from 1 s on
        times: Float32Array.of(1, 2, 3, 4),
        values: Float32Array.of(...quarter(0), ...quarter(1), ...quarter(2), ...quarter(3)),
      },
    ]);
    const motion = getClipRootMotion(buffer, rig);
    expect(motion.turn).toBeCloseTo((3 * Math.PI) / 2);
    expect(at(() => readRootYaw(motion), 1)).toBeCloseTo(Math.PI / 2);
  });
});
