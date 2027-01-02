// The ragdoll runtime (p406 Phase 3, K2-K7, K9, K12): a lazy chunk the API's first call loads. It
// makes an animated instance's ragdoll from its body plan (the plan's cache, or the app's plan):
// a physics entity per body (a group entity, so physics' interpolation writes its pose), placed at
// the instance's shown pose (or a fallback start's pose) and scaled by its skin frame, then the
// joints between them with every setting in their create, then every body disabled (the pool,
// Phase 0's V3: the joints made between enabled bodies, never inserted on disabled ones, i250). In
// a scene's load the whole create is a physics settle wait, so it's in the world before the first
// step on every visit. Then the start (the bodies enabled, moved, given their velocities and the
// push: `RagdollStart.ts`' poses; a character's body handed off, p406 Phase 4), the stop (disabled
// where they lie; a character's capsule put at its get-up's place, `RagdollGetUp.ts`, or its get-up
// played where the capsule is, p406 Phase 5), the shown poses' records and the physics step's work
// (the deaths' schedules, `RagdollDeath.ts`; the get-ups and the dead's freezes at rest,
// `RagdollAtRest.ts`; the tumbles' tethers, `RagdollTether.ts`). A start on an instance whose death
// waits for it (p406 Phase 5, T4) marks it dead: its character held, its rest asked for.
import * as THREE from 'three/webgpu';
import { IS_DEBUG_ENV } from '../../../kernel/config/Config';
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { createGroupEntity } from '../../../kernel/scene/Group';
import { getLoadingSceneId } from '../../../kernel/scene/Scene';
import { lerror, lwarn } from '../../../utils/Logger';
import { RAGDOLL_COLLISION_GROUPS } from '../../physics/InteractionGroups';
import { addPhysicsSettleWait, createPhysicsEntity } from '../../physics/PhysicsEntity';
import { createJoint } from '../../physics/PhysicsJoints';
import type { JointParams } from '../../physics/types/PhysicsJointTypes';
import { getPhysicsState, getPhysicsWorld, isWorkerTarget } from '../../physics/PhysicsState';
import { getAnimationClock, getAnimationInstances } from '../AnimationSystem';
import { PRESENTATION, type AnimationData } from '../AnimationTypes';
import { findSceneRigRagdoll, findSceneRigRoles } from '../graph/AnimGraphSceneData';
import { readInstanceRagdollMeshes } from './RagdollMeshes';
import type { RagdollPlan, RagdollPlanMesh } from './RagdollPlan';
import { getRigRagdollPlan } from './RagdollPlanCache';
import type { RagdollRuntime } from './RagdollSeam';
import type { CharacterObject } from '../../character/CharacterTypes';
import { checkRagdollsAtRest, createRagdollAtRest, createRagdollFreeze } from './RagdollAtRest';
import { findRagdollCharacter, getHandOffMode, setRagdollCharacterMode } from './RagdollCharacter';
import { stepRagdollDeaths } from './RagdollDeath';
import { endRagdollDeath } from './RagdollDeathEnd';
import { writeRagdollFacts } from './RagdollFacts';
import { readRagdollBodyPoses, writeRagdollGetUpPlace } from './RagdollGetUp';
import { applyRagdollPose, holdRagdollFrame, releaseRagdollPresentation } from './RagdollStage';
import { pullRagdollTethers } from './RagdollTether';
import {
  addClipVelocities,
  POSE_FLOATS,
  recordShownPoses,
  VELOCITY_FLOATS,
  writeRecordVelocities,
  writeRootVelocities,
  writeStartPoses,
} from './RagdollStart';
import {
  RAGDOLL_NUMBER,
  RAGDOLL_NUMBER_COUNT,
  ROOT_STATE_COUNT,
  type CreateRagdollOptions,
  type RagdollInstance,
  type RagdollPendingStart,
  type RagdollStartPose,
  type StartRagdollOptions,
  type StopRagdollOptions,
} from './RagdollTypes';

/** How far a skin frame's three scales may differ and still count as one */
const UNIFORM_SCALE_TOLERANCE = 1e-4;

/** The root state a `SHOWN` pose doesn't read */
const NO_ROOT = new Float64Array(ROOT_STATE_COUNT);

