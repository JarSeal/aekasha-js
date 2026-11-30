// The text showcase's Labels station (p394 Phase 1): labels (`createLabel`, on `aekasha/text`) on
// a static crate, a moving platform and a falling physics box, each with a leader down to it, and
// two labels behind a wall side by side, one depth tested and one on top. Its own module: the
// stations' file is long enough, and this one has physics bodies (made last in the scene, so the
// other stations' order is unchanged).
import { existsOrThrow, getMeshByAppId, type ECSWorld } from 'aekasha';
import { createPhysicsEntity } from 'aekasha/physics';
import { createLabel, createText } from 'aekasha/text';
import { createMovingPlatform } from 'aekasha/toolkit/ecs';
import {
  createTextShowcaseBox,
  TEXT_SHOWCASE_COLORS as COLORS,
  TEXT_SHOWCASE_FONTS,
} from './textShowcaseStations';

/** Each thing's place across the station, metres from its centre on x */
const PLACE = {
  crate: -3.5,
  drop: -1.6,
  platform: 0.15,
  wall: 2.55,
  depthPost: 1.5,
  nonePost: 3.6,
};
/** The box's drop: its height, its size, and the cycle (4 s) that drops it again. At step 0 the
 * cycle is at `startSteps`, so at the scene runner's frozen step (120) the box is 35 steps into a
 * fall, tumbling, its label and leader following it, the label below the horizon (over the bright
 * sky a plate reads paler: the blend is before the tone mapping) */
const DROP = { y: 2.8, size: 0.7, cycleSteps: 240, startSteps: 155 };
/** The box's tilt and spin at each drop: the same every time, so its tumble is too */
const DROP_ROTATION = { x: 0.2588, y: 0, z: 0, w: 0.9659 }; // 30° about x
const DROP_SPIN = { x: 1, y: 1.5, z: -2 };
const ZERO = { x: 0, y: 0, z: 0 };
/** The platform's run on z (toward the camera and away, 3 s each way): its label keeps its 14 px */
const PLATFORM = { y: 0.15, nearZ: 2, farZ: -2.5, legMs: 3000 };
/** The wall the two posts stand behind: from the station's camera it hides the depth-tested
 * label's lower half */
const WALL = { width: 3.6, height: 1.97, z: 1.5 };
const POST = { height: 1, z: -0.5 };

/**
 * Labels: on a crate (its label fading out from 15 to 30 m), a platform moving to and from the
 * camera and a box dropped every 4 s (all three with a leader), and a label behind a wall with
 * `occlusion: 'DEPTH'` beside one with `'NONE'`.
 * @returns the step system's work: drops the box again at each cycle's start
 */
