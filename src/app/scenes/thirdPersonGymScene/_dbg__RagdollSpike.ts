import {
  ECSSystemStage,
  createGeometry,
  createMaterial,
  createMeshEntity,
  getCurrentSceneId,
  getECSWorld,
  lerror,
  llog,
} from 'aekasha';
import type { GeoProps } from 'aekasha';
import {
  addPhysicsStepGate,
  createJoint,
  createPhysicsEntity,
  getPhysicsSimClock,
  getPhysicsState,
  getPhysicsSubStepIndex,
  getPhysicsWorld,
  RAGDOLL_COLLISION_GROUPS,
} from 'aekasha/physics';
import type { JointAxisLimits, JointParams } from 'aekasha/physics';
import {
  createRagdollAsync as createInstanceRagdollAsync,
  getRagdollState,
  startRagdollAsync,
  stopRagdoll,
} from 'aekasha/animation';
import { getEntityIdByAppId, spawnImportedAsset } from 'aekasha';
import * as THREE from 'three/webgpu';
import {
  axisAngle,
  buildSpikeRagdoll,
  createSpikeRunStats,
  mul,
  sampleSpikeRagdoll,
  type SpikeBodyState,
  type SpikeLimitSet,
  type SpikeRagdoll,
  type SpikeRunStats,
  type SpikeVec,
} from './ragdollSpikeLayout';

/**
 * p406 Phase 0's spike in the gym (docs/plans/p406_ragdoll.md S6, Sections 2-4): the hand-made
 * ragdoll of `ragdollSpikeLayout.ts` made through the engine's API (the spike's seam: a spherical
 * joint's frames, axis limits and friction), so it runs in all three physics targets, and S4's
 * figures logged from the bodies' synced state. Debug env only: the gym `import()`s it behind
 * `IS_DEBUG_ENV` for `?ragdollSpike=<case>`.
 *
 * - `?ragdollSpike=drop`: one ragdoll standing, tilted 20°, its feet 2 m over the ground, 9 m
 *   from the player's start; `pile`: three lying, dropped over each other.
 * - `visualCorner` and `visualProps` (Section 3, the hash): a visual ragdoll (its colliders'
 *   `visualGroup` (Phase 1's name for the spike's `visualRagdoll`), the contact-pair hook refusing dynamic bodies; its bodies' user data
 *   `excludeFromProbe`) lying in the ground's corner 90 m out, or dropped through the cube and the
 *   two Suzannes as they fall. Both keep the world's PGS iterations (so their base run is the gym
 *   with no ragdoll param). `?ragdollSpikeHook=off` leaves their `visualGroup` out (still left
 *   out of the probe, but meeting every body): the hash check seen to fail.
 * - `pool`, `create` and `soak` (Section 4, i250): a simulated ragdoll lying from the load, 4 m
 *   from the spot ("the other joints"), and one that starts falling at step 300 (its feet 2 m up,
 *   tilted 20°, pushed at 1 m/s): `pool` makes it in the load and disables it before the first
 *   step, then enables it at step 300 from an `APP_PHYSICS_STEP` system, its poses and velocities
 *   set then (one-way commands, so captured for that step in the worker targets); `create` makes
 *   it at step 300: synchronously inside that step on `MAIN_THREAD`, behind a step gate at 300 in
 *   the worker targets (requested after step 299, the gate released once every body and joint is
 *   made), and `?ragdollSpikeCreate=gate` takes the gate on `MAIN_THREAD` too. The figures at step
 *   900: the faller's (S4's, its rest window the last 2 s) and the other's over steps 300-900,
 *   the other kept awake from step 300 on (`wakeUp()` every step), so its joints are solved.
 *   `soak`: a pool of two, one enabled and dropped every 300 steps while the other is disabled
 *   where it lay, beside the lying one, for 18 000 steps (5 minutes), a `[RagdollSpike] soak` line
 *   every 1800 steps: the other's fastest body and how far it rose or drifted from where it lay at
 *   step 300, and the fallers' fastest body.
 *   `lie` and `soakLie`: the lying ragdoll alone (kept awake the same way), the controls of
 *   `pool` and `create` and of `soak`.
 * - `mannequin` (p406 Phase 3 section 3, through `aekasha/animation`'s ragdoll API): the Ækasha
 *   mannequin (the gym's player's import, its rig in the scene's data) standing in its bind pose at
 *   the spot, its `VISUAL` ragdoll pooled in the load; every 7 s it's started from the shown pose
 *   at 1 s (pushed in the chest, the seed's direction) and stopped at 6 s (a 0.3 s blend back),
 *   each logged with its state. It keeps the world's PGS iterations, as the visual cases do, and
 *   puts the scene's camera 3.5 m from the spot (the characters off, no rig moves it).
 * - `character` (p406 Phase 4 section 4): two mannequins as characters on the toolkit graph, a
 *   SIMULATED and a VISUAL ragdoll each, knocked down and getting up at rest
 *   (`_dbg__RagdollSpikeCharacter.ts`); `?ragdollSpikeCharacter=simulated` the SIMULATED one alone.
 * - `tumble` (p406 Phase 5 section 4): the gym's player's tumbles shown as its VISUAL ragdoll
 *   (`setRagdollOnTumble`; the characters on, the world's PGS kept; `_dbg__RagdollSpikeTumble.ts`),
 *   `?ragdollSpikeTether=off` without the tether, `=<slack>,<time>,<maxAcceleration>` its numbers.
 * - `death` (p406 Phase 5 section 4): two mannequin characters on the toolkit graph dying
 *   (`startRagdollDeathAsync`), SIMULATED at a step and VISUAL, each revived 6 s after
 *   (`_dbg__RagdollSpikeDeath.ts`); `?ragdollSpikeCharacter=simulated` the SIMULATED one alone.
 * - `?ragdollSpikeSetup=tuned` (the default: Section 1's pick, centred anatomical limits, angular
 *   damping 2, joint friction 0.5, the world's internal PGS iterations 4) or `plan` (p401's
 *   ranges, no damping or friction, the world's settings).
 * - `?ragdollSpikeSeed=<n>` turns the case about y by n × 45° (the fall's direction).
 * - `?ragdollSpikePgs=<n>` sets the world's internal PGS iterations whatever the case (the hash
 *   runs' base needs the same as its ragdoll runs).
 *
 * The figures (`[RagdollSpike]`, a table) at 5 s and 10 s of simulated time after the load: the
 * worst of S4 so far, the rest window the last 2 s before 10 s. Phase 8 deletes it unless it's
 * still worth a run.
 */