/** The last visual group handed out: each `VISUAL` ragdoll's colliders get their own */
let lastVisualGroup = 0;

const frameMatrix = new THREE.Matrix4();
const framePosition = new THREE.Vector3();
const frameRotation = new THREE.Quaternion();
const frameScale = new THREE.Vector3();

/** The plan for an instance: the app's, else its rig's from the cache; or why there's none */
const resolvePlan = (
  data: AnimationData,
  world: ECSWorld,
  opts: CreateRagdollOptions
): RagdollPlan | string => {
  const boneCount = data.rig.parents.length;
  if (opts.plan) {
    const isRigs = opts.plan.bodies.every(
      (body) => body.bone < boneCount && body.bones.every((bone) => bone < boneCount)
    );
    return isRigs ? opts.plan : "its plan's bones aren't the instance's rig's";
  }
  const roles = data.graph?.roles ?? findSceneRigRoles(data.importId);
  if (!roles) {
    return `no roles for its import "${data.importId}": the scene's data has to list the import's rig (its \`rigs\`)`;
  }
  let meshes: readonly RagdollPlanMesh[] | undefined;
  const readMeshes = () => (meshes = readInstanceRagdollMeshes(data, world));
  const result = getRigRagdollPlan(
    data.rig,
    roles,
    findSceneRigRagdoll(data.importId),
    readMeshes,
    opts.planOptions
  );
  if (meshes && meshes.length === 0) return 'it has no skinned meshes to fit a plan to';
  return result.plan ?? `its plan: ${result.error}`;
};

// p406 Phase 5 section 4: a pool made right after a character graph's attach read 1 where the
// mount is 0.88
/**
 * The skin frame's uniform world scale as it shows (else NaN): with a presentation, the root's
 * world scale × the mount's scale, since the mount is written into the skin frame only at the
 * instance's next evaluation; else the skin frame's own.
 */
const readSkinFrameScale = (data: AnimationData) => {
  const { presentation } = data;
  const object = presentation ? data.root : data.skinFrame;
  object.updateWorldMatrix(true, false);
  frameMatrix.copy(object.matrixWorld);
  frameMatrix.decompose(framePosition, frameRotation, frameScale);
  if (presentation) frameScale.multiplyScalar(presentation.values[PRESENTATION.SCALE]);
  const { x, y, z } = frameScale;
  const isUniform =
    Math.abs(x - y) <= UNIFORM_SCALE_TOLERANCE * x &&
    Math.abs(x - z) <= UNIFORM_SCALE_TOLERANCE * x;
  return isUniform && x > 0 ? x : NaN;
};

/** A capsule's volume: its cylinder and its two half spheres */
const capsuleVolume = (radius: number, halfHeight: number) =>
  Math.PI * radius * radius * (2 * halfHeight) + (4 / 3) * Math.PI * radius ** 3;

/** Starts each body's create at its world pose in `poses` (7 floats a body): its group entity's
 * id and the create */
const startBodyCreates = (
  entityId: number,
  world: ECSWorld,
  ragdoll: RagdollInstance,
  poses: Float64Array
) => {
  const { plan, scale } = ragdoll;
  const appId = world.getComponent(entityId, ComponentType.APP_ID)?.id;
  return plan.bodies.map((body, i) => {
    const p = i * POSE_FLOATS;
    const translation = { x: poses[p], y: poses[p + 1], z: poses[p + 2] };
    const rotation = { x: poses[p + 3], y: poses[p + 4], z: poses[p + 5], w: poses[p + 6] };
    const groupId = createGroupEntity(
      {
        ...(appId !== undefined ? { appId: `${appId}:ragdoll:${body.segment}` } : {}),
        position: translation,
        quaternion: new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w),
      },
      {
        world,
        persistent: false,
        managedBy: { manager: 'RAGDOLL', ownerId: String(entityId), role: body.segment },
      }
    );
    ragdoll.bodies.push({ segment: body.segment, entityId: groupId });
    const radius = body.radius * scale;
    const halfHeight = body.halfHeight * scale;
    const isVisual = ragdoll.visualGroup !== undefined;
    // A capsule without a cylinder is a ball: the backend's shapes take a 0 size for their default
    // (docs/issues/i090_physics-shape-zero-size-takes-the-default.md)
    const isBall = halfHeight <= 0;
    return createPhysicsEntity(
      {
        colliders: {
          ...(isBall
            ? { type: 'BALL' as const, radius }
            : { type: 'CAPSULE' as const, radius, halfHeight }),
          density: body.mass / capsuleVolume(radius, Math.max(0, halfHeight)),
          collisionGroups: RAGDOLL_COLLISION_GROUPS,
          ...(isVisual ? { visualGroup: ragdoll.visualGroup } : {}),
        },
        body: {
          rigidType: 'DYNAMIC',
          translation,
          rotation,
          angularDamping: body.angularDamping,
          ...(isVisual ? { userData: { excludeFromProbe: true } } : {}),
        },
        target: groupId,
      },
      // Out of the tiers while pooled (a creation scope's tier ignored): the pool's disable is its own
      { world, initialTier: 'FULL' }
    );
  });
};

