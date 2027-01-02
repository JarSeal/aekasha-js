// A ragdoll's get-up at rest (p406 Phase 4, H8): a start's `getUp: 'AT_REST'` on a character stops
// the ragdoll with its get-up once it lies still. Checked at every physics step (the animation step
// system's, after the animation step and before the brains), step-counted: from `minTime` after the
// first step it's seen going, once no body has moved past `still` from where it was taken last
// (`anchor`, taken again whenever one has) for `AT_REST_WINDOW`. The bodies are read at the step
// (`readPoseInto`: the step's state on `MAIN_THREAD`, the latched snapshot on a worker), so on
// `MAIN_THREAD` a `SIMULATED` ragdoll gets up at the same step on every visit. In the runtime's chunk;
// every step of a waiting ragdoll runs it, so it allocates nothing. A dead ragdoll's `FREEZE` (p406
// Phase 5, T6) is checked the same way, and freezes it at rest instead: its bodies disabled where they
// lie at that step, their poses kept for the stage's last pose (`FROZEN`).
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import { getPhysicsSubStepIndex } from '../../physics/PhysicsStepping';
import { getAnimationInstances } from '../AnimationSystem';
import { getRagdollRuntime } from './RagdollSeam';
import { POSE_FLOATS } from './RagdollStart';
import { readRagdollBodyPoses } from './RagdollGetUp';
import type {
  RagdollAtRest,
  RagdollAtRestOptions,
  RagdollInstance,
  StartRagdollOptions,
} from './RagdollTypes';

/** Seconds every body has to stay within `still` of its anchor */
const AT_REST_WINDOW = 0.5;
/** Seconds from the start before a get-up at rest, by default */
const DEFAULT_MIN_TIME = 1.5;
/** Metres a body may move and still lie still, by default */
const DEFAULT_STILL = 0.02;
/** A step count's seconds compared within this (the fixed step's sums) */
const TIME_EPSILON = 1e-6;

/** A body's pose read at the step */
const pose = new Float64Array(POSE_FLOATS);
/** The stop's options (its get-up by the graph's default slots) */
const stopOptions: { getUp: true; world: ECSWorld | undefined } = { getUp: true, world: undefined };

/** A get-up's or a freeze's at-rest check */
const makeAtRest = (
  entityId: number,
  count: number,
  opts: RagdollAtRestOptions,
  isFreeze: boolean
): RagdollAtRest => ({
  entityId,
  isFreeze,
  minTime: opts.minTime ?? DEFAULT_MIN_TIME,
  still: opts.still ?? DEFAULT_STILL,
  startStep: -1,
  anchorStep: -1,
  anchor: new Float64Array(count * 3),
});

/**
 * A start's get-up at rest for a ragdoll of `count` bodies, null for `'MANUAL'` (the default).
 * @internal
 */
export const createRagdollAtRest = (
  entityId: number,
  count: number,
  getUp: StartRagdollOptions['getUp']
): RagdollAtRest | null => {
  if (!getUp || getUp === 'MANUAL') return null;
  return makeAtRest(entityId, count, typeof getUp === 'object' ? getUp.atRest : {}, false);
};

/**
 * A dead ragdoll's freeze at rest for a ragdoll of `count` bodies (`rest: 'FREEZE'`).
 * @internal
 */
export const createRagdollFreeze = (
  entityId: number,
  count: number,
  opts: RagdollAtRestOptions = {}
): RagdollAtRest => makeAtRest(entityId, count, opts, true);

/** Every body's position at this step into the anchor */
const takeAnchor = (
  ragdoll: RagdollInstance,
  atRest: RagdollAtRest,
  world: ECSWorld,
  step: number
) => {
  const { anchor } = atRest;
  const { bodies } = ragdoll;
  for (let b = 0; b < bodies.length; b++) {
    world.getRigidBody(bodies[b].entityId)!.readPoseInto(pose, 0);
    anchor[b * 3] = pose[0];
    anchor[b * 3 + 1] = pose[1];
    anchor[b * 3 + 2] = pose[2];
  }
  atRest.anchorStep = step;
};

/** Whether every body is within `still` of its anchor */
const isStill = (ragdoll: RagdollInstance, atRest: RagdollAtRest, world: ECSWorld) => {
  const { anchor, still } = atRest;
  const { bodies } = ragdoll;
  const limit = still * still;
  for (let b = 0; b < bodies.length; b++) {
    world.getRigidBody(bodies[b].entityId)!.readPoseInto(pose, 0);
    const o = b * 3;
    const dx = pose[0] - anchor[o];
    const dy = pose[1] - anchor[o + 1];
    const dz = pose[2] - anchor[o + 2];
    if (dx * dx + dy * dy + dz * dz > limit) return false;
  }
  return true;
};

/**
 * Freezes a dead ragdoll where it lies: its bodies disabled at this step (a `SIMULATED` one leaves
 * the world), their poses kept (`scratch.poses`, read first) for the stage's last pose.
 * @internal
 */
export const freezeRagdoll = (ragdoll: RagdollInstance, world: ECSWorld) => {
  readRagdollBodyPoses(ragdoll, world, ragdoll.scratch.poses);
  for (const body of ragdoll.bodies) world.getRigidBody(body.entityId)!.setEnabled(false);
  ragdoll.atRest = null;
  ragdoll.phase = 'FROZEN';
  ragdoll.isFrozenPosed = false;
};

/**
 * At a physics step: each ragdoll waiting to get up at rest checked, and stopped with its get-up
 * once it lies still (the runtime's `step`); a dead one's `FREEZE` frozen.
 * @internal
 */
export const checkRagdollsAtRest = (world: ECSWorld, dt: number) => {
  const step = getPhysicsSubStepIndex();
  if (step < 0) return;
  const { data } = getAnimationInstances(world);
  for (let i = 0; i < data.length; i++) {
    const ragdoll = data[i].ragdoll;
    const atRest = ragdoll?.atRest;
    if (!atRest || ragdoll.phase !== 'ACTIVE') continue;
    if (atRest.startStep < 0) {
      // First seen going: its clock starts, its anchor taken
      atRest.startStep = step;
      takeAnchor(ragdoll, atRest, world, step);
      continue;
    }
    if (!isStill(ragdoll, atRest, world)) {
      takeAnchor(ragdoll, atRest, world, step);
      continue;
    }
    if ((step - atRest.startStep) * dt < atRest.minTime - TIME_EPSILON) continue;
    if ((step - atRest.anchorStep) * dt < AT_REST_WINDOW - TIME_EPSILON) continue;
    if (atRest.isFreeze) {
      freezeRagdoll(ragdoll, world);
      data[i].player.dirty = true;
      continue;
    }
    stopOptions.world = world;
    getRagdollRuntime()!.stop(data[i], atRest.entityId, world, stopOptions);
    stopOptions.world = undefined;
  }
};
