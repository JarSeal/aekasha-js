import type { LocomotionStance } from './animationShowcaseStances';

// animationShowcase's locomotion row's actions (p386 Phase 4): per stance turn
// (`animationShowcaseStances.ts`' clock) a list of requests at times into it, on the frame clock
// (a look: `requestAnimationAction`, whose `wait` is the input buffer), and the carries' ways in and
// out, which the row requests at a turn's start when the stance it's going to is a carry or the
// one it holds isn't. On the moving legs the full-body actions are refused or cut (they play from
// idle alone); `?animationShowcaseLegs=hold` keeps the bodies standing, so every one plays.

/** A request at a time into a stance's turn: an action (`requestAnimationAction`, with its wait),
 * or a plain trigger (`stopAction`: set as a Fact, nothing told) */
export type ShowcaseActionRequest = {
  at: number;
  action?: string;
  trigger?: string;
  wait?: number;
};

/** A gesture's or a body action's buffer, s: asked a little early, taken when it can play */
const WAIT = 0.5;
/** A shot's buffer, s: under the next shot's time */
const SHOT_WAIT = 0.3;

/** Each stance turn's requests (their `at` within its `LOCOMOTION_STANCE_SECONDS`) */
export const LOCOMOTION_ACTIONS: Readonly<
  Record<LocomotionStance, readonly ShowcaseActionRequest[]>
> = {
  // After the one-hand carry's put-down (about 2 s; none on the visit's first turn): the gestures,
  // then the full-body ones, the dance stopped by the trigger. The first at 2.5 s: the scene runner's
  // probe at 2 s sees the row standing
  UNARMED: [
    { at: 2.5, action: 'interact', wait: WAIT },
    { at: 5, action: 'yes', wait: WAIT },
    { at: 8, action: 'no', wait: WAIT },
    { at: 11, action: 'take', wait: WAIT },
    { at: 12.5, action: 'throw', wait: WAIT },
    { at: 14.5, action: 'interactLow', wait: WAIT },
    { at: 16.5, action: 'dance', wait: WAIT },
    { at: 19.5, trigger: 'stopAction' },
  ],
  // After the draw (1 s): shots, a reload, shots, the left hand off the grip and back (an interact).
  // The first at 3 s: `?animationShowcaseArmed=true`'s probe sees the pistol idle
  PISTOL: [
    { at: 3, action: 'fire', wait: SHOT_WAIT },
    { at: 3.4, action: 'fire', wait: SHOT_WAIT },
    { at: 3.8, action: 'fire', wait: SHOT_WAIT },
    { at: 5, action: 'reload', wait: WAIT },
    { at: 7.2, action: 'fire', wait: SHOT_WAIT },
    { at: 7.6, action: 'fire', wait: SHOT_WAIT },
    { at: 8, action: 'fire', wait: SHOT_WAIT },
    { at: 9, action: 'interact', wait: WAIT },
  ],
  // After the pick-up: a gesture refused under the crate (its label shows it)
  CARRY: [{ at: 7, action: 'interact' }],
  // After the crate's put-down and the lantern's pick-up (about 4.5 s): the free hand's gesture
  CARRY_ONE_HAND: [{ at: 7, action: 'yes', wait: WAIT }],
};

/**
 * Whether a request (or a hit, `animationShowcaseHits.ts`) is due between two times into its turn: `from` < `at` ≤ `to` (a turn's first
 * frame from -1).
 */
export const isActionDue = ({ at }: { at: number }, from: number, to: number) =>
  at > from && at <= to;

/** A carry's item */
export type CarryItem = 'crate' | 'lantern';

/** A carry's way in and out: its item, its actions, its pick-up's and put-down's clips (their
 * `grip` and `release` notifies), the rig's sockets that hold its item from the grip and in the
 * carry's idle, and the item's half height (it stands on the floor) */
export type CarryWay = {
  stance: 'CARRY' | 'CARRY_ONE_HAND';
  item: CarryItem;
  pickUp: string;
  putDown: string;
  pickUpClip: string;
  putDownClip: string;
  gripSocket: string;
  holdSocket: string;
  halfHeight: number;
  /** Where the right hand takes the item, in its frame (m; +x its left): the graph's `itemHandle`
   * target on the floor (the crate's right handle, at its side's centre) */
  handle: { x: number; y: number; z: number };
  /** How far under its socket the item hangs in the carry's idle, m: the clips carry it at the
   * socket (on the floor at the grip), so the hang comes in over `CARRY_HANG_SECONDS` after the grip
   * and goes over as long from the put-down's start (the lantern by its handle) */
  hang: number;
};

