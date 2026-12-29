// The drift's height (p385 L35, L11's stairs smoothing): where the visual stands, by the base
// layer's current AnimState's height mode (`ANIM_HEIGHT`):
// - `BODY`: on its root (the mount's place, a character's capsule's bottom).
// - `GROUND`: on the floor a character's floor ray sees under the root: the plane through the ray's
//   hit along the ground's normal (`CHARACTER_FACT_NUMBER.FLOOR_X`-`Z`, `NORMAL_X`-`Z`, world), its
//   height under the root's centre, while the floor is within the graph's `driftGroundReach` of
//   the capsule's bottom (`FLOOR_GAP`) and the ray hit; otherwise the body's. With the graph's
//   `drift.ground` `FEET` (p402 Phase 2), the lower of its first casting `FOOT_IK`'s feet's floors
//   (their planes' heights under the feet, eased, as the last frame left them: the modifiers run
//   after this) while it's within the reach, else the ray's: on stairs the visual stands on the
//   lower step and the other leg bends to the upper, where the ray's plane under the centre would
//   put it on the ramp between. The dynamic
//   controller's body bounces over steps and hops down slopes (`FloorMotionRapier.test.ts`,
//   `i050`), while the floor under it is steady, so a lag of the body's height would carry the
//   bounce.
// The height (metres up in the world from the root's place) eases toward its target with the
// graph's `driftHeightHalfLife`, so a step's edge (the ray's hit 0.2 m higher) rises smoothly and
// a switch between the modes eases the same way; a settle (the drift's reset) puts it there at
// once. It goes into the presentation's drift move in the root's space, added to the tilt's
// (`DRIFT.MOVE_X`-`Z`, `RootTilt.ts`). Runs after the tilt, on the root's world matrix the drift's
// yaw brought up to date. No double crosses a call.
import { PRESENTATION, type AnimationData } from '../AnimationTypes';
import { ANIM_DRIFT_GROUND, ANIM_HEIGHT } from './AnimGraphCompile';
import { ANIM_MODIFIER, DRIFT, type AnimGraphInstance } from './AnimGraphSeam';
import { CHARACTER_FACT_NUMBER } from './CharacterFacts';
import { IK_PLANE } from './FootModifiers';
import { SYNC_NUMBER, syncNumbers } from './SyncGroups';

/** A plane's normal flatter than this (its up component) has no height under a point */
const MIN_NORMAL_Y = 1e-3;

/** The lower foot's floor `writeLowerFootFloor` found (metres up in the world) */
const lowerFloor = new Float64Array(1);

/** The lower of the first casting `FOOT_IK`'s feet's floors into `lowerFloor[0]`; false when
 * neither foot has one (no such modifier, at weight 0, or before its first frame) */
const writeLowerFootFloor = (instance: AnimGraphInstance) => {
  const { modifiers } = instance;
  for (let m = 0; m < modifiers.length; m++) {
    const { modifier, casts, state } = modifiers[m];
    if (modifier.type !== ANIM_MODIFIER.FOOT_IK || !casts || !state) continue;
    let lower = Infinity;
    for (let side = 0; side < 2; side++) {
      const o = side === 0 ? IK_PLANE.LEFT : IK_PLANE.RIGHT;
      if (state[o + IK_PLANE.HAS] !== 0 && state[o + IK_PLANE.Y] < lower) {
        lower = state[o + IK_PLANE.Y];
      }
    }
    if (lower === Infinity) return false;
    lowerFloor[0] = lower;
    return true;
  }
  return false;
};

/**
 * The drift's height this frame by the base layer's current AnimState's height mode, eased, into
 * the presentation (dirty when it changed). After `updateTilt`.
 * @internal
 */
