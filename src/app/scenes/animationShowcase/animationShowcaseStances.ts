// animationShowcase's locomotion row's stances (p386 Phase 2): the toolkit graph's `stance` Fact
// on the frame clock, a look independent of the legs' script, so each stance is seen over every
// kind of leg as the two run past each other. Round the four in turn: the pistol's draw from
// unarmed, its holster then the two-hand carry (a switch from one stance to another), the carry to
// the one-hand carry (the free arm the base's), and that back to unarmed.

/** A stance the row shows: a name of the toolkit graph's `stance` Fact */
export type LocomotionStance = 'UNARMED' | 'PISTOL' | 'CARRY' | 'CARRY_ONE_HAND';

/** The stances in their turn */
export const LOCOMOTION_STANCES: readonly LocomotionStance[] = [
  'UNARMED',
  'PISTOL',
  'CARRY',
  'CARRY_ONE_HAND',
];

/** How long each stance holds, s */
export const LOCOMOTION_STANCE_SECONDS = 12;

/** A stance's word on the copies' labels (none unarmed) */
export const LOCOMOTION_STANCE_LABELS: Readonly<Record<LocomotionStance, string>> = {
  UNARMED: '',
  PISTOL: 'pistol',
  CARRY: 'carry',
  CARRY_ONE_HAND: 'one-hand carry',
};

/**
 * The row's stance `seconds` into the visit: round `LOCOMOTION_STANCES`, from `PISTOL` when
 * `isArmedFirst` (`?animationShowcaseArmed=true`), else from `UNARMED`.
 */
export const getLocomotionStance = (seconds: number, isArmedFirst: boolean): LocomotionStance => {
  const turn =
    Math.floor(Math.max(0, seconds) / LOCOMOTION_STANCE_SECONDS) + (isArmedFirst ? 1 : 0);
  return LOCOMOTION_STANCES[turn % LOCOMOTION_STANCES.length];
};
