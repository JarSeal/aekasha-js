// A `SPRING_CHAIN`'s own keys compiled (p405 Phase 1), for `PoseModifierCompile.ts`'
// `compileAnimModifiers`: its stiffness, damping, gravity, wind (numbers or value slots), radius,
// rate and colliders, each problem told with its path. Its `from`, `to` and `tip` are the shared
// keys' there (`CHAIN_IK`'s). Imports types only.
import type { AnimGraphPath } from './AnimGraphCompile';
import type { AnimSpringChainDef } from './AnimGraphTypes';

/**
 * A `SPRING_CHAIN`'s collider compiled: its bones as the definition names them (each a role or a
 * bone's name; `end` null for a sphere), its radius (metres in the world) and its offset from
 * `bone`'s origin (in its frame, the rig's units).
 * @internal
 */
export type CompiledSpringCollider = {
  readonly bone: string;
  readonly end: string | null;
  readonly radius: number;
  readonly offset: readonly [number, number, number];
};

/**
 * A `SPRING_CHAIN` compiled (its definition's keys, defaults filled): its stiffness and damping as
 * given (shares of a 1/60 s step), its gravity's scale, the wind (a constant per axis, and the
 * value slot read over it each frame, -1 none), the chain's radius (metres), its step (seconds:
 * 1 / its rate) and its colliders.
 * @internal
 */
export type CompiledSpringChain = {
  readonly stiffness: number;
  readonly damping: number;
  readonly gravity: number;
  readonly wind: readonly [number, number, number];
  readonly windSlots: readonly [number, number, number];
  readonly radius: number;
  readonly step: number;
  readonly colliders: readonly CompiledSpringCollider[];
};

/**
 * A spring chain's defaults: a tenth of the clip's shape and of the velocity a 1/60 s step, the
 * app's gravity, no thickness, 60 steps a second.
 * @internal
 */
export const SPRING_CHAIN_DEFAULTS = {
  stiffness: 0.1,
  damping: 0.1,
  gravity: 1,
  radius: 0,
  rate: 60,
} as const;

/** The rate's range, steps a second */
const MIN_RATE = 10;
const MAX_RATE = 240;
const NO_OFFSET = [0, 0, 0] as const;
const AXES = ['x', 'y', 'z'] as const;

/** A collider's keys checked: their problems told to `problem` */
const compileCollider = (
  collider: NonNullable<AnimSpringChainDef['colliders']>[number],
  path: AnimGraphPath,
  problem: (path: AnimGraphPath, message: string) => void
): CompiledSpringCollider => {
  if (typeof collider.bone !== 'string' || !collider.bone) {
    problem([...path, 'bone'], 'a bone is a role or a bone name');
  }
  const end = collider.end ?? null;
  if (end !== null && (typeof end !== 'string' || !end)) {
    problem([...path, 'end'], 'a bone is a role or a bone name');
  } else if (end !== null && end === collider.bone) {
    problem([...path, 'end'], "a capsule's ends are two bones");
  }
  if (!(collider.radius > 0)) problem([...path, 'radius'], 'a radius is over 0');
  const offset = collider.offset ?? NO_OFFSET;
  if (!(offset.length === 3 && offset.every(Number.isFinite))) {
    problem([...path, 'offset'], 'an offset is 3 numbers');
  }
  const [x, y, z] = offset;
  return { bone: collider.bone, end, radius: collider.radius, offset: [x, y, z] };
};

/**
 * A `SPRING_CHAIN`'s keys but its bones and tip, compiled, its problems told to `problem`.
 * @internal
 * @param numericValue a value's slot: a numeric Fact's or Var's, or an expression's own, else -1
 * and a problem
 */
export const compileSpringChain = (
  modifier: AnimSpringChainDef,
  numericValue: (path: AnimGraphPath, name: string, allowBool: boolean) => number,
  path: AnimGraphPath,
  problem: (path: AnimGraphPath, message: string) => void
): CompiledSpringChain => {
  const share = (key: 'stiffness' | 'damping') => {
    const value = modifier[key] ?? SPRING_CHAIN_DEFAULTS[key];
    if (!(value >= 0 && value <= 1)) problem([...path, key], 'a share is 0-1');
    return value;
  };
  const stiffness = share('stiffness');
  const damping = share('damping');
  const gravity = modifier.gravity ?? SPRING_CHAIN_DEFAULTS.gravity;
  if (!Number.isFinite(gravity)) problem([...path, 'gravity'], 'a scale is a number');
  const wind: [number, number, number] = [0, 0, 0];
  const windSlots: [number, number, number] = [-1, -1, -1];
  AXES.forEach((axis, i) => {
    const value = modifier.wind?.[axis];
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) problem([...path, 'wind', axis], 'a push is a number');
      else wind[i] = value;
    } else if (value !== undefined) {
      windSlots[i] = numericValue([...path, 'wind', axis], value, false);
    }
  });
  const radius = modifier.radius ?? SPRING_CHAIN_DEFAULTS.radius;
  if (!(radius >= 0)) problem([...path, 'radius'], 'a radius is 0 or more');
  const rate = modifier.rate ?? SPRING_CHAIN_DEFAULTS.rate;
  if (!(rate >= MIN_RATE && rate <= MAX_RATE)) {
    problem([...path, 'rate'], `a rate is ${MIN_RATE}-${MAX_RATE} steps a second`);
  }
  const colliders = (modifier.colliders ?? []).map((collider, c) =>
    compileCollider(collider, [...path, 'colliders', c], problem)
  );
  return {
    stiffness,
    damping,
    gravity,
    wind,
    windSlots,
    radius,
    step: rate > 0 ? 1 / rate : 1 / SPRING_CHAIN_DEFAULTS.rate,
    colliders,
  };
};
