import {
  ComponentType,
  createMeshEntity,
  ECSSystemStage,
  existsOrThrow,
  getActionMap,
  getCameraByAppId,
  getECSWorld,
  getEntityIdByAppId,
  getEventChannel,
  getGroupByAppId,
  onEvent,
  registerOnSceneExit,
  spawnImportedAsset,
} from 'aekasha';
import {
  attachToBone,
  getAimAngles,
  requestAnimationAction,
  setAnimationFact,
} from 'aekasha/animation';
import { getCharacterById } from 'aekasha/character';
import { createFollowObjectCameraRig } from 'aekasha/toolkit/ecs';
import { createExampleHud } from '../exampleHud';

// The upper body's example: the toolkit's locomotion graph with a pistol over it. The character,
// its graph and its clip sets are the scene JSON's (`exampleArmedCharacterHero.character.json`);
// the code here is what an app writes: the stance, the pistol between its sockets, the body turned
// to the target (in the physics step), the aim (each frame), and the actions.

const SCENE_ID = 'exampleArmedCharacter';
/** The scene JSON's character: its id is its visual's app id, its entity the animated instance */
const HERO_ID = 'exampleArmedCharacterHero';
const TURN_SYSTEM_ID = 'exampleArmedCharacter:turn';
const AIM_SYSTEM_ID = 'exampleArmedCharacter:aim';

/** Where the targets hang: each on another side of the floor, at another height */
const TARGETS = [
  { x: 2.6, y: 1.8, z: 0.6 },
  { x: -2.4, y: 0.4, z: 2.8 },
  { x: -1.8, y: 2.3, z: -3.5 },
] as const;

/** What the keys change and the systems read */
type ArmedState = { isArmed: boolean; target: number };

const createTargets = () => {
  TARGETS.forEach((position, i) =>
    createMeshEntity(
      {
        geo: 'exampleArmedCharacterTargetGeo',
        mat: 'exampleArmedCharacterTarget',
        position,
        castShadow: true,
      },
      { appId: `exampleArmedCharacterTarget${i}` }
    )
  );
  // The marker over the one aimed at, its point down
  const marker = createMeshEntity(
    { geo: 'exampleArmedCharacterMarkerGeo', mat: 'exampleArmedCharacterMarker' },
    { appId: 'exampleArmedCharacterMarker' }
  );
  return (target: number) => {
    const { x, y, z } = TARGETS[target];
    getECSWorld().setTransform(marker, {
      pos: { x, y: y + 0.4, z },
      rot: { x: 1, y: 0, z: 0, w: 0 },
    });
  };
};

// #region pistol (shown in the Hub: hub/pages/examples/armed-character/)
/** The pistol in its holster, moved to the hand and back in the frame the hand takes or leaves it:
 * the draw's and the holster's clips tell a `grip` notify there */
const createPistolAsync = async (hero: number) => {
  const { meshEntityIds } = await spawnImportedAsset('pistol', {
    material: 'mannequinVertexColors',
    castShadow: true,
  });
  const pistol = meshEntityIds[0];
  attachToBone(pistol, { instance: hero, socket: 'holsterR' });
  onEvent(
    getEventChannel('animation.notify'),
    ({ notify, clip }) => {
      if (notify !== 'grip') return;
      attachToBone(pistol, {
        instance: hero,
        socket: clip === 'Pistol_Draw' ? 'weaponR' : 'holsterR',
      });
    },
    { entityId: hero, untilSceneExit: true }
  );
};
// #endregion pistol

// #region turn (shown in the Hub: hub/pages/examples/armed-character/)
/** The body's half of the aim, in the simulation: while the pistol is out the character faces its
 * target, so its moves are strafes. In the holster the facing is the brain's again, which turns it
 * to its move. */
const startTurning = (armed: Readonly<ArmedState>) => {
  const world = getECSWorld();
  world.addSystem(ECSSystemStage.APP_PHYSICS_STEP, TURN_SYSTEM_ID, () => {
    const character = getCharacterById(HERO_ID);
    const body = character && world.getRigidBody(character.entityId);
    if (!body) return;
    if (!armed.isArmed) {
      character.intent.faceYaw = null;
      return;
    }
    const target = TARGETS[armed.target];
    const { x, z } = body.translation();
    // A yaw of 0 faces +X, and π/2 faces -Z
    character.intent.faceYaw = Math.atan2(-(target.z - z), target.x - x);
  });
};
// #endregion turn

// #region aim (shown in the Hub: hub/pages/examples/armed-character/)
/** The gun's half, for what's shown: each frame the angles from the hand to the target, which the
 * graph turns the spine and raises the arms by. It takes up what the body hasn't turned yet. */
const startAiming = (hero: number, armed: Readonly<ArmedState>) => {
  // Kept, so nothing is allocated a frame
  const angles = { yaw: 0, pitch: 0 };
  const fromHand = { role: 'RIGHT_HAND' } as const;
  getECSWorld().addSystem(ECSSystemStage.APP_LOGIC, AIM_SYSTEM_ID, () => {
    if (!armed.isArmed || !getAimAngles(hero, TARGETS[armed.target], angles, fromHand)) return;
    setAnimationFact(hero, 'aimYaw', angles.yaw);
    setAnimationFact(hero, 'aimPitch', angles.pitch);
  });
};
// #endregion aim

