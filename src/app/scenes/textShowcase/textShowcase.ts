import {
  cameraLookAtPoint,
  ECSSystemStage,
  existsOrThrow,
  getECSWorld,
  getEntityIdByAppId,
  getLoaderStatusUpdater,
  IS_DEBUG_ENV,
  registerOnSceneExit,
} from 'aekasha';
import { getPhysicsSubStepIndex } from 'aekasha/physics';
import { onSkyBoxChange, setTimeOfDay } from 'aekasha/skybox';
import { setTextEffectClock } from 'aekasha/text';
import {
  createAttachedStation,
  createEffectsStation,
  createFadesStation,
  createGlowStation,
  createLayoutStation,
  createOrientationStation,
  createSharpnessStation,
  createSizingStation,
  createTextShowcaseGround,
  getTextShowcaseStationPose,
  TEXT_SHOWCASE_STATIONS,
  TEXT_SHOWCASE_VIEWS,
} from './textShowcaseStations';
import { createDecalsStationAsync } from './textShowcaseDecals';
import { createLabelsStationAsync } from './textShowcaseLabels';
import { clearScreenTextStation, createScreenTextStation } from './textShowcaseScreenText';
import { createTextShowcaseWalkAsync } from './textShowcaseWalk';
import {
  createTextMeasureStation,
  readTextMeasureParams,
  TEXT_MEASURE_POSE,
  type TextMeasureParams,
} from './textShowcaseMeasure';

/**
 * The text feature's verification scene (the text epic p390's showcase; p392 Phase 2 starts it,
 * each text plan adds its stations): signposted stations along x on a ground plane, every sign a
 * text itself (`textShowcaseStations.ts`).
 *
 * - **Sizing:** a `WORLD` text in metres beside a `SCREEN` one in CSS pixels at 0, 8, 20 and 40 m.
 * - **Orientation:** `PLANE` on a wall, on the ground and turned, `BILLBOARD`, `BILLBOARD_Y`.
 * - **Wrapping and alignment:** one paragraph at `maxWidth` 3.2 m, `LEFT`, `CENTER` and `RIGHT`
 *   (a hyphen break and a blank line), and four anchors over a marker at their point.
 * - **Attached:** a cart moved on the physics step clock with a nameplate attached to its entity
 *   (bound to it), and a counter in `digitsDisplay`, a text entity circling it, rewritten each step.
 * - **Sharpness:** a 3 m Æ, 4 and 6 px `SCREEN` texts, a long line lying on the ground (grazing angles),
 *   and a text swinging ±60° on the step clock.
 * - **Scene JSON:** texts in the scene JSON's `texts` (made by the scene load after its meshes,
 *   after this code), one a child of a JSON crate (`entityOpts.parent`), a JSON colour, a `SCREEN`
 *   size, a wrapped paragraph. Only its sign is this code's.
 * - **Effects** (p393): an outline, a softness, a pulse and a gradient each alone, all four
 *   together, an outlined gradient Æ and a soft word.
 * - **Glow and shadow** (p393 Phase 2, in `plexSansDisplay`): glows on a dark wall, shadows and a
 *   dark halo on a light one, a `SCREEN` text with each above them; seen near and from 25 m (the
 *   `glowFar` view).
 * - **Fades** (p393 Phase 3): texts made with `fadeIn` and removed with `dispose({ fade })` on a
 *   4 s cycle (a plain one, one with effects, a text entity, a SCREEN text), and a fade-in cut by
 *   a fade-out; the fades on the effects' clock, so the step's.
 * - **Labels** (p394 Phase 1, `textShowcaseLabels.ts`): `createLabel` on a static crate (with a
 *   distance fade), the toolkit's moving platform and a physics box dropped every 4 s, each with a
 *   leader; two labels behind a wall, `occlusion: 'DEPTH'` beside `'NONE'`.
 * - **Screen text** (p394 Phase 2, `textShowcaseScreenText.ts`): screen text pools, a dummy hit
 *   every 0.5 s (damage numbers, crits, heals, misses) and a chest paying out gold in a
 *   WORLD-sized pool; the tab's buttons hit it too.
 * - **Decals** (p396 Phase 3, `textShowcaseDecals.ts`): placed decals, the scene JSON's `decals`
 *   on a crate, a barrel and a wall (each in its target's space, upright on every face), and one
 *   placed by `createDecalEntityAsync` on a box turned on the step clock, its patch rebuilt as it
 *   turns. Right of it material decals (Phase 4, a material's `decals` in its meshes' UV space):
 *   the JSON's stamped crate (every face) and panel (two atlases, a turned scorch over its glow, a
 *   tinted leak, a glowing stain), and a basic sign made by code through
 *   `ensureMaterialDependencies`; the close view `materialDecals` looks at them. Text decals
 *   (p397 Phase 1), the JSON's too: FRAGILE stencilled on the crate's front and a number plate on
 *   the wall, a quad per glyph on each flat face; the close view `textDecals` looks at them. On
 *   curved surfaces (Phase 2, the glyph grid): UN 1203 round the barrel (the JSON's) and KM 116
 *   on a generated rock (the code's); the close view `curvedTextDecals` looks at them. Material
 *   text decals (Phase 4, a `TEXT` source in a material's `decals`): the JSON's serial crates
 *   behind and left of the material decals, a worn stamp and a raised, stencilled THIS SIDE UP
 *   on every face, and STAFF ONLY on the basic sign; the close view `materialTextDecals`. Baked
 *   material decals (p398 Phase 4, `textShowcaseDecalCrates.ts`): behind the panel, a crate's
 *   eight material decals in its code-made geometry's `uv1` live, and on its twin the same baked
 *   by the material editor's Decals tab into one `BAKED` decal; the close view
 *   `bakedMaterialDecals`.
 * - **HTML / CSS** (p399 Phase 1, `textShowcaseHtmlLabels.ts`, the epic's station 7): the Labels
 *   station's crate, platform and falling box again, a post behind a wall and a cart with a
 *   nameplate, each labelled by a UI kit world anchor (HTML over the canvas, which its snapshots
 *   don't show), a row of CSS effects (an outline, a glow, a blur, a pulse, a fade) and the Hub
 *   guide's "HTML or MSDF labels" table on a board; the close view `htmlLabelsGuide` reads it.
 * - **The walk** (p399 Phase 1, `textShowcaseWalk.ts`): a start sign west of the first station
 *   listing the stations and the keys, and a player in front of it on the ground's collider; the
 *   camera stays on the overview (or a `?textShowcaseStation=` pose) until the player moves, then
 *   a follow camera takes it.
 * - **Dynamic fonts** (p395 Phase 4, `textShowcaseDynamic.ts`, made after the walk): "type your
 *   name", a UI kit text field in a HUD panel (shown near the station) writing into a world text
 *   and the player's label in a dynamic font (`plexSansJpDynamic`: an ASCII atlas, its Latin,
 *   Greek, Cyrillic, kana and kanji made at runtime; or `plexSansDynamic` with the panel's
 *   switch), a guest book of names in every script and the font's glyph counts.
 *
 * What moves moves by the step index (an `APP_PHYSICS_STEP` system), the pulses and fades too (the texts'
 * effect clock is the step's while the scene runs), so the scene runner's frozen snapshot is the
 * same on every run; the sky stands still at 11:00. The fonts are the toolkit's,
 * listed in the scene JSON, so they and the text renderer load before this code runs.
 *
 * The debug env adds the scene's tab (`_dbg__textShowcase.ts`): a flight to each station and a
 * tour of them all.
 *
 * `?textMeasure=<case>` builds the measurement station instead of the others
 * (`textShowcaseMeasure.ts`, p392 Phase 5), with its probe in the debug env
 * (`_dbg__textShowcaseMeasure.ts`), for `devTools/bench/textMeasure.ts`.
 */

