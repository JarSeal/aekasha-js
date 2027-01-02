import {
  ECSSystemStage,
  getCurrentSceneId,
  getECSWorld,
  getEntityIdByAppId,
  getGroupByAppId,
  lerror,
  llog,
  spawnImportedAsset,
} from 'aekasha';
import {
  createRagdollAsync,
  getAnimState,
  getAnimYawDrift,
  getBoneWorldMatrix,
  getRagdollState,
  setAnimationGraphAsync,
  startRagdollAsync,
  stopRagdoll,
} from 'aekasha/animation';
import type { RagdollMode } from 'aekasha/animation';
import { createDynamicCharacter } from 'aekasha/character';
import type { CharacterObject } from 'aekasha/character';
import { getPhysicsSimClock, getPhysicsWorld } from 'aekasha/physics';
import * as THREE from 'three/webgpu';

/**
 * p406 Phase 4 section 4's look (docs/plans/p406_ragdoll.md): `?ragdollSpike=character` in the gym.
 * Two Ækasha mannequins on the toolkit's `humanoidLocomotion` graph as dynamic characters (no
 * brain: they stand), side by side at the spot, facing +x, each with its ragdoll pooled in the
 * load: `ragdollSpikeSim`'s `SIMULATED` (started inside an `APP_PHYSICS_STEP` system, from the
 * reference posture) and `ragdollSpikeVis`'s `VISUAL` (from frame code, from the shown pose).
 * Every 10 s of simulated time, from 1 s, both are pushed over in the chest (backward, forward, then
 * to the side; the seed turns it by n × 45°) and get up by themselves once they lie still
 * (`getUp: 'AT_REST'`), three times. The world steps 4 internal PGS iterations (the SIMULATED
 * joints'). The scene's camera is put 5 m off (run it with `gymCharacters=off`). With `isSimulatedOnly`
 * (`?ragdollSpikeCharacter=simulated`) only `ragdollSpikeSim` is made: the scene runner's
 * `thirdPersonGymScene@spikeCharacterSimulated` hashes its path, which `ragdollSpikeVis`' get-up
 * (at rest on bodies started from frame code) would make differ run to run.
 *
 * Logged as `[RagdollSpike] character {…}`, one line a get-up 1.5 s after its end: the side, the step the
 * ragdoll stopped at, the hand-over's pelvis jump (the first frame of the get-up against the
 * ragdoll's last) and the frame after it for scale, the trunk's heading on the ground then (the
 * pelvis to `spine_03`) and its turn over the get-up's 0.4 s blend (what the inertialization carried,
 * and the clip's own first 0.6 s), the visual's yaw drift at the hand-over, and at the get-up's end
 * the feet's midpoint against the capsule on the ground, the feet's line against the capsule's
 * facing and the drift, then 1.5 s later the stance it settled in (the feet's spread, the pelvis's
 * height) against the idle's. The last is `{ "label": "end" }`. `[RagdollSpike] character shot <name>`
 * asks the driver (`devTools/bench/ragdollSpikeGym.ts --cases character`) for a screenshot.
 * Debug env only; Phase 8 deletes it with the spike.
 */

/** The spot (the spike's) and the gym ground's top */
export const SPOT = { x: 8, z: -14 };
export const GROUND_Y = -1.9;
export const STEP_HZ = 60;
const CYCLE = 10;
const KNOCK_AT = 1;
const CYCLES = 3;
/** A ragdoll still going this long after its start is stopped by hand (logged as forced) */
const FORCE_STOP_AFTER = 8;
/** The chest's push, N·s, and its upward share */
const PUSH = 45;
const PUSH_UP = 0.2;
/** The get-up's blend (the toolkit graph's rows out of `ragdoll`), s */
const GET_UP_BLEND = 0.4;
export const HEIGHT = 1.6;
const SYSTEM_ID = 'ragdollSpikeCharacter';
const PGS = 4;