/** The carries' ways, by their stance: the crate rides the right hand (`carryFrontR`) from the grip
 * to the pick-up's end and from the put-down's start (the clips' hands hold it), the chest
 * (`carryFront`, the same place in the idle) in the idle; the lantern is in the right hand
 * throughout */
export const CARRY_WAYS: Readonly<Record<'CARRY' | 'CARRY_ONE_HAND', CarryWay>> = {
  CARRY: {
    stance: 'CARRY',
    item: 'crate',
    pickUp: 'pickUpCarry',
    putDown: 'putDownCarry',
    pickUpClip: 'PickUp_Carry',
    putDownClip: 'PutDown_Carry',
    gripSocket: 'carryFrontR',
    holdSocket: 'carryFront',
    halfHeight: 0.15,
    handle: { x: -0.19, y: 0, z: 0 },
    hang: 0,
  },
  CARRY_ONE_HAND: {
    stance: 'CARRY_ONE_HAND',
    item: 'lantern',
    pickUp: 'pickUpCarryOneHand',
    putDown: 'putDownCarryOneHand',
    pickUpClip: 'PickUp_Lantern',
    putDownClip: 'PutDown_Lantern',
    gripSocket: 'carryR',
    holdSocket: 'carryR',
    halfHeight: 0.1,
    handle: { x: 0, y: 0, z: 0 },
    hang: 0.14,
  },
};

/** How long an item's hang takes to come in after a pick-up's grip and to go from a put-down's
 * start, s: the lantern's grip to its pick-up's end, and its put-down's start to its release */
export const CARRY_HANG_SECONDS = 1.1;

/**
 * An item's share of its hang (0 at its socket, 1 hanging) `seconds` after a pick-up's grip or a
 * put-down's start (`isPutting`), eased in and out.
 */
export const getCarryHangShare = (seconds: number, isPutting: boolean) => {
  const t = Math.min(1, Math.max(0, seconds / CARRY_HANG_SECONDS));
  const eased = t * t * (3 - 2 * t);
  return isPutting ? 1 - eased : eased;
};

/** A pick-up's wait, s: past a pistol's holster (1.23 s), which a switch to a carry plays first */
export const PICK_UP_WAIT = 2;
/** A put-down's wait, s */
export const PUT_DOWN_WAIT = 1;

/** A carry's way for a stance, null for one that isn't a carry */
export const getCarryWay = (stance: LocomotionStance): CarryWay | null =>
  stance === 'CARRY' || stance === 'CARRY_ONE_HAND' ? CARRY_WAYS[stance] : null;

/** Where each copy's items stand on the floor for its pick-up, in its visual's frame (m; x left,
 * z ahead): where its hands take them at the grip (p386 Phase 4 section 2, through each rig's
 * sockets; the MPFB human's hands, longer for its height, take them nearer) */
export const CARRY_FLOOR_PLACES: Readonly<
  Record<string, Readonly<Record<CarryItem, { x: number; z: number }>>>
> = {
  animationShowcaseLocomotion: { crate: { x: 0, z: 0.65 }, lantern: { x: -0.15, z: 0.55 } },
  animationShowcaseLocomotionMpfb: {
    crate: { x: 0, z: 0.525 },
    lantern: { x: -0.155, z: 0.421 },
  },
};

/** The thrown ball's presentation arc from the hand at the throw's `release` (not a body: a look),
 * its speeds ahead and up (m/s), its fall (m/s²) and how long it shows (s) */
export const THROW_ARC = { ahead: 6, up: 3, gravity: 9.81, seconds: 1 } as const;

/**
 * The ball's offset from where it left the hand `seconds` after the release, into `out`: `ahead`
 * along the thrower's forward and `up` (m).
 * @returns `out`
 */
export const writeThrowArc = <T extends { ahead: number; up: number }>(seconds: number, out: T) => {
  const t = Math.max(0, seconds);
  out.ahead = THROW_ARC.ahead * t;
  out.up = THROW_ARC.up * t - 0.5 * THROW_ARC.gravity * t * t;
  return out;
};

/** An action event's words for a copy's label: `throw START`, `fire REFUSED` */
export const describeActionEvent = (type: string, action: string) => `${action} ${type}`;
