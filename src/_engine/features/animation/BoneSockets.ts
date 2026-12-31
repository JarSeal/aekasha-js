// Bone sockets (p386 U11): an entity attached to an animated instance's bone, placed each frame
// right after the animation (`boneSocketSystem` at `APP_RENDER_SYNC_ORDER.BONE_SOCKETS`, through
// the writer this module sets at its first attach: the install can't import three's maths): its
// Object3D and `TRANSFORM` at the bone's world matrix × the offset, taken into its parent's space,
// as a piece is posed. Presentation, on the animation clock: an entity with a physics body is
// refused. A rig's named sockets (its `*.rig.json`'s `sockets`) put one item on every rig, each
// rig's offset its own. An attachment's `jiggle` (p405 Phase 2) swings it about its pivot on
// `JiggleSpring.ts`' spring, on its instance's own clock (`AnimationData.frameAdvance`): the item's
// pivot and tip placed by the bone's matrix × the offset in the world, the spring's frame, then the
// item's matrix turned about the shown pivot by the shortest arc from the pose's lever to the shown
// one and moved by the pivot's offset.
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
  BoneSocketJiggle,
  BoneSocketOffset,
  RigSocketDef,
} from './AnimationTypes';
import { findSceneRigRoles, findSceneRigSockets } from './graph/AnimGraphSceneData';
import type { BoneRole, BoneRoleMap } from './graph/AnimGraphTypes';
import { compileJiggle } from './graph/JiggleCompile';
import {
  JIGGLE_IO,
  JIGGLE_SOLVE,
  JIGGLE_SOLVE_FLOATS,
  JIGGLE_STATE_FLOATS,
  jiggleIO,
  jigglePose,
  jiggleShown,
  updateJiggle,
  writeJiggleSolve,
} from './JiggleSpring';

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
  /** Swings it on a damped spring about where it's held, lagging the bone's motion (default
   * none: it follows the bone rigidly). */
  jiggle?: BoneSocketJiggle;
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

/** A turn's quaternion (x, y, z, w) and a lever's direction a swing reads and writes (no double
 * crosses a call: three's setters boxed them, 140 B a frame) */
const arc = new Float64Array(4);
/** Below this a lever (metres, squared) has no direction */
const NO_LEVER = 1e-18;

/** The shortest turn from the pose's lever (`jigglePose`' tip from its pivot) to the shown one
 * (`jiggleShown`'s) into `arc`; none for a lever of no length */
const writeSwingArc = () => {
  let ax = jigglePose[3] - jigglePose[0];
  let ay = jigglePose[4] - jigglePose[1];
  let az = jigglePose[5] - jigglePose[2];
  let bx = jiggleShown[3] - jiggleShown[0];
  let by = jiggleShown[4] - jiggleShown[1];
  let bz = jiggleShown[5] - jiggleShown[2];
  const a2 = ax * ax + ay * ay + az * az;
  const b2 = bx * bx + by * by + bz * bz;
  arc[0] = 0;
  arc[1] = 0;
  arc[2] = 0;
  arc[3] = 1;
  if (a2 < NO_LEVER || b2 < NO_LEVER) return;
  const ka = 1 / Math.sqrt(a2);
  const kb = 1 / Math.sqrt(b2);
  ax *= ka;
  ay *= ka;
  az *= ka;
  bx *= kb;
  by *= kb;
  bz *= kb;
  const r = ax * bx + ay * by + az * bz + 1;
  if (r < 1e-9) {
    // Opposite: a half turn about an axis across the lever
    const isX = Math.abs(ax) > Math.abs(az);
    arc[0] = isX ? -ay : 0;
    arc[1] = isX ? ax : -az;
    arc[2] = isX ? 0 : ay;
    arc[3] = 0;
  } else {
    arc[0] = ay * bz - az * by;
    arc[1] = az * bx - ax * bz;
    arc[2] = ax * by - ay * bx;
    arc[3] = r;
  }
  const k = 1 / Math.sqrt(arc[0] * arc[0] + arc[1] * arc[1] + arc[2] * arc[2] + arc[3] * arc[3]);
  for (let i = 0; i < 4; i++) arc[i] *= k;
};

