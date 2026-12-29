import * as THREE from 'three/webgpu';
import {
  ComponentType,
  ECSSystemStage,
  getCurrentSceneId,
  getECSWorld,
  llog,
  lwarn,
} from 'aekasha';
import { getAnimFootLock, getBoneWorldMatrix } from 'aekasha/animation';
import { getCharacterById, setCharacterBrain } from 'aekasha/character';
import type { DynamicCharacterController } from 'aekasha/character';
import { getPhysicsState, getPhysicsWorld, QueryFilterFlags } from 'aekasha/physics';
import type { RayColliderIntersectionAPI, RigidBodyAPI } from 'aekasha/physics';
import {
  createFootCastSpikeCourseAsync,
  getSectionAt,
  LANE,
  LANE_ENDS,
  SPIKE_FOOT_CAST_GROUPS,
  SPIKE_PLAYER_GROUPS,
} from './_dbg__FootCastSpikeCourse';

// p402 Phase 0's spike (debug env only: `?footCastSpike=true` on the gym; run by
// `devTools/bench/footCastSpike.ts`, which prints the tables). The gym's player, its brain taken
// off, walks and runs the spike course up and down (`_dbg__FootCastSpikeCourse.ts`) while this
// module casts down at its feet each frame, after the animation (the feet's places this frame):
// - the shapes (`MAIN_THREAD`): the support under the sole (the highest of 7 rays from the heel to
//   the toe's tip) against one ray at the ankle, two rays (heel and ball), and a sphere cast of
//   5 cm and 8 cm at the ankle;
// - the frame of latency: on `WORKER_THREAD` each frame's casts are requests, answered a frame or
//   more later. A cast at the ankle each frame gives the truth for that frame once it lands; what a
//   foot could have used that frame is the last reply landed before it (`late`: cast at the foot's
//   place then) or the last predicted reply (`predicted`: cast at the place plus its velocity × the
//   replies' measured age). On `MAIN_THREAD` the same pair is simulated one frame late
//   (`late1`, `predicted1`: last frame's casts against this frame's).
// Recorded while the foot is held by `FOOT_LOCK` (`planted`) and at the frame it's first held
// (`plant`), by section and direction, in cm. Not shipped; nothing here is simulation.

const SCENE_ID = 'thirdPersonGymScene';
const PLAYER_ID = 'topDownChar';
const DRIVE_SYSTEM_ID = 'footCastSpike:drive';
const MEASURE_SYSTEM_ID = 'footCastSpike:measure';
/** After the animation (-0.4) and the bone sockets (-0.45): this frame's feet */
const MEASURE_ORDER = -0.6;
/** The mannequin's bones (its rig JSON's `LEFT_FOOT`, `LEFT_TOES`, …) */
const FEET = [
  { foot: 'foot_l', toes: 'ball_l', side: 'LEFT' },
  { foot: 'foot_r', toes: 'ball_r', side: 'RIGHT' },
] as const;
/** The cast from this far above the ankle, this far down */
const CAST_UP = 0.5;
const CAST_LENGTH = CAST_UP + 1.2;
/** The sole from the heel (this share of ankle → ball behind the ankle) to the toe's tip (this
 * share past the ball) */
const HEEL_BACK = 0.35;
const TIP_AHEAD = 0.6;
const SOLE_SAMPLES = 7;
const SPHERES = [0.05, 0.08];
/** The steps standing still before the first leg, and between legs */
const SETTLE_STEPS = 60;
const PAUSE_STEPS = 30;
/** A leg ends this close to its end (m) */
const LEG_END = 0.5;

type Leg = { north: boolean; run: boolean };
const LEGS: Leg[] = [0, 1].flatMap(() => [
  { north: true, run: false },
  { north: false, run: false },
  { north: true, run: true },
  { north: false, run: true },
]);

