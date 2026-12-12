import { ECSSystemStage, type ECSWorld } from 'aekasha';
import {
  getCharacterById,
  type CharacterObject,
  type DynamicCharacterState,
} from 'aekasha/character';
import { getPhysicsSubStepIndex } from 'aekasha/physics';

// animationShowcase's locomotion row (p385 Phases 1-2): the toolkit's `humanoidLocomotion` graph
// on JSON characters run by a script on the step clock, so their graphs' Facts are their bodies'.
// Phase 1's part faces the camera throughout (the facing held: every move a strafe of some angle)
// and runs the eight directions as a star, a leg each at 135° from the last (so each direction
// once, the path closing at its place), at the walk ring's and the jog ring's speeds (the toolkit
// graph's `move` points: its clips' root velocities, where the blend lands on a clip) and at the
// sprint's speed in every direction (past the blend space's edge but forward); then a dash forward
// past the sprint and back, and a step forward and back under the walk. Phase 2's part: the starts
// from standing at a walk and a jog, each angle once (the body turned in place first to the
// start's angle from +z, so every start runs toward the far end and a turn clip plays before it;
// the body then turning to its move, `turnToMoveDirection`), each ending in a stop and a strafe
// back; a pivot each side; a 45° turn in place (under the turns' threshold) and a held turn past
// the drift's limit. Then again. The second copy runs it mirrored (left for right), so the two
// spread outward. A leg steers toward its end (what the body's speed-up, its corners and its
// stops' slides take off the path doesn't add up over the loops), and ends there. A simulation
// file (eslint.config.js' SIMULATION_FILES): time is the step index, the position the
// controller's state of the last tick.

const SYSTEM_ID = 'animationShowcase:locomotion';
/** The characters' config (`animationShowcaseLocomotion*.character.json`) top speed, m/s: the
 * dash's */
export const LOCOMOTION_MAX_VELOCITY = 12;
/** The facing: +z, the camera's way (the scene JSON's characters' rotation), so a move's left is
 * +x and its forward +z */
const FACE_YAW = -Math.PI / 2;
/** The fixed step's length, s (AppConfig.physics.timestep's default) */
const STEP_SECONDS = 1 / 60;
/** How far ahead a leg's steering aims along its line, at least, m: a body off the line turns
 * back toward it by at most atan(offset / this) */
const STEER_AHEAD = 1.5;

/** A direction of the star, in the facing's frame (unit: left, forward), and its name */
type StarDirection = { name: string; left: number; forward: number };

/** The star's order: a leg at 135° (positive left) from the one before */
const STAR_DIRECTIONS: StarDirection[] = [
  'forward',
  'back-left',
  'right',
  'forward-left',
  'back',
  'forward-right',
  'left',
  'back-right',
].map((name, k) => {
  const angle = (k * 3 * Math.PI) / 4;
  return { name, left: Math.sin(angle), forward: Math.cos(angle) };
});

/** The walk and jog rings' velocities by direction (left, forward), m/s: the toolkit graph's
 * `move` points (its clips' root velocities; the test checks them against the JSON) */
export const RING_VELOCITIES: Record<'walk' | 'jog', Record<string, [number, number]>> = {
  walk: {
    forward: [0, 1.012],
    back: [0, -1.05],
    left: [0.675, 0],
    right: [-0.6, 0],
    'forward-left': [0.75, 0.75],
    'forward-right': [-0.75, 0.75],
    'back-left': [0.975, -0.975],
    'back-right': [-0.975, -0.975],
  },
  jog: {
    forward: [0, 5.357],
    back: [0, -3.214],
    left: [3.214, 0],
    right: [-3.214, 0],
    'forward-left': [4.286, 4.286],
    'forward-right': [-4.286, 4.286],
    'back-left': [3.214, -3.214],
    'back-right': [-3.214, -3.214],
  },
};
/** The sprint clip's root speed, m/s (the blend space's one sprint point, forward) */
const SPRINT_SPEED = 8.25;
/** Under the walk ring, m/s */
const CREEP_SPEED = 0.5;

/** The walk starts' speed, m/s: under the graph's 2.5 m/s line between a walk and a jog start */
export const WALK_START_SPEED = 1.4;
/** The jog starts' speed, m/s */
export const JOG_START_SPEED = 4;
/** The pivots' speed, m/s: over the graph's 2.5 m/s, the least a pivot plays at */
export const PIVOT_SPEED = 4.5;

