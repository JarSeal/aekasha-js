import { ECSSystemStage, type ECSWorld } from 'aekasha';
import { getCharacterById, type DynamicCharacterState } from 'aekasha/character';
import { getPhysicsSubStepIndex } from 'aekasha/physics';

// The events example's walker: its intent from a script on the step clock (a 16 s cycle of
// standing, walking, running, walking and a jump on a timer), round a 4 m circle about the
// origin, so its graph's speed is its body's and its feet tell their notifies as the clips pass
// them. A simulation file (eslint.config.js' SIMULATION_FILES): time is the step index, the
// position the controller's state of the last tick.

const SYSTEM_ID = 'exampleEvents:walker';
/** Its config's (`exampleEventsWalker.character.json`) top speed, m/s */
const MAX_VELOCITY = 4;
/** The circle: about the origin, its radius, m */
const RADIUS = 4;
/** How hard the facing bends toward the circle: the radial share of the heading per metre off it */
const PULL_PER_M = 2;
/** The fixed step's length, s (AppConfig.physics.timestep's default) */
const STEP_SECONDS = 1 / 60;
/** The script's cycle, s */
const CYCLE_SECONDS = 16;
/** The speed from each time of the cycle on, m/s: stand, walk, run, walk, stand */
const SPEEDS: readonly (readonly [from: number, speed: number])[] = [
  [0, 0],
  [0.5, 1.3],
  [5.5, 4],
  [10.5, 1.3],
  [13.5, 0],
];
/** The times of the cycle a jump is pressed at, s: one walking, one running */
const JUMPS = [3, 8];

/** The script's speed at a time of its cycle */
const getScriptedSpeed = (seconds: number) => {
  let speed = 0;
  for (const [from, value] of SPEEDS) if (seconds >= from) speed = value;
  return speed;
};

/** The heading's yaw on the circle at (x, z): its counter-clockwise tangent (seen from above, the
 * yaw's positive turn) with the pull toward the circle */
const getCircleYaw = (x: number, z: number) => {
  const distance = Math.sqrt(x * x + z * z) || 1e-6;
  const pull = Math.max(-1, Math.min(1, (distance - RADIUS) * PULL_PER_M));
  // The tangent (z, -x) less the pull along the outward normal (x, z), each over the distance
  const headingX = (z - pull * x) / distance;
  const headingZ = (-x - pull * z) / distance;
  // The facing's forward is (cos yaw, -sin yaw)
  return Math.atan2(-headingZ, headingX);
};

/**
 * Starts the walker's script in `world`'s steps (an `APP_PHYSICS_STEP` system, before the
 * character's controller), from step 0.
 * @returns its stop
 */
export const startExampleEventsWalker = (world: ECSWorld, characterId: string) => {
  const jumpSteps = JUMPS.map((seconds) => Math.round(seconds / STEP_SECONDS));
  const cycleSteps = Math.round(CYCLE_SECONDS / STEP_SECONDS);
  world.addSystem(ECSSystemStage.APP_PHYSICS_STEP, SYSTEM_ID, () => {
    const character = getCharacterById(characterId);
    const state = character?.controller?.state as Readonly<DynamicCharacterState> | undefined;
    if (!character || !state) return;
    const cycleStep = getPhysicsSubStepIndex() % cycleSteps;
    const speed = getScriptedSpeed(cycleStep * STEP_SECONDS);
    character.intent.moveForward = speed / MAX_VELOCITY;
    // Standing, it keeps its facing (no turn on the spot in the idle)
    character.intent.faceYaw = speed > 0 ? getCircleYaw(state.position.x, state.position.z) : null;
    // The jump is edge-triggered: one step's press
    if (jumpSteps.includes(cycleStep)) character.intent.jump = true;
  });
  return () => world.removeSystem(SYSTEM_ID);
};
