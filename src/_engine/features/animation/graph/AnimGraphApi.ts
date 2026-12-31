// The animation graph's public calls (p384 Phase 2). Small, on the entry: the compile and the
// evaluator are the graph runtime's lazy chunk (`AnimGraphRuntime.ts`), loaded by the first
// `setAnimationGraphAsync`.
import { getECSWorld, type ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { lwarn } from '../../../utils/Logger';
import {
  PRESENTATION,
  type AnimationClipRef,
  type AnimationData,
  type AnimationMount,
  type RigJointLimitDef,
  type RigSocketDef,
} from '../AnimationTypes';
import type { CharacterObject } from '../../character/CharacterTypes';
import {
  ANIM_MODIFIER,
  ANIM_VALUE_KIND,
  DRIFT,
  MODIFIER_VALUE,
  getAnimGraphRuntime,
  setAnimGraphRuntime,
  type AnimGraphRuntime,
} from './AnimGraphSeam';
import {
  findSceneAnimGraph,
  findSceneClipSet,
  findSceneRigLimits,
  findSceneRigRoles,
  findSceneRigSockets,
} from './AnimGraphSceneData';
import type {
  AnimClipMotionDef,
  AnimGraphDef,
  AnimLayerDef,
  AnimPhraseDef,
  AnimStateDef,
  AnimTransitionDef,
  BoneRoleMap,
  ClipSetDef,
} from './AnimGraphTypes';

// One type, not a helper per part: the Hub's API check follows a public type into the types it
// names. The mapped type is over a type parameter, so a tuple stays a tuple (one over `T['layers']`
// maps `length` too); `extends infer N` binds a layer's AnimState names without distributing.
/**
 * The layers `defineAnimGraph` takes, each checked against its own AnimStates and the graph: its
 * `entry`, its rows' `from` and `to` and its Phrases' `then` name its AnimStates, its `mask` one of
 * the graph's Bone masks, its AnimStates' `onEnter` the graph's Vars and their `sync` its sync
 * groups. An app doesn't write it: `defineAnimGraph` infers it from the definition.
 * @template Ls the layers as written, a tuple
 * @template V the graph's Var names
 * @template M the graph's Bone mask names
 * @template G the graph's sync group names
 */
export type CheckedAnimLayers<Ls, V extends string, M extends string, G extends string> = {
  readonly [K in keyof Ls]: (
    Ls[K] extends { readonly states: readonly (infer S)[] }
      ? S extends { readonly name: infer Name extends string }
        ? Name
        : never
      : never
  ) extends infer N extends string
    ? Omit<AnimLayerDef, 'entry' | 'mask' | 'states' | 'transitions'> & {
        readonly entry: N;
        readonly mask?: M;
        readonly states: readonly (Omit<AnimStateDef, 'onEnter' | 'sync' | 'motion'> & {
          readonly motion:
            | AnimClipMotionDef
            | { readonly phrase: Omit<AnimPhraseDef, 'then'> & { readonly then: N } };
          readonly onEnter?: Readonly<Partial<Record<V, number | boolean>>>;
          readonly sync?: G;
        })[];
        readonly transitions?: readonly (Omit<AnimTransitionDef, 'from' | 'to'> & {
          readonly from: N | '*';
          readonly to: N;
        })[];
      }
    : never;
};

/**
 * An animation graph's definition, typed: a layer's `entry`, its rows' `from` and `to` and its
 * Phrases' `then` must name its AnimStates, `mask` one of the graph's Bone masks, `onEnter` its
 * Vars and `sync` its sync groups, checked by the compiler. Returns the definition as given; it's checked whole when an instance takes it.
 * @template T the definition
 * @example
 * ```ts
 * import { defineAnimGraph } from 'aekasha/animation';
 *
 * const graph = defineAnimGraph({
 *   facts: { speed: { type: 'NUMBER' }, isGrounded: { type: 'BOOL', default: true } },
 *   layers: [
 *     {
 *       name: 'base',
 *       entry: 'idle',
 *       states: [
 *         { name: 'idle', motion: { slot: 'idle' } },
 *         {
 *           name: 'move',
 *           motion: {
 *             blend1D: {
 *               x: 'speed',
 *               points: [
 *                 { slot: 'walk', at: 1.4 },
 *                 { slot: 'run', at: 4 },
 *               ],
 *             },
 *           },
 *         },
 *       ],
 *       transitions: [
 *         { from: 'idle', to: 'move', when: 'speed > 0.2', duration: 0.2 },
 *         { from: 'move', to: 'idle', when: 'speed < 0.1', duration: 0.25 },
 *       ],
 *     },
 *   ],
 * });
 * ```
 */
export const defineAnimGraph = <const T extends AnimGraphDef>(
  graph: T & {
    readonly layers: CheckedAnimLayers<
      T['layers'],
      keyof NonNullable<T['vars']> & string,
      keyof NonNullable<T['masks']> & string,
      keyof NonNullable<T['syncGroups']> & string
    >;
  }
): T => graph;

/**
 * A Clip set's definition, typed: returns it as given (it's checked when an instance takes it).
 * @template T the set's own type, its slot names kept
 * @example
 * ```ts
 * import { defineClipSet } from 'aekasha/animation';
 *
 * // Its bare clip names are the ualHumanoid library's
 * const unarmed = defineClipSet({
 *   importId: 'ualHumanoid',
 *   clips: {
 *     idle: {
 *       variants: [{ clip: 'Idle_Loop', weight: 3 }, { clip: 'Idle_LookAround_Loop' }],
 *     },
 *     walk: {
 *       clip: 'Walk_Fwd_Loop',
 *       markers: [
 *         { name: 'footL', time: 0.03 },
 *         { name: 'footR', time: 0.7 },
 *       ],
 *     },
 *   },
 * });
 * ```
 */
export const defineClipSet = <const T extends ClipSetDef>(set: T): T => set;

/** {@link setAnimationGraphAsync}'s options. */
export type SetAnimationGraphOptions = {
  /** Clips by slot (a name in the instance's own import, or a clip of another, as `playClip`
   * takes), under the clip sets: every slot the graph's AnimStates and additive references name
   * must be filled by one or the other. */
  clips?: Readonly<Record<string, AnimationClipRef>>;
  /** Clip sets by name, in priority order: the last over the others, over `clips`
   * ({@link setAnimationClipSet} swaps one): a definition, or a `*.clipSet.json`'s id in the
   * scene's data (its `clipSets`). Their clips' sync markers and notifies are registered at their
   * first use. */
  clipSets?: Readonly<Record<string, ClipSetDef | string>>;
  /** The instance's name for the seeded stream its clip variants are drawn from (`anim:<id>`):
   * default the character's id, else the import's id. */
  id?: string;
  /** The rig's bone name per role, for the Bone masks' roles (default: the `roles` of the
   * instance's import's `*.rig.json` in the scene's data). */
  roles?: BoneRoleMap;
  /** The rig's joint limits by role or bone name, over the humanoid defaults, which a `CHAIN_IK`
   * holds its joints within (default: the `limits` of the instance's import's `*.rig.json` in the
   * scene's data). */
  limits?: Readonly<Record<string, Readonly<RigJointLimitDef>>>;
  /** The rig's named sockets, for a `CHAIN_IK`'s `tip` by name (default: the `sockets` of the
   * instance's import's `*.rig.json` in the scene's data). */
  sockets?: Readonly<Record<string, RigSocketDef>>;
  /** A character whose controller's state fills the graph's Facts each frame, those it declares
   * under the character source's names (with their types): `speed` and `speedRatio`,
   * `moveAngle`, `intentAngle` and `intentAmount`, `velocityForward` and `velocityLeft`,
   * `intentForward` and `intentLeft`, `yawRate`, `isGrounded`, `isRunning`,
   * `isCrouching`, `crouchBlend`, `groundSlope`, `locomotionState` (an `ENUM` of its names),
   * `locomotionStateTime`, the triggers `takeOff` and `land`, and `landSpeed`. */
  character?: CharacterObject;
  /** Where the instance's skinned meshes sit in its root (see `setAnimationMount`): with a
   * character, its fields over the character's body's (down half its height, a quarter turn from
   * the rig's +z to the body's +x, scaled from the rig's rest height to the body's height); without
   * one, the mount itself; neither leaves the instance's as it is. The graph's speed matches take
   * its scale. */
  mount?: AnimationMount;
  /** The instance's world (default: the default world). */
  world?: ECSWorld;
};

/** Each instance's latest `setAnimationGraphAsync` or `clearAnimationGraph`: an older call
 * resolving after it is dropped */
const latestCalls = new WeakMap<AnimationData, object>();

/** The runtime chunk's load, started by the first call: every call waits on it (resolved, a
 * microtask), so a later call for an instance wins whether the chunk had loaded or not */
let runtimeLoad: Promise<AnimGraphRuntime> | null = null;

/**
 * The graph runtime, its chunk loaded at the first call: for the engine's debug tools that attach
 * with it and read why it refused.
 * @internal
 */
export const loadAnimGraphRuntimeAsync = () =>
  (runtimeLoad ??= import('./AnimGraphRuntime').then(({ animGraphRuntime }) => {
    setAnimGraphRuntime(animGraphRuntime);
    return animGraphRuntime;
  }));

/** A graph and clip sets given by id, found in the scene's data, and the roles' default: the
 * attach's options, or why not */
const resolveAttach = (
  graph: AnimGraphDef | string,
  opts: SetAnimationGraphOptions
): { def: AnimGraphDef; clipSets: Record<string, ClipSetDef> | undefined } | string => {
  const def = typeof graph === 'string' ? findSceneAnimGraph(graph) : graph;
  if (typeof def === 'string') return def;
  let clipSets: Record<string, ClipSetDef> | undefined;
  for (const [name, set] of Object.entries(opts.clipSets ?? {})) {
    const found = typeof set === 'string' ? findSceneClipSet(set) : set;
    if (typeof found === 'string') return `the clip set "${name}": ${found}`;
    (clipSets ??= {})[name] = found;
  }
  return { def, clipSets };
};

/**
 * Drives an animated instance (`spawnImportedAsset`'s `animationEntityId`) by an animation graph:
 * from the next frame its pose is the graph's, chosen and blended from its Facts each frame, and
 * the clip player's calls on it are refused until {@link clearAnimationGraph}. Its clips stop.
 * The graph is a definition or a `*.animGraph.json`'s id in the scene's data (its `animGraphs`:
 * the loading scene's while its code runs, else the current one's), checked whole first; the
 * graph's code loads with the first call.
 * @returns whether the graph drives the instance: false (warned) for an entity that isn't an
 * animated instance, a prop with kinematic bodies (animated at the physics steps), a graph or a
 * clip set id the scene's data lacks, a graph with problems (each listed), a clip slot without a
 * clip or a clip not found, and false (quietly) when a later call for the instance came first or
 * the entity was deleted meanwhile
 * @example
 * ```ts
 * import { spawnImportedAsset } from 'aekasha';
 * import { defineAnimGraph, setAnimationFact, setAnimationGraphAsync } from 'aekasha/animation';
 *
 * const graph = defineAnimGraph({
 *   facts: { speed: { type: 'NUMBER' } },
 *   layers: [
 *     {
 *       name: 'base',
 *       entry: 'idle',
 *       states: [
 *         { name: 'idle', motion: { slot: 'idle' } },
 *         { name: 'walk', motion: { slot: 'walk' } },
 *       ],
 *       transitions: [
 *         { from: 'idle', to: 'walk', when: 'speed > 0.2', duration: 0.2 },
 *         { from: 'walk', to: 'idle', when: 'speed < 0.1', duration: 0.25 },
 *       ],
 *     },
 *   ],
 * });
 * const { animationEntityId } = await spawnImportedAsset('ualMannequin');
 * if (animationEntityId !== undefined) {
 *   // Or by ids in the scene's data: setAnimationGraphAsync(id, 'walkGraph', { clipSets: { base: 'ualBase' } })
 *   await setAnimationGraphAsync(animationEntityId, graph, {
 *     clips: {
 *       idle: { importId: 'ualHumanoid', name: 'Idle_Loop' },
 *       walk: { importId: 'ualHumanoid', name: 'Walk_Loop' },
 *     },
 *   });
 *   setAnimationFact(animationEntityId, 'speed', 1.4);
 * }
 * ```
 */
export const setAnimationGraphAsync = (
  entityId: number,
  graph: AnimGraphDef | string,
  opts: SetAnimationGraphOptions
): Promise<boolean> => attachAnimationGraphAsync(entityId, graph, opts, -1);

/**
 * {@link setAnimationGraphAsync}, its Facts optionally from the character a later create puts on
 * the instance's root (`characterRoot`, its entity: a scene JSON's character, whose body is made
 * after its visual's graph).
 * @internal
 */
export const attachAnimationGraphAsync = async (
  entityId: number,
  graph: AnimGraphDef | string,
  opts: SetAnimationGraphOptions,
  characterRoot: number
): Promise<boolean> => {
  const world = opts.world ?? getECSWorld();
  const data = world.getComponent(entityId, ComponentType.ANIMATION);
  if (!data) {
    lwarn(`setAnimationGraphAsync: entity ${entityId} isn't an animated instance (no ANIMATION).`);
    return false;
  }
  const call = {};
  latestCalls.set(data, call);
  if (data.isSimulated) {
    lwarn(
      `setAnimationGraphAsync: entity ${entityId} is a prop with kinematic bodies, animated at the physics steps: a graph runs on the animation clock only.`
    );
    return false;
  }
  // By id in the scene that's loading or current now, before the await
  const resolved = resolveAttach(graph, opts);
  if (typeof resolved === 'string') {
    lwarn(`setAnimationGraphAsync: entity ${entityId}: ${resolved}.`);
    return false;
  }
  const roles = opts.roles ?? findSceneRigRoles(data.importId);
  const limits = opts.limits ?? findSceneRigLimits(data.importId);
  const sockets = opts.sockets ?? findSceneRigSockets(data.importId);
  const runtime = await loadAnimGraphRuntimeAsync();
  if (latestCalls.get(data) !== call) return false;
  if (world.getComponent(entityId, ComponentType.ANIMATION) !== data) return false;
  const problem = runtime.attach(data, resolved.def, {
    ...opts,
    entityId,
    clipSets: resolved.clipSets,
    roles,
    limits,
    sockets,
    characterRoot,
  });
  if (problem) {
    lwarn(`setAnimationGraphAsync: entity ${entityId}: ${problem}`);
    return false;
  }
  return true;
};

/**
 * Hands an instance an animation graph drives back to the clip player: its pose stays as it is
 * until a clip plays. A graph still loading for it ({@link setAnimationGraphAsync}) is dropped.
 * @returns false for an entity that isn't an animated instance (warned) or has no graph
 */
export const clearAnimationGraph = (entityId: number, world?: ECSWorld): boolean => {
  const data = (world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION);
  if (!data) {
    lwarn(`clearAnimationGraph: entity ${entityId} isn't an animated instance (no ANIMATION).`);
    return false;
  }
  const hadGraph = Boolean(data.graph) || latestCalls.has(data);
  latestCalls.delete(data);
  data.graph = null;
  return hadGraph;
};

/** {@link setAnimationClipSet}'s options. */
export type SetAnimationClipSetOptions = {
  /** Seconds the change is smoothed over (inertialized) on the layers whose shown AnimStates it
   * changes (default 0: at once). */
  blend?: number;
  /** The instance's world (default: the default world). */
  world?: ECSWorld;
};

/**
 * Puts a Clip set under a name on the graph driving an instance (replacing the set of that name
 * where it is, or on top of the others), or takes it off (`null`), and fills the slots again: a
 * stance's or a weapon's clips over the base set. The set is a definition or a `*.clipSet.json`'s
 * id in the scene's data (its `clipSets`). Each AnimState goes on at its phase in its new clips.
 * The clips must be loaded (their imports).
 * @returns false (warned, nothing changed) for an entity without a graph, a set id the scene's
 * data lacks, a clip not found, a slot the change would leave empty, or a name with no set to take
 * off
 * @example
 * ```ts
 * import { defineClipSet, setAnimationClipSet } from 'aekasha/animation';
 *
 * const tired = defineClipSet({
 *   clips: { idle: { importId: 'ualHumanoid', name: 'Idle_Tired_Loop' } },
 * });
 * setAnimationClipSet(entityId, 'mood', tired, { blend: 0.3 });
 * // Back to the sets under it
 * setAnimationClipSet(entityId, 'mood', null, { blend: 0.3 });
 * ```
 */
export const setAnimationClipSet = (
  entityId: number,
  name: string,
  set: ClipSetDef | string | null,
  opts: SetAnimationClipSetOptions = {}
): boolean => {
  const data = (opts.world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION);
  const runtime = getAnimGraphRuntime();
  if (!data?.graph || !runtime) {
    lwarn(`setAnimationClipSet: no animation graph drives the entity ${entityId}.`);
    return false;
  }
  const def = typeof set === 'string' ? findSceneClipSet(set) : set;
  const problem =
    typeof def === 'string' ? def : runtime.setClipSet(data, name, def, opts.blend ?? 0);
  if (problem) {
    lwarn(`setAnimationClipSet: entity ${entityId}: ${problem}.`);
    return false;
  }
  return true;
};

/** What `setAnimationFact` warned of, by entity, name and problem: once each */
const factWarnings = new Set<string>();

const warnFactOnce = (entityId: number, name: string, problem: string) => {
  const key = `${entityId}:${name}:${problem}`;
  if (factWarnings.has(key)) return;
  factWarnings.add(key);
  lwarn(`setAnimationFact: entity ${entityId}, Fact "${name}": ${problem}.`);
};

/**
 * Sets a Fact of the graph driving an instance (the game's values the graph reads: a stance, a
 * weapon, the speed when no fact source gives it): a number for a `NUMBER` Fact, a boolean for a
 * `BOOL` one, one of its names for an `ENUM` one, `true` for a `TRIGGER` (true for the next
 * evaluation only). The graph reads it at its next evaluation (the animation system, in
 * `APP_RENDER_SYNC`).
 * @returns false (warned once per entity, name and problem) for an entity without a graph, a name
 * the graph doesn't declare as a Fact, or a value of the wrong type
 * @remarks Each call looks the name up in a map: cheap, but a per-frame driver of many
 * characters may want a fact source instead (the character's).
 */
export const setAnimationFact = (
  entityId: number,
  name: string,
  value: number | boolean | string,
  world?: ECSWorld
): boolean => {
  const instance = (world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION)?.graph;
  // The per-frame case first, and the rest apart: a call V8 doesn't inline boxes its double
  // argument, an allocation a frame for a driver of many characters
  const slot = instance ? instance.graph.valueSlots.get(name) : undefined;
  if (
    instance &&
    slot !== undefined &&
    typeof value === 'number' &&
    slot < instance.graph.factCount &&
    instance.graph.valueKinds[slot] === ANIM_VALUE_KIND.NUMBER
  ) {
    instance.values[slot] = value;
    return true;
  }
  return setCheckedFact(entityId, name, value, instance);
};

/** {@link setAnimationFact}'s checks and every type of value but a `NUMBER` Fact's number */
const setCheckedFact = (
  entityId: number,
  name: string,
  value: number | boolean | string,
  instance: AnimationData['graph'] | undefined
) => {
  if (!instance) {
    warnFactOnce(entityId, name, 'no animation graph drives the entity');
    return false;
  }
  const { graph, values } = instance;
  const slot = graph.valueSlots.get(name);
  if (slot === undefined || slot >= graph.factCount) {
    warnFactOnce(entityId, name, "the graph doesn't declare it");
    return false;
  }
  const kind = graph.valueKinds[slot];
  if (kind === ANIM_VALUE_KIND.ENUM) {
    const index = typeof value === 'string' ? graph.enumNames[slot]!.indexOf(value) : -1;
    if (index < 0) {
      warnFactOnce(entityId, name, `not one of its names (${graph.enumNames[slot]!.join(', ')})`);
      return false;
    }
    values[slot] = index;
    return true;
  }
  if (kind === ANIM_VALUE_KIND.NUMBER) {
    // A number for it is `setAnimationFact`'s own case
    warnFactOnce(entityId, name, 'a NUMBER Fact takes a number');
    return false;
  }
  if (typeof value !== 'boolean') {
    warnFactOnce(
      entityId,
      name,
      `a ${kind === ANIM_VALUE_KIND.BOOL ? 'BOOL' : 'TRIGGER'} Fact takes a boolean`
    );
    return false;
  }
  values[slot] = value ? 1 : 0;
  return true;
};

// p386 U18
/** Options of {@link requestAnimationAction}. */
export type RequestAnimationActionOptions = {
  /** Seconds of the instance's animation clock the request waits for the graph to take it: its
   * trigger is set again at each evaluation until an AnimState naming the action starts (default
   * 0: the next evaluation only). Paused or hidden, the wait waits. */
  wait?: number;
  /** The instance's world (default the engine's). */
  world?: ECSWorld;
};

/** What `requestAnimationAction` warned of, by entity, name and problem: once each */
const actionWarnings = new Set<string>();

const warnActionOnce = (entityId: number, name: string, problem: string) => {
  const key = `${entityId}:${name}:${problem}`;
  if (actionWarnings.has(key)) return;
  actionWarnings.add(key);
  lwarn(`requestAnimationAction: entity ${entityId}, action "${name}": ${problem}.`);
};

/**
 * Asks the graph driving an instance to play an action (an AnimState's `action`: a shot, an
 * interact, a pick-up). Its `TRIGGER` Fact is set at the next evaluation, and while the request
 * waits at each one after, so the graph's rows take it when they allow it (the stance, standing
 * still, not mid-shot). The channel `animation.action` tells its `START` when an AnimState naming
 * it becomes its layer's current one, then its `END` or `CUT`; a request not taken within its
 * `wait`, `REFUSED`. A request of an action already waiting replaces its wait. The animation never
 * holds the body: a game that wants its character still holds its intent from `START`.
 * @returns false (warned once per entity, name and problem) for an entity without a graph (one
 *   still loading included), a name no AnimState names as its action, or a negative wait
 * @example
 * ```ts
 * import { onEvent, getEventChannel } from 'aekasha';
 * import { requestAnimationAction } from 'aekasha/animation';
 *
 * // A shot asked for during the draw's last frames still plays
 * requestAnimationAction(playerId, 'fire', { wait: 0.2 });
 * onEvent(
 *   getEventChannel('animation.action'),
 *   (event) => {
 *     if (event.action === 'fire' && event.type === 'REFUSED') showDryClick();
 *   },
 *   { entityId: playerId }
 * );
 * ```
 */
export const requestAnimationAction = (
  entityId: number,
  name: string,
  opts: RequestAnimationActionOptions = {}
): boolean => {
  const instance = (opts.world ?? getECSWorld()).getComponent(
    entityId,
    ComponentType.ANIMATION
  )?.graph;
  if (!instance) {
    warnActionOnce(entityId, name, 'no animation graph drives the entity');
    return false;
  }
  const index = instance.graph.actions.indexOf(name);
  if (index < 0) {
    warnActionOnce(entityId, name, 'no AnimState of its graph plays it (`action`)');
    return false;
  }
  const wait = opts.wait ?? 0;
  if (!(wait >= 0)) {
    warnActionOnce(entityId, name, `a wait is 0 or more seconds, not ${wait}`);
    return false;
  }
  if (!(instance.actionWaits[index] >= 0)) instance.actionsWaiting++;
  instance.actionWaits[index] = wait;
  return true;
};

/**
 * An animation graph of the gathered data by its id (an `*.animGraph.json`'s), as
 * {@link setAnimationGraphAsync} finds an id: listed by the loading scene (while its code and hooks
 * run), else by the current one. The same object on every call, so a graph derived from it can be
 * cached by it.
 * @returns the definition, or undefined when the scene doesn't list the id (its `animGraphs`, or
 *   a character's `animation`)
 * @example
 * ```ts
 * import { getSceneAnimGraph, setAnimationGraphAsync } from 'aekasha/animation';
 *
 * // The JSON's graph with a slower walk, for one character
 * const graph = getSceneAnimGraph('walkRun');
 * if (graph) {
 *   const slow = { ...graph, layers: graph.layers.map((layer) => ({ ...layer })) };
 *   await setAnimationGraphAsync(entityId, slow, { clipSets: { base: 'walkRunBase' } });
 * }
 * ```
 */
export const getSceneAnimGraph = (id: string): AnimGraphDef | undefined => {
  const graph = findSceneAnimGraph(id);
  return typeof graph === 'string' ? undefined : graph;
};

/**
 * The current AnimState of a layer of the graph driving an instance: the one it's in or fading
 * into.
 * @returns its name, or undefined for an entity without a graph or a layer the graph lacks
 */
export const getAnimState = (
  entityId: number,
  layer: string,
  world?: ECSWorld
): string | undefined => findTopState(entityId, layer, world)?.state.name;

/** A layer's current AnimState (compiled) and the instance's graph, undefined for none */
const findTopState = (entityId: number, layer: string, world: ECSWorld | undefined) => {
  const instance = (world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION)?.graph;
  const layerInstance = instance?.layers.find((candidate) => candidate.layer.name === layer);
  if (!instance || !layerInstance || layerInstance.activeCount === 0) return undefined;
  const top = layerInstance.activeStates[layerInstance.activeCount - 1];
  return { instance, state: layerInstance.layer.states[top] };
};

/**
 * Which part of a Phrase a layer of the graph driving an instance is in, where
 * {@link getAnimState} gives the Phrase's name throughout: its current AnimState's (the one it's
 * in or fading into).
 * @returns `start:<slot>` or `stop:<slot>` (the clip slot of the start or stop playing), `loop`;
 *   null when the AnimState isn't a Phrase; undefined for an entity without a graph or a layer the
 *   graph lacks
 * @example
 * ```ts
 * import { getAnimState, getAnimStatePart } from 'aekasha/animation';
 *
 * // 'move · start:walkStart90L', 'move · loop', 'idle'
 * const part = getAnimStatePart(entityId, 'base');
 * const shown = part ? `${getAnimState(entityId, 'base')} · ${part}` : getAnimState(entityId, 'base');
 * ```
 */
export const getAnimStatePart = (
  entityId: number,
  layer: string,
  world?: ECSWorld
): string | null | undefined => {
  const found = findTopState(entityId, layer, world);
  if (!found) return undefined;
  const { part, slots } = found.state;
  if (part === null || part === 'loop') return part;
  return `${part.slice(0, part.indexOf(':'))}:${found.instance.graph.slots[slots[0]]}`;
};

/**
 * The drift of the graph driving an instance: its visual's yaw less its root's (a character's
 * body's, as shown), as its AnimStates' `yaw` (`BODY`, `HOLD`, `CLIP`) and the graph's `drift`
 * left it at its last evaluation; the condition built-in `yawDrift`.
 * @returns radians, positive left (0 for a graph whose AnimStates all follow the body); undefined
 *   for an entity without a graph
 * @example
 * ```ts
 * import { getAnimYawDrift } from 'aekasha/animation';
 *
 * const drift = getAnimYawDrift(entityId) ?? 0;
 * const shown = `${Math.abs((drift * 180) / Math.PI).toFixed(0)}° ${drift < 0 ? 'right' : 'left'}`;
 * ```
 */
export const getAnimYawDrift = (entityId: number, world?: ECSWorld): number | undefined =>
  (world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION)?.graph?.drift[DRIFT.YAW];

/**
 * How far the graph driving an instance tilts its visual from its root (a character's body), as
 * its AnimStates' `tilt` (`UPRIGHT`, `GROUND`) and the blends into and out of them left it at its
 * last evaluation: a get-up held upright while the body lies, a slide laid on its slope.
 * @returns radians, 0 to π (0 for a graph whose AnimStates all tilt with the body); undefined for
 *   an entity without a graph
 * @example
 * ```ts
 * import { getAnimTilt } from 'aekasha/animation';
 *
 * const tilt = getAnimTilt(entityId) ?? 0;
 * const shown = `tilt ${((tilt * 180) / Math.PI).toFixed(0)}°`;
 * ```
 */
export const getAnimTilt = (entityId: number, world?: ECSWorld): number | undefined => {
  const data = (world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION);
  if (!data?.graph) return undefined;
  const w = data.presentation?.values[PRESENTATION.TILT_W] ?? 1;
  return 2 * Math.acos(Math.min(1, Math.abs(w)));
};

/**
 * How firmly the graph driving an instance holds a foot where it planted (its `FOOT_LOCK`
 * modifier, the first when it has several), as its last evaluation left it: 1 while held, falling
 * to 0 over the modifier's `blendTime` as it lets go (its contact over, or the pose's foot past
 * `maxDistance`), 0 free or at the modifier's weight 0.
 * @param foot the rig's `LEFT_FOOT` or `RIGHT_FOOT` role's
 * @returns 0 to 1; undefined for an entity without a graph or a graph without a `FOOT_LOCK`
 * @example
 * ```ts
 * import { getAnimFootLock } from 'aekasha/animation';
 *
 * const shown = (['LEFT', 'RIGHT'] as const)
 *   .map((foot) => `${foot} ${(getAnimFootLock(entityId, foot) ?? 0) >= 1 ? 'held' : 'free'}`)
 *   .join(' · ');
 * ```
 */
export const getAnimFootLock = (
  entityId: number,
  foot: 'LEFT' | 'RIGHT',
  world?: ECSWorld
): number | undefined => {
  const graph = (world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION)?.graph;
  if (!graph) return undefined;
  for (const { modifier, values } of graph.modifiers) {
    if (modifier.type !== ANIM_MODIFIER.FOOT_LOCK) continue;
    const side = foot === 'LEFT' ? 0 : MODIFIER_VALUE.FOOT_SIDE;
    return values[MODIFIER_VALUE.FOOT_LOCK + side];
  }
  return undefined;
};

// p405 Phase 3
/**
 * How far the graph driving an instance swings a chain off its clip (its `SPRING_CHAIN` modifier,
 * the first when it has several), as its last evaluation left it: the distance in the world from
 * the chain's simulated tip to the clip's. 0 at the modifier's weight 0.
 * @returns metres; undefined for an entity without a graph or a graph without a `SPRING_CHAIN`
 * @example
 * ```ts
 * import { getAnimSpringOffset } from 'aekasha/animation';
 *
 * const shown = `tip ${((getAnimSpringOffset(entityId) ?? 0) * 100).toFixed(0)} cm off the clip`;
 * ```
 */
export const getAnimSpringOffset = (entityId: number, world?: ECSWorld): number | undefined => {
  const graph = (world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION)?.graph;
  if (!graph) return undefined;
  for (const { modifier, values } of graph.modifiers) {
    if (modifier.type === ANIM_MODIFIER.SPRING_CHAIN) return values[MODIFIER_VALUE.SPRING_OFFSET];
  }
  return undefined;
};

// p386 U16
/** An aim's angles, radians: what {@link getAimAngles} writes, an `AIM_YAW`'s `aimYaw` and an
 * aim layer's `aimPitch`. */
export type AimAngles = {
  /** Against the body's facing, positive left (-π to π). */
  yaw: number;
  /** Against the visual's horizontal, positive up (-π/2 to π/2). */
  pitch: number;
};

/** {@link getAimAngles}' options. */
export type GetAimAnglesOptions = {
  /** The bone aimed from by role, through the instance's graph's roles, else its import's rig's
   * (default `SPINE_3`, the chest: what an `AIM_YAW` turns). */
  role?: keyof BoneRoleMap;
  /** The bone aimed from by name, or by index (no lookup); over `role`. */
  bone?: number | string;
  /** The ECS world (default the current one). */
  world?: ECSWorld;
};

/** The default bone an aim is taken from */
const AIM_ROLE = 'SPINE_3';

/**
 * The aim from a bone of an animated instance to a point in the world, as an `AIM_YAW` and an aim
 * layer read it: the yaw against the body's facing (the visual's yaw and the drift, so the
 * modifier's taking the drift out again lands on the point whatever the visual lags) and the pitch
 * against the visual's horizontal (the rig's frame, its tilt in it), from the last shown pose. Set
 * them as the graph's Facts each frame. The graph never turns the body: past the modifier's
 * `maxAngle` the aim stops following, so turn the body toward it (a shooter faces its aim).
 * @param target the point aimed at, in the world
 * @param out written with the angles (left untouched on false)
 * @returns false for an entity that isn't an animated instance, or a bone or role it lacks
 * @remarks A frame behind: it reads the last shown pose and drift. The aim runs from the chest; a
 * gun in a hand runs parallel to it, a hand's width beside, so it misses by that much at any
 * distance. Allocates nothing: keep `out` and the options object.
 * @example
 * ```ts
 * import { getAimAngles, setAnimationFact } from 'aekasha/animation';
 *
 * const aim = { yaw: 0, pitch: 0 };
 * if (getAimAngles(entityId, target, aim)) {
 *   setAnimationFact(entityId, 'aimYaw', aim.yaw);
 *   setAnimationFact(entityId, 'aimPitch', aim.pitch);
 * }
 * ```
 */
export const getAimAngles = (
  entityId: number,
  target: Readonly<{ x: number; y: number; z: number }>,
  out: AimAngles,
  opts?: GetAimAnglesOptions
): boolean => {
  const data = (opts?.world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION);
  if (!data) return false;
  const { rig } = data;
  const given = opts?.bone;
  let bone: number;
  if (typeof given === 'number') {
    bone = Number.isInteger(given) && given < rig.names.length ? given : -1;
  } else {
    const name =
      given ?? (data.graph?.roles ?? findSceneRigRoles(data.importId))?.[opts?.role ?? AIM_ROLE];
    bone = name === undefined ? -1 : rig.names.indexOf(name);
  }
  if (bone < 0) return false;
  const { skinFrame } = data;
  skinFrame.updateWorldMatrix(true, false);
  const e = skinFrame.matrixWorld.elements;
  // The bone's place in the rig's frame, then in the world
  const m = data.worldMatrices;
  const o = bone * 16;
  const bx = m[o + 12];
  const by = m[o + 13];
  const bz = m[o + 14];
  const dx = target.x - (e[0] * bx + e[4] * by + e[8] * bz + e[12]);
  const dy = target.y - (e[1] * bx + e[5] * by + e[9] * bz + e[13]);
  const dz = target.z - (e[2] * bx + e[6] * by + e[10] * bz + e[14]);
  // Back into the rig's frame: the frame is a rotation and a uniform scale, whose transpose turns
  // the direction back (scaled, which the angles don't see)
  const rx = e[0] * dx + e[1] * dy + e[2] * dz;
  const ry = e[4] * dx + e[5] * dy + e[6] * dz;
  const rz = e[8] * dx + e[9] * dy + e[10] * dz;
  const flat = Math.sqrt(rx * rx + rz * rz);
  let yaw = flat > 0 ? Math.atan2(rx, rz) : 0;
  // The presentation (the mount, the drift, the tilt) places a skinned instance's frame, its first
  // skinned mesh, in the root: the drift added back is the body's facing. Drawn at its root, the
  // frame is the body's already.
  if (data.skinFrame !== data.root) yaw += data.graph?.drift[DRIFT.YAW] ?? 0;
  yaw -= 2 * Math.PI * Math.floor((yaw + Math.PI) / (2 * Math.PI));
  out.yaw = yaw;
  out.pitch = flat > 0 || ry !== 0 ? Math.atan2(ry, flat) : 0;
  return true;
};
