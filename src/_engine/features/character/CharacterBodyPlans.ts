import type {
  CharacterBodyData,
  CharacterBodyPlan,
  CharacterCrouchPose,
  CharacterDimensions,
  CharacterProbeDimensions,
} from './CharacterTypes';

/** {@link HUMANOID_CAPSULE}'s sizes (m, in body space: Y up from the body's center). */
export type HumanoidCapsuleDimensions = CharacterDimensions & {
  /** Half the walk capsule's cylinder part (its total height is 2 × (this + radius)). */
  walkHalfHeight: number;
  /** Half the cylinder part of an upright capsule `crouchHeight` tall (the crouching probes'
   * size). */
  crouchHalfHeight: number;
  /** Y of that upright crouch capsule's center: its bottom lines up with the walk capsule's. */
  crouchOffsetY: number;
  /** Y of the crouch's pivot: the walk capsule's bottom sphere's center. */
  crouchPivotY: number;
  /** How far (radians) the walk capsule leans forward crouched, so its top is at `crouchHeight`:
   * acos((crouchHeight − 2 × radius) / (height − 2 × radius)), at most π/2. */
  crouchTiltAngle: number;
  /** The share of the lean's forward reach of the walk capsule's middle that it moves back
   * (`crouchBalance`, 0..1). */
  crouchBalance: number;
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
/**
 * The wall cast starts this far (m) above the active capsule's bottom: an edge lower than this is
 * a step to walk up or a ledge to land on, not a wall to slide along. The dynamic controller's
 * cast of a leaning crouch keeps it too.
 * @internal
 */
export const WALL_CAST_STEP_CLEARANCE = 0.25;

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

/** The tilt angle that brings a capsule's top from `height` down to `crouchHeight` when it leans
 * about its bottom sphere's center (0 when it can't lean: no cylinder part, or `crouchHeight` not
 * lower). */
const getCrouchTiltAngle = (d: CharacterBodyData) => {
  const axisLength = d.height - 2 * d.radius;
  if (axisLength <= 0) return 0;
  const cos = (Math.min(d.crouchHeight, d.height) - 2 * d.radius) / axisLength;
  return Math.acos(Math.max(0, Math.min(1, cos)));
};

/**
 * An upright capsule body (`bodyKind: 'HUMANOID'`): a walk capsule (`MAIN`), a slightly wider
 * capsule sensor (`WALL_SENSOR`) and a ball sensor at the bottom (`FLOOR_SENSOR`). `height` is the
 * walk capsule's full height, so a capsule mesh of `height` and `radius` matches it. Crouching
 * leans the walk capsule and the wall sensor forward (+X, the facing at yaw 0) about the capsule's
 * bottom sphere's center until its top is at `crouchHeight` (`getCrouchPose`).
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
      crouchPivotY: -walkHalfHeight,
      crouchTiltAngle: getCrouchTiltAngle(d),
      crouchBalance: Math.max(0, Math.min(1, d.crouchBalance)),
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

  getCrouchPose: (dims, blend, out: CharacterCrouchPose) => {
    out.pivot.x = 0;
    out.pivot.y = dims.crouchPivotY;
    out.pivot.z = 0;
    // About the body's Z axis, negative: +Y leans toward +X (forward)
    const angle = dims.crouchTiltAngle * Math.max(0, Math.min(1, blend));
    out.rotation.x = 0;
    out.rotation.y = 0;
    out.rotation.z = Math.sin(-angle / 2);
    out.rotation.w = Math.cos(-angle / 2);
    // Back (−X) by the balance's share of how far the lean takes the capsule's middle forward
    out.translation.x = -dims.crouchBalance * dims.walkHalfHeight * Math.sin(angle);
    out.translation.y = 0;
    out.translation.z = 0;
    return out;
  },
};
