// An animated instance's mount (p385 L11, p380 D6): where its skinned meshes sit in its root, so a
// rig standing on its feet and facing +z shows on a body whose origin is its centre and whose
// forward is +x (a character's capsule). The evaluator writes it into the meshes' transforms when
// it changes (`AnimationEvaluate.ts`' `writePresentation`); the drift over it is the graph's
// (Phase 2's turn in place, the stairs, the crouch).
import { getECSWorld, type ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { lwarn } from '../../utils/Logger';
import {
  PRESENTATION,
  PRESENTATION_COUNT,
  type AnimationData,
  type AnimationMount,
} from './AnimationTypes';

/**
 * The mount's fields a mount leaves out take, by `PRESENTATION`'s first five slots (x, y, z, yaw,
 * scale): a character's body's, or none (0s, a scale of 1).
 * @internal
 */
export const NO_MOUNT = Float64Array.of(0, 0, 0, 0, 1);

/**
 * A presentation at the root's origin, no drift, no tilt.
 * @internal
 */
export const createPresentation = () => {
  const values = new Float64Array(PRESENTATION_COUNT);
  values[PRESENTATION.SCALE] = 1;
  values[PRESENTATION.TILT_W] = 1;
  values[PRESENTATION.RAGDOLL_QW] = 1;
  return { values, dirty: true };
};

/**
 * Sets an instance's mount: `mount`'s fields over `fallback`'s (x, y, z, yaw, scale), its drift
 * kept, written into its meshes at the next evaluation. A graph driving it matches its clips'
 * speeds at the mount's scale.
 * @internal
 */
export const applyAnimationMount = (
  data: AnimationData,
  mount: AnimationMount | null | undefined,
  fallback: Float64Array = NO_MOUNT
) => {
  const presentation = (data.presentation ??= createPresentation());
  const { values } = presentation;
  values[PRESENTATION.X] = mount?.offset ? mount.offset.x : fallback[0];
  values[PRESENTATION.Y] = mount?.offset ? mount.offset.y : fallback[1];
  values[PRESENTATION.Z] = mount?.offset ? mount.offset.z : fallback[2];
  values[PRESENTATION.YAW] = mount?.yaw ?? fallback[3];
  values[PRESENTATION.SCALE] = mount?.scale ?? fallback[4];
  presentation.dirty = true;
  if (data.graph) data.graph.visualScale = values[PRESENTATION.SCALE];
};

/**
 * Places an animated instance's skinned meshes in its root (see {@link AnimationMount}): its
 * fields' defaults are 0 and a scale of 1; null puts them back at the root's origin. A character
 * on an animation graph is mounted on its body by itself (`setAnimationGraphAsync`'s `mount`
 * changes that).
 * @param world the instance's world (default: the default world)
 * @returns false (warned) for an entity that isn't an animated instance
 * @example
 * ```ts
 * import { setAnimationMount } from 'aekasha/animation';
 *
 * // A rig facing +z on a visual root facing +x, standing 0.9 m under the root's origin
 * setAnimationMount(animationEntityId, { offset: { x: 0, y: -0.9, z: 0 }, yaw: Math.PI / 2 });
 * ```
 */
export const setAnimationMount = (
  entityId: number,
  mount: AnimationMount | null,
  world?: ECSWorld
): boolean => {
  const data = (world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION);
  if (!data) {
    lwarn(`setAnimationMount: entity ${entityId} isn't an animated instance (no ANIMATION).`);
    return false;
  }
  applyAnimationMount(data, mount);
  return true;
};
