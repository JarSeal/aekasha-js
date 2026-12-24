import { createSeededRandom } from 'aekasha';

// animationShowcase's crowd (p389 Phase 1 section 4), on the front stage outward of the landings
// row: the animation LOD's showcase (p388's, `ANIMATION_LOD_PRESET`, each instance's own, so the
// other rows stay posed every frame), as the animation bench's crowd: a third-person camera at
// head height, ten copies 5-10 m in front of it, the rest within `CROWD_RADIUS` of it, mostly
// ahead, a third anywhere (behind it too, off screen: advanced without a pose every 4th frame),
// seeded, so the same places every visit. Its copies: the Ækasha mannequin, the UAL mannequin and the MPFB human (with its
// distant mesh level), on the toolkit's `humanoidLocomotion` graph without bodies, each standing,
// walking, jogging or jogging out of breath in place (`animationShowcaseCrowd.ts`). Pure.

/** A gait of the crowd: standing, walking, jogging, jogging out of breath (the breath layer) */
export type CrowdGait = 'IDLE' | 'WALK' | 'JOG' | 'JOG_TIRED';

/** A copy of the crowd: its model (an import, its locomotion clip set) and its gait */
export type CrowdCopy = { importId: string; clipSet: string; gait: CrowdGait };

/** How many copies, and their models in turn (two of each mannequin to each MPFB human) */
export const CROWD_COUNT = 60;
const CROWD_MODELS = [
  { importId: 'aekashaMannequin', clipSet: 'humanoidLocomotion' },
  { importId: 'aekashaMannequin', clipSet: 'humanoidLocomotion' },
  { importId: 'ualMannequin', clipSet: 'humanoidLocomotion' },
  { importId: 'ualMannequin', clipSet: 'humanoidLocomotion' },
  { importId: 'mpfbHuman', clipSet: 'humanoidLocomotionMpfb' },
];
const CROWD_GAITS: readonly CrowdGait[] = ['IDLE', 'WALK', 'JOG', 'JOG_TIRED'];

/** The crowd's copies: the models in turn, a gait per five (so every model has every gait) */
export const CROWD_COPIES: readonly CrowdCopy[] = Array.from({ length: CROWD_COUNT }, (_, i) => ({
  ...CROWD_MODELS[i % CROWD_MODELS.length],
  gait: CROWD_GAITS[Math.floor(i / CROWD_MODELS.length) % CROWD_GAITS.length],
}));

/** The camera's place (its z the crowd row's), height and the point it looks at, 12 m ahead */
export const CROWD_CAMERA = { z: 184, height: 2.2, lookAhead: 12, lookHeight: 1 };
/** How far the crowd reaches from the camera, m, and how near it comes */
export const CROWD_RADIUS = 50;
const CROWD_CLEAR = 2;
/** The near ten: in front of the camera, across `CROWD_NEAR_WIDTH` m, `CROWD_NEAR_AHEAD` m ahead */
const CROWD_NEAR = 10;
const CROWD_NEAR_WIDTH = 7;
export const CROWD_NEAR_AHEAD = { min: 5, max: 10 };
/** How far from straight ahead (-z) the copies ahead stand, rad: about the view's half width */
const CROWD_AHEAD_ANGLE = Math.PI / 3;
/** The least gap between two copies, m (a place drawn again up to 50 times) */
export const CROWD_GAP = 1.2;

/** A copy's place on the ground (world x, z) */
export type CrowdPlace = { x: number; z: number };

/**
 * The copies' places, seeded: the first `CROWD_NEAR` in front of the camera, the rest within
 * `CROWD_RADIUS` of it (none within 2 m), two in three of them ahead, the third anywhere (behind
 * the camera too: off screen), each at least `CROWD_GAP` from the others when a place that is can
 * be drawn.
 */
export const getCrowdPlaces = (): CrowdPlace[] => {
  const random = createSeededRandom(389);
  const places: CrowdPlace[] = [];
  const draw = (i: number): CrowdPlace => {
    if (i < CROWD_NEAR) {
      return {
        x: -CROWD_NEAR_WIDTH / 2 + CROWD_NEAR_WIDTH * random(),
        z:
          CROWD_CAMERA.z -
          CROWD_NEAR_AHEAD.min -
          (CROWD_NEAR_AHEAD.max - CROWD_NEAR_AHEAD.min) * random(),
      };
    }
    const radius = CROWD_CLEAR + (CROWD_RADIUS - CROWD_CLEAR) * Math.sqrt(random());
    // Two in three ahead of the camera (within `CROWD_AHEAD_ANGLE` of -z), the rest anywhere
    const isAhead = i % 3 !== 0;
    const angle = isAhead
      ? -Math.PI / 2 + (2 * random() - 1) * CROWD_AHEAD_ANGLE
      : random() * Math.PI * 2;
    return { x: Math.cos(angle) * radius, z: CROWD_CAMERA.z + Math.sin(angle) * radius };
  };
  const isClear = (place: CrowdPlace) =>
    places.every(({ x, z }) => Math.hypot(x - place.x, z - place.z) >= CROWD_GAP);
  for (let i = 0; i < CROWD_COUNT; i++) {
    let place = draw(i);
    for (let tries = 0; tries < 50 && !isClear(place); tries++) place = draw(i);
    places.push(place);
  }
  return places;
};
