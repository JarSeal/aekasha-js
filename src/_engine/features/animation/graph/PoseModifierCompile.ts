// A graph's pose modifiers compiled (p385 L12): each `AnimModifierDef` checked and turned into
// numbers and value slots, by `compileAnimGraph` (its problems the graph's, with their paths), and
// the graph's IK targets (p401 D3). They run in `PoseModifiers.ts`. Imports the seam's constants
// only. Past 800 lines (p405): the compiled type's documented fields and one branch per type; a type
// with many keys of its own compiles them in its own module (`HandIkCompile.ts`,
// `SpringChainCompile.ts`, `JiggleCompile.ts`).
import { ANIM_MODIFIER } from './AnimGraphSeam';
import type { AnimGraphPath } from './AnimGraphCompile';
import { compileHandIk, type CompiledHandWall } from './HandIkCompile';
import { compileJiggle, type CompiledJiggle } from './JiggleCompile';
import { compileSpringChain, type CompiledSpringChain } from './SpringChainCompile';
import type {
  AnimAimIkDef,
  AnimChainIkDef,
  AnimFootIkDef,
  AnimGraphDef,
  AnimHandIkDef,
  AnimJiggleDef,
  AnimLimbClampDef,
  AnimLookAtDef,
  AnimModifierDef,
  AnimModifierType,
  AnimSpringChainDef,
  AnimTwoBoneIkDef,
  BoneRole,
} from './AnimGraphTypes';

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

// p402 Phase 3
/** A `LIMB_CLAMP`'s roles, all optional: the neck and head, then each limb's three bones (the
 * hands', then the feet's), then the toes (`LIMB_BONE`'s indices) */
const LIMB_CLAMP_ROLES = [
  'NECK',
  'HEAD',
  'LEFT_UPPER_ARM',
  'LEFT_LOWER_ARM',
  'LEFT_HAND',
  'RIGHT_UPPER_ARM',
  'RIGHT_LOWER_ARM',
  'RIGHT_HAND',
  'LEFT_UPPER_LEG',
  'LEFT_LOWER_LEG',
  'LEFT_FOOT',
  'RIGHT_UPPER_LEG',
  'RIGHT_LOWER_LEG',
  'RIGHT_FOOT',
  'LEFT_TOES',
  'RIGHT_TOES',
] as const;

// p403 Phase 1
/** A `LOOK_AT`'s roles: the head, then the spine, the neck and the eyes when mapped (`LOOK_BONE`'s
 * indices) */
const LOOK_AT_OPTIONAL = [
  'SPINE_1',
  'SPINE_2',
  'SPINE_3',
  'NECK',
  'LEFT_EYE',
  'RIGHT_EYE',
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
  // p401: their bones are the definition's (`CompiledAnimModifier.boneNames`), roles or names
  TWO_BONE_IK: { required: [], optional: [] },
  CHAIN_IK: { required: [], optional: [] },
  LIMB_CLAMP: { required: [], optional: LIMB_CLAMP_ROLES },
  LOOK_AT: { required: ['HEAD'], optional: LOOK_AT_OPTIONAL },
  // p403 Phase 2: the spine `AIM_YAW` turns
  AIM_IK: { required: ['SPINE_1'], optional: ['SPINE_2', 'SPINE_3'] },
  // p404: its side's arm, as `boneNames` (`HAND_IK_ROLES`)
  HAND_IK: { required: [], optional: [] },
  // p405: its chain and its colliders' bones by role or name, as `boneNames`
  SPRING_CHAIN: { required: [], optional: [] },
  // p405 Phase 2: its bone by role or name, as `boneNames`
  JIGGLE: { required: [], optional: [] },
} as const satisfies Record<
  AnimModifierType,
  { required: readonly BoneRole[]; optional: readonly BoneRole[] }
>;

// p404 Phase 1
/**
 * A `HAND_IK`'s bones by its side: the upper arm, the forearm and the hand, its `boneNames`.
 * @internal
 */
