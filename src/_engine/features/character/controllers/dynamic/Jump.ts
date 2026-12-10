import { pushCharacterStepEvent } from '../../CharacterStepEvents';
import { setVec } from './Casts';
import type { DynamicCharacterContext } from './DynamicCharacterData';

// Jumping: the jump (grounded, standing, off the cooldown, its `TAKE_OFF` step event) and the
// jump phase (locomotion state `JUMP`).

/** A jump that hasn't left the ground after this long (ms, eg. under a low ceiling) is over. */
const JUMP_LIFT_OFF_GRACE = 250;

/** The largest `jumpMultiplier` of the floors the floor sensor touches (1 on none). */
const getFloorJumpMultiplier = (c: DynamicCharacterContext) => {
  const multipliers = c.internal.touchingGroundJumpMultipliers;
  let largest = 1;
  for (let i = 0; i < multipliers.length; i++) {
    if (multipliers[i] > largest) largest = multipliers[i];
  }
  return largest;
};

/** Whether the character is still rising in a jump that has left the ground: a floor sensor touch
 * then (an edge brushed on the way up) is no landing, and the move treats it as in the air. Reads
 * the tick's velocity scratch. */
export const isRisingInJump = (c: DynamicCharacterContext) =>
  c.internal.isJumping && c.internal.jumpLeftGround && c.vels[1] > 0;

/** The jump phase (JUMP) lasts until the character stops rising (a floor sensor touch on the way up
 * doesn't end it). */
export const updateJumpPhase = (c: DynamicCharacterContext, step: number, stepMs: number) => {
  const { state, internal } = c;
  if (!internal.isJumping) return;
  if (!state.isGrounded) internal.jumpLeftGround = true;
  if (
    state.isTumbling ||
    (internal.jumpLeftGround && state.relVelocity.y <= 0) ||
    (!internal.jumpLeftGround && (step - internal.jumpStep) * stepMs > JUMP_LIFT_OFF_GRACE)
  ) {
    internal.isJumping = false;
  }
};

/** Whether the character can still jump in the air: within `jumpGraceTime` of leaving walkable
 * ground without a jump (counted from the step it left), once. */
const canGraceJump = (c: DynamicCharacterContext, step: number, stepMs: number) => {
  const { config, internal } = c;
  return (
    config.jumpGraceTime > 0 &&
    !internal.graceJumpUsed &&
    !internal.isJumping &&
    internal.isFallingStartStep >= 0 &&
    (step - internal.isFallingStartStep) * stepMs <= config.jumpGraceTime
  );
};

/** Jumps when the intent asks for it, the character is grounded on walkable ground (or stairs), or
 * still within its grace time of leaving it (`jumpGraceTime`), standing, and the cooldown is over: the vertical speed becomes `jumpAmount` over the body's mass,
 * times the floor's `jumpMultiplier`, plus a moving platform's vertical speed. Set, never added:
 * the speed the body already has (a box rebounding under it) never makes a jump higher. Last in
 * the tick, so no setLinvel of the tick overwrites it (the WORKER_THREAD commands replay in
 * order). Updates the velocity scratch. */
export const tryJump = (
  c: DynamicCharacterContext,
  wantsJump: boolean,
  isControlled: boolean,
  step: number,
  stepMs: number
) => {
  const { state, config, internal } = c;
  if (
    wantsJump &&
    isControlled &&
    !state.isTumbling &&
    // Not off ground too steep to walk (a stairs' ramp collider counts as walkable)
    ((state.isGrounded && (state.groundIsWalkable || state.isOnStairs)) ||
      (!state.isGrounded && canGraceJump(c, step, stepMs))) &&
    !state.isCrouching &&
    (internal.jumpStep < 0 || (step - internal.jumpStep) * stepMs > config.jumpCooldown)
  ) {
    const { vels } = c;
    vels[1] =
      (config.jumpAmount / c.mass) * getFloorJumpMultiplier(c) + internal.currentPlatformVelocity.y;
    c.body.setLinvel(setVec(vels[0], vels[1], vels[2]), true);
    if (!state.isGrounded) internal.graceJumpUsed = true;
    internal.jumpStep = step;
    internal.isJumping = true;
    internal.jumpLeftGround = false;
    pushCharacterStepEvent(state.events, 'TAKE_OFF', step, vels[1], state.locomotionState);
  }
};