type Tracked = {
  label: string;
  mode: RagdollMode;
  entityId: number;
  character: CharacterObject;
  visual: THREE.Object3D;
  /** The knockdowns started (both modes count theirs at the same times) */
  knocks: number;
  /** The step its last ragdoll stopped at (the at-rest get-up's), -1 for none yet */
  stopStep: number;
  wasActive: boolean;
  startStep: number;
  prevState: string | undefined;
  prevPelvis: THREE.Vector3;
  prevHeading: number;
  /** The figures of the get-up going on, null outside one */
  getUp: Record<string, number | string> | null;
  /** Seconds since the hand-over, and the frames since it */
  sinceHandOver: number;
  framesSinceHandOver: number;
  headingAtHandOver: number;
  /** The feet against the capsule in the idle before the first knockdown: `[cm, °]`, null
   * until read */
  idleFeet: [number, number] | null;
  /** Frames in the idle before the first knockdown */
  idleFrames: number;
  /** The idle's stance before the first knockdown: the feet's spread and the pelvis's height
   * over the capsule's bottom, cm */
  idleStance: [number, number] | null;
  /** The last get-up's figures, to finish 1.5 s after its end; seconds since the end */
  settling: Record<string, number | string> | null;
  sinceEnd: number;
};

const _m = new THREE.Matrix4();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _pelvis = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _forward = new THREE.Vector3();
export const DEG = 180 / Math.PI;

/** A bone's world position, false without it */
export const readBone = (entityId: number, name: string, out: THREE.Vector3) => {
  if (!getBoneWorldMatrix(entityId, name, _m)) return false;
  out.setFromMatrixPosition(_m);
  return true;
};

export const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** The trunk's heading on the ground (the pelvis to the chest), radians about +y from +z */
export const readTrunkHeading = (entityId: number) => {
  readBone(entityId, 'pelvis', _a);
  readBone(entityId, 'spine_03', _b);
  return Math.atan2(_b.x - _a.x, _b.z - _a.z);
};

export const round = (value: number, digits = 2) => +value.toFixed(digits);

/** One mannequin character on the toolkit graph at the spot (its visual `<label>Visual`), its
 * ragdoll of `mode` pooled; null (logged) when any part fails. Shared with Phase 5's death case. */
export const createSpikeMannequinAsync = async (label: string, mode: RagdollMode, z: number) => {
  const appId = `${label}Visual`;
  await spawnImportedAsset('aekashaMannequin', {
    group: true,
    material: 'mannequinVertexColors',
    castShadow: true,
    receiveShadow: true,
    transform: { position: { x: SPOT.x, y: GROUND_Y + HEIGHT / 2 + 0.05, z: SPOT.z + z } },
    entityOpts: { appId },
  });
  const entityId = getEntityIdByAppId(appId);
  const visual = getGroupByAppId(appId);
  if (entityId === undefined || !visual) {
    lerror(`[RagdollSpike] character: no visual for ${label}.`);
    return null;
  }
  const { character } = await createDynamicCharacter({
    id: label,
    visual,
    config: { height: HEIGHT, radius: 0.5 },
  });
  const isAttached = await setAnimationGraphAsync(entityId, 'humanoidLocomotion', {
    clipSets: { locomotion: 'humanoidLocomotion' },
    character,
  });
  const isMade = isAttached && (await createRagdollAsync(entityId, { mode }));
  llog(`[RagdollSpike] character: ${label}'s ${mode} ragdoll ${isMade ? 'pooled' : 'not made'}.`);
  return isMade ? { entityId, character, visual } : null;
};

