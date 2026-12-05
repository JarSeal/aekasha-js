// p845 D5: collision and solver groups as group numbers, packed into Rapier's 32 bits. Code calls
// it for ColliderParams' `collisionGroups` / `solverGroups`; the data's `{ memberships, filter }`
// goes through it too (PhysicsObjectData.ts).

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- ColliderAPI: the JSDoc's {@link ColliderAPI.setCollisionGroups} resolves through it
import type { ColliderAPI, InteractionGroupsAPI } from './types/PhysicsColliderTypes';

/** The groups' bits, each group 0-15 */
const toGroupBits = (groups: readonly number[], name: string) => {
  let bits = 0;
  for (const group of groups) {
    if (!Number.isInteger(group) || group < 0 || group > 15) {
      throw new RangeError(`packInteractionGroups: a ${name} group must be 0-15, got ${group}.`);
    }
    bits |= 1 << group;
  }
  return bits;
};

/**
 * Packs a collider's groups into the number `ColliderParams`' `collisionGroups` and
 * `solverGroups` take (and {@link ColliderAPI.setCollisionGroups}): the groups it's in, and the
 * groups it interacts with. Two colliders interact only when each is in a group the other's
 * `filter` has. A group listed twice counts once; an empty list is no group.
 * @param memberships the groups (0-15) the collider is in
 * @param filter the groups (0-15) it interacts with
 * @returns the groups packed: `memberships` in the high 16 bits, `filter` in the low 16
 * @throws RangeError for a group that isn't an integer from 0 to 15
 * @example
 * ```ts
 * // Group 1 is the player, group 2 the pickups: a pickup's sensor sees only the player
 * const PLAYER = 1;
 * const PICKUPS = 2;
 * await createPhysicsEntity({
 *   body: { rigidType: 'FIXED', translation: { x: 0, y: 1, z: 4 } },
 *   colliders: [
 *     {
 *       type: 'BALL',
 *       radius: 0.5,
 *       isSensor: true,
 *       collisionGroups: packInteractionGroups([PICKUPS], [PLAYER]),
 *     },
 *   ],
 * });
 * ```
 */
export const packInteractionGroups = (
  memberships: readonly number[],
  filter: readonly number[]
): InteractionGroupsAPI =>
  // `>>> 0`: group 15's membership bit is the sign bit, and Rapier's getters return it unsigned
  ((toGroupBits(memberships, 'memberships') << 16) | toGroupBits(filter, 'filter')) >>> 0;
