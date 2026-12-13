import { ECSSystemStage, type ECSWorld } from 'aekasha';
import {
  getCharacterById,
  type CharacterObject,
  type DynamicCharacterState,
} from 'aekasha/character';
import { getPhysicsSubStepIndex } from 'aekasha/physics';

// animationShowcase's locomotion row (p385 Phases 1-3): the toolkit's `humanoidLocomotion` graph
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
// the drift's limit. Phase 3's part: a standing jump and jumps at a walk, a jog and the sprint's
// speed; a walk off a ledge (a block at the copy's outer side); drops from 1, 3 and 5.5 m standing
// and at a jog (lifted by a teleport: a dip, a hard landing or a roll, a tumble and its get-up);
// a slide down a ramp (a block beside the ledge, the body put on its face). Then again. The second
// copy runs it mirrored (left for right), so the two spread outward. A leg steers toward its end (what the body's speed-up, its corners and its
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

/** The characters' config (`animationShowcaseLocomotion*.character.json`): their capsule's height
 * and radius, m */
export const LOCOMOTION_HEIGHT = 1.8;
export const LOCOMOTION_RADIUS = 0.3;
/** How far over a surface a body is put, m */
const PLACE_CLEARANCE = 0.02;

/** The ledge at each copy's outer side (a block in the scene JSON; the mirrored copy's at -x), in
 * the copy's frame (left, forward, m): past the stars' corners, at the row's far side, where the
 * preset's view is wider */
export const LEDGE = { minLeft: 6.5, maxLeft: 9.5, minForward: -3, maxForward: 0, height: 1.5 };
/** The ramp beside it: its face from its top edge (`topLeft`, `height` m up) down toward the copy
 * at `angle` degrees (past the controller's 45° `maxWalkableAngle`: a slide), over `minForward` to
 * `maxForward`; a block `topWidth` m wide behind its top edge */
export const RAMP = {
  topLeft: 9.5,
  height: 3,
  angle: 48,
  minForward: 0.5,
  maxForward: 3.5,
  topWidth: 0.5,
};
const rampAngle = (RAMP.angle * Math.PI) / 180;
/** The ramp's horizontal run, m */
export const RAMP_RUN = RAMP.height / Math.tan(rampAngle);

/** Where a body touches the ramp's face `share` of the way down from its top: its centre (left,
 * forward, height) with its capsule's bottom sphere on the face */
const onRamp = (share: number): [number, number, number] => {
  const offset = LOCOMOTION_RADIUS + PLACE_CLEARANCE;
  return [
    RAMP.topLeft - share * RAMP_RUN - Math.sin(rampAngle) * offset,
    (RAMP.minForward + RAMP.maxForward) / 2,
    RAMP.height * (1 - share) +
      Math.cos(rampAngle) * offset +
      LOCOMOTION_HEIGHT / 2 -
      LOCOMOTION_RADIUS,
  ];
};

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
 * What a leg does at its first step: `jump` (the intent's, read in that step), `lift` (the body
 * moved up by that many m, keeping its velocity: a drop) or `place` (the body put at a point: left,
 * forward, its centre's height, m). `lieOn`: once the body has tumbled `LIE_STEPS`, it's turned
 * about its long axis to lie on its back or its front and its spin stopped (which a tumble leaves
 * it on is a toss-up: the capsule is round about its axis), so both get-ups play. The lift, the
 * place and the turn are physics writes at the step.
 */
type LegStart = {
  jump?: boolean;
  lift?: number;
  place?: [number, number, number];
  lieOn?: 'BACK' | 'FRONT';
};

/** The steps into a tumble its body is laid on its side (`lieOn`): 1.5 s, before its end (at
 * least 2.2 s), once a drop's bounces are over */
const LIE_STEPS = 90;

/**
 * A leg of the script: a wait standing, or a move to a point (from the copy's place, in the
 * camera facing's frame: left, forward, m) at a velocity (its direction the leg's line, its length
 * the speed, m/s), each with what it does at its start (`LegStart`). `label` names it for the
 * row's title. The body faces the camera unless the leg says otherwise: `face` (a wait's: degrees
 * left of the camera's facing), `turn` (a wait's: a held turn input, -1..1, positive left, written
 * every step) or `turnsToMove` (the body turns to its move, the controller's `turnToMoveDirection`
 * on; standing, it keeps the facing it has).
 */
export type LocomotionLeg = LegStart &
  (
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
      }
  );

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

