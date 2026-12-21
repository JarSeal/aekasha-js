// A graph's pose modifiers compiled (p385 L12): each `AnimModifierDef` checked and turned into
// numbers and value slots, by `compileAnimGraph` (its problems the graph's, with their paths).
// They run in `PoseModifiers.ts`. Imports the seam's constants only.
import { ANIM_MODIFIER } from './AnimGraphSeam';
import type { AnimGraphPath } from './AnimGraphCompile';
import type { AnimGraphDef, AnimModifierDef, AnimModifierType, BoneRole } from './AnimGraphTypes';

/** The legs' roles from the hips: a `STRIDE_WARP`'s and a `FOOT_LOCK`'s */
const LEG_ROLES = [
  'HIPS',
  'LEFT_UPPER_LEG',
  'LEFT_LOWER_LEG',
  'LEFT_FOOT',
  'RIGHT_UPPER_LEG',
  'RIGHT_LOWER_LEG',
  'RIGHT_FOOT',
] as const;

/**
 * The bone roles each pose modifier reads, in the order its instance's `bones` holds them: the
 * required ones (a rig without one refuses the graph), then the optional ones (-1 without).
 * @internal
 */
export const ANIM_MODIFIER_ROLES = {
  STRIDE_WARP: { required: LEG_ROLES, optional: [] },
  ORIENTATION_WARP: { required: ['HIPS', 'SPINE_1'], optional: ['SPINE_2', 'SPINE_3'] },
  FOOT_LOCK: { required: LEG_ROLES, optional: [] },
  FOOT_IK: { required: LEG_ROLES, optional: ['LEFT_TOES', 'RIGHT_TOES'] },
  AIM_YAW: { required: ['SPINE_1'], optional: ['SPINE_2', 'SPINE_3'] },
} as const satisfies Record<
  AnimModifierType,
  { required: readonly BoneRole[]; optional: readonly BoneRole[] }
>;

/**
 * A pose modifier, compiled.
 * @internal
 */
export type CompiledAnimModifier = {
  /** {@link ANIM_MODIFIER}'s type. */
  readonly type: number;
  /** Its type's name (the roles' table, the debug views). */
  readonly typeName: AnimModifierType;
  /** Its weight, or the value slot it reads (-1: the number). */
  readonly weight: number;
  readonly weightSlot: number;
  /** The layer it reads. */
  readonly layer: number;
  /** A `STRIDE_WARP`'s stride ratio range (1, 1 for another type). */
  readonly strideMin: number;
  readonly strideMax: number;
  /** An `ORIENTATION_WARP`'s move: its left and forward value slots (-1 for another type). */
  readonly leftSlot: number;
  readonly forwardSlot: number;
  /** An `AIM_YAW`'s aim: its value slot (-1 for another type). */
  readonly yawSlot: number;
  /** An `ORIENTATION_WARP`'s or an `AIM_YAW`'s largest turn, radians (0 for another type). */
  readonly maxAngle: number;
  /** A `FOOT_LOCK`'s farthest the pose's foot may get from its lock (metres) and its release's
   * blend (seconds); 0 for another type. */
  readonly maxDistance: number;
  readonly blendTime: number;
  /** A `FOOT_IK`'s most drop (metres) and its ease's half-life (seconds); 0 for another type. */
  readonly maxDrop: number;
  readonly dropHalfLife: number;
};

/** A `STRIDE_WARP`'s default stride ratio range */
const DEFAULT_STRIDE_CLAMP = [0.5, 1.5] as const;
/** An `ORIENTATION_WARP`'s default largest turn, degrees */
const DEFAULT_MAX_ANGLE = 45;
/** An `AIM_YAW`'s default largest turn, degrees: past a quarter turn a body turns to its aim */
const DEFAULT_AIM_MAX_ANGLE = 90;
/** A `FOOT_LOCK`'s defaults: its farthest stretch, metres (past 0.15 a held humanoid leg drags the
 * pelvis down toward its cap), and its release's blend, seconds */
const DEFAULT_MAX_DISTANCE = 0.15;
const DEFAULT_BLEND_TIME = 0.15;
/** A `FOOT_IK`'s defaults: its most drop, metres, and its ease's half-life, seconds */
const DEFAULT_MAX_DROP = 0.25;
const DEFAULT_DROP_HALF_LIFE = 0.08;

/**
 * A graph's pose modifiers compiled, and each layer's `STRIDE_WARP` (its index in `modifiers`, by
 * the layer's), its problems told to `problem`.
 * @internal
 * @param numericSlot a value's slot: a numeric Fact's or Var's (a bool's too with `allowBool`), or
 * an expression's own, else -1 and a problem
 */
