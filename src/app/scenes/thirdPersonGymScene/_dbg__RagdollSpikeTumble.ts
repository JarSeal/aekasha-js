import {
  ECSSystemStage,
  getCurrentSceneId,
  getECSWorld,
  getEntityIdByAppId,
  getGroupByAppId,
  lerror,
  llog,
} from 'aekasha';
import {
  createRagdollAsync,
  getRagdollState,
  getSceneAnimGraph,
  setAnimationGraphAsync,
  setRagdollOnTumble,
} from 'aekasha/animation';
import type { AnimGraphDef, RagdollTetherOptions } from 'aekasha/animation';
import { getCharacterById } from 'aekasha/character';
import { getPhysicsSimClock } from 'aekasha/physics';
import { round, STEP_HZ } from './_dbg__RagdollSpikeCharacter';
import { createHandOverWatch, readPelvisFromCapsule } from './_dbg__RagdollSpikeWatch';

/**
 * p406 Phase 5 section 4's look (docs/plans/p406_ragdoll.md): `?ragdollSpike=tumble` in the gym,
 * the characters on. The gym's player (`topDownChar`, the Ækasha mannequin on the toolkit graph)
 * gets its `VISUAL` ragdoll pooled in the load, after every other body (the visual cases' rule: each
 * earlier body keeps its handle), and `setRagdollOnTumble` at the defaults (`&ragdollSpikeTether=off`:
 * `tether: false`, to compare; `=<slack>,<time>,<maxAcceleration>` its numbers, an empty one its
 * default; `&ragdollSpikeGetUpYaw=hold` the toolkit graph with the ragdoll's and the get-ups'
 * yaw held, `deriveHoldGraph`). Its tumbles then show as the ragdoll, from the frame that first shows
 * `TUMBLE` to the one that shows `GET_UP`, where the graph's get-up plays on the capsule as it is.
 * The world keeps its PGS iterations, so the course's hashes are this run's base (the scene
 * runner's `@spikeTumbleCourse`, `sameHashAs` `@course`). The course's input script (the driver's
 * and the runner's) makes the player tumble; by hand, a fall off a high place does.
 *
 * Logged as `[RagdollSpike] tumble …`: each ragdoll's start (the step, the shown frame's pelvis from
 * the capsule), its stop at the shown `GET_UP` (the tether's distance: the pelvis from the capsule's
 * centre on the ground, the largest over the tumble, the tumble's length), the hand-over's figures
 * (`_dbg__RagdollSpikeWatch.ts`), and `{ "label": "end" }` once 20 s of simulated time have passed
 * with no get-up going. Debug env only; Phase 8 deletes it with the spike.
 */

/** The player's visual (its animated instance's root) and its character's id, the gym's */
const PLAYER_VISUAL_APP_ID = 'topDownCharVisual';
const PLAYER_ID = 'topDownChar';
const SYSTEM_ID = 'ragdollSpikeTumble';
/** The course is 600 steps; the look ends 20 s in, past the get-up */
const END_AT = 20;

/** The tether from the URL's setting: null the defaults, `off` none, else its numbers */
const readTether = (setting: string | null): RagdollTetherOptions | false => {
  if (setting === null) return {};
  if (setting === 'off') return false;
  const [slack, time, maxAcceleration] = setting.split(',').map((n) => (n ? Number(n) : undefined));
  return { slack, time, maxAcceleration };
};

/** The AnimStates the get-up's yaw question is about: the ragdoll's and the two get-ups */
const GET_UP_STATES = ['ragdoll', 'getUpFront', 'getUpBack'];

/** The toolkit graph with the ragdoll's and the get-ups' yaw held (`HOLD`, past no clamp: the
 * drift's `maxYaw` 180°), so the visual lies and stands as the ragdoll lay, and the idle's turns (or
 * a move's ease) turn it to the capsule after: the Section 1 question, measured */
const deriveHoldGraph = (def: AnimGraphDef): AnimGraphDef => ({
  ...def,
  drift: { ...def.drift, maxYaw: 180 },
  layers: def.layers.map((layer, i) =>
    i > 0
      ? layer
      : {
          ...layer,
          states: layer.states.map((state) =>
            GET_UP_STATES.includes(state.name) ? { ...state, yaw: 'HOLD' as const } : state
          ),
        }
  ),
});