/**
 * A leg of the script: a wait standing, or a move to a point (from the copy's place, in the
 * camera facing's frame: left, forward, m) at a velocity (its direction the leg's line, its length
 * the speed, m/s). `label` names it for the row's title. The body faces the camera unless the leg
 * says otherwise: `face` (a wait's: degrees left of the camera's facing), `turn` (a wait's: a held
 * turn input, -1..1, positive left, written every step) or `turnsToMove` (the body turns to its
 * move, the controller's `turnToMoveDirection` on; standing, it keeps the facing it has).
 */
export type LocomotionLeg =
  | {
      kind: 'WAIT';
      seconds: number;
      label: string;
      face?: number;
      turn?: number;
      turnsToMove?: boolean;
    }
  | {
      kind: 'MOVE';
      to: [number, number];
      velocity: [number, number];
      label: string;
      turnsToMove?: boolean;
    };

/** A star's legs from the point `from`: each direction's velocity, each leg `side` m long */
const starLegs = (
  from: [number, number],
  side: number,
  tier: string,
  getVelocity: (direction: StarDirection) => [number, number]
): LocomotionLeg[] => {
  const at: [number, number] = [...from];
  return STAR_DIRECTIONS.map((direction) => {
    at[0] += direction.left * side;
    at[1] += direction.forward * side;
    const velocity = getVelocity(direction);
    const speed = Math.sqrt(velocity[0] ** 2 + velocity[1] ** 2);
    return {
      kind: 'MOVE',
      to: [at[0], at[1]],
      velocity,
      label: `${tier}, ${direction.name}: ${speed.toFixed(2)} m/s`,
    };
  });
};

/** The starts by their angle from the facing (degrees, positive left) and their label's name */
export const START_ANGLES: { name: string; angle: number }[] = [
  { name: 'forward', angle: 0 },
  { name: '90° left', angle: 90 },
  { name: '90° right', angle: -90 },
  // Past the graph's 135° but not 180°, where the side would be a toss-up
  { name: '180° left', angle: 170 },
  { name: '180° right', angle: -170 },
];

/**
 * A gait's starts from standing at the copy's place: for each, the body turned in place to the
 * start's angle from +z (a turn clip past the graph's 60°), then a move to `length` m ahead along
 * +z at `speed` with the body turning to it (the start, its loop, its stop at the end), a wait,
 * and a strafe back facing the camera at `backSpeed`, then `settle` s standing: the strafe's stop
 * must have ended before the next turn, since a stop follows the body's turn (yaw `BODY`) and
 * only what's left of it reaches the idle's drift.
 */
const startLegs = (
  tier: string,
  speed: number,
  length: number,
  backSpeed: number,
  settle: number
): LocomotionLeg[] =>
  START_ANGLES.flatMap(({ name, angle }) => [
    { kind: 'WAIT', seconds: 2.5, face: -angle, label: `${tier} start, ${name}: turned` },
    {
      kind: 'MOVE',
      to: [0, length],
      velocity: [0, speed],
      turnsToMove: true,
      label: `${tier} start, ${name}: ${speed.toFixed(2)} m/s`,
    },
    { kind: 'WAIT', seconds: 1.5, turnsToMove: true, label: `${tier} stop` },
    {
      kind: 'MOVE',
      to: [0, 0],
      velocity: [0, -backSpeed],
      label: `back: ${backSpeed.toFixed(2)} m/s`,
    },
    { kind: 'WAIT', seconds: settle, label: 'standing' },
  ]);

/** The pivots' leg length, m */
const PIVOT_LENGTH = 6;
/** A pivot's reversal: 170° from the move before (positive left; past the graph's 135°, its side
 * clear) */
const PIVOT_ANGLE = 170;
const pivotTurn = (PIVOT_ANGLE * Math.PI) / 180;
/** The pivot left's leg: from straight ahead (+z) turned 170° left */
const pivotLeftEnd: [number, number] = [
  PIVOT_LENGTH * Math.sin(pivotTurn),
  PIVOT_LENGTH + PIVOT_LENGTH * Math.cos(pivotTurn),
];

