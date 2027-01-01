// p845 D5: collision and solver groups as group numbers, packed into Rapier's 32 bits. Code calls
// it for ColliderParams' `collisionGroups` / `solverGroups`; the data's `{ memberships, filter }`
// goes through it too (PhysicsObjectData.ts).
// p402 Phase 1: the engine's reserved groups (the top of the 16, taken downward) and the packed
// groups the characters, their probes and the feet's casts use. p406 Phase 1 P5: the ragdolls'.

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

/**
 * The interaction groups the engine names for itself, taken from the top of the 16 (an app's own
 * groups start at 0). `packInteractionGroups` still accepts them: a collider of an app's put in
 * one takes part in what the engine uses it for.
 *
 * - `CHARACTER`: a character's colliders, in this group alone ({@link CHARACTER_COLLISION_GROUPS}),
 *   so the feet's casts can leave every character body out.
 * - `FEET_ONLY`: what a character's feet stand on and its body doesn't touch (the steps under a
 *   ramp a character walks up), {@link FEET_ONLY_COLLISION_GROUPS}.
 * - `BODY_ONLY`: what a character's body walks on and its feet don't see (the ramp over those
 *   steps), {@link BODY_ONLY_COLLISION_GROUPS}.
 * - `RAGDOLL`: a ragdoll's bodies ({@link RAGDOLL_COLLISION_GROUPS}), which no character capsule
 *   meets.
 * @example
 * ```ts
 * // Stairs: the steps for the feet, a ramp through their nosings for the body, the landing for both
 * await createPhysicsEntity({
 *   colliders: [
 *     ...steps.map((step: ColliderParams) => ({
 *       ...step,
 *       collisionGroups: FEET_ONLY_COLLISION_GROUPS,
 *     })),
 *     { ...ramp, collisionGroups: BODY_ONLY_COLLISION_GROUPS },
 *     landing,
 *   ],
 * });
 * ```
 */
export const RESERVED_INTERACTION_GROUPS = {
  CHARACTER: 15,
  FEET_ONLY: 14,
  BODY_ONLY: 13,
  RAGDOLL: 12,
} as const;

// Packed as `packInteractionGroups` packs them (plain expressions: nothing runs at module load)
const ALL_GROUP_BITS = 0xffff;
const CHARACTER_BIT = 1 << RESERVED_INTERACTION_GROUPS.CHARACTER;
const FEET_ONLY_BIT = 1 << RESERVED_INTERACTION_GROUPS.FEET_ONLY;
const BODY_ONLY_BIT = 1 << RESERVED_INTERACTION_GROUPS.BODY_ONLY;
const RAGDOLL_BIT = 1 << RESERVED_INTERACTION_GROUPS.RAGDOLL;

/**
 * A character's colliders' groups (the body plan's, unless its params give their own): in
 * `CHARACTER` alone, interacting with every group but `FEET_ONLY`. A collider with Rapier's
 * default groups (every group, filter every group) meets it as before. Its probes (the floor ray,
 * the wall cast, the stand-up check) cast with the same groups, so they see what the body touches.
 * @remarks An app's collider whose filter names only the app's groups no longer meets a character:
 * add `RESERVED_INTERACTION_GROUPS.CHARACTER` to its filter.
 */
export const CHARACTER_COLLISION_GROUPS: InteractionGroupsAPI =
  ((CHARACTER_BIT << 16) | (ALL_GROUP_BITS & ~FEET_ONLY_BIT)) >>> 0;

/**
 * The groups of what a character's feet stand on and its body doesn't touch (the steps under a
 * {@link BODY_ONLY_COLLISION_GROUPS} ramp): in `FEET_ONLY` alone, interacting with every group, so
 * other bodies land on it and only the characters' filters leave it out.
 */
export const FEET_ONLY_COLLISION_GROUPS: InteractionGroupsAPI =
  ((FEET_ONLY_BIT << 16) | ALL_GROUP_BITS) >>> 0;

/**
 * The groups of what a character's body walks on and its feet don't see (a ramp over steps in
 * {@link FEET_ONLY_COLLISION_GROUPS}): in `BODY_ONLY` alone, interacting with every group, so other
 * bodies meet it too and only the feet's casts leave it out.
 */
export const BODY_ONLY_COLLISION_GROUPS: InteractionGroupsAPI =
  ((BODY_ONLY_BIT << 16) | ALL_GROUP_BITS) >>> 0;

/**
 * A ragdoll's colliders' groups: in `RAGDOLL` alone, interacting with every group but
 * `CHARACTER`, so no character's capsule (its own, held or disabled under it, included) meets a
 * ragdoll, and the characters' floor rays and feet's casts don't stand on one. Everything else
 * does, a collider with Rapier's default groups too.
 * @remarks A `VISUAL` ragdoll's colliders also have a `visualGroup` (`ColliderParams`), which
 * keeps them off every dynamic body but their own ragdoll's: the groups alone don't.
 */
export const RAGDOLL_COLLISION_GROUPS: InteractionGroupsAPI =
  ((RAGDOLL_BIT << 16) | (ALL_GROUP_BITS & ~CHARACTER_BIT)) >>> 0;

/**
 * The query groups of a character's feet's casts: as a character ({@link CHARACTER_COLLISION_GROUPS}'
 * membership, so a collider a character doesn't touch isn't stood on either), seeing every group
 * but `CHARACTER` (no capsule) and `BODY_ONLY` (the ramp over steps).
 * @internal
 */
export const FOOT_CAST_QUERY_GROUPS: InteractionGroupsAPI =
  ((CHARACTER_BIT << 16) | (ALL_GROUP_BITS & ~CHARACTER_BIT & ~BODY_ONLY_BIT)) >>> 0;
