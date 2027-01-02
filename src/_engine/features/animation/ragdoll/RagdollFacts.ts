// A ragdoll's Facts on its instance's graph (p406 Phase 4, H6): `ragdoll` (BOOL), true from a start
// (and while a start waits for its create) until the hand-over to the graph, and `ragdollGetUp`
// (ENUM `NONE`, `FRONT`, `BACK`), the hand-over's side, `NONE` without a get-up; and (p406 Phase 5,
// T4) `dead` (BOOL), true while the instance has a death (`AnimationData.ragdollDeath`: from
// `startRagdollDeathAsync` until the stop that revives it), written with the others and at a death's
// call and cancel. Written only when the
// graph declares them with those kinds, with no warning otherwise: a graph without them just doesn't
// know. At a start, a stop and a hand-over only: no per-frame cost. In the API's chunk (a start
// waiting for its create writes them); the graph's seam's constants only.
import type { AnimationData } from '../AnimationTypes';
import { ANIM_VALUE_KIND, type AnimGraphInstance } from '../graph/AnimGraphSeam';

/**
 * The get-up a ragdoll's Facts name: the side it gets up from, or `NONE`.
 * @internal
 */
export type RagdollGetUpFact = 'NONE' | 'FRONT' | 'BACK';

/** A Fact's slot when the graph declares it with `kind`, else -1 */
const factSlot = (instance: AnimGraphInstance, name: string, kind: number) => {
  const { graph } = instance;
  const slot = graph.valueSlots.get(name);
  return slot !== undefined && slot < graph.factCount && graph.valueKinds[slot] === kind
    ? slot
    : -1;
};

/**
 * Whether an instance's graph declares both of the ragdoll's Facts (`ragdoll` a `BOOL`,
 * `ragdollGetUp` an `ENUM` with `FRONT` and `BACK`): a graph that plays the get-up from them.
 * @internal
 */
export const hasRagdollFacts = (data: AnimationData) => {
  const instance = data.graph;
  if (!instance) return false;
  if (factSlot(instance, 'ragdoll', ANIM_VALUE_KIND.BOOL) < 0) return false;
  const slot = factSlot(instance, 'ragdollGetUp', ANIM_VALUE_KIND.ENUM);
  const names = slot >= 0 ? instance.graph.enumNames[slot] : null;
  return !!names && names.includes('FRONT') && names.includes('BACK');
};

/**
 * Writes the Fact `dead` on an instance's graph (when it declares it, a `BOOL`): whether the
 * instance has a death.
 * @internal
 */
export const writeRagdollDeadFact = (data: AnimationData) => {
  const instance = data.graph;
  if (!instance) return;
  const dead = factSlot(instance, 'dead', ANIM_VALUE_KIND.BOOL);
  if (dead >= 0) instance.values[dead] = data.ragdollDeath ? 1 : 0;
};

/**
 * Writes the ragdoll's Facts on an instance's graph, each only when the graph declares it with
 * its kind (and `ragdollGetUp` the name); `dead` too, by the instance's death.
 * @internal
 */
export const writeRagdollFacts = (
  data: AnimationData,
  isRagdoll: boolean,
  getUp: RagdollGetUpFact
) => {
  const instance = data.graph;
  if (!instance) return;
  const { values } = instance;
  const ragdoll = factSlot(instance, 'ragdoll', ANIM_VALUE_KIND.BOOL);
  if (ragdoll >= 0) values[ragdoll] = isRagdoll ? 1 : 0;
  const side = factSlot(instance, 'ragdollGetUp', ANIM_VALUE_KIND.ENUM);
  const index = side >= 0 ? instance.graph.enumNames[side]?.indexOf(getUp) ?? -1 : -1;
  if (index >= 0) values[side] = index;
  writeRagdollDeadFact(data);
};
