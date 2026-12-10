// The animation graph's definition (p384 Phase 2, p380's Graph structure and D11's names): Facts
// and Vars, Body layers with their Bone masks, each layer's machine of AnimStates and its
// Transition table. Written in code (`defineAnimGraph`) and, from Phase 4, as `*.animGraph.json`
// with the same types. Types and one constant list: nothing here runs.
import type { AnimationLoop } from '../AnimationTypes';

/**
 * Ækasha's humanoid bone roles: what a Bone mask names, so a graph's masks work on every rig
 * whose `*.rig.json` maps the roles to its bone names. The twist roles are optional (a rig with
 * twist bones, as MPFB's).
 */
export const BONE_ROLES = [
  'ROOT',
  'HIPS',
  'SPINE_1',
  'SPINE_2',
  'SPINE_3',
  'NECK',
  'HEAD',
  'LEFT_SHOULDER',
  'LEFT_UPPER_ARM',
  'LEFT_UPPER_ARM_TWIST',
  'LEFT_LOWER_ARM',
  'LEFT_LOWER_ARM_TWIST',
  'LEFT_HAND',
  'LEFT_THUMB_1',
  'LEFT_THUMB_2',
  'LEFT_THUMB_3',
  'LEFT_INDEX_1',
  'LEFT_INDEX_2',
  'LEFT_INDEX_3',
  'LEFT_MIDDLE_1',
  'LEFT_MIDDLE_2',
  'LEFT_MIDDLE_3',
  'LEFT_RING_1',
  'LEFT_RING_2',
  'LEFT_RING_3',
  'LEFT_PINKY_1',
  'LEFT_PINKY_2',
  'LEFT_PINKY_3',
  'LEFT_UPPER_LEG',
  'LEFT_UPPER_LEG_TWIST',
  'LEFT_LOWER_LEG',
  'LEFT_LOWER_LEG_TWIST',
  'LEFT_FOOT',
  'LEFT_TOES',
  'RIGHT_SHOULDER',
  'RIGHT_UPPER_ARM',
  'RIGHT_UPPER_ARM_TWIST',
  'RIGHT_LOWER_ARM',
  'RIGHT_LOWER_ARM_TWIST',
  'RIGHT_HAND',
  'RIGHT_THUMB_1',
  'RIGHT_THUMB_2',
  'RIGHT_THUMB_3',
  'RIGHT_INDEX_1',
  'RIGHT_INDEX_2',
  'RIGHT_INDEX_3',
  'RIGHT_MIDDLE_1',
  'RIGHT_MIDDLE_2',
  'RIGHT_MIDDLE_3',
  'RIGHT_RING_1',
  'RIGHT_RING_2',
  'RIGHT_RING_3',
  'RIGHT_PINKY_1',
  'RIGHT_PINKY_2',
  'RIGHT_PINKY_3',
  'RIGHT_UPPER_LEG',
  'RIGHT_UPPER_LEG_TWIST',
  'RIGHT_LOWER_LEG',
  'RIGHT_LOWER_LEG_TWIST',
  'RIGHT_FOOT',
  'RIGHT_TOES',
] as const;

/** A humanoid bone role (see {@link BONE_ROLES}). */
export type BoneRole = (typeof BONE_ROLES)[number];

/** A rig's bone name per role (a `*.rig.json`'s `roles`); a role it lacks is left out. */
export type BoneRoleMap = Partial<Record<BoneRole, string>>;

/**
 * A Fact: a value the game gives the graph each frame (the character's speed, whether it's
 * grounded, the app's stance). Its type decides what a condition reads:
 * - `NUMBER`: the number (default 0).
 * - `BOOL`: 1 or 0 (default false).
 * - `ENUM`: one of `names`, compared in a condition with a quoted name (`stance == 'CROUCH'`);
 *   default the first.
 * - `TRIGGER`: true for the one evaluation after it's set, then false again, read or not.
 */
export type AnimFactDef =
  | { type: 'NUMBER'; default?: number }
  | { type: 'BOOL'; default?: boolean }
  | { type: 'ENUM'; names: readonly string[]; default?: string }
  | { type: 'TRIGGER' };

/**
 * A Var: the graph's own value, set by an AnimState's `onEnter` (a latch) or counting up by
 * itself (`TIMER`: seconds since it was last set, starting from the value set).
 */
export type AnimVarDef =
  | { type: 'NUMBER'; initial?: number }
  | { type: 'BOOL'; initial?: boolean }
  | { type: 'TIMER' };

/**
 * One entry of a Bone mask: a bone, by its role or its name in the rig, the weight the layer has
 * on it and, with `children` (default true), on every bone below it. A later entry overrides an
 * earlier one, so a mask can take the upper body at 1 and its arms back at 0. It names the bone
 * by `role` or by `bone`, one of them.
 */
export type BoneMaskEntry = {
  /** The bone's role (the rig's role map names its bone). */
  role?: BoneRole;
  /** The bone's name in the rig. */
  bone?: string;
  /** The layer's weight on it, 0-1. */
  weight: number;
  /** Whether the bones below it take the same weight (default true). */
  children?: boolean;
};

