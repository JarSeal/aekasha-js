import { ECSSystemStage, type ECSWorld } from 'aekasha';
import {
  getCharacterById,
  type CharacterObject,
  type DynamicCharacterState,
} from 'aekasha/character';
import { getPhysicsSubStepIndex } from 'aekasha/physics';
import { groupOf, speedOf } from './animationBenchToolkitScript';

// The CHARACTERS path's bodies (p388 Phase 1): an `APP_PHYSICS_STEP` system writing each
// character's intent, as `animationShowcase`'s locomotion row does (no brain). A mover (the
// toolkit script's groups and speeds, `groupOf`) walks or jogs round a circle of its own,
// counterclockwise from where it stood, steered back onto it from the controller's last position;
// the joggers jump now and then. The controller turns them to the move (`turnToMoveDirection`).
// A simulation file (eslint.config.js' SIMULATION_FILES): time is the step index, the position
// the controller's state of the last tick.

const SYSTEM_ID = 'animationBench:bodies';
/** The circle's radius (m) */
export const BODY_CIRCLE_RADIUS = 2.5;
/** The controller's top speed (its `maxVelocity`, with `runningMultiplier` 1): an intent's move of
 * length 1 */
export const BODY_MAX_VELOCITY = 12;
/** How hard a mover is steered back onto its circle, per metre off it */
const STEER = 0.5;
/** A jogger's jump: every this many steps, each at its own offset */
const JUMP_EVERY_STEPS = 480;

/** A character the script moves: its id and its circle's centre */
type BodyRunner = { id: string; index: number; centreX: number; centreZ: number };

/** The runner whose body stands at (`x`, `z`), its circle's centre `BODY_CIRCLE_RADIUS` to its
 * right (+x), so it starts on the circle */
export const createBodyRunner = (id: string, index: number, x: number, z: number): BodyRunner => ({
  id,
  index,
  centreX: x + BODY_CIRCLE_RADIUS,
  centreZ: z,
});

/** A runner's step: its move along its circle, steered back onto it, and a jogger's jump */
const driveRunner = (runner: BodyRunner, step: number) => {
  const speed = speedOf(groupOf(runner.index));
  if (speed === 0) return;
  const character: CharacterObject | undefined = getCharacterById(runner.id);
  const position = (character?.controller?.state as Readonly<DynamicCharacterState> | undefined)
    ?.position;
  if (!character || !position) return;
  const dx = position.x - runner.centreX;
  const dz = position.z - runner.centreZ;
  const distance = Math.sqrt(dx * dx + dz * dz);
  if (distance < 1e-6) return;
  const outX = dx / distance;
  const outZ = dz / distance;
  // Counterclockwise seen from above (+y): the tangent is the outward normal turned a quarter
  const pull = STEER * (distance - BODY_CIRCLE_RADIUS);
  const moveX = outZ - pull * outX;
  const moveZ = -outX - pull * outZ;
  const scale = speed / BODY_MAX_VELOCITY / Math.sqrt(moveX * moveX + moveZ * moveZ);
  const { intent } = character;
  intent.moveX += moveX * scale;
  intent.moveZ += moveZ * scale;
  if (speed > 2 && (step + runner.index * 37) % JUMP_EVERY_STEPS === 0) intent.jump = true;
};

/**
 * Starts the script for `runners` in `world`'s steps (before the characters' controllers).
 * @returns its stop
 */
export const startBodiesScript = (world: ECSWorld, runners: BodyRunner[]) => {
  world.addSystem(ECSSystemStage.APP_PHYSICS_STEP, SYSTEM_ID, () => {
    const step = getPhysicsSubStepIndex();
    for (let i = 0; i < runners.length; i++) driveRunner(runners[i], step);
  });
  return () => world.removeSystem(SYSTEM_ID);
};
