import type {
  CharacterBodyData,
  CharacterBodyPlan,
  CharacterDimensions,
  CharacterProbeDimensions,
} from './CharacterTypes';

/** {@link HUMANOID_CAPSULE}'s sizes (m, in body space: Y up from the body's center). */
export type HumanoidCapsuleDimensions = CharacterDimensions & {
  /** Half the walk capsule's cylinder part (its total height is 2 × (this + radius)). */
  walkHalfHeight: number;
  /** Half the crouch capsule's cylinder part. */
  crouchHalfHeight: number;
  /** Y of the crouch capsule's center: its bottom lines up with the walk capsule's. */
  crouchOffsetY: number;
  /** The wall sensor capsule's radius: `radius` widened by `skinThickness`. */
  wallSensorRadius: number;
  /** Half the wall sensor capsule's cylinder part. */
  wallSensorHalfHeight: number;
  /** Y of the wall sensor's center: lifted, so it never touches the floor under the character. */
  wallSensorOffsetY: number;
  /** The floor sensor ball's radius. */
  floorSensorRadius: number;
  /** Y of the floor sensor's center: `groundDetectorOffset` above the walk capsule's bottom. */
  floorSensorOffsetY: number;
};

const WALL_SENSOR_LIFT = 0.05;
/** The wall cast starts this far (m) above the active capsule's bottom: an edge lower than this is
 * a step to walk up or a ledge to land on, not a wall to slide along. */
const WALL_CAST_STEP_CLEARANCE = 0.25;

/** The probes around a capsule whose center is at `centerY`: the wall cast covers it from the step
 * clearance above its bottom to its top. */
const getCapsuleProbes = (
  halfHeight: number,
  centerY: number,
  wallCastRadius: number,
  radius: number
): CharacterProbeDimensions => {
  const capsuleHalfHeight = halfHeight + radius;
  const castBottomY =
    centerY - capsuleHalfHeight + Math.min(WALL_CAST_STEP_CLEARANCE, capsuleHalfHeight);
  const castTopY = centerY + capsuleHalfHeight;
  return {
    wallCastOffsetY: (castBottomY + castTopY) / 2,
    wallCastHalfHeight: Math.max(0.01, (castTopY - castBottomY) / 2),
    wallCastRadius,
    floorRayLength: halfHeight * 2 + radius * 4,
  };
};

/**
 * An upright capsule body (`bodyKind: 'HUMANOID'`): a walk capsule (`MAIN`), a shorter crouch capsule
 * (`CROUCH`, its bottom where the walk capsule's is), a slightly wider capsule sensor (`WALL_SENSOR`)
 * and a ball sensor at the bottom (`FLOOR_SENSOR`). `height` is the walk capsule's full height,
 * so a capsule mesh of `height` and `radius` matches it.
 */
export const HUMANOID_CAPSULE: CharacterBodyPlan<HumanoidCapsuleDimensions> = {
  bodyKind: 'HUMANOID',

  getDimensions: (d: CharacterBodyData): HumanoidCapsuleDimensions => {
    const walkHalfHeight = Math.max(0, d.height / 2 - d.radius);
    const crouchHalfHeight = Math.max(0, Math.min(d.crouchHeight, d.height) / 2 - d.radius);
    const crouchOffsetY = crouchHalfHeight - walkHalfHeight;
    const wallSensorRadius = d.radius * (1 + d.skinThickness);
    return {
      walkHalfHeight,
      crouchHalfHeight,
      crouchOffsetY,
      wallSensorRadius,
      wallSensorHalfHeight: Math.max(0, walkHalfHeight + d.radius - wallSensorRadius),
      wallSensorOffsetY: WALL_SENSOR_LIFT,
      floorSensorRadius: d.radius * d.groundDetectorRadius,
      floorSensorOffsetY: -(walkHalfHeight + d.radius) + d.groundDetectorOffset,
      standing: getCapsuleProbes(walkHalfHeight, 0, wallSensorRadius, d.radius),
      crouching: getCapsuleProbes(crouchHalfHeight, crouchOffsetY, wallSensorRadius, d.radius),
    };
  },

  getColliders: (dims, d) => [
    {
      role: 'MAIN',
      params: { type: 'CAPSULE', halfHeight: dims.walkHalfHeight, radius: d.radius },
    },
    {
      role: 'CROUCH',
      params: {
        type: 'CAPSULE',
        friction: 0.9,
        halfHeight: dims.crouchHalfHeight,
        radius: d.radius,
        translation: { x: 0, y: dims.crouchOffsetY, z: 0 },
      },
    },
    {
      role: 'WALL_SENSOR',
      params: {
        type: 'CAPSULE',
        halfHeight: dims.wallSensorHalfHeight,
        radius: dims.wallSensorRadius,
        isSensor: true,
        density: 0,
        translation: { x: 0, y: dims.wallSensorOffsetY, z: 0 },
      },
    },
    {
      role: 'FLOOR_SENSOR',
      params: {
        type: 'BALL',
        radius: dims.floorSensorRadius,
        isSensor: true,
        density: 0,
        translation: { x: 0, y: dims.floorSensorOffsetY, z: 0 },
      },
    },
  ],
};
