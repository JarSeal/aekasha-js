// The text showcase's walk (p399 Phase 1): a player at the start sign, west of the first station,
// walking the avenue of stations on a ground collider (the gym's dynamic character with its TANK
// brain, as `terrainShowcase`'s player: WASD, Space to jump, Shift to run, Ctrl to crouch; a
// gamepad's left stick). The camera stays where the scene put it (the overview, or a
// `?textShowcaseStation=` pose) until the player moves: then a follow camera takes it. A flight
// of the scene's tab takes it back, and the next move hands it over again. The station boxes have
// no colliders: the player walks through them. The `N` key switches the sky between day and night
// (the emissive decals glow at night), in production too, which has no tab. Made last in the
// scene, so every entity and body before it keeps its id.
import {
  createActionMap,
  ECSSystemStage,
  existsOrThrow,
  getCameraByAppId,
  getEntityIdByAppId,
  type ECSWorld,
} from 'aekasha';
import { createDynamicCharacter, type DynamicCharacter } from 'aekasha/character';
import { createPhysicsEntity } from 'aekasha/physics';
import { getTimeOfDay, setTimeOfDay } from 'aekasha/skybox';
import { createText } from 'aekasha/text';
import {
  createFollowObjectCameraRig,
  deleteFollowObjectCameraRig,
  type FollowObjectCameraParams,
} from 'aekasha/toolkit/ecs';
import { createCharacterVisualAsync } from '../../shared/characterVisual';
import {
  createTextShowcaseBox,
  createTextShowcaseSign,
  TEXT_SHOWCASE_COLORS as COLORS,
  TEXT_SHOWCASE_DAY_HOUR,
  TEXT_SHOWCASE_FONTS,
  TEXT_SHOWCASE_NIGHT_HOUR,
  TEXT_SHOWCASE_STATIONS,
  type TextShowcaseStation,
} from './textShowcaseStations';

const SYSTEM_ID = 'textShowcaseWalk';
const CHARACTER_ID = 'textShowcasePlayer';
const CHARACTER_CONFIG = { height: 1.6, radius: 0.5 };
/** Where the player starts, from the start sign's x: in front of it, dropped from a little above */
const START = { dx: 0, y: 1.5, z: 4 };
/** The follow camera's world-space offset from the character's centre: behind it from the south,
 * the stations' side, so it sees them as their own views do */
const CAMERA_OFFSET = { x: 0, y: 3.2, z: 7.5 };
/** How far the player walks on the ground (metres, from where the camera was taken back) before
 * the follow camera takes the camera: more than the body's settling at the load */
const HANDOVER_DISTANCE = 0.15;
/** The stations' list under the start sign */
const LIST_BOARD = { width: 5.6, height: 1.9, y: 1.45, z: -2.9 };

/** The walk's handles while the scene runs: the tab's flights take the camera back through them */
let walk: { follow: () => void; release: () => void } | null = null;

/**
 * Hands the scene camera to the follow camera on the player (the tab's Walk button); a no-op off
 * the scene.
 * @internal
 */
export const followTextShowcasePlayer = () => walk?.follow();

/**
 * Takes the scene camera back from the follow camera (a flight of the tab); the player's next
 * move hands it over again. A no-op off the scene.
 * @internal
 */
export const releaseTextShowcaseCamera = () => walk?.release();

/**
 * Switches the sky between the scene's day (11:00) and its night (22:00), from whichever the hour
 * is nearer (the `N` key, the tab's Day / night); a no-op without the sky's day-night.
 * @internal
 */
export const toggleTextShowcaseDayNight = () => {
  const hour = getTimeOfDay();
  if (hour === null) return;
  setTimeOfDay(hour >= 6 && hour < 18 ? TEXT_SHOWCASE_NIGHT_HOUR : TEXT_SHOWCASE_DAY_HOUR);
};

/**
 * The walk: the ground's collider, the start sign (`station`'s) with the stations' list, the player
 * in front of it, the system that hands the camera to its follow camera when it moves, and the
 * `N` key's map.
 * @returns the player's capsule (the Dynamic fonts station's label follows it), and `remove`,
 *   what the scene's exit calls: the system's removal (the rig, the character and the bodies go
 *   with the scene)
 */
