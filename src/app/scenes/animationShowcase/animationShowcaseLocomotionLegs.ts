// animationShowcase's locomotion row's script (p385 Phases 1-4), which
// `animationShowcaseLocomotion.ts` runs on the step clock: legs in the camera facing's frame from
// each copy's place. Phase 1's part faces the camera throughout (the facing held: every move a
// strafe of some angle) and runs the eight directions as a star, a leg each at 135° from the last
// (so each direction once, the path closing at its place), at the walk ring's and the jog ring's
// speeds (the toolkit graph's `move` points: its clips' root velocities, where the blend lands on
// a clip) and at the sprint's speed in every direction (past the blend space's edge but forward);
// then a dash forward past the sprint and back, and a step forward and back under the walk. Phase
// 2's part: the starts from standing at a walk and a jog, each angle once (the body turned in
// place first to the start's angle from +z, so every start runs toward the far end and a turn
// clip plays before it; the body then turning to its move, `turnToMoveDirection`), each ending in
// a stop and a strafe back; a pivot each side; a 45° turn in place (under the turns' threshold)
// and a held turn past the drift's limit. Phase 3's part: a standing jump and jumps at a walk, a
// jog and the sprint's speed; a walk off a ledge (a block at the copy's outer side); drops from 1,
// 3 and 5.5 m standing and at a jog (lifted by a teleport: a dip, a hard landing or a roll, a
// tumble and its get-up); a slide down a ramp (a block beside the ledge, the body put on its
// face). Phase 4's part: crouching down and up standing, the crouched turns, the crouch ring's
// star, crouching and standing up while walking; a walk and a run over a hill (a 25° slope one
// way, steps without a ramp the other) and a crouch under a low roof whose stand-up is blocked
// until the body is out, both blocks behind the row. p404 Phase 4's: a strafe to the ledge's side
// face, a hand on it, then a step to it turned to it, both hands on it. p405 Phase 4's: the lean,
// round circles turning to the move (a jog and a sprint turning left, a jog and a walk turning
// right). Then again. The second copy runs it mirrored (left for right), so the two spread outward.
// Pure data; on the simulation lint with its runner.

/** The characters' config (`animationShowcaseLocomotion*.character.json`) top speed, m/s: the
 * dash's */
export const LOCOMOTION_MAX_VELOCITY = 12;
/** The characters' crouched share of their top speed (the dynamic controller's default
 * `crouchingMultiplier`, which their config leaves) */
export const LOCOMOTION_CROUCH_MULTIPLIER = 0.9;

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

/** The walk, jog and crouch rings' velocities by direction (left, forward), m/s: the toolkit
 * graph's `move` and `crouchMove` points (its clips' root velocities; the test checks them against
 * the JSON) */
export const RING_VELOCITIES: Record<
  'walk' | 'jog' | 'crouch',
  Record<string, [number, number]>