/** One mannequin character on the toolkit graph, its ragdoll pooled */
const createTrackedAsync = async (
  label: string,
  mode: RagdollMode,
  z: number
): Promise<Tracked | null> => {
  const made = await createSpikeMannequinAsync(label, mode, z);
  if (!made) return null;
  const { entityId, character, visual } = made;
  return {
    label,
    mode,
    entityId,
    character,
    visual,
    knocks: 0,
    stopStep: -1,
    wasActive: false,
    startStep: -1,
    prevState: undefined,
    prevPelvis: new THREE.Vector3(),
    prevHeading: 0,
    getUp: null,
    sinceHandOver: 0,
    framesSinceHandOver: 0,
    headingAtHandOver: 0,
    idleFeet: null,
    idleFrames: 0,
    idleStance: null,
    settling: null,
    sinceEnd: 0,
  };
};

/** The push of a knockdown: backward, forward, then to the left, turned by the seed */
const getPush = (knock: number, seed: number) => {
  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
  ];
  const [dx, dz] = dirs[knock % dirs.length];
  const angle = (seed * Math.PI) / 4;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    value: {
      x: (dx * c + dz * s) * PUSH,
      y: PUSH_UP * PUSH,
      z: (-dx * s + dz * c) * PUSH,
    },
    segment: 'CHEST' as const,
  };
};

/** Seconds of simulated time since the case's start, and the knockdown it's at (from 0) */
const readCycle = (startStep: number) => {
  const seconds = (getPhysicsSimClock() - startStep) / STEP_HZ;
  return { seconds, knock: Math.floor((seconds - KNOCK_AT) / CYCLE) };
};

/** The feet's midpoint against the capsule on the ground (cm), and the feet's line against the
 * capsule's facing (°: forward = up × the left foot to the right one; the facing its body's +x) */
const readFeet = (t: Tracked): [number, number] => {
  readBone(t.entityId, 'foot_l', _a);
  readBone(t.entityId, 'foot_r', _b);
  t.visual.getWorldPosition(_forward);
  const feetX = (_a.x + _b.x) / 2 - _forward.x;
  const feetZ = (_a.z + _b.z) / 2 - _forward.z;
  const feetHeading = Math.atan2(_b.z - _a.z, -(_b.x - _a.x));
  t.visual.getWorldQuaternion(_q);
  _forward.set(1, 0, 0).applyQuaternion(_q);
  const facing = Math.atan2(_forward.x, _forward.z);
  return [Math.hypot(feetX, feetZ) * 100, wrap(feetHeading - facing) * DEG];
};

/** The stance: the feet's spread and the pelvis's height over the capsule's bottom, cm */
const readStance = (t: Tracked): [number, number] => {
  readBone(t.entityId, 'foot_l', _a);
  readBone(t.entityId, 'foot_r', _b);
  const spread = _a.distanceTo(_b) * 100;
  t.visual.getWorldPosition(_forward);
  readBone(t.entityId, 'pelvis', _a);
  return [spread, (_a.y - (_forward.y - HEIGHT / 2)) * 100];
};