/** A joint's params with its bodies and the anchors scaled */
const toJointParams = (
  ragdoll: RagdollInstance,
  joint: RagdollPlan['joints'][number]
): JointParams => {
  const { scale } = ragdoll;
  const { anchor1: a1, anchor2: a2 } = joint.params;
  return {
    ...joint.params,
    body1Id: ragdoll.bodyIds[joint.parent],
    body2Id: ragdoll.bodyIds[joint.child],
    anchor1: { x: a1.x * scale, y: a1.y * scale, z: a1.z * scale },
    anchor2: { x: a2.x * scale, y: a2.y * scale, z: a2.z * scale },
  } as JointParams;
};

/** Deletes a ragdoll's body entities (their bodies, colliders and joints go with them) */
const deleteBodies = (ragdoll: RagdollInstance, world: ECSWorld) => {
  for (const body of ragdoll.bodies) world.deleteEntity(body.entityId);
};

/** Whether a ragdoll's create should stop: deleted, or its instance gone */
const isStale = (
  ragdoll: RagdollInstance,
  data: AnimationData,
  entityId: number,
  world: ECSWorld
) => ragdoll.isDeleted || data.ragdoll !== ragdoll || !world.isAlive(entityId);

/** The create's work after the checks: the bodies, the joints, the disable */
const buildRagdollAsync = async (
  data: AnimationData,
  entityId: number,
  world: ECSWorld,
  ragdoll: RagdollInstance,
  poses: Float64Array
) => {
  const label = `createRagdollAsync (entity ${entityId})`;
  const fail = (what: string, err: unknown) => {
    lerror(`${label}: ${what} failed.`, err);
    if (data.ragdoll === ragdoll) data.ragdoll = null;
    deleteBodies(ragdoll, world);
    return false;
  };
  let bodyEntityIds: number[];
  try {
    bodyEntityIds = await Promise.all(startBodyCreates(entityId, world, ragdoll, poses));
  } catch (err) {
    return fail('a body', err);
  }
  if (isStale(ragdoll, data, entityId, world)) {
    deleteBodies(ragdoll, world);
    return false;
  }
  for (const id of bodyEntityIds) {
    ragdoll.bodyIds.push(world.getRigidBody(id)!.id);
    ragdoll.bodyObjects.push(world.getComponent(id, ComponentType.OBJECT3D)!.value);
  }
  try {
    const joints = await Promise.all(
      ragdoll.plan.joints.map((joint) => createJoint(toJointParams(ragdoll, joint)))
    );
    for (const joint of joints) ragdoll.jointIds.push(joint.id);
  } catch (err) {
    return fail('a joint', err);
  }
  if (isStale(ragdoll, data, entityId, world)) {
    deleteBodies(ragdoll, world);
    return false;
  }
  for (const id of bodyEntityIds) world.getRigidBody(id)!.setEnabled(false);
  ragdoll.phase = 'POOLED';
  return true;
};

/** A character a ragdoll still holds (`HELD`, `DETACHED`: a death detaches a `VISUAL` one's too)
 * back to its controller where its capsule is (a delete's; a stop places it) */
const releaseCharacter = (ragdoll: RagdollInstance) => {
  const character = ragdoll.character;
  ragdoll.character = null;
  if (character && (ragdoll.phase === 'ACTIVE' || ragdoll.phase === 'FROZEN')) {
    const mode = character.controlMode;
    if (mode === 'HELD' || mode === 'DETACHED') setRagdollCharacterMode(character, 'CONTROLLED');
  }
};

