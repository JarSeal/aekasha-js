// A jiggle's spring settings compiled (p405 Phase 2): a `JIGGLE` modifier's own keys for
// `PoseModifierCompile.ts`' `compileAnimModifiers` (its bone and tip are the shared keys there), and
// `attachToBone`'s `jiggle` (its problems warned). Its stiffness, damping, largest offset and turn
// and its rate, each problem told with its path. Imports types only.
import type { AnimGraphPath } from './AnimGraphCompile';
import type { AnimJiggleDef } from './AnimGraphTypes';

/**
 * A jiggle's spring settings as given (a `JIGGLE`'s keys, an attachment's `jiggle`'s).
 * @internal
 */
export type JiggleSettingsDef = Pick<
  AnimJiggleDef,
  'stiffness' | 'damping' | 'maxOffset' | 'maxAngle' | 'rate'
>;

/**
 * A jiggle's spring compiled (its settings, defaults filled): its stiffness and damping as given
 * (shares of a 1/60 s step), its largest offset (metres in the world), its largest turn (radians)
 * and its step (seconds: 1 / its rate).
 * @internal
 */
export type CompiledJiggle = {
  readonly stiffness: number;
  readonly damping: number;
  readonly maxOffset: number;
  readonly maxAngle: number;
  readonly step: number;
};

// p405 Phase 2 section 2: measured on the test chain (Jiggle.test.ts)
/**
 * A jiggle's defaults: a swing of about 3 Hz gone in under a second (a tenth of its distance from
 * the pose as an acceleration a 1/60 s step², a tenth of its velocity lost), the origin on the pose,
 * at most 45° from it, 60 steps a second.
 * @internal
 */
export const JIGGLE_DEFAULTS = {
  stiffness: 0.1,
  damping: 0.1,
  maxOffset: 0,
  maxAngle: 45,
  rate: 60,
} as const;

/** The rate's range, steps a second (a `SPRING_CHAIN`'s) */
const MIN_RATE = 10;
const MAX_RATE = 240;

/**
 * A jiggle's spring settings compiled, its problems told to `problem`.
 * @internal
 */
export const compileJiggle = (
  settings: JiggleSettingsDef,
  path: AnimGraphPath,
  problem: (path: AnimGraphPath, message: string) => void
): CompiledJiggle => {
  const share = (key: 'stiffness' | 'damping') => {
    const value = settings[key] ?? JIGGLE_DEFAULTS[key];
    if (!(value >= 0 && value <= 1)) problem([...path, key], 'a share is 0-1');
    return value;
  };
  const stiffness = share('stiffness');
  const damping = share('damping');
  const maxOffset = settings.maxOffset ?? JIGGLE_DEFAULTS.maxOffset;
  if (!(maxOffset >= 0)) problem([...path, 'maxOffset'], 'a distance is 0 or more');
  const degrees = settings.maxAngle ?? JIGGLE_DEFAULTS.maxAngle;
  if (!(degrees > 0 && degrees <= 180))
    problem([...path, 'maxAngle'], 'an angle is over 0 to 180°');
  const rate = settings.rate ?? JIGGLE_DEFAULTS.rate;
  if (!(rate >= MIN_RATE && rate <= MAX_RATE)) {
    problem([...path, 'rate'], `a rate is ${MIN_RATE}-${MAX_RATE} steps a second`);
  }
  return {
    stiffness,
    damping,
    maxOffset,
    maxAngle: (degrees * Math.PI) / 180,
    step: rate > 0 ? 1 / rate : 1 / JIGGLE_DEFAULTS.rate,
  };
};