export type RagdollSpikeCase =
  | 'drop'
  | 'pile'
  | 'visualCorner'
  | 'visualProps'
  | 'pool'
  | 'create'
  | 'soak'
  | 'lie'
  | 'soakLie'
  | 'mannequin'
  | 'character'
  | 'tumble'
  | 'death';

const VISUAL_CASES: RagdollSpikeCase[] = ['visualCorner', 'visualProps', 'mannequin', 'tumble'];
/** Section 4's cases (i250) */
const I250_CASES: RagdollSpikeCase[] = ['pool', 'create', 'soak', 'lie', 'soakLie'];
export type RagdollSpikeSetupName = 'tuned' | 'plan';

/** The spike's URL params, as the gym reads them */
export type RagdollSpikeParams = {
  spikeCase: RagdollSpikeCase | null;
  setup: RagdollSpikeSetupName;
  pgs: number | null;
  /** The case turned about y by seed × 45° (the fall's direction), as the Node sweep's seeds */
  seed: number;
  /** A visual case without the contact-pair hook (`?ragdollSpikeHook=off`): its bodies still left
   * out of the probe, but meeting every body, so the hash check is seen to fail */
  isHookOff?: boolean;
  /** `create` behind the step gate on MAIN_THREAD too (`?ragdollSpikeCreate=gate`) */
  isCreateGated?: boolean;
  /** `character` with the SIMULATED mannequin alone (`?ragdollSpikeCharacter=simulated`): the
   * scene runner's path hash, which the VISUAL one's frame-timed get-up would move */
  isSimulatedOnly?: boolean;
  /** `tumble`'s tether (`?ragdollSpikeTether=`): `off`, or `<slack>,<time>,<maxAcceleration>`
   * (empty ones the defaults); null for the defaults */
  tether?: string | null;
};

type SpikeSetup = {
  limitSet: SpikeLimitSet;
  angularDamping: number;
  jointFriction: number;
  pgs: number | null;
};

const SETUPS: Record<RagdollSpikeSetupName, SpikeSetup> = {
  tuned: { limitSet: 'ANATOMICAL_CENTRED', angularDamping: 2, jointFriction: 0.5, pgs: 4 },
  plan: { limitSet: 'ALL', angularDamping: 0, jointFriction: 0, pgs: null },
};

/** The ground's top in the gym */
const GROUND_Y = -1.9;
/** Where the cases stand: clear ground 9 m from the player's start */
const SPOT = { x: 8, z: -14 };
/** The ground's corner (its box is 200 m a side), away from every other body */
const CORNER = { x: 90, z: 90 };
/** Over the cube at (2, 2, 2) and the Suzannes at (4, 2, 3) and (4, 6, 3), as they fall */
const PROPS_SPOT = { x: 3, z: 2.5 };
/** Section 4: where the other ragdoll lies, 4 m from the faller's spot */
const OTHER_SPOT = { x: 12, z: -14 };
/** The step the pooled or created ragdoll starts falling at, and the one its figures are at */
const START_STEP = 300;
const FIGURES_STEP = 900;
/** The faller's push, every body */
const PUSH: SpikeVec = { x: 0, y: 0, z: 1 };
const ZERO: SpikeVec = { x: 0, y: 0, z: 0 };
const SOAK_CYCLE_STEPS = 300;
const SOAK_REPORT_STEPS = 1800;
const SOAK_STEPS = 18_000;
const SYSTEM_ID = 'ragdollSpikeFigures';
const STEP_SYSTEM_ID = 'ragdollSpikeStep';
const REPORT_SECONDS = [5, 10];
const REST_SECONDS = 2;
const STEP_HZ = 60;