export const createLabelsStationAsync = async (x: number, world: ECSWorld) => {
  const crateId = createTextShowcaseBox(
    'LabelsCrate',
    { x: 1, y: 1, z: 1 },
    { x: x + PLACE.crate, y: 0.5, z: 0 },
    '#8a6a45'
  );
  // #region text-labels (shown in the Hub: features/text, "Labels")
  createLabel({
    text: 'Crate',
    font: TEXT_SHOWCASE_FONTS.SANS,
    target: crateId, // follows the entity's position
    offset: { x: 0, y: 1.1, z: 0 }, // metres above its centre, along the world's up
    fade: { near: 15, far: 30 },
    leader: true, // a line from the crate's centre to the plate's bottom edge
  });
  // #endregion text-labels

  // The falling box: a dynamic body on a plinth, dropped again from the step system
  const plinthId = createTextShowcaseBox(
    'LabelsPlinth',
    { x: 1.4, y: 0.1, z: 2.4 },
    { x: x + PLACE.drop, y: 0.05, z: 0 },
    COLORS.line
  );
  await createPhysicsEntity({
    colliders: { type: 'BOX', friction: 0.8 },
    body: { rigidType: 'FIXED', translation: { x: x + PLACE.drop, y: 0.05, z: 0 } },
    target: plinthId,
  });
  const dropAt = { x: x + PLACE.drop, y: DROP.y, z: 0 };
  const boxId = createTextShowcaseBox(
    'LabelsBox',
    { x: DROP.size, y: DROP.size, z: DROP.size },
    dropAt,
    COLORS.marker
  );
  await createPhysicsEntity({
    colliders: { type: 'BOX', friction: 0.8, restitution: 0.3 },
    body: { rigidType: 'DYNAMIC', translation: dropAt, rotation: DROP_ROTATION, angvel: DROP_SPIN },
    target: boxId,
  });
  // Above the box whichever way it turns (`follow: 'POSITION'`)
  createLabel({
    text: 'Falling box',
    font: TEXT_SHOWCASE_FONTS.SANS,
    target: boxId,
    offset: { x: 0, y: 0.75, z: 0 },
    leader: true,
  });

  // The platform: the toolkit's moving platform (a kinematic body) on a run toward the camera
  const platformAppId = 'textShowcaseLabelsPlatform';
  createTextShowcaseBox(
    'LabelsPlatform',
    { x: 1.2, y: 0.2, z: 1.2 },
    { x: x + PLACE.platform, y: PLATFORM.y, z: PLATFORM.nearZ },
    COLORS.cool
  );
  const platform = await createMovingPlatform({
    id: 'textShowcaseLabels',
    shape: {
      mesh: existsOrThrow(
        getMeshByAppId(platformAppId),
        `Could not find the platform "${platformAppId}".`
      ),
    },
    physicsParams: [{ collider: { type: 'BOX' }, rigidBody: { rigidType: 'POS_BASED' } }],
    points: [
      { pos: { x: x + PLACE.platform, y: PLATFORM.y, z: PLATFORM.nearZ }, dur: PLATFORM.legMs },
      { pos: { x: x + PLACE.platform, y: PLATFORM.y, z: PLATFORM.farZ }, dur: PLATFORM.legMs },
    ],
  });
  createLabel({
    text: 'Platform',
    font: TEXT_SHOWCASE_FONTS.SANS,
    target: platform.entityId,
    offset: { x: 0, y: 0.7, z: 0 },
    leader: true,
  });

  createOcclusionPair(x);

  return (step: number) => {
    const place = (step + DROP.startSteps) % DROP.cycleSteps;
    if (place !== 0) return;
    const body = world.getRigidBody(boxId);
    if (!body) return;
    body.setTranslation(dropAt, false);
    body.setRotation(DROP_ROTATION, false);
    body.setLinvel(ZERO, false);
    body.setAngvel(DROP_SPIN, true);
  };
};

/** Two posts behind a wall, each labelled at the same height: the depth-tested label is cut by
 * the wall's top, the other drawn over it */
const createOcclusionPair = (x: number) => {
  createTextShowcaseBox(
    'LabelsWall',
    { x: WALL.width, y: WALL.height, z: 0.2 },
    { x: x + PLACE.wall, y: WALL.height / 2, z: WALL.z },
    '#6d655a'
  );
  const pairs = [
    { post: PLACE.depthPost, occlusion: 'DEPTH' as const },
    { post: PLACE.nonePost, occlusion: 'NONE' as const },
  ];
  pairs.forEach(({ post, occlusion }) => {
    createTextShowcaseBox(
      `LabelsPost${occlusion}`,
      { x: 0.12, y: POST.height, z: 0.12 },
      { x: x + post, y: POST.height / 2, z: POST.z },
      COLORS.marker
    );
    // #region text-label-occlusion (shown in the Hub: features/text, "Labels")
    createLabel({
      text: 'Behind',
      font: TEXT_SHOWCASE_FONTS.SANS,
      position: { x: x + post, y: POST.height, z: POST.z }, // a point, no target
      offset: { x: 0, y: 0.6, z: 0 },
      occlusion, // 'DEPTH': hidden by what's in front; 'NONE': always drawn
    });
    // #endregion text-label-occlusion
    // Its occlusion on the wall's face
    createText({
      text: `'${occlusion}'`,
      font: TEXT_SHOWCASE_FONTS.MONO,
      size: 0.22,
      color: COLORS.accent,
      position: { x: x + post, y: WALL.height - 0.65, z: WALL.z + 0.11 },
    });
  });
  createText({
    text: 'occlusion',
    font: TEXT_SHOWCASE_FONTS.MONO,
    size: 0.22,
    color: COLORS.title,
    position: { x: x + PLACE.wall, y: WALL.height - 0.3, z: WALL.z + 0.11 },
  });
};
