// The ragdoll's API (p406 Phase 3, K1): on the entry, importing the runtime's types and seam only,
// so it joins the chunks of the scenes that call it; the first create `import()`s the runtime
// (`RagdollRuntime.ts`, a lazy chunk) and sets it through the seam.
import { getECSWorld, type ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { lwarn } from '../../../utils/Logger';
import { isPhysicsWorldEnabled } from '../../physics/PhysicsState';
import { addPhysicsStepGate, getPhysicsSubStepIndex } from '../../physics/PhysicsStepping';
import { PRESENTATION, type AnimationData } from '../AnimationTypes';
import {
  findRagdollCharacter,
  getHandOffMode,
  setRagdollCharacterMode,
  withCharacterGetUp,
} from './RagdollCharacter';
import { endRagdollDeath } from './RagdollDeathEnd';
import { writeRagdollFacts } from './RagdollFacts';
import { getRagdollRuntime, setRagdollRuntime, type RagdollRuntime } from './RagdollSeam';
import {
  RAGDOLL_NUMBER,
  ROOT_STATE,
  ROOT_STATE_COUNT,
  type CreateRagdollOptions,
  type RagdollBody,
  type RagdollState,
  type StartRagdollOptions,
  type StopRagdollOptions,
} from './RagdollTypes';

/** The runtime chunk's load, started by the first create */
let runtimeLoad: Promise<RagdollRuntime> | null = null;

/**
 * The ragdoll runtime, its chunk loaded at the first call (a scene load with JSON characters'
 * ragdolls loads it first, so their creates start synchronously).
 * @internal
 */
export const loadRagdollRuntimeAsync = () =>
  (runtimeLoad ??= import('./RagdollRuntime').then(({ ragdollRuntime }) => {
    setRagdollRuntime(ragdollRuntime);
    return ragdollRuntime;
  }));

/**
 * An instance a ragdoll can be made for, or why not.
 * @internal
 */
export const checkRagdollInstance = (
  entityId: number,
  world: ECSWorld
): { data: AnimationData; why?: undefined } | { data?: undefined; why: string } => {
  if (world !== getECSWorld()) return { why: "it isn't in the default world (physics' only one)" };
  const data = world.getComponent(entityId, ComponentType.ANIMATION);
  if (!data) return { why: "it isn't an animated instance (no ANIMATION)" };
  if (data.isSimulated) return { why: "it's a prop with kinematic bodies (posed at the steps)" };
  if (!isPhysicsWorldEnabled()) return { why: 'physics has no world (disabled, or not installed)' };
  return { data };
};

/**
 * Makes an animated instance's ragdoll and pools it: a capsule body per segment of its body plan,
 * placed at its shown pose and scaled by its skin frame, the joints between them, then every body
 * disabled until {@link startRagdollAsync}. The plan is `plan`, else the rig's own (its roles, its
 * skinned meshes and its rig JSON's `ragdoll`, which the scene's data must list), made once per rig.
 * A `VISUAL` ragdoll's bodies meet only fixed and kinematic bodies and each other, and are left out
 * of the determinism probe; a `SIMULATED` one's push and are pushed, and none meets a character.
 *
 * Make a `SIMULATED` ragdoll in the scene's load code: its bodies are then in the world before the
 * first step on every visit (stepping waits for them whether the call is awaited or not). Made later
 * it may step before its bodies are pooled (`WORKER_THREAD`), and the debug env warns.
 * @returns whether the ragdoll was made: false (warned) for an entity that isn't an animated
 * instance of the default world, a prop with kinematic bodies, physics without a world, an instance
 * without roles or skinned meshes (no `plan`), a plan's error, a skin frame scaled unevenly, a body
 * or joint the backend refused; false (quietly) when it was deleted or made again meanwhile
 * @remarks An instance has one ragdoll. A call with the mode, plan and scale it has returns its
 * create; with another mode or plan (a new `planOptions` object is a new plan) its ragdoll is deleted
 * and made again. Its code loads with the first call.
 * @example
 * ```ts
 * import { spawnImportedAsset } from 'aekasha';
 * import { createRagdollAsync } from 'aekasha/animation';
 *
 * // In the scene's load code: the ragdoll's bodies pooled before the first step
 * const { animationEntityId } = await spawnImportedAsset('ualMannequin');
 * await createRagdollAsync(animationEntityId!, { mode: 'SIMULATED' });
 * ```
 */
export const createRagdollAsync = async (
  entityId: number,
  opts: CreateRagdollOptions
): Promise<boolean> => {
  const world = opts.world ?? getECSWorld();
  const checked = checkRagdollInstance(entityId, world);
  if (checked.why) {
    lwarn(`createRagdollAsync: entity ${entityId} gets no ragdoll: ${checked.why}.`);
    return false;
  }
  const runtime = getRagdollRuntime() ?? (await loadRagdollRuntimeAsync());
  // The chunk's load: the instance may have gone meanwhile
  const data = world.getComponent(entityId, ComponentType.ANIMATION);
  if (!data || data !== checked.data) return false;
  return runtime.create(data, entityId, world, opts);
};

/**
 * Deletes an animated instance's ragdoll: its bodies and joints (a create in flight undoes what it
 * made). The instance's delete, or its `ANIMATION`'s removal, deletes it too.
 * @returns whether the instance had one
 * @example
 * ```ts
 * import { deleteRagdoll } from 'aekasha/animation';
 *
 * deleteRagdoll(animationEntityId);
 * ```
 */
export const deleteRagdoll = (entityId: number, world?: ECSWorld): boolean => {
  const ecsWorld = world ?? getECSWorld();
  const data = ecsWorld.getComponent(entityId, ComponentType.ANIMATION);
  if (!data?.ragdoll) return false;
  getRagdollRuntime()?.delete(data, ecsWorld);
  return true;
};

/**
 * An animated instance's ragdoll bodies: each segment's physics entity (a group without a mesh),
 * the body's pose its transform, in the plan's order (a parent before its children). Push one with
 * its body's `applyImpulse`, read its pose from its `TRANSFORM`.
 * @returns the bodies, or undefined without a ragdoll or while its create is in flight
 * @example
 * ```ts
 * import { getRagdollBodies } from 'aekasha/animation';
 *
 * const head = getRagdollBodies(animationEntityId)?.find((body) => body.segment === 'HEAD');
 * ```
 */
export const getRagdollBodies = (
  entityId: number,
  world?: ECSWorld
): readonly RagdollBody[] | undefined => {
  const ragdoll = (world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION)?.ragdoll;
  return ragdoll && ragdoll.phase !== 'CREATING' ? ragdoll.bodies : undefined;
};

/** The root's state at a start's call (`ROOT_STATE`): its body's pose and velocities when it has a
 * body (the step's on `MAIN_THREAD`), else its `TRANSFORM` (else its Object3D's), and the
 * presentation's mount */
const readRootState = (data: AnimationData, entityId: number, world: ECSWorld) => {
  const out = new Float64Array(ROOT_STATE_COUNT);
  const body = world.getRigidBody(entityId);
  const {
    position: p,
    quaternion: q,
    scale,
  } = world.getComponent(entityId, ComponentType.TRANSFORM) ?? data.root;
  if (body) {
    body.readPoseInto(out, ROOT_STATE.X);
    body.readVelocitiesInto(out, ROOT_STATE.LINVEL);
  } else {
    out.set([p.x, p.y, p.z, q.x, q.y, q.z, q.w], ROOT_STATE.X);
  }
  out[ROOT_STATE.SCALE] = scale.x;
  const values = data.presentation?.values;
  if (values) {
    out[ROOT_STATE.MOUNT_X] = values[PRESENTATION.X];
    out[ROOT_STATE.MOUNT_X + 1] = values[PRESENTATION.Y];
    out[ROOT_STATE.MOUNT_X + 2] = values[PRESENTATION.Z];
    out[ROOT_STATE.MOUNT_YAW] = values[PRESENTATION.YAW];
  }
  return out;
};

/**
 * Starts an animated instance's ragdoll: each body enabled, moved to its place in the start's pose
 * (`from`), given the velocity that pose was moving at, and pushed by `impulse`; the pose then
 * blends to the bodies' over `blendTime`. A `VISUAL` start is made from any code, from the shown
 * pose by default. A `SIMULATED` one only inside an `APP_PHYSICS_STEP` system, from the step's
 * state: the plan's standing posture (`'REFERENCE'`) or a clip's pose, placed by the root's body
 * (or its `TRANSFORM`) and the mount, so it's deterministic on `MAIN_THREAD`.
 *
 * Without a pooled ragdoll of its mode the start makes one first (`plan`, `planOptions` as
 * {@link createRagdollAsync}'s): a `VISUAL` one starts once its bodies exist, a frame or more later;
 * a `SIMULATED` one holds the physics step after the call's until they do, and starts there.
 *
 * On a character's instance (its root the character's entity, or its graph attached with
 * `character`) the start hands the body off (`handOff`, default true): a `SIMULATED` ragdoll's
 * capsule leaves the simulation (the control mode `DETACHED`), a `VISUAL` one's stands still where
 * it is (`HELD`), from the controller's next tick (this step's for a start at a step). The stop gives
 * it back, at the app's call (`getUp: 'MANUAL'`, the default) or by itself once the ragdoll lies
 * still (`'AT_REST'`).
 *
 * A graph declaring the Facts `ragdoll` (`BOOL`) and `ragdollGetUp` (`ENUM` of `NONE`, `FRONT`,
 * `BACK`) is told: `ragdoll` is true from the start (a start waiting for its ragdoll's create
 * included) until the stop hands the pose back, `ragdollGetUp` the side it gets up from then.
 * @returns whether it started (or pushed a ragdoll already going): false (warned) for an entity
 * that isn't an animated instance of the default world, a prop with kinematic bodies, physics
 * without a world, a `SIMULATED` start outside an `APP_PHYSICS_STEP` system or from `'SHOWN'`, a
 * clip not found, a ragdoll the fallback couldn't make; false (quietly) when a stop, a delete or a
 * later start came first
 * @remarks A ragdoll already going keeps going: its `from` is ignored and its impulse applied.
 * Make a `SIMULATED` ragdoll in the scene's load code (`createRagdollAsync`) so the start takes a
 * pool; the world's PGS iterations are the scene's to set (4 for a `SIMULATED` ragdoll's joints,
 * warned in the debug env under it).
 * @example
 * ```ts
 * import { startRagdollAsync } from 'aekasha/animation';
 *
 * // A VISUAL ragdoll from the pose as shown, pushed in the chest
 * startRagdollAsync(animationEntityId, {
 *   mode: 'VISUAL',
 *   impulse: { value: { x: 0, y: 20, z: -60 }, segment: 'CHEST' },
 * });
 * ```
 */
export const startRagdollAsync = async (
  entityId: number,
  opts: StartRagdollOptions
): Promise<boolean> => {
  const world = opts.world ?? getECSWorld();
  const label = `startRagdollAsync (entity ${entityId})`;
  const checked = checkRagdollInstance(entityId, world);
  const step = getPhysicsSubStepIndex();
  const why =
    checked.why ??
    (opts.mode === 'SIMULATED' && step < 0
      ? "a SIMULATED start is made inside an APP_PHYSICS_STEP system (the step's state)"
      : opts.mode === 'SIMULATED' && (opts.from as string | undefined) === 'SHOWN'
        ? "a SIMULATED start can't be from the SHOWN pose (the frame's, not the step's)"
        : undefined);
  if (why) {
    lwarn(`${label}: not started: ${why}.`);
    return false;
  }
  const data = checked.data!;
  const root = readRootState(data, entityId, world);
  const runtime = getRagdollRuntime();
  const ragdoll = data.ragdoll;
  // A character's body is handed off by a start, not by a push on a ragdoll already going
  const isGoing = ragdoll?.phase === 'ACTIVE' && ragdoll.mode === opts.mode;
  const character =
    opts.handOff === false || isGoing ? undefined : findRagdollCharacter(data, entityId, world);
  // A JSON character's `ragdoll.getUp` is its starts' default
  const startOpts = character ? withCharacterGetUp(data, opts) : opts;
  if (runtime && ragdoll && ragdoll.mode === opts.mode && ragdoll.phase !== 'CREATING') {
    return runtime.start(data, entityId, world, startOpts, root, character);
  }
  // No pool: the character handed off at the call all the same (this step's tick applies it), the
  // graph told at once; a SIMULATED start holds the next step until its ragdoll is made and started
  const handOffMode = getHandOffMode(opts.mode);
  if (character) setRagdollCharacterMode(character, handOffMode);
  writeRagdollFacts(data, true, 'NONE');
  const releaseGate = opts.mode === 'SIMULATED' ? addPhysicsStepGate(step + 1) : null;
  let isStarted = false;
  try {
    const loaded = runtime ?? (await loadRagdollRuntimeAsync());
    if (world.getComponent(entityId, ComponentType.ANIMATION) !== data) return false;
    isStarted = await loaded.startAfterCreateAsync(
      data,
      entityId,
      world,
      startOpts,
      root,
      !!releaseGate,
      character
    );
    return isStarted;
  } finally {
    releaseGate?.();
    // Not started (refused, stopped or deleted meanwhile): the character back where it stands,
    // unless a later start holds it
    const holder = data.ragdoll;
    if (
      character &&
      !isStarted &&
      character.controlMode === handOffMode &&
      holder?.character !== character &&
      !holder?.pendingStart
    ) {
      setRagdollCharacterMode(character, 'CONTROLLED');
    }
    // And its graph's Facts, unless a ragdoll is going or waiting
    const isGoingNow = holder?.phase === 'ACTIVE' || holder?.phase === 'HANDING_BACK';
    if (!isStarted && !isGoingNow && !holder?.pendingStart) writeRagdollFacts(data, false, 'NONE');
  }
};

/**
 * Stops an animated instance's ragdoll: its bodies disabled where they lie (kept for the next
 * start), the pose blending back from the ragdoll's to the animation's over `blendTime`. A start
 * still waiting for its ragdoll to be made is dropped. A `SIMULATED` ragdoll is stopped inside an
 * `APP_PHYSICS_STEP` system.
 *
 * A character the start handed off gets its body back (`CONTROLLED`, getting up), its capsule
 * moved upright to where the get-up ends: the get-up clip the side it lies on plays (`getUp`: its
 * graph's slots `getUpFront` and `getUpBack` by default) turned so its first frame lies on the
 * ragdoll, on the floor it lies on; the meshes stay where the ragdoll lay until the capsule shows
 * there. Then, when its graph declares the Facts `ragdoll` and `ragdollGetUp`, the graph takes the
 * pose at once: the Facts set (`ragdoll` false, `ragdollGetUp` the side) and the stop's pose made the
 * graph's last, so an `INERTIALIZE` row from its ragdoll AnimState into the get-up starts from where
 * the ragdoll lies; without them the pose blends back. Without the clip, or with `getUp: false`, the
 * capsule goes under the pelvis along the trunk, `ragdollGetUp` is `NONE`, and the pose blends back
 * at once. The place is read from the bodies at the call: a
 * `SIMULATED` stop's at the step, so deterministic on `MAIN_THREAD`.
 *
 * On a dead instance (`startRagdollDeathAsync`) the stop revives it: a dead ragdoll, frozen or
 * not, gets up as any (the Fact `dead` false); a death whose clip still plays is cancelled, its
 * character given back where it stands.
 * @returns whether it stopped a ragdoll, a waiting start or a death: false for an instance without
 * one going, and (warned) for a `SIMULATED` stop outside an `APP_PHYSICS_STEP` system
 * @example
 * ```ts
 * import { stopRagdoll } from 'aekasha/animation';
 *
 * stopRagdoll(animationEntityId, { blendTime: 0.3 });
 * ```
 */
export const stopRagdoll = (entityId: number, opts: StopRagdollOptions = {}): boolean => {
  const world = opts.world ?? getECSWorld();
  const data = world.getComponent(entityId, ComponentType.ANIMATION);
  const runtime = getRagdollRuntime();
  const death = data?.ragdollDeath;
  const mode = data?.ragdoll?.mode ?? death?.mode;
  if (!mode) return false;
  if (mode === 'SIMULATED' && getPhysicsSubStepIndex() < 0) {
    lwarn(
      `stopRagdoll (entity ${entityId}): not stopped: a SIMULATED ragdoll is stopped inside an APP_PHYSICS_STEP system.`
    );
    return false;
  }
  // A death whose ragdoll isn't going yet: cancelled (a waiting start dropped too)
  if (data && death && death.state !== 'DEAD') {
    endRagdollDeath(data, false);
    if (data.ragdoll?.pendingStart && runtime) runtime.stop(data, entityId, world, opts);
    return true;
  }
  if (!data?.ragdoll || !runtime) return false;
  return runtime.stop(data, entityId, world, opts);
};

/**
 * An animated instance's ragdoll: its mode, whether it's going, dead, frozen or a tumble's, the
 * weight the pose takes its bodies' at, its bodies' count and how many sleep.
 * @returns the state, or undefined without a ragdoll
 * @example
 * ```ts
 * import { getRagdollState } from 'aekasha/animation';
 *
 * const state = getRagdollState(animationEntityId);
 * if (state?.isActive && state.sleeping === state.bodyCount) getUp();
 * ```
 */
export const getRagdollState = (entityId: number, world?: ECSWorld): RagdollState | undefined => {
  const ecsWorld = world ?? getECSWorld();
  const data = ecsWorld.getComponent(entityId, ComponentType.ANIMATION);
  const ragdoll = data?.ragdoll;
  if (!ragdoll) return undefined;
  const isCreating = ragdoll.phase === 'CREATING';
  return {
    mode: ragdoll.mode,
    isActive: ragdoll.phase === 'ACTIVE' || ragdoll.pendingStart !== null,
    isDead: !!data.ragdollDeath,
    isFrozen: ragdoll.phase === 'FROZEN',
    isTumble: !!ragdoll.tumble,
    weight: ragdoll.numbers[RAGDOLL_NUMBER.WEIGHT],
    bodyCount: isCreating ? 0 : ragdoll.bodies.length,
    sleeping: getRagdollRuntime()?.countSleeping(data, ecsWorld),
  };
};