export const HAND_IK_ROLES = {
  LEFT: ['LEFT_UPPER_ARM', 'LEFT_LOWER_ARM', 'LEFT_HAND'],
  RIGHT: ['RIGHT_UPPER_ARM', 'RIGHT_LOWER_ARM', 'RIGHT_HAND'],
} as const satisfies Record<AnimHandIkDef['side'], readonly BoneRole[]>;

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
  /** How fast its applied weight follows its value, a second (1 / `weightBlendTime`; Infinity: at
   * once). */
  readonly weightRate: number;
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
  /** An `ORIENTATION_WARP`'s, an `AIM_YAW`'s or a `LOOK_AT`'s largest turn, an `AIM_IK`'s largest
   * correction, radians (0 for another type). */
  readonly maxAngle: number;
  /** A `FOOT_LOCK`'s farthest the pose's foot may get from its lock (metres) and its release's
   * blend (seconds; a `LOOK_AT`'s weight's ease); 0 for another type. */
  readonly maxDistance: number;
  readonly blendTime: number;
  /** A `FOOT_IK`'s most drop (metres) and its ease's half-life (seconds); 0 for another type. */
  readonly maxDrop: number;
  readonly dropHalfLife: number;
  /** A `FOOT_IK`'s or a `LIMB_CLAMP`'s floor (`FOOT_FLOOR`), and with `CASTS` how far over and
   * under each point its rays go (metres; a `FOOT_IK`'s `castDown` -1: the leg's length) and a
   * `FOOT_IK`'s floor's ease's half-life (seconds); `RAY`, 0, 0 and 0 for another type. */
  readonly floor: number;
  readonly castUp: number;
  readonly castDown: number;
  readonly floorHalfLife: number;
  /** An IK modifier's bones as the definition names them, each a role (one of `BONE_ROLES`) or a
   * bone's name: a `TWO_BONE_IK`'s root, mid and end, a `CHAIN_IK`'s (a `SPRING_CHAIN`'s) from and
   * to, a `HAND_IK`'s side's arm (`HAND_IK_ROLES`), a `JIGGLE`'s bone; empty for another type. */
  readonly boneNames: readonly string[];
  /** An IK modifier's, a `LOOK_AT`'s or an `AIM_IK`'s target, an index into the graph's `targets`
   * (-1 for another type). */
  readonly target: number;
  /** An `AIM_IK`'s barrel, an index into the graph's `targets` (a `TRANSFORM` one; -1 for another
   * type). */
  readonly barrelTarget: number;
  /** A `TWO_BONE_IK`'s or a `HAND_IK`'s pole: `TWO_BONE_POLE`'s kind (`NONE`, `POINT`: a
   * target's position, `DIRECTION`), the target (an index, -1 without) and the direction in the
   * visual's frame. */
  readonly poleKind: number;
  readonly poleTarget: number;
  readonly poleDirection: readonly [number, number, number];
  /** A `TWO_BONE_IK`'s or a `HAND_IK`'s end turned to its target's rotation, and its soft reach
   * (0-1). */
  readonly matchRotation: boolean;
  readonly softReach: number;
  /** A `CHAIN_IK`'s solver (`IK_SOLVER`), its tip (a point in the end's frame, or a socket's name
   * the attach resolves: null for a point; a `HAND_IK`'s socket on the hand, null for none; a
   * `SPRING_CHAIN`'s and a `JIGGLE`'s too, `[0, 0, 0]` and null its default), its most iterations, its tolerance and
   * its largest step (radians, 0 any). */
  readonly solver: number;
  readonly tip: readonly [number, number, number];
  readonly tipSocket: string | null;
  readonly iterations: number;
  readonly tolerance: number;
  readonly maxStep: number;
  /** A `LIMB_CLAMP`'s ends (`LIMB`'s indices as bits, 1 << limb), each end's margin (metres, by
   * `LIMB`'s index) and the AnimStates of its layer it (a `HAND_IK` too) applies in (1 by the
   * compiled layer's AnimState index, a Phrase's every part; null: every one); 0, none and null for
   * another type. */
  readonly limbs: number;
  readonly margins: Float64Array;
  readonly stateMask: Uint8Array | null;
  /** A `LOOK_AT`'s shares of the turn: each spine bone's and the neck's (the head the rest; 0 for
   * another type), the layer whose applied weight keeps the chest (-1 none), what a target past its
   * `maxAngle` does (`LOOK_BEHIND`), its direction's fastest turn (radians a second) and whether its
   * eyes turn; its `target`, `maxAngle` and `blendTime` (its weight's ease) are the shared keys'. */
  readonly spineShare: number;
  readonly neckShare: number;
  readonly chestLayer: number;
  readonly behind: number;
  readonly turnRate: number;
  readonly hasEyes: boolean;
  /** A `HAND_IK`'s clip curves: an index into the graph's `ikCurves` (-1: none, or another type). */
  readonly curve: number;
  // p404 Phase 4
  /** A `HAND_IK`'s wall, its target found by its casts (null: a target's, or another type). */
  readonly wall: CompiledHandWall | null;
  // p405 Phase 1
  /** A `SPRING_CHAIN`'s own keys (null for another type); its bones and tip are `boneNames`,
   * `tip` and `tipSocket`. */
  readonly spring: CompiledSpringChain | null;
  // p405 Phase 2
  /** A `JIGGLE`'s spring (null for another type); its bone and tip are `boneNames`, `tip` and
   * `tipSocket`. */
  readonly jiggle: CompiledJiggle | null;
};