> = {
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
  crouch: {
    forward: [0, 0.75],
    back: [0, -0.75],
    left: [0.5, 0],
    right: [-0.5, 0],
    'forward-left': [0.625, 0.625],
    'forward-right': [-0.625, 0.625],
    'back-left': [0.5, -0.5],
    'back-right': [-0.5, -0.5],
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
 * forward, its centre's height, m). `lieOn`: 1.5 s into its tumble, the body is rolled about its
 * long axis over 0.4 s to lie on its back or its front, its spin stopped (which a tumble leaves it
 * on is a toss-up: the capsule is round about its axis), so both get-ups play; the visual rolls
 * with it. The lift, the place and the roll are physics writes at the step. `startAt` (p389, the
 * landings row's): all that at the first step `startAt` s into the round (the legs' first leg's
 * start) instead, if the leg is still on then (a lift timed while a move runs up to it).
 */
type LegStart = {
  jump?: boolean;
  lift?: number;
  place?: [number, number, number];
  lieOn?: 'BACK' | 'FRONT';
  startAt?: number;
};

/**
 * A leg of the script: a wait standing (`seconds` long, or until `until` s into the round: the legs'
 * first leg's start, so a round of legs keeps its length whatever its moves take; p389), or a move
 * to a point (from the copy's place, in the
 * camera facing's frame: left, forward, m) at a velocity (its direction the leg's line, its length
 * the speed, m/s), each with what it does at its start (`LegStart`). `label` names it for the
 * row's title. The body faces the camera unless the leg says otherwise: `face` (a wait's: degrees
 * left of the camera's facing), `turn` (a wait's: a held turn input, -1..1, positive left, written
 * every step) or `turnsToMove` (the body turns to its move, the controller's `turnToMoveDirection`
 * on; standing, it keeps the facing it has). `crouch` holds the intent's crouch through the leg (a
 * move's speed is then the crouched one).
 */
export type LocomotionLeg = LegStart & { crouch?: boolean } & (
    | {
        kind: 'WAIT';
        seconds?: number;
        until?: number;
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

/**
 * The hill behind each copy (blocks in the scene JSON; the mirrored copy's at -x), in the copy's
 * frame (left, forward, m): along its lane at `forward`, `depth` m deep, a slope at `angle`
 * degrees rising outward from `slopeLeft` to `height`, a top `topWidth` m long, then steps down
 * outward, `stepRise` m each and `stepRun` m apart (the course's kind: boxes with `isStairs`, no
 * ramp; the top is the highest tread). Behind the copies' area, in the preset's view, and behind
 * the graph row's camera (the test checks both).
 */
export const HILL = {
  forward: -5,
  depth: 2,
  slopeLeft: 2,
  angle: 25,
  height: 0.8,
  topWidth: 1.2,
  stepRise: 0.2,
  stepRun: 0.4,
};
/** The slope's horizontal run, m, and where the top and the steps start */
export const HILL_SLOPE_RUN = HILL.height / Math.tan((HILL.angle * Math.PI) / 180);
export const HILL_TOP_LEFT = HILL.slopeLeft + HILL_SLOPE_RUN;
export const HILL_STEPS_LEFT = HILL_TOP_LEFT + HILL.topWidth;
/** The steps below the top, each a box from the ground to its tread */
export const HILL_STEP_COUNT = Math.round(HILL.height / HILL.stepRise) - 1;
/** Where the walks and runs over the hill turn back, m left: 2 m before the slope's foot, about
 * 1.9 m past the steps' */
export const HILL_ENDS: [number, number] = [0, 8];
/** The run over the hill: the jog loop's own speed, m/s. Its stop slides about 3 m past the leg's
 * end (measured on the characters' capsule), inside the ground at the outer end */
const HILL_RUN_SPEED = RING_VELOCITIES.jog.forward[1];

/**
 * The low roof behind each copy, between the hill and the ground's far edge (blocks in the scene
 * JSON), in the copy's frame: a roof over `minLeft`-`maxLeft` and `minForward`-`maxForward`, its
 * underside `height` m up (over the crouched capsule's 1.2 m, under the standing one's 1.8),
 * `thickness` thick, on a wall `wallDepth` deep behind its far edge. Its lane at `forward`: the
 * roof reaches 0.5 m ahead of it, so the camera sees a crouched body under its front edge, and the
 * wall is 0.8 m behind it (the crouch's lean moves the capsule 0.26 m back). Out beside the hill's
 * outer half, where neither it nor its shadow (the sun's, toward the row's middle on the mirrored
 * copy's side) reaches the graph row's view (the test checks both).
 */
export const SHELTER = {
  forward: -7.9,
  minLeft: 4,
  maxLeft: 5.5,
  minForward: -8.7,
  maxForward: -7.4,
  height: 1.45,
  thickness: 0.15,
  wallDepth: 0.2,
};

/** A walk or a run along the hill's lane out and back, the body turned to its move, each way
 * ending in its stop (`stopSeconds`) */
const hillLegs = (gait: string, speed: number, stopSeconds: number): LocomotionLeg[] => {
  const [inner, outer] = HILL_ENDS;
  const at = speed.toFixed(2);
  return [
    {
      ...moveLeg(
        [inner, HILL.forward],
        [outer, HILL.forward],
        speed,
        `${gait} up the slope, down the steps: ${at} m/s`
      ),
      turnsToMove: true,
    },
    { kind: 'WAIT', seconds: stopSeconds, turnsToMove: true, label: `${gait} stop` },
    {
      ...moveLeg(
        [outer, HILL.forward],
        [inner, HILL.forward],
        speed,
        `${gait} up the steps, down the slope: ${at} m/s`
      ),
      turnsToMove: true,
    },
    { kind: 'WAIT', seconds: stopSeconds, turnsToMove: true, label: `${gait} stop` },
  ];
};

/** Phase 4's legs: the crouch standing, its turns and its star; crouching and standing up while
 * walking; the hill; the low roof */
const groundLegs = (): LocomotionLeg[] => {
  const crouchForward = RING_VELOCITIES.crouch.forward[1];
  const crouchLeft = RING_VELOCITIES.crouch.left[0];
  const walkLeft = RING_VELOCITIES.walk.left[0];
  const roofMiddle = (SHELTER.minLeft + SHELTER.maxLeft) / 2;
  // Where the crouch under the roof starts and the walk out of it ends, m left: outside the roof,
  // the walk out past the hill's outer foot; and the way back, between the hill and the roof
  const roofIn = SHELTER.minLeft - 1;
  const roofOut = SHELTER.maxLeft + 2.5;
  const roofPass = (HILL.forward - HILL.depth / 2 + SHELTER.maxForward) / 2;
  const walk = WALK_START_SPEED.toFixed(2);
  return [
    // Crouching down and standing up, standing
    { kind: 'WAIT', seconds: 2, crouch: true, label: 'crouch down' },
    { kind: 'WAIT', seconds: 2, label: 'stand up' },
    // The crouched turns in place: 90° and 170° (past the graph's 135°, its side clear) each way
    { kind: 'WAIT', seconds: 1.5, crouch: true, label: 'crouch down' },
    { kind: 'WAIT', seconds: 3, crouch: true, face: 90, label: 'crouched, turned 90° left' },
    { kind: 'WAIT', seconds: 3, crouch: true, label: 'crouched, turned back' },
    { kind: 'WAIT', seconds: 3, crouch: true, face: 170, label: 'crouched, turned 180° left' },
    { kind: 'WAIT', seconds: 3, crouch: true, label: 'crouched, turned back' },
    // The crouch ring's star, then standing up
    ...starLegs([0, 0], 1.2, 'crouch', ({ name }) => RING_VELOCITIES.crouch[name]).map(
      (leg): LocomotionLeg => ({ ...leg, crouch: true })
    ),
    { kind: 'WAIT', seconds: 1.5, crouch: true, label: 'crouched' },
    { kind: 'WAIT', seconds: 1.5, label: 'stand up' },
    // Crouching while walking toward the camera, then standing up while walking
    moveLeg([0, 0], [0, 2.5], WALK_START_SPEED, `walk: ${walk} m/s`),
    {
      ...moveLeg(
        [0, 2.5],
        [0, 4.5],
        crouchForward,
        `crouch while walking: ${crouchForward.toFixed(2)} m/s`
      ),
      crouch: true,
    },
    moveLeg([0, 4.5], [0, 7], WALK_START_SPEED, `stand up while walking: ${walk} m/s`),
    { kind: 'WAIT', seconds: 1.5, label: 'walk stop' },
    moveLeg([0, 7], [0, 0], BACK_SPEED, 'back'),
    { kind: 'WAIT', seconds: 1.5, label: 'standing' },
    // The hill: back to its lane, a walk over it and back, a run over it and back (the jog's
    // stop takes up to 3 s)
    moveLeg([0, 0], [HILL_ENDS[0], HILL.forward], BACK_SPEED, 'back to the hill'),
    { kind: 'WAIT', seconds: 1.5, label: 'standing' },
    ...hillLegs('walk', WALK_START_SPEED, 1.5),
    ...hillLegs('run', HILL_RUN_SPEED, 3),
    // The low roof: crouched under it from its inner side, a stand-up there blocked, standing up
    // walking out once clear
    moveLeg(
      [HILL_ENDS[0], HILL.forward],
      [roofIn, SHELTER.forward],
      WALK_START_SPEED,
      'to the roof'
    ),
    { kind: 'WAIT', seconds: 1.5, crouch: true, label: 'crouch down' },
    {
      ...moveLeg(
        [roofIn, SHELTER.forward],
        [roofMiddle, SHELTER.forward],
        crouchLeft,
        `crouch under the roof: ${crouchLeft.toFixed(2)} m/s`
      ),
      crouch: true,
    },
    { kind: 'WAIT', seconds: 2, label: 'stand up under the roof: blocked' },
    moveLeg(
      [roofMiddle, SHELTER.forward],
      [roofOut, SHELTER.forward],
      walkLeft,
      `out, standing up once clear: ${walkLeft.toFixed(2)} m/s`
    ),
    { kind: 'WAIT', seconds: 1.5, label: 'walk stop' },
    // Back in front of the roof, along the hill's front, and to the copy's place
    moveLeg([roofOut, SHELTER.forward], [roofOut, roofPass], WALK_START_SPEED, 'back'),
    moveLeg([roofOut, roofPass], [0, roofPass], WALK_START_SPEED, 'back'),
    moveLeg([0, roofPass], [0, 0], BACK_SPEED, 'back'),
    { kind: 'WAIT', seconds: 1.5, label: 'standing' },
  ];
};

// p404 Phase 4
/** Where the copy stops beside the ledge's side face (left, forward, m): its centre `gap` m from
 * the face, 2.2 m back (just behind the row's area, on the face: it spans -3..0). The walk's
 * sideways stop slides about 0.22 m on past it (the look's, 2026-12-30: a spot 0.52 m out ended
 * with the capsule against the face) */
const wallSpot = (gap: number): [number, number] => [LEDGE.minLeft - gap, -2.2];
/** How far the walk's stop slides past its spot, m */
export const WALL_STOP_SLIDE = 0.22;
/** Beside the face: the centre about 0.43 m from it once the stop has slid, the outer shoulder
 * (19 cm out) about 0.24 m */
export const WALL_SPOT = wallSpot(0.65);
/** Turned to it: the centre about 0.33 m from it, both hands in reach (the idle's visual stands
 * about 20° off square to the body's facing, so one shoulder is 0.13 m farther than the other) */
export const BRACE_SPOT = wallSpot(0.35);
/** The step from beside the face to the brace, m/s: slow, the body turning to it on the way */
const BRACE_SPEED = 0.6;

/** p404 Phase 4's legs: a strafe to the ledge's side face and a stop there (the face at the copy's
 * outer side: the outer hand on it), then a step to it, turned to it (both hands: a brace), and
 * back */
const wallLegs = (): LocomotionLeg[] => [
  moveLeg([0, 0], WALL_SPOT, WALK_START_SPEED, 'to the wall'),
  { kind: 'WAIT', seconds: 3, label: 'the wall beside: a hand on it' },
  {
    ...moveLeg(WALL_SPOT, BRACE_SPOT, BRACE_SPEED, 'a step to the wall'),
    turnsToMove: true,
  },
  { kind: 'WAIT', seconds: 4, face: 90, label: 'turned to the wall: both hands on it' },
  { kind: 'WAIT', seconds: 2, label: 'turned back' },
  moveLeg(BRACE_SPOT, [0, 0], WALK_START_SPEED, 'back'),
  { kind: 'WAIT', seconds: 1.5, label: 'standing' },
];

// p405 Phase 4
/** The lean's circles: the big one's centre (left, forward, m, from the copy's place) and radius,
 * its inner side 0.9 m from the row's middle (the mirrored copy's circle as far on the other side)
 * and its outer one 1 m inside the row's area, the walk's a 2 m one inside it; both start and end at
 * the big one's inner point (`LEAN_START`), going forward to turn left and back to turn right. At
 * the lean's defaults (7° at 7 m/s²): the jog's 5.36 m/s round 4 m 7.2°, the sprint's 8.25 the 12°
 * clamp, the walk's 1.4 round 2 m 1° */
export const LEAN_CIRCLE = { centre: [0.9, 4] as [number, number], radius: 4, walkRadius: 2 };
/** The big circle's inner point, where the laps start and end */
export const LEAN_START: [number, number] = [
  LEAN_CIRCLE.centre[0] - LEAN_CIRCLE.radius,
  LEAN_CIRCLE.centre[1],
];
/** A lap's legs: a polygon of this many corners */
export const LEAN_LAP_LEGS = 24;
/** How far the braking leg after a lap goes, m: at the walk's speed, the move slows a sprint to it
 * in about 1.1 m (the controller's 30 m/s²), so its stop slides a few cm, not the sprint's 6 m */
const LEAN_BRAKE = 1.5;

/**
 * A lap round a circle of `radius` through `LEAN_START`, its centre `radius` m to its left: from
 * there forward, turning left (`turn` 1), or back, turning right (-1), the body turning to its
 * move; its last corner `LEAN_START` itself
 */
const leanLapLegs = (radius: number, speed: number, gait: string, turn: 1 | -1) => {
  const [startLeft, startForward] = LEAN_START;
  const label = `${gait} round a circle, ${turn > 0 ? 'left' : 'right'}: ${speed.toFixed(2)} m/s`;
  const legs: LocomotionLeg[] = [];
  let at: [number, number] = [...LEAN_START];
  for (let k = 1; k <= LEAN_LAP_LEGS; k++) {
    const angle = (turn * 2 * Math.PI * k) / LEAN_LAP_LEGS;
    const to: [number, number] =
      k === LEAN_LAP_LEGS
        ? [...LEAN_START]
        : [startLeft + radius * (1 - Math.cos(angle)), startForward + radius * Math.sin(angle)];
    legs.push({ ...moveLeg(at, to, speed, label), turnsToMove: true });
    at = to;
  }
  return legs;
};

/** p405 Phase 4's legs: to the circles' start, a jog round the big circle turning left and a
 * sprint round it again, slowed to a walk and stopped; back to the start the other way, a jog round
 * it turning right and a walk round the small one, a stop; and back */
const leanLegs = (): LocomotionLeg[] => {
  const jogSpeed = RING_VELOCITIES.jog.forward[1];
  const forwardEnd: [number, number] = [LEAN_START[0], LEAN_START[1] + LEAN_BRAKE];
  return [
    moveLeg([0, 0], LEAN_START, WALK_START_SPEED, 'to the circles'),
    { kind: 'WAIT', seconds: 1.5, label: 'standing' },
    ...leanLapLegs(LEAN_CIRCLE.radius, jogSpeed, 'jog', 1),
    ...leanLapLegs(LEAN_CIRCLE.radius, SPRINT_SPEED, 'sprint speed', 1),
    {
      ...moveLeg(LEAN_START, forwardEnd, WALK_START_SPEED, 'slowed to a walk'),
      turnsToMove: true,
    },
    { kind: 'WAIT', seconds: 1.5, turnsToMove: true, label: 'walk stop' },
    // Turned back to the start (a jog start of 180°), then the lap turning right from there
    {
      ...moveLeg(
        forwardEnd,
        LEAN_START,
        jogSpeed,
        `jog round a circle, right: ${jogSpeed.toFixed(2)} m/s`
      ),
      turnsToMove: true,
    },
    ...leanLapLegs(LEAN_CIRCLE.radius, jogSpeed, 'jog', -1),
    ...leanLapLegs(LEAN_CIRCLE.walkRadius, WALK_START_SPEED, 'walk', -1),
    { kind: 'WAIT', seconds: 1.5, turnsToMove: true, label: 'walk stop' },
    moveLeg(LEAN_START, [0, 0], WALK_START_SPEED, 'back'),
    { kind: 'WAIT', seconds: 1.5, label: 'standing' },
  ];
};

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
  // Phase 4: the crouch, the hill, the low roof
  ...groundLegs(),
  // p404 Phase 4: the hands on a wall
  ...wallLegs(),
  // p405 Phase 4: the lean round circles
  ...leanLegs(),
];

/** The leg the locomotion row starts at with `?animationShowcaseLegs=hill`: the standing wait
 * before the way back to the hill, then the walk and the run over it (the feet on its slope and
 * steps, p402). A wait, as the script's own start: a move first ends at once, measured from where
 * the body is at the script's first step, before it's at its place */
export const LOCOMOTION_HILL_LEG =
  LOCOMOTION_LEGS.findIndex(({ label }) => label === 'back to the hill') - 1;

/** The leg the locomotion row starts at with `?animationShowcaseLegs=wall` (p404 Phase 4): the
 * standing wait before the way to the ledge's side face, then the hands on it */
export const LOCOMOTION_WALL_LEG =
  LOCOMOTION_LEGS.findIndex(({ label }) => label === 'to the wall') - 1;

/** The leg the locomotion row starts at with `?animationShowcaseLegs=lean` (p405 Phase 4): the
 * standing wait before the way to the circles, then the laps leaning into their turns */
export const LOCOMOTION_LEAN_LEG =
  LOCOMOTION_LEGS.findIndex(({ label }) => label === 'to the circles') - 1;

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
