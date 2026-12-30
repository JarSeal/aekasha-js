// animationShowcase's locomotion row's stances (p386 Phase 2): the toolkit graph's `stance` Fact
// on the frame clock, a look independent of the legs' script, so each stance is seen over every
// kind of leg as the two run past each other (p386 Phase 4: the carries got and left by their
// actions, `animationShowcaseActions.ts`). Round the five in turn: the pistol's draw from
// unarmed, its holster then the two-hand carry (a switch from one stance to another), the carry to
// the one-hand carry (the free arm the base's), its put-down then the rifle's draw from the back
// (p404 Phase 5: last, so the other turns keep their times), and its holster back to unarmed.

/** A stance the row shows: a name of the toolkit graph's `stance` Fact */
export type LocomotionStance = 'UNARMED' | 'PISTOL' | 'CARRY' | 'CARRY_ONE_HAND' | 'RIFLE';

/** The stances in their turn */
export const LOCOMOTION_STANCES: readonly LocomotionStance[] = [
  'UNARMED',
  'PISTOL',
  'CARRY',
  'CARRY_ONE_HAND',
  'RIFLE',
];

/** How long each stance holds, s: the unarmed turn's seven actions (p386 Phase 4,
 * `animationShowcaseActions.ts`) take longer than the others' */
export const LOCOMOTION_STANCE_SECONDS: Readonly<Record<LocomotionStance, number>> = {
  UNARMED: 21,
  PISTOL: 12,
  CARRY: 12,
  CARRY_ONE_HAND: 12,
  RIFLE: 12,
};

/** A stance's word on the copies' labels (none unarmed) */
export const LOCOMOTION_STANCE_LABELS: Readonly<Record<LocomotionStance, string>> = {
  UNARMED: '',
  PISTOL: 'pistol',
  CARRY: 'carry',
  CARRY_ONE_HAND: 'one-hand carry',
  RIFLE: 'rifle',
};

/** A round of the stances, s */
const ROUND_SECONDS = LOCOMOTION_STANCES.reduce(
  (sum, stance) => sum + LOCOMOTION_STANCE_SECONDS[stance],
  0
);

/** A stance's turn: its stance, its number from the visit's first (0) and the seconds into it */
export type LocomotionTurn = { stance: LocomotionStance; turn: number; into: number };

/**
 * The row's turn `seconds` into the visit: round `LOCOMOTION_STANCES`, each for its
 * `LOCOMOTION_STANCE_SECONDS`, from `PISTOL` when `isArmedFirst` (`?animationShowcaseArmed=true`),
 * else from `UNARMED`; `held` (`?animationShowcaseStance=<name>`) one stance's turn over and over.
 */
export const getLocomotionTurn = (
  seconds: number,
  isArmedFirst: boolean,
  held: LocomotionStance | null = null
): LocomotionTurn => {
  const t = Math.max(0, seconds);
  if (held) {
    const length = LOCOMOTION_STANCE_SECONDS[held];
    return { stance: held, turn: Math.floor(t / length), into: t % length };
  }
  const first = isArmedFirst ? 1 : 0;
  const rounds = Math.floor(t / ROUND_SECONDS);
  let into = t - rounds * ROUND_SECONDS;
  // The last turn takes what a round's rounding leaves
  for (let i = 0; i < LOCOMOTION_STANCES.length - 1; i++) {
    const stance = LOCOMOTION_STANCES[(first + i) % LOCOMOTION_STANCES.length];
    if (into < LOCOMOTION_STANCE_SECONDS[stance]) {
      return { stance, turn: rounds * LOCOMOTION_STANCES.length + i, into };
    }
    into -= LOCOMOTION_STANCE_SECONDS[stance];
  }
  const last = LOCOMOTION_STANCES.length - 1;
  return {
    stance: LOCOMOTION_STANCES[(first + last) % LOCOMOTION_STANCES.length],
    turn: rounds * LOCOMOTION_STANCES.length + last,
    into,
  };
};

/**
 * The row's stance `seconds` into the visit (`getLocomotionTurn`'s).
 */
export const getLocomotionStance = (seconds: number, isArmedFirst: boolean): LocomotionStance =>
  getLocomotionTurn(seconds, isArmedFirst).stance;

/**
 * `?animationShowcaseStance=<name>`'s stance, held for the whole visit in place of the clock (a
 * stance seen over every leg of the script), or null for a name that isn't one.
 */
export const parseHeldStance = (value: string | null): LocomotionStance | null =>
  LOCOMOTION_STANCES.find((stance) => stance === value) ?? null;

// p386 Phase 3: the pistol's aim
/** Each copy's aim target against its body: its distance on the ground (m), its height at a pitch
 * of 0 over the body's centre (m: the place is the capsule's centre, `bodyCentre` over its feet, the
 * showcase's 1.8 m capsule's half; 0.5 over it is about the chest), its yaw's swing either way from the world's +z (the camera, which
 * the script mostly faces the bodies to) and its pitch's centre and swing (degrees), each on a
 * period of its own (s), so the two meet in every combination over the legs */
export const AIM_TARGET = {
  distance: 4,
  bodyCentre: 0.9,
  height: 0.5,
  yawSwing: 70,
  yawPeriod: 9,
  pitchCentre: 12,
  pitchSwing: 30,
  pitchPeriod: 5.5,
} as const;

/**
 * Where a copy's aim target is against its body `seconds` into the visit, into `out` (world axes,
 * m): `AIM_TARGET`'s sweep, its yaw from +z positive toward +x, mirrored (toward -x) for the copy
 * that runs its script mirrored.
 * @returns `out`
 */
export const writeAimTargetOffset = <T extends { x: number; y: number; z: number }>(
  seconds: number,
  isMirrored: boolean,
  out: T
): T => {
  const t = Math.max(0, seconds);
  const radians = Math.PI / 180;
  const yaw = AIM_TARGET.yawSwing * Math.sin((2 * Math.PI * t) / AIM_TARGET.yawPeriod) * radians;
  const pitch =
    (AIM_TARGET.pitchCentre +
      AIM_TARGET.pitchSwing * Math.sin((2 * Math.PI * t) / AIM_TARGET.pitchPeriod)) *
    radians;
  out.x = AIM_TARGET.distance * Math.sin(yaw) * (isMirrored ? -1 : 1);
  out.y = AIM_TARGET.height + AIM_TARGET.distance * Math.tan(pitch);
  out.z = AIM_TARGET.distance * Math.cos(yaw);
  return out;
};
