import { ECSSystemStage, getCurrentSceneId, getECSWorld, lerror, llog } from 'aekasha';
import {
  getAnimState,
  getRagdollState,
  startRagdollDeathAsync,
  stopRagdoll,
} from 'aekasha/animation';
import type { RagdollMode, RagdollRest } from 'aekasha/animation';
import type { CharacterObject } from 'aekasha/character';
import { getPhysicsSimClock, getPhysicsSubStepIndex, getPhysicsWorld } from 'aekasha/physics';
import * as THREE from 'three/webgpu';
import {
  createSpikeMannequinAsync,
  placeView,
  readBone,
  round,
  STEP_HZ,
} from './_dbg__RagdollSpikeCharacter';
import { createHandOverWatch } from './_dbg__RagdollSpikeWatch';

/**
 * p406 Phase 5 section 4's look (docs/plans/p406_ragdoll.md): `?ragdollSpike=death` in the gym (run
 * it with `gymCharacters=off`). Two Ækasha mannequin characters on the toolkit graph side by side at
 * the spot, facing +x, their ragdolls pooled in the load: `ragdollSpikeDeadSim`'s `SIMULATED` (its
 * death and revive from an `APP_PHYSICS_STEP` system, at steps) and `ragdollSpikeDeadVis`' `VISUAL`
 * (from frame code). Every 12 s of simulated time, from 2 s, both die (`startRagdollDeathAsync`:
 * the graph's `death` AnimState, `Death01`, to its `ragdoll` notify), and 6 s after each call they
 * get up where the ragdoll lies (`stopRagdoll`). Two cycles: the first's corpses `rest: 'FREEZE'`,
 * the second's `'SLEEP'`, so each mode rests both ways and the lying windows compare two frozen
 * corpses with two sleeping ones. The world steps 4 internal PGS iterations (the SIMULATED joints').
 * With `isSimulatedOnly` (`?ragdollSpikeCharacter=simulated`) only `ragdollSpikeDeadSim` is made:
 * the scene runner's `thirdPersonGymScene@spikeDeathSimulated` hashes its bodies and its path.
 *
 * Logged as `[RagdollSpike] death …`: at each ragdoll's first shown frame, the call's step, the
 * steps its character went `HELD` and `DETACHED` (read at each step), the seconds from the call to
 * the start shown, how long the `death` AnimState showed before it (the clip's time shown, against
 * the notify's 0.667 s) and the pelvis' jump into the ragdoll's first frame; a corpse's freeze; the
 * revive's hand-over figures (`_dbg__RagdollSpikeWatch.ts`; a get-up at the ragdoll, so its
 * `pelvis from capsule` is each get-up clip's own vector, the tumble's reference). `[RagdollSpike]
 * death stats reset` and `death stats <window>` ask the driver to read the animation figures
 * (`AnimationStats.ts`' means over the window): `standing-<n>` (1.0-1.9 s into the cycle) and
 * `lying-<n>` (6.0-7.5 s: frozen in the first cycle, asleep in the second). The last line is
 * `{ "label": "end" }`. Debug env only; Phase 8 deletes it with the spike.
 */

const CYCLE = 12;
/** Past the spawn's landing: its dip on the graph's additive `impact` layer plays about 1.3 s, and a
 * SIMULATED death's start from the clip samples the base's clip alone (6-10 cm off the shown pose
 * at 1 s) */
const DIE_AT = 2;
const REVIVE_AFTER = 6;
const CYCLES = 2;
const RESTS: RagdollRest[] = ['FREEZE', 'SLEEP'];
/** The notify's time in `Death01` (the clip sets'), for the log */
const NOTIFY_TIME = 0.667;
/** The stats' windows, seconds into a cycle: `[reset, read, name]` */
const STATS_WINDOWS: [number, number, string][] = [
  [1.0, 1.9, 'standing'],
  [6.0, 7.5, 'lying'],
];
const SYSTEM_ID = 'ragdollSpikeDeath';
const PGS = 4;

type Dying = {
  label: string;
  mode: RagdollMode;
  entityId: number;
  character: CharacterObject;
  visual: THREE.Object3D;
  /** Deaths called, revives called */
  deaths: number;
  revives: number;
  callStep: number;
  heldStep: number;
  detachedStep: number;
  lastMode: string;
  /** Seconds the `death` AnimState has shown this death; -1 before it shows */
  deathShown: number;
  wasActive: boolean;
  wasFrozen: boolean;
  startedAtStep: number;
  prevPelvis: THREE.Vector3;
  watch: (dt: number) => void;
};