/** A frame's look at one character: the hand-over's figures, the get-up's end */
const watchFrame = (t: Tracked, dt: number, done: () => void) => {
  const state = getAnimState(t.entityId, 'base');
  if (!readBone(t.entityId, 'pelvis', _pelvis)) return;
  const heading = readTrunkHeading(t.entityId);
  const ragdoll = getRagdollState(t.entityId);
  if (ragdoll?.isActive) t.wasActive = true;
  else if (t.wasActive) {
    t.wasActive = false;
    t.stopStep = getPhysicsSimClock();
  }
  // The hand-over: this frame is the graph's first, the last one the ragdoll's
  if (t.prevState === 'ragdoll' && state?.startsWith('getUp')) {
    t.getUp = {
      label: `${t.label} #${t.knocks}`,
      side: state,
      stopStep: t.stopStep,
      'jump (cm)': round(_pelvis.distanceTo(t.prevPelvis) * 100),
      'heading at the hand-over (°)': round(wrap(heading - t.prevHeading) * DEG),
      'drift at the hand-over (°)': round((getAnimYawDrift(t.entityId) ?? NaN) * DEG),
    };
    t.headingAtHandOver = t.prevHeading;
    t.sinceHandOver = 0;
    t.framesSinceHandOver = 0;
  } else if (t.getUp) {
    t.sinceHandOver += dt;
    t.framesSinceHandOver++;
    if (t.framesSinceHandOver === 1) {
      t.getUp['next frame (cm)'] = round(_pelvis.distanceTo(t.prevPelvis) * 100);
    }
    if (t.framesSinceHandOver === 15) llog(`[RagdollSpike] character shot getUp-${t.getUp.label}`);
    if (t.sinceHandOver >= GET_UP_BLEND && t.getUp['heading over the blend (°)'] === undefined) {
      t.getUp['heading over the blend (°)'] = round(wrap(heading - t.headingAtHandOver) * DEG);
    }
    // The get-up's end: into idle (or a move)
    if (!state?.startsWith('getUp')) {
      const [feetCm, feetDeg] = readFeet(t);
      const [idleCm, idleDeg] = t.idleFeet ?? [NaN, NaN];
      t.getUp['feet to the capsule (cm)'] = round(feetCm);
      t.getUp['… in the idle (cm)'] = round(idleCm);
      t.getUp["feet's line to the facing (°)"] = round(feetDeg);
      t.getUp['… in the idle (°)'] = round(idleDeg);
      t.getUp['drift at the end (°)'] = round((getAnimYawDrift(t.entityId) ?? NaN) * DEG);
      t.getUp['get-up (s)'] = round(t.sinceHandOver);
      t.getUp.then = state ?? 'none';
      const [spread, height] = readStance(t);
      t.getUp['feet spread at the end (cm)'] = round(spread);
      t.getUp['pelvis height at the end (cm)'] = round(height);
      llog(`[RagdollSpike] character shot stood-${t.getUp.label}`);
      t.settling = t.getUp;
      t.sinceEnd = 0;
      t.getUp = null;
    }
  }
  // The idle's feet, once it has played a second (its first frames blend from the spawn)
  if (!t.idleFeet && t.knocks === 0 && state === 'idle' && ++t.idleFrames > 60) {
    t.idleFeet = readFeet(t);
    t.idleStance = readStance(t);
  }
  // 1.5 s after a get-up's end: the stance it settled in, against the idle's
  if (t.settling) {
    t.sinceEnd += dt;
    if (t.sinceEnd >= 1.5) {
      const [spread, height] = readStance(t);
      const [idleSpread, idleHeight] = t.idleStance ?? [NaN, NaN];
      t.settling['feet spread 1.5 s on (cm)'] = round(spread);
      t.settling['… in the idle (cm)'] = round(idleSpread);
      t.settling['pelvis height 1.5 s on (cm)'] = round(height);
      t.settling['… the idle’s (cm)'] = round(idleHeight);
      t.settling['state 1.5 s on'] = state ?? 'none';
      llog(`[RagdollSpike] character ${JSON.stringify(t.settling)}`);
      llog(`[RagdollSpike] character shot settled-${t.settling.label}`);
      t.settling = null;
      done();
    }
  }
  t.prevState = state;
  t.prevPelvis.copy(_pelvis);
  t.prevHeading = heading;
};

/** Puts the scene's camera 5 m off the spot, looking at both */
export const placeView = () => {
  const world = getECSWorld();
  const cameraId = getEntityIdByAppId('thirdPersonGymCamera', world);
  if (cameraId === undefined) return;
  const view = new THREE.PerspectiveCamera();
  view.position.set(SPOT.x + 4, GROUND_Y + 2, SPOT.z + 3);
  view.lookAt(SPOT.x, GROUND_Y + 0.4, SPOT.z);
  const { x, y, z, w } = view.quaternion;
  world.setTransform(cameraId, { pos: view.position, rot: { x, y, z, w } });
};

/**
 * The character case: both mannequins (the SIMULATED one alone with `isSimulatedOnly`) made in the
 * load (after every other body of the gym), then knocked down on the cycle and watched each frame.
 */
