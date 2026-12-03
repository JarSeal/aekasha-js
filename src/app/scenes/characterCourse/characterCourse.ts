import {
  createGeometry,
  createMeshEntity,
  existsOrThrow,
  getCameraByAppId,
  getECSWorld,
  getEntityIdByAppId,
  getLoaderStatusUpdater,
  getMaterial,
  getMaterialVariant,
  lwarn,
  registerOnSceneEnter,
} from 'aekasha';
import { createDynamicCharacter } from 'aekasha/character';
import { createPhysicsEntity } from 'aekasha/physics';
import { SunShadowFitComponentType, createFollowObjectCameraRig } from 'aekasha/toolkit/ecs';
import { createCharacterVisualAsync } from '../../shared/characterVisual';
import { COURSE_STATIONS, type CourseMaterials, type CourseStation } from './courseStations';

export const SCENE_CHARACTER_COURSE_META = {
  id: 'characterCourse',
};

/** The stations' lanes: station i's at x = i × this, each running North (-Z) from z ≈ 4. */
const LANE_SPACING = 10;
/** The ground: a thin box, its top at y = 0, under every lane. */
const GROUND = { width: COURSE_STATIONS.length * LANE_SPACING + 40, depth: 60, thickness: 0.2 };
const GROUND_CENTER_X = ((COURSE_STATIONS.length - 1) * LANE_SPACING) / 2;
/** The hand-test player's start: West of the first lane. */
const PLAYER_SPAWN = { x: -10, y: 1, z: 4 };
const CHARACTER = { height: 1.6, radius: 0.5 };
const SUN_APP_ID = 'characterCourseSun';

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

/** A station's scripted character (`course<Id>`), at its spawn in its lane. */
const createStationCharacterAsync = async (station: CourseStation, laneX: number) => {
  const id = `course${station.id}`;
  const visual = await createCharacterVisualAsync({
    key: id,
    height: CHARACTER.height,
    radius: CHARACTER.radius,
    beakColor: '#b04020',
  });
  const { character } = await createDynamicCharacter({
    id,
    name: `Course: ${station.name}`,
    visual,
    config: { ...CHARACTER, ...station.config },
    brain: { kind: 'COURSE_SCRIPT', params: { script: station.script } },
  });
  const { x, y, z } = station.spawn;
  getECSWorld()
    .getRigidBody(character.entityId)
    ?.setTranslation({ x: laneX + x, y, z }, true);
};

/** The hand-test player (WORLD_FIXED: WASD or the arrows, Space, Shift, Control) and the follow
 * camera on it. Returns its entity id. */
const createPlayerAsync = async () => {
  const visual = await createCharacterVisualAsync({
    key: 'coursePlayer',
    height: CHARACTER.height,
    radius: CHARACTER.radius,
    beakColor: '#333',
  });
  const { character } = await createDynamicCharacter({
    id: 'coursePlayer',
    name: 'Course player',
    visual,
    config: CHARACTER,
    brain: {
      kind: 'WORLD_FIXED',
      params: {
        bindings: {
          move: [
            { device: 'KEYBOARD', up: ['w'], down: ['s'], left: ['a'], right: ['d'] },
            {
              device: 'KEYBOARD',
              up: ['ArrowUp'],
              down: ['ArrowDown'],
              left: ['ArrowLeft'],
              right: ['ArrowRight'],
            },
          ],
          jump: [{ device: 'KEYBOARD', keys: [' '] }],
          run: [{ device: 'KEYBOARD', keys: ['Shift'] }],
          crouch: [{ device: 'KEYBOARD', keys: ['Control'] }],
        },
        crouchMode: 'HOLD',
        sceneId: SCENE_CHARACTER_COURSE_META.id,
      },
    },
  });
  getECSWorld().getRigidBody(character.entityId)?.setTranslation(PLAYER_SPAWN, true);

  // South of and above the player: North (-Z) is screen-up, as in topDownTestScene
  createFollowObjectCameraRig({
    id: 'characterCourseFollowCam',
    sceneId: SCENE_CHARACTER_COURSE_META.id,
    camera: existsOrThrow(
      getCameraByAppId('characterCourseCamera'),
      'Could not find the characterCourseCamera.'
    ),
    targetMesh: visual,
    offset: { x: 0, y: 10, z: 10 },
    smoothingTime: 0.2,
  });
  return character.entityId;
};

/**
 * The character course (p072 D1): a lane per dynamic character bug or feature, side by side along
 * X, each with a scripted character (`COURSE_SCRIPT`) that runs it the same way on every visit, so
 * the scene runner's per-character path hashes name the station a change moved. A WORLD_FIXED
 * player starts West of the first lane, for trying each station by hand.
 *
 * Built in this order (the order the bodies are created in, which the hashes depend on): the
 * ground, the stations in lane order, their characters, the player. The camera, the lights and
 * the sky box come from characterCourse.scene.json.
 */
export const scene = async () => {
  const updateLoaderFn = getLoaderStatusUpdater();
  const totalCount = 3;
  updateLoaderFn({ loadedCount: 0, totalCount });

  const materials = getCourseMaterials();
  await createGroundAsync(materials);
  for (let i = 0; i < COURSE_STATIONS.length; i++) {
    await COURSE_STATIONS[i].build(i * LANE_SPACING, materials);
  }
  updateLoaderFn({ loadedCount: 1, totalCount });

  for (let i = 0; i < COURSE_STATIONS.length; i++) {
    await createStationCharacterAsync(COURSE_STATIONS[i], i * LANE_SPACING);
  }
  updateLoaderFn({ loadedCount: 2, totalCount });

  const playerEntityId = await createPlayerAsync();

  // The JSON lights are created after this function runs, so the sun gets its shadow fit on enter
  registerOnSceneEnter(SCENE_CHARACTER_COURSE_META.id, () => {
    const world = getECSWorld();
    const sunId = getEntityIdByAppId(SUN_APP_ID, world);
    if (sunId === undefined) {
      lwarn(`Character course: could not find the sun light '${SUN_APP_ID}'.`);
      return;
    }
    world.addComponent(sunId, SunShadowFitComponentType.SUN_SHADOW_FIT, {
      maxDistance: 36,
      casterExtension: 8,
      followEntityId: playerEntityId,
    });
  });

  updateLoaderFn({ loadedCount: 3, totalCount });
};
