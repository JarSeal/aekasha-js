import {
  ECSSystemStage,
  createGeometry,
  createMaterial,
  createMeshEntity,
  getCurrentSceneId,
  getECSWorld,
  llog,
} from 'aekasha';
import type { GeoProps } from 'aekasha';
import {
  RESERVED_INTERACTION_GROUPS,
  createJoint,
  createPhysicsEntity,
  getPhysicsSimClock,
  getPhysicsState,
  getPhysicsWorld,
  packInteractionGroups,
} from 'aekasha/physics';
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
} from './ragdollSpikeLayout';

/**
 * p406 Phase 0's spike in the gym (docs/plans/p406_ragdoll.md S6, Section 2): the hand-made
 * ragdoll of `ragdollSpikeLayout.ts` made through the engine's API (the spike's seam: a spherical
 * joint's frames, axis limits and friction), so it runs in all three physics targets, and S4's
 * figures logged from the bodies' synced state. Debug env only: the gym `import()`s it behind
 * `IS_DEBUG_ENV` for `?ragdollSpike=<case>`.
 *
 * - `?ragdollSpike=drop`: one ragdoll standing, tilted 20°, its feet 2 m over the ground, 9 m
 *   from the player's start; `pile`: three lying, dropped over each other.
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

export type RagdollSpikeCase = 'drop' | 'pile';
export type RagdollSpikeSetupName = 'tuned' | 'plan';

/** The spike's URL params, as the gym reads them */
export type RagdollSpikeParams = {
  spikeCase: RagdollSpikeCase | null;
  setup: RagdollSpikeSetupName;
  pgs: number | null;
  /** The case turned about y by seed × 45° (the fall's direction), as the Node sweep's seeds */
  seed: number;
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
const SYSTEM_ID = 'ragdollSpikeFigures';
const REPORT_SECONDS = [5, 10];
const REST_SECONDS = 2;
const STEP_HZ = 60;

// The engine's RAGDOLL group, filtering all but CHARACTER
const RAGDOLL_GROUPS = packInteractionGroups(
  [12],
  Array.from({ length: 16 }, (_, i) => i).filter((g) => g !== RESERVED_INTERACTION_GROUPS.CHARACTER)
);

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

/** Makes a ragdoll's bodies (a mesh each) and then its joints; resolves with its entities */
const createRagdollAsync = async (ragdoll: SpikeRagdoll, index: number, setup: SpikeSetup) => {
  const mat = createMaterial({
    id: 'ragdollSpike-mat',
    type: 'PHONG',
    params: { color: '#d9a066' },
  });
  const entityIds = await Promise.all(
    ragdoll.bodies.map((b) => {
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
      return createPhysicsEntity({
        colliders: {
          type: 'CAPSULE',
          halfHeight: b.halfHeight,
          radius: b.radius,
          rotation: b.colliderRotation,
          density: b.density,
          collisionGroups: RAGDOLL_GROUPS,
        },
        body: {
          rigidType: 'DYNAMIC',
          translation: b.position,
          rotation: b.rotation,
          angularDamping: setup.angularDamping,
        },
        target: entityId,
      });
    })
  );
  const world = getECSWorld();
  const bodyIds = entityIds.map((id) => world.getRigidBody(id)!.id);
  for (const j of ragdoll.joints) {
    const [body1Id, body2Id] = [bodyIds[j.parent], bodyIds[j.child]];
    if (j.kind === 'REVOLUTE') {
      const joint = await createJoint({
        type: 'REVOLUTE',
        body1Id,
        body2Id,
        anchor1: j.anchor1,
        anchor2: j.anchor2,
        axis: j.axis,
        frame1: j.frames?.frame1,
        frame2: j.frames?.frame2,
      });
      joint.setContactsEnabled(false);
      if (j.limits) joint.setLimits(j.limits[0], j.limits[1]);
      if (setup.jointFriction > 0) joint.configureMotorVelocity(0, setup.jointFriction);
      continue;
    }
    const joint = await createJoint({
      type: 'SPHERICAL',
      body1Id,
      body2Id,
      anchor1: j.anchor1,
      anchor2: j.anchor2,
      frame1: j.frame1,
      frame2: j.frame2,
      axisLimits: j.limits,
      axisFriction: setup.jointFriction,
    });
    joint.setContactsEnabled(false);
  }
  return entityIds;
};

const readStates = (entityIds: number[]): SpikeBodyState[] => {
  const world = getECSWorld();
  return entityIds.map((id) => {
    const rb = world.getRigidBody(id)!;
    return { position: rb.pos, rotation: rb.rot, linvel: rb.lvel, angvel: rb.avel };
  });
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

/**
 * Makes the case's ragdolls after everything else in the gym (so every earlier body keeps its
 * handle), sets the world's PGS iterations, and logs S4's figures at 5 s and 10 s.
 */
export const createRagdollSpikeAsync = async (params: RagdollSpikeParams, sceneId: string) => {
  const setup = SETUPS[params.setup];
  const pgs = params.pgs ?? (params.spikeCase ? setup.pgs : null);
  if (pgs !== null) getPhysicsWorld()?.setNumInternalPgsIterations(pgs);
  if (!params.spikeCase) return;
  const ragdolls = getCaseRagdolls(params.spikeCase, setup.limitSet, params.seed);
  const made: number[][] = [];
  for (let i = 0; i < ragdolls.length; i++)
    made.push(await createRagdollAsync(ragdolls[i], i, setup));
  llog(
    `[RagdollSpike] ${params.spikeCase}, ${params.setup} setup: ${ragdolls.length} ragdoll(s), PGS ${pgs ?? 'the world’s'}`
  );

  const world = getECSWorld();
  const stats = createSpikeRunStats();
  const startStep = getPhysicsSimClock();
  let reported = 0;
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
      const states = readStates(made[i]);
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