/** What the bench reads */
export type FootCastSpikeRow = {
  /** `planted` or `plant` */
  phase: string;
  /** `walk` or `run` */
  mode: string;
  /** The section and the direction, or `all` */
  where: string;
  method: string;
  n: number;
  /** cm, of the absolute errors */
  p50: number;
  p95: number;
  max: number;
  /** cm, signed: positive floats over the support, negative sinks into it */
  mean: number;
};
export type FootCastSpikeResult = {
  status: 'RUNNING' | 'DONE' | 'FAILED';
  message?: string;
  diagnostics?: Record<string, unknown>[];
  workerTarget: string;
  frames: number;
  rows: FootCastSpikeRow[];
  /** `WORKER_THREAD`: the replies' age in frames and ms */
  latency: {
    framesP50: number;
    framesP95: number;
    framesMax: number;
    msP50: number;
    msP95: number;
  };
};
declare global {
  interface Window {
    __aekFootCastSpike?: FootCastSpikeResult;
  }
}

const percentile = (sorted: number[], p: number) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : NaN;
const round1 = (n: number) => Math.round(n * 10) / 10;

const _m = new THREE.Matrix4();
const _ankle = new THREE.Vector3();
const _ball = new THREE.Vector3();
const _rayDown = { x: 0, y: -1, z: 0 };

/**
 * Starts the spike on the gym (its scene code, after the characters): builds the course, takes
 * the player's brain off, gives its colliders the spike's groups, puts it at the course's South end
 * and drives it. Its result is `window.__aekFootCastSpike`.
 */
