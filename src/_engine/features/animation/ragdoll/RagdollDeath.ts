// A death (p406 Phase 5, T4-T7): the API's chunk. `startRagdollDeathAsync` plays the instance's
// graph's death clip (its AnimState entered on the Fact `dead`) up to its notify, then starts the
// ragdoll there, counted in physics steps from the call's step so the capsule's part is
// deterministic on `MAIN_THREAD`: held (`HELD`) at the call's step, detached (`DETACHED`) at the
// notify's step, where a `SIMULATED` ragdoll starts from the clip's pose at the notify's time; a
// `VISUAL` one starts at the notify told (the shown pose), or a little after the notify's step when
// it never comes. The schedule runs in the ragdoll runtime's step hook (`stepRagdollDeaths`, at the
// animation step system's order). The death lasts until a stop revives it (or a delete); its dead
// ragdoll rests as asked (`FREEZE`, `SLEEP`: `RagdollAtRest.ts`, the runtime's `markDead`).
import { getECSWorld, type ECSWorld } from '../../../kernel/ecs/ECS';
import { getEventChannel, onEvent } from '../../../kernel/events/EventChannel';
import { lwarn } from '../../../utils/Logger';
import { addPhysicsStepGate, getPhysicsSubStepIndex } from '../../physics/PhysicsStepping';
import { getAnimationNotifyId, getClipNotifyList } from '../AnimationNotifies';
import { getAnimationInstances } from '../AnimationSystem';
import type { AnimationClipRef, AnimationData } from '../AnimationTypes';
import type { AnimGraphInstance } from '../graph/AnimGraphSeam';
import { checkRagdollInstance, loadRagdollRuntimeAsync, startRagdollAsync } from './RagdollApi';
import {
  findRagdollCharacter,
  setRagdollCharacterMode,
  withCharacterDeath,
} from './RagdollCharacter';
import { endRagdollDeath } from './RagdollDeathEnd';
import { writeRagdollDeadFact } from './RagdollFacts';
import { getRagdollRuntime } from './RagdollSeam';
import type {
  RagdollDeath,
  RagdollMode,
  StartRagdollDeathOptions,
  StartRagdollOptions,
} from './RagdollTypes';

/** The death clip's slot and notify by default */
const DEFAULT_SLOT = 'death';
const DEFAULT_NOTIFY = 'ragdoll';
/** Seconds after the notify's step a `VISUAL` death starts its ragdoll when the notify never came
 * (the AnimState cut, the instance off screen): the shown clock lags the step by up to a step */
const VISUAL_FALLBACK = 0.1;
/** A wait counted in steps within this of a whole step is that step */
const STEP_EPSILON = 1e-6;

/** The death clip found: the clip, its notify's time, the seconds to it at its AnimState's speed */
type DeathClip = { clip: AnimationClipRef; clipTime: number; wait: number };

/** The first AnimState playing the graph's slot `index` (the base layer's first) */
const findSlotState = (instance: AnimGraphInstance, index: number) => {
  for (const layer of instance.graph.layers) {
    for (const state of layer.states) if (state.slots.includes(index)) return state;
  }
  return undefined;
};

/** The instance's death clip and its notify, null for none (straight away), or why it's refused */
const findDeathClip = (
  data: AnimationData,
  mode: RagdollMode,
  slot: string,
  notify: string,
  label: string
): DeathClip | null | string => {
  const instance = data.graph;
  if (!instance) return null;
  const index = instance.graph.slots.indexOf(slot);
  const variants = index >= 0 ? instance.slots[index] : undefined;
  if (!variants?.length) {
    lwarn(`${label}: its graph has no slot "${slot}": the ragdoll starts at once.`);
    return null;
  }
  if (variants.length > 1) {
    if (mode === 'SIMULATED') {
      return `its slot "${slot}" has ${variants.length} variants: a SIMULATED death counts its steps to one clip's notify`;
    }
    lwarn(`${label}: its slot "${slot}" has variants: the first one's notify time is taken.`);
  }
  const { importId, name } = variants[0];
  const list = getClipNotifyList(importId, name, instance.metadata.notifies);
  const n = list.names.indexOf(notify);
  if (n < 0) {
    lwarn(`${label}: its clip "${name}" has no notify "${notify}": the ragdoll starts at once.`);
    return null;
  }
  const clipTime = list.times[n];
  let speed = 1;
  const state = findSlotState(instance, index);
  if (state && state.speedSlot >= 0) {
    lwarn(`${label}: the AnimState "${state.name}"'s speed is a value: its notify is timed at 1.`);
  } else if (state && state.speed > 0) {
    speed = state.speed;
  }
  return { clip: { importId, name }, clipTime, wait: clipTime / speed };
};