/** A move from `from` to `to` at `speed` m/s (the velocity along the line between them) */
const moveLeg = (
  from: [number, number],
  to: [number, number],
  speed: number,
  label: string,
  start?: LegStart
): LocomotionLeg => {
  const dLeft = to[0] - from[0];
  const dForward = to[1] - from[1];
  const scale = speed / Math.sqrt(dLeft * dLeft + dForward * dForward);
  return { kind: 'MOVE', to, velocity: [dLeft * scale, dForward * scale], label, ...start };
};

/** The jumps' speeds, m/s: a walk's, a jog's and the sprint clip's */
export const JUMP_SPEEDS: [string, number][] = [
  ['walk', WALK_START_SPEED],
  ['jog', JOG_START_SPEED],
  ['sprint speed', SPRINT_SPEED],
];
/** A jump's run-up and how far on its leg goes, m: just past the landing (about 1.05 s of air),
 * where the next leg turns it back */
const JUMP_RUN_UP = 2;
const jumpReach = (speed: number) => 0.5 + speed * 1.05;
/** The jog's back speed, m/s (the jog ring's back point) */
const BACK_SPEED = -RING_VELOCITIES.jog.back[1];

/** The drops' heights, m (`lift`): a soft landing (the dip), a hard one (past the graph's 6.5 m/s:
 * `landHard` standing, `roll` moving) and a tumble (past the characters' 10 m/s), standing and at a
 * jog */
export const DROP_HEIGHTS = [1, 3, 5.5];
const TUMBLE_HEIGHT = DROP_HEIGHTS[2];
/** How long a standing drop's wait is, s: its fall, its landing or its tumble (about 2.3 s) and
 * get-up (1 s), and a moment standing */
const dropWait = (height: number) => (height > 4 ? 6.5 : 3);

/** Phase 3's legs: the jumps, the ledge, the drops and the slide */
const airLegs = (): LocomotionLeg[] => [
  { kind: 'WAIT', seconds: 2.5, jump: true, label: 'jump standing' },
  // Each jump forward from a run-up behind the copy's place, then back
  ...JUMP_SPEEDS.flatMap(([name, speed]): LocomotionLeg[] => [
    moveLeg([0, 0], [0, -JUMP_RUN_UP], BACK_SPEED, 'back'),
    { kind: 'WAIT', seconds: 1, label: 'standing' },
    moveLeg([0, -JUMP_RUN_UP], [0, 0], speed, `${name}: ${speed.toFixed(2)} m/s`),
    moveLeg([0, 0], [0, jumpReach(speed)], speed, `jump at ${name}: ${speed.toFixed(2)} m/s`, {
      jump: true,
    }),
    moveLeg([0, jumpReach(speed)], [0, 0], BACK_SPEED, 'back'),
    { kind: 'WAIT', seconds: 1.5, label: 'standing' },
  ]),
  // The ledge: put on it, then walking off it toward the copy's place, turned to the move
  {
    kind: 'WAIT',
    seconds: 1.5,
    place: [
      LEDGE.maxLeft - 1,
      (LEDGE.minForward + LEDGE.maxForward) / 2,
      LEDGE.height + LOCOMOTION_HEIGHT / 2 + PLACE_CLEARANCE,
    ],
    label: `on the ledge: ${LEDGE.height} m`,
  },
  {
    ...moveLeg(
      [LEDGE.maxLeft - 1, (LEDGE.minForward + LEDGE.maxForward) / 2],
      [LEDGE.minLeft - 2.5, (LEDGE.minForward + LEDGE.maxForward) / 2],
      WALK_START_SPEED,
      `walk off the ledge: ${WALK_START_SPEED.toFixed(2)} m/s`
    ),
    turnsToMove: true,
  },
  { kind: 'WAIT', seconds: 1.5, turnsToMove: true, label: 'walk stop' },
  moveLeg(
    [LEDGE.minLeft - 2.5, (LEDGE.minForward + LEDGE.maxForward) / 2],
    [0, 0],
    BACK_SPEED,
    'back'
  ),
  { kind: 'WAIT', seconds: 1.5, label: 'standing' },
  // The drops standing
  ...DROP_HEIGHTS.map(
    (height): LocomotionLeg => ({
      kind: 'WAIT',
      seconds: dropWait(height),
      lift: height,
      // The tumble on its back: LayToIdle
      ...(height === TUMBLE_HEIGHT && { lieOn: 'BACK' as const }),
      label: `dropped ${height} m`,
    })
  ),
  // And at a jog: lifted at the copy's place, landing ahead
  ...DROP_HEIGHTS.flatMap((height): LocomotionLeg[] => [
    moveLeg([0, 0], [0, -JUMP_RUN_UP], BACK_SPEED, 'back'),
    { kind: 'WAIT', seconds: 1, label: 'standing' },
    moveLeg([0, -JUMP_RUN_UP], [0, 0], JOG_START_SPEED, `jog: ${JOG_START_SPEED.toFixed(2)} m/s`),
    // The tumble on its front: GetUp_Front
    moveLeg([0, 0], [0, 7], JOG_START_SPEED, `dropped ${height} m at a jog`, {
      lift: height,
      ...(height === TUMBLE_HEIGHT && { lieOn: 'FRONT' as const }),
    }),
    { kind: 'WAIT', seconds: 1.5, label: 'stop' },
    moveLeg([0, 7], [0, 0], BACK_SPEED, 'back'),
    { kind: 'WAIT', seconds: 1.5, label: 'standing' },
  ]),
  // The slide: put on the ramp's face near its top, then back from its foot
  {
    kind: 'WAIT',
    seconds: 4,
    place: onRamp(0.1),
    label: `on the ramp: ${RAMP.angle}°, ${RAMP.height} m`,
  },
  moveLeg(
    [RAMP.topLeft - RAMP_RUN, (RAMP.minForward + RAMP.maxForward) / 2],
    [0, 0],
    BACK_SPEED,
    'back'
  ),
  { kind: 'WAIT', seconds: 1.5, label: 'standing' },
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
  // Phase 3: the air, the landings, the slide, the tumbles
  ...airLegs(),
];

