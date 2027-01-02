// The animation graph's definition (p384 Phase 2, p380's Graph structure and D11's names): Facts
// and Vars, Body layers with their Bone masks, each layer's machine of AnimStates and its
// Transition table. Written in code (`defineAnimGraph`) or as `*.animGraph.json` with the same
// types (Phase 4, `AnimationSchema.ts`). Types and one constant list: nothing here runs.
import type { ClipNotify } from '../AnimationNotifies';
import type { AnimationClipRef, AnimationLoop } from '../AnimationTypes';

/**
 * Ækasha's humanoid bone roles: what a Bone mask names, so a graph's masks work on every rig
 * whose `*.rig.json` maps the roles to its bone names. The twist roles are optional (a rig with
 * twist bones, as MPFB's), and so are the eyes and the jaw (a rig with a face, as MPFB's: a
 * `LOOK_AT` turns the eyes when the rig maps them).
 */
export const BONE_ROLES = [
  'ROOT',
  'HIPS',
  'SPINE_1',
  'SPINE_2',
  'SPINE_3',
  'NECK',
  'HEAD',
  'LEFT_EYE',
  'RIGHT_EYE',
  'JAW',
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
 * Clips an AnimState (or a Phrase's loop) plays:
 * - `{ slot }`: one clip slot.
 * - `{ blend1D }`: the clips at points on one parameter (a numeric Fact's or Var's name, or an
 *   expression over them: `'aimYaw - yawDrift'`), the two around its value blended by their
 *   distance to it, the end ones held past the ends.
 * - `{ blend2D }`: the clips at points on two such parameters, blended in the triangle of points
 *   around the value (the points triangulated once), the nearest edge's two outside them.
 *
 * A state's clips share its normalized phase, so a blend's feet stay together.
 */
export type AnimClipMotionDef =
  | { slot: string }
  | { blend1D: { x: string; points: readonly AnimBlend1DPoint[] } }
  | { blend2D: { x: string; y: string; points: readonly AnimBlend2DPoint[] } };

/** A Phrase's start: a clip slot played once, and when it's the one chosen. */
export type AnimPhraseStartDef = {
  /** The clip slot (played `ONCE`). */
  slot: string;
  /** When it's chosen (a condition, as a row's `when`): the first start whose `when` holds as the
   * Phrase is entered; without one, it always can be. */
  when?: string;
  /** Seconds and kind of the switch into it (default: the row's that entered the Phrase). */
  duration?: number;
  kind?: AnimTransitionKind;
  /** The phase it goes on into the loop at, 0-1 (default 1: its end). */
  exitPhase?: number;
  /** The phase its clip starts at (see {@link AnimStateDef}'s `startPhase`; default 0). */
  startPhase?: number;
  /** How the visual's yaw follows the body's in it (default: the Phrase's AnimState's). */
  yaw?: AnimYawMode;
  /** Its clip's match (default: the Phrase's AnimState's): a distance, where the loop's is a speed. */
  match?: AnimSpeedMatchDef | AnimDistanceMatchDef;
};

/** A Phrase's stop: a clip slot played once, and the planted foot it's for. */
export type AnimPhraseStopDef = {
  /** The clip slot (played `ONCE`). */
  slot: string;
  /** The marker of the Phrase's sync group it follows (the foot planted last when the stop is
   * chosen: `'footL'`); without one, any. */
  after?: string;
  /** A further condition for choosing it. */
  when?: string;
  /** Seconds and kind of the switch into it (default: the Phrase's). */
  duration?: number;
  kind?: AnimTransitionKind;
  /** The phase it goes on into `then` at, 0-1 (default 1: its end). */
  exitPhase?: number;
  /** The phase its clip starts at (see {@link AnimStateDef}'s `startPhase`; default 0). */
  startPhase?: number;
  /** How the visual's yaw follows the body's in it (default: the Phrase's AnimState's). */
  yaw?: AnimYawMode;
  /** Its clip's match (default: the Phrase's AnimState's): a distance, where the loop's is a speed. */
  match?: AnimSpeedMatchDef | AnimDistanceMatchDef;
};

/**
 * A Phrase: a start, a loop and a stop, as one AnimState. Entered, it plays the first start whose
 * `when` holds (none: straight into the loop), then the loop; when `stopWhen` holds (in a start or
 * the loop) the stop whose `after` is the foot planted last (else the first stop), then `then`;
 * `stopWhen` no longer holding in a stop enters it again (a start chosen anew). Its parts share
 * the AnimState's `sync` group, `speed`, and `onEnter` (run by a start or the loop).
 */
export type AnimPhraseDef = {
  /** Its starts, in the order they're tried. */
  start?: readonly AnimPhraseStartDef[];
  /** Its loop. */
  loop: AnimClipMotionDef;
  /** Its stops, in the order they're tried. */
  stop?: readonly AnimPhraseStopDef[];
  /** When it stops (a condition). */
  stopWhen: string;
  /** The AnimState it goes to after its stop (or at once without stops). */
  then: string;
  /** Seconds and kind of its own switches: start to loop, into a stop, a stop to `then`
   * (default 0.2 s `INERTIALIZE`). */
  duration?: number;
  kind?: AnimTransitionKind;
};

/**
 * What an AnimState plays: clips (`{ slot }`, `{ blend1D }`, `{ blend2D }`: see
 * {@link AnimClipMotionDef}), or a Phrase (`{ phrase }`: a start, a loop and a stop).
 */
export type AnimMotionDef = AnimClipMotionDef | { phrase: AnimPhraseDef };

/** An AnimState: a state of a layer's machine and what it plays. */
export type AnimStateDef = {
  /** Its name, unique in its layer. */
  name: string;
  /** What it plays. */
  motion: AnimMotionDef;
  /** Its clips' speed, × the animation clock: a number, a numeric Fact's or Var's name, or an
   * expression over Facts and Vars (`'max(speed / 4, 0.5)'`), worked out once a frame before the
   * layers run (`yawDrift` the last frame's; the per-layer built-ins aren't allowed) (default 1). */
  speed?: number | string;
  /** The phase its clip starts at, 0 to under 1, at every entry but one fading back in (default
   * 0): a take-off from the frame it leaves the ground. A seek: the clip's notifies before it
   * aren't told. A Phrase's loop starts there; its starts and stops take their own. */
  startPhase?: number;
  /** How its clips go on at their end (default `LOOP`). */
  loop?: AnimationLoop;
  /** The Vars it sets when it's entered (a `TIMER` restarts from the value). */
  onEnter?: Readonly<Record<string, number | boolean>>;
  /** Its sync group (the graph's `syncGroups`): its clips go by their markers, so a blend's feet
   * stay in step and a row from another AnimState of the group lands on the same foot. A looping
   * AnimState's phase then counts the group's cycles; a `ONCE` one's stays its clip's 0-1. */
  sync?: string;
  /** Its clips' playback matched to a speed (see {@link AnimSpeedMatchDef}), or its clip's time to a
   * distance (see {@link AnimDistanceMatchDef}) or to a value (see {@link AnimPhaseMatchDef}). */
  match?: AnimSpeedMatchDef | AnimDistanceMatchDef | AnimPhaseMatchDef;
  /** How the visual's yaw follows the body's while it's the base layer's current AnimState (see
   * {@link AnimYawMode}; default `'BODY'`). A base layer's AnimState only. */
  yaw?: AnimYawMode;
  /** How the visual tilts against the body while it's the base layer's current AnimState (see
   * {@link AnimTiltMode}; default `'BODY'`). A base layer's AnimState only; a Phrase's parts take
   * the Phrase's. */
  tilt?: AnimTiltMode;
  /** Where the visual stands while it's the base layer's current AnimState (see
   * {@link AnimHeightMode}; default `'BODY'`). A base layer's AnimState only; a Phrase's parts take
   * the Phrase's. */
  height?: AnimHeightMode;
  /** The action it plays: a `TRIGGER` Fact's name, which `requestAnimationAction` sets and its
   * rows read. While it's its layer's current AnimState the action plays, and the channel
   * `animation.action` tells its start, its end (left at or past its end) or its cut (left before,
   * or entered again). Several AnimStates may name one action (a pistol's shot and a rifle's); one
   * played on two layers at once is named on one of them. Not a Phrase. */
  action?: string;
  /** The pose its difference is taken from, on an `ADDITIVE` layer only (default: the layer's
   * `reference`): the rig's rest pose (`REST`), its own clip's first or last frame (`START`,
   * `END`: a hit's clip that ends where the idle stands, taken from its end; each of a slot's
   * variants from its own; one clip, not a blend space), or a clip slot's pose at a time in
   * seconds. A layer's AnimStates may each have their own: a switch between two blends their
   * differences. A Phrase's parts take the Phrase's. */
  reference?: 'REST' | 'START' | 'END' | { slot: string; time: number };
  /** Its difference turned about the root's up, radians, positive left, on an `ADDITIVE` `MESH`
   * layer only: a number, a numeric Fact's or Var's name, or an expression (as `speed`) (default
   * 0). A hit's clip made for one direction then plays from any: the chest leaning back from a hit
   * ahead leans right when it's turned a quarter left (a hit from the left). Read when the
   * AnimState is entered, but for one fading back in, and held while it plays: the next hit's
   * Facts don't swing it. */
  turn?: number | string;
};

/**
 * Where an instance's visual stands while an AnimState is the base layer's current one: the
 * drift's height, a move up or down in the world, eased with the graph's `drift.heightHalfLife`.
 * - `'BODY'`: on its root (a character's capsule's bottom, the mount's place).
 * - `'GROUND'`: on the floor a character's floor ray sees under its root (the ray's hit, the plane
 *   through it along its normal under the root's centre), so a body bouncing over steps or hopping
 *   down a slope doesn't carry the visual with it. While the floor is farther under the capsule
 *   than the graph's `drift.groundReach` (a real fall), or the ray misses, or there's no
 *   character, it's the body's. For an upright AnimState: a `'GROUND'` tilt places the visual
 *   itself.
 */
export type AnimHeightMode = 'BODY' | 'GROUND';

/**
 * How an instance's visual tilts against its root (a character's body) while an AnimState is the
 * base layer's current one: the drift's tilt, a rotation about the root's origin, blended in over
 * the switch into the AnimState and out over the switch out of it.
 * - `'BODY'`: none: the visual tilts with the body (a tumble rolls it).
 * - `'UPRIGHT'`: the body's tilt taken out by the shortest rotation that rights it, so the visual
 *   stands upright facing the yaw the body has once righted that way (a get-up from lying: righted
 *   so, a body on its back faces its feet and one on its front its head, as getting-up clips
 *   stand). It stands on the ground under the body (a character's capsule's lowest point at its
 *   tilt), its clip's root path played into its place so the clip's end lands on the body.
 * - `'GROUND'`: its up along the ground's normal (a character's `groundNormal`), standing where the
 *   capsule touches the slope (a slide lying on it).
 * - `'LEAN'`: rolled into its turn about the ground under the body (the feet's line): its up
 *   tilted toward the sideways acceleration of its path, the turn rate of a character's ground
 *   velocity × that velocity (a turn on the spot leans none), by the graph's `drift.lean` (an angle per acceleration, clamped, eased; see
 *   {@link AnimLeanDef}). Forward, a roll toward the turn; backward the other way; strafing, a
 *   lean forward or back. Without a character, upright.
 */
export type AnimTiltMode = 'BODY' | 'UPRIGHT' | 'GROUND' | 'LEAN';

/**
 * How a `'LEAN'` AnimState leans the visual into its turn (see {@link AnimTiltMode}): `angle` at a
 * sideways acceleration (its path's turn rate × its speed) of `acceleration`, in proportion to it,
 * at most `maxAngle`, eased with `halfLife`.
 */
export type AnimLeanDef = {
  /** Degrees of lean at `acceleration` (default 7: the clip library's jog leans). */
  angle?: number;
  /** The sideways acceleration that leans the visual `angle`, m/s²: the ground velocity's turn rate
   * (rad/s) × the ground speed (m/s) (default 7: a jog at 5.4 m/s round a 4 m circle). */
  acceleration?: number;
  /** The most it leans, degrees (default 12). A faster body leans more for the same turn, up to
   * it. */
  maxAngle?: number;
  /** The seconds the lean takes to go half the way to its target (default 0.15; 0 at once). */
  halfLife?: number;
};

/**
 * How an instance's visual turns against its root (a character's body) while an AnimState is the
 * base layer's current one, through the drift: the visual's yaw less the body's, which the
 * built-in `yawDrift` reads (radians, positive left).
 * - `'BODY'`: the drift eases back to 0 at the graph's `drift.yawRate`.
 * - `'HOLD'`: the visual keeps its yaw in the world while the body turns (an idle's turn in
 *   place), up to the graph's `drift.maxYaw`, past which it turns with the body.
 * - `'CLIP'`: its clips' root yaw is taken out of their pose, and the visual turns from its yaw at
 *   the entry to the body's by the share of its clip's turn played (its heaviest clip's root yaw over
 *   its whole turn): a turn in place, a start or a pivot ends facing the body, whatever its clip's
 *   angle and however far the body turned meanwhile. A clip turning under 1° counts as `'BODY'`.
 * - `'TRAVEL'`: the visual turns, at the graph's `drift.yawRate`, so its heaviest clip's travel
 *   (its root's way from its start to its end) goes along the body's ground velocity, whichever
 *   way the body faces (a slide down a slope, a roll); under 0.5 m/s it holds. It reads a
 *   character's velocity: without one, `'BODY'`.
 */
export type AnimYawMode = 'BODY' | 'HOLD' | 'CLIP' | 'TRAVEL';

/**
 * The drift's settings (see {@link AnimYawMode}).
 */
export type AnimDriftDef = {
  /** Degrees a second a `'BODY'` AnimState's drift eases back at (default 180). */
  yawRate?: number;
  /** The most a `'HOLD'` AnimState lets the visual lag the body, degrees (default 120; 180 lets
   * it lag any angle, the drift wrapping at ±180°). */
  maxYaw?: number;
  /** The seconds the visual's height takes to go half the way to its target (a step's edge, a
   * switch between `'BODY'` and `'GROUND'`; default 0.05). See {@link AnimHeightMode}. */
  heightHalfLife?: number;
  /** How far the floor may be under the capsule's bottom, metres, for a `'GROUND'` AnimState to
   * stand the visual on it (default 0.8: a hop, not a fall). */
  groundReach?: number;
  /** The floor a `'GROUND'` AnimState stands the visual on: `'RAY'` the plane the character's
   * floor ray sees under its root (the default), `'FEET'` the lower of its feet's floors, from a
   * `FOOT_IK` with `floor: 'CASTS'` (on stairs, the lower step: the other leg bends to the upper),
   * the ray's while neither foot has one. */
  ground?: 'RAY' | 'FEET';
  /** How a `'LEAN'` AnimState leans the visual into its turn (see {@link AnimLeanDef}). */
  lean?: AnimLeanDef;
};

/**
 * An AnimState's speed match: its clips play at the rate that moves them at `speed` (a numeric
 * Fact's or Var's name, metres a second: the character's `speed`), against their speed blended
 * by their weights (each clip's root motion's, or its clip set's `speed`, × the visual's scale),
 * clamped to `clamp` (default `[0.8, 1.25]`); the share past the clamp is the stride a
 * `STRIDE_WARP` takes up, and past the warp's own clamp the rate leaves this one. Its clips' speed
 * under 0.05 m/s (an idle) plays at 1. × its `speed`.
 */
export type AnimSpeedMatchDef = {
  /** The speed to match: a numeric Fact's or Var's name. */
  speed: string;
  /** The playback rate's range, `[min, max]`, 0 < min ≤ max (default `[0.8, 1.25]`). */
  clamp?: readonly [number, number];
};

/**
 * An AnimState's distance match: its clip's time is where its root's ground path (× the visual's
 * scale) has gone as far as its root (the instance's, a character's body) has. One clip
 * (`{ slot }`), played `ONCE`; the first frame jumps there (no notifies for what it skips), then
 * the time goes on at a rate within `clamp` × its `speed`.
 * - `'START'`: the path the root has gone since the AnimState's entry (a start).
 * - `'STOP'`: the path its clip has left to the end of its travel is `remaining` (a stop); once
 *   there, it plays on by its time (the settle).
 * - `'PIVOT'`: `'STOP'` to its clip's turning point (where its path is farthest along the way it
 *   started), then `'START'` from it once the root turns back (`remaining` near 0, or growing
 *   again).
 */
export type AnimDistanceMatchDef = {
  /** What it matches: `'START'`, `'STOP'` or `'PIVOT'`. */
  distance: AnimDistanceMatchKind;
  /** The distance left to stop or turn in, metres: a numeric Fact's or Var's name (default
   * `'stopDistance'`, the character's); `'STOP'` and `'PIVOT'` only. */
  remaining?: string;
  /** The time's rate's range, `[min, max]`, 0 < min ≤ max (default `[0.5, 3]`). */
  clamp?: readonly [number, number];
};

/** What a distance match matches (see {@link AnimDistanceMatchDef}). */
export type AnimDistanceMatchKind = 'START' | 'STOP' | 'PIVOT';

/**
 * An AnimState's phase match: its clip's phase is a value, 0-1 (clamped), each frame: a transition
 * clip following the game's own blend (a crouch's `Crouch_Enter` at the character's `crouchBlend`,
 * so the mesh crouches exactly as fast as the body, and back with the blend). One clip
 * (`{ slot }`), played `ONCE`, not synced, without a `startPhase`; its `speed` plays no part. An
 * entry starts at the value (a seek: no notifies for what it skips), and its notifies are told
 * only while the phase moves forward. An AnimState's only, not a Phrase's.
 */
export type AnimPhaseMatchDef = {
  /** The phase, 0-1: a numeric Fact's or Var's name, or an expression over Facts and Vars
   * (`'1 - crouchBlend'`). */
  phase: string;
};

/** How a Transition table row switches AnimStates (see `AnimTransitionDef.kind`). */
export type AnimTransitionKind = 'CROSSFADE' | 'INERTIALIZE' | 'FROZEN';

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
  /** The condition, over Facts, Vars and the built-ins `timeInState` (seconds), `phase` (the
   * AnimState's normalized phase: 0-1 a loop, counting on past 1; a synced loop's in its group's
   * cycles) and `syncMarker` (the last marker of its sync group passed, compared with a quoted
   * name: `syncMarker == 'footL'`): `'speed > 0.2 && !isCrouching'`, `"locomotionState ==
   * 'JUMP'"`. Without one, it holds (a row timed by
   * `exitPhase` alone). */
  when?: string;
  /** Seconds the switch takes. */
  duration: number;
  /** How it switches over `duration`:
   * - `CROSSFADE` (default): the two AnimStates sampled and blended.
   * - `INERTIALIZE`: the new one alone at once, the difference from the pose shown before decayed
   *   to nothing (the cheapest smooth switch: it reacts in the frame it fires).
   * - `FROZEN`: the new one alone, the pose shown before held still and faded out over it. */
  kind?: AnimTransitionKind;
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
  /** Its weight over the layers under it, 0-1: a number, a numeric Fact's or Var's name, or an
   * expression over them (a condition's language, its functions too: `'clamp(landSpeed / 9, 0,
   * 1)'`; see {@link AnimStateDef}'s `speed`) (default 1). */
  weight?: number | string;
  /** The seconds its weight takes to go from 0 to 1 or back when its value changes (a stance
   * switched, an aim raised), eased linearly as a crossfade is (default 0: at once). Once it's
   * down to 0 the layer isn't sampled. A settle (a new instance, one shown again) puts it at its
   * value. */
  weightBlendTime?: number;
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

/** A sync marker: a name at a time of a clip (a foot down), which a sync group's clips match. */
export type ClipMarker = {
  /** Its name, one of a sync group's `markers`. */
  name: string;
  /** Seconds from the clip's start. */
  time: number;
};

/**
 * A foot's contact with the ground in a clip: from the time it's down to the time it lifts, which
 * a `FOOT_LOCK` holds it in place over.
 */
export type ClipContact = {
  /** The foot: a bone name, or a role (`LEFT_FOOT`) on a graph's instance with a role map. */
  foot: string;
  /** Seconds from the clip's start it's down at. */
  start: number;
  /** Seconds from the clip's start it lifts at; a looping clip's may be before `start` (a contact
   * across the loop's end). */
  end: number;
};

// p404 Phase 1
/**
 * A hand IK's weight over a clip's time, which a `HAND_IK` naming its `name` in `curve` takes: 0
 * before `from`, easing up to 1 at `peak` and back down to 0 at `to` (a hand reaching for a grip
 * at `peak`, then letting the clip have it back). A clip's curves of one name add, up to 1, so two
 * sharing an edge hold 1 between their peaks.
 */
export type ClipIkCurve = {
  /** Its name, a `HAND_IK`'s `curve`. */
  name: string;
  /** Seconds from the clip's start it starts rising at. */
  from: number;
  /** Seconds from the clip's start it's 1 at, `from` or after it. */
  peak: number;
  /** Seconds from the clip's start it's back at 0 at, `peak` or after it. */
  to: number;
};

/**
 * A clip in a Clip set: a clip (as `playClip` takes it), or the clip with its sync markers,
 * notifies, speed, feet's contacts and hand IK curves. They're the clip's, whichever set names
 * them: a second set giving the same clip others is warned and the first kept.
 */
export type ClipDef =
  | AnimationClipRef
  | {
      /** The clip. */
      clip: AnimationClipRef;
      /** Its sync markers. */
      markers?: readonly ClipMarker[];
      /** Its notifies (as `registerClipNotifies` takes them). */
      notifies?: readonly ClipNotify[];
      /** Its speed in metres a second, which an AnimState's `match` takes for it over its root
       * motion's (the feet's speed, where the root's isn't: a sideways clip whose planted foot
       * slides). */
      speed?: number;
      /** Its feet's contacts with the ground, which a `FOOT_LOCK` holds the feet over (a clip
       * without them locks nothing). */
      contacts?: readonly ClipContact[];
      /** Its hand IK curves, which a `HAND_IK` naming one takes its weight from (a clip without
       * one of that name counts 0). */
      ik?: readonly ClipIkCurve[];
    };

/** One of a slot's variants: a clip and its chance against the others. */
export type ClipVariantDef = {
  /** The clip. */
  clip: ClipDef;
  /** Its weight among the slot's variants (default 1). */
  weight?: number;
};

/**
 * A Clip set's slot: a clip, or variants, one of which is drawn each time an AnimState playing
 * the slot starts (from the instance's seeded stream `anim:<id>`).
 */
export type ClipSlotDef = ClipDef | { variants: readonly ClipVariantDef[] };

/**
 * A Clip set: clips by slot name, filling a graph's slots, so a stance or a weapon swaps clips,
 * not graphs. An instance takes several by name, the later over the earlier for the slots they
 * both fill.
 */
export type ClipSetDef = {
  /** The import its clips named by a bare name are in (a clip library: `'ualHumanoid'`); without
   * it, the instance's own import. A clip given as `{ importId, name }` names its own. */
  importId?: string;
  /** The clips by slot name. */
  clips: Readonly<Record<string, ClipSlotDef>>;
};

/**
 * A sync group: the markers its clips share, in their order in a cycle (`['footL', 'footR']`:
 * the left foot down, then the right). Each clip of an AnimState in the group has them in that
 * order (a looping clip a whole number of cycles), in its clip set's `markers`.
 */
export type AnimSyncGroupDef = {
  /** The markers' names, in their order in a cycle; the first starts a cycle. */
  markers: readonly string[];
};

/**
 * A `STRIDE_WARP` pose modifier: the legs' stride scaled where the speed match's clamp left the
 * clips' speed short of the body's (`AnimSpeedMatchDef`), so the feet keep up without a faster
 * rate. Each foot's distance from the hips along the direction the clips travel is scaled by its
 * layer's stride ratio (the speed wanted over the speed played, × the modifier's weight), the
 * pelvis lowered as far as the longer stride needs, the legs bent to the feet by a two-bone solve,
 * the feet's heights and rotations kept. The stride ratio is clamped to `clamp`; past it the layer's
 * rate leaves its own clamp instead (a faster rate, no sliding). Bones by role: `HIPS`, and each
 * side's `UPPER_LEG`, `LOWER_LEG` and `FOOT`.
 */
export type AnimStrideWarpDef = {
  type: 'STRIDE_WARP';
  /** How much of the stride it takes, 0-1: a number, a numeric or boolean Fact's or Var's name,
   * or an expression over them (default 1; 0 skips it). */
  weight?: number | string;
  /** The seconds its applied weight takes to go from 0 to 1 or back when its value changes,
   * eased linearly, as a layer's (default 0: at once). */
  weightBlendTime?: number;
  /** The layer whose AnimStates' speed matches it reads (default the base). One a layer. */
  layer?: string;
  /** The stride ratio's range, `[min, max]`, 0 < min ≤ 1 ≤ max (default `[0.5, 1.5]`). */
  clamp?: readonly [number, number];
};

/**
 * An `ORIENTATION_WARP` pose modifier: the hips and legs turned about the vertical toward the
 * body's move, the spine turned back so the chest keeps the facing, so a few directions of clips
 * look like every direction. The angle is the move's (`direction`) less the direction its layer's
 * clips travel (their root motion's, by their weights), up to `maxAngle`, × the moving clips'
 * share and the weight: a blend space's points at their velocities leave it what the blend misses.
 * Bones by role: `HIPS`, `SPINE_1`, and `SPINE_2` and `SPINE_3` when the rig has them.
 */
export type AnimOrientationWarpDef = {
  type: 'ORIENTATION_WARP';
  /** How much of the angle it turns, 0-1: a number, a numeric or boolean Fact's or Var's name,
   * or an expression over them (default 1; 0 skips it). */
  weight?: number | string;
  /** The seconds its applied weight takes to go from 0 to 1 or back when its value changes,
   * eased linearly, as a layer's (default 0: at once). */
  weightBlendTime?: number;
  /** The layer whose clips' direction it turns from (default the base). */
  layer?: string;
  /** The move in the facing's frame: two numeric Facts' or Vars' names (the character's
   * `velocityLeft` and `velocityForward`). */
  direction: { left: string; forward: string };
  /** The largest turn, degrees, 0-180 (default 45). */
  maxAngle?: number;
};

/**
 * A `FOOT_LOCK` pose modifier: a foot the clips have down (their clip sets' `contacts`) held where
 * it was in the world when it went down, so it doesn't slide while the body moves or the visual
 * turns. A foot's planted share is the weights (AnimState × blend) of its layer's clips whose time
 * is inside one of its contacts; at 0.5 or more it locks where it's shown, and the leg is bent to
 * reach it by a two-bone solve (the foot's rotation kept, the pelvis lowered if the leg can't
 * reach). It releases when the share falls under 0.5, or when the pose's foot gets more than
 * `maxDistance` from the lock (then it waits for the share to fall before it locks again), and
 * blends back to the pose over `blendTime`. A settle, the modifier at weight 0, or the root moving
 * faster than 25 m/s or more than 1 m in a frame (a teleport) drops the locks. Bones by role:
 * `HIPS`, and each side's `UPPER_LEG`, `LOWER_LEG` and `FOOT` (a contact's `foot` names one of the
 * two feet).
 */
export type AnimFootLockDef = {
  type: 'FOOT_LOCK';
  /** How much of the lock applies, 0-1: a number, a numeric or boolean Fact's or Var's name, or
   * an expression over them (default 1; 0 skips it and drops the locks). */
  weight?: number | string;
  /** The seconds its applied weight takes to go from 0 to 1 or back when its value changes,
   * eased linearly, as a layer's (default 0: at once). */
  weightBlendTime?: number;
  /** The layer whose clips' contacts it reads (default the base). */
  layer?: string;
  /** How far (metres, in the world) the pose's foot may get from its lock before it lets go
   * (default 0.15). */
  maxDistance?: number;
  /** The seconds a released foot takes to blend back to the pose (default 0.15). */
  blendTime?: number;
};

/**
 * A `FOOT_IK` pose modifier: the feet put on the floor a character's floor ray sees (the plane
 * through its last hit along its normal), for slopes and the stairs' smoothing. Each foot's target
 * height is the plane's height under it plus the foot's height over the visual's ground in the
 * pose, never under its height in the rig's rest pose (its ankle over its sole, and its toes', when
 * the rig maps them, over theirs): a foot the pose sinks into the ground is lifted onto it. The
 * pelvis lowers as far as a leg needs to reach its target, at most `maxDrop`, easing there with
 * `dropHalfLife` so a new plane (an edge) doesn't snap it; the legs are bent to their targets by a
 * two-bone solve, and each foot turned from the visual's up toward the floor's normal by its
 * planted share (its clips' `contacts`, as a `FOOT_LOCK` reads them) × the weight. Without a
 * character or a floor hit it does nothing. Run after a `FOOT_LOCK`, a held foot keeps its place on
 * the ground and takes the plane's height. With `floor: 'CASTS'` each foot finds its own floor:
 * rays straight down at its heel, ball and toe tip (the ankle alone without `TOES`), the highest
 * hit its support, so a foot stands on its own step, kerb or rock and turns to its own normal; the
 * plane under each foot eases over `floorHalfLife`, and a foot whose rays miss, or a character
 * without a physics body, takes the floor ray's plane. The casts leave out the characters' colliders
 * and `BODY_ONLY` ones (the physics entry's reserved groups: a ramp the body walks over stairs). On
 * `WORKER_THREAD` a foot's support is a frame old. Bones by role: `HIPS`, each side's `UPPER_LEG`,
 * `LOWER_LEG` and `FOOT`, and each side's `TOES` when the rig has them.
 */
export type AnimFootIkDef = {
  type: 'FOOT_IK';
  /** How much of it applies, 0-1: a number, a numeric or boolean Fact's or Var's name, or an
   * expression over them (default 1; 0 skips it). */
  weight?: number | string;
  /** The seconds its applied weight takes to go from 0 to 1 or back when its value changes,
   * eased linearly, as a layer's (default 0: at once). */
  weightBlendTime?: number;
  /** The layer whose clips' contacts tilt the feet (default the base). */
  layer?: string;
  /** The most the pelvis lowers, metres in the world (default 0.25). */
  maxDrop?: number;
  /** The seconds the pelvis' drop takes to go half the way to where the legs need it (default
   * 0.08). */
  dropHalfLife?: number;
  /** The floor under the feet: `'RAY'` the plane the character's floor ray sees (the default),
   * `'CASTS'` each foot's own rays. */
  floor?: 'RAY' | 'CASTS';
  /** With `'CASTS'`: how far over each point (metres in the world) its ray starts: the highest
   * step a foot finds over where the pose has it (default 0.5). */
  castUp?: number;
  /** With `'CASTS'`: how far under each point (metres in the world) its ray reaches (default the
   * leg's length). */
  castDown?: number;
  /** With `'CASTS'`: the seconds a foot's floor takes to go half the way to a new one (a step's
   * edge, a frame's miss; default 0.05). */
  floorHalfLife?: number;
};

/**
 * An `AIM_YAW` pose modifier: the chest turned about the vertical toward an aim, the spine taking
 * the turn in even shares, so the arms, the neck and the head under it follow and the hips and
 * legs don't. The angle is `yaw` (the aim against the body's facing) less the drift (the visual
 * against the body: a `HOLD` idle's visual left behind), up to `maxAngle`, × the weight × its
 * `layer`'s applied weight, so it eases in and out with an aim layer (`weightBlendTime`). It turns
 * the combined pose, an additive pitch included, so run it after an `ORIENTATION_WARP`, whose
 * chest kept on the facing it turns on. Past `maxAngle` the aim stops following until the body
 * turns: the graph never turns the body. Bones by role: `SPINE_1`, and `SPINE_2` and `SPINE_3`
 * when the rig has them.
 */
export type AnimAimYawDef = {
  type: 'AIM_YAW';
  /** How much of the angle it turns, 0-1: a number, a numeric or boolean Fact's or Var's name,
   * or an expression over them (default 1; 0 skips it). */
  weight?: number | string;
  /** The seconds its applied weight takes to go from 0 to 1 or back when its value changes,
   * eased linearly, as a layer's (default 0: at once). */
  weightBlendTime?: number;
  /** The layer whose applied weight it turns by (default the base, always 1): an aim layer's, so
   * the turn eases in and out with the layer. */
  layer?: string;
  /** The aim against the body's facing, radians, positive left: a numeric Fact's or Var's name
   * (`aimYaw`), or an expression over them. */
  yaw: string;
  /** The largest turn from the visual's facing, degrees, 0-180 (default 90). */
  maxAngle?: number;
};

// p401 D3
/**
 * An IK target a graph declares: a point, or a point and a rotation (`TRANSFORM`, what a
 * `TWO_BONE_IK`'s `matchRotation` turns the end to). The game sets it on an instance with
 * `setAnimationTarget`; a modifier names it. Unset (or set to null), the modifiers naming it do
 * nothing.
 */
export type AnimTargetDef = {
  /** `POINT`: a position; `TRANSFORM`: a position and a rotation. */
  type: 'POINT' | 'TRANSFORM';
};

// p401 D2
/**
 * A `TWO_BONE_IK`'s pole: the side the middle joint (a knee, an elbow) points to. A direction in
 * the visual's frame (the rig's: +z forward, +y up, +x left), or a declared target's position.
 */
export type AnimTwoBonePoleDef =
  | {
      /** A direction in the visual's frame, `[x, y, z]` (a knee's `[0, 0, 1]`: forward). */
      direction: readonly [number, number, number];
    }
  | {
      /** A target's name (one of the graph's `targets`): its position. */
      target: string;
    };

// p401 D2
/**
 * A `TWO_BONE_IK` pose modifier: a limb of three bones (`root`, `mid` below it, `end` below that: a
 * leg's upper leg, lower leg and foot) bent so its end reaches a target, analytically: exact, at a
 * constant cost. The middle joint stays a true hinge: the limb bends in the plane it bends in now
 * (a straight one toward +z), or toward `pole`. Past its reach the limb points straight at the
 * target; `softReach` eases the last of the reach so it never snaps straight. The end keeps its
 * rotation in the visual's frame, or with `matchRotation` takes a `TRANSFORM` target's. Blended by
 * the weight × its layer's applied weight, each bone's rotation from the pose's toward the
 * solve's. A bone between two of the three (a twist bone) keeps its own rotation. Each bone is a
 * role (one of `BONE_ROLES`, through the rig's roles) or else a bone's name in the import, so a
 * rig without roles is solved by its names.
 */
export type AnimTwoBoneIkDef = {
  type: 'TWO_BONE_IK';
  /** How much of it applies, 0-1: a number, a numeric or boolean Fact's or Var's name, or an
   * expression over them (default 1; 0 skips it). */
  weight?: number | string;
  /** The seconds its applied weight takes to go from 0 to 1 or back when its value changes,
   * eased linearly, as a layer's (default 0: at once). */
  weightBlendTime?: number;
  /** The layer whose applied weight it's scaled by (default the base, always 1): a hands layer's,
   * so it eases in and out with the layer. */
  layer?: string;
  /** The limb's top bone (an upper leg, an upper arm): a role or a bone name. */
  root: string;
  /** Its middle bone (a lower leg, a forearm), below `root`: a role or a bone name. */
  mid: string;
  /** Its end (a foot, a hand), below `mid`: a role or a bone name. */
  end: string;
  /** The target the end reaches: one of the graph's `targets`. */
  target: string;
  /** The side the middle joint points to (default: where it points now). */
  pole?: AnimTwoBonePoleDef;
  /** Whether the end takes the target's rotation (a `TRANSFORM` target's; default false: the end
   * keeps its rotation in the visual's frame). */
  matchRotation?: boolean;
  /** The share of the limb's length over which the reach eases toward full extension, 0 to under
   * 1 (default 0: exact; 0.05 eases the last 5 %). */
  softReach?: number;
};

// p401 D2
/**
 * A `CHAIN_IK` pose modifier: a line of bones (`from` down to `to`, each the parent of the next)
 * turned so the tip of its end reaches a target, by `FABRIK` (positions forward and back: free
 * chains, a tentacle, a tail, a spine) or `CCD` (rotations from the end up: mechanical chains, a
 * robot arm's hinges). Each joint is held within its limit, the rig's `*.rig.json`'s `limits` over
 * the humanoid defaults (a hinge, a cone and a twist). Iterates until the tip is within `tolerance`
 * or for `iterations`. Blended by the weight × its layer's applied weight, each bone's rotation
 * from the pose's toward the solve's. Each bone is a role (one of `BONE_ROLES`) or else a bone's
 * name in the import.
 */
export type AnimChainIkDef = {
  type: 'CHAIN_IK';
  /** How much of it applies, 0-1: a number, a numeric or boolean Fact's or Var's name, or an
   * expression over them (default 1; 0 skips it). */
  weight?: number | string;
  /** The seconds its applied weight takes to go from 0 to 1 or back when its value changes,
   * eased linearly, as a layer's (default 0: at once). */
  weightBlendTime?: number;
  /** The layer whose applied weight it's scaled by (default the base, always 1). */
  layer?: string;
  /** The chain's top bone (it turns; its parent doesn't): a role or a bone name. */
  from: string;
  /** The chain's end, `from` or below it: a role or a bone name. */
  to: string;
  /** `FABRIK` for free chains, `CCD` for hinged ones. */
  solver: 'FABRIK' | 'CCD';
  /** The target the tip reaches: one of the graph's `targets`. */
  target: string;
  /** The tip: a point in the end bone's own frame, `[x, y, z]` (a gripper's grip, past a bone
   * with no child), or the name of a socket of the rig (its `*.rig.json`'s `sockets`) on the end
   * bone (default: the end's origin, so the end itself doesn't turn). */
  tip?: readonly [number, number, number] | string;
  /** The most iterations a frame, 1-100 (default 10). */
  iterations?: number;
  /** Done when the tip is this near the target, metres in the rig's units (default 0.001). */
  tolerance?: number;
  /** The largest turn a joint takes in one step, degrees (default 0: any). CCD's damping: it
   * keeps the end from curling first. */
  maxStep?: number;
};

// p402 Phase 3
/** An end a `LIMB_CLAMP` keeps over the floor, by its role (see {@link AnimLimbClampDef}). */
export type AnimLimbClampBone = 'HEAD' | 'LEFT_HAND' | 'RIGHT_HAND' | 'LEFT_FOOT' | 'RIGHT_FOOT';

// p402 Phase 3
/**
 * A `LIMB_CLAMP` pose modifier: the head, the hands and the feet kept over the floor, for the
 * landings, rolls, tumbles and get-ups whose clips, made on flat ground, put them through it. A
 * hand or a foot under its margin is lifted straight up by a two-bone solve on its limb (the
 * upper arm or leg turned, the elbow or knee bent, the end keeping its rotation; a twist bone
 * between keeps its own), its x and z kept unless the limb can't reach, then pulled in toward its
 * shoulder or hip at the height wanted. The head is lifted by turning the neck (the head's parent
 * when the rig has no `NECK`) toward the up, at most 60°. A foot's height is its ankle's and its
 * toes' over their heights in the rig's rest pose, as a `FOOT_IK` keeps them; a hand's is its
 * wrist's, the head's its bone's origin (the skull's base). The floor is the plane the character's
 * floor ray sees (without a character or a hit, nothing), or with `floor: 'CASTS'` each end's own
 * ray straight down (a foot's at its heel, ball and toe tip, as a `FOOT_IK`'s; a miss: no floor
 * within `castDown`, so no lift; the floor ray's plane until its first answer, or without a
 * physics body). A foot takes a casting `FOOT_IK`'s floor instead while that has one. Its weight is the modifier's ×
 * its layer's applied weight × the share of the layer's blend its `states` have, so it fades in
 * and out with them. Bones by role, each limb only when the rig maps all of its bones: `NECK` and
 * `HEAD`, each side's `UPPER_ARM`, `LOWER_ARM` and `HAND`, `UPPER_LEG`, `LOWER_LEG` and `FOOT`,
 * and `TOES`; none is required.
 */
export type AnimLimbClampDef = {
  type: 'LIMB_CLAMP';
  /** How much of it applies, 0-1: a number, a numeric or boolean Fact's or Var's name, or an
   * expression over them (default 1; 0 skips it). */
  weight?: number | string;
  /** The seconds its applied weight takes to go from 0 to 1 or back when its value changes,
   * eased linearly, as a layer's (default 0: at once). */
  weightBlendTime?: number;
  /** The layer whose AnimStates `states` names and whose applied weight it's scaled by (default
   * the base, always 1). */
  layer?: string;
  /** The AnimStates of its layer it applies in: its weight × their share of the layer's blend, so
   * it fades in and out with them (default every AnimState). */
  states?: readonly string[];
  /** The ends it keeps over the floor (default all five). */
  bones?: readonly AnimLimbClampBone[];
  /** The height kept between the floor and an end, metres in the world: one for all, or `{ head,
   * hands, feet }` (default head 0.1 from the skull's base, hands 0.04 from the wrist, feet 0 over
   * their rest heights). */
  margin?: number | { head?: number; hands?: number; feet?: number };
  /** The floor under the ends: `'RAY'` the plane the character's floor ray sees (the default),
   * `'CASTS'` each end's own ray. */
  floor?: 'RAY' | 'CASTS';
  /** With `'CASTS'`: how far over each end (metres in the world) its ray starts: the deepest an
   * end may be through the floor and still find it (default 0.5). */
  castUp?: number;
  /** With `'CASTS'`: how far under each end (metres in the world) its ray reaches: an end higher
   * over any floor isn't clamped (default 1). */
  castDown?: number;
};

// p403 Phase 1
/**
 * A `LOOK_AT` pose modifier: the spine, the neck and the head turned toward a target, each by its
 * share of the turn and within its joint limit (the rig's `*.rig.json`'s `limits` over the humanoid
 * defaults), the eyes taking the rest up to their own limits. The head stays upright: each bone
 * turns about the visual's up toward the target, then up or down. A target past `maxAngle` from the
 * visual's forward is held at that edge (`behind: 'HOLD'`) or let go (`'RELEASE'`, the default).
 * Its own weight eases in over `blendTime` while its target is set and in front, and out while it's
 * unset or let go (the look held where it last was), and the look's direction turns toward the
 * target at most `turnRate`, so a target set, moved or cleared doesn't pop. Its weight is the
 * modifier's × its layer's applied weight × that eased weight. Run after an `AIM_YAW` with
 * `keepChest` naming the aim's layer, a held gun's chest stays on its aim and the neck and head
 * look. Bones by role: `HEAD`, and `SPINE_1`-`SPINE_3`, `NECK`, `LEFT_EYE` and `RIGHT_EYE` when the
 * rig has them (a rig without eyes looks with its head).
 */
export type AnimLookAtDef = {
  type: 'LOOK_AT';
  /** How much of it applies, 0-1: a number, a numeric or boolean Fact's or Var's name, or an
   * expression over them (default 1; 0 skips it). */
  weight?: number | string;
  /** The seconds its applied weight takes to go from 0 to 1 or back when its value changes,
   * eased linearly, as a layer's (default 0: at once). */
  weightBlendTime?: number;
  /** The layer whose applied weight it's scaled by (default the base, always 1). */
  layer?: string;
  /** The target it looks at: one of the graph's `targets` (its position). */
  target: string;
  /** Each bone's share of the turn, 0-1: each spine bone's and the neck's (default 0.1 and 0.25);
   * the head takes the rest, so three spine bones and the neck together are at most 1. A bone held
   * by its limit passes what it couldn't take on to the bones after it. */
  shares?: { spine?: number; neck?: number };
  /** A layer (an aim's) whose applied weight keeps the chest where it is: the spine's shares × (1 −
   * its weight), the neck and the head taking the rest, so the look's chest eases with the layer
   * (default none). */
  keepChest?: string;
  /** The widest the look turns from the visual's forward, degrees, 0-180 (default 100). */
  maxAngle?: number;
  /** A target past `maxAngle`: `'HOLD'` looks at the edge toward it, `'RELEASE'` eases the look out
   * (the default). */
  behind?: 'HOLD' | 'RELEASE';
  /** The seconds its weight takes to ease from 0 to 1 or back (default 0.3). */
  blendTime?: number;
  /** The fastest the look's direction turns, degrees a second (default 360). */
  turnRate?: number;
  /** Whether the eyes take the rest of the turn when the rig maps them (default true). */
  eyes?: boolean;
};

// p403 Phase 2
/**
 * An `AIM_IK` pose modifier: a held item's barrel put exactly on an aim point, after `AIM_YAW` and
 * an additive aim layer have brought it close. The spine is turned by what's left between the
 * barrel's direction and the direction from its muzzle to the point (a yaw about the visual's up
 * and a pitch, in even shares like `AIM_YAW`'s, so the hips and legs stay), at most
 * `maxCorrection`. The barrel is a `TRANSFORM` target the game sets once to the item (its position
 * the muzzle, its +z the barrel): `setAnimationTarget(hero, 'barrel', { entity: pistol, offset })`,
 * or a socket of the rig with an offset. It follows the item between sockets by itself; an item
 * on a bone the spine doesn't move (a holster on the hips), an item not attached to a bone or a
 * world place gives no correction. Its weight is the modifier's × its layer's applied weight, so
 * it eases with an aim layer. Bones by role: `SPINE_1`, and `SPINE_2` and `SPINE_3` when the rig
 * has them.
 */
export type AnimAimIkDef = {
  type: 'AIM_IK';
  /** How much of the correction applies, 0-1: a number, a numeric or boolean Fact's or Var's
   * name, or an expression over them (default 1; 0 skips it). */
  weight?: number | string;
  /** The seconds its applied weight takes to go from 0 to 1 or back when its value changes,
   * eased linearly, as a layer's (default 0: at once). */
  weightBlendTime?: number;
  /** The layer whose applied weight it's scaled by (default the base, always 1): the aim layer's,
   * so it eases in and out with the aim. */
  layer?: string;
  /** The aim point: one of the graph's `targets` (its position). */
  target: string;
  /** The barrel: one of the graph's `TRANSFORM` targets, set to the held item (its position the
   * muzzle, its +z the barrel's direction). */
  barrel: string;
  /** The largest correction, degrees, 0-180 (default 10): the coarse aim gets the barrel near,
   * so a larger miss is the pose's, not this modifier's. */
  maxCorrection?: number;
};

// p404 Phase 4
/**
 * A `HAND_IK`'s wall: its target found by casts, not set by the game. Three rays from the
 * shoulder (the `UPPER_ARM`'s origin), level in the world: the visual's forward, 45° out to the
 * hand's side and out to its side. The nearest hit facing back toward the shoulder is the wall,
 * its plane eased; the hand goes onto it at the shoulder's foot on the plane, moved `along` it
 * toward the visual's forward and the hand's side and `drop` down, the palm (with `tip`, its +z)
 * into the wall and the fingers (its +y) up, turned `fingers` toward `along`'s way. While that
 * place is within `minReach`-`reach` of the arm's length from the shoulder the hand is on the
 * wall: its contact is in the share `weightBlendTime` eases, so it goes on and off the wall
 * eased. The casts are presentation: a frame late on `WORKER_THREAD`, and only on a character
 * that's a physics object.
 */
export type AnimHandWallDef = {
  /** The farthest the hand's place may be from the shoulder, a share of the arm's length, over 0
   * up to 1 (default 0.9; its rays reach it). */
  reach?: number;
  /** The nearest, a share of the arm's length under `reach`: nearer, the body is against the wall
   * and the hand stays off (default 0.35). */
  minReach?: number;
  /** How far under the shoulder's height the hand goes, metres (default 0.1). */
  drop?: number;
  /** How far along the wall from the shoulder's foot on it, toward the visual's forward and the
   * hand's side, metres (default 0.1). */
  along?: number;
  /** The fingers' turn from the wall's up toward `along`'s way, degrees, -90 to 90 (default 30). */
  fingers?: number;
  /** The most the wall's normal may be from the ray back to the shoulder, degrees, over 0 up to
   * 90 (default 60): a wall grazed isn't leaned on. */
  maxAngle?: number;
  /** The wall's plane's ease, its half-life in seconds (default 0.08; 0: at once). */
  halfLife?: number;
  /** How far behind the shoulder the rays start, metres (default 0.1): a wall the shoulder is
   * through is still found. */
  castBack?: number;
};

// p404 Phase 1
/**
 * A `HAND_IK` pose modifier: an arm's hand put on a grip, the two-bone solve of `TWO_BONE_IK` on
 * the side's upper arm, forearm and hand (a twist bone between keeps its own): the off hand on a
 * weapon's handguard, a hand on a carried item's handle, a hand meeting the item it picks up. The
 * target is a `TRANSFORM` the game sets, usually to the item (`{ entity, offset }`: an item on a
 * bone socket is read where the socket holds it this frame), and the hand takes its rotation. With
 * `tip`, a rig socket on the hand, the hand is placed so that socket lands on the target, so the
 * target can be the item itself: the hand's `weaponR` onto the pistol. Its weight is the
 * modifier's × its layer's applied weight × its share: of the layer's blend its `states` have, and
 * with `curve` of its playing clips' `ik` curves of that name at their times, so a clip says when
 * the hand reaches. Or, with `wall` in the target's place, the hand flat on a wall its casts
 * find: a lean on a wall, a stop at one. Bones by role: the side's `UPPER_ARM`,
 * `LOWER_ARM` and `HAND`.
 */
export type AnimHandIkDef = {
  type: 'HAND_IK';
  /** How much of it applies, 0-1: a number, a numeric or boolean Fact's or Var's name, or an
   * expression over them (default 1; 0 skips it). */
  weight?: number | string;
  /** The seconds its applied weight takes to go from 0 to 1 or back when its value changes,
   * eased linearly, as a layer's (default 0: at once); the value is its weight × its `states`'
   * and `curve`'s share, so a switch in or out of its AnimStates eases too (an `INERTIALIZE` one
   * puts the share at 1 or 0 at once), and a curve changing no faster than 1 / this a second is
   * followed exactly. */
  weightBlendTime?: number;
  /** The layer whose applied weight it's scaled by and whose AnimStates and clips `states` and
   * `curve` read (default the base, always 1). */
  layer?: string;
  /** The arm: the side's `UPPER_ARM`, `LOWER_ARM` and `HAND`. */
  side: 'LEFT' | 'RIGHT';
  /** Where the hand (or its `tip`) goes: one of the graph's `targets`, a `TRANSFORM` one unless
   * `matchRotation` is false. Exactly one of it and `wall`. */
  target?: string;
  /** A wall its casts find, in the target's place: the hand (its `tip`, a palm socket) flat on
   * it. Exactly one of it and `target`. */
  wall?: AnimHandWallDef;
  /** A socket of the rig (its `*.rig.json`'s `sockets`) on the hand, its position and rotation:
   * the hand placed so it lands on the target (default the hand bone's origin and frame). On a rig
   * without that socket this modifier stays off (warned), the rest of the graph running. */
  tip?: string;
  /** The side the elbow points to (default: the side the pose bends it to). */
  pole?: AnimTwoBonePoleDef;
  /** Whether the hand takes the target's rotation (default true; false: it keeps its own in the
   * visual's frame, and the target may be a `POINT`). */
  matchRotation?: boolean;
  /** The share of the arm's length over which the reach eases toward full extension, 0 to under
   * 1 (default 0: exact). */
  softReach?: number;
  /** The AnimStates of its layer it applies in: its weight × their share of the layer's blend, so
   * it fades in and out with them (default every AnimState; with `weightBlendTime`, eased). */
  states?: readonly string[];
  /** A name of its layer's clips' `ik` curves (their clip sets'): its weight × their value at the
   * clips' times, by the clips' weights, so it follows the clip (a clip without one counts 0;
   * default none: the curves aren't read). */
  curve?: string;
};

// p405 Phase 1
/**
 * A collider a `SPRING_CHAIN` is kept out of (see {@link AnimSpringChainDef}): a sphere on a bone,
 * or a capsule between two bones (a leg for a tail, the body for a strap).
 */
export type AnimSpringColliderDef = {
  /** The bone it's on: a role (one of `BONE_ROLES`) or else a bone's name. A sphere's centre, or
   * a capsule's first end, is its origin + `offset`. */
  bone: string;
  /** A capsule's second end, its bone's origin: a role or a bone's name (default none: a
   * sphere). */
  end?: string;
  /** Its radius, metres in the world. */
  radius: number;
  /** Its centre (a capsule's first end) from `bone`'s origin, in its own frame, in the rig's units
   * (default `[0, 0, 0]`). */
  offset?: readonly [number, number, number];
};

// p405 Phase 1
/**
 * A `SPRING_CHAIN` pose modifier: a line of bones (a tail, a tentacle, an antenna, a strap) that
 * follows the motion: its points (the bones' origins and the tip) simulated in the world as a
 * verlet chain at a fixed rate, the first held on the pose, the rest swinging under gravity, the
 * wind and the body's motion, damped, kept at their lengths and out of the colliders, and pulled
 * back toward the clip's shape by `stiffness` (0 hangs, 1 is the clip). Each bone is then turned
 * the shortest way toward its next point, its twist kept, within its joint limit (the rig's
 * `*.rig.json`'s `limits` over the humanoid defaults). No physics bodies: presentation on the
 * animation clock, started afresh at a settle, a teleport and weight 0. Blended by the weight ×
 * its layer's applied weight, each bone's rotation from the pose's toward the spring's. Each bone
 * is a role (one of `BONE_ROLES`) or else a bone's name in the import.
 */
export type AnimSpringChainDef = {
  type: 'SPRING_CHAIN';
  /** How much of it applies, 0-1: a number, a numeric or boolean Fact's or Var's name, or an
   * expression over them (default 1; 0 skips it, and its chain starts again at rest). */
  weight?: number | string;
  /** The seconds its applied weight takes to go from 0 to 1 or back when its value changes,
   * eased linearly, as a layer's (default 0: at once). */
  weightBlendTime?: number;
  /** The layer whose applied weight it's scaled by (default the base, always 1). */
  layer?: string;
  /** The chain's top bone: its origin stays on the pose, it and every bone below it to `to`
   * swing (its parent doesn't). A role or a bone name. */
  from: string;
  /** The chain's end, `from` or below it: a role or a bone name. */
  to: string;
  /** The chain's last point: a point in the end bone's own frame, `[x, y, z]`, or the name of a
   * socket of the rig (its `*.rig.json`'s `sockets`) on the end bone (default: the end's first
   * child's origin, else its own segment continued past it). */
  tip?: readonly [number, number, number] | string;
  /** How much the chain keeps the clip's shape, 0-1: each point pulled toward where the clip has
   * it from the point before it by this share a 1/60 s step, a spring that also damps its motion
   * against the point before it (default 0.1: about 2.2 Hz on a 1.25 m chain; 0 hangs, 1 at 60
   * steps a second is the clip). The swing is the same at any `rate`. */
  stiffness?: number;
  /** The share of the points' velocity lost a 1/60 s step, 0-1 (default 0.1). */
  damping?: number;
  /** The gravity on its points, × the app's (`AppConfig.physics.gravity`; default 1). */
  gravity?: number;
  // p405 Phase 3: the app writes the wind for now (its Facts); the weather plan's wind system (p427,
  // `docs/templates/todo-plan-prompts.txt`' "Weather system") is to add a world wind sampled
  // through a kernel seam on top of this key, a scene without it unchanged
  /** The wind's push on its points, m/s² in the world: each a number, a numeric Fact's or Var's
   * name, or an expression over them, read each frame (default none). */
  wind?: { x?: number | string; y?: number | string; z?: number | string };
  /** The chain's thickness against its colliders, metres in the world (default 0). */
  radius?: number;
  /** The spheres and capsules on the rig its points are kept out of (default none). */
  colliders?: readonly AnimSpringColliderDef[];
  /** The steps a second, 10-240 (default 60): the same steps at any frame rate, and about the
   * same swing at any rate (fewer cost less). */
  rate?: number;
};

// p405 Phase 2
/**
 * A `JIGGLE` pose modifier: one bone (an ear, a pouch, a soft part) on a damped spring from its
 * pose, driven by the pose's motion (its parent's, and its own clip's): its origin and its tip
 * simulated in the world as two points at a fixed rate, lagging their places in the pose, pulled
 * back to them by `stiffness`, damped, the origin within `maxOffset` of the pose's and the bone's
 * direction within `maxAngle` of it. The bone is then moved and turned the shortest way onto the
 * points, its twist kept. No physics bodies: presentation on the animation clock, started afresh at
 * a settle, a teleport and weight 0. Blended by the weight × its layer's applied weight. The bone is
 * a role (one of `BONE_ROLES`) or else a bone's name in the import.
 */
export type AnimJiggleDef = {
  type: 'JIGGLE';
  /** How much of it applies, 0-1: a number, a numeric or boolean Fact's or Var's name, or an
   * expression over them (default 1; 0 skips it, and it starts again at rest). */
  weight?: number | string;
  /** The seconds its applied weight takes to go from 0 to 1 or back when its value changes,
   * eased linearly, as a layer's (default 0: at once). */
  weightBlendTime?: number;
  /** The layer whose applied weight it's scaled by (default the base, always 1). */
  layer?: string;
  /** The bone that jiggles (everything under it follows): a role or a bone name. */
  bone: string;
  /** The point whose lag turns it: a point in the bone's own frame, `[x, y, z]`, or the name of a
   * socket of the rig (its `*.rig.json`'s `sockets`) on the bone (default: its first child's
   * origin, else its own segment continued past it). */
  tip?: readonly [number, number, number] | string;
  /** How stiff its spring is, 0-1: its points' acceleration toward their places in the pose, as a
   * share of their distance a 1/60 s step² (default 0.1: a swing of about 3 Hz; about 9.5 ×
   * √stiffness Hz, 1 about 10 Hz). */
  stiffness?: number;
  /** The share of its points' velocity lost a 1/60 s step, 0-1 (default 0.1: a swing about the
   * pose gone in under a second). */
  damping?: number;
  /** How far its origin may move from the pose's, metres in the world (default 0: it only
   * turns). */
  maxOffset?: number;
  /** How far it may turn from the pose's direction, degrees, over 0 to 180 (default 45). */
  maxAngle?: number;
  /** The steps a second, 10-240 (default 60): the same steps at any frame rate. */
  rate?: number;
};

/**
 * A pose modifier: run on the pose the layers made, in the graph's `modifiers` order, before the
 * bones are written. The first five, `LIMB_CLAMP`, `LOOK_AT`, `AIM_IK` and `HAND_IK` name their
 * bones by role (the rig's `*.rig.json`): a rig without one the modifier needs refuses the graph.
 * `TWO_BONE_IK`, `CHAIN_IK`, `SPRING_CHAIN` and `JIGGLE` name theirs by role or bone name.
 */
export type AnimModifierDef =
  | AnimStrideWarpDef
  | AnimOrientationWarpDef
  | AnimFootLockDef
  | AnimFootIkDef
  | AnimAimYawDef
  | AnimTwoBoneIkDef
  | AnimChainIkDef
  | AnimLimbClampDef
  | AnimLookAtDef
  | AnimAimIkDef
  | AnimHandIkDef
  | AnimSpringChainDef
  | AnimJiggleDef;

/** A pose modifier's type (see {@link AnimModifierDef}). */
export type AnimModifierType = AnimModifierDef['type'];

/** An animation graph: its Facts and Vars, its Bone masks and its Body layers, base first. */
export type AnimGraphDef = {
  /** The Facts by name. */
  facts: Readonly<Record<string, AnimFactDef>>;
  /** The Vars by name. */
  vars?: Readonly<Record<string, AnimVarDef>>;
  /** The Bone masks by name. */
  masks?: Readonly<Record<string, BoneMaskDef>>;
  /** The sync groups by name. */
  syncGroups?: Readonly<Record<string, AnimSyncGroupDef>>;
  /** The Body layers, the base first. */
  layers: readonly AnimLayerDef[];
  /** The pose modifiers, in the order they run on the layers' pose. */
  modifiers?: readonly AnimModifierDef[];
  /** The IK targets by name, which the game sets (`setAnimationTarget`) and the IK modifiers
   * reach for. */
  targets?: Readonly<Record<string, AnimTargetDef>>;
  /** The drift's settings: how the visual's yaw eases back and how far it may lag. */
  drift?: AnimDriftDef;
};
