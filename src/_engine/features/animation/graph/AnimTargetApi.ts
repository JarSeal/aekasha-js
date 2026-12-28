// The IK targets' calls (p401 D3), on the entry: they write an instance's target slots
// (`AnimGraphInstance.targets`, the seam's `TARGET`), which the modifier stage reads
// (`IkTargets.ts`, the graph runtime's chunk). A per-frame call allocates nothing: a world target's
// numbers go straight into its slot.
import { getECSWorld, type ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { lwarn } from '../../../utils/Logger';
import { TARGET, TARGET_FLOATS, TARGET_SOURCE, type AnimGraphInstance } from './AnimGraphSeam';

/** A point, as an IK target's calls take and give it (a three `Vector3` is one). */
export type AnimationTargetPoint = { x: number; y: number; z: number };

/** An IK target in the world: a position and, for a `TRANSFORM` target, a rotation. */
export type AnimationWorldTarget = {
  /** The position in the world. */
  position: Readonly<AnimationTargetPoint>;
  /** The rotation in the world, a quaternion (a `TRANSFORM` target's: a `POINT` one ignores it). */
  rotation?: Readonly<{ x: number; y: number; z: number; w: number }>;
};

/** What {@link setAnimationTarget} sets an IK target to. */
export type AnimationTarget = AnimationWorldTarget;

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

/**
 * Sets an IK target of the graph driving an instance (one of its graph's `targets`), which its
 * `TWO_BONE_IK` and `CHAIN_IK` modifiers reach for from the next evaluation: a place in the world
 * (and a rotation, for a `TRANSFORM` target). `null` unsets it: the modifiers naming it do nothing
 * (at weight 0) until it's set again. Set it each frame to follow something that moves; the
 * modifiers read it in the world, so it holds while the body moves.
 * @param name the target's name in the graph's `targets`
 * @param target where it is, or null to unset it
 * @returns false (warned once per entity, name and problem) for an entity without a graph, a name
 *   the graph doesn't declare, a position that isn't finite, or a `TRANSFORM` target without a
 *   rotation (or one of no length)
 * @remarks Allocates nothing: keep the target object and change its numbers. A new graph on the
 *   instance starts with every target unset.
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
  const instance = getGraph(entityId, world);
  if (!instance) return warnOnce(call, entityId, name, 'no animation graph drives the entity');
  const t = instance.graph.targetIndex.get(name);
  if (t === undefined) {
    return warnOnce(call, entityId, name, "the graph doesn't declare it (its targets)");
  }
  const o = t * TARGET_FLOATS;
  if (target === null) {
    instance.targets[o + TARGET.SOURCE] = TARGET_SOURCE.NONE;
    return true;
  }
  const problem = writeWorldTarget(instance, t, o, target);
  if (problem) {
    instance.targets[o + TARGET.SOURCE] = TARGET_SOURCE.NONE;
    return warnOnce(call, entityId, name, problem);
  }
  return true;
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