/** The script, once round (then from its start again), for an unmirrored copy */
export const LOCOMOTION_LEGS: LocomotionLeg[] = [
  // Standing at the scene runner's probe (120 steps)
  { kind: 'WAIT', seconds: 3, label: 'standing' },
  ...starLegs([0, 0], 1.5, 'walk', ({ name }) => RING_VELOCITIES.walk[name]),
  { kind: 'WAIT', seconds: 1.5, label: 'standing' },
  ...starLegs([0, 0], 5, 'jog', ({ name }) => RING_VELOCITIES.jog[name]),
  { kind: 'WAIT', seconds: 1.5, label: 'standing' },
  ...starLegs([0, 0], 7, 'sprint speed', ({ left, forward }) => [
    left * SPRINT_SPEED,
    forward * SPRINT_SPEED,
  ]),
  { kind: 'WAIT', seconds: 1.5, label: 'standing' },
  {
    kind: 'MOVE',
    to: [0, 8],
    velocity: [0, LOCOMOTION_MAX_VELOCITY],
    label: `past the sprint, forward: ${LOCOMOTION_MAX_VELOCITY.toFixed(2)} m/s`,
  },
  {
    kind: 'MOVE',
    to: [0, 0],
    velocity: RING_VELOCITIES.jog.back,
    label: `jog, back: ${(-RING_VELOCITIES.jog.back[1]).toFixed(2)} m/s`,
  },
  { kind: 'WAIT', seconds: 1.5, label: 'standing' },
  {
    kind: 'MOVE',
    to: [0, 0.75],
    velocity: [0, CREEP_SPEED],
    label: `under the walk, forward: ${CREEP_SPEED.toFixed(2)} m/s`,
  },
  {
    kind: 'MOVE',
    to: [0, 0],
    velocity: [0, -CREEP_SPEED],
    label: `under the walk, back: ${CREEP_SPEED.toFixed(2)} m/s`,
  },
  { kind: 'WAIT', seconds: 1.5, label: 'standing' },
  // Phase 2: the starts, each ending in a stop (the walk's under 2.5 m/s, the jog's over it)
  ...startLegs('walk', WALK_START_SPEED, 3, RING_VELOCITIES.walk.back[1] * -1, 1),
  // The jog's strafe back ends in a jog stop (up to 3 s)
  ...startLegs('jog', JOG_START_SPEED, 7, RING_VELOCITIES.jog.back[1] * -1, 3),
  // The pivots: a jog ahead, reversed 170° left, then 170° right (each a pivot at its speed), a stop
  {
    kind: 'MOVE',
    to: [0, PIVOT_LENGTH],
    velocity: [0, PIVOT_SPEED],
    turnsToMove: true,
    label: `jog ahead: ${PIVOT_SPEED.toFixed(2)} m/s`,
  },
  {
    kind: 'MOVE',
    to: pivotLeftEnd,
    velocity: [PIVOT_SPEED * Math.sin(pivotTurn), PIVOT_SPEED * Math.cos(pivotTurn)],
    turnsToMove: true,
    label: `pivot left: ${PIVOT_SPEED.toFixed(2)} m/s`,
  },
  {
    kind: 'MOVE',
    to: [pivotLeftEnd[0], pivotLeftEnd[1] + PIVOT_LENGTH],
    velocity: [0, PIVOT_SPEED],
    turnsToMove: true,
    label: `pivot right: ${PIVOT_SPEED.toFixed(2)} m/s`,
  },
  { kind: 'WAIT', seconds: 1.5, turnsToMove: true, label: 'jog stop' },
  {
    kind: 'MOVE',
    to: [0, 0],
    velocity: RING_VELOCITIES.jog.back,
    label: `back: ${(-RING_VELOCITIES.jog.back[1]).toFixed(2)} m/s`,
  },
  // The turns in place: 45° (under the graph's 60°: the visual holds its yaw) and back, then a
  // turn held 1.5 s (about 430° at the controller's 5 rad/s: past the drift's limit), and back to
  // the camera's facing (the shortest way)
  { kind: 'WAIT', seconds: 2, face: 45, label: 'turned 45° left' },
  { kind: 'WAIT', seconds: 2, label: 'turned back' },
  { kind: 'WAIT', seconds: 1.5, turn: 1, label: 'turn held left' },
  { kind: 'WAIT', seconds: 3, label: 'turned back' },
];

/** The script mirrored, left for right (the labels too) */
export const mirrorLegs = (legs: LocomotionLeg[]): LocomotionLeg[] =>
  legs.map((leg) => {
    const label = leg.label.replace(/left|right/, (side) => (side === 'left' ? 'right' : 'left'));
    if (leg.kind === 'WAIT') {
      return {
        ...leg,
        label,
        ...(leg.face !== undefined && { face: -leg.face }),
        ...(leg.turn !== undefined && { turn: -leg.turn }),
      };
    }
    return {
      ...leg,
      to: [-leg.to[0], leg.to[1]],
      velocity: [-leg.velocity[0], leg.velocity[1]],
      label,
    };
  });