const _pelvis = new THREE.Vector3();
/** The last step's index (`getPhysicsSubStepIndex` at it): frame code's call counts from the next,
 * and a mode changed after the case's step system (the death's schedule, at order -1) is seen at
 * the frame's end as that step's */
let lastStep = -1;

const createDyingAsync = async (label: string, mode: RagdollMode, z: number) => {
  const made = await createSpikeMannequinAsync(label, mode, z);
  if (!made) return null;
  const dying: Dying = {
    label,
    mode,
    ...made,
    deaths: 0,
    revives: 0,
    callStep: -1,
    heldStep: -1,
    detachedStep: -1,
    lastMode: made.character.controlMode,
    deathShown: -1,
    wasActive: false,
    wasFrozen: false,
    startedAtStep: -1,
    prevPelvis: new THREE.Vector3(),
    watch: () => undefined,
  };
  dying.watch = createHandOverWatch({
    tag: 'death',
    entityId: made.entityId,
    visual: made.visual,
    label: () => `${label} revive #${dying.revives}`,
  });
  return dying;
};

/** The character's control mode changes, at `step`: read at each step (before the death's
 * schedule writes that step's) and at the frame's end (the last step's writes) */
const watchMode = (d: Dying, step: number) => {
  const mode = d.character.controlMode;
  if (mode === d.lastMode) return;
  d.lastMode = mode;
  if (mode === 'HELD' && d.heldStep < 0) d.heldStep = step;
  if (mode === 'DETACHED' && d.detachedStep < 0) d.detachedStep = step;
};

