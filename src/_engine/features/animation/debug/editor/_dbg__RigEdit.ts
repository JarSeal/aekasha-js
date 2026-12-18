// p387 Phase 2 (section 2)
/**
 * The animation editor's edits of a rig, pure: a bone's role (one role a bone; a role another bone
 * has moves to it), the roles found by the bones' names that the rig lacks (`guessBoneRoles`, only
 * for roles and bones without one), and its sockets: a new one at a bone (by its role when it has
 * one, so the socket follows the role onto another rig's bone), a rename keeping their order, the
 * bone or role one names, and the select's choices. Each returns the new value; the Skeleton tab's
 * rig items write it through `editAsset`.
 */
import type { RigSocketDef } from '../../AnimationTypes';
import { BONE_ROLES, type BoneRole, type BoneRoleMap } from '../../graph/AnimGraphTypes';
import { type GuessBone, guessBoneRoles } from '../_dbg__GuessBoneRoles';

/** A rig's sockets by name. */
export type RigSockets = Readonly<Record<string, RigSocketDef>>;

/** A select's choice. */
export type RigOption = { label: string; value: string };

/** The role a bone has in a rig (the first in `BONE_ROLES`' order), null for none. */
export const getBoneRole = (roles: BoneRoleMap | undefined, bone: string): BoneRole | null =>
  BONE_ROLES.find((role) => roles?.[role] === bone) ?? null;

/** Every role a bone has. */
export const getBoneRoles = (roles: BoneRoleMap | undefined, bone: string): BoneRole[] =>
  BONE_ROLES.filter((role) => roles?.[role] === bone);

/** The role select's choices: none, then every role with the bone that has it (`HIPS · pelvis`). */
export const getRoleOptions = (roles: BoneRoleMap | undefined): RigOption[] => [
  { label: 'None', value: '' },
  ...BONE_ROLES.map((role) => ({
    label: roles?.[role] ? `${role} · ${roles[role]}` : role,
    value: role,
  })),
];

/**
 * A rig's roles with a bone given one role: its other roles taken off, the role moved to it from a
 * bone that had it; null takes the bone's roles off. The map keeps its order, a new role last.
 */
export const setBoneRole = (
  roles: BoneRoleMap | undefined,
  bone: string,
  role: BoneRole | null
): BoneRoleMap => {
  const next: BoneRoleMap = {};
  for (const [key, name] of Object.entries(roles ?? {}) as [BoneRole, string][]) {
    if (name !== bone && key !== role) next[key] = name;
    else if (key === role) next[key] = bone;
  }
  if (role) next[role] = bone;
  return next;
};

/**
 * The roles found by the bones' names that the rig doesn't have, each on a bone that has none: what
 * "Find roles by name" adds.
 */
export const findMissingRoles = (
  roles: BoneRoleMap | undefined,
  bones: readonly GuessBone[]
): BoneRoleMap => {
  const taken = new Set(Object.values(roles ?? {}));
  const found: BoneRoleMap = {};
  for (const [role, bone] of Object.entries(guessBoneRoles(bones)) as [BoneRole, string][]) {
    if (!roles?.[role] && !taken.has(bone)) found[role] = bone;
  }
  return found;
};

/** The bone a socket is on, by name: its `bone`, else its role's; null for a role the rig lacks. */
export const getSocketBone = (roles: BoneRoleMap | undefined, socket: RigSocketDef) =>
  socket.bone ?? (socket.role ? roles?.[socket.role] : undefined) ?? null;

/** A socket's place as the select has it: `role:<ROLE>` or `bone:<name>` (`bone` over `role`). */
export const getSocketTarget = ({ bone, role }: RigSocketDef) =>
  bone !== undefined ? `bone:${bone}` : `role:${role}`;

/**
 * The socket place select's choices: the roles the rig has (`RIGHT_HAND · hand_r`), which follow
 * the role onto any rig's bone, then the bones by name.
 */
export const getSocketTargetOptions = (
  roles: BoneRoleMap | undefined,
  bones: readonly string[]
): RigOption[] => [
  ...BONE_ROLES.filter((role) => roles?.[role]).map((role) => ({
    label: `${role} · ${roles![role]}`,
    value: `role:${role}`,
  })),
  ...bones.map((bone) => ({ label: bone, value: `bone:${bone}` })),
];

/** A socket on another place (a select's value): its `role` or `bone`, the other taken off. */
export const setSocketTarget = (socket: RigSocketDef, target: string): RigSocketDef => {
  const { role: _, bone: __, ...rest } = socket;
  const at = target.indexOf(':');
  const value = target.slice(at + 1);
  return target.slice(0, at) === 'role'
    ? { role: value as BoneRole, ...rest }
    : { bone: value, ...rest };
};

/** A new socket on a bone: by its role when it has one, at the bone's origin. */
export const createSocketAt = (roles: BoneRoleMap | undefined, bone: string): RigSocketDef => {
  const role = getBoneRole(roles, bone);
  return role ? { role } : { bone };
};

/** A socket's name: a letter, then letters, digits, - or _ (as a slot's, a script names it). */
const SOCKET_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;

/** Why a socket can't take a name, null when it can (its own name included). */
export const getSocketNameError = (sockets: RigSockets | undefined, name: string, own?: string) => {
  if (!name) return 'A socket needs a name';
  if (!SOCKET_NAME.test(name)) return 'A socket’s name is a letter, then letters, digits, - or _';
  if (name !== own && sockets && name in sockets) return `The rig has a socket “${name}”`;
  return null;
};

/** A name no socket has: `base`, else `base2`, `base3`, … */
export const getNewSocketName = (sockets: RigSockets | undefined, base: string) => {
  let name = base;
  for (let n = 2; sockets && name in sockets; n++) name = `${base}${n}`;
  return name;
};

/** A new socket's name: the bone's role in camel case (`rightHand`), else `socket`. */
export const getSocketBaseName = (roles: BoneRoleMap | undefined, bone: string) => {
  const role = getBoneRole(roles, bone);
  if (!role) return 'socket';
  const [first, ...rest] = role.toLowerCase().split('_');
  return first + rest.map((word) => word[0].toUpperCase() + word.slice(1)).join('');
};

/** The sockets with one renamed, in their order. */
export const renameSocket = (sockets: RigSockets, from: string, to: string) =>
  Object.fromEntries(
    Object.entries(sockets).map(([name, socket]) => [name === from ? to : name, socket])
  );
