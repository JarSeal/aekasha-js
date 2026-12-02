// The text showcase's tab (p392 Phase 2): the camera path, and (p394 Phase 2) buttons that hit the
// Screen text station's dummy. A flight to each station (in front of
// its sign, a little above) and to the close views (the Æ magnified, the ground line grazing, …;
// p397 Phase 3: one at night, the sky set to its hour, every other flight setting the scene's
// back), back to the overview, and a tour that flies station to station, holding at each, until
// it's stopped. It moves the scene's own camera; in the debug camera (F1)
// the view doesn't follow. p399 Phase 1: a flight takes the camera from the walk's follow camera,
// and the Walk pane hands it back and switches day and night (the `N` key's). p395 Phase 4: the
// Dynamic fonts station's names, written as its panel's buttons do.
import * as THREE from 'three/webgpu';
import {
  cameraLookAtPoint,
  createSceneMainLooper,
  deleteSceneMainLooper,
  getECSWorld,
  getEntityIdByAppId,
} from 'aekasha';
import { createDebuggerTab } from 'aekasha/debug';
import { setTimeOfDay } from 'aekasha/skybox';
import { TEXT_SHOWCASE_CAMERA_APP_ID, TEXT_SHOWCASE_SCENE_ID } from './textShowcase';
import { setTextShowcaseName, TEXT_SHOWCASE_DYNAMIC_SAMPLES } from './textShowcaseDynamic';
import { hitTextShowcaseDummy, TEXT_SHOWCASE_HIT_KINDS } from './textShowcaseScreenText';
import {
  followTextShowcasePlayer,
  releaseTextShowcaseCamera,
  toggleTextShowcaseDayNight,
} from './textShowcaseWalk';
import {
  getTextShowcaseStationPose,
  TEXT_SHOWCASE_DAY_HOUR,
  TEXT_SHOWCASE_OVERVIEW,
  TEXT_SHOWCASE_STATIONS,
  TEXT_SHOWCASE_VIEWS,
  type TextShowcasePose,
} from './textShowcaseStations';

const TAB_ID = 'textShowcase';
/** A flight's length and a tour's hold at each station, seconds */
const FLIGHT_SEC = 1.2;
const HOLD_SEC = 3;

/** The running flight's or tour's looper */
let looper: number | null = null;
/** The tour's stop, at its next station: null while none runs */
let tourIndex: number | null = null;

const ease = (t: number) => t * t * (3 - 2 * t);

const stop = () => {
  if (looper !== null) deleteSceneMainLooper(looper, TEXT_SHOWCASE_SCENE_ID);
  looper = null;
  tourIndex = null;
};

/** Eases the camera from where it is to `to` over `FLIGHT_SEC`, then holds `holdSec` and calls
 * `onDone` (the tour's next leg); the sky set to `timeOfDay` at once (the scene's hour unless a
 * view's is another) */
const fly = (
  pose: TextShowcasePose,
  holdSec = 0,
  onDone?: () => void,
  timeOfDay = TEXT_SHOWCASE_DAY_HOUR
) => {
  // The follow camera lets go of the camera; the player's next move takes it again
  releaseTextShowcaseCamera();
  setTimeOfDay(timeOfDay);
  const world = getECSWorld();
  const cameraId = getEntityIdByAppId(TEXT_SHOWCASE_CAMERA_APP_ID, world);
  if (cameraId === undefined) return;
  const to = {
    pos: new THREE.Vector3(pose.pos.x, pose.pos.y, pose.pos.z),
    look: new THREE.Vector3(pose.look.x, pose.look.y, pose.look.z),
  };
  const transform = world.getTransform(cameraId);
  const fromPos = transform.position.clone();
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(transform.rotation);
  const fromLook = fromPos.clone().addScaledVector(forward, fromPos.distanceTo(to.look));
  const pos = new THREE.Vector3();
  const look = new THREE.Vector3();
  let elapsed = 0;
  if (looper !== null) deleteSceneMainLooper(looper, TEXT_SHOWCASE_SCENE_ID);
  const id = createSceneMainLooper((delta) => {
    elapsed += delta;
    const t = ease(Math.min(1, elapsed / FLIGHT_SEC));
    pos.lerpVectors(fromPos, to.pos, t);
    look.lerpVectors(fromLook, to.look, t);
    world.setTransform(cameraId, { pos });
    cameraLookAtPoint(cameraId, look, world);
    if (elapsed < FLIGHT_SEC + holdSec) return;
    deleteSceneMainLooper(id, TEXT_SHOWCASE_SCENE_ID);
    if (looper === id) looper = null;
    onDone?.();
  }, TEXT_SHOWCASE_SCENE_ID);
  looper = id < 0 ? null : id;
};