export const startFootCastSpikeAsync = async () => {
  const result: FootCastSpikeResult = {
    status: 'RUNNING',
    workerTarget: getPhysicsState().workerTarget,
    frames: 0,
    rows: [],
    latency: { framesP50: NaN, framesP95: NaN, framesMax: NaN, msP50: NaN, msP95: NaN },
  };
  window.__aekFootCastSpike = result;
  const fail = (message: string) => {
    result.status = 'FAILED';
    result.message = message;
    lwarn(`Foot cast spike: ${message}`);
  };
  // The lane must be the bare ground: rays down along it and beside it, before the course
  const probe = getPhysicsWorld();
  if (!probe) return fail('no physics world');
  const probes: Promise<number>[] = [];
  for (let s = -1; s <= LANE_ENDS.north + 2; s += 0.5) {
    for (const dx of [-1.5, 0, 1.5]) {
      probes.push(
        probe
          .castRayAndGetNormal(
            { origin: { x: LANE.x + dx, y: 20, z: LANE.z0 - s }, dir: { x: 0, y: -1, z: 0 } },
            40,
            false,
            QueryFilterFlags.EXCLUDE_SENSORS
          )
          .then((hit) => (hit ? 20 - hit.timeOfImpact : -Infinity))
      );
    }
  }
  const highest = Math.max(...(await Promise.all(probes)));
  if (highest > LANE.ground + 0.01) {
    return fail(
      `the lane at x ${LANE.x} isn't bare ground (something ${highest - LANE.ground} m up)`
    );
  }
  await createFootCastSpikeCourseAsync();
  const character = getCharacterById(PLAYER_ID);
  const world = getECSWorld();
  const body = character ? world.getRigidBody(character.entityId) : undefined;
  const physics = getPhysicsWorld();
  if (!character || !body || !physics) return fail('no player, body or physics world');
  const entityId = character.entityId;
  const isWorker = result.workerTarget === 'WORKER_THREAD';

  setCharacterBrain(PLAYER_ID, null);
  for (const collider of world.getComponent(entityId, ComponentType.COLLIDER) ?? []) {
    collider.setCollisionGroups(SPIKE_PLAYER_GROUPS);
  }
  placeAtStart(body);

  const errors = new Map<string, number[]>();
  const push = (phase: string, mode: string, where: string, method: string, error: number) => {
    if (!Number.isFinite(error)) return;
    for (const w of [where, 'all']) {
      const key = `${phase}|${mode}|${w}|${method}`;
      let list = errors.get(key);
      if (!list) errors.set(key, (list = []));
      list.push(error * 100);
    }
  };

  // The driver, on the steps
  let legIndex = -1;
  let waitSteps = SETTLE_STEPS;
  world.addSystem(ECSSystemStage.APP_PHYSICS_STEP, DRIVE_SYSTEM_ID, () => {
    if (getCurrentSceneId() !== SCENE_ID) return world.removeSystem(DRIVE_SYSTEM_ID);
    const controller = character.controller as DynamicCharacterController | undefined;
    if (!controller || result.status !== 'RUNNING') return;
    const intent = character.intent;
    intent.moveX = 0;
    intent.moveZ = 0;
    if (waitSteps > 0) {
      waitSteps--;
      if (waitSteps === 0) {
        legIndex++;
        if (legIndex >= LEGS.length) finish();
      }
      return;
    }
    const leg = LEGS[legIndex];
    const { x, z } = controller.state.position;
    const targetZ = LANE.z0 - (leg.north ? LANE_ENDS.north : LANE_ENDS.south);
    if (Math.abs(z - targetZ) < LEG_END) {
      waitSteps = PAUSE_STEPS;
      return;
    }
    const dz = leg.north ? -1 : 1;
    const dx = Math.max(-0.3, Math.min(0.3, LANE.x - x));
    const length = Math.hypot(dx, dz);
    intent.moveX = dx / length;
    intent.moveZ = dz / length;
    intent.run = leg.run;
    // The facing's forward is (cos r, -sin r) on x, z
    intent.faceYaw = Math.atan2(-dz, dx);
  });

  // The measurement, each frame
  const wasPlanted = [false, false];
  const lastAnkle = [new THREE.Vector3(), new THREE.Vector3()];
  const hasLast = [false, false];
  let lastTime = 0;
  // MAIN_THREAD: last frame's casts (the one-frame-late simulation)
  const prevExact = [NaN, NaN];
  const prevPredicted = [NaN, NaN];
  // WORKER_THREAD: the replies, the frames waiting for their truth, the replies' age
  const lastExact = [NaN, NaN];
  const lastPredicted = [NaN, NaN];
  type Pending = {
    mode: string;
    where: string;
    planted: boolean;
    plant: boolean;
    late: number;
    predicted: number;
  };
  const pending = new Map<string, Pending>();
  const ageFrames: number[] = [];
  const ageMs: number[] = [];
  let ageSeconds = 1 / 60;
  let frame = 0;

  // Diagnostics: the last sync hit, and the player's colliders
  let lastHit: RayColliderIntersectionAPI | null = null;
  const playerColliders = new Set(world.getComponent(entityId, ComponentType.COLLIDER) ?? []);
  const diagnostics: Record<string, unknown>[] = [];
  result.diagnostics = diagnostics;
  const groundHeight = (hit: RayColliderIntersectionAPI | null, originY: number) => {
    lastHit = hit;
    return hit ? originY - hit.timeOfImpact : NaN;
  };
  const castSync = (x: number, y: number, z: number) =>
    groundHeight(
      physics.castRayAndGetNormalSync(
        { origin: { x, y: y + CAST_UP, z }, dir: _rayDown },
        CAST_LENGTH,
        false,
        QueryFilterFlags.EXCLUDE_SENSORS,
        SPIKE_FOOT_CAST_GROUPS,
        undefined,
        body
      ),
      y + CAST_UP
    );
  const castAsync = (x: number, y: number, z: number) =>
    physics
      .castRayAndGetNormal(
        { origin: { x, y: y + CAST_UP, z }, dir: { x: 0, y: -1, z: 0 } },
        CAST_LENGTH,
        false,
        QueryFilterFlags.EXCLUDE_SENSORS,
        SPIKE_FOOT_CAST_GROUPS,
        undefined,
        body
      )
      .then((hit) => groundHeight(hit, y + CAST_UP));
  const sphereSync = (x: number, y: number, z: number, radius: number) => {
    const hit = physics.castShapeSync(
      { x, y: y + CAST_UP, z },
      { x: 0, y: 0, z: 0, w: 1 },
      _rayDown,
      { type: 'BALL', radius },
      0,
      CAST_LENGTH,
      false,
      QueryFilterFlags.EXCLUDE_SENSORS,
      SPIKE_FOOT_CAST_GROUPS,
      undefined,
      body
    );
    return hit ? y + CAST_UP - hit.timeOfImpact - radius : NaN;
  };

  const measureShapes = (mode: string, where: string, plant: boolean) => {
    // The sole: from the heel to the toe's tip along the ankle → ball line, on the ground plane
    const ax = _ankle.x;
    const az = _ankle.z;
    const dx = _ball.x - ax;
    const dz = _ball.z - az;
    let support = -Infinity;
    let supportHit: RayColliderIntersectionAPI | null = null;
    let supportIndex = -1;
    for (let i = 0; i < SOLE_SAMPLES; i++) {
      const t = -HEEL_BACK + ((1 + HEEL_BACK + TIP_AHEAD) * i) / (SOLE_SAMPLES - 1);
      const h = castSync(ax + dx * t, _ankle.y, az + dz * t);
      if (h > support) {
        support = h;
        supportHit = lastHit;
        supportIndex = i;
      }
    }
    if (where.startsWith('flat') && support - LANE.ground > 0.03 && diagnostics.length < 12) {
      const hit = supportHit as RayColliderIntersectionAPI | null;
      diagnostics.push({
        where,
        supportIndex,
        supportAbove: support - LANE.ground,
        ankleBoneAbove: _ankle.y - LANE.ground,
        ankleRayAbove: castSync(ax, _ankle.y, az) - LANE.ground,
        ankleToBall: Math.hypot(dx, dz),
        isPlayer: hit ? playerColliders.has(hit.collider) : null,
        normalY: hit?.normal.y,
        x: ax,
        z: az,
      });
    }
    if (!Number.isFinite(support)) return;
    const ankle = castSync(ax, _ankle.y, az);
    const heel = castSync(ax - dx * HEEL_BACK, _ankle.y, az - dz * HEEL_BACK);
    const ball = castSync(_ball.x, _ankle.y, _ball.z);
    const tip = castSync(_ball.x + dx * TIP_AHEAD, _ankle.y, _ball.z + dz * TIP_AHEAD);
    const methods: [string, number][] = [
      ['ankle ray', ankle],
      ['heel+ball rays', Math.max(heel, ball)],
      ['heel+tip rays', Math.max(heel, tip)],
      ['heel+ball+tip rays', Math.max(heel, ball, tip)],
      ...SPHERES.map((r): [string, number] => [
        `sphere ${r * 100} cm`,
        sphereSync(ax, _ankle.y, az, r),
      ]),
    ];
    for (const [method, h] of methods) {
      push('planted', mode, where, method, h - support);
      if (plant) push('plant', mode, where, method, h - support);
    }
  };

  world.addSystem(
    ECSSystemStage.APP_RENDER_SYNC,
    MEASURE_SYSTEM_ID,
    () => {
      if (getCurrentSceneId() !== SCENE_ID) return world.removeSystem(MEASURE_SYSTEM_ID);
      if (result.status !== 'RUNNING') return world.removeSystem(MEASURE_SYSTEM_ID);
      const now = performance.now();
      const dt = lastTime ? (now - lastTime) / 1000 : 1 / 60;
      lastTime = now;
      frame++;
      const leg =
        legIndex >= 0 && legIndex < LEGS.length && waitSteps === 0 ? LEGS[legIndex] : null;
      for (let side = 0; side < 2; side++) {
        const names = FEET[side];
        if (!getBoneWorldMatrix(entityId, names.foot, _m)) return fail('no foot bone');
        _ankle.setFromMatrixPosition(_m);
        if (!getBoneWorldMatrix(entityId, names.toes, _m)) return fail('no toes bone');
        _ball.setFromMatrixPosition(_m);
        const last = lastAnkle[side];
        const vx = hasLast[side] && dt > 0 ? (_ankle.x - last.x) / dt : 0;
        const vz = hasLast[side] && dt > 0 ? (_ankle.z - last.z) / dt : 0;
        last.copy(_ankle);
        hasLast[side] = true;
        const planted = (getAnimFootLock(entityId, names.side) ?? 0) >= 0.999;
        const plant = planted && !wasPlanted[side];
        wasPlanted[side] = planted;
        const mode = leg ? (leg.run ? 'run' : 'walk') : '';
        const where = leg ? `${getSectionAt(LANE.z0 - _ankle.z)} ${leg.north ? 'N' : 'S'}` : '';

        if (!isWorker) {
          const exact = castSync(_ankle.x, _ankle.y, _ankle.z);
          if (leg && planted) {
            measureShapes(mode, where, plant);
            push('planted', mode, where, 'late1', prevExact[side] - exact);
            push('planted', mode, where, 'predicted1', prevPredicted[side] - exact);
            if (plant) {
              push('plant', mode, where, 'late1', prevExact[side] - exact);
              push('plant', mode, where, 'predicted1', prevPredicted[side] - exact);
            }
          }
          prevExact[side] = exact;
          prevPredicted[side] = castSync(_ankle.x + vx * dt, _ankle.y, _ankle.z + vz * dt);
          continue;
        }

        // WORKER_THREAD: this frame's use is the replies landed so far; its truth lands later
        const key = `${frame}:${side}`;
        if (leg && planted) {
          pending.set(key, {
            mode,
            where,
            planted,
            plant,
            late: lastExact[side],
            predicted: lastPredicted[side],
          });
        }
        const sentFrame = frame;
        const sentAt = now;
        void castAsync(_ankle.x, _ankle.y, _ankle.z).then((exact) => {
          ageFrames.push(frame - sentFrame);
          ageMs.push(performance.now() - sentAt);
          ageSeconds += ((performance.now() - sentAt) / 1000 - ageSeconds) * 0.1;
          lastExact[side] = exact;
          const p = pending.get(key);
          if (!p) return;
          pending.delete(key);
          push('planted', p.mode, p.where, 'late', p.late - exact);
          push('planted', p.mode, p.where, 'predicted', p.predicted - exact);
          if (p.plant) {
            push('plant', p.mode, p.where, 'late', p.late - exact);
            push('plant', p.mode, p.where, 'predicted', p.predicted - exact);
          }
        });
        // Cast where the foot will be when the reply is used: next frame, a frame and the reply's
        // age ahead (the last frame's length for the next one's)
        const ahead = dt + ageSeconds;
        void castAsync(_ankle.x + vx * ahead, _ankle.y, _ankle.z + vz * ahead).then((h) => {
          lastPredicted[side] = h;
        });
      }
      result.frames = frame;
    },
    MEASURE_ORDER
  );

  const finish = () => {
    for (const [key, list] of errors) {
      const [phase, mode, where, method] = key.split('|');
      const abs = list.map(Math.abs).sort((a, b) => a - b);
      result.rows.push({
        phase,
        mode,
        where,
        method,
        n: list.length,
        p50: round1(percentile(abs, 0.5)),
        p95: round1(percentile(abs, 0.95)),
        max: round1(abs[abs.length - 1]),
        mean: round1(list.reduce((a, b) => a + b, 0) / list.length),
      });
    }
    const frames = ageFrames.slice().sort((a, b) => a - b);
    const ms = ageMs.slice().sort((a, b) => a - b);
    result.latency = {
      framesP50: percentile(frames, 0.5),
      framesP95: percentile(frames, 0.95),
      framesMax: frames[frames.length - 1] ?? NaN,
      msP50: round1(percentile(ms, 0.5)),
      msP95: round1(percentile(ms, 0.95)),
    };
    result.status = 'DONE';
    world.removeSystem(DRIVE_SYSTEM_ID);
    llog(`Foot cast spike: done, ${result.rows.length} rows over ${frame} frames.`);
  };

  llog(
    `Foot cast spike: the player walks and runs the course at x ${LANE.x} (${LEGS.length} legs, ${result.workerTarget}).`
  );
};

/** The player at the course's South end, facing North, still */
const placeAtStart = (body: RigidBodyAPI) => {
  body.setTranslation({ x: LANE.x, y: LANE.ground + 0.85, z: LANE.z0 - LANE_ENDS.south }, true);
  body.setLinvel({ x: 0, y: 0, z: 0 }, true);
};
