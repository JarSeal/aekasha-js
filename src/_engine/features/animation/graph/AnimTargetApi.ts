// The IK targets' calls (p401 D3), on the entry: they write an instance's target slots
// (`AnimGraphInstance.targets`, the seam's `TARGET`), which the modifier stage reads
// (`IkTargets.ts`, the graph runtime's chunk). A world target's call allocates nothing: its numbers
// go straight into its slot. An entity's or a bone's is checked at the call (the entity alive with
// an Object3D; the bone found, by socket, role or name, as `attachToBone` finds it) and read each
// frame; one on another entity counts in `lateTargets`, which the evaluator poses after the rest.
import { getECSWorld, type ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { lwarn } from '../../../utils/Logger';
import type { AnimationData, BoneSocketOffset } from '../AnimationTypes';
import { resolveSocketBone, writeSocketOffset } from '../BoneSockets';
import { TARGET, TARGET_FLOATS, TARGET_SOURCE, type AnimGraphInstance } from './AnimGraphSeam';
import type { BoneRole } from './AnimGraphTypes';

/** A point, as an IK target's calls take and give it (a three `Vector3` is one). */
export type AnimationTargetPoint = { x: number; y: number; z: number };

/** An IK target in the world: a position and, for a `TRANSFORM` target, a rotation. */
export type AnimationWorldTarget = {
  /** The position in the world. */
  position: Readonly<AnimationTargetPoint>;
  /** The rotation in the world, a quaternion (a `TRANSFORM` target's: a `POINT` one ignores it). */
  rotation?: Readonly<{ x: number; y: number; z: number; w: number }>;
};

/** An IK target on an entity: its Object3D's place (the socket's, when it's attached to a bone,
 * read from this frame's pose), × an offset in its space. */
export type AnimationEntityTarget = {
  /** The entity. */
  entity: number;
  /** Where on it, in its space (an item's grip). */
  offset?: BoneSocketOffset;
};

/** An IK target on a bone of an animated instance (this one, or another): one of `socket` (a
 * socket of its rig's `*.rig.json`), `role` or `bone`, × an offset in the bone's space after the
 * socket's own. */
export type AnimationBoneTarget = {
  /** The animated instance (`spawnImportedAsset`'s `animationEntityId`; default this one). */
  instance?: number;
  /** A socket of the instance's rig by name: its bone and its offset. */
  socket?: string;
  /** A bone by humanoid role (the instance's graph's roles, else its import's rig's). */
  role?: BoneRole;
  /** A bone by its name in the file, or its index. */
  bone?: string | number;
  /** Where on the bone, after the socket's own offset. */
  offset?: BoneSocketOffset;
};

/** What {@link setAnimationTarget} sets an IK target to: a place in the world, an entity, or a
 * bone. */
export type AnimationTarget = AnimationWorldTarget | AnimationEntityTarget | AnimationBoneTarget;

/** What the target calls warned of, by entity, name and problem: once each */
const warnings = new Set<string>();

const warnOnce = (call: string, entityId: number, name: string, problem: string) => {
  const key = `${call}:${entityId}:${name}:${problem}`;
  if (warnings.has(key)) return false;
  warnings.add(key);
  lwarn(`${call}: entity ${entityId}, target "${name}": ${problem}.`);
  return false;
};

/** The graph instance on an entity, undefined without */
const getGraph = (entityId: number, world: ECSWorld | undefined) =>
  (world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION)?.graph ?? undefined;

/** A world target written into its slot at `o`, or why not */
const writeWorldTarget = (
  instance: AnimGraphInstance,
  t: number,
  o: number,
  { position, rotation }: AnimationWorldTarget
) => {
  const { x, y, z } = position;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    return 'its position is not 3 finite numbers';
  }
  const isTransform = instance.graph.targets[t].isTransform;
  if (isTransform && !rotation) return 'a TRANSFORM target takes a rotation';
  const { targets } = instance;
  targets[o + TARGET.X] = x;
  targets[o + TARGET.Y] = y;
  targets[o + TARGET.Z] = z;
  targets[o + TARGET.READ_X] = x;
  targets[o + TARGET.READ_Y] = y;
  targets[o + TARGET.READ_Z] = z;
  if (isTransform && rotation) {
    const length = Math.sqrt(
      rotation.x * rotation.x +
        rotation.y * rotation.y +
        rotation.z * rotation.z +
        rotation.w * rotation.w
    );
    if (!(length > 1e-9) || !Number.isFinite(length)) return 'its rotation has no length';
    targets[o + TARGET.QX] = rotation.x / length;
    targets[o + TARGET.QY] = rotation.y / length;
    targets[o + TARGET.QZ] = rotation.z / length;
    targets[o + TARGET.QW] = rotation.w / length;
    targets[o + TARGET.HAS_ROTATION] = 1;
  } else {
    targets[o + TARGET.QX] = 0;
    targets[o + TARGET.QY] = 0;
    targets[o + TARGET.QZ] = 0;
    targets[o + TARGET.QW] = 1;
    targets[o + TARGET.HAS_ROTATION] = 0;
  }
  targets[o + TARGET.SOURCE] = TARGET_SOURCE.WORLD;
  return null;
};