// The engine's RAGDOLL group, filtering all but CHARACTER (Phase 1's preset)
const RAGDOLL_GROUPS = RAGDOLL_COLLISION_GROUPS;

const X = { x: 1, y: 0, z: 0 };
const Y = { x: 0, y: 1, z: 0 };

const getCaseRagdolls = (
  spikeCase: RagdollSpikeCase,
  limitSet: SpikeLimitSet,
  seed: number
): SpikeRagdoll[] => {
  const turn = axisAngle(Y, (seed * Math.PI) / 4);
  if (spikeCase === 'drop') {
    return [
      buildSpikeRagdoll({
        origin: { x: SPOT.x, y: GROUND_Y + 2, z: SPOT.z },
        rotation: mul(turn, axisAngle(X, 20 * (Math.PI / 180))),
        limitSet,
      }),
    ];
  }
  const onBack = mul(turn, axisAngle(X, -Math.PI / 2));
  if (I250_CASES.includes(spikeCase)) {
    // The other ragdoll lying, then the faller (the soak's two fallers start at the same pose)
    const other = buildSpikeRagdoll({
      origin: { x: OTHER_SPOT.x, y: GROUND_Y + 0.3, z: OTHER_SPOT.z },
      rotation: onBack,
      limitSet,
    });
    const faller = () => getCaseRagdolls('drop', limitSet, seed)[0];
    if (spikeCase === 'lie' || spikeCase === 'soakLie') return [other];
    return spikeCase === 'soak' ? [other, faller(), faller()] : [other, faller()];
  }
  if (spikeCase === 'visualCorner' || spikeCase === 'visualProps') {
    const spot = spikeCase === 'visualCorner' ? CORNER : PROPS_SPOT;
    const y = spikeCase === 'visualCorner' ? 0.3 : 2;
    return [
      buildSpikeRagdoll({
        origin: { x: spot.x, y: GROUND_Y + y, z: spot.z },
        rotation: onBack,
        limitSet,
      }),
    ];
  }
  return [0.3, 1.0, 1.7].map((y, i) =>
    buildSpikeRagdoll({
      origin: { x: SPOT.x, y: GROUND_Y + y, z: SPOT.z },
      rotation: mul(axisAngle(Y, (i * 60 * Math.PI) / 180), onBack),
      limitSet,
    })
  );
};

/** Each segment's look: a capsule on y, a box along x or z (the collider's turn is the body's) */
const getSegmentGeometry = (
  name: string,
  halfHeight: number,
  radius: number,
  axis: 'X' | 'Y' | 'Z'
) => {
  const long = 2 * (halfHeight + radius);
  const geo: GeoProps =
    axis === 'Y'
      ? { id: `ragdollSpike-${name}`, type: 'CAPSULE', params: { radius, height: 2 * halfHeight } }
      : {
          id: `ragdollSpike-${name}`,
          type: 'BOX',
          params: {
            width: axis === 'X' ? long : 2 * radius,
            height: 2 * radius,
            depth: axis === 'Z' ? long : 2 * radius,
          },
        };
  return createGeometry(geo);
};

const getAxis = (q: { x: number; y: number; z: number; w: number }) =>
  Math.abs(q.z) > 0.5 ? 'X' : Math.abs(q.x) > 0.5 ? 'Z' : 'Y';

type RagdollMakeOpts = {
  isVisual?: boolean;
  isHookOff?: boolean;
  /** Every body's linear velocity at its create */
  linvel?: SpikeVec;
};

/** Starts a ragdoll's bodies, a mesh each. On MAIN_THREAD each body exists on return (the create
 * is synchronous up to its first await); `created` resolves once it does in both targets. A
 * visual one's colliders carry its number (`visualGroup`) and its bodies `excludeFromProbe`. */
const startRagdollBodies = (
  ragdoll: SpikeRagdoll,
  index: number,
  setup: SpikeSetup,
  opts: RagdollMakeOpts
) => {
  const mat = createMaterial({
    id: 'ragdollSpike-mat',
    type: 'PHONG',
    params: { color: '#d9a066' },
  });
  return ragdoll.bodies.map((b) => {
    const entityId = createMeshEntity(
      {
        geo: getSegmentGeometry(b.name, b.halfHeight, b.radius, getAxis(b.colliderRotation)),
        mat,
        castShadow: true,
        receiveShadow: true,
        position: b.position,
        quaternion: b.rotation,
      },
      { appId: `ragdollSpike-${index}-${b.name}` }
    );
    const created = createPhysicsEntity({
      colliders: {
        type: 'CAPSULE',
        halfHeight: b.halfHeight,
        radius: b.radius,
        rotation: b.colliderRotation,
        density: b.density,
        collisionGroups: RAGDOLL_GROUPS,
        ...(opts.isVisual && !opts.isHookOff ? { visualGroup: index + 1 } : {}),
      },
      body: {
        rigidType: 'DYNAMIC',
        translation: b.position,
        rotation: b.rotation,
        angularDamping: setup.angularDamping,
        ...(opts.linvel ? { linvel: opts.linvel } : {}),
        ...(opts.isVisual ? { userData: { excludeFromProbe: true } } : {}),
      },
      target: entityId,
    });
    return { entityId, created };
  });
};