/** A Bone mask: a layer's weight per bone, 0 for a bone no entry reaches. */
export type BoneMaskDef = readonly BoneMaskEntry[];

/** A blend space's point: a clip slot at a value of its parameter. */
export type AnimBlend1DPoint = {
  /** The clip slot. */
  slot: string;
  /** Where on the parameter the clip plays alone. */
  at: number;
};

/** A 2D blend space's point: a clip slot at a pair of values of its parameters. */
export type AnimBlend2DPoint = {
  /** The clip slot. */
  slot: string;
  /** Where on the two parameters (x, y) the clip plays alone. */
  at: readonly [number, number];
};

/**
 * What an AnimState plays:
 * - `{ slot }`: one clip slot.
 * - `{ blend1D }`: the clips at points on one parameter (a Fact or a Var), the two around its
 *   value blended by their distance to it, the end ones held past the ends.
 * - `{ blend2D }`: the clips at points on two parameters, blended in the triangle of points
 *   around the value (the points triangulated once), the nearest edge's two outside them.
 *
 * A state's clips share its normalized phase, so a blend's feet stay together.
 */
export type AnimMotionDef =
  | { slot: string }
  | { blend1D: { x: string; points: readonly AnimBlend1DPoint[] } }
  | { blend2D: { x: string; y: string; points: readonly AnimBlend2DPoint[] } };

/** An AnimState: a state of a layer's machine and what it plays. */
export type AnimStateDef = {
  /** Its name, unique in its layer. */
  name: string;
  /** What it plays. */
  motion: AnimMotionDef;
  /** Its clips' speed, × the animation clock: a number or a numeric Fact's or Var's name
   * (default 1). */
  speed?: number | string;
  /** How its clips go on at their end (default `LOOP`). */
  loop?: AnimationLoop;
  /** The Vars it sets when it's entered (a `TIMER` restarts from the value). */
  onEnter?: Readonly<Record<string, number | boolean>>;
};

/**
 * A row of a layer's Transition table: when `when` holds in `from` (or in any AnimState, `'*'`),
 * the layer goes to `to`. Each frame the active AnimState's rows and the any-state rows are tried
 * by `priority`, higher first, then in the table's order, and the first that holds fires. An
 * any-state row never fires in its own `to`.
 */
export type AnimTransitionDef = {
  /** The AnimState it leaves, or `'*'`: any. */
  from: string;
  /** The AnimState it enters. */
  to: string;
  /** The condition, over Facts, Vars and the built-ins `timeInState` (seconds) and `phase` (the
   * AnimState's normalized phase: 0-1 a loop, counting on past 1): `'speed > 0.2 &&
   * !isCrouching'`, `"locomotionState == 'JUMP'"`. Without one, it holds (a row timed by
   * `exitPhase` alone). */
  when?: string;
  /** Seconds the switch takes. */
  duration: number;
  /** How it switches: `CROSSFADE` blends the two AnimStates over `duration` (default). */
  kind?: 'CROSSFADE';
  /** Rows with a higher priority are tried first (default 0). */
  priority?: number;
  /** Seconds the layer must have been in `from` before it can fire (default 0). */
  minTimeInState?: number;
  /** The phase `from`'s clips must have reached before it can fire, 0-1 (for a `ONCE` clip, 1 is
   * its end). */
  exitPhase?: number;
};

/**
 * A Body layer: a machine of AnimStates whose pose goes over the layers before it through its
 * Bone mask. The first layer is the base: every bone, `OVERRIDE`.
 */
export type AnimLayerDef = {
  /** Its name, unique in the graph. */
  name: string;
  /** Its Bone mask's name in the graph's `masks` (default: every bone at 1). */
  mask?: string;
  /** `OVERRIDE` (default) replaces the pose under it by the mask's weight; `ADDITIVE` adds its
   * pose's difference from its `reference` (a lean, a breath, a hit). */
  blend?: 'OVERRIDE' | 'ADDITIVE';
  /** Where its rotations blend: `LOCAL` (default) each bone's to its parent, `MESH` in the root's
   * space, so a masked spine keeps its direction while the hips under it turn. */
  space?: 'LOCAL' | 'MESH';
  /** Its weight over the layers under it, 0-1: a number or a numeric Fact's or Var's name
   * (default 1). */
  weight?: number | string;
  /** An additive layer's reference pose: the rig's rest pose (`REST`, default), or a clip slot's
   * pose at a time in seconds. */
  reference?: 'REST' | { slot: string; time: number };
  /** The AnimState it starts in. */
  entry: string;
  /** Its AnimStates. */
  states: readonly AnimStateDef[];
  /** Its Transition table. */
  transitions?: readonly AnimTransitionDef[];
};

/** An animation graph: its Facts and Vars, its Bone masks and its Body layers, base first. */
export type AnimGraphDef = {
  /** The Facts by name. */
  facts: Readonly<Record<string, AnimFactDef>>;
  /** The Vars by name. */
  vars?: Readonly<Record<string, AnimVarDef>>;
  /** The Bone masks by name. */
  masks?: Readonly<Record<string, BoneMaskDef>>;
  /** The Body layers, the base first. */
  layers: readonly AnimLayerDef[];
};
