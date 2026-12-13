// A graph's pose modifiers compiled (p385 L12): each `AnimModifierDef` checked and turned into
// numbers and value slots, by `compileAnimGraph` (its problems the graph's, with their paths).
// They run in `PoseModifiers.ts`. Import-free.
import type { AnimGraphDef, AnimModifierDef, AnimModifierType, BoneRole } from './AnimGraphTypes';

/**
 * A pose modifier's type (`AnimModifierType`), as a compiled modifier holds it.
 * @internal
 */
export const ANIM_MODIFIER = { STRIDE_WARP: 0, ORIENTATION_WARP: 1 } as const;

/**
 * The bone roles each pose modifier reads, in the order its instance's `bones` holds them: the
 * required ones (a rig without one refuses the graph), then the optional ones (-1 without).
 * @internal
 */
export const ANIM_MODIFIER_ROLES = {
  STRIDE_WARP: {
    required: [
      'HIPS',
      'LEFT_UPPER_LEG',
      'LEFT_LOWER_LEG',
      'LEFT_FOOT',
      'RIGHT_UPPER_LEG',
      'RIGHT_LOWER_LEG',
      'RIGHT_FOOT',
    ],
    optional: [],
  },
  ORIENTATION_WARP: { required: ['HIPS', 'SPINE_1'], optional: ['SPINE_2', 'SPINE_3'] },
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
  /** An `ORIENTATION_WARP`'s largest turn, radians (0 for another type). */
  readonly maxAngle: number;
};

/** A `STRIDE_WARP`'s default stride ratio range */
const DEFAULT_STRIDE_CLAMP = [0.5, 1.5] as const;
/** An `ORIENTATION_WARP`'s default largest turn, degrees */
const DEFAULT_MAX_ANGLE = 45;

/**
 * A graph's pose modifiers compiled, and each layer's `STRIDE_WARP` (its index in `modifiers`, by
 * the layer's), its problems told to `problem`.
 * @internal
 * @param numericSlot a value's slot: a numeric Fact's or Var's (a bool's too with `allowBool`), or
 * an expression's own, else -1 and a problem
 */
export const compileAnimModifiers = (
  def: AnimGraphDef,
  numericSlot: (path: string, name: string, allowBool: boolean) => number,
  problem: (path: string, message: string) => void
) => {
  const layerIndex = new Map(def.layers.map((layer, l) => [layer.name, l] as const));
  const strideWarps = new Map<number, number>();
  const compileModifier = (modifier: AnimModifierDef, m: number): CompiledAnimModifier => {
    const path = `modifiers[${m}]`;
    const typeName = modifier.type;
    const type = Object.prototype.hasOwnProperty.call(ANIM_MODIFIER, typeName)
      ? ANIM_MODIFIER[typeName]
      : -1;
    if (type < 0) problem(`${path}.type`, `unknown pose modifier '${typeName}'`);
    const weight = modifier.weight ?? 1;
    if (typeof weight === 'number' && !(weight >= 0 && weight <= 1)) {
      problem(`${path}.weight`, 'a weight is 0-1');
    }
    const weightSlot =
      typeof weight === 'string' ? numericSlot(`${path}.weight`, weight, true) : -1;
    const layer = modifier.layer === undefined ? 0 : layerIndex.get(modifier.layer) ?? -1;
    if (layer < 0) problem(`${path}.layer`, `no layer '${modifier.layer}'`);
    let strideMin = 1;
    let strideMax = 1;
    let leftSlot = -1;
    let forwardSlot = -1;
    let maxAngle = 0;
    if (modifier.type === 'STRIDE_WARP') {
      [strideMin, strideMax] = modifier.clamp ?? DEFAULT_STRIDE_CLAMP;
      if (!(strideMin > 0 && strideMin <= 1 && strideMax >= 1)) {
        problem(`${path}.clamp`, 'a stride clamp is [min, max], 0 < min ≤ 1 ≤ max');
      }
      if (layer >= 0 && strideWarps.has(layer)) {
        problem(path, `the layer '${def.layers[layer].name}' has a STRIDE_WARP already`);
      } else if (layer >= 0) strideWarps.set(layer, m);
    } else if (modifier.type === 'ORIENTATION_WARP') {
      const { direction } = modifier;
      leftSlot = numericSlot(`${path}.direction.left`, direction.left, false);
      forwardSlot = numericSlot(`${path}.direction.forward`, direction.forward, false);
      const degrees = modifier.maxAngle ?? DEFAULT_MAX_ANGLE;
      if (!(degrees > 0 && degrees <= 180)) problem(`${path}.maxAngle`, 'an angle is 0-180°');
      maxAngle = (degrees * Math.PI) / 180;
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
      maxAngle,
    };
  };
  return { modifiers: (def.modifiers ?? []).map(compileModifier), strideWarps };
};