/** The player's graph again as `deriveHoldGraph`'s copy; false (logged) when it can't be */
const holdGetUpYawAsync = async (entityId: number) => {
  const def = getSceneAnimGraph('humanoidLocomotion');
  const character = getCharacterById(PLAYER_ID);
  if (!def || !character) {
    lerror('[RagdollSpike] tumble: no toolkit graph or player character for the held yaw.');
    return false;
  }
  return setAnimationGraphAsync(entityId, deriveHoldGraph(def), {
    clipSets: { locomotion: 'humanoidLocomotion' },
    character,
  });
};

export const createRagdollSpikeTumbleCaseAsync = async (
  sceneId: string,
  tetherSetting: string | null
) => {
  const tether = readTether(tetherSetting);
  const tetherLabel = tetherSetting === null ? '' : ` tether ${tetherSetting}`;
  const world = getECSWorld();
  const entityId = getEntityIdByAppId(PLAYER_VISUAL_APP_ID, world);
  const visual = getGroupByAppId(PLAYER_VISUAL_APP_ID, world);
  if (entityId === undefined || !visual) {
    lerror(
      '[RagdollSpike] tumble: no player visual (the characters off, or IS_PLAYER_ANIMATED false).'
    );
    return;
  }
  // `&ragdollSpikeGetUpYaw=hold` (read here: the case's own question)
  const isHeld = new URLSearchParams(window.location.search).get('ragdollSpikeGetUpYaw') === 'hold';
  if (isHeld && !(await holdGetUpYawAsync(entityId))) return;
  const yawLabel = isHeld ? ' yaw held' : '';
  const isMade = await createRagdollAsync(entityId, { mode: 'VISUAL' });
  const isSet = isMade && setRagdollOnTumble(entityId, { tether });
  llog(
    `[RagdollSpike] tumble: ${PLAYER_ID}'s VISUAL ragdoll ${isMade ? 'pooled' : 'not made'}, tumbles ${isSet ? 'bound' : 'not bound'}${tetherLabel}${yawLabel}.`
  );
  if (!isSet) return;
  const startStep = getPhysicsSimClock();
  let tumbles = 0;
  let wasActive = false;
  let tumbleStartStep = 0;
  let farthest = 0;
  let lastDistance = 0;
  let isGettingUp = false;
  let isEnded = false;
  const watch = createHandOverWatch({
    tag: 'tumble',
    entityId,
    visual,
    label: () => `${PLAYER_ID} #${tumbles}${tetherLabel}${yawLabel}`,
    onSettled: () => {
      isGettingUp = false;
    },
  });
  world.addSystem(ECSSystemStage.LATE_MAIN, SYSTEM_ID, (_w, dt) => {
    if (getCurrentSceneId() !== sceneId) {
      world.removeSystem(SYSTEM_ID);
      return;
    }
    const ragdoll = getRagdollState(entityId);
    const isActive = !!ragdoll?.isActive && ragdoll.isTumble;
    if (isActive) {
      const { along, across, distance } = readPelvisFromCapsule(entityId, visual);
      if (!wasActive) {
        tumbles++;
        tumbleStartStep = getPhysicsSimClock();
        farthest = 0;
        isGettingUp = true;
        llog(
          `[RagdollSpike] tumble ${JSON.stringify({
            label: `${PLAYER_ID} #${tumbles} start`,
            step: tumbleStartStep - startStep,
            'pelvis from capsule (cm)': [round(along, 1), round(across, 1)],
          })}`
        );
        llog(`[RagdollSpike] tumble shot start-${tumbles}`);
      }
      farthest = Math.max(farthest, distance);
      lastDistance = distance;
    } else if (wasActive) {
      // The stop's frame (the shown GET_UP): the ragdoll's last pose, handed over in this frame
      llog(
        `[RagdollSpike] tumble ${JSON.stringify({
          label: `${PLAYER_ID} #${tumbles} stop`,
          step: getPhysicsSimClock() - startStep,
          'tumble (s)': round((getPhysicsSimClock() - tumbleStartStep) / STEP_HZ),
          'tether distance at the get-up (cm)': round(lastDistance, 1),
          'farthest over the tumble (cm)': round(farthest, 1),
        })}`
      );
      llog(`[RagdollSpike] tumble shot lying-${tumbles}`);
    }
    wasActive = isActive;
    watch(dt);
    const seconds = (getPhysicsSimClock() - startStep) / STEP_HZ;
    if (!isEnded && seconds >= END_AT && !isGettingUp) {
      isEnded = true;
      llog(`[RagdollSpike] tumble ${JSON.stringify({ label: 'end', tumbles })}`);
    }
  });
};