/** The layout's axis names as the API's */
const SPIKE_AXIS_NAMES = { ANG_X: 'AngX', ANG_Y: 'AngY', ANG_Z: 'AngZ' } as const;

/** A ragdoll's joints, each set up in its create (contacts off; a hinge's limits and friction; a
 * ball's frames, axis limits and friction), so nothing follows a create */
const getJointParams = (
  ragdoll: SpikeRagdoll,
  bodyIds: number[],
  setup: SpikeSetup
): JointParams[] =>
  ragdoll.joints.map((j): JointParams => {
    const [body1Id, body2Id] = [bodyIds[j.parent], bodyIds[j.child]];
    // Joint friction: a velocity motor toward 0
    const friction =
      setup.jointFriction > 0 ? { targetVel: 0, damping: setup.jointFriction } : null;
    if (j.kind === 'REVOLUTE') {
      return {
        type: 'REVOLUTE',
        body1Id,
        body2Id,
        anchor1: j.anchor1,
        anchor2: j.anchor2,
        axis: j.axis,
        frame1: j.frames?.frame1,
        frame2: j.frames?.frame2,
        contactsEnabled: false,
        ...(j.limits ? { limits: { min: j.limits[0], max: j.limits[1] } } : {}),
        ...(friction ? { motor: friction } : {}),
      };
    }
    const limits: JointAxisLimits = {};
    for (const { axis, min, max } of j.limits) limits[SPIKE_AXIS_NAMES[axis]] = { min, max };
    return {
      type: 'SPHERICAL',
      body1Id,
      body2Id,
      anchor1: j.anchor1,
      anchor2: j.anchor2,
      frame1: j.frame1,
      frame2: j.frame2,
      limits,
      ...(friction ? { motors: { AngX: friction, AngY: friction, AngZ: friction } } : {}),
      contactsEnabled: false,
    };
  });

/** Makes a ragdoll's bodies and then its joints; resolves with its entities */
const createRagdollAsync = async (
  ragdoll: SpikeRagdoll,
  index: number,
  setup: SpikeSetup,
  opts: RagdollMakeOpts = {}
) => {
  const started = startRagdollBodies(ragdoll, index, setup, opts);
  await Promise.all(started.map((s) => s.created));
  const world = getECSWorld();
  const bodyIds = started.map((s) => world.getRigidBody(s.entityId)!.id);
  await Promise.all(getJointParams(ragdoll, bodyIds, setup).map((p) => createJoint(p)));
  return started.map((s) => s.entityId);
};

/** MAIN_THREAD only, inside a step: makes a ragdoll's bodies and joints before it returns (the
 * joints' API objects come a microtask later, and nothing needs them) */
const createRagdollNow = (
  ragdoll: SpikeRagdoll,
  index: number,
  setup: SpikeSetup,
  opts: RagdollMakeOpts
) => {
  const started = startRagdollBodies(ragdoll, index, setup, opts);
  const world = getECSWorld();
  const bodyIds = started.map((s) => world.getRigidBody(s.entityId)!.id);
  const fail = (err: Error) => lerror(`[RagdollSpike] a create at the step failed: ${err.message}`);
  for (const s of started) s.created.catch(fail);
  for (const p of getJointParams(ragdoll, bodyIds, setup)) createJoint(p).catch(fail);
  return started.map((s) => s.entityId);
};

/** A pooled ragdoll out (disabled where it is) or in: enabled at its start pose with the push */
const setPooled = (entityIds: number[], ragdoll: SpikeRagdoll, isOn: boolean) => {
  const world = getECSWorld();
  entityIds.forEach((id, i) => {
    const rb = world.getRigidBody(id)!;
    if (!isOn) {
      rb.setEnabled(false);
      return;
    }
    rb.setEnabled(true);
    rb.setTranslation(ragdoll.bodies[i].position, true);
    rb.setRotation(ragdoll.bodies[i].rotation, true);
    rb.setLinvel(PUSH, true);
    rb.setAngvel(ZERO, true);
  });
};

/** The ragdoll's bodies' states, or null (logged once) when one is gone: a world bounds exit */
const readStates = (entityIds: number[], lastStates: SpikeBodyState[]): SpikeBodyState[] | null => {
  const world = getECSWorld();
  const states: SpikeBodyState[] = [];
  for (const id of entityIds) {
    const rb = world.getRigidBody(id);
    if (!rb) {
      const at = lastStates[states.length]?.position;
      lerror(
        `[RagdollSpike] the body of entity ${id} is gone at ${getPhysicsSimClock()} steps, last at ${at ? `${at.x.toFixed(2)}, ${at.y.toFixed(2)}, ${at.z.toFixed(2)}` : '?'}`
      );
      return null;
    }
    states.push({ position: rb.pos, rotation: rb.rot, linvel: rb.lvel, angvel: rb.avel });
  }
  return states;
};