/** Stops a ragdoll: a create in flight undoes what it made, the bodies are deleted, a character it
 * held given back */
const deleteRagdoll = (data: AnimationData, world: ECSWorld) => {
  const ragdoll = data.ragdoll;
  if (!ragdoll) return;
  ragdoll.isDeleted = true;
  releaseCharacter(ragdoll);
  ragdoll.atRest = null;
  ragdoll.tumble = null;
  data.ragdoll = null;
  // Its death ends with it (the Fact `dead` written with the others)
  endRagdollDeath(data, false);
  writeRagdollFacts(data, false, 'NONE');
  // A blend stops at once: the animation's pose at the root's place from the next frame
  if (ragdoll.isPosing) releaseRagdollPresentation(data);
  deleteBodies(ragdoll, world);
};

/** A fallback start's pose and root state, for a create that places the bodies there */
type CreateStart = { from: RagdollStartPose; root: Float64Array; isGated: boolean };

/** Makes an instance's ragdoll (`createRagdollAsync`, a start's fallback) */
const createRagdoll = (
  data: AnimationData,
  entityId: number,
  world: ECSWorld,
  opts: CreateRagdollOptions,
  start?: CreateStart
): Promise<boolean> => {
  const label = `${start ? 'startRagdollAsync' : 'createRagdollAsync'} (entity ${entityId})`;
  const refuse = (why: string) => {
    lwarn(`${label}: no ragdoll: ${why}.`);
    return Promise.resolve(false);
  };
  const plan = resolvePlan(data, world, opts);
  if (typeof plan === 'string') return refuse(plan);
  const scale = readSkinFrameScale(data);
  if (Number.isNaN(scale)) return refuse("its skin frame's world scale isn't uniform");
  const existing = data.ragdoll;
  if (existing && !existing.isDeleted) {
    if (existing.mode === opts.mode && existing.plan === plan && existing.scale === scale) {
      return existing.created;
    }
    if (IS_DEBUG_ENV && existing.mode !== opts.mode) {
      lwarn(`${label}: its ${existing.mode} ragdoll is deleted for a ${opts.mode} one.`);
    }
    deleteRagdoll(data, world);
  }
  if (
    IS_DEBUG_ENV &&
    opts.mode === 'SIMULATED' &&
    !start?.isGated &&
    getLoadingSceneId() === null
  ) {
    lwarn(
      `${label}: a SIMULATED ragdoll made outside a scene's load may step before its bodies are pooled (WORKER_THREAD): not deterministic. Make it in the scene's load code.`
    );
  }
  const count = plan.bodies.length;
  const ragdoll: RagdollInstance = {
    mode: opts.mode,
    plan,
    scale,
    visualGroup: opts.mode === 'VISUAL' ? ++lastVisualGroup : undefined,
    bodies: [],
    bodyIds: [],
    jointIds: [],
    phase: 'CREATING',
    pendingStart: null,
    isDeleted: false,
    created: Promise.resolve(false),
    isPosing: false,
    bodyObjects: [],
    snapshot: new Float32Array(data.rig.restTRS.length),
    heldFrame: Float64Array.of(0, 0, 0, 0, 0, 0, 1),
    character: null,
    side: null,
    getUp: null,
    isGetUpAtCapsule: false,
    tumble: null,
    atRest: null,
    isFrozenPosed: false,
    numbers: new Float64Array(RAGDOLL_NUMBER_COUNT),
    records: new Float64Array(2 * count * POSE_FLOATS),
    scratch: {
      poses: new Float64Array(count * POSE_FLOATS),
      velocities: new Float64Array(count * VELOCITY_FLOATS),
    },
  };
  const poses = ragdoll.scratch.poses;
  const why = writeStartPoses(data, ragdoll, start?.from ?? 'SHOWN', start?.root ?? NO_ROOT, poses);
  if (why) return refuse(why);
  data.ragdoll = ragdoll;
  ragdoll.created = buildRagdollAsync(data, entityId, world, ragdoll, poses.slice());
  // In a load, stepping is released only once the joints and the disables are in too
  addPhysicsSettleWait(ragdoll.created);
  return ragdoll.created;
};

