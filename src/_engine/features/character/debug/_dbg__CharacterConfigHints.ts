/**
 * Input hints for the Character state window's configuration editors: the dynamic character's
 * configuration keys (`DynamicCharacterConfig`). Optional: the window works with any controller's
 * keys, and a key missing here gets {@link DEFAULT_CONFIG_KEY_HINT}.
 */

export type ConfigKeyHint = {
  /** ArrowUp/ArrowDown step (Shift: ×10). In degrees for a `deg` key. */
  step: number;
  /** Clamps a committed value. In degrees for a `deg` key. */
  min?: number;
  max?: number;
  /** Shown after the input (eg. `'ms'`, `'m/s'`). */
  unit?: string;
  /** The value is in radians, but edited in degrees. */
  deg?: boolean;
  /** A tooltip line: what the key does (from its JSDoc), and when an edit takes effect. */
  note?: string;
};

export const DEFAULT_CONFIG_KEY_HINT: ConfigKeyHint = { step: 0.01 };

const NEXT_TUMBLE = 'An edit applies from the next tumble.';
const NEXT_WALL_CAST = 'An edit applies from the next wall cast.';

const CONFIG_KEY_HINTS: Record<string, ConfigKeyHint> = {
  height: {
    step: 0.05,
    min: 0.1,
    unit: 'm',
    note: 'Standing height, from the capsule bottom to its top.',
  },
  radius: { step: 0.05, min: 0.05, unit: 'm', note: 'Capsule radius.' },
  crouchHeight: {
    step: 0.05,
    min: 0.1,
    unit: 'm',
    note: "Crouching height, from the capsule's bottom to its top (the leaning capsule's).",
  },
  crouchBalance: {
    step: 0.05,
    min: 0,
    max: 1,
    note: "How far the body moves back as it crouches: the share of the lean's forward reach of its middle (0: the feet stay, 1: its middle stays over where it stood).",
  },
  crouchTransitionTime: {
    step: 10,
    min: 0,
    unit: 'ms',
    note: 'How long crouching down or standing up takes (the capsule leaning forward or back). 0: at once.',
  },
  skinThickness: {
    step: 0.01,
    min: 0,
    unit: '×r',
    note: 'How much wider than the capsule the wall sensor is, as a fraction of radius.',
  },
  groundDetectorOffset: {
    step: 0.01,
    unit: 'm',
    note: "Height of the floor sensor's center above the capsule's bottom.",
  },
  groundDetectorRadius: {
    step: 0.05,
    min: 0,
    unit: '×r',
    note: 'Floor sensor radius, as a fraction of radius.',
  },
  tumblingGroundSpeedThreshold: {
    step: 0.5,
    min: 0,
    unit: 'm/s',
    note: 'Relative speed above which landing starts tumbling.',
  },
  tumblingWallSpeedThreshold: {
    step: 0.5,
    min: 0,
    unit: 'm/s',
    note: 'Relative horizontal speed above which touching a wall starts tumbling.',
  },
  tumblingMinTime: {
    step: 100,
    min: 0,
    unit: 'ms',
    note: 'Minimum tumbling time before getting up.',
  },
  tumblingEndMinVelo: {
    step: 0.1,
    min: 0,
    unit: 'm/s',
    note: 'Tumbling can end only below this relative speed.',
  },
  tumblingEndMinAngVelo: {
    step: 0.1,
    min: 0,
    unit: 'rad/s',
    note: 'Tumbling can end only below this angular speed.',
  },
  tumblingMaxAngVelo: {
    step: 0.1,
    min: 0,
    unit: 'rad/s',
    note: 'Max angular speed while tumbling.',
  },
  tumblingAngularDamping: {
    step: 0.1,
    min: 0,
    note: `The body's angular damping while tumbling.\n${NEXT_TUMBLE}`,
  },
  gettingUpDuration: { step: 50, min: 1, unit: 'ms', note: 'How long getting up takes.' },
  gettingUpAngularDamping: {
    step: 1,
    min: 0,
    note: "The body's angular damping while getting up.",
  },
  gettingUpMaxAngVelo: {
    step: 0.1,
    min: 0,
    unit: 'rad/s',
    note: 'Max angular speed while getting up.',
  },
  gettingUpTorque: {
    step: 0.01,
    min: 0,
    note: 'Strength of the uprighting torque impulse (per radian off upright), once fully eased in.',
  },
  rotateSpeed: {
    step: 0.1,
    min: 0,
    unit: 'rad/s',
    note: 'Turn speed, for turn input and for turning toward a yaw or the move direction.',
  },
  turnToMoveDirection: {
    step: 1,
    note: "Turn toward the move direction while moving. The intent's turn and faceYaw override it.",
  },
  turnToLastMoveDirection: {
    step: 1,
    note: 'With turnToMoveDirection: a move that stops early is turned all the way (a tap turns fully); off, the character turns only while the move lasts. The player brains read it at the release.',
  },
  maxVelocity: { step: 0.1, min: 0, unit: 'm/s', note: 'Max walking speed.' },
  maxWalkableAngle: {
    step: 1,
    min: 0,
    max: 90,
    unit: '°',
    deg: true,
    note: 'Steepest walkable slope (stored in radians, edited in degrees): no jump from steeper ground, which is also a wall to the wall cast.',
  },
  minSlidingVelocity: {
    step: 0.1,
    min: 0,
    unit: 'm/s',
    note: 'Speed above which a grounded character without move input is sliding.',
  },
  moveYOffset: {
    step: 0.01,
    unit: 'm/s',
    note: 'Upward velocity added to grounded moves (eg. 0.15 climbs steeper slopes).',
  },
  jumpAmount: {
    step: 0.1,
    min: 0,
    note: "Jump impulse: the take-off speed is it over the body mass, times a trampoline floor's jumpMultiplier.",
  },
  jumpCooldown: { step: 10, min: 0, unit: 'ms', note: 'Minimum time between jumps.' },
  jumpGraceTime: {
    step: 10,
    min: 0,
    unit: 'ms',
    note: 'How long after leaving walkable ground without a jump the character can still jump, once (coyote time). 0: only from the ground.',
  },
  airControl: {
    step: 0.05,
    min: 0,
    max: 1,
    unit: '×',
    note: 'How much of the ground acceleration (accumulateVeloPerInterval) the character has off the ground or falling: 0 keeps the take-off velocity (it still turns), 1 steers as on the ground.',
  },
  accumulateVeloPerInterval: {
    step: 1,
    min: 0,
    unit: 'm/s²',
    note: 'How fast a move changes the horizontal velocity, turning and slowing included (× airControl in the air, × 1 + crouchingMultiplier crouched).',
  },
  isFallingThreshold: {
    step: 50,
    min: 0,
    unit: 'ms',
    note: 'How long the character can be off the ground before it is falling (isFalling).',
  },
  runningMultiplier: {
    step: 0.05,
    min: 0,
    unit: '×',
    note: 'Max speed multiplier while running.',
  },
  crouchingMultiplier: {
    step: 0.05,
    min: 0,
    unit: '×',
    note: 'Max speed multiplier while crouching (the acceleration gets 1 + this).',
  },
  keepMovingAfterJumpThreshold: {
    step: 0.5,
    unit: 'm/s',
    note: "A landing with move input zeroes the vertical speed when it's above this, so the move goes on at once (-10: every landing slower than 10 m/s down; a touch while rising in a jump never is).",
  },
  wallMicroPush: {
    step: 0.01,
    min: 0,
    unit: 'm/s',
    note: 'Speed away from a wall added to a move the wall slide redirects: breaks the contact whose friction would hold the character up.',
  },
  wallNormalMaxY: {
    step: 0.05,
    min: 0,
    max: 1,
    note: `A wall cast hit is a wall only when its normal's |y| is at most this (0.7: steeper than about 46°) or cos(maxWalkableAngle) (a slope too steep to walk is always a wall); flatter ones are floors, ceilings or slopes.\n${NEXT_WALL_CAST}`,
  },
  wallCastDistance: {
    step: 0.05,
    min: 0,
    unit: 'm',
    note: `How far the wall cast looks along the move (every step with a move; the slide takes only a wall that step reaches).\n${NEXT_WALL_CAST}`,
  },
  slopeSlideSpeed: {
    step: 1,
    min: 0,
    unit: 'm/s²',
    note: 'Downhill acceleration on unwalkable slopes, up to maxVelocity.',
  },
  fallStateDelay: {
    step: 10,
    min: 0,
    unit: 'ms',
    note: 'How long the character must be off the ground, without a jump, before its locomotion state is FALL.',
  },
};

/** The key's hints, or the generic ones (no clamping). */
export const getConfigKeyHint = (key: string): ConfigKeyHint =>
  Object.prototype.hasOwnProperty.call(CONFIG_KEY_HINTS, key)
    ? CONFIG_KEY_HINTS[key]
    : DEFAULT_CONFIG_KEY_HINT;