const logFigures = (label: string, stats: SpikeRunStats, endAngular: number) => {
  const deg = 180 / Math.PI;
  const state = getPhysicsState();
  llog(`[RagdollSpike] ${label} | ${state.workerTarget}`);
  // One line for a driver (devTools/bench/ragdollSpikeGym.ts): the figures in degrees, cm and m/s
  llog(
    `[RagdollSpike] figures ${JSON.stringify({
      label,
      workerTarget: state.workerTarget,
      peakSpeed: stats.peakSpeed,
      peakAxisExcess: stats.peakAxisExcess * deg,
      peakAxisExcessJoint: stats.peakAxisExcessJoint,
      peakExcess: stats.peakExcess * deg,
      peakExcessJoint: stats.peakExcessJoint,
      restAxisExcess: stats.restAxisExcess * deg,
      restGap: stats.restGap * 100,
      restLinear: stats.restLinear * 100,
      restAngular: stats.restAngular,
      endAngular,
    })}`
  );
  // eslint-disable-next-line no-console -- the spike's figures as a table, which the logger can't print
  console.table({
    'peak speed (m/s)': +stats.peakSpeed.toFixed(2),
    "peak past Rapier's limits (°)": `${(stats.peakAxisExcess * deg).toFixed(1)} (${stats.peakAxisExcessJoint})`,
    "peak past p401's cone (°)": `${(stats.peakExcess * deg).toFixed(1)} (${stats.peakExcessJoint})`,
    "rest: past Rapier's limits (°)": +(stats.restAxisExcess * deg).toFixed(2),
    'rest: anchor gap (cm)': +(stats.restGap * 100).toFixed(2),
    'rest: fastest body (cm/s)': +(stats.restLinear * 100).toFixed(2),
    'rest: fastest turn (rad/s)': +stats.restAngular.toFixed(3),
    'now: fastest turn (rad/s)': +endAngular.toFixed(3),
  });
};

/** The rest figures of a lying ragdoll against where it lay at a reference step: its fastest body
 * and turn, and how far any body rose or drifted (m) */
type LyingStats = { speed: number; turn: number; rise: number; drift: number };
const createLyingStats = (): LyingStats => ({ speed: 0, turn: 0, rise: 0, drift: 0 });
const sampleLying = (stats: LyingStats, states: SpikeBodyState[], base: SpikeVec[]) => {
  states.forEach(({ position: p, linvel: l, angvel: a }, i) => {
    stats.speed = Math.max(stats.speed, Math.hypot(l.x, l.y, l.z));
    stats.turn = Math.max(stats.turn, Math.hypot(a.x, a.y, a.z));
    stats.rise = Math.max(stats.rise, p.y - base[i].y);
    stats.drift = Math.max(stats.drift, Math.hypot(p.x - base[i].x, p.z - base[i].z));
  });
};
const toLyingFigures = (s: LyingStats) => ({
  speedCmS: s.speed * 100,
  turnRadS: s.turn,
  riseCm: s.rise * 100,
  driftCm: s.drift * 100,
});
const FLING_SPEED = 30;

/**
 * Section 4's cases (i250: pooled or created): the other ragdoll lying from the load, the faller
 * pooled (disabled from before the first step) or made at step 300, and the soak's pool of two.
 */
