import { getECSWorld } from '../../../../kernel/ecs/ECS';
import type { CharacterControlMode, CharacterPlace } from '../../CharacterTypes';
import type { DynamicCharacterContext } from './DynamicCharacterData';

// The control modes (`setControlMode`), applied by the tick so only the tick writes the body:
// `CONTROLLED` and `HELD` are the controller's (`HELD` with its input ignored), `PHYSICS_ONLY`
// physics' alone, `DETACHED` out of the simulation. A place puts the body upright somewhere and
// starts the getting-up path.

/** `setTransform`'s pose, reused (it copies what it's given). */
const _placePos = { x: 0, y: 0, z: 0 };
const _placeRot = { x: 0, y: 0, z: 0, w: 1 };
const _placeTransform = {
  pos: _placePos,
  rot: _placeRot,
  resetVelocity: true,
  resetForces: true,
};

/** Whether the controller moves the body in this mode (`CONTROLLED`, `HELD`). */
const isControllerMode = (mode: CharacterControlMode) => mode === 'CONTROLLED' || mode === 'HELD';

/** Starts the getting-up path (`GET_UP`): the uprighting torque over `gettingUpDuration`, then
 * upright with the facing kept (`Tumble.ts`' `updateGettingUp`). */
const startGettingUp = (c: DynamicCharacterContext, step: number) => {
  c.state.isTumbling = true;
  c.state.isGettingUp = true;
  c.internal.isGettingUpStartStep = step;
};

/** Puts the body at `place` upright through the ECS world's `setTransform`, velocities and forces
 * reset, so the transform reset listeners snap the render interpolation; reads the pose and the
 * velocities again (the proxies on a worker answer with the pending writes). */
const applyPlace = (c: DynamicCharacterContext, place: CharacterPlace) => {
  const half = place.yaw / 2;
  _placePos.x = place.position.x;
  _placePos.y = place.position.y;
  _placePos.z = place.position.z;
  _placeRot.x = 0;
  _placeRot.y = Math.sin(half);
  _placeRot.z = 0;
  _placeRot.w = Math.cos(half);
  getECSWorld().setTransform(c.character.entityId, _placeTransform);
  c.state.charRotation = place.yaw;
  c.body.readPoseInto(c.pose);
  c.body.readVelocitiesInto(c.vels);
};

/**
 * Applies a control mode change (`setControlMode`) and its place, right after the tick's body
 * read. Leaving `DETACHED` enables the body, entering it disables it; `PHYSICS_ONLY` frees the
 * rotations; a place moves the body and starts getting up, as does entering `CONTROLLED` or `HELD`
 * from a mode physics moved the body in. Returns whether the controller moves the body
 * (`CONTROLLED` or `HELD`).
 */
export const applyControlMode = (c: DynamicCharacterContext, step: number) => {
  const { state, internal, body, character } = c;
  const mode = character.controlMode;
  const place = character.controlPlace;
  if (mode === c.appliedControlMode && !place) return isControllerMode(mode);
  const prevMode = c.appliedControlMode;
  c.appliedControlMode = mode;
  character.controlPlace = undefined;
  if (prevMode === 'DETACHED' && mode !== 'DETACHED') body.setEnabled(true);
  switch (mode) {
    case 'PHYSICS_ONLY':
      // Physics alone: free rotations and the body's own (default) angular damping
      state.isGettingUp = false;
      internal.isGettingUpStartStep = -1;
      body.setAngularDamping(0);
      body.lockRotations(false, true);
      body.setEnabledRotations(true, true, true, true);
      break;
    case 'DETACHED':
      if (prevMode !== 'DETACHED') body.setEnabled(false);
      break;
    default:
      // CONTROLLED or HELD: a place, or back from physics, gets up first (the getting-up path
      // locks the rotations at its end); between the two controller modes nothing else changes
      if (place) applyPlace(c, place);
      if (place || !isControllerMode(prevMode)) startGettingUp(c, step);
  }
  return isControllerMode(mode);
};