/** An entity target written into its slot at `o`, or why not */
const writeEntityTarget = (
  world: ECSWorld,
  instance: AnimGraphInstance,
  o: number,
  { entity, offset }: AnimationEntityTarget
) => {
  if (!world.isAlive(entity) || !world.getComponent(entity, ComponentType.OBJECT3D)) {
    return `the entity ${entity} isn't alive or has no Object3D`;
  }
  const { targets } = instance;
  targets[o + TARGET.ENTITY] = entity;
  targets[o + TARGET.HAS_OFFSET] = writeSocketOffset(undefined, offset, targets, o + TARGET.OFFSET)
    ? 1
    : 0;
  targets[o + TARGET.HAS_ROTATION] = 1;
  targets[o + TARGET.SOURCE] = TARGET_SOURCE.ENTITY;
  return null;
};

/** A bone target written into its slot at `o` (its instance -1 for the target's own), or why
 * not */
const writeBoneTarget = (
  world: ECSWorld,
  entityId: number,
  data: AnimationData,
  instance: AnimGraphInstance,
  o: number,
  target: AnimationBoneTarget
) => {
  const owner = target.instance ?? entityId;
  const ownerData = owner === entityId ? data : world.getComponent(owner, ComponentType.ANIMATION);
  if (!ownerData) return `entity ${owner} isn't an animated instance (no ANIMATION)`;
  const found = resolveSocketBone(ownerData, target);
  if (typeof found === 'string') return found;
  const { targets } = instance;
  targets[o + TARGET.ENTITY] = owner === entityId ? -1 : owner;
  targets[o + TARGET.BONE] = found.bone;
  targets[o + TARGET.HAS_OFFSET] = writeSocketOffset(
    found.socketOffset,
    target.offset,
    targets,
    o + TARGET.OFFSET
  )
    ? 1
    : 0;
  targets[o + TARGET.HAS_ROTATION] = 1;
  targets[o + TARGET.SOURCE] = TARGET_SOURCE.BONE;
  return null;
};

/**
 * How many of an instance's targets read another entity (an entity's, a bone of another instance):
 * its `lateTargets`.
 * @internal
 */
export const countLateTargets = (instance: Pick<AnimGraphInstance, 'targets'>) => {
  const { targets } = instance;
  let count = 0;
  for (let o = 0; o < targets.length; o += TARGET_FLOATS) {
    const source = targets[o + TARGET.SOURCE];
    if (source === TARGET_SOURCE.ENTITY) count++;
    else if (source === TARGET_SOURCE.BONE && targets[o + TARGET.ENTITY] >= 0) count++;
  }
  return count;
};

