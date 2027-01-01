// A rig's ragdoll plan, made once (p406 Phase 2 section 3, R10): by the rig, its role map, its
// `ragdoll` and the options, each object's identity (the scene's data gives the same objects on
// every visit; `getRigJointLimits`' way), so every instance of an import shares one plan and its
// meshes are skinned once. An error is kept too: a rig the plan refuses is refused once.
// Import-free but for the plan.
import type { AnimationRig } from '../AnimationTypes';
import type { BoneRoleMap } from '../graph/AnimGraphTypes';
import type { RigRagdollDef } from './RagdollOverrides';
import {
  createRagdollPlan,
  type RagdollPlan,
  type RagdollPlanMesh,
  type RagdollPlanOptions,
} from './RagdollPlan';

/** A plan, or the reason the rig has none */
type PlanResult = { plan: RagdollPlan; error?: undefined } | { plan?: undefined; error: string };

/** A missing `ragdoll`'s or options' key in the cache */
const NONE = {};
/** The plans by rig, role map, `ragdoll` and options */
const plans = new WeakMap<
  Pick<AnimationRig, 'names' | 'parents' | 'restTRS'>,
  WeakMap<object, WeakMap<object, WeakMap<object, PlanResult>>>
>();

/**
 * A rig's ragdoll plan ({@link createRagdollPlan}), made at the first call for its rig, role map,
 * `ragdoll` and options (by their identity: a changed one must be a new object) and shared by every
 * later one: `readMeshes` is called only then.
 * @internal
 * @returns the cached plan or error: never change it
 */
export const getRigRagdollPlan = (
  rig: Pick<AnimationRig, 'names' | 'parents' | 'restTRS'>,
  roles: BoneRoleMap,
  ragdoll: Readonly<RigRagdollDef> | undefined,
  readMeshes: () => readonly RagdollPlanMesh[],
  opts?: RagdollPlanOptions
): PlanResult => {
  let byRoles = plans.get(rig);
  if (!byRoles) plans.set(rig, (byRoles = new WeakMap()));
  let byRagdoll = byRoles.get(roles);
  if (!byRagdoll) byRoles.set(roles, (byRagdoll = new WeakMap()));
  let byOptions = byRagdoll.get(ragdoll ?? NONE);
  if (!byOptions) byRagdoll.set(ragdoll ?? NONE, (byOptions = new WeakMap()));
  let result = byOptions.get(opts ?? NONE);
  if (!result) {
    result = createRagdollPlan({ rig, roles, meshes: readMeshes(), ragdoll }, opts);
    byOptions.set(opts ?? NONE, result);
  }
  return result;
};