export const TEXT_SHOWCASE_SCENE_ID = 'textShowcase';
/** The scene camera's app id (`textShowcaseCamera.camera.json`) */
export const TEXT_SHOWCASE_CAMERA_APP_ID = 'textShowcaseCamera';
const STEP_SYSTEM_ID = 'textShowcaseStep';

const getStation = (id: string) =>
  existsOrThrow(
    TEXT_SHOWCASE_STATIONS.find((station) => station.id === id),
    `[textShowcase] No station "${id}".`
  );
const getStationX = (id: string) => getStation(id).x;

/**
 * `?textShowcaseStation=<id>` starts the camera at that station or close view (the scene runner's
 * variants, `devTools/verify/scenes.config.ts`, and a close look), and the sky at a view's hour;
 * an unknown id is ignored
 */
/** A night view's sky listener, removed at the scene's exit if the sky never came */
let stopSkyListener = () => {};

const placeCameraFromUrl = (measure: TextMeasureParams | null) => {
  const wanted = new URLSearchParams(window.location.search).get('textShowcaseStation');
  const station = TEXT_SHOWCASE_STATIONS.find((candidate) => candidate.id === wanted);
  const view = TEXT_SHOWCASE_VIEWS.find((candidate) => candidate.id === wanted);
  const pose = measure
    ? TEXT_MEASURE_POSE[measure.view]
    : station
      ? getTextShowcaseStationPose(station.x)
      : view?.pose;
  // A view at night: the sky, standing still, set to its hour once it's active (the scene's
  // default sky box is activated after this code, in the load's `created` step)
  const timeOfDay = measure ? undefined : view?.timeOfDay;
  if (timeOfDay !== undefined) {
    const stop = onSkyBoxChange((_sky, reason) => {
      if (reason !== 'activate') return;
      setTimeOfDay(timeOfDay);
      stop();
    });
    stopSkyListener = stop;
  }
  const world = getECSWorld();
  const cameraId = getEntityIdByAppId(TEXT_SHOWCASE_CAMERA_APP_ID, world);
  if (!pose || cameraId === undefined) return;
  const { pos, look } = pose;
  world.setTransform(cameraId, { pos });
  cameraLookAtPoint(cameraId, look, world);
};