/** The worlds a SIMULATED start warned about their PGS iterations */
const pgsWarned = new WeakSet<object>();
// p406 Phase 2's R8
/** The internal PGS iterations a SIMULATED ragdoll's joints want (they stretch under it) */
const SIMULATED_PGS = 4;

/** Warns once per world that a SIMULATED ragdoll's joints want more PGS iterations */
const checkPgsIterations = (label: string) => {
  const physicsWorld = getPhysicsWorld();
  if (!physicsWorld || pgsWarned.has(physicsWorld)) return;
  const iterations = physicsWorld.getNumInternalPgsIterationsSync();
  if (iterations >= SIMULATED_PGS) return;
  pgsWarned.add(physicsWorld);
  lwarn(
    `${label}: the world steps ${iterations} internal PGS iteration(s): a SIMULATED ragdoll's joints stretch under ${SIMULATED_PGS}. Set getPhysicsWorld().setNumInternalPgsIterations(${SIMULATED_PGS}) in the scene's load code (it changes every body's solve).`
  );
};

/** Whether every body of a ragdoll is alive; else the ragdoll is deleted, warned */
const checkBodies = (data: AnimationData, world: ECSWorld, label: string) => {
  const ragdoll = data.ragdoll!;
  for (const body of ragdoll.bodies) {
    const rb = world.isAlive(body.entityId) ? world.getRigidBody(body.entityId) : undefined;
    if (rb && !rb.isBeingDeleted) continue;
    lwarn(
      `${label}: the body of its ragdoll's ${body.segment} was deleted (a world bounds exit, the app): the ragdoll is deleted.`
    );
    deleteRagdoll(data, world);
    return false;
  }
  return true;
};

/** Pushes a ragdoll: on one segment's body, or on each by its share of the mass */
const applyRagdollImpulse = (
  ragdoll: RagdollInstance,
  world: ECSWorld,
  impulse: NonNullable<StartRagdollOptions['impulse']>,
  label: string
) => {
  const { bodies } = ragdoll.plan;
  const { x, y, z } = impulse.value;
  if (impulse.segment !== undefined) {
    const b = bodies.findIndex((body) => body.segment === impulse.segment);
    if (b < 0) {
      lwarn(`${label}: its ragdoll has no ${impulse.segment} body: no impulse.`);
      return;
    }
    world.getRigidBody(ragdoll.bodies[b].entityId)!.applyImpulse({ x, y, z }, true);
    return;
  }
  let total = 0;
  for (const body of bodies) total += body.mass;
  bodies.forEach((body, b) => {
    const share = body.mass / total;
    world
      .getRigidBody(ragdoll.bodies[b].entityId)!
      .applyImpulse({ x: x * share, y: y * share, z: z * share }, true);
  });
};

/** Clears a ragdoll's shown poses' records */
const clearRecords = (ragdoll: RagdollInstance) => {
  ragdoll.numbers[RAGDOLL_NUMBER.RECORD_COUNT] = 0;
};

/** A ragdoll just started on an instance whose death waits for it: dead, its character the
 * death's (the schedule sets its control mode), no tumble's, its rest asked for (a `FREEZE` at rest)
 * and the death's call resolved */
const markDead = (data: AnimationData, entityId: number) => {
  const ragdoll = data.ragdoll!;
  const death = data.ragdollDeath!;
  death.state = 'DEAD';
  ragdoll.character = death.character ?? ragdoll.character;
  ragdoll.tumble = null;
  ragdoll.atRest =
    death.rest === 'FREEZE'
      ? createRagdollFreeze(entityId, ragdoll.plan.bodies.length, death.opts.atRest)
      : null;
  death.removeListener?.();
  death.removeListener = null;
  death.settle?.(true);
  death.settle = null;
};

/** Starts a pooled ragdoll (or pushes one already going), handing `character` off: the API's
 * checks done */
