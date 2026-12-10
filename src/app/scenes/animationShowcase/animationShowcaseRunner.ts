import { ECSSystemStage, type ECSWorld } from 'aekasha';
import { getCharacterById } from 'aekasha/character';
import { getPhysicsSubStepIndex } from 'aekasha/physics';
import { getScriptedSpeed } from './animationShowcaseGraph';

// animationShowcase's JSON character's run (p384 Phase 4): the graph row's scripted speed as its
// intent on the step clock, so its graph's `speed` is its body's (the character's fact source),
// not the script's. It runs a circle to its left, so it stays in the row's view at every speed:
// forward at the speed over its config's top speed, turning at the speed over the radius. A
// simulation file (eslint.config.js' SIMULATION_FILES): time is the step index.

const SYSTEM_ID = 'animationShowcase:runner';
/** Its config's (`animationShowcaseRunner.character.json`) top speed and turn rate */
const MAX_VELOCITY = 8.25;
const ROTATE_SPEED = 6;
/** The circle's radius, m */
const RADIUS = 1.5;
/** The fixed step's length, s (AppConfig.physics.timestep's default) */
const STEP_SECONDS = 1 / 60;

/**
 * Starts the character's run in `world`'s steps (an `APP_PHYSICS_STEP` system, before the
 * character's controller): from step 0, the scripted speed at the step's time.
 * @returns its stop
 */
export const startShowcaseRunner = (world: ECSWorld, characterId: string) => {
  world.addSystem(ECSSystemStage.APP_PHYSICS_STEP, SYSTEM_ID, () => {
    const character = getCharacterById(characterId);
    if (!character) return;
    const speed = getScriptedSpeed(getPhysicsSubStepIndex() * STEP_SECONDS);
    character.intent.moveForward = speed / MAX_VELOCITY;
    character.intent.turn = Math.min(1, speed / RADIUS / ROTATE_SPEED);
  });
  return () => world.removeSystem(SYSTEM_ID);
};
