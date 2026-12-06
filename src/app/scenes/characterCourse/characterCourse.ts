import {
  createGeometry,
  createMeshEntity,
  existsOrThrow,
  getCameraByAppId,
  getECSWorld,
  getEntityIdByAppId,
  getGroupByAppId,
  getLoaderStatusUpdater,
  getMaterial,
  getMaterialVariant,
  lwarn,
  registerOnSceneEnter,
} from 'aekasha';
import { createPhysicsEntity } from 'aekasha/physics';
import { SunShadowFitComponentType, createFollowObjectCameraRig } from 'aekasha/toolkit/ecs';
import { COURSE_STATIONS, type CourseMaterials } from './courseStations';

export const SCENE_CHARACTER_COURSE_META = {
  id: 'characterCourse',
};

/** The stations' lanes: station i's at x = i × this, each running North (-Z) from z ≈ 4. */
const LANE_SPACING = 10;
/** The ground: a thin box, its top at y = 0, under every lane. */
const GROUND = { width: COURSE_STATIONS.length * LANE_SPACING + 40, depth: 60, thickness: 0.2 };
const GROUND_CENTER_X = ((COURSE_STATIONS.length - 1) * LANE_SPACING) / 2;
const SUN_APP_ID = 'characterCourseSun';
/** The hand-test player's visual (`beakedCapsule`'s root): its entity is the character's */
const PLAYER_VISUAL_APP_ID = 'characterVisual-coursePlayer';

const getCourseMaterials = (): CourseMaterials => ({
  grid: existsOrThrow(getMaterial('triplanarGrid'), 'Could not find the triplanarGrid material.'),
  flatSlopes: getMaterialVariant('triplanarGrid', { staticDefines: { dominantAxis: true } }),
  checkerboard: existsOrThrow(
    getMaterial('triplanarCheckerboard'),
    'Could not find the triplanarCheckerboard material.'
  ),
});

const createGroundAsync = async (materials: CourseMaterials) => {
  const position = { x: GROUND_CENTER_X, y: -GROUND.thickness / 2, z: -10 };
  const entityId = createMeshEntity(
    {
      geo: createGeometry({
        id: 'characterCourseGroundGeo',
        type: 'BOX',
        params: { width: GROUND.width, height: GROUND.thickness, depth: GROUND.depth },
      }),
      mat: materials.grid,
      receiveShadow: true,
      position,
      // The gym ground's lighter tint (a material variant, same shader)
      matOverrides: {
        staticDefines: { minorLines: false },
        nodes: { colorNode: { backgroundColor: '#9c9c9c', lineColor: '#a5a5a5' } },
      },
    },
    { appId: 'characterCourseGround' }
  );
  // The gym's ground friction, so a station behaves as it would there
  await createPhysicsEntity({
    colliders: { type: 'BOX', friction: 2 },
    body: { rigidType: 'FIXED', translation: position },
    target: entityId,
  });
};

/** The follow camera on the hand-test player, South of and above it: North (-Z) is screen-up, as
 * in topDownTestScene. The player's visual is made before the scene code runs (the scene JSON's
 * `characters`), its body after. */
const createPlayerCameraRig = () => {
  createFollowObjectCameraRig({
    id: 'characterCourseFollowCam',
    sceneId: SCENE_CHARACTER_COURSE_META.id,
    camera: existsOrThrow(
      getCameraByAppId('characterCourseCamera'),
      'Could not find the characterCourseCamera.'
    ),
    targetMesh: existsOrThrow(
      getGroupByAppId(PLAYER_VISUAL_APP_ID),
      `Could not find the course player's visual '${PLAYER_VISUAL_APP_ID}'.`
    ),
    offset: { x: 0, y: 10, z: 10 },
    smoothingTime: 0.2,
  });
};

/**
 * The character course (p072 D1): a lane per dynamic character bug or feature, side by side along
 * X, each with a scripted character (`COURSE_SCRIPT`) that runs it the same way on every visit, so
 * the scene runner's per-character path hashes name the station a change moved. A WORLD_FIXED
 * player starts West of the first lane, for trying each station by hand.
 *
 * Built in this order (the order the bodies are created in, which the hashes depend on): the
 * ground and the stations in lane order here, then the scene JSON's `characters` (p846 Phase 5:
 * the stations' characters in lane order, then the player; made by the load after this function,
 * before the first step). The camera, the lights and the sky box come from
 * characterCourse.scene.json too.
 */
export const scene = async () => {
  const updateLoaderFn = getLoaderStatusUpdater();
  const totalCount = 2;
  updateLoaderFn({ loadedCount: 0, totalCount });

  const materials = getCourseMaterials();
  await createGroundAsync(materials);
  for (let i = 0; i < COURSE_STATIONS.length; i++) {
    await COURSE_STATIONS[i].build(i * LANE_SPACING, materials);
  }
  updateLoaderFn({ loadedCount: 1, totalCount });

  createPlayerCameraRig();

  // The JSON lights are created after this function runs, so the sun gets its shadow fit on enter
  registerOnSceneEnter(SCENE_CHARACTER_COURSE_META.id, () => {
    const world = getECSWorld();
    const sunId = getEntityIdByAppId(SUN_APP_ID, world);
    const playerEntityId = getEntityIdByAppId(PLAYER_VISUAL_APP_ID, world);
    if (sunId === undefined || playerEntityId === undefined) {
      lwarn(
        `Character course: could not find the sun light '${SUN_APP_ID}' or the player '${PLAYER_VISUAL_APP_ID}'.`
      );
      return;
    }
    world.addComponent(sunId, SunShadowFitComponentType.SUN_SHADOW_FIT, {
      maxDistance: 36,
      casterExtension: 8,
      followEntityId: playerEntityId,
    });
  });

  updateLoaderFn({ loadedCount: 2, totalCount });
};
