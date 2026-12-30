import { ECSSystemStage, type ECSWorld } from 'aekasha';
import {
  getCharacterById,
  type CharacterObject,
  type DynamicCharacterState,
} from 'aekasha/character';
import { getPhysicsSubStepIndex } from 'aekasha/physics';
import {
  LOCOMOTION_CROUCH_MULTIPLIER,
  LOCOMOTION_LEGS,
  LOCOMOTION_MAX_VELOCITY,
  mirrorLegs,
  type LocomotionLeg,
} from './animationShowcaseLocomotionLegs';

// animationShowcase's locomotion row (p385 Phases 1-4): the toolkit's `humanoidLocomotion` graph
// on JSON characters run by a script on the step clock, so their graphs' Facts are their bodies'.
// The script's legs are `animationShowcaseLocomotionLegs.ts`'; this runs them: an
// `APP_PHYSICS_STEP` system writing each character's intent (its move, facing, jump and crouch),
// and the legs' physics writes at the step (a lift, a place, a tumbling body rolled onto a side).
// A leg steers toward its end (what the body's speed-up, its corners and its stops' slides take
// off the path doesn't add up over the loops), and ends there. A simulation file (eslint.config.js'
// SIMULATION_FILES): time is the step index, the position the controller's state of the last tick.

const SYSTEM_ID = 'animationShowcase:locomotion';
/** The facing: +z, the camera's way (the scene JSON's characters' rotation), so a move's left is
 * +x and its forward +z */
const FACE_YAW = -Math.PI / 2;
/** The fixed step's length, s (AppConfig.physics.timestep's default) */
const STEP_SECONDS = 1 / 60;
/** How far ahead a leg's steering aims along its line, at least, m: a body off the line turns
 * back toward it by at most atan(offset / this) */
const STEER_AHEAD = 1.5;

/** The steps into a tumble its body starts to roll onto its side (`lieOn`): 1.5 s, before its end
 * (at least 2.2 s), once a drop's bounces are over */
const LIE_STEPS = 90;
/** The most a lying body turns about its long axis a step: half a turn in 0.4 s, so the visual
 * (turning with the body in a tumble) rolls over rather than jumping there */
const LIE_TURN_PER_STEP = Math.PI / 24;

/** A character the script runs: its id, its place (the legs' origin, world x and z), whether it
 * runs its legs mirrored, its legs (default the locomotion row's, `LOCOMOTION_LEGS`; p389: the
 * landings row's its own), whether it's held in its first leg (`?animationShowcaseLegs=hold`,
 * p386 Phase 4: the locomotion row's) and the leg it starts at (default the first; its round then
 * starts again from the first) */
export type LocomotionRunner = {
  characterId: string;
  x: number;
  z: number;
  isMirrored: boolean;
  legs?: LocomotionLeg[];
  isHeld?: boolean;
  firstLeg?: number;
};

/** What a runner's system keeps: its legs and where it is in them */
type RunnerState = {
  runner: LocomotionRunner;
  legs: LocomotionLeg[];
  leg: number;
  /** The step its leg started at (-1: not yet), and its round (its first leg) */
  legStart: number;
  roundStart: number;
  /** Whether its leg's start (`LegStart`) is done */
  hasStarted: boolean;
  /** The side a leg's tumble is to be laid on (`lieOn`), until it lies there, and its steps so
   * far */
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

/**
 * Turns a lying body about its long axis toward its forward (+x) pointing up (`BACK`) or down, at
 * most `LIE_TURN_PER_STEP`, and stops its spin.
 * @returns whether it's there (or has no side to lie on)
 */
const layBody = (world: ECSWorld, entityId: number, side: 'BACK' | 'FRONT') => {
  const body = world.getRigidBody(entityId);
  if (!body) return true;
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
  if (length < 1e-3) return true;
  // The turn about the axis from the forward to the wanted (both across it), this step's share
  const cx = forward[1] * wanted[2] - forward[2] * wanted[1];
  const cy = forward[2] * wanted[0] - forward[0] * wanted[2];
  const cz = forward[0] * wanted[1] - forward[1] * wanted[0];
  const fullAngle = Math.atan2(
    (cx * axis[0] + cy * axis[1] + cz * axis[2]) / length,
    (forward[0] * wanted[0] + forward[1] * wanted[1] + forward[2] * wanted[2]) / length
  );
  const angle = Math.max(-LIE_TURN_PER_STEP, Math.min(LIE_TURN_PER_STEP, fullAngle));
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
  return angle === fullAngle;
};

/** Counts a tumble's steps while a leg's `lieOn` waits, and rolls the body onto its side from
 * `LIE_STEPS` on */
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
  if (layBody(world, character.entityId, state.lieOn)) state.lieOn = null;
};