export const compileAnimModifiers = (
  def: AnimGraphDef,
  numericSlot: (path: AnimGraphPath, name: string, allowBool: boolean) => number,
  problem: (path: AnimGraphPath, message: string) => void
) => {
  const layerIndex = new Map(def.layers.map((layer, l) => [layer.name, l] as const));
  const strideWarps = new Map<number, number>();
  const compileModifier = (modifier: AnimModifierDef, m: number): CompiledAnimModifier => {
    const path = ['modifiers', m];
    const typeName = modifier.type;
    const type = Object.prototype.hasOwnProperty.call(ANIM_MODIFIER, typeName)
      ? ANIM_MODIFIER[typeName]
      : -1;
    if (type < 0) problem([...path, 'type'], `unknown pose modifier '${typeName}'`);
    const weight = modifier.weight ?? 1;
    if (typeof weight === 'number' && !(weight >= 0 && weight <= 1)) {
      problem([...path, 'weight'], 'a weight is 0-1');
    }
    const weightSlot =
      typeof weight === 'string' ? numericSlot([...path, 'weight'], weight, true) : -1;
    const layer = modifier.layer === undefined ? 0 : layerIndex.get(modifier.layer) ?? -1;
    if (layer < 0) problem([...path, 'layer'], `no layer '${modifier.layer}'`);
    let strideMin = 1;
    let strideMax = 1;
    let leftSlot = -1;
    let forwardSlot = -1;
    let yawSlot = -1;
    let maxAngle = 0;
    let maxDistance = 0;
    let blendTime = 0;
    let maxDrop = 0;
    let dropHalfLife = 0;
    if (modifier.type === 'STRIDE_WARP') {
      [strideMin, strideMax] = modifier.clamp ?? DEFAULT_STRIDE_CLAMP;
      if (!(strideMin > 0 && strideMin <= 1 && strideMax >= 1)) {
        problem([...path, 'clamp'], 'a stride clamp is [min, max], 0 < min ≤ 1 ≤ max');
      }
      if (layer >= 0 && strideWarps.has(layer)) {
        problem(path, `the layer '${def.layers[layer].name}' has a STRIDE_WARP already`);
      } else if (layer >= 0) strideWarps.set(layer, m);
    } else if (modifier.type === 'ORIENTATION_WARP') {
      const { direction } = modifier;
      leftSlot = numericSlot([...path, 'direction', 'left'], direction.left, false);
      forwardSlot = numericSlot([...path, 'direction', 'forward'], direction.forward, false);
      const degrees = modifier.maxAngle ?? DEFAULT_MAX_ANGLE;
      if (!(degrees > 0 && degrees <= 180)) problem([...path, 'maxAngle'], 'an angle is 0-180°');
      maxAngle = (degrees * Math.PI) / 180;
    } else if (modifier.type === 'AIM_YAW') {
      yawSlot = numericSlot([...path, 'yaw'], modifier.yaw, false);
      const degrees = modifier.maxAngle ?? DEFAULT_AIM_MAX_ANGLE;
      if (!(degrees > 0 && degrees <= 180)) problem([...path, 'maxAngle'], 'an angle is 0-180°');
      maxAngle = (degrees * Math.PI) / 180;
    } else if (modifier.type === 'FOOT_LOCK') {
      maxDistance = modifier.maxDistance ?? DEFAULT_MAX_DISTANCE;
      if (!(maxDistance > 0)) problem([...path, 'maxDistance'], 'a distance is over 0');
      blendTime = modifier.blendTime ?? DEFAULT_BLEND_TIME;
      if (!(blendTime >= 0)) problem([...path, 'blendTime'], 'a time is 0 or more');
    } else if (modifier.type === 'FOOT_IK') {
      maxDrop = modifier.maxDrop ?? DEFAULT_MAX_DROP;
      if (!(maxDrop >= 0)) problem([...path, 'maxDrop'], 'a distance is 0 or more');
      dropHalfLife = modifier.dropHalfLife ?? DEFAULT_DROP_HALF_LIFE;
      if (!(dropHalfLife > 0)) problem([...path, 'dropHalfLife'], 'a time is over 0');
    }
    return {
      type,
      typeName,
      weight: typeof weight === 'number' ? weight : 1,
      weightSlot,
      layer,
      strideMin,
      strideMax,
      leftSlot,
      forwardSlot,
      yawSlot,
      maxAngle,
      maxDistance,
      blendTime,
      maxDrop,
      dropHalfLife,
    };
  };
  return { modifiers: (def.modifiers ?? []).map(compileModifier), strideWarps };
};