/** The capsule out of the simulation (`DETACHED`): a corpse blocks nothing but its bodies */
const detach = (death: RagdollDeath) => {
  if (death.character) setRagdollCharacterMode(death.character, 'DETACHED');
};

/** Starts a death's ragdoll (the notify's step, told, or the fallback): the runtime's start marks
 * it dead (`markDead`); a start that fails ends the death */
const startDeathRagdoll = (data: AnimationData, death: RagdollDeath) => {
  death.state = 'STARTING';
  death.removeListener?.();
  death.removeListener = null;
  const { opts, mode } = death;
  const from =
    opts.from ??
    (mode === 'SIMULATED'
      ? death.clip
        ? { clip: death.clip, time: death.clipTime }
        : 'REFERENCE'
      : 'SHOWN');
  const started = startRagdollAsync(death.entityId, {
    mode,
    from,
    impulse: opts.impulse,
    blendTime: opts.blendTime ?? 0,
    handOff: false,
    world: death.world,
  } as StartRagdollOptions);
  void started.then((isStarted) => {
    if (!isStarted && data.ragdollDeath === death && death.state !== 'DEAD') {
      endRagdollDeath(data, false);
    }
  });
};

/**
 * At a physics step (the runtime's `step`): each death's schedule, counted from its call's step (the
 * first step that sees one called from frame code): at the notify's step its capsule detached and a
 * `SIMULATED` ragdoll started; a `VISUAL` one still waiting for its notify started a little after.
 * @internal
 */
export const stepRagdollDeaths = (world: ECSWorld, dt: number) => {
  const step = getPhysicsSubStepIndex();
  if (step < 0) return;
  const { data } = getAnimationInstances(world);
  for (let i = 0; i < data.length; i++) {
    const death = data[i].ragdollDeath;
    if (!death || (death.fireStep >= 0 && step > death.fallbackStep)) continue;
    if (death.startStep < 0) death.startStep = step;
    if (death.fireStep < 0) {
      death.fireStep = death.startStep + Math.max(0, Math.ceil(death.wait / dt - STEP_EPSILON));
      death.fallbackStep = death.fireStep + Math.ceil(VISUAL_FALLBACK / dt - STEP_EPSILON);
    }
    if (step === death.fireStep) {
      detach(death);
      if (death.mode === 'SIMULATED' && death.state === 'CLIP') startDeathRagdoll(data[i], death);
    }
    if (step === death.fallbackStep && death.state === 'CLIP') startDeathRagdoll(data[i], death);
  }
};

/**
 * Kills an animated instance by its graph's death clip and its ragdoll: the Fact `dead` (a `BOOL`
 * its graph declares) is set, so the graph plays its death AnimState; its character stops where it
 * stands; at the clip's notify (`notify`, where the knees give) the ragdoll takes over and the
 * capsule leaves the simulation. The timeline counts physics steps from the call's step (from frame
 * code, the next one): the character `HELD` at once, `DETACHED` at the step of the notify's time
 * (its time in the clip over its AnimState's speed), where a `SIMULATED` ragdoll starts from the
 * clip's pose at that time (moving as the clip moved); a `VISUAL` one starts at the notify told,
 * from the shown pose, or 0.1 s after that step if it never comes. Without a graph, the slot or the
 * notify, the ragdoll starts at once; on a ragdoll already going, the instance is dead at once.
 *
 * The dead ragdoll rests as `rest` says: `FREEZE` (its bodies leave the simulation where they lie
 * and the instance isn't posed any more) or `SLEEP`. Once its pose is the ragdoll's alone (weight
 * 1) its graph isn't run. `stopRagdoll` revives it (its get-up, the Fact `dead` false); a stop
 * while its clip plays cancels the death, the character given back where it stands. A JSON
 * character's `ragdoll.onDeath` gives its calls' `slot`, `notify`, `rest` and `atRest` where they
 * give none.
 * @returns whether the ragdoll started (resolved at its start: after the clip's notify): false
 * (warned) for an entity that isn't an animated instance of the default world, a prop with
 * kinematic bodies, physics without a world, no mode (no pooled ragdoll and no `mode`), a
 * `SIMULATED` death outside an `APP_PHYSICS_STEP` system or on a slot with variants; false
 * (quietly) when a stop or a delete came first, or the start failed
 * @remarks A second call while a death goes returns the first's promise. A `SIMULATED` death is
 * deterministic on `MAIN_THREAD` when called at a step with a pooled ragdoll (`createRagdollAsync`
 * in the scene's load code): its code loads with the first ragdoll, and a call without it holds
 * the next step until it has.
 * @example
 * ```ts
 * import { startRagdollDeathAsync } from 'aekasha/animation';
 *
 * // In an APP_PHYSICS_STEP system: the death clip to its `ragdoll` notify, then the bodies
 * void startRagdollDeathAsync(animationEntityId, {
 *   mode: 'SIMULATED',
 *   impulse: { value: { x: 0, y: 0, z: -40 }, segment: 'CHEST' },
 * });
 * ```
 */
