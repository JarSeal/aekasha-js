// The animation graph's public calls (p384 Phase 2). Small, on the entry: the compile and the
// evaluator are the graph runtime's lazy chunk (`AnimGraphRuntime.ts`), loaded by the first
// `setAnimationGraphAsync`.
import { getECSWorld, type ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { lwarn } from '../../../utils/Logger';
import type { AnimationClipRef, AnimationData } from '../AnimationTypes';
import type { CharacterObject } from '../../character/CharacterTypes';
import {
  ANIM_VALUE_KIND,
  getAnimGraphRuntime,
  setAnimGraphRuntime,
  type AnimGraphRuntime,
} from './AnimGraphSeam';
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

/** The AnimState names of a layer's definition */
type StateName<L> = L extends { readonly states: readonly (infer S)[] }
  ? S extends { readonly name: infer N extends string }
    ? N
    : never
  : never;

/** A motion whose Phrase's `then` names one of its layer's AnimStates */
type CheckedMotion<N extends string> =
  | AnimClipMotionDef
  | { readonly phrase: Omit<AnimPhraseDef, 'then'> & { readonly then: N } };

/** A layer whose `entry`, rows, `onEnter`, `sync` and Phrases' `then` name only its AnimStates,
 * the graph's Vars, masks and sync groups */
type CheckedLayer<L, V extends string, M extends string, G extends string> = Omit<
  AnimLayerDef,
  'entry' | 'mask' | 'states' | 'transitions'
> & {
  readonly entry: StateName<L>;
  readonly mask?: M;
  readonly states: readonly (Omit<AnimStateDef, 'onEnter' | 'sync' | 'motion'> & {
    readonly motion: CheckedMotion<StateName<L>>;
    readonly onEnter?: Readonly<Partial<Record<V, number | boolean>>>;
    readonly sync?: G;
  })[];
  readonly transitions?: readonly (Omit<AnimTransitionDef, 'from' | 'to'> & {
    readonly from: StateName<L> | '*';
    readonly to: StateName<L>;
  })[];
};

/** Each layer checked (a mapped type over a type parameter keeps a tuple a tuple) */
type CheckedLayers<Ls, V extends string, M extends string, G extends string> = {
  readonly [K in keyof Ls]: CheckedLayer<Ls[K], V, M, G>;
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
    readonly layers: CheckedLayers<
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
 * const ual = (name: string) => ({ importId: 'ualHumanoid', name });
 * const unarmed = defineClipSet({
 *   clips: {
 *     idle: {
 *       variants: [
 *         { clip: ual('Idle_Loop'), weight: 3 },
 *         { clip: ual('Idle_LookAround_Loop') },
 *       ],
 *     },
 *     walk: {
 *       clip: ual('Walk_Fwd_Loop'),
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
   * ({@link setAnimationClipSet} swaps one). Their clips' sync markers and notifies are
   * registered at their first use. */
  clipSets?: Readonly<Record<string, ClipSetDef>>;
  /** The instance's name for the seeded stream its clip variants are drawn from (`anim:<id>`):
   * default the character's id, else the import's id. */
  id?: string;
  /** The rig's bone name per role, for the Bone masks' roles (a `*.rig.json`'s `roles`). */
  roles?: BoneRoleMap;
  /** A character whose controller's state fills the graph's Facts each frame, those it declares
   * under the character source's names (with their types): `speed` and `speedRatio`,
   * `moveAngle`, `intentAngle` and `intentAmount`, `yawRate`, `isGrounded`, `isRunning`,
   * `isCrouching`, `crouchBlend`, `groundSlope`, `locomotionState` (an `ENUM` of its names),
   * `locomotionStateTime`, the triggers `takeOff` and `land`, and `landSpeed`. */
  character?: CharacterObject;
  /** The instance's world (default: the default world). */
  world?: ECSWorld;
};

/** Each instance's latest `setAnimationGraphAsync` or `clearAnimationGraph`: an older call
 * resolving after it is dropped */
const latestCalls = new WeakMap<AnimationData, object>();

/** The runtime chunk's load, started by the first call: every call waits on it (resolved, a
 * microtask), so a later call for an instance wins whether the chunk had loaded or not */
let runtimeLoad: Promise<AnimGraphRuntime> | null = null;

const loadAnimGraphRuntimeAsync = () =>
  (runtimeLoad ??= import('./AnimGraphRuntime').then(({ animGraphRuntime }) => {
    setAnimGraphRuntime(animGraphRuntime);
    return animGraphRuntime;
  }));

/**
 * Drives an animated instance (`spawnImportedAsset`'s `animationEntityId`) by an animation graph:
 * from the next frame its pose is the graph's, chosen and blended from its Facts each frame, and
 * the clip player's calls on it are refused until {@link clearAnimationGraph}. Its clips stop.
 * The graph is checked whole first; the graph's code loads with the first call.
 * @returns whether the graph drives the instance: false (warned) for an entity that isn't an
 * animated instance, a prop with kinematic bodies (animated at the physics steps), a graph with
 * problems (each listed), a clip slot without a clip or a clip not found, and false (quietly)
 * when a later call for the instance came first or the entity was deleted meanwhile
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
export const setAnimationGraphAsync = async (
  entityId: number,
  graph: AnimGraphDef,
  opts: SetAnimationGraphOptions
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
  const runtime = await loadAnimGraphRuntimeAsync();
  if (latestCalls.get(data) !== call) return false;
  if (world.getComponent(entityId, ComponentType.ANIMATION) !== data) return false;
  const problem = runtime.attach(data, graph, opts);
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
 * stance's or a weapon's clips over the base set. Each AnimState goes on at its phase in its new
 * clips. The clips must be loaded (their imports).
 * @returns false (warned, nothing changed) for an entity without a graph, a clip not found, a
 * slot the change would leave empty, or a name with no set to take off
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
  set: ClipSetDef | null,
  opts: SetAnimationClipSetOptions = {}
): boolean => {
  const data = (opts.world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION);
  const runtime = getAnimGraphRuntime();
  if (!data?.graph || !runtime) {
    lwarn(`setAnimationClipSet: no animation graph drives the entity ${entityId}.`);
    return false;
  }
  const problem = runtime.setClipSet(data, name, set, opts.blend ?? 0);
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

/**
 * The current AnimState of a layer of the graph driving an instance: the one it's in or fading
 * into.
 * @returns its name, or undefined for an entity without a graph or a layer the graph lacks
 */
export const getAnimState = (
  entityId: number,
  layer: string,
  world?: ECSWorld
): string | undefined => {
  const instance = (world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION)?.graph;
  const layerInstance = instance?.layers.find((candidate) => candidate.layer.name === layer);
  if (!layerInstance || layerInstance.activeCount === 0) return undefined;
  const top = layerInstance.activeStates[layerInstance.activeCount - 1];
  return layerInstance.layer.states[top].name;
};