const createI250CaseAsync = async (
  params: RagdollSpikeParams,
  sceneId: string,
  setup: SpikeSetup,
  ragdolls: SpikeRagdoll[]
) => {
  const spikeCase = params.spikeCase!;
  const world = getECSWorld();
  const isMainThread = getPhysicsState().workerTarget === 'MAIN_THREAD';
  const isGated = spikeCase === 'create' && (!isMainThread || params.isCreateGated === true);
  const isSoak = spikeCase === 'soak' || spikeCase === 'soakLie';
  const otherIds = await createRagdollAsync(ragdolls[0], 0, setup);
  const otherBodies = otherIds.map((id) => world.getRigidBody(id)!);
  // The pool: made enabled, joined, then disabled before the first step
  const pooled: number[][] = [];
  if (spikeCase === 'pool' || spikeCase === 'soak') {
    for (let i = 1; i < ragdolls.length; i++) {
      const ids = await createRagdollAsync(ragdolls[i], i, setup);
      setPooled(ids, ragdolls[i], false);
      pooled.push(ids);
    }
  }
  const releaseGate = isGated ? addPhysicsStepGate(START_STEP) : null;
  llog(
    `[RagdollSpike] ${spikeCase}${isGated ? ' (gated create)' : ''}: ${ragdolls.length} ragdoll(s), PGS ${setup.pgs}`
  );

  let fallerIds: number[] | null = pooled[0] ?? null;
  let activeFaller = -1;
  let isCreateRequested = false;
  let createStart = -1;
  let holdFrames = 0;
  let holdMs = -1;
  const isGone = () => getCurrentSceneId() !== sceneId;
  world.addSystem(ECSSystemStage.APP_PHYSICS_STEP, STEP_SYSTEM_ID, () => {
    if (isGone()) {
      world.removeSystem(STEP_SYSTEM_ID);
      return;
    }
    const step = getPhysicsSubStepIndex();
    // The other ragdoll kept awake from the start on (asleep, Rapier wouldn't solve its joints)
    if (step >= START_STEP) for (const rb of otherBodies) rb.wakeUp();
    if (spikeCase === 'pool' && step === START_STEP) {
      setPooled(pooled[0], ragdolls[1], true);
      activeFaller = 0;
    } else if (spikeCase === 'create' && !isGated && step === START_STEP) {
      fallerIds = createRagdollNow(ragdolls[1], 1, setup, { linvel: PUSH });
      activeFaller = 0;
    } else if (spikeCase === 'create' && isGated && step === START_STEP - 1) {
      isCreateRequested = true;
    } else if (spikeCase === 'soak' && step >= START_STEP && step % SOAK_CYCLE_STEPS === 0) {
      if (step >= SOAK_STEPS) return;
      const next = (step / SOAK_CYCLE_STEPS - 1) % 2;
      if (activeFaller >= 0) setPooled(pooled[activeFaller], ragdolls[activeFaller + 1], false);
      setPooled(pooled[next], ragdolls[next + 1], true);
      activeFaller = next;
    }
  });

  const faller = createSpikeRunStats();
  const other = createLyingStats();
  const otherLate = createLyingStats();
  const soakWindow = { other: createLyingStats(), fallerSpeed: 0 };
  let otherBase: SpikeVec[] | null = null;
  let flings = 0;
  let isReported = false;
  let nextSoakReport = START_STEP + SOAK_REPORT_STEPS;
  const noStates: SpikeBodyState[] = [];
  world.addSystem(ECSSystemStage.APP_POST_PHYSICS, SYSTEM_ID, () => {
    if (isGone()) {
      releaseGate?.();
      world.removeSystem(SYSTEM_ID);
      return;
    }
    // The gated create: requested after step 299, stepping held at 300 until it's made
    if (isCreateRequested && createStart < 0) {
      createStart = performance.now();
      createRagdollAsync(ragdolls[1], 1, setup, { linvel: PUSH }).then(
        (ids) => {
          fallerIds = ids;
          activeFaller = 0;
          holdMs = performance.now() - createStart;
          releaseGate?.();
        },
        (err: Error) => lerror(`[RagdollSpike] the gated create failed: ${err.message}`)
      );
    } else if (createStart >= 0 && holdMs < 0) holdFrames++;

    const step = Math.floor(getPhysicsSimClock());
    if (step < START_STEP || isReported) return;
    const otherStates = readStates(otherIds, noStates);
    if (!otherStates) return;
    otherBase ??= otherStates.map((b) => ({ ...b.position }));
    sampleLying(other, otherStates, otherBase);
    if (step >= (START_STEP + FIGURES_STEP) / 2) sampleLying(otherLate, otherStates, otherBase);
    sampleLying(soakWindow.other, otherStates, otherBase);
    const fallers = isSoak ? pooled : fallerIds && activeFaller >= 0 ? [fallerIds] : [];
    fallers.forEach((ids, i) => {
      const states = readStates(ids, noStates);
      if (!states) return;
      for (const { linvel: l } of states) {
        const speed = Math.hypot(l.x, l.y, l.z);
        soakWindow.fallerSpeed = Math.max(soakWindow.fallerSpeed, speed);
        if (speed > FLING_SPEED) flings++;
      }
      if (!isSoak) {
        sampleSpikeRagdoll(
          faller,
          ragdolls[i + 1],
          states,
          step >= FIGURES_STEP - REST_SECONDS * STEP_HZ
        );
      }
    });
    const otherFigures = toLyingFigures(other);
    if (!isSoak && step >= FIGURES_STEP) {
      isReported = true;
      logI250Figures(spikeCase, isGated, faller, otherFigures, toLyingFigures(otherLate), {
        holdFrames,
        holdMs,
      });
      return;
    }
    if (isSoak && step >= nextSoakReport) {
      const isEnd = step >= SOAK_STEPS;
      llog(
        `[RagdollSpike] soak ${JSON.stringify({
          label: isEnd ? 'end' : `at ${step} steps`,
          step,
          workerTarget: getPhysicsState().workerTarget,
          window: { other: toLyingFigures(soakWindow.other), fallerSpeed: soakWindow.fallerSpeed },
          all: { other: otherFigures },
          flings,
        })}`
      );
      soakWindow.other = createLyingStats();
      soakWindow.fallerSpeed = 0;
      nextSoakReport += SOAK_REPORT_STEPS;
      if (isEnd) isReported = true;
    }
  });
};