const flyToStation = (x: number) => {
  tourIndex = null;
  fly(getTextShowcaseStationPose(x));
};

/** The tour's next leg: the next station, round and round */
const tourNext = () => {
  if (tourIndex === null) return;
  const station = TEXT_SHOWCASE_STATIONS[tourIndex];
  tourIndex = (tourIndex + 1) % TEXT_SHOWCASE_STATIONS.length;
  fly(getTextShowcaseStationPose(station.x), HOLD_SEC, tourNext);
};

/**
 * Creates the text showcase's drawer tab (the scene's, removed on its exit).
 * @internal
 * @returns what the scene's exit calls: it stops a flight or a tour (their loopers went with the
 *   scene)
 */
export const createTextShowcaseTab = () => {
  looper = null;
  tourIndex = null;
  createDebuggerTab({
    id: TAB_ID,
    title: 'Text showcase',
    icon: 'easel',
    sceneId: TEXT_SHOWCASE_SCENE_ID,
    refreshIntervalMs: 500,
    content: () => [
      {
        pane: true,
        title: 'Stations',
        id: 'textShowcaseStations',
        content: [
          ...TEXT_SHOWCASE_STATIONS.map((station) => ({
            type: 'button' as const,
            title: station.title,
            onClick: () => flyToStation(station.x),
          })),
          ...TEXT_SHOWCASE_VIEWS.map((view) => ({
            type: 'button' as const,
            title: view.title,
            onClick: () => {
              tourIndex = null;
              fly(view.pose, 0, undefined, view.timeOfDay);
            },
          })),
          {
            type: 'button',
            title: 'Overview',
            onClick: () => {
              tourIndex = null;
              fly(TEXT_SHOWCASE_OVERVIEW);
            },
          },
        ],
      },
      {
        pane: true,
        title: 'Walk',
        id: 'textShowcaseWalk',
        content: [
          {
            type: 'button',
            title: 'Walk (the camera on the player)',
            onClick: () => {
              stop();
              followTextShowcasePlayer();
            },
          },
          {
            type: 'button',
            title: 'Day / night (N)',
            onClick: toggleTextShowcaseDayNight,
          },
        ],
      },
      {
        pane: true,
        title: 'Screen text',
        id: 'textShowcaseScreenText',
        content: TEXT_SHOWCASE_HIT_KINDS.map((kind) => ({
          type: 'button' as const,
          title: `Hit the dummy: ${kind.toLowerCase()}`,
          onClick: () => hitTextShowcaseDummy(kind),
        })),
      },
      {
        pane: true,
        title: 'Dynamic fonts',
        id: 'textShowcaseDynamic',
        content: TEXT_SHOWCASE_DYNAMIC_SAMPLES.map((sample) => ({
          type: 'button' as const,
          title: `Name: ${sample.name} (${sample.script})`,
          onClick: () => setTextShowcaseName(sample.name),
        })),
      },
      {
        pane: true,
        title: 'Camera path',
        id: 'textShowcaseTour',
        content: [
          {
            type: 'button',
            title: `Tour the stations (${HOLD_SEC} s each)`,
            disabled: () => tourIndex !== null,
            onClick: () => {
              tourIndex = 0;
              tourNext();
            },
          },
          {
            type: 'button',
            title: 'Stop',
            disabled: () => looper === null,
            onClick: stop,
          },
        ],
      },
    ],
  });
  return () => {
    looper = null;
    tourIndex = null;
  };
};