/** A frame's look at one character, after the animation posed it */
const watchFrame = (d: Dying, dt: number) => {
  const wasDetached = d.detachedStep >= 0;
  watchMode(d, lastStep);
  // A VISUAL death's notify can come before the step its capsule detaches at: its own line then
  if (!wasDetached && d.detachedStep >= 0 && d.wasActive) {
    llog(
      `[RagdollSpike] death ${JSON.stringify({
        label: `${d.label} #${d.deaths} detached`,
        'DETACHED after (steps)': d.detachedStep - d.callStep,
      })}`
    );
  }
  const state = getAnimState(d.entityId, 'base');
  const ragdoll = getRagdollState(d.entityId);
  if (!readBone(d.entityId, 'pelvis', _pelvis)) return;
  if (state === 'death') d.deathShown = d.deathShown < 0 ? 0 : d.deathShown + dt;
  const isShowing = !!ragdoll?.isActive && ragdoll.weight > 0;
  if (isShowing && !d.wasActive) {
    d.startedAtStep = getPhysicsSimClock();
    llog(
      `[RagdollSpike] death ${JSON.stringify({
        label: `${d.label} #${d.deaths} start`,
        mode: d.mode,
        'call step': d.callStep,
        'HELD after (steps)': d.heldStep < 0 ? 'never' : d.heldStep - d.callStep,
        'DETACHED after (steps)': d.detachedStep < 0 ? 'never' : d.detachedStep - d.callStep,
        'shown after the call (s)': round((lastStep - d.callStep) / STEP_HZ),
        'death shown (s)': round(d.deathShown, 3),
        'notify (s)': NOTIFY_TIME,
        'jump into the ragdoll (cm)': round(_pelvis.distanceTo(d.prevPelvis) * 100, 1),
        '… up (cm)': round((_pelvis.y - d.prevPelvis.y) * 100, 1),
        '… along the facing (+x, cm)': round((_pelvis.x - d.prevPelvis.x) * 100, 1),
        '… across (+z, cm)': round((_pelvis.z - d.prevPelvis.z) * 100, 1),
      })}`
    );
    llog(`[RagdollSpike] death shot start-${d.label}-${d.deaths}`);
  }
  if (ragdoll?.isFrozen && !d.wasFrozen) {
    llog(
      `[RagdollSpike] death ${JSON.stringify({
        label: `${d.label} #${d.deaths} frozen`,
        'after the start (s)': round((getPhysicsSimClock() - d.startedAtStep) / STEP_HZ),
      })}`
    );
    llog(`[RagdollSpike] death shot frozen-${d.label}-${d.deaths}`);
  }
  d.wasActive = isShowing;
  d.wasFrozen = !!ragdoll?.isFrozen;
  d.watch(dt);
  d.prevPelvis.copy(_pelvis);
};

/**
 * The death case: both mannequins (the SIMULATED one alone with `isSimulatedOnly`) made in the load
 * (after every other body of the gym), then killed and revived on the cycle.
 */
export const createRagdollSpikeDeathCaseAsync = async (
  sceneId: string,
  isSimulatedOnly = false
) => {
  getPhysicsWorld()?.setNumInternalPgsIterations(PGS);
  const sim = await createDyingAsync('ragdollSpikeDeadSim', 'SIMULATED', -1.2);
  const vis = isSimulatedOnly ? null : await createDyingAsync('ragdollSpikeDeadVis', 'VISUAL', 1.2);
  if (!sim || (!vis && !isSimulatedOnly)) return;
  const world = getECSWorld();
  const startStep = getPhysicsSimClock();
  let isViewPlaced = false;
  let statsAt = 0;
  let isEnded = false;
  const readCycle = () => {
    const seconds = (getPhysicsSimClock() - startStep) / STEP_HZ;
    const cycle = Math.floor(seconds / CYCLE);
    return { seconds, cycle, inCycle: seconds - cycle * CYCLE };
  };
  const isCurrent = (id: string) => {
    if (getCurrentSceneId() === sceneId) return true;
    world.removeSystem(id);
    return false;
  };
  /** A death when the cycle reaches one, a revive 6 s after it */
  const drive = (d: Dying) => {
    const { cycle, inCycle } = readCycle();
    if (cycle >= CYCLES) return;
    if (d.deaths === cycle && inCycle >= DIE_AT) {
      d.deaths++;
      // At a step its index; from frame code the next step's (the death counts from it)
      const step = getPhysicsSubStepIndex();
      d.callStep = step >= 0 ? step : lastStep + 1;
      d.heldStep = -1;
      d.detachedStep = -1;
      d.deathShown = -1;
      void startRagdollDeathAsync(d.entityId, { rest: RESTS[cycle] }).then((isStarted) => {
        if (!isStarted) lerror(`[RagdollSpike] death: ${d.label} #${d.deaths} not started.`);
      });
    } else if (d.revives === cycle && d.deaths > cycle && inCycle >= DIE_AT + REVIVE_AFTER) {
      d.revives++;
      stopRagdoll(d.entityId);
    }
  };
  // The SIMULATED one's at a step, and both characters' control modes at the steps
  world.addSystem(ECSSystemStage.APP_PHYSICS_STEP, `${SYSTEM_ID}:step`, () => {
    if (!isCurrent(`${SYSTEM_ID}:step`)) return;
    lastStep = getPhysicsSubStepIndex();
    watchMode(sim, lastStep - 1);
    if (vis) watchMode(vis, lastStep - 1);
    drive(sim);
  });
  // The VISUAL one's from frame code, the view and the stats' windows
  world.addSystem(ECSSystemStage.APP_POST_PHYSICS, `${SYSTEM_ID}:frame`, () => {
    if (!isCurrent(`${SYSTEM_ID}:frame`)) return;
    if (!isViewPlaced) {
      isViewPlaced = true;
      placeView();
    }
    if (vis) drive(vis);
    const { cycle, inCycle } = readCycle();
    const windows = STATS_WINDOWS.length;
    if (cycle < CYCLES && statsAt < (cycle + 1) * windows * 2) {
      const index = statsAt - cycle * windows * 2;
      if (index >= 0) {
        const [reset, read, name] = STATS_WINDOWS[index >> 1];
        if ((index & 1) === 0 && inCycle >= reset) {
          statsAt++;
          llog('[RagdollSpike] death stats reset');
        } else if ((index & 1) === 1 && inCycle >= read) {
          statsAt++;
          llog(`[RagdollSpike] death stats ${name}-${cycle + 1}`);
        }
      }
    }
  });
  // The figures after the animation has posed the frame
  world.addSystem(ECSSystemStage.LATE_MAIN, `${SYSTEM_ID}:watch`, (_w, dt) => {
    if (!isCurrent(`${SYSTEM_ID}:watch`)) return;
    watchFrame(sim, dt);
    if (vis) watchFrame(vis, dt);
    // The end: the last cycle's get-ups played out (the watch logs 1.5 s after each)
    const { seconds } = readCycle();
    const isIdle = (d: Dying | null) => !d || getAnimState(d.entityId, 'base') === 'idle';
    if (!isEnded && seconds >= CYCLES * CYCLE + 1 && isIdle(sim) && isIdle(vis)) {
      isEnded = true;
      llog(`[RagdollSpike] death ${JSON.stringify({ label: 'end' })}`);
    }
  });
  llog(
    `[RagdollSpike] death: ${vis ? 'both' : 'the SIMULATED one'} made, the world at ${PGS} internal PGS iterations.`
  );
};
