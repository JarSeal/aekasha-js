import { ECSSystemStage, type ECSWorld } from 'aekasha';
import { getCharacterById, type DynamicCharacterState } from 'aekasha/character';
import { getPhysicsSubStepIndex } from 'aekasha/physics';

// animationShowcase's locomotion row (p385 Phase 1): the toolkit's `humanoidLocomotion` graph on
// JSON characters run by a script on the step clock, so their graphs' Facts are their bodies'.
// Each faces the camera throughout (the facing held: every move a strafe of some angle) and runs
// the eight directions as a star, a leg each at 135° from the last (so each direction once, the
// path closing at its place), at the walk ring's and the jog ring's speeds (the toolkit graph's
// `move` points: its clips' root velocities, where the blend lands on a clip) and at the sprint's
// speed in every direction (past the blend space's edge but forward); then a dash forward past
// the sprint and back, and a step forward and back under the walk; then again. The second copy
// runs it mirrored (left for right), so the two stars spread outward. A leg steers toward its end
// (what the body's speed-up, its corners and its stops' slides take off the path doesn't add up
// over the loops), and ends there. A simulation file (eslint.config.js' SIMULATION_FILES): time is
// the step index, the position the controller's state of the last tick.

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

/**
 * A leg of the script: a wait standing, or a move to a point (from the copy's place, in the
 * facing's frame: left, forward, m) at a velocity (its direction the leg's line, its length the
 * speed, m/s). `label` names it for the row's title.
 */
export type LocomotionLeg =
  | { kind: 'WAIT'; seconds: number; label: string }
  | { kind: 'MOVE'; to: [number, number]; velocity: [number, number]; label: string };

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
];

/** The script mirrored, left for right (the labels too) */
const mirrorLegs = (legs: LocomotionLeg[]): LocomotionLeg[] =>
  legs.map((leg) => {
    const label = leg.label.replace(/left|right/, (side) => (side === 'left' ? 'right' : 'left'));
    if (leg.kind === 'WAIT') return { ...leg, label };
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

/** The leg's move this step, written into the intent (none at its end: the next leg's then) */
const driveRunner = (state: RunnerState, step: number) => {
  const character = getCharacterById(state.runner.characterId);
  const position = (character?.controller?.state as Readonly<DynamicCharacterState> | undefined)
    ?.position;
  if (!character || !position) return;
  if (state.legStart < 0) state.legStart = step;
  const { intent } = character;
  intent.faceYaw = FACE_YAW;
  // A step's legs: a wait or a move that ends here hands the step to the next one
  for (let tries = 0; tries < state.legs.length; tries++) {
    const leg = state.legs[state.leg];
    if (leg.kind === 'WAIT') {
      if ((step - state.legStart) * STEP_SECONDS < leg.seconds) return;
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