export const startRagdollDeathAsync = (
  entityId: number,
  callOpts: StartRagdollDeathOptions = {}
): Promise<boolean> => {
  const world = callOpts.world ?? getECSWorld();
  const label = `startRagdollDeathAsync (entity ${entityId})`;
  const refuse = (why: string) => {
    lwarn(`${label}: not dead: ${why}.`);
    return Promise.resolve(false);
  };
  const checked = checkRagdollInstance(entityId, world);
  if (checked.why !== undefined) return refuse(checked.why);
  const data = checked.data!;
  const existing = data.ragdollDeath;
  if (existing) return existing.promise;
  // A JSON character's `ragdoll.onDeath` under the call's own (p406 T8)
  const opts = withCharacterDeath(data, callOpts);
  const ragdoll = data.ragdoll;
  const isGoing = ragdoll?.phase === 'ACTIVE';
  const mode = isGoing ? ragdoll.mode : opts.mode ?? ragdoll?.mode;
  if (!mode) return refuse('no mode: it has no ragdoll (createRagdollAsync), so give `mode`');
  const step = getPhysicsSubStepIndex();
  if (mode === 'SIMULATED' && step < 0) {
    return refuse('a SIMULATED death is made inside an APP_PHYSICS_STEP system');
  }
  const found = isGoing
    ? null
    : findDeathClip(data, mode, opts.slot ?? DEFAULT_SLOT, opts.notify ?? DEFAULT_NOTIFY, label);
  if (typeof found === 'string') return refuse(found);
  const character =
    (isGoing ? ragdoll.character : null) ?? findRagdollCharacter(data, entityId, world) ?? null;
  let settle!: (isStarted: boolean) => void;
  const promise = new Promise<boolean>((resolve) => {
    settle = resolve;
  });
  const death: RagdollDeath = {
    entityId,
    world,
    mode,
    character,
    clip: found?.clip ?? null,
    clipTime: found?.clipTime ?? 0,
    wait: found?.wait ?? 0,
    notifyId: getAnimationNotifyId(opts.notify ?? DEFAULT_NOTIFY),
    opts,
    rest: opts.rest ?? (mode === 'SIMULATED' ? 'SLEEP' : 'FREEZE'),
    state: 'CLIP',
    startStep: step,
    fireStep: -1,
    fallbackStep: -1,
    removeListener: null,
    settle,
    promise,
  };
  data.ragdollDeath = death;
  writeRagdollDeadFact(data);
  if (isGoing) {
    // Dead at once: the capsule detached at the call, the going ragdoll's rest asked for
    detach(death);
    death.fireStep = death.fallbackStep = Math.max(step, 0);
    getRagdollRuntime()!.markDead(data, entityId);
    return promise;
  }
  if (!found || found.wait <= 0) {
    // Straight away: detached, the ragdoll started at the call
    detach(death);
    death.fireStep = death.fallbackStep = Math.max(step, 0);
    startDeathRagdoll(data, death);
    return promise;
  }
  if (character) setRagdollCharacterMode(character, 'HELD');
  if (mode === 'VISUAL') {
    death.removeListener = onEvent(
      getEventChannel('animation.notify'),
      (event) => {
        if (event.notifyId !== death.notifyId || data.ragdollDeath !== death) return;
        if (death.state === 'CLIP') startDeathRagdoll(data, death);
      },
      { entityId }
    );
  }
  // The schedule runs in the runtime's step hook: its chunk loads now, the next step held for it
  if (!getRagdollRuntime()) {
    const release = step >= 0 ? addPhysicsStepGate(step + 1) : null;
    void loadRagdollRuntimeAsync().finally(() => release?.());
  }
  return promise;
};
