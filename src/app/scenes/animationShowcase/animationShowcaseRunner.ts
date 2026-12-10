import { ECSSystemStage, type ECSWorld } from 'aekasha';
import { setAnimationFact } from 'aekasha/animation';
import { getCharacterById, type DynamicCharacterState } from 'aekasha/character';
import { getPhysicsSubStepIndex } from 'aekasha/physics';
import { getScriptedSpeed, getScriptedStopSeconds } from './animationShowcaseGraph';

// animationShowcase's JSON character's run (p384 Phase 4): the graph row's scripted speed as its
// intent on the step clock, so its graph's `speed` is its body's (the character's fact source),
// not the script's. It runs a circle to its left around its ground's centre, so it stays in the
// row's view and on its ground at every speed: forward at the speed over its config's top speed,
// facing the circle's tangent bent toward the circle by how far the body is off it (the body's
// speed lags the script's, so a turn rate from the script alone tightens the circle on every
// ramp and walks it off the ground). Where the script stops, the body slows down over the stop
// clip's step (STOP_SECONDS) rather than at once, and the graph's Fact `stopping` (set while the
// script's speed is 0) starts the stop as it begins: let go at once, the body stood still before
// its speed fell below the stop's threshold, and the stop's step came after it (a stop matched to
// the clip's distance is p385's). A simulation file (eslint.config.js' SIMULATION_FILES): time is
// the step index, the position the controller's state of the last tick.

const SYSTEM_ID = 'animationShowcase:runner';
/** Its config's (`animationShowcaseRunner.character.json`) top speed */
const MAX_VELOCITY = 8.25;
/** The circle: its ground's centre (the scene JSON's `animationShowcaseRunnerGround`) and the
 * radius it's placed at, m */
const CENTRE_X = 6;
const CENTRE_Z = 5.5;
const RADIUS = 1.5;
/** How hard the facing bends toward the circle: the radial share of the heading per metre off it */
const PULL_PER_M = 2;
/** The fixed step's length, s (AppConfig.physics.timestep's default) */
const STEP_SECONDS = 1 / 60;
/** The stop's step: `Walk_Stop_L` / `_R`'s second foot lands at 0.667 s (the clip set's markers),
 * so the body slows from the walk to 0 over it (about 0.34 m, half a step) */
const STOP_SECONDS = 0.667;

/** The body's speed at a time of the script: the script's, or a stop's slow-down */
const getRunnerSpeed = (seconds: number) => {
  const sinceStop = getScriptedStopSeconds(seconds);
  if (sinceStop < 0 || sinceStop >= STOP_SECONDS) return getScriptedSpeed(seconds);
  // The speed the script stepped down from, falling linearly to 0
  const from = getScriptedSpeed(seconds - sinceStop - 1e-6);
  return from * (1 - sinceStop / STOP_SECONDS);
};

/** The heading's yaw on the circle at (x, z): its counter-clockwise tangent (seen from above, the
 * yaw's positive turn) with the pull toward the circle */
const getCircleYaw = (x: number, z: number) => {
  const dx = x - CENTRE_X;
  const dz = z - CENTRE_Z;
  const distance = Math.sqrt(dx * dx + dz * dz) || 1e-6;
  const pull = Math.max(-1, Math.min(1, (distance - RADIUS) * PULL_PER_M));
  // The tangent (dz, -dx) less the pull along the outward normal (dx, dz), each over the distance
  const headingX = (dz - pull * dx) / distance;
  const headingZ = (-dx - pull * dz) / distance;
  // The facing's forward is (cos yaw, -sin yaw)
  return Math.atan2(-headingZ, headingX);
};

/**
 * Starts the character's run in `world`'s steps (an `APP_PHYSICS_STEP` system, before the
 * character's controller): from step 0, the scripted speed at the step's time.
 * @returns its stop
 */
export const startShowcaseRunner = (world: ECSWorld, characterId: string) => {
  /** The `stopping` Fact as last set (null: not yet) */
  let isStopping: boolean | null = null;
  world.addSystem(ECSSystemStage.APP_PHYSICS_STEP, SYSTEM_ID, () => {
    const character = getCharacterById(characterId);
    const state = character?.controller?.state as Readonly<DynamicCharacterState> | undefined;
    if (!character || !state) return;
    const seconds = getPhysicsSubStepIndex() * STEP_SECONDS;
    const stopping = getScriptedSpeed(seconds) === 0;
    if (stopping !== isStopping) {
      isStopping = stopping;
      // The character's entity is its animated instance (its import visual's group)
      setAnimationFact(character.entityId, 'stopping', stopping, world);
    }
    const speed = getRunnerSpeed(seconds);
    character.intent.moveForward = speed / MAX_VELOCITY;
    // Standing, it keeps its facing (no turn on the spot in the idle)
    character.intent.faceYaw = speed > 0 ? getCircleYaw(state.position.x, state.position.z) : null;
  });
  return () => world.removeSystem(SYSTEM_ID);
};