/** Moves to the next leg (round to the first after the last: a new round) from `step` */
const nextLeg = (state: RunnerState, step: number) => {
  state.leg = (state.leg + 1) % state.legs.length;
  state.legStart = step;
  if (state.leg === 0) state.roundStart = step;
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

/** The leg's facing and crouch: the intent's `faceYaw`, `turn` and `crouch`, and the controller's
 * `turnToMoveDirection` (written only when it changes: the tick reads it live) */
const faceLeg = (character: CharacterObject, leg: LocomotionLeg) => {
  const { intent } = character;
  intent.crouch = leg.crouch === true;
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

/** The leg's move this step, written into the intent (none at its end: the next leg's then); held,
 * the first leg (a wait) for ever */
const driveRunner = (world: ECSWorld, state: RunnerState, step: number) => {
  const character = getCharacterById(state.runner.characterId);
  const position = (character?.controller?.state as Readonly<DynamicCharacterState> | undefined)
    ?.position;
  if (!character || !position) return;
  if (state.legStart < 0) {
    state.legStart = step;
    state.roundStart = step;
  }
  updateLie(world, state, character);
  if (state.runner.isHeld) {
    faceLeg(character, state.legs[0]);
    return;
  }
  const { intent } = character;
  // A step's legs: a wait or a move that ends here hands the step to the next one
  for (let tries = 0; tries < state.legs.length; tries++) {
    const leg = state.legs[state.leg];
    const roundSeconds = (step - state.roundStart) * STEP_SECONDS;
    if (!state.hasStarted && (leg.startAt === undefined || roundSeconds >= leg.startAt)) {
      startLeg(world, state, character, position);
    }
    if (leg.kind === 'WAIT') {
      const isWaiting =
        leg.until === undefined
          ? (step - state.legStart) * STEP_SECONDS < (leg.seconds ?? 0)
          : roundSeconds < leg.until;
      if (isWaiting) {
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
    // Crouched, the controller's top speed is the crouch's share of it
    const maxSpeed = LOCOMOTION_MAX_VELOCITY * (leg.crouch ? LOCOMOTION_CROUCH_MULTIPLIER : 1);
    const scale = speed / maxSpeed / Math.sqrt(steerX * steerX + steerZ * steerZ);
    faceLeg(character, leg);
    intent.moveX += steerX * scale;
    intent.moveZ += steerZ * scale;
    return;
  }
};

/**
 * Starts the script for `runners` in `world`'s steps (one `APP_PHYSICS_STEP` system for every row
 * it runs, before the characters' controllers), each from its first step with a controller, a held
 * one in its first leg, standing.
 * @returns its stop, and a runner's leg's label (by its character's id) for the rows' labels
 */
export const startLocomotionScript = (world: ECSWorld, runners: LocomotionRunner[]) => {
  const states: RunnerState[] = runners.map((runner) => ({
    runner,
    legs: runner.isMirrored
      ? mirrorLegs(runner.legs ?? LOCOMOTION_LEGS)
      : runner.legs ?? LOCOMOTION_LEGS,
    leg: runner.firstLeg ?? 0,
    legStart: -1,
    roundStart: -1,
    hasStarted: false,
    lieOn: null,
    tumbleSteps: 0,
  }));
  const byCharacter = new Map(states.map((state) => [state.runner.characterId, state]));
  world.addSystem(ECSSystemStage.APP_PHYSICS_STEP, SYSTEM_ID, () => {
    const step = getPhysicsSubStepIndex();
    for (const state of states) driveRunner(world, state, step);
  });
  return {
    stop: () => world.removeSystem(SYSTEM_ID),
    getLegLabel: (characterId: string) => {
      const state = byCharacter.get(characterId);
      return state ? state.legs[state.leg].label : '';
    },
  };
};