const logI250Figures = (
  spikeCase: RagdollSpikeCase,
  isGated: boolean,
  faller: SpikeRunStats,
  other: ReturnType<typeof toLyingFigures>,
  otherLate: ReturnType<typeof toLyingFigures>,
  hold: { holdFrames: number; holdMs: number }
) => {
  const deg = 180 / Math.PI;
  const state = getPhysicsState();
  llog(
    `[RagdollSpike] i250 ${JSON.stringify({
      label: `${spikeCase} at ${FIGURES_STEP} steps`,
      spikeCase,
      isGated,
      workerTarget: state.workerTarget,
      useSAB: state.useSAB,
      faller: {
        peakSpeed: faller.peakSpeed,
        peakAxisExcess: faller.peakAxisExcess * deg,
        peakAxisExcessJoint: faller.peakAxisExcessJoint,
        restAxisExcess: faller.restAxisExcess * deg,
        restGap: faller.restGap * 100,
        restLinear: faller.restLinear * 100,
        restAngular: faller.restAngular,
      },
      other,
      otherLate,
      ...(isGated ? hold : {}),
    })}`
  );
  // eslint-disable-next-line no-console -- the spike's figures as a table, which the logger can't print
  console.table({
    'faller: peak speed (m/s)': +faller.peakSpeed.toFixed(2),
    "faller: peak past Rapier's limits (°)": `${(faller.peakAxisExcess * deg).toFixed(1)} (${faller.peakAxisExcessJoint})`,
    'faller: rest fastest body (cm/s)': +(faller.restLinear * 100).toFixed(2),
    'faller: rest fastest turn (rad/s)': +faller.restAngular.toFixed(3),
    'other: fastest body (cm/s)': +other.speedCmS.toFixed(2),
    'other: fastest turn (rad/s)': +other.turnRadS.toFixed(3),
    'other: rose (cm)': +other.riseCm.toFixed(2),
    'other: drifted (cm)': +other.driftCm.toFixed(2),
    ...(isGated
      ? { 'create: held (frames)': hold.holdFrames, 'create: held (ms)': +hold.holdMs.toFixed(1) }
      : {}),
  });
};

/** The mannequin case's cycle (s of simulated time): started at 1 s, stopped at 6 s, every 7 s (a
 * fall lies by 2 s after its start and sleeps by 3 s) */
const MANNEQUIN_CYCLE = 7;
const MANNEQUIN_START = 1;
const MANNEQUIN_STOP = 6;
/** The chest's push (N·s), before the seed's turn */
const MANNEQUIN_PUSH = 45;

/** The mannequin case: the gym player's import standing at the spot, its VISUAL ragdoll pooled in
 * the load, started and stopped on a cycle through the API */
const createMannequinCaseAsync = async (params: RagdollSpikeParams, sceneId: string) => {
  const { animationEntityId } = await spawnImportedAsset('aekashaMannequin', {
    group: true,
    material: 'mannequinVertexColors',
    castShadow: true,
    receiveShadow: true,
    transform: { position: { x: SPOT.x, y: GROUND_Y, z: SPOT.z } },
    entityOpts: { appId: 'ragdollSpikeMannequin' },
  });
  if (animationEntityId === undefined) {
    lerror('[RagdollSpike] mannequin: the import spawned no animated instance.');
    return;
  }
  const isMade = await createInstanceRagdollAsync(animationEntityId, { mode: 'VISUAL' });
  llog(`[RagdollSpike] mannequin: its VISUAL ragdoll ${isMade ? 'pooled' : 'not made'}.`);
  if (!isMade) return;
  const world = getECSWorld();
  const startStep = getPhysicsSimClock();
  const angle = (params.seed * Math.PI) / 4;
  const push = {
    x: Math.sin(angle) * MANNEQUIN_PUSH,
    y: 0.2 * MANNEQUIN_PUSH,
    z: Math.cos(angle) * MANNEQUIN_PUSH,
  };
  let lastPhase = -1;
  let isViewPlaced = false;
  const logState = (what: string) => {
    const state = getRagdollState(animationEntityId);
    llog(`[RagdollSpike] mannequin ${what}: ${JSON.stringify(state)}`);
  };
  world.addSystem(ECSSystemStage.APP_POST_PHYSICS, SYSTEM_ID, () => {
    if (getCurrentSceneId() !== sceneId) {
      world.removeSystem(SYSTEM_ID);
      return;
    }
    // The look, once the scene has entered (its JSON camera made and set up): the scene's camera
    // (no character's rig with the characters off) 3.5 m from the spot
    if (!isViewPlaced) {
      isViewPlaced = true;
      const cameraId = getEntityIdByAppId('thirdPersonGymCamera', world);
      if (cameraId !== undefined) {
        const view = new THREE.PerspectiveCamera();
        view.position.set(SPOT.x + 2.4, GROUND_Y + 1.6, SPOT.z + 2.4);
        view.lookAt(SPOT.x, GROUND_Y + 0.4, SPOT.z);
        const { x, y, z, w } = view.quaternion;
        world.setTransform(cameraId, { pos: view.position, rot: { x, y, z, w } });
      }
    }
    const seconds = ((getPhysicsSimClock() - startStep) / STEP_HZ) % MANNEQUIN_CYCLE;
    const phase = seconds >= MANNEQUIN_STOP ? 2 : seconds >= MANNEQUIN_START ? 1 : 0;
    if (phase === lastPhase) return;
    lastPhase = phase;
    if (phase === 1) {
      void startRagdollAsync(animationEntityId, {
        mode: 'VISUAL',
        impulse: { value: push, segment: 'CHEST' },
      }).then((isStarted) => logState(isStarted ? 'started' : 'not started'));
    } else if (phase === 2) {
      logState('lying');
      stopRagdoll(animationEntityId, { blendTime: 0.3 });
    }
  });
};

