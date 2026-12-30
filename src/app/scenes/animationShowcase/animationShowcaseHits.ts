import type { LocomotionStance } from './animationShowcaseStances';

// animationShowcase's locomotion row's hits and breath (p386 Phase 5), on the frame clock as its
// actions (`animationShowcaseActions.ts`; a look: nothing here pushes a body). Per stance turn a
// list of hits at times into it, round the directions and the areas, over the idle, the gestures,
// the aim, the shots, the reload and the carried items, some while another hit plays; each comes
// from a side of the world, marked by a dart pointing at the body. The breath: each copy's
// `exertion` rising while it sprints and falling after, or held by
// `?animationShowcaseExertion=<0-1>`.

/** A name of the toolkit graph's `hitArea` Fact */
export type HitArea = 'CHEST' | 'HEAD' | 'STOMACH' | 'LEFT_SHOULDER' | 'RIGHT_SHOULDER';

/** A hit at a time into a stance's turn: where it lands, the side of the world it comes from
 * (degrees from +z, the camera the standing bodies face, positive toward +x, their left) and its
 * strength (the `hitStrength` Fact, 1 by default) */
export type ShowcaseHit = { at: number; area: HitArea; from: number; strength?: number };

/** Each stance turn's hits (their `at` within its `LOCOMOTION_STANCE_SECONDS`), the first at 4 s or
 * later: past the scene runner's probes at 2 s, and none by the throw's (`locomotionActions`, 13 s
 * into the unarmed turn) */
export const LOCOMOTION_HITS: Readonly<Record<LocomotionStance, readonly ShowcaseHit[]>> = {
  // Round the chest, the last two one over the other; then over the throw, the dance and at rest
  UNARMED: [
    { at: 4.6, area: 'CHEST', from: 0 },
    { at: 6, area: 'CHEST', from: 90 },
    { at: 7.6, area: 'CHEST', from: 180 },
    { at: 9, area: 'HEAD', from: 0 },
    { at: 10.5, area: 'CHEST', from: -90 },
    { at: 10.65, area: 'CHEST', from: 90 },
    { at: 13.5, area: 'CHEST', from: 45 },
    { at: 17.5, area: 'STOMACH', from: 0 },
    { at: 20.2, area: 'LEFT_SHOULDER', from: 0 },
  ],
  // Over the aim, the reload, between two shots, and the aim again
  PISTOL: [
    { at: 4.4, area: 'CHEST', from: 0 },
    { at: 5.8, area: 'RIGHT_SHOULDER', from: 0 },
    { at: 7.7, area: 'CHEST', from: 90 },
    { at: 8.6, area: 'HEAD', from: 180 },
    { at: 11.1, area: 'STOMACH', from: 0 },
  ],
  // The crate in both hands
  CARRY: [
    { at: 5, area: 'CHEST', from: 0 },
    { at: 6, area: 'LEFT_SHOULDER', from: 180 },
    { at: 7.5, area: 'CHEST', from: -90 },
    { at: 8.8, area: 'STOMACH', from: 0 },
    { at: 10.3, area: 'CHEST', from: 0, strength: 0.4 },
  ],
  // The lantern in the right, and over the free hand's gesture
  CARRY_ONE_HAND: [
    { at: 5.5, area: 'CHEST', from: 180 },
    { at: 6.3, area: 'RIGHT_SHOULDER', from: 0 },
    { at: 8, area: 'HEAD', from: -90 },
    { at: 9.8, area: 'STOMACH', from: 0 },
    { at: 11, area: 'CHEST', from: 90 },
  ],
  // The rifle shouldered: over the aim, the reload and a shot
  RIFLE: [
    { at: 6.6, area: 'CHEST', from: 0 },
    { at: 8.2, area: 'RIGHT_SHOULDER', from: 0 },
    { at: 10.05, area: 'CHEST', from: -90 },
  ],
};

/** The dart marking a hit: its middle's distance from the body's axis (m), how long it shows (s),
 * and its height over the body's centre by area (m; the 1.8 m capsule's, 0.9 m up) */
export const HIT_DART = {
  distance: 1,
  seconds: 0.3,
  heights: { CHEST: 0.4, HEAD: 0.72, STOMACH: 0.15, LEFT_SHOULDER: 0.5, RIGHT_SHOULDER: 0.5 },
} as const;

/**
 * Where a hit's dart is against the body, into `out` (world axes, m).
 * @returns `out`
 */
export const writeHitDartOffset = <T extends { x: number; y: number; z: number }>(
  { area, from }: ShowcaseHit,
  out: T
): T => {
  const angle = (from * Math.PI) / 180;
  out.x = HIT_DART.distance * Math.sin(angle);
  out.y = HIT_DART.heights[area];
  out.z = HIT_DART.distance * Math.cos(angle);
  return out;
};

/** The areas' words on the copies' labels */
export const HIT_AREA_LABELS: Readonly<Record<HitArea, string>> = {
  CHEST: 'chest',
  HEAD: 'head',
  STOMACH: 'stomach',
  LEFT_SHOULDER: 'left shoulder',
  RIGHT_SHOULDER: 'right shoulder',
};

/** A copy's exertion: the speed from which it counts as sprinting (m/s; the script's sprint is
 * 8.25, its jog 5.36), and how long a sprint takes from 0 to 1 and a rest back (s) */
export const EXERTION = { sprintSpeed: 7, riseSeconds: 4, fallSeconds: 8 } as const;

/** A copy's exertion `dt` later (s), at a body speed (m/s): toward 1 sprinting, else toward 0 */
export const stepExertion = (exertion: number, speed: number, dt: number) =>
  speed >= EXERTION.sprintSpeed
    ? Math.min(1, exertion + dt / EXERTION.riseSeconds)
    : Math.max(0, exertion - dt / EXERTION.fallSeconds);

/**
 * `?animationShowcaseExertion=<0-1>`'s exertion, held for the whole visit in place of the sprints'
 * (clamped), or null without one or for a value that isn't a number.
 */
export const parseHeldExertion = (value: string | null): number | null => {
  if (value === null || value.trim() === '') return null;
  const exertion = Number(value);
  return Number.isFinite(exertion) ? Math.min(1, Math.max(0, exertion)) : null;
};