/**
 * Sets an IK target of the graph driving an instance (one of its graph's `targets`), which its
 * `TWO_BONE_IK` and `CHAIN_IK` modifiers reach for from the next evaluation:
 * - a place in the world, `{ position, rotation? }` (a rotation for a `TRANSFORM` target): set it
 *   again each frame to follow something that moves;
 * - an entity, `{ entity, offset? }`: its Object3D's place each frame (an entity attached to a
 *   bone, `attachToBone`, at its socket in this frame's pose: an item held in the other hand);
 * - a bone, `{ instance?, socket | role | bone, offset? }`, of this instance (its pose as the
 *   modifiers before it left it) or another (its pose of this frame: an instance with such a
 *   target is posed after the others).
 *
 * `null` unsets it: the modifiers naming it do nothing (at weight 0) until it's set again, as when
 * its entity or instance is deleted. The modifiers read it in the world, so it holds while the
 * body moves.
 * @param name the target's name in the graph's `targets`
 * @param target where it is, or null to unset it
 * @returns false (warned once per entity, name and problem; the target unset) for an entity
 *   without a graph, a name the graph doesn't declare, a position that isn't finite, a `TRANSFORM`
 *   target in the world without a rotation (or one of no length), an entity not alive or without
 *   an Object3D, or a bone not found (the instance not an animated one, its socket, role or bone
 *   missing, not exactly one of the three)
 * @remarks A world target's call allocates nothing: keep the target object and change its numbers.
 *   An entity's or a bone's is looked up at the call: set it once. A new graph on the instance
 *   starts with every target unset. Two instances reading each other's bones: one sees the other's
 *   last frame.
 * @example
 * ```ts
 * import { setAnimationTarget } from 'aekasha/animation';
 *
 * // The graph declares `targets: { reach: { type: 'POINT' } }` and a CHAIN_IK reaching for it
 * const reach = { position: { x: 0.4, y: 1.2, z: 0.6 } };
 * setAnimationTarget(armId, 'reach', reach);
 * // Each frame, after moving it
 * reach.position.x += 0.01;
 * setAnimationTarget(armId, 'reach', reach);
 * // Or an item, wherever it goes
 * setAnimationTarget(armId, 'reach', { entity: crateId, offset: { position: { x: 0, y: 0.2, z: 0 } } });
 * // The off hand on a rifle held in the right hand (its grip 0.3 m along the weapon socket)
 * setAnimationTarget(heroId, 'offHand', { socket: 'weaponR', offset: { position: { x: 0, y: 0, z: 0.3 } } });
 * // Let go: the chain plays its clip again
 * setAnimationTarget(armId, 'reach', null);
 * ```
 */
export const setAnimationTarget = (
  entityId: number,
  name: string,
  target: AnimationTarget | null,
  world?: ECSWorld
): boolean => {
  const call = 'setAnimationTarget';
  const ecs = world ?? getECSWorld();
  const data = ecs.getComponent(entityId, ComponentType.ANIMATION);
  const instance = data?.graph;
  if (!data || !instance) {
    return warnOnce(call, entityId, name, 'no animation graph drives the entity');
  }
  const t = instance.graph.targetIndex.get(name);
  if (t === undefined) {
    return warnOnce(call, entityId, name, "the graph doesn't declare it (its targets)");
  }
  const o = t * TARGET_FLOATS;
  const wasLate = instance.lateTargets;
  let problem: string | null = null;
  if (target === null) {
    instance.targets[o + TARGET.SOURCE] = TARGET_SOURCE.NONE;
  } else if ('position' in target) {
    problem = writeWorldTarget(instance, t, o, target);
  } else if ('entity' in target) {
    problem = writeEntityTarget(ecs, instance, o, target);
  } else {
    problem = writeBoneTarget(ecs, entityId, data, instance, o, target);
  }
  if (problem) instance.targets[o + TARGET.SOURCE] = TARGET_SOURCE.NONE;
  // A world target's own call (the per-frame one) leaves the count as it was
  if (wasLate > 0 || (target !== null && !('position' in target))) {
    instance.lateTargets = countLateTargets(instance);
  }
  return problem ? warnOnce(call, entityId, name, problem) : true;
};

/**
 * Where an IK target of the graph driving an instance is, in the world: as it was set, or as its
 * modifiers last read it.
 * @param name the target's name in the graph's `targets`
 * @param out written with the position (left untouched on false)
 * @returns false for an entity without a graph, a name its graph doesn't declare, or a target
 *   that's unset or not read yet
 * @example
 * ```ts
 * import { getAnimationTarget } from 'aekasha/animation';
 *
 * const at = { x: 0, y: 0, z: 0 };
 * if (getAnimationTarget(armId, 'reach', at)) marker.position.set(at.x, at.y, at.z);
 * ```
 */
export const getAnimationTarget = (
  entityId: number,
  name: string,
  out: AnimationTargetPoint,
  world?: ECSWorld
): boolean => {
  const instance = getGraph(entityId, world);
  const t = instance?.graph.targetIndex.get(name);
  if (!instance || t === undefined) return false;
  const o = t * TARGET_FLOATS;
  const { targets } = instance;
  if (targets[o + TARGET.SOURCE] === TARGET_SOURCE.NONE) return false;
  const x = targets[o + TARGET.READ_X];
  if (Number.isNaN(x)) return false;
  out.x = x;
  out.y = targets[o + TARGET.READ_Y];
  out.z = targets[o + TARGET.READ_Z];
  return true;
};