/** `boneMatrix` (the item's in the world, affine) swung by its jiggle's spring this frame
 * (`advance`: its instance's clock): about the pose's pivot by the arc, then at the shown pivot */
const swingAttachment = (
  { solve, state }: NonNullable<BoneSocketData['jiggle']>,
  advance: Float64Array
) => {
  const e = boneMatrix.elements;
  // Its pivot and its tip in the world
  for (let i = 0; i < 2; i++) {
    const at = i === 0 ? JIGGLE_SOLVE.PIVOT_X : JIGGLE_SOLVE.TIP_X;
    const x = solve[at];
    const y = solve[at + 1];
    const z = solve[at + 2];
    jigglePose[i * 3] = e[0] * x + e[4] * y + e[8] * z + e[12];
    jigglePose[i * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    jigglePose[i * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
  jiggleIO[JIGGLE_IO.DT] = advance[0];
  updateJiggle(state, solve);
  writeSwingArc();
  const qx = arc[0];
  const qy = arc[1];
  const qz = arc[2];
  const qw = arc[3];
  const r00 = 1 - 2 * (qy * qy + qz * qz);
  const r01 = 2 * (qx * qy - qz * qw);
  const r02 = 2 * (qx * qz + qy * qw);
  const r10 = 2 * (qx * qy + qz * qw);
  const r11 = 1 - 2 * (qx * qx + qz * qz);
  const r12 = 2 * (qy * qz - qx * qw);
  const r20 = 2 * (qx * qz - qy * qw);
  const r21 = 2 * (qy * qz + qx * qw);
  const r22 = 1 - 2 * (qx * qx + qy * qy);
  // Its axes turned, and its origin turned about the pose's pivot (column 3: its translation)
  for (let c = 0; c < 4; c++) {
    const o = c * 4;
    const x = c === 3 ? e[o] - jigglePose[0] : e[o];
    const y = c === 3 ? e[o + 1] - jigglePose[1] : e[o + 1];
    const z = c === 3 ? e[o + 2] - jigglePose[2] : e[o + 2];
    e[o] = r00 * x + r01 * y + r02 * z + (c === 3 ? jiggleShown[0] : 0);
    e[o + 1] = r10 * x + r11 * y + r12 * z + (c === 3 ? jiggleShown[1] : 0);
    e[o + 2] = r20 * x + r21 * y + r22 * z + (c === 3 ? jiggleShown[2] : 0);
  }
};

/**
 * Places each attachment at its bone from its instance's current pose (the socket system's
 * writer): its Object3D (the matrix decomposed) and its `TRANSFORM`, in its parent's space; a
 * jiggle's swung (`isPlacing`, the attach's own placing: at the pose, its spring not run, so it
 * starts at rest on the system's next).
 * @internal
 */
export const writeBoneSockets = (
  world: ECSWorld,
  { entityIds, data }: BoneSocketList,
  isPlacing = false
) => {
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
    if (socket.jiggle && !isPlacing) swingAttachment(socket.jiggle, instance.frameAdvance);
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

const bounds = new THREE.Box3();
const meshBounds = new THREE.Box3();
const toItem = new THREE.Matrix4();
const itemPoint = new THREE.Vector3();

/** The centre of an item's meshes' bounds in its own frame into `itemPoint`; false for none */
const writeBoundsCentre = (object: THREE.Object3D) => {
  object.updateWorldMatrix(true, true);
  parentInverse.copy(object.matrixWorld).invert();
  bounds.makeEmpty();
  object.traverse((child) => {
    const { geometry } = child as Partial<THREE.Mesh>;
    if (!(child as Partial<THREE.Mesh>).isMesh || !geometry) return;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (!geometry.boundingBox) return;
    toItem.multiplyMatrices(parentInverse, child.matrixWorld);
    bounds.union(meshBounds.copy(geometry.boundingBox).applyMatrix4(toItem));
  });
  if (bounds.isEmpty()) return false;
  bounds.getCenter(itemPoint);
  return true;
};

/** A tip within this of the pivot (metres in the item's frame) turns nothing */
const MIN_LEVER = 0.001;

/** An attachment's jiggle (its settings, pivot and tip in `solve`, an empty state), or why not */
const createSocketJiggle = (
  object: THREE.Object3D,
  jiggle: BoneSocketJiggle,
  offset: BoneSocketOffset | undefined
): NonNullable<BoneSocketData['jiggle']> | string => {
  const problems: string[] = [];
  const compiled = compileJiggle(jiggle, ['jiggle'], (path, message) => {
    problems.push(`${path.join('.')}: ${message}`);
  });
  if (problems.length) return problems.join('; ');
  const solve = new Float64Array(JIGGLE_SOLVE_FLOATS);
  writeJiggleSolve(compiled, solve);
  // The pivot: as given, else the socket's point in the item's frame (the call's offset undone)
  if (jiggle.pivot) itemPoint.set(jiggle.pivot.x, jiggle.pivot.y, jiggle.pivot.z);
  else if (offset) itemPoint.setFromMatrixPosition(composeOffset(part, offset).invert());
  else itemPoint.set(0, 0, 0);
  itemPoint.toArray(solve, JIGGLE_SOLVE.PIVOT_X);
  if (jiggle.tip) itemPoint.set(jiggle.tip.x, jiggle.tip.y, jiggle.tip.z);
  else if (!writeBoundsCentre(object)) itemPoint.fromArray(solve, JIGGLE_SOLVE.PIVOT_X);
  itemPoint.toArray(solve, JIGGLE_SOLVE.TIP_X);
  const dx = solve[JIGGLE_SOLVE.TIP_X] - solve[JIGGLE_SOLVE.PIVOT_X];
  const dy = solve[JIGGLE_SOLVE.TIP_Y] - solve[JIGGLE_SOLVE.PIVOT_Y];
  const dz = solve[JIGGLE_SOLVE.TIP_Z] - solve[JIGGLE_SOLVE.PIVOT_Z];
  if (dx * dx + dy * dy + dz * dz < MIN_LEVER * MIN_LEVER && compiled.maxOffset === 0) {
    return "its jiggle's tip is on its pivot and it has no maxOffset: nothing would move (give it a tip)";
  }
  return { solve, state: new Float64Array(JIGGLE_STATE_FLOATS) };
};

/**
 * Attaches an entity to an animated instance's bone: from then on its pose is the bone's × the
 * offset every frame, written right after the animation (its Object3D and `TRANSFORM`, in its
 * parent's space), so a weapon stays in the hand whatever the clips do. Name the bone by a socket
 * of the instance's rig (its `*.rig.json`'s `sockets`: one item on every rig, each rig's offset
 * its own), by role or by name. With `jiggle` it swings about where it's held instead, lagging
 * the bone's motion and settling back (at the same swing at any frame rate; the instance's pause
 * stops it). Attaching it again moves it to the new bone (a jiggle starting at rest); the
 * instance's removal detaches it where it was.
 * @returns false (warned) for an entity that isn't alive, has no Object3D or has a physics body
 * (an attachment is presentation, on the animation clock), an instance that isn't an animated
 * instance, a socket, role or bone it can't find, or a jiggle whose settings are out of range or
 * whose tip is on its pivot without a `maxOffset`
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
 * // A lantern hung 14 cm under the hand by its handle, swinging about it:
 * attachToBone(lantern, {
 *   instance: hero,
 *   socket: 'carryR',
 *   offset: { position: { x: 0, y: -0.14, z: 0 } },
 *   jiggle: { stiffness: 0.05, maxAngle: 60 },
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
  const object = world.getComponent(entityId, ComponentType.OBJECT3D)!.value;
  const jiggle = opts.jiggle ? createSocketJiggle(object, opts.jiggle, opts.offset) : null;
  if (typeof jiggle === 'string') return why(jiggle);
  const socket: BoneSocketData = {
    instanceId: opts.instance,
    bone: target.bone,
    name: target.name,
    offset: getOffsetArray(target.socketOffset, opts.offset),
    jiggle,
  };
  setBoneSocketWriter(writeBoneSockets);
  world.addComponent(entityId, ComponentType.BONE_SOCKET, socket);
  // Placed now too, so a call after this frame's socket system doesn't draw it a frame elsewhere
  // (at the pose: a jiggle starts at rest there on the system's next)
  writeBoneSockets(world, { entityIds: [entityId], data: [socket] }, true);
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
