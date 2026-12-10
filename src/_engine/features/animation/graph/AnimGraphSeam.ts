// The animation graph's runtime seam (p384 Phase 2, G10): an instance's graph state, and the
// runtime (`AnimGraphRuntime.ts`, a lazy chunk `setAnimationGraphAsync` loads) the frame's
// evaluator reaches through `getAnimGraphRuntime`, as the instance spawn's chunk is reached through
// `setAnimationRuntime`. Types and a setter: a scene without a graph loads none of the runtime.
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import type { AnimationClipRef, AnimationData, ClipPlayback } from '../AnimationTypes';
import type { CompiledAnimGraph, CompiledAnimLayer } from './AnimGraphCompile';
import type { CharacterObject } from '../../character/CharacterTypes';
import type { AnimGraphDef, BoneRoleMap } from './AnimGraphTypes';
import type { CharacterFactSource } from './CharacterFacts';

/**
 * What a value slot holds.
 * @internal
 */
export const ANIM_VALUE_KIND = {
  NUMBER: 0,
  BOOL: 1,
  ENUM: 2,
  TRIGGER: 3,
  TIMER: 4,
  BUILTIN: 5,
} as const;

/**
 * How many AnimStates a layer keeps active at once (the current one and those fading out): a
 * transition past it drops the oldest, its weight given to the next.
 * @internal
 */
export const ACTIVE_STATES = 4;

/**
 * `AnimLayerInstance.values`' slots: the seconds the layer has been in its current AnimState and
 * the current one's fade rate (weight a second, 0 when it's in at 1).
 * @internal
 */
export const LAYER_VALUE = { TIME_IN_STATE: 0, FADE_RATE: 1 } as const;

/**
 * A Body layer of an instance's graph: its machine's state and its pose.
 * @internal
 */
export type AnimLayerInstance = {
  readonly layer: CompiledAnimLayer;
  /** Its Bone mask's weight per bone, null for every bone at 1. */
  readonly mask: Float32Array | null;
  /** An additive layer's reference pose (the rig's rest pose or a clip's), null otherwise. */
  readonly reference: Float32Array | null;
  /** Its resolved pose: the instance's own `pose` for the base layer. */
  readonly pose: Float32Array;
  /** The active AnimStates, oldest first, the last the current: each one's index, weight and
   * phase (normalized: 1 a clip's length, counting on past 1 while it loops). */
  readonly activeStates: Int16Array;
  readonly activeWeights: Float64Array;
  readonly activePhases: Float64Array;
  activeCount: number;
  /** {@link LAYER_VALUE}'s slots. */
  readonly values: Float64Array;
  /** Per AnimState, a playback per clip it plays (a blend space's in its points' order). */
  readonly playbacks: readonly (readonly ClipPlayback[])[];
  /** Per AnimState, each clip's weight in it (a blend space's, else 1). */
  readonly pointWeights: readonly Float32Array[];
  /** The Transition table row that fired last (its index in the table), -1 for none yet. */
  lastRow: number;
};

/**
 * An instance's graph (`AnimationData.graph`): the compiled graph, its values and its layers.
 * @internal
 */
export type AnimGraphInstance = {
  readonly graph: CompiledAnimGraph;
  /** The Facts, Vars and built-ins, by the graph's value slots. */
  readonly values: Float64Array;
  /** The conditions' stack. */
  readonly stack: Float64Array;
  readonly layers: readonly AnimLayerInstance[];
  /** The morph target weights of the layers above the base (not used: the base's are the
   * instance's). */
  readonly morphScratch: Float32Array;
  /** The character whose state fills its Facts, null for none. */
  readonly character: CharacterFactSource | null;
  /** Whether its clips play in place (an instance with skins). */
  readonly inPlace: boolean;
  /** Start from the current values at the next evaluation: every layer in its entry AnimState,
   * its rows run without fades (a new graph, or one shown again after it was hidden). */
  needsSettle: boolean;
};

/**
 * What an instance's graph is made with.
 * @internal
 */
export type AnimGraphAttachOptions = {
  /** Each clip slot's clip. */
  clips: Readonly<Record<string, AnimationClipRef>>;
  /** The rig's bone per role, for the Bone masks' roles. */
  roles?: BoneRoleMap;
  /** The character whose controller's state fills the Facts named as its source's. */
  character?: CharacterObject;
};

/**
 * The graph runtime's lazy chunk, as the frame's evaluator and the graph's calls see it.
 * @internal
 */
export type AnimGraphRuntime = {
  /** Compiles a graph, binds it to the instance and makes its state (`data.graph`), the clip
   * player's clips cleared: null, or why it couldn't. */
  attach: (data: AnimationData, graph: AnimGraphDef, opts: AnimGraphAttachOptions) => string | null;
  /** Runs an instance's graph for the frame (`stepDelta`'s advance) into its pose and morph
   * target weights: false when it's hidden (skipped, nothing posed). */
  evaluate: (
    world: ECSWorld,
    data: AnimationData,
    entityId: number,
    isListening: boolean,
    isNotifying: boolean
  ) => boolean;
};

let runtime: AnimGraphRuntime | null = null;

/**
 * Sets the graph runtime (its chunk, once loaded).
 * @internal
 */
export const setAnimGraphRuntime = (next: AnimGraphRuntime) => {
  runtime = next;
};

/**
 * The graph runtime, null until a graph was first set (no instance has one before).
 * @internal
 */
export const getAnimGraphRuntime = () => runtime;
