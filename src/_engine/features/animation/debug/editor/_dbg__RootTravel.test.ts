import { describe, expect, test } from 'vitest';
import type { ClipRootMotion } from '../../RootMotion';
import {
  composePlaces,
  createRootTravel,
  getRootMotionCurves,
  type GroundPlace,
  hasRootMotion,
  invertPlace,
  movePoint,
  readCurveAt,
} from './_dbg__RootTravel';

const f32 = (values: number[]) => Float32Array.from(values);

/** A clip of 1 s: forward (+z) 1 m while turning a quarter left, or as given */
const makeMotion = (opts: { x?: number[]; z?: number[]; yaws?: number[] } = {}) => {
  const z = opts.z ?? [0, 0.5, 1];
  const x = opts.x ?? z.map(() => 0);
  const yaws = opts.yaws ?? [0, Math.PI / 4, Math.PI / 2];
  const times = f32(z.map((_, k) => k / (z.length - 1)));
  const distances = new Float32Array(z.length);
  for (let k = 1; k < z.length; k++) {
    distances[k] = distances[k - 1] + Math.hypot(x[k] - x[k - 1], z[k] - z[k - 1]);
  }
  return {
    distance: distances[z.length - 1],
    speed: distances[z.length - 1],
    turn: yaws[yaws.length - 1],
    directionX: 0,
    directionZ: 1,
    travelEndTime: 1,
    turnTime: 1,
    turnDistance: 1,
    times,
    distances,
    offsetsX: f32(x),
    offsetsZ: f32(z),
    yawTimes: f32(yaws.map((_, k) => k / (yaws.length - 1))),
    yaws: f32(yaws),
  } satisfies ClipRootMotion;
};

const range = { start: 0, end: 1 };
const place = (): GroundPlace => ({ x: 0, z: 0, yaw: 0 });
const round = ({ x, z, yaw }: GroundPlace) => ({
  x: Math.round(x * 1e4) / 1e4 + 0,
  z: Math.round(z * 1e4) / 1e4 + 0,
  yaw: Math.round(yaw * 1e4) / 1e4 + 0,
});

describe('places', () => {
  test('a turn left takes +z toward +x, and an inverse undoes a place', () => {
    const quarter = { x: 1, z: 2, yaw: Math.PI / 2 };
    expect(movePoint(quarter, 0, 1, [0, 0]).map((n) => Math.round(n * 1e6) / 1e6)).toEqual([2, 2]);
    const back = composePlaces(quarter, invertPlace(quarter, place()), place());
    expect(round(back)).toEqual({ x: 0, z: 0, yaw: 0 });
  });
});

describe('createRootTravel', () => {
  test('moves the root by the offset, and each loop goes on from the last one’s end', () => {
    const travel = createRootTravel();
    travel.setMotion(makeMotion());
    expect(round(travel.placeRoot(0.5, place()))).toEqual({ x: 0, z: 0.5, yaw: 0 });
    travel.addLoops(1, range);
    expect(travel.getLoop()).toBe(1);
    // Facing +x after a quarter turn left: half a metre on is along +x
    expect(round(travel.placeRoot(0.5, place()))).toEqual({ x: 0.5, z: 1, yaw: 1.5708 });
    travel.addLoops(-1, range);
    expect(round(travel.placeRoot(0.5, place()))).toEqual({ x: 0, z: 0.5, yaw: 0 });
    travel.addLoops(4, range);
    // Four quarter turns: round a square back to the start, facing ahead again
    expect(round(travel.placeRoot(0, place()))).toEqual({ x: 0, z: 0, yaw: 6.2832 });
    travel.reset();
    expect(travel.getLoop()).toBe(0);
    expect(round(travel.placeRoot(1, place()))).toEqual({ x: 0, z: 1, yaw: 0 });
  });

  test('the root bone’s frame goes on across a loop of a part of the clip, turned about its pivot', () => {
    const travel = createRootTravel();
    const motion = makeMotion({ x: [0, 0.3, 0.2], z: [0, 0.4, 1.1], yaws: [0, 0.6, -0.4] });
    const pivot = { x: 0.2, z: -0.3 };
    travel.setMotion(motion, pivot);
    const part = { start: 0.25, end: 0.8 };
    /** The bone's ground frame in the world: the root's place, then its rest pivot and yaw */
    const boneFrame = (time: number) => {
      const root = travel.placeRoot(time, place());
      const local = {
        x: pivot.x,
        z: pivot.z,
        yaw: readCurveAt(motion.yawTimes, motion.yaws, time),
      };
      return round(composePlaces(root, local, place()));
    };
    for (let i = 0; i < 3; i++) {
      const end = boneFrame(part.end);
      travel.addLoops(1, part);
      expect(boneFrame(part.start)).toEqual(end);
    }
    const start = boneFrame(part.start);
    travel.addLoops(-1, part);
    expect(boneFrame(part.end)).toEqual(start);
  });

  test('a loop’s place and the path’s points, as far as it travelled', () => {
    const travel = createRootTravel();
    travel.setMotion(makeMotion({ yaws: [0, 0, 0] }), { x: 1, z: 0 });
    travel.addLoops(3, range);
    travel.addLoops(-1, range);
    expect(travel.getPathLoops()).toEqual({ first: 0, last: 3 });
    expect(round(travel.getLoopPlace(0, range, place()))).toEqual({ x: 0, z: 0, yaw: 0 });
    expect(round(travel.getLoopPlace(3, range, place()))).toEqual({ x: 0, z: 3, yaw: 0 });
    const at = travel.getLoopPlace(1, range, place());
    expect(travel.readPathPoint(at, 0.5, [0, 0])).toEqual([1, 1.5]);
  });

  test('without a clip the root stays at the origin', () => {
    const travel = createRootTravel();
    travel.addLoops(2, range);
    expect(travel.getLoop()).toBe(0);
    expect(round(travel.placeRoot(0.5, place()))).toEqual({ x: 0, z: 0, yaw: 0 });
  });
});

describe('curves', () => {
  test('the speed and the turn at each key, and a value between keys', () => {
    const motion = makeMotion();
    expect(hasRootMotion(motion)).toBe(true);
    const curves = getRootMotionCurves(motion);
    expect(Array.from(curves.speeds)).toEqual([1, 1, 1]);
    expect(Array.from(curves.turns).map(Math.round)).toEqual([90, 90, 90]);
    expect(curves.maxSpeed).toBe(1);
    expect(readCurveAt(motion.times, motion.offsetsZ, 0.75)).toBeCloseTo(0.75);
    expect(readCurveAt(motion.times, motion.offsetsZ, 9)).toBe(1);
    const still = makeMotion({ z: [0, 0], yaws: [0, 0] });
    expect(hasRootMotion(still)).toBe(false);
    // A float's noise stands still
    expect(hasRootMotion(makeMotion({ z: [0, 1e-6], yaws: [0, 1e-6] }))).toBe(false);
  });
});