export const createTextShowcaseWalkAsync = async (
  sceneId: string,
  station: TextShowcaseStation,
  world: ECSWorld
) => {
  const groundId = existsOrThrow(
    getEntityIdByAppId('textShowcaseGround', world),
    '[textShowcase] No ground "textShowcaseGround".'
  );
  // A scene-load body: the load's physics hold covers it (p101)
  await createPhysicsEntity({
    colliders: { type: 'BOX', friction: 0.8 },
    body: { rigidType: 'FIXED' },
    target: groundId,
  });
  createStartSign(station);
  const player = await createPlayerAsync(sceneId, station.x, world);
  const params: FollowObjectCameraParams = {
    id: 'textShowcaseFollowCam',
    sceneId,
    camera: existsOrThrow(
      getCameraByAppId('textShowcaseCamera'),
      '[textShowcase] No camera "textShowcaseCamera".'
    ),
    targetMesh: player.visual,
    offset: CAMERA_OFFSET,
    smoothingTime: 0.25,
  };

  const { state } = player.controller;
  const rest = { x: 0, z: 0, isSet: false };
  let isFollowing = false;
  const follow = () => {
    if (isFollowing) return;
    isFollowing = true;
    createFollowObjectCameraRig(params);
  };
  const release = () => {
    isFollowing = false;
    deleteFollowObjectCameraRig(params.id);
    rest.isSet = false;
  };
  walk = { follow, release };
  // A scene map (replaced on the next visit, by its id)
  createActionMap({
    id: 'textShowcaseKeys',
    sceneId,
    actions: {
      dayNight: {
        type: 'BUTTON',
        name: 'Day / night',
        description: 'Switches the sky between 11:00 and 22:00, where the emissive decals glow.',
      },
    },
    bindings: {
      dayNight: [
        { device: 'KEYBOARD', keys: ['n'] },
        { device: 'GAMEPAD', button: 'NORTH' },
      ],
    },
  }).onPressed('dayNight', toggleTextShowcaseDayNight);
  // Presentation only: reads the frame's position, writes no simulation state
  world.addSystem(ECSSystemStage.APP_LOGIC, SYSTEM_ID, () => {
    if (isFollowing || !state.isGrounded) return;
    // Where it stands once it has landed (or when the camera was taken back)
    if (!rest.isSet) {
      rest.x = state.position.x;
      rest.z = state.position.z;
      rest.isSet = true;
      return;
    }
    const walked = Math.hypot(state.position.x - rest.x, state.position.z - rest.z);
    if (walked > HANDOVER_DISTANCE) follow();
  });
  const remove = () => {
    walk = null;
    world.removeSystem(SYSTEM_ID);
  };
  return { player: player.visual, remove };
};

/** The player's character and its capsule mesh (the follow camera's target) */
const createPlayerAsync = async (sceneId: string, x: number, world: ECSWorld) => {
  const visual = await createCharacterVisualAsync({
    key: CHARACTER_ID,
    height: CHARACTER_CONFIG.height,
    radius: CHARACTER_CONFIG.radius,
    beakColor: '#333',
  });
  const character: DynamicCharacter = await createDynamicCharacter({
    id: CHARACTER_ID,
    visual,
    config: CHARACTER_CONFIG,
    brain: {
      kind: 'TANK',
      params: {
        bindings: {
          turn: [
            { device: 'KEYBOARD', negative: ['d'], positive: ['a'] },
            { device: 'GAMEPAD', axis: 'LEFT_X', invert: true },
          ],
          forward: [
            { device: 'KEYBOARD', negative: ['s'], positive: ['w'] },
            { device: 'GAMEPAD', axis: 'LEFT_Y' },
          ],
          jump: [
            { device: 'KEYBOARD', keys: [' '] },
            { device: 'GAMEPAD', button: 'SOUTH' },
          ],
          run: [
            { device: 'KEYBOARD', keys: ['Shift'] },
            { device: 'GAMEPAD', button: 'LEFT_STICK' },
          ],
          crouch: [
            { device: 'KEYBOARD', keys: ['Control'] },
            { device: 'GAMEPAD', button: 'EAST' },
          ],
        },
        sceneId,
      },
    },
  });
  // A scene-load write: the load's physics hold covers it (p101)
  world
    .getRigidBody(character.character.entityId)
    ?.setTranslation({ x: x + START.dx, y: START.y, z: START.z }, true);
  return { ...character, visual };
};

/** The start sign (the station's) and under it a board listing the stations, west to east */
const createStartSign = (station: TextShowcaseStation) => {
  createTextShowcaseSign(station);
  createTextShowcaseBox(
    'StartList',
    { x: LIST_BOARD.width, y: LIST_BOARD.height, z: 0.15 },
    { x: station.x, y: LIST_BOARD.y, z: LIST_BOARD.z - 0.1 },
    COLORS.dark
  );
  const names = TEXT_SHOWCASE_STATIONS.filter((other) => other.id !== station.id).map(
    (other) => other.title
  );
  createText({
    text: `East along the avenue:\n${names.join(' · ')}`,
    font: TEXT_SHOWCASE_FONTS.SANS,
    size: 0.2,
    lineHeight: 1.4,
    maxWidth: LIST_BOARD.width - 0.5,
    align: 'CENTER',
    anchor: 'MIDDLE_CENTER',
    color: COLORS.line,
    position: { x: station.x, y: LIST_BOARD.y, z: LIST_BOARD.z },
  });
};