const startRagdoll: RagdollRuntime['start'] = (data, entityId, world, opts, root, character) => {
  const label = `startRagdollAsync (entity ${entityId})`;
  if (!checkBodies(data, world, label)) return false;
  const ragdoll = data.ragdoll!;
  ragdoll.pendingStart = null;
  if (ragdoll.phase === 'ACTIVE') {
    if (opts.impulse) applyRagdollImpulse(ragdoll, world, opts.impulse, label);
    return true;
  }
  const { poses, velocities } = ragdoll.scratch;
  const from = opts.from ?? 'SHOWN';
  const why = writeStartPoses(data, ragdoll, from, root, poses);
  if (why) {
    lwarn(`${label}: not started: ${why}.`);
    return false;
  }
  const count = ragdoll.plan.bodies.length;
  const isShownMotion =
    from === 'SHOWN' && writeRecordVelocities(ragdoll, getAnimationClock(world), velocities);
  if (!isShownMotion) writeRootVelocities(count, root, poses, velocities);
  // A clip's own motion on top (T5): a death from its clip keeps falling as the clip fell
  if (typeof from === 'object') {
    addClipVelocities(
      data,
      ragdoll,
      from,
      root,
      poses,
      getPhysicsState().timestepRatio,
      velocities
    );
  }
  if (IS_DEBUG_ENV && ragdoll.mode === 'SIMULATED') checkPgsIterations(label);
  for (let b = 0; b < count; b++) {
    const bodyEntityId = ragdoll.bodies[b].entityId;
    const rb = world.getRigidBody(bodyEntityId)!;
    const p = b * POSE_FLOATS;
    const v = b * VELOCITY_FLOATS;
    rb.setEnabled(true);
    // Moved with its interpolation snapped, so it doesn't streak from where it lay
    world.setTransform(bodyEntityId, {
      pos: { x: poses[p], y: poses[p + 1], z: poses[p + 2] },
      rot: { x: poses[p + 3], y: poses[p + 4], z: poses[p + 5], w: poses[p + 6] },
      resetVelocity: true,
    });
    // Its Object3D there too: the stage reads it, and physics' interpolation writes it only at the
    // next frame's sync, so a start before this frame's posing (a tumble's, from a listener at
    // `APP_RENDER_SYNC`) showed the bodies where they were pooled for a frame (p406 Phase 5)
    const object = ragdoll.bodyObjects[b];
    object.position.set(poses[p], poses[p + 1], poses[p + 2]);
    object.quaternion.set(poses[p + 3], poses[p + 4], poses[p + 5], poses[p + 6]);
    object.updateMatrixWorld();
    rb.setLinvel({ x: velocities[v], y: velocities[v + 1], z: velocities[v + 2] }, true);
    rb.setAngvel({ x: velocities[v + 3], y: velocities[v + 4], z: velocities[v + 5] }, true);
  }
  if (opts.impulse) applyRagdollImpulse(ragdoll, world, opts.impulse, label);
  // The character's body handed off (its tick applies it, this step's for a start at a step), and
  // its get-up at rest asked for
  ragdoll.character = character ?? null;
  ragdoll.getUp = null;
  ragdoll.isGetUpAtCapsule = false;
  // A tumble's start marks its ragdoll after this call (`setRagdollOnTumble`)
  ragdoll.tumble = null;
  ragdoll.atRest = character ? createRagdollAtRest(entityId, count, opts.getUp) : null;
  if (character) setRagdollCharacterMode(character, getHandOffMode(ragdoll.mode));
  if (data.ragdollDeath && data.ragdollDeath.state !== 'DEAD') markDead(data, entityId);
  writeRagdollFacts(data, true, 'NONE');
  const { numbers } = ragdoll;
  const blendTime = opts.blendTime ?? 0.1;
  numbers[RAGDOLL_NUMBER.TARGET] = 1;
  numbers[RAGDOLL_NUMBER.RATE] = blendTime > 0 ? 1 / blendTime : Infinity;
  clearRecords(ragdoll);
  ragdoll.phase = 'ACTIVE';
  // The RAGDOLL stage from the next pose, the weight from where it is (0, or a stop's blend)
  ragdoll.isPosing = true;
  data.player.dirty = true;
  return true;
};