// #region flash (shown in the Hub: hub/pages/examples/armed-character/)
/** A shot's flash: a small mesh at the pistol's muzzle, shown for a moment at the shot's notify.
 * Only its look: a game casts the shot's ray in the simulation. */
const createMuzzleFlash = (hero: number) => {
  const world = getECSWorld();
  const flash = createMeshEntity(
    { geo: 'exampleArmedCharacterFlashGeo', mat: 'exampleArmedCharacterFlash' },
    { appId: 'exampleArmedCharacterFlash' }
  );
  const mesh = existsOrThrow(world.getComponent(flash, ComponentType.OBJECT3D), 'No flash').value;
  mesh.visible = false;
  // In the pistol's frame (the socket's): its barrel is along +z
  attachToBone(flash, {
    instance: hero,
    socket: 'weaponR',
    offset: { position: { x: 0, y: 0.064, z: 0.22 } },
  });
  let timer = 0;
  onEvent(
    getEventChannel('animation.notify'),
    ({ notify }) => {
      if (notify !== 'shot') return;
      mesh.visible = true;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => (mesh.visible = false), 50);
    },
    { entityId: hero, untilSceneExit: true }
  );
  return () => window.clearTimeout(timer);
};
// #endregion flash

// #region hit (shown in the Hub: hub/pages/examples/armed-character/)
/** A hit on the chest from the target's side: where it came from, then the reaction */
const takeHit = (hero: number, from: (typeof TARGETS)[number]) => {
  const angles = { yaw: 0, pitch: 0 };
  if (!getAimAngles(hero, from, angles)) return;
  setAnimationFact(hero, 'hitYaw', angles.yaw);
  setAnimationFact(hero, 'hitArea', 'CHEST');
  requestAnimationAction(hero, 'hit');
};
// #endregion hit

export const scene = async () => {
  const world = getECSWorld();
  const hero = existsOrThrow(getEntityIdByAppId(HERO_ID, world), `No character ${HERO_ID}`);
  const markTarget = createTargets();
  await createPistolAsync(hero);
  const stopFlash = createMuzzleFlash(hero);

  // #region keys (shown in the Hub: hub/pages/examples/armed-character/)
  const armed: ArmedState = { isArmed: false, target: 0 };
  markTarget(armed.target);
  startTurning(armed);
  startAiming(hero, armed);

  // The graph draws and holsters by the Fact alone
  const setArmed = (isArmed: boolean) => {
    armed.isArmed = isArmed;
    setAnimationFact(hero, 'stance', isArmed ? 'PISTOL' : 'UNARMED');
  };
  const keys = existsOrThrow(getActionMap('exampleArmedCharacterPlayer'), 'No input map');
  keys.onPressed('draw', () => setArmed(!armed.isArmed));
  keys.onPressed('nextTarget', () => {
    armed.target = (armed.target + 1) % TARGETS.length;
    markTarget(armed.target);
  });
  // A press a little early still counts: the last shot or the draw is still playing
  keys.onPressed('fire', () => requestAnimationAction(hero, 'fire', { wait: 0.3 }));
  keys.onPressed('reload', () => requestAnimationAction(hero, 'reload', { wait: 0.3 }));
  keys.onPressed('hit', () => takeHit(hero, TARGETS[armed.target]));
  // #endregion keys

  // #region action-events (shown in the Hub: hub/pages/examples/armed-character/)
  const KEYS =
    'W A S D or the arrows: move · Shift (hold): run · F: draw or holster · T: next target\n' +
    'Left button or Space: fire · R: reload · G: take a hit';
  const hud = createExampleHud(`${KEYS}\nLast action: none`);
  onEvent(
    getEventChannel('animation.action'),
    ({ type, action }) => hud.updateText(`${KEYS}\nLast action: ${action} ${type}`),
    { entityId: hero, untilSceneExit: true }
  );
  // #endregion action-events

  // ?exampleArmedCharacterDrawn=true starts with the pistol drawn
  if (new URLSearchParams(window.location.search).get('exampleArmedCharacterDrawn') === 'true') {
    setArmed(true);
  }

  createFollowObjectCameraRig({
    id: 'exampleArmedCharacterCam',
    sceneId: SCENE_ID,
    camera: existsOrThrow(getCameraByAppId('exampleArmedCharacterCamera'), 'No example camera'),
    targetMesh: existsOrThrow(getGroupByAppId(HERO_ID), 'No character visual'),
    offset: { x: 0, y: 2.2, z: 6 },
    orientation: 'FIXED',
  });

  registerOnSceneExit(SCENE_ID, () => {
    world.removeSystem(TURN_SYSTEM_ID);
    world.removeSystem(AIM_SYSTEM_ID);
    stopFlash();
  });
};
