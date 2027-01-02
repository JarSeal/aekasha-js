import type { ColliderAPI } from '../../../physics/types/PhysicsColliderTypes';
import type { DynamicCharacterContext, DynamicCharacterGrip } from './DynamicCharacterData';

// Friction by state: the capsules (MAIN, and a body plan's CROUCH collider) grip only while the
// character stands still on walkable ground. A move pushing into a wall, a corner or a slanted
// face makes the contact push back hard every step, and its friction would hold the character up
// there and eat its jump.

/** Sets a capsule's friction and combine rule: its grip, or none (`MIN` makes 0 win over the
 * other collider's friction, unless that one's rule is `MAX`). */
const setGrip = (collider: ColliderAPI, grip: DynamicCharacterGrip, hasGrip: boolean) => {
  collider.setFrictionCombineRule(hasGrip ? grip.rule : 'MIN');
  collider.setFriction(hasGrip ? grip.friction : 0);
};

/**
 * Gives the capsules their grip (the body plan's friction and combine rule) while the character is
 * idle and grounded on walkable ground, or physics alone moves it (tumbling, `PHYSICS_ONLY`, `DETACHED`), and
 * none otherwise. Switches only on a change; the next physics step uses it.
 */
export const updateFriction = (c: DynamicCharacterContext, isControlled: boolean) => {
  const { state, internal } = c;
  const hasGrip =
    !isControlled ||
    state.isTumbling ||
    (state.isGrounded && !state.hasMoveInput && state.groundIsWalkable);
  if (hasGrip === internal.hasGrip) return;
  internal.hasGrip = hasGrip;
  setGrip(c.mainCollider, c.grip.main, hasGrip);
  if (c.crouchCollider) setGrip(c.crouchCollider, c.grip.crouch, hasGrip);
};