/** A start with no pool to take (K5's fallback): makes or waits for the ragdoll, then starts it */
const startAfterCreateAsync: RagdollRuntime['startAfterCreateAsync'] = async (
  data,
  entityId,
  world,
  opts,
  root,
  isGated,
  character
) => {
  // Out of the caller's step: the bodies are made between steps (a step gate holds the next)
  await Promise.resolve();
  if (world.getComponent(entityId, ComponentType.ANIMATION) !== data) return false;
  const pending: RagdollPendingStart = { opts };
  const existing = data.ragdoll;
  let created: Promise<boolean>;
  if (existing && !existing.isDeleted && existing.mode === opts.mode) {
    if (existing.phase !== 'CREATING') {
      return startRagdoll(data, entityId, world, opts, root, character);
    }
    created = existing.created;
  } else {
    const { mode, plan, planOptions } = opts;
    const from = opts.from ?? 'SHOWN';
    created = createRagdoll(
      data,
      entityId,
      world,
      { mode, plan, planOptions },
      {
        from,
        root,
        isGated,
      }
    );
  }
  const ragdoll = data.ragdoll;
  if (!ragdoll || ragdoll.phase !== 'CREATING') return false;
  ragdoll.pendingStart = pending;
  if (!(await created)) return false;
  // A stop, a later start or a delete meanwhile wins
  if (data.ragdoll !== ragdoll || ragdoll.pendingStart !== pending) return false;
  return startRagdoll(data, entityId, world, opts, root, character);
};

/** A stop's get-up kept for the hand-over (the side, the clip's start, the visual's yaw): with a
 * clip, the stage shows the stop's pose at weight 1 (`HANDING_BACK`) until it hands it over, else
 * the character is dropped. Whether it's handing back */
const startHandingBack = (
  ragdoll: RagdollInstance,
  side: RagdollInstance['side'],
  start: RagdollInstance['getUp'],
  visualYaw: number
) => {
  ragdoll.side = side;
  ragdoll.getUp = start;
  if (!start) {
    ragdoll.character = null;
    return false;
  }
  ragdoll.phase = 'HANDING_BACK';
  ragdoll.numbers[RAGDOLL_NUMBER.GET_UP_YAW] = visualYaw;
  ragdoll.numbers[RAGDOLL_NUMBER.WEIGHT] = 1;
  ragdoll.numbers[RAGDOLL_NUMBER.TARGET] = 1;
  return true;
};

/** A stop on a character: its capsule put where the get-up ends (or under the pelvis), upright,
 * through its control mode; with a get-up clip the stage shows the stop's pose until the capsule
 * shows there (`HANDING_BACK`) and hands it over to the graph, else the blend back starts at once.
 * Whether it's handing back */
const handBackCharacter = (
  data: AnimationData,
  ragdoll: RagdollInstance,
  character: CharacterObject,
  world: ECSWorld,
  opts: StopRagdollOptions
): boolean => {
  const poses = ragdoll.scratch.poses;
  readRagdollBodyPoses(ragdoll, world, poses);
  const { side, isClip, place, start, visualYaw } = writeRagdollGetUpPlace(
    data,
    ragdoll,
    character,
    poses,
    opts.getUp
  );
  setRagdollCharacterMode(character, 'CONTROLLED', place);
  return startHandingBack(ragdoll, isClip ? side : null, start, visualYaw);
};

/** A stop whose get-up plays where the capsule is (`getUp.at: 'CAPSULE'`, a tumble's): on its
 * instance's character (the start's, else the root's), the capsule left where it is (a character
 * the start held given back where it stands), the side and the clip the ragdoll's; handed over at
 * once. Whether it's handing back */
const handBackAtCapsule = (
  data: AnimationData,
  entityId: number,
  ragdoll: RagdollInstance,
  world: ECSWorld,
  opts: StopRagdollOptions
): boolean => {
  const held = ragdoll.character;
  const character = held ?? findRagdollCharacter(data, entityId, world);
  if (!character) return false;
  if (held) setRagdollCharacterMode(held, 'CONTROLLED');
  const poses = ragdoll.scratch.poses;
  readRagdollBodyPoses(ragdoll, world, poses);
  const { side, isClip, visualYaw, start } = writeRagdollGetUpPlace(
    data,
    ragdoll,
    character,
    poses,
    opts.getUp
  );
  ragdoll.character = character;
  ragdoll.isGetUpAtCapsule = true;
  return startHandingBack(ragdoll, isClip ? side : null, start, visualYaw);
};

/** Stops a ragdoll: its bodies disabled where they lie (a waiting start dropped), a character it
 * held given back */