/** The script mirrored, left for right (the labels too) */
export const mirrorLegs = (legs: LocomotionLeg[]): LocomotionLeg[] =>
  legs.map((leg) => {
    const label = leg.label.replace(/left|right/, (side) => (side === 'left' ? 'right' : 'left'));
    const place: LegStart = leg.place ? { place: [-leg.place[0], leg.place[1], leg.place[2]] } : {};
    if (leg.kind === 'WAIT') {
      return {
        ...leg,
        label,
        ...place,
        ...(leg.face !== undefined && { face: -leg.face }),
        ...(leg.turn !== undefined && { turn: -leg.turn }),
      };
    }
    return {
      ...leg,
      ...place,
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
  /** Whether its leg's start (`LegStart`) is done */
  hasStarted: boolean;
  /** The side a leg's tumble is to be laid on (`lieOn`), until it is, and its steps so far */
  lieOn: 'BACK' | 'FRONT' | null;
  tumbleSteps: number;
};

const pose = new Float64Array(7);
/** The body's long axis (its up) and its forward, in the world, and where its forward is to point */
const axis = new Float64Array(3);
const forward = new Float64Array(3);
const wanted = new Float64Array(3);

/** `v` turned by the quaternion in `pose` (x, y, z, w at 3-6), into `out` */
const rotateByPose = (vx: number, vy: number, vz: number, out: Float64Array) => {
  const [qx, qy, qz, qw] = [pose[3], pose[4], pose[5], pose[6]];
  // v + 2w (q × v) + 2 q × (q × v)
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out[0] = vx + qw * tx + (qy * tz - qz * ty);
  out[1] = vy + qw * ty + (qz * tx - qx * tz);
  out[2] = vz + qw * tz + (qx * ty - qy * tx);
};

/** Turns a lying body about its long axis so its forward (+x) points up (`BACK`) or down, and
 * stops its spin */
const layBody = (world: ECSWorld, entityId: number, side: 'BACK' | 'FRONT') => {
  const body = world.getRigidBody(entityId);
  if (!body) return;
  body.readPoseInto(pose);
  rotateByPose(0, 1, 0, axis);
  rotateByPose(1, 0, 0, forward);
  // The world's up less its part along the axis, flipped for the front
  const sign = side === 'BACK' ? 1 : -1;
  wanted[0] = -axis[1] * axis[0] * sign;
  wanted[1] = (1 - axis[1] * axis[1]) * sign;
  wanted[2] = -axis[1] * axis[2] * sign;
  const length = Math.sqrt(wanted[0] ** 2 + wanted[1] ** 2 + wanted[2] ** 2);
  // Standing up (the axis vertical): no side to lie on
  if (length < 1e-3) return;
  // The turn about the axis from the forward to the wanted (both across it)
  const cx = forward[1] * wanted[2] - forward[2] * wanted[1];
  const cy = forward[2] * wanted[0] - forward[0] * wanted[2];
  const cz = forward[0] * wanted[1] - forward[1] * wanted[0];
  const angle = Math.atan2(
    (cx * axis[0] + cy * axis[1] + cz * axis[2]) / length,
    (forward[0] * wanted[0] + forward[1] * wanted[1] + forward[2] * wanted[2]) / length
  );
  const s = Math.sin(angle / 2);
  const [ax, ay, az, aw] = [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
  const [qx, qy, qz, qw] = [pose[3], pose[4], pose[5], pose[6]];
  body.setRotation(
    {
      x: aw * qx + ax * qw + ay * qz - az * qy,
      y: aw * qy - ax * qz + ay * qw + az * qx,
      z: aw * qz + ax * qy - ay * qx + az * qw,
      w: aw * qw - ax * qx - ay * qy - az * qz,
    },
    true
  );
  body.setAngvel({ x: 0, y: 0, z: 0 }, true);
};

/** Counts a tumble's steps while a leg's `lieOn` waits, and lays the body at `LIE_STEPS` */
const updateLie = (world: ECSWorld, state: RunnerState, character: CharacterObject) => {
  if (!state.lieOn) return;
  const locomotionState = (character.controller?.state as Readonly<DynamicCharacterState>)
    .locomotionState;
  if (locomotionState !== 'TUMBLE') {
    // A tumble over before it was laid: nothing to wait for
    if (state.tumbleSteps > 0) state.lieOn = null;
    return;
  }
  if (++state.tumbleSteps < LIE_STEPS) return;
  layBody(world, character.entityId, state.lieOn);
  state.lieOn = null;
};

/** Moves to the next leg (round to the first after the last) from `step` */
const nextLeg = (state: RunnerState, step: number) => {
  state.leg = (state.leg + 1) % state.legs.length;
  state.legStart = step;
  state.hasStarted = false;
};

/** The leg's start, at its first step: the jump into the intent, the lift and the place into the
 * body (`position` the last tick's) */
const startLeg = (
  world: ECSWorld,
  state: RunnerState,
  character: CharacterObject,
  position: Readonly<{ x: number; y: number; z: number }>
) => {
  state.hasStarted = true;
  const { jump, lift, place, lieOn } = state.legs[state.leg];
  if (jump) character.intent.jump = true;
  if (lieOn) {
    state.lieOn = lieOn;
    state.tumbleSteps = 0;
  }
  if (lift === undefined && !place) return;
  const body = world.getRigidBody(character.entityId);
  if (lift !== undefined) {
    body?.setTranslation({ x: position.x, y: position.y + lift, z: position.z }, true);
  } else if (place) {
    const { x, z } = state.runner;
    body?.setTranslation({ x: x + place[0], y: place[2], z: z + place[1] }, true);
  }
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
const driveRunner = (world: ECSWorld, state: RunnerState, step: number) => {
  const character = getCharacterById(state.runner.characterId);
  const position = (character?.controller?.state as Readonly<DynamicCharacterState> | undefined)
    ?.position;
  if (!character || !position) return;
  if (state.legStart < 0) state.legStart = step;
  updateLie(world, state, character);
  const { intent } = character;
  // A step's legs: a wait or a move that ends here hands the step to the next one
  for (let tries = 0; tries < state.legs.length; tries++) {
    const leg = state.legs[state.leg];
    if (!state.hasStarted) startLeg(world, state, character, position);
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
    hasStarted: false,
    lieOn: null,
    tumbleSteps: 0,
  }));
  world.addSystem(ECSSystemStage.APP_PHYSICS_STEP, SYSTEM_ID, () => {
    const step = getPhysicsSubStepIndex();
    for (const state of states) driveRunner(world, state, step);
  });
  return {
    stop: () => world.removeSystem(SYSTEM_ID),
    getLegLabel: (index: number) => {
      const state = states[index];
      return state ? state.legs[state.leg].label : '';
    },
  };
};
