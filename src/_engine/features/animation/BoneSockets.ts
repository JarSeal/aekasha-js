// Bone sockets (p386 U11): an entity attached to an animated instance's bone, placed each frame
// right after the animation (`boneSocketSystem` at `APP_RENDER_SYNC_ORDER.BONE_SOCKETS`, through
// the writer this module sets at its first attach: the install can't import three's maths): its
// Object3D and `TRANSFORM` at the bone's world matrix × the offset, taken into its parent's space,
// as a piece is posed. Presentation, on the animation clock: an entity with a physics body is
// refused. A rig's named sockets (its `*.rig.json`'s `sockets`) put one item on every rig, each
// rig's offset its own.
import * as THREE from 'three/webgpu';
import { getECSWorld, type ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { lwarn } from '../../utils/Logger';
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the JSDoc's {@link} (TypeDoc resolves a name in scope)
import type { getBoneIndex } from './AnimationPlayer';
import { getBoneSocketList, setBoneSocketWriter, type BoneSocketList } from './AnimationSystem';
import type {
  AnimationData,
  BoneSocketData,
  BoneSocketOffset,
  RigSocketDef,
} from './AnimationTypes';
import { findSceneRigRoles, findSceneRigSockets } from './graph/AnimGraphSceneData';
import type { BoneRole, BoneRoleMap } from './graph/AnimGraphTypes';

/** {@link attachToBone}'s options: the instance, and one of `socket`, `role` or `bone`. */
export type AttachToBoneOptions = {
  /** The animated instance's entity (its `ANIMATION` root: `spawnImportedAsset`'s
   * `animationEntityId`). */
  instance: number;
  /** A socket of the instance's rig by name (its import's `*.rig.json`'s `sockets`, in the scene's
   * data): its bone and its offset. */
  socket?: string;
  /** A bone by humanoid role (the instance's graph's roles, else its import's rig's). */
  role?: BoneRole;
  /** A bone by its name in the file, or its index ({@link getBoneIndex}). */
  bone?: string | number;
  /** Where on the bone, after the socket's own offset (an item's grip on a shared socket). */
  offset?: BoneSocketOffset;
  /** The ECS world. Default: the default world. */
  world?: ECSWorld;
};

const DEG_TO_RAD = Math.PI / 180;

const composed = new THREE.Matrix4();
const part = new THREE.Matrix4();
const partPosition = new THREE.Vector3();
const partRotation = new THREE.Quaternion();
const partScale = new THREE.Vector3();
const partEuler = new THREE.Euler();

/** An offset's matrix into `out` */
const composeOffset = (out: THREE.Matrix4, { position, rotation, scale }: BoneSocketOffset) => {
  partPosition.set(position?.x ?? 0, position?.y ?? 0, position?.z ?? 0);
  partEuler.set(
    (rotation?.x ?? 0) * DEG_TO_RAD,
    (rotation?.y ?? 0) * DEG_TO_RAD,
    (rotation?.z ?? 0) * DEG_TO_RAD,
    'XYZ'
  );
  partRotation.setFromEuler(partEuler);
  const s = scale ?? 1;
  partScale.set(s, s, s);
  return out.compose(partPosition, partRotation, partScale);
};

/** The socket's offset × the call's into `composed`; false for neither */
const composeOffsets = (
  socketOffset: BoneSocketOffset | undefined,
  offset: BoneSocketOffset | undefined
) => {
  if (!socketOffset && !offset) return false;
  composed.identity();
  if (socketOffset) composed.multiply(composeOffset(part, socketOffset));
  if (offset) composed.multiply(composeOffset(part, offset));
  return true;
};

/** The socket's offset × the call's, as 16 floats; null for neither */
const getOffsetArray = (
  socketOffset: BoneSocketOffset | undefined,
  offset: BoneSocketOffset | undefined
) => (composeOffsets(socketOffset, offset) ? Float32Array.from(composed.elements) : null);

// p401 Phase 3
/**
 * The socket's offset × the call's written into `out` at `at` (16 floats, column-major), as an
 * attachment's: false (`out` untouched) for neither. Allocates nothing.
 * @internal
 */
export const writeSocketOffset = (
  socketOffset: BoneSocketOffset | undefined,
  offset: BoneSocketOffset | undefined,
  out: Float64Array,
  at: number
) => {
  if (!composeOffsets(socketOffset, offset)) return false;
  const e = composed.elements;
  for (let i = 0; i < 16; i++) out[at + i] = e[i];
  return true;
};

/**
 * The bone a socket, role or bone (exactly one) names on an instance, with its socket's offset,
 * or why there's none: `attachToBone`'s and an IK target's lookup.
 * @internal
 */
export const resolveSocketBone = (
  data: AnimationData,
  { socket, role, bone }: Pick<AttachToBoneOptions, 'socket' | 'role' | 'bone'>
): { bone: number; name: string; socketOffset?: RigSocketDef } | string => {
  const given = (socket !== undefined ? 1 : 0) + (role !== undefined ? 1 : 0);
  if (given + (bone !== undefined ? 1 : 0) !== 1) return 'give one of socket, role or bone';
  const { importId, rig } = data;
  const roles = () => data.graph?.roles ?? findSceneRigRoles(importId);
  if (typeof bone === 'number') {
    return Number.isInteger(bone) && bone >= 0 && bone < rig.names.length
      ? { bone, name: rig.names[bone] }
      : `no bone ${bone} in the rig (${rig.names.length} bones)`;
  }
  let name = bone;
  let socketOffset: RigSocketDef | undefined;
  if (socket !== undefined) {
    socketOffset = findSceneRigSockets(importId)?.[socket];
    if (!socketOffset) {
      return `the import "${importId}" has no socket "${socket}" (its *.rig.json's sockets, the rig listed in the scene's data)`;
    }
    name = socketOffset.bone ?? (socketOffset.role && roles()?.[socketOffset.role]);
    if (!name) return `the socket "${socket}"'s role ${socketOffset.role} isn't in the rig's roles`;
  } else if (role !== undefined) {
    name = roles()?.[role];
    if (!name) return `the role ${role} isn't in the instance's roles (its graph's or its rig's)`;
  }
  const index = name === undefined ? -1 : rig.names.indexOf(name);
  if (index < 0) return `the import "${importId}"'s rig has no bone "${name}"`;
  return { bone: index, name: socket ?? name ?? '', socketOffset };
};

const boneMatrix = new THREE.Matrix4();
const offsetMatrix = new THREE.Matrix4();
const parentInverse = new THREE.Matrix4();

/**
 * Places each attachment at its bone from its instance's current pose (the socket system's
 * writer): its Object3D (the matrix decomposed) and its `TRANSFORM`, in its parent's space.
 * @internal
 */
export const writeBoneSockets = (world: ECSWorld, { entityIds, data }: BoneSocketList) => {
  const instances = world.getStorage(ComponentType.ANIMATION);
  const objects = world.getStorage(ComponentType.OBJECT3D);
  const store = world.getTypedTransformStore();
  const transforms = store ? null : world.getStorage(ComponentType.TRANSFORM);
  for (let i = 0; i < entityIds.length; i++) {
    const entityId = entityIds[i];
    const socket = data[i];
    const instance = instances.get(socket.instanceId);
    const object = objects.get(entityId)?.value;
    if (!instance || !object) continue;
    const { skinFrame } = instance;
    skinFrame.updateWorldMatrix(true, false);
    boneMatrix
      .fromArray(instance.worldMatrices, socket.bone * 16)
      .premultiply(skinFrame.matrixWorld);
    if (socket.offset) boneMatrix.multiply(offsetMatrix.fromArray(socket.offset));
    const { parent } = object;
    if (parent) {
      parent.updateWorldMatrix(true, false);
      boneMatrix.premultiply(parentInverse.copy(parent.matrixWorld).invert());
    }
    object.matrix.copy(boneMatrix);
    object.matrix.decompose(object.position, object.quaternion, object.scale);
    const { position: p, quaternion: q, scale: sc } = object;
    if (store) {
      const slot = store.getSlot(entityId);
      if (slot === -1) continue;
      store.setPosition(slot, p.x, p.y, p.z);
      store.setQuaternion(slot, q.x, q.y, q.z, q.w);
      store.setScale(slot, sc.x, sc.y, sc.z);
      continue;
    }
    const transform = transforms?.get(entityId);
    if (!transform) continue;
    transform.position.copy(p);
    transform.quaternion.copy(q);
    transform.scale.copy(sc);
    transform.setDirty();
  }
};

/**
 * Attaches an entity to an animated instance's bone: from then on its pose is the bone's × the
 * offset every frame, written right after the animation (its Object3D and `TRANSFORM`, in its
 * parent's space), so a weapon stays in the hand whatever the clips do. Name the bone by a socket
 * of the instance's rig (its `*.rig.json`'s `sockets`: one item on every rig, each rig's offset
 * its own), by role or by name. Attaching it again moves it to the new bone; the instance's
 * removal detaches it where it was.
 * @returns false (warned) for an entity that isn't alive, has no Object3D or has a physics body
 * (an attachment is presentation, on the animation clock), an instance that isn't an animated
 * instance, or a socket, role or bone it can't find
 * @example
 * ```ts
 * import { attachToBone } from 'aekasha/animation';
 *
 * // In the hand on any rig whose *.rig.json names the socket weaponR:
 * attachToBone(pistol, { instance: hero, socket: 'weaponR' });
 * // Into the holster, by the bone's role and an offset of its own:
 * attachToBone(pistol, {
 *   instance: hero,
 *   role: 'HIPS',
 *   offset: { position: { x: -0.18, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 90 } },
 * });
 * ```
 */
export const attachToBone = (entityId: number, opts: AttachToBoneOptions) => {
  const world = opts.world ?? getECSWorld();
  const why = (reason: string) => {
    lwarn(`attachToBone: entity ${entityId} not attached: ${reason}.`);
    return false;
  };
  if (!world.isAlive(entityId) || !world.getComponent(entityId, ComponentType.OBJECT3D)) {
    return why("it isn't alive or has no Object3D");
  }
  if (world.hasComponent(entityId, ComponentType.TAG_IS_PHYSICS_OBJECT)) {
    return why('it has a physics body (an attachment follows the animation, not the simulation)');
  }
  if (entityId === opts.instance) return why("it's the instance itself");
  const instance = world.getComponent(opts.instance, ComponentType.ANIMATION);
  if (!instance) return why(`entity ${opts.instance} isn't an animated instance (no ANIMATION)`);
  const target = resolveSocketBone(instance, opts);
  if (typeof target === 'string') return why(target);
  const socket: BoneSocketData = {
    instanceId: opts.instance,
    bone: target.bone,
    name: target.name,
    offset: getOffsetArray(target.socketOffset, opts.offset),
  };
  setBoneSocketWriter(writeBoneSockets);
  world.addComponent(entityId, ComponentType.BONE_SOCKET, socket);
  // Placed now too, so a call after this frame's socket system doesn't draw it a frame elsewhere
  writeBoneSockets(world, { entityIds: [entityId], data: [socket] });
  return true;
};

/**
 * Detaches an entity from its bone ({@link attachToBone}): it stays where it was last placed.
 * @returns whether it was attached
 */
export const detachFromBone = (entityId: number, world?: ECSWorld) => {
  const ecsWorld = world ?? getECSWorld();
  if (!ecsWorld.hasComponent(entityId, ComponentType.BONE_SOCKET)) return false;
  ecsWorld.removeComponent(entityId, ComponentType.BONE_SOCKET);
  return true;
};

/**
 * The entities attached to an instance's bones, with their bones (the debugger's list).
 * @internal
 */
export const listInstanceAttachments = (instanceId: number, world: ECSWorld) => {
  const { entityIds, data } = getBoneSocketList(world);
  const attachments: { entityId: number; socket: BoneSocketData }[] = [];
  for (let i = 0; i < entityIds.length; i++) {
    if (data[i].instanceId === instanceId) {
      attachments.push({ entityId: entityIds[i], socket: data[i] });
    }
  }
  return attachments;
};

/**
 * The named sockets of an instance's rig it can resolve, each its bone and its offset's 16 floats
 * (the skeleton drawings'): of the import's rig in the scene's data, or of `rig` (the animation
 * editor's, of the project's).
 * @internal
 */
export const resolveRigSockets = (
  data: AnimationData,
  rig?: { roles?: BoneRoleMap; sockets?: Readonly<Record<string, RigSocketDef>> }
) => {
  const { importId, rig: bones } = data;
  const sockets = rig ? rig.sockets : findSceneRigSockets(importId);
  const roles = rig?.roles ?? data.graph?.roles ?? findSceneRigRoles(importId);
  const resolved: { name: string; bone: number; offset: Float32Array }[] = [];
  for (const [name, socket] of Object.entries(sockets ?? {})) {
    const boneName = socket.bone ?? (socket.role && roles?.[socket.role]);
    const bone = boneName === undefined ? -1 : bones.names.indexOf(boneName);
    if (bone < 0) continue;
    resolved.push({ name, bone, offset: getOffsetArray(socket, undefined)! });
  }
  return resolved;
};