const stopRagdoll: RagdollRuntime['stop'] = (data, entityId, world, opts) => {
  const ragdoll = data.ragdoll!;
  if (ragdoll.pendingStart) {
    // Its start resolves false, and its API call gives back the character it handed off
    ragdoll.pendingStart = null;
    return true;
  }
  if (ragdoll.phase !== 'ACTIVE' && ragdoll.phase !== 'FROZEN') return false;
  if (!checkBodies(data, world, `stopRagdoll (entity ${entityId})`)) return true;
  // A revive (T7): the death ends, the Fact `dead` false at once (the get-up's rows read `ragdoll`)
  endRagdollDeath(data, false);
  for (const body of ragdoll.bodies) world.getRigidBody(body.entityId)!.setEnabled(false);
  // The pose as shown (the stage's last): what the blend back holds the body bones at, where the
  // meshes are now in the world (the root may move under them)
  ragdoll.snapshot.set(data.pose);
  holdRagdollFrame(data, ragdoll);
  const { numbers } = ragdoll;
  const blendTime = opts.blendTime ?? 0.2;
  numbers[RAGDOLL_NUMBER.TARGET] = 0;
  numbers[RAGDOLL_NUMBER.RATE] = blendTime > 0 ? 1 / blendTime : Infinity;
  clearRecords(ragdoll);
  data.player.dirty = true;
  ragdoll.phase = 'POOLED';
  ragdoll.side = null;
  ragdoll.getUp = null;
  ragdoll.isGetUpAtCapsule = false;
  ragdoll.atRest = null;
  ragdoll.tumble = null;
  ragdoll.isFrozenPosed = false;
  const character = ragdoll.character;
  const getUp = opts.getUp;
  const isAtCapsule = typeof getUp === 'object' && getUp.at === 'CAPSULE';
  const isHandingBack = isAtCapsule
    ? handBackAtCapsule(data, entityId, ragdoll, world, opts)
    : character
      ? handBackCharacter(data, ragdoll, character, world, opts)
      : false;
  // No get-up to hand over to (not a character's, `getUp: false`, no clip): the graph's Facts now
  if (!isHandingBack) writeRagdollFacts(data, false, 'NONE');
  return true;
};

/** How many of an active ragdoll's bodies sleep (MAIN_THREAD only) */
const countSleeping: RagdollRuntime['countSleeping'] = (data, world) => {
  const ragdoll = data.ragdoll;
  if (!ragdoll || isWorkerTarget()) return undefined;
  if (ragdoll.phase !== 'ACTIVE') return 0;
  let sleeping = 0;
  for (const body of ragdoll.bodies) {
    if (world.getRigidBody(body.entityId)?.isSleepingSync()) sleeping++;
  }
  return sleeping;
};

/**
 * The ragdoll runtime (the seam's): its chunk's entry.
 * @internal
 */
export const ragdollRuntime: RagdollRuntime = {
  create: (data, entityId, world, opts) => createRagdoll(data, entityId, world, opts),
  delete: deleteRagdoll,
  start: startRagdoll,
  startAfterCreateAsync,
  stop: stopRagdoll,
  countSleeping,
  step: (world, dt) => {
    stepRagdollDeaths(world, dt);
    checkRagdollsAtRest(world, dt);
    pullRagdollTethers(world, dt);
  },
  markDead,
  checkSimulatedWorld: (label) => {
    if (IS_DEBUG_ENV) checkPgsIterations(label);
  },
  applyPose: applyRagdollPose,
  recordPose: (data, world) => {
    const ragdoll = data.ragdoll!;
    if (ragdoll.mode !== 'VISUAL' || ragdoll.phase !== 'POOLED') return;
    recordShownPoses(data, ragdoll, getAnimationClock(world));
  },
  exitScene: (world) => {
    // Physics' exit deletes the bodies with every physics entity: only the state goes here
    const { data } = getAnimationInstances(world);
    for (const instance of data) {
      endRagdollDeath(instance, false);
      if (!instance.ragdoll) continue;
      if (instance.ragdoll.isPosing) releaseRagdollPresentation(instance);
      instance.ragdoll.isDeleted = true;
      instance.ragdoll = null;
    }
  },
};