export const createRagdollSpikeCharacterCaseAsync = async (
  seed: number,
  sceneId: string,
  isSimulatedOnly = false
) => {
  getPhysicsWorld()?.setNumInternalPgsIterations(PGS);
  const sim = await createTrackedAsync('ragdollSpikeSim', 'SIMULATED', -1.2);
  const vis = isSimulatedOnly ? null : await createTrackedAsync('ragdollSpikeVis', 'VISUAL', 1.2);
  if (!sim || (!vis && !isSimulatedOnly)) return;
  const trackedCount = vis ? 2 : 1;
  const world = getECSWorld();
  const startStep = getPhysicsSimClock();
  let ended = 0;
  let isViewPlaced = false;
  let lyingShots = 0;
  const onGetUpEnd = () => {
    ended++;
    if (ended === trackedCount * CYCLES)
      llog(`[RagdollSpike] character ${JSON.stringify({ label: 'end' })}`);
  };
  const isCurrent = (id: string) => {
    if (getCurrentSceneId() === sceneId) return true;
    world.removeSystem(id);
    return false;
  };
  /** A knockdown when the cycle reaches one, a forced stop for a ragdoll past its time */
  const drive = (t: Tracked) => {
    const { seconds, knock } = readCycle(startStep);
    if (knock >= 0 && knock < CYCLES && knock === t.knocks) {
      t.knocks++;
      t.startStep = getPhysicsSimClock();
      const opts = { impulse: getPush(knock, seed), getUp: 'AT_REST' as const };
      void (
        t.mode === 'SIMULATED'
          ? startRagdollAsync(t.entityId, { ...opts, mode: 'SIMULATED', from: 'REFERENCE' })
          : startRagdollAsync(t.entityId, { ...opts, mode: 'VISUAL' })
      ).then((isStarted) => {
        if (!isStarted) lerror(`[RagdollSpike] character: ${t.label} #${t.knocks} not started.`);
      });
    }
    const since = (getPhysicsSimClock() - t.startStep) / STEP_HZ;
    if (t.startStep >= 0 && getRagdollState(t.entityId)?.isActive && since > FORCE_STOP_AFTER) {
      llog(`[RagdollSpike] character: ${t.label} #${t.knocks} forced up after ${seconds} s.`);
      stopRagdoll(t.entityId);
    }
  };
  // The SIMULATED one's start and forced stop at a step (its state's)
  world.addSystem(ECSSystemStage.APP_PHYSICS_STEP, `${SYSTEM_ID}:step`, () => {
    if (isCurrent(`${SYSTEM_ID}:step`)) drive(sim);
  });
  // The VISUAL one's from frame code, and the look
  world.addSystem(ECSSystemStage.APP_POST_PHYSICS, `${SYSTEM_ID}:frame`, () => {
    if (!isCurrent(`${SYSTEM_ID}:frame`)) return;
    if (!isViewPlaced) {
      isViewPlaced = true;
      placeView();
    }
    if (vis) drive(vis);
    const { seconds, knock } = readCycle(startStep);
    if (
      knock >= 0 &&
      knock < CYCLES &&
      lyingShots === knock &&
      seconds - KNOCK_AT - knock * CYCLE > 2
    ) {
      lyingShots++;
      llog(`[RagdollSpike] character shot lying-${knock + 1}`);
    }
  });
  // The figures after the animation has posed the frame
  world.addSystem(ECSSystemStage.LATE_MAIN, `${SYSTEM_ID}:watch`, (_w, dt) => {
    if (!isCurrent(`${SYSTEM_ID}:watch`)) return;
    watchFrame(sim, dt, onGetUpEnd);
    if (vis) watchFrame(vis, dt, onGetUpEnd);
  });
  llog(
    `[RagdollSpike] character: ${vis ? 'both' : 'the SIMULATED one'} made, the world at ${PGS} internal PGS iterations.`
  );
};