/**
 * Makes the case's ragdolls after everything else in the gym (so every earlier body keeps its
 * handle), sets the world's PGS iterations, and logs S4's figures at 5 s and 10 s.
 */
export const createRagdollSpikeAsync = async (params: RagdollSpikeParams, sceneId: string) => {
  const setup = SETUPS[params.setup];
  const isVisual = params.spikeCase !== null && VISUAL_CASES.includes(params.spikeCase);
  // A visual case keeps the world's PGS, so the gym without a ragdoll is its base run
  const pgs = params.pgs ?? (params.spikeCase && !isVisual ? setup.pgs : null);
  if (pgs !== null) getPhysicsWorld()?.setNumInternalPgsIterations(pgs);
  if (!params.spikeCase) return;
  if (params.spikeCase === 'mannequin') {
    await createMannequinCaseAsync(params, sceneId);
    return;
  }
  // p406 Phase 4 section 4: its own module (this one is at the size standard)
  if (params.spikeCase === 'character') {
    const { createRagdollSpikeCharacterCaseAsync } = await import('./_dbg__RagdollSpikeCharacter');
    await createRagdollSpikeCharacterCaseAsync(params.seed, sceneId, params.isSimulatedOnly);
    return;
  }
  // p406 Phase 5 section 4: modules of their own
  if (params.spikeCase === 'tumble') {
    const { createRagdollSpikeTumbleCaseAsync } = await import('./_dbg__RagdollSpikeTumble');
    await createRagdollSpikeTumbleCaseAsync(sceneId, params.tether ?? null);
    return;
  }
  if (params.spikeCase === 'death') {
    const { createRagdollSpikeDeathCaseAsync } = await import('./_dbg__RagdollSpikeDeath');
    await createRagdollSpikeDeathCaseAsync(sceneId, params.isSimulatedOnly);
    return;
  }
  const ragdolls = getCaseRagdolls(params.spikeCase, setup.limitSet, params.seed);
  if (I250_CASES.includes(params.spikeCase)) {
    await createI250CaseAsync(params, sceneId, setup, ragdolls);
    return;
  }
  const made: number[][] = [];
  for (let i = 0; i < ragdolls.length; i++) {
    made.push(
      await createRagdollAsync(ragdolls[i], i, setup, { isVisual, isHookOff: params.isHookOff })
    );
  }
  llog(
    `[RagdollSpike] ${params.spikeCase}, ${params.setup} setup: ${ragdolls.length} ragdoll(s), PGS ${pgs ?? 'the world’s'}`
  );

  const world = getECSWorld();
  const stats = createSpikeRunStats();
  const startStep = getPhysicsSimClock();
  let reported = 0;
  const lastStates: SpikeBodyState[][] = made.map(() => []);
  world.addSystem(ECSSystemStage.APP_POST_PHYSICS, SYSTEM_ID, () => {
    // Gone with the scene (a scene's exit listener is one a scene: this one would replace another)
    if (getCurrentSceneId() !== sceneId) {
      world.removeSystem(SYSTEM_ID);
      return;
    }
    const seconds = (getPhysicsSimClock() - startStep) / STEP_HZ;
    const isRest = seconds >= REPORT_SECONDS[1] - REST_SECONDS && seconds < REPORT_SECONDS[1];
    let endAngular = 0;
    for (let i = 0; i < made.length; i++) {
      const states = readStates(made[i], lastStates[i]);
      if (!states) {
        world.removeSystem(SYSTEM_ID);
        return;
      }
      lastStates[i] = states.map((b) => ({
        position: { ...b.position },
        rotation: { ...b.rotation },
        linvel: { ...b.linvel },
        angvel: { ...b.angvel },
      }));
      sampleSpikeRagdoll(stats, ragdolls[i], states, isRest);
      for (const { angvel: a } of states)
        endAngular = Math.max(endAngular, Math.hypot(a.x, a.y, a.z));
    }
    if (reported < REPORT_SECONDS.length && seconds >= REPORT_SECONDS[reported]) {
      logFigures(`${params.spikeCase} at ${REPORT_SECONDS[reported]} s`, stats, endAngular);
      reported++;
    }
  });
};