// p402 Phase 3
/**
 * A `LIMB_CLAMP`'s ends, as its compiled `limbs`' bits and `margins`' and its values' indices hold
 * them.
 * @internal
 */
export const LIMB = { HEAD: 0, LEFT_HAND: 1, RIGHT_HAND: 2, LEFT_FOOT: 3, RIGHT_FOOT: 4 } as const;

/**
 * How many ends a `LIMB_CLAMP` has.
 * @internal
 */
export const LIMB_COUNT = 5;

/**
 * A `LIMB_CLAMP`'s bones in its instance's `bones` (`ANIM_MODIFIER_ROLES.LIMB_CLAMP`'s order):
 * the neck and head; each limb's upper bone at `LIMB_UPPER + (limb - 1) * 3`, its lower and its end
 * after it (the hands', then the feet's); the feet's toes.
 * @internal
 */
export const LIMB_BONE = {
  NECK: 0,
  HEAD: 1,
  LIMB_UPPER: 2,
  LEFT_TOES: 14,
  RIGHT_TOES: 15,
} as const;

// p403 Phase 1
/**
 * A `LOOK_AT`'s bones in its instance's `bones` (`ANIM_MODIFIER_ROLES.LOOK_AT`'s order): the head,
 * the three spine bones from `SPINE_1`, the neck, the eyes.
 * @internal
 */
export const LOOK_BONE = { HEAD: 0, SPINE_1: 1, NECK: 4, LEFT_EYE: 5, RIGHT_EYE: 6 } as const;

/**
 * What a `LOOK_AT` does with a target past its `maxAngle`, as a compiled modifier holds it: let it
 * go (eased out) or hold the look at the edge toward it.
 * @internal
 */
export const LOOK_BEHIND = { RELEASE: 0, HOLD: 1 } as const;

/**
 * A `CHAIN_IK`'s solver, as a compiled modifier holds it.
 * @internal
 */
export const IK_SOLVER = { FABRIK: 0, CCD: 1 } as const;

/**
 * A `FOOT_IK`'s or a `LIMB_CLAMP`'s floor, as a compiled modifier holds it: the floor ray's plane,
 * or each foot's (each end's) casts.
 * @internal
 */
export const FOOT_FLOOR = { RAY: 0, CASTS: 1 } as const;

/**
 * A `TWO_BONE_IK`'s pole's kind, as a compiled modifier holds it (`PoseIK.ts`' `TWO_BONE_POLE`'s
 * values: the solve takes it as it is).
 * @internal
 */
export const IK_POLE = { NONE: 0, POINT: 1, DIRECTION: 2 } as const;

// p401 D3
/**
 * A graph's IK target, compiled: its name and whether it carries a rotation.
 * @internal
 */
