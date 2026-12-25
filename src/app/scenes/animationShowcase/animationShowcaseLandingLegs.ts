import {
  DROP_HEIGHTS,
  JOG_START_SPEED,
  RING_VELOCITIES,
  type LocomotionLeg,
} from './animationShowcaseLocomotionLegs';

// animationShowcase's landings row (p389 Phase 1 section 3), on the front stage: the locomotion
// script's drops side by side, each copy its own, landing together. Six JSON characters on the
// toolkit's `humanoidLocomotion` graph (the locomotion row's character asset), the first three
// dropped standing from 1, 3 and 5.5 m (the dip, the hard landing, the tumble and its get-up from
// the back), the last three at a jog from the same heights (the dip under the move, the roll, the
// tumble and its get-up from the front): lifted by a teleport each at the round's time that lands
// it at `LANDING_CONTACT` s (its fall, `getFallSeconds`, before), so every round the six touch
// down together, just before the scene runner's probe (2 s) in the first. The jogs run up from
// behind their places from the round's start. Run by `animationShowcaseLocomotion.ts`' script with
// the locomotion row's legs (its `until` waits keep every round `LANDING_ROUND` s long). Pure data;
// on the simulation lint with its runner.

/** A copy of the row: its label, its drop's height (m) and whether it's dropped at a jog */
export type LandingCopy = { label: string; height: number; isMoving: boolean };

/** The row's copies, left to right */
export const LANDING_COPIES: readonly LandingCopy[] = [
  ...DROP_HEIGHTS.map((height) => ({ label: `${height} m standing`, height, isMoving: false })),
  ...DROP_HEIGHTS.map((height) => ({ label: `${height} m at a jog`, height, isMoving: true })),
];

/** The row's JSON characters (the scene JSON's `characters`, on the locomotion row's asset), by
 * copy */
export const LANDING_ROW_CHARACTERS = LANDING_COPIES.map(
  (_copy, i) => `animationShowcaseLanding${i}`
);

/** When every copy touches down, s into the round: the scene runner's probe (120 steps, 2 s) sees
 * the first round's landings 0.15 s in */
export const LANDING_CONTACT = 1.85;
/** A round, s: the standing tumble's get-up and the jogs' run out and back with time to spare */
export const LANDING_ROUND = 12;
/** How far behind its place a jog's run-up starts, m (its scene JSON position), and how far ahead
 * its move goes, past its landing */
export const LANDING_RUN_UP = 6;
export const LANDING_RUN_OUT = 7;
/** The physics' gravity, m/s² (`AppConfig.physics.gravity`'s y) */
const GRAVITY = 9.81;
/** The drop that tumbles: past the characters' 10 m/s (`tumblingGroundSpeedThreshold`) */
const TUMBLE_HEIGHT = DROP_HEIGHTS[2];
/** A jog's back speed, m/s (the jog ring's back point) */
const BACK_SPEED = -RING_VELOCITIES.jog.back[1];

/** A drop's fall from `height` m at rest, s */
export const getFallSeconds = (height: number) => Math.sqrt((2 * height) / GRAVITY);

/** When a copy's lift is, s into the round */
export const getLiftSeconds = (copy: LandingCopy) => LANDING_CONTACT - getFallSeconds(copy.height);

/**
 * A copy's legs, in its frame (left +x, forward +z toward the camera, from its place): standing,
 * a wait until its lift, then the drop's wait to the round's end (its tumble laid on its back); at
 * a jog, the run-up from `LANDING_RUN_UP` behind to `LANDING_RUN_OUT` ahead with the lift timed in
 * it (its tumble laid on its front), a stop, the jog back facing the camera and a wait to the
 * round's end.
 */
export const getLandingLegs = (copy: LandingCopy): LocomotionLeg[] => {
  const lift = getLiftSeconds(copy);
  const lieOn = copy.height === TUMBLE_HEIGHT;
  if (!copy.isMoving) {
    return [
      { kind: 'WAIT', until: lift, label: 'standing' },
      {
        kind: 'WAIT',
        until: LANDING_ROUND,
        lift: copy.height,
        ...(lieOn && { lieOn: 'BACK' as const }),
        label: `dropped ${copy.height} m`,
      },
    ];
  }
  return [
    {
      kind: 'MOVE',
      to: [0, LANDING_RUN_OUT],
      velocity: [0, JOG_START_SPEED],
      lift: copy.height,
      startAt: lift,
      ...(lieOn && { lieOn: 'FRONT' as const }),
      label: `dropped ${copy.height} m at a jog`,
    },
    { kind: 'WAIT', seconds: 1.5, label: 'stop' },
    {
      kind: 'MOVE',
      to: [0, -LANDING_RUN_UP],
      velocity: [0, -BACK_SPEED],
      label: 'back',
    },
    { kind: 'WAIT', until: LANDING_ROUND, label: 'standing' },
  ];
};