/** A character the script runs: its id and its place (the legs' origin, world x and z) */
export type LocomotionRunner = { characterId: string; x: number; z: number; isMirrored: boolean };

/** What a runner's system keeps: its legs and where it is in them */
type RunnerState = {
  runner: LocomotionRunner;
  legs: LocomotionLeg[];
  leg: number;
  /** The step its leg started at (-1: not yet) */
  legStart: number;
};

/** Moves to the next leg (round to the first after the last) from `step` */
const nextLeg = (state: RunnerState, step: number) => {
  state.leg = (state.leg + 1) % state.legs.length;
  state.legStart = step;
};

/** The leg's facing: the intent's `faceYaw` and `turn`, and the controller's
 * `turnToMoveDirection` (written only when it changes: the tick reads it live) */
const faceLeg = (character: CharacterObject, leg: LocomotionLeg) => {
  const { intent } = character;
  const turnsToMove = leg.turnsToMove === true;
  if (turnsToMove) intent.faceYaw = null;
  else intent.faceYaw = FACE_YAW + (leg.kind === 'WAIT' ? ((leg.face ?? 0) * Math.PI) / 180 : 0);
  if (leg.kind === 'WAIT' && leg.turn) intent.turn += leg.turn;
  const config = character.controller?.config;
  if (config && config.values.turnToMoveDirection !== turnsToMove) {
    config.values.turnToMoveDirection = turnsToMove;
    config.onChange('turnToMoveDirection');
  }
};

/** The leg's move this step, written into the intent (none at its end: the next leg's then) */
const driveRunner = (state: RunnerState, step: number) => {
  const character = getCharacterById(state.runner.characterId);
  const position = (character?.controller?.state as Readonly<DynamicCharacterState> | undefined)
    ?.position;
  if (!character || !position) return;
  if (state.legStart < 0) state.legStart = step;
  const { intent } = character;
  // A step's legs: a wait or a move that ends here hands the step to the next one
  for (let tries = 0; tries < state.legs.length; tries++) {
    const leg = state.legs[state.leg];
    if (leg.kind === 'WAIT') {
      if ((step - state.legStart) * STEP_SECONDS < leg.seconds) {
        faceLeg(character, leg);
        return;
      }
      nextLeg(state, step);
      continue;
    }
    const [vLeft, vForward] = leg.velocity;
    const speed = Math.sqrt(vLeft * vLeft + vForward * vForward);
    // The facing's frame is the world's: left +x, forward +z
    const toX = state.runner.x + leg.to[0] - position.x;
    const toZ = state.runner.z + leg.to[1] - position.z;
    const lineX = vLeft / speed;
    const lineZ = vForward / speed;
    const along = toX * lineX + toZ * lineZ;
    if (along <= speed * STEP_SECONDS) {
      nextLeg(state, step);
      continue;
    }
    // Along the line toward its end, turned back toward the line by the body's offset from it
    const ahead = Math.max(along, STEER_AHEAD);
    const steerX = lineX * ahead + (toX - along * lineX);
    const steerZ = lineZ * ahead + (toZ - along * lineZ);
    const scale = speed / LOCOMOTION_MAX_VELOCITY / Math.sqrt(steerX * steerX + steerZ * steerZ);
    faceLeg(character, leg);
    intent.moveX += steerX * scale;
    intent.moveZ += steerZ * scale;
    return;
  }
};

/**
 * Starts the script for `runners` in `world`'s steps (an `APP_PHYSICS_STEP` system, before the
 * characters' controllers), each from its first step with a controller.
 * @returns its stop, and each runner's leg's label (by index) for the row's title
 */
export const startLocomotionScript = (world: ECSWorld, runners: LocomotionRunner[]) => {
  const states: RunnerState[] = runners.map((runner) => ({
    runner,
    legs: runner.isMirrored ? mirrorLegs(LOCOMOTION_LEGS) : LOCOMOTION_LEGS,
    leg: 0,
    legStart: -1,
  }));
  world.addSystem(ECSSystemStage.APP_PHYSICS_STEP, SYSTEM_ID, () => {
    const step = getPhysicsSubStepIndex();
    for (const state of states) driveRunner(state, step);
  });
  return {
    stop: () => world.removeSystem(SYSTEM_ID),
    getLegLabel: (index: number) => {
      const state = states[index];
      return state ? state.legs[state.leg].label : '';
    },
  };
};