export const updateHeight = (data: AnimationData, instance: AnimGraphInstance) => {
  const presentation = data.presentation;
  if (!presentation) return;
  const { drift, graph } = instance;
  const base = instance.layers[0];
  const mode = base.layer.states[base.activeStates[base.activeCount - 1]].height;
  if (mode === ANIM_HEIGHT.BODY && drift[DRIFT.HEIGHT] === 0) {
    drift[DRIFT.HAS_HEIGHT] = 1;
    return;
  }
  const e = data.root.matrixWorld.elements;
  const values = presentation.values;
  const numbers = instance.character?.numbers;
  let target = 0;
  if (mode === ANIM_HEIGHT.GROUND && numbers) {
    // Where the visual stands on the body: the capsule's bottom, else the mount's place
    const scale = Math.sqrt(e[4] * e[4] + e[5] * e[5] + e[6] * e[6]);
    const half = numbers[CHARACTER_FACT_NUMBER.HALF_HEIGHT];
    const place = e[13] + (half > 0 ? -half : values[PRESENTATION.Y] * scale);
    const reach = graph.driftGroundReach;
    if (
      graph.driftGround === ANIM_DRIFT_GROUND.FEET &&
      writeLowerFootFloor(instance) &&
      place - lowerFloor[0] <= reach
    ) {
      target = lowerFloor[0] - place;
    } else if (
      numbers[CHARACTER_FACT_NUMBER.FLOOR_HIT] === 1 &&
      numbers[CHARACTER_FACT_NUMBER.FLOOR_GAP] <= reach
    ) {
      // The plane's height under the root's centre
      const nx = numbers[CHARACTER_FACT_NUMBER.NORMAL_X];
      const ny = numbers[CHARACTER_FACT_NUMBER.NORMAL_Y];
      const nz = numbers[CHARACTER_FACT_NUMBER.NORMAL_Z];
      const px = numbers[CHARACTER_FACT_NUMBER.FLOOR_X];
      const pz = numbers[CHARACTER_FACT_NUMBER.FLOOR_Z];
      let floor = numbers[CHARACTER_FACT_NUMBER.FLOOR_Y];
      if (ny > MIN_NORMAL_Y) floor -= (nx * (e[12] - px) + nz * (e[14] - pz)) / ny;
      target = floor - place;
    }
  }
  let height = drift[DRIFT.HEIGHT];
  if (drift[DRIFT.HAS_HEIGHT] === 0) {
    drift[DRIFT.HAS_HEIGHT] = 1;
    height = target;
  } else {
    const dt = syncNumbers[SYNC_NUMBER.DT];
    const halfLife = graph.driftHeightHalfLife;
    height += (target - height) * (dt > 0 ? 1 - Math.pow(2, -dt / halfLife) : 0);
    // Close enough to be there (a tenth of a millimetre): BODY's then costs nothing
    if (Math.abs(target - height) < 1e-4) height = target;
  }
  if (height === drift[DRIFT.HEIGHT]) return;
  drift[DRIFT.HEIGHT] = height;
  // Up in the world, in the root's space: its rotation's inverse (its matrix's second row over its
  // scale), over its scale
  const sx = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
  const sy = e[4] * e[4] + e[5] * e[5] + e[6] * e[6];
  const sz = e[8] * e[8] + e[9] * e[9] + e[10] * e[10];
  drift[DRIFT.HEIGHT_X] = (e[1] * height) / sx;
  drift[DRIFT.HEIGHT_Y] = (e[5] * height) / sy;
  drift[DRIFT.HEIGHT_Z] = (e[9] * height) / sz;
  values[PRESENTATION.DRIFT_X] = drift[DRIFT.MOVE_X] + drift[DRIFT.HEIGHT_X];
  values[PRESENTATION.DRIFT_Y] = drift[DRIFT.MOVE_Y] + drift[DRIFT.HEIGHT_Y];
  values[PRESENTATION.DRIFT_Z] = drift[DRIFT.MOVE_Z] + drift[DRIFT.HEIGHT_Z];
  presentation.dirty = true;
};