export const scene = async () => {
  const updateLoaderFn = getLoaderStatusUpdater();
  updateLoaderFn({ loadedCount: 0, totalCount: 1 });
  const world = getECSWorld();
  const measure = readTextMeasureParams();
  if (measure) {
    await createMeasureScene(measure);
    updateLoaderFn({ loadedCount: 1, totalCount: 1 });
    return;
  }

  createTextShowcaseGround();
  createSizingStation(getStationX('sizing'));
  createOrientationStation(getStationX('orientation'));
  createLayoutStation(getStationX('layout'));
  const stepAttached = createAttachedStation(getStationX('attached'), world);
  const stepSharpness = createSharpnessStation(getStationX('sharpness'));
  createEffectsStation(getStationX('effects'));
  createGlowStation(getStationX('glow'));
  const stepFades = createFadesStation(getStationX('fades'), world);
  // Last: its physics bodies (the scene's only ones) come after everything else
  const stepLabels = await createLabelsStationAsync(getStationX('labels'), world);
  // After the Labels station's bodies: the entities before them keep their ids
  const stepScreenText = createScreenTextStation(getStationX('screenText'));
  // After the Screen text station: the entities before it keep their ids
  const stepDecals = await createDecalsStationAsync(getStationX('decals'), world);
  // After the Decals station: the entities before it keep their ids. A module of its own, so the
  // UI kit's anchors and the toolkit's sync are loaded for it only
  const { createHtmlLabelsStationAsync } = await import('./textShowcaseHtmlLabels');
  const htmlLabels = await createHtmlLabelsStationAsync(getStation('htmlLabels'), world);
  // Last: the ground's collider and the player, after every other body
  const walk = await createTextShowcaseWalkAsync(
    TEXT_SHOWCASE_SCENE_ID,
    getStation('start'),
    world
  );
  // After the walk: the entities before it keep their ids. A module of its own, so the UI kit's
  // fields are loaded for it only
  const { createDynamicFontsStationAsync } = await import('./textShowcaseDynamic');
  const removeDynamicFonts = await createDynamicFontsStationAsync(
    getStation('dynamic'),
    walk.player,
    world
  );
  stepAttached(0);
  stepSharpness(0);
  placeCameraFromUrl(null);

  // #region text-effect-clock (shown in the Hub: features/text, "Effects"; examples/text, "The scene file")
  // The pulses run on the physics step (60 a second), not the frame time: the same on every run
  let stepSeconds = 0;
  setTextEffectClock(() => stepSeconds);
  world.addSystem(ECSSystemStage.APP_PHYSICS_STEP, STEP_SYSTEM_ID, () => {
    const step = getPhysicsSubStepIndex();
    stepSeconds = step / 60;
    stepAttached(step);
    stepSharpness(step);
    stepFades(step);
    stepLabels(step);
    stepScreenText(step);
    stepDecals(step);
    htmlLabels.step(step);
  });
  // #endregion text-effect-clock
  // One exit function per scene: the system's removal and the tab's cleanup together
  const visit = { isCurrent: true, cleanup: () => {} };
  registerOnSceneExit(TEXT_SHOWCASE_SCENE_ID, () => {
    visit.isCurrent = false;
    world.removeSystem(STEP_SYSTEM_ID);
    setTextEffectClock(null);
    stopSkyListener();
    stopSkyListener = () => {};
    clearScreenTextStation();
    htmlLabels.remove();
    walk.remove();
    removeDynamicFonts();
    visit.cleanup();
  });
  updateLoaderFn({ loadedCount: 1, totalCount: 1 });

  // Debug env only: a dynamic import, so the tab's code isn't in a production build
  if (IS_DEBUG_ENV) {
    const { createTextShowcaseTab } = await import('./_dbg__textShowcase');
    if (visit.isCurrent) visit.cleanup = createTextShowcaseTab();
  }
};

/** The measurement station alone (`?textMeasure=`): its systems and, in the debug env, its probe,
 * removed on the scene's exit */
const createMeasureScene = async (measure: TextMeasureParams) => {
  const world = getECSWorld();
  // The label cases' module brings the UI kit's anchors and the toolkit's sync, the decals case's
  // the decals, the decalBake case's the baked crates' geometry: each loaded for them only
  const station =
    measure.case === 'labels' || measure.case === 'anchors'
      ? (await import('./textShowcaseMeasureLabels')).createLabelMeasureStation(measure, world)
      : measure.case === 'decals'
        ? await (
            await import('./textShowcaseMeasureDecals')
          ).createDecalMeasureStationAsync(measure, world)
        : measure.case === 'decalBake'
          ? (await import('./textShowcaseMeasureDecalBake')).createDecalBakeMeasureStation(
              measure,
              world
            )
          : createTextMeasureStation(measure, world);
  placeCameraFromUrl(measure);
  const visit = { isCurrent: true, cleanup: () => {} };
  registerOnSceneExit(TEXT_SHOWCASE_SCENE_ID, () => {
    visit.isCurrent = false;
    station.remove();
    visit.cleanup();
  });
  if (IS_DEBUG_ENV) {
    const { installTextMeasureProbe } = await import('./_dbg__textShowcaseMeasure');
    if (visit.isCurrent) visit.cleanup = installTextMeasureProbe(world, station.state);
  }
};