export type CompiledAnimTarget = {
  readonly name: string;
  readonly isTransform: boolean;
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
// p402 Phase 0's verdict
/** A `FOOT_IK`'s casts' defaults: how far over each point its ray starts, metres, and its floor's
 * ease's half-life, seconds (a riser over a few frames) */
const DEFAULT_CAST_UP = 0.5;
const DEFAULT_FLOOR_HALF_LIFE = 0.05;
/** A `CHAIN_IK`'s defaults: its most iterations a frame and its tolerance (rig units) */
const DEFAULT_IK_ITERATIONS = 10;
const DEFAULT_IK_TOLERANCE = 0.001;
/** A `CHAIN_IK`'s most iterations */
const MAX_IK_ITERATIONS = 100;
const NO_DIRECTION = [0, 0, 0] as const;
// p402 Phase 3
/** A `LIMB_CLAMP`'s ends by role, in `LIMB`'s order */
const LIMB_ENDS = ['HEAD', 'LEFT_HAND', 'RIGHT_HAND', 'LEFT_FOOT', 'RIGHT_FOOT'] as const;
/** A `LIMB_CLAMP`'s default margins, metres: the head's from the skull's base (its bone's origin,
 * about the skull's half depth), the hands' from the wrist, the feet's over their rest heights */
const DEFAULT_HEAD_MARGIN = 0.1;
const DEFAULT_HAND_MARGIN = 0.04;
const DEFAULT_FOOT_MARGIN = 0;
/** A `LIMB_CLAMP`'s casts' default reach under each end, metres: an end farther over any floor
 * needs no clamp */
const DEFAULT_LIMB_CAST_DOWN = 1;
// p403 Phase 1
/** A `LOOK_AT`'s defaults: each spine bone's and the neck's share (the head the rest), its widest
 * turn (degrees: a person's head and eyes past a right angle), its weight's ease (seconds) and its
 * direction's fastest turn (degrees a second: a quick but not a snapped glance) */
const DEFAULT_SPINE_SHARE = 0.1;
const DEFAULT_NECK_SHARE = 0.25;
const DEFAULT_LOOK_MAX_ANGLE = 100;
const DEFAULT_LOOK_BLEND_TIME = 0.3;
const DEFAULT_TURN_RATE = 360;
// p403 Phase 2
/** An `AIM_IK`'s default largest correction, degrees: past it the coarse aim missed, and the
 * correction's turn of the spine would show */
const DEFAULT_MAX_CORRECTION = 10;
/** Another type's margins: none (never written) */
const NO_MARGINS = new Float64Array(0);

/** A graph's IK targets compiled, and their indices by name */
const compileTargets = (
  def: AnimGraphDef,
  problem: (path: AnimGraphPath, message: string) => void
) => {
  const targets = Object.entries(def.targets ?? {}).map(([name, target]): CompiledAnimTarget => {
    if (target.type !== 'POINT' && target.type !== 'TRANSFORM') {
      problem(['targets', name, 'type'], `unknown target type '${target.type as string}'`);
    }
    return { name, isTransform: target.type === 'TRANSFORM' };
  });
  return { targets, targetIndex: new Map(targets.map(({ name }, i) => [name, i] as const)) };
};

/** A `FOOT_IK`'s or a `LIMB_CLAMP`'s floor (`FOOT_FLOOR`) and with `CASTS` its rays' reach over
 * and under each point (`castDown` `defaultDown` when left out), its problems told to `problem`;
 * `RAY`, 0, 0 otherwise */
const compileFloor = (
  modifier: AnimFootIkDef | AnimLimbClampDef,
  defaultDown: number,
  path: AnimGraphPath,
  problem: (path: AnimGraphPath, message: string) => void
) => {
  const floorName = modifier.floor ?? 'RAY';
  if (floorName !== 'RAY' && floorName !== 'CASTS') {
    problem([...path, 'floor'], `unknown floor '${floorName as string}'`);
  }
  if (floorName !== 'CASTS') {
    return { floor: FOOT_FLOOR.RAY as number, castUp: 0, castDown: 0 };
  }
  const castUp = modifier.castUp ?? DEFAULT_CAST_UP;
  if (!(castUp > 0)) problem([...path, 'castUp'], 'a distance is over 0');
  const castDown = modifier.castDown ?? defaultDown;
  if (modifier.castDown !== undefined && !(castDown > 0)) {
    problem([...path, 'castDown'], 'a distance is over 0');
  }
  return { floor: FOOT_FLOOR.CASTS as number, castUp, castDown };
};

/** A layer's AnimStates' names by their compiled index: a Phrase's parts (a start per `start`, the
 * loop, a stop per `stop`, `listPhraseParts`' order, counted here to keep this module import-free)
 * each its name */
const listCompiledStateNames = (states: AnimGraphDef['layers'][number]['states']) =>
  states.flatMap(({ name, motion }) => {
    if (!('phrase' in motion)) return [name];
    const { start, stop } = motion.phrase;
    return Array.from<string>({ length: (start?.length ?? 0) + 1 + (stop?.length ?? 0) }).fill(
      name
    );
  });

// p402 Phase 3
/** A `LIMB_CLAMP`'s or a `HAND_IK`'s `states` as a mask by its compiled layer's AnimState index
 * (null: every one), its problems told to `problem` */
const compileStateMask = (
  def: AnimGraphDef,
  states: readonly string[] | undefined,
  layer: number,
  path: AnimGraphPath,
  problem: (path: AnimGraphPath, message: string) => void
) => {
  if (states === undefined || layer < 0) return null;
  // By the compiled layer's AnimState index, which the runtime's active AnimStates hold: a Phrase
  // is its parts there (p402 Phase 4 found a mask by the definition's index shifted past one),
  // each covered by the Phrase's name
  const names = listCompiledStateNames(def.layers[layer].states);
  const stateMask = new Uint8Array(names.length);
  if (!states.length) problem([...path, 'states'], 'an empty list applies nowhere');
  states.forEach((name, i) => {
    if (!names.includes(name)) {
      problem([...path, 'states', i], `no AnimState '${name}' in '${def.layers[layer].name}'`);
    }
    for (let k = 0; k < names.length; k++) if (names[k] === name) stateMask[k] = 1;
  });
  return stateMask;
};

// p402 Phase 3
/** A `LIMB_CLAMP`'s ends (`limbs`' bits), margins and states (by its compiled layer's index,
 * null for every one), its problems told to `problem` */
const compileLimbClamp = (
  def: AnimGraphDef,
  modifier: AnimLimbClampDef,
  layer: number,
  path: AnimGraphPath,
  problem: (path: AnimGraphPath, message: string) => void
) => {
  let limbs = 0;
  const bones = modifier.bones ?? LIMB_ENDS;
  if (!bones.length) problem([...path, 'bones'], 'an empty list clamps nothing');
  bones.forEach((bone, i) => {
    const limb = LIMB_ENDS.indexOf(bone);
    if (limb < 0) {
      problem([...path, 'bones', i], `'${bone as string}' isn't ${LIMB_ENDS.join(', ')}`);
    } else limbs |= 1 << limb;
  });
  const margin = modifier.margin;
  const isNumber = typeof margin === 'number';
  const head = isNumber ? margin : margin?.head ?? DEFAULT_HEAD_MARGIN;
  const hands = isNumber ? margin : margin?.hands ?? DEFAULT_HAND_MARGIN;
  const feet = isNumber ? margin : margin?.feet ?? DEFAULT_FOOT_MARGIN;
  if (isNumber && !(margin >= 0)) problem([...path, 'margin'], 'a margin is 0 or more');
  if (!isNumber) {
    (['head', 'hands', 'feet'] as const).forEach((key, i) => {
      const value = [head, hands, feet][i];
      if (!(value >= 0)) problem([...path, 'margin', key], 'a margin is 0 or more');
    });
  }
  const margins = Float64Array.of(head, hands, hands, feet, feet);
  return {
    limbs,
    margins,
    stateMask: compileStateMask(def, modifier.states, layer, path, problem),
  };
};

// p403 Phase 1
/** A `LOOK_AT`'s keys but its target, its problems told to `problem` */
const compileLookAt = (
  modifier: AnimLookAtDef,
  layerIndex: ReadonlyMap<string, number>,
  path: AnimGraphPath,
  problem: (path: AnimGraphPath, message: string) => void
) => {
  const spineShare = modifier.shares?.spine ?? DEFAULT_SPINE_SHARE;
  const neckShare = modifier.shares?.neck ?? DEFAULT_NECK_SHARE;
  if (!(spineShare >= 0 && spineShare <= 1))
    problem([...path, 'shares', 'spine'], 'a share is 0-1');
  if (!(neckShare >= 0 && neckShare <= 1)) problem([...path, 'shares', 'neck'], 'a share is 0-1');
  if (spineShare * 3 + neckShare > 1 + 1e-9) {
    problem(
      [...path, 'shares'],
      'three spine bones and the neck take at most 1 (the head the rest)'
    );
  }
  const chestLayer =
    modifier.keepChest === undefined ? -1 : layerIndex.get(modifier.keepChest) ?? -1;
  if (modifier.keepChest !== undefined && chestLayer < 0) {
    problem([...path, 'keepChest'], `no layer '${modifier.keepChest}'`);
  }
  const degrees = modifier.maxAngle ?? DEFAULT_LOOK_MAX_ANGLE;
  if (!(degrees > 0 && degrees <= 180)) problem([...path, 'maxAngle'], 'an angle is 0-180°');
  const behindName = modifier.behind ?? 'RELEASE';
  if (behindName !== 'RELEASE' && behindName !== 'HOLD') {
    problem([...path, 'behind'], `unknown behind '${behindName as string}'`);
  }
  const blendTime = modifier.blendTime ?? DEFAULT_LOOK_BLEND_TIME;
  if (!(blendTime >= 0)) problem([...path, 'blendTime'], 'a time is 0 or more');
  const rate = modifier.turnRate ?? DEFAULT_TURN_RATE;
  if (!(rate > 0)) problem([...path, 'turnRate'], 'a rate is over 0');
  return {
    spineShare,
    neckShare,
    chestLayer,
    maxAngle: (degrees * Math.PI) / 180,
    behind: behindName === 'HOLD' ? LOOK_BEHIND.HOLD : LOOK_BEHIND.RELEASE,
    blendTime,
    turnRate: (rate * Math.PI) / 180,
    hasEyes: modifier.eyes ?? true,
  };
};

// p403 Phase 2
/** An `AIM_IK`'s barrel (its target index) and largest correction (radians), its problems told to
 * `problem` */
const compileAimIk = (
  modifier: AnimAimIkDef,
  targets: readonly CompiledAnimTarget[],
  findTarget: (path: AnimGraphPath, name: string) => number,
  path: AnimGraphPath,
  problem: (path: AnimGraphPath, message: string) => void
) => {
  const barrel = findTarget([...path, 'barrel'], modifier.barrel);
  if (barrel >= 0 && !targets[barrel].isTransform) {
    problem(
      [...path, 'barrel'],
      `the target '${modifier.barrel}' is a POINT: a barrel's direction is a TRANSFORM's rotation`
    );
  }
  if (modifier.barrel === modifier.target) {
    problem([...path, 'barrel'], 'the barrel and the aim point are one target');
  }
  const degrees = modifier.maxCorrection ?? DEFAULT_MAX_CORRECTION;
  if (!(degrees > 0 && degrees <= 180)) {
    problem([...path, 'maxCorrection'], 'an angle is 0-180°');
  }
  return { barrel, maxAngle: (degrees * Math.PI) / 180 };
};

// p401 D2
/** A `CHAIN_IK`'s, a `SPRING_CHAIN`'s or a `JIGGLE`'s tip: a point in its end's frame, or a rig
 * socket's name (`[0, 0, 0]` and null without one), its problems told to `problem` */
const compileTip = (
  modifier: AnimChainIkDef | AnimSpringChainDef | AnimJiggleDef,
  path: AnimGraphPath,
  problem: (path: AnimGraphPath, message: string) => void
) => {
  if (typeof modifier.tip === 'string') {
    if (!modifier.tip) problem([...path, 'tip'], "a tip is a point or a socket's name");
    return { tip: NO_DIRECTION, tipSocket: modifier.tip };
  }
  if (!modifier.tip) return { tip: NO_DIRECTION, tipSocket: null };
  const [x, y, z] = modifier.tip;
  if (![x, y, z].every(Number.isFinite)) problem([...path, 'tip'], 'a point is 3 numbers');
  return { tip: [x, y, z] as readonly [number, number, number], tipSocket: null };
};

/** A `TWO_BONE_IK`'s or a `HAND_IK`'s pole (`IK_POLE`'s kind, its target's index, its direction),
 * its problems told to `problem` */
const compilePole = (
  { pole }: AnimTwoBoneIkDef | AnimHandIkDef,
  findTarget: (path: AnimGraphPath, name: string) => number,
  path: AnimGraphPath,
  problem: (path: AnimGraphPath, message: string) => void
) => {
  if (pole && 'target' in pole) {
    return {
      poleKind: IK_POLE.POINT as number,
      poleTarget: findTarget([...path, 'pole', 'target'], pole.target),
      poleDirection: NO_DIRECTION,
    };
  }
  if (!pole)
    return { poleKind: IK_POLE.NONE as number, poleTarget: -1, poleDirection: NO_DIRECTION };
  const [x, y, z] = pole.direction;
  if (!(Math.sqrt(x * x + y * y + z * z) > 1e-6)) {
    problem([...path, 'pole', 'direction'], 'a direction has a length');
  }
  return {
    poleKind: IK_POLE.DIRECTION as number,
    poleTarget: -1,
    poleDirection: [x, y, z] as readonly [number, number, number],
  };
};

/**
 * A graph's pose modifiers compiled, each layer's `STRIDE_WARP` (its index in `modifiers`, by the
 * layer's), its IK targets (with their indices by name) and the names of the clip curves its
 * `HAND_IK`s read (`ikCurves`, a `curve`'s index), its problems told to `problem`.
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
  // p404: the `HAND_IK`s' curves' names, each once, in their first use's order
  const curveIndex = new Map<string, number>();
  const { targets, targetIndex } = compileTargets(def, problem);
  /** A target's index by its name, -1 and a problem for one the graph doesn't declare */
  const findTarget = (path: AnimGraphPath, name: string) => {
    const index = targetIndex.get(name);
    if (index === undefined) problem(path, `no target '${name}' (the graph's targets)`);
    return index ?? -1;
  };
  /** An IK modifier's bones: each a role or a bone name, not empty, each once */
  const checkBones = (path: AnimGraphPath, keys: readonly string[], names: readonly string[]) => {
    names.forEach((name, i) => {
      if (typeof name !== 'string' || !name) {
        problem([...path, keys[i]], 'a bone is a role or a bone name');
      } else if (names.indexOf(name) !== i && keys.length > 2) {
        problem([...path, keys[i]], `'${name}' is the ${keys[names.indexOf(name)]} already`);
      }
    });
  };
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
    // p403 Phase 3
    const weightBlendTime = modifier.weightBlendTime ?? 0;
    if (!(weightBlendTime >= 0)) {
      problem([...path, 'weightBlendTime'], 'a blend time is 0 or more seconds');
    }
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
    let floors: ReturnType<typeof compileFloor> | null = null;
    let floorHalfLife = 0;
    let boneNames: readonly string[] = [];
    let target = -1;
    let barrelTarget = -1;
    let poleKind: number = IK_POLE.NONE;
    let poleTarget = -1;
    let poleDirection: readonly [number, number, number] = NO_DIRECTION;
    let matchRotation = false;
    let softReach = 0;
    let solver: number = IK_SOLVER.FABRIK;
    let tip: readonly [number, number, number] = NO_DIRECTION;
    let tipSocket: string | null = null;
    let iterations = 0;
    let tolerance = 0;
    let maxStep = 0;
    let limbClamp: ReturnType<typeof compileLimbClamp> | null = null;
    let lookAt: ReturnType<typeof compileLookAt> | null = null;
    let hand: ReturnType<typeof compileHandIk> | null = null;
    let handStates: Uint8Array | null = null;
    let spring: CompiledSpringChain | null = null;
    let jiggle: CompiledJiggle | null = null;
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
      floors = compileFloor(modifier, -1, path, problem);
      if (floors.floor === FOOT_FLOOR.CASTS) {
        floorHalfLife = modifier.floorHalfLife ?? DEFAULT_FLOOR_HALF_LIFE;
        if (!(floorHalfLife > 0)) problem([...path, 'floorHalfLife'], 'a time is over 0');
      }
    } else if (modifier.type === 'TWO_BONE_IK' || modifier.type === 'HAND_IK') {
      if (modifier.type === 'TWO_BONE_IK') {
        boneNames = [modifier.root, modifier.mid, modifier.end];
        checkBones(path, ['root', 'mid', 'end'], boneNames);
      } else {
        const roles = HAND_IK_ROLES[modifier.side] as readonly string[] | undefined;
        if (!roles) problem([...path, 'side'], `unknown side '${modifier.side as string}'`);
        boneNames = roles ?? [];
      }
      // A hand on a wall has none (p404 Phase 4: `compileHandIk` wants one of the two)
      if (modifier.target !== undefined) {
        target = findTarget([...path, 'target'], modifier.target);
      }
      ({ poleKind, poleTarget, poleDirection } = compilePole(modifier, findTarget, path, problem));
      // A hand takes its grip's rotation by default (p404)
      matchRotation = modifier.matchRotation ?? modifier.type === 'HAND_IK';
      if (matchRotation && target >= 0 && !targets[target].isTransform) {
        problem(
          [...path, 'matchRotation' in modifier ? 'matchRotation' : 'target'],
          `the target '${modifier.target!}' is a POINT: a rotation to match is a TRANSFORM's`
        );
      }
      softReach = modifier.softReach ?? 0;
      if (!(softReach >= 0 && softReach < 1)) {
        problem([...path, 'softReach'], 'a soft reach is 0 to under 1');
      }
      if (modifier.type === 'HAND_IK') {
        hand = compileHandIk(modifier, curveIndex, path, problem);
        handStates = compileStateMask(def, modifier.states, layer, path, problem);
        tipSocket = hand.tipSocket;
      }
    } else if (modifier.type === 'CHAIN_IK') {
      boneNames = [modifier.from, modifier.to];
      checkBones(path, ['from', 'to'], boneNames);
      target = findTarget([...path, 'target'], modifier.target);
      solver = modifier.solver === 'CCD' ? IK_SOLVER.CCD : IK_SOLVER.FABRIK;
      if (modifier.solver !== 'CCD' && modifier.solver !== 'FABRIK') {
        problem([...path, 'solver'], `unknown solver '${modifier.solver as string}'`);
      }
      ({ tip, tipSocket } = compileTip(modifier, path, problem));
      iterations = modifier.iterations ?? DEFAULT_IK_ITERATIONS;
      if (!(Number.isInteger(iterations) && iterations >= 1 && iterations <= MAX_IK_ITERATIONS)) {
        problem([...path, 'iterations'], `iterations are a whole number, 1-${MAX_IK_ITERATIONS}`);
      }
      tolerance = modifier.tolerance ?? DEFAULT_IK_TOLERANCE;
      if (!(tolerance >= 0)) problem([...path, 'tolerance'], 'a distance is 0 or more');
      const degrees = modifier.maxStep ?? 0;
      if (!(degrees >= 0 && degrees <= 180)) problem([...path, 'maxStep'], 'an angle is 0-180°');
      maxStep = (degrees * Math.PI) / 180;
    } else if (modifier.type === 'LIMB_CLAMP') {
      limbClamp = compileLimbClamp(def, modifier, layer, path, problem);
      floors = compileFloor(modifier, DEFAULT_LIMB_CAST_DOWN, path, problem);
    } else if (modifier.type === 'LOOK_AT') {
      target = findTarget([...path, 'target'], modifier.target);
      lookAt = compileLookAt(modifier, layerIndex, path, problem);
      maxAngle = lookAt.maxAngle;
      blendTime = lookAt.blendTime;
    } else if (modifier.type === 'AIM_IK') {
      target = findTarget([...path, 'target'], modifier.target);
      const aim = compileAimIk(modifier, targets, findTarget, path, problem);
      barrelTarget = aim.barrel;
      maxAngle = aim.maxAngle;
    } else if (modifier.type === 'SPRING_CHAIN') {
      // p405 Phase 1: CHAIN_IK's bones and tip, its own keys
      boneNames = [modifier.from, modifier.to];
      checkBones(path, ['from', 'to'], boneNames);
      ({ tip, tipSocket } = compileTip(modifier, path, problem));
      spring = compileSpringChain(modifier, numericSlot, path, problem);
    } else if (modifier.type === 'JIGGLE') {
      // p405 Phase 2: one bone and its tip, its spring's keys
      boneNames = [modifier.bone];
      checkBones(path, ['bone'], boneNames);
      ({ tip, tipSocket } = compileTip(modifier, path, problem));
      jiggle = compileJiggle(modifier, path, problem);
    }
    return {
      type,
      typeName,
      weight: typeof weight === 'number' ? weight : 1,
      weightSlot,
      weightRate: weightBlendTime > 0 ? 1 / weightBlendTime : Infinity,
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
      floor: floors?.floor ?? FOOT_FLOOR.RAY,
      castUp: floors?.castUp ?? 0,
      castDown: floors?.castDown ?? 0,
      floorHalfLife,
      boneNames,
      target,
      barrelTarget,
      poleKind,
      poleTarget,
      poleDirection,
      matchRotation,
      softReach,
      solver,
      tip,
      tipSocket,
      iterations,
      tolerance,
      maxStep,
      limbs: limbClamp?.limbs ?? 0,
      margins: limbClamp?.margins ?? NO_MARGINS,
      stateMask: limbClamp?.stateMask ?? handStates,
      spineShare: lookAt?.spineShare ?? 0,
      neckShare: lookAt?.neckShare ?? 0,
      chestLayer: lookAt?.chestLayer ?? -1,
      behind: lookAt?.behind ?? LOOK_BEHIND.RELEASE,
      turnRate: lookAt?.turnRate ?? 0,
      hasEyes: lookAt?.hasEyes ?? false,
      curve: hand?.curve ?? -1,
      wall: hand?.wall ?? null,
      spring,
      jiggle,
    };
  };
  const modifiers = (def.modifiers ?? []).map(compileModifier);
  return { modifiers, strideWarps, targets, targetIndex, ikCurves: [...curveIndex.keys()] };
};
