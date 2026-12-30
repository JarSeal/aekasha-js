import {
  APP_RENDER_SYNC_ORDER,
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
  setAnimationTarget,
} from 'aekasha/animation';
import { getCharacterById } from 'aekasha/character';
import { createLines } from 'aekasha/lines';
import { getPhysicsSimClock } from 'aekasha/physics';
import { createFollowObjectCameraRig } from 'aekasha/toolkit/ecs';
import { createExampleHud } from '../exampleHud';

// The upper body's example: the toolkit's locomotion graph with a pistol and a rifle over it. The
// character, its graph and its clip sets are the scene JSON's
// (`exampleArmedCharacterHero.character.json`); the code here is what an app writes: the stance,
// each gun between its sockets (the pistol's holster on the hip, the rifle slung on the back), the
// body turned to the target (in the physics step), the aim (each frame) with the barrel put exactly
// on it (the graph's AIM_IK; a laser shows it), the hands on the guns (the graph's HAND_IKs: the
// right on the gun's grip where it rests as it draws and holsters, the left on the pistol in the
// two-hand grip or under the rifle's handguard), the actions, and the head looking at an orb.

const SCENE_ID = 'exampleArmedCharacter';
/** The scene JSON's character: its id is its visual's app id, its entity the animated instance */
const HERO_ID = 'exampleArmedCharacterHero';
const TURN_SYSTEM_ID = 'exampleArmedCharacter:turn';
const AIM_SYSTEM_ID = 'exampleArmedCharacter:aim';
const LASER_SYSTEM_ID = 'exampleArmedCharacter:laser';
const LOOK_SYSTEM_ID = 'exampleArmedCharacter:look';
// #region gun-data (shown in the Hub: hub/pages/examples/armed-character/)
/**
 * The two guns, each in the frame the `weaponR` socket holds it by (the grip at its origin, the
 * barrel along +z): its asset, its stance, the rig's socket it rests in and the graph's target set
 * to that socket (the right hand meets the grip there), its draw's and holster's clips (each tells
 * a `grip` notify where the hand takes or leaves it), its muzzle, and where the left hand holds it
 * (the graph's target and its offset on the gun, metres and degrees: the pistol's two-hand grip,
 * for the left hand's `weaponL`; the rifle's handguard, for its `palmL`).
 */
const GUNS = {
  pistol: {
    asset: 'pistol',
    stance: 'PISTOL',
    rest: 'holsterR',
    restTarget: 'holster',
    draw: 'Pistol_Draw',
    holster: 'Pistol_Holster',
    muzzle: { x: 0, y: 0.064, z: 0.181 },
    hold: {
      target: 'supportGrip',
      offset: {
        position: { x: 0.0174, y: -0.0519, z: -0.0444 },
        rotation: { x: -3.4, y: -32.1, z: -50.2 },
      },
    },
  },
  rifle: {
    asset: 'rifle',
    stance: 'RIFLE',
    rest: 'rifleBack',
    restTarget: 'rifleSling',
    draw: 'Rifle_Draw',
    holster: 'Rifle_Holster',
    muzzle: { x: 0, y: 0.076, z: 0.599 },
    hold: {
      target: 'handguard',
      offset: { position: { x: 0.0172, y: 0.0514, z: 0.25 }, rotation: { x: -90, y: -35, z: 90 } },
    },
  },
} as const;
type GunName = keyof typeof GUNS;
const GUN_NAMES = Object.keys(GUNS) as GunName[];
// #endregion gun-data

/** The orb's circle round the floor's centre: its radius (metres), the steps a round takes (20 s at
 * 60 steps a second) and where it starts (radians from +x toward +z) */
const ORB_RADIUS = 4.5;
const ORB_STEPS_ROUND = 1200;
const ORB_START = -1.94;

/** Where the targets hang: each on another side of the floor, at another height */
const TARGETS = [
  { x: 2.6, y: 1.8, z: 0.6 },
  { x: -2.4, y: 0.4, z: 2.8 },
  { x: -1.8, y: 2.3, z: -3.5 },
] as const;

/** What the keys change and the systems read: the gun picked, whether it's out (the stance), the
 * gun in the hand (between its draw's and its holster's grip; null none), the target aimed at,
 * whether the head looks */
type ArmedState = {
  gun: GunName;
  isArmed: boolean;
  inHand: GunName | null;
  target: number;
  isLooking: boolean;
};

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

// #region guns (shown in the Hub: hub/pages/examples/armed-character/)
/** Each gun where it rests, moved to the hand and back in the frame the hand takes or leaves it:
 * its draw's and its holster's clips tell a `grip` notify there. The graph's hand targets, set
 * once: the right hand meets the gun's grip where it rests, and the left holds the gun while it
 * aims. The gun in the hand is the graph's `barrel`, whose AIM_IK puts it on the aim point. */
const createGunsAsync = async (hero: number, armed: ArmedState) => {
  const spawnAsync = async (name: GunName) => {
    const gun = GUNS[name];
    const { meshEntityIds } = await spawnImportedAsset(gun.asset, {
      material: 'mannequinVertexColors',
      castShadow: true,
    });
    const entity = meshEntityIds[0];
    attachToBone(entity, { instance: hero, socket: gun.rest });
    setAnimationTarget(hero, gun.restTarget, { socket: gun.rest });
    setAnimationTarget(hero, gun.hold.target, { entity, offset: gun.hold.offset });
    return entity;
  };
  const guns = { pistol: await spawnAsync('pistol'), rifle: await spawnAsync('rifle') };
  onEvent(
    getEventChannel('animation.notify'),
    ({ notify, clip }) => {
      if (notify !== 'grip') return;
      for (const name of GUN_NAMES) {
        const gun = GUNS[name];
        if (clip === gun.draw) {
          armed.inHand = name;
          attachToBone(guns[name], { instance: hero, socket: 'weaponR' });
          setAnimationTarget(hero, 'barrel', {
            entity: guns[name],
            offset: { position: gun.muzzle },
          });
        } else if (clip === gun.holster) {
          armed.inHand = null;
          attachToBone(guns[name], { instance: hero, socket: gun.rest });
        }
      }
    },
    { entityId: hero, untilSceneExit: true }
  );
  return guns;
};
// #endregion guns

// #region turn (shown in the Hub: hub/pages/examples/armed-character/)
/** The body's half of the aim, in the simulation: while a gun is out the character faces its
 * target, so its moves are strafes. Holstered, the facing is the brain's again, which turns it to
 * its move. */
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
 * graph turns the spine and raises the arms by (it takes up what the body hasn't turned yet), and
 * the target itself as the graph's aim point. The graph's `barrel` is the gun in the hand (set at
 * its draw's grip, `createGunsAsync`): its AIM_IK then turns the spine by what's left, so the
 * barrel lands exactly on the point. */
const startAiming = (hero: number, armed: Readonly<ArmedState>) => {
  // Made once, not each frame: the calls copy what they read
  const angles = { yaw: 0, pitch: 0 };
  const fromHand = { role: 'RIGHT_HAND' } as const;
  const aimAt: { position: (typeof TARGETS)[number] } = { position: TARGETS[0] };
  getECSWorld().addSystem(ECSSystemStage.APP_LOGIC, AIM_SYSTEM_ID, () => {
    const target = TARGETS[armed.target];
    if (!armed.isArmed || !getAimAngles(hero, target, angles, fromHand)) return;
    setAnimationFact(hero, 'aimYaw', angles.yaw);
    setAnimationFact(hero, 'aimPitch', angles.pitch);
    // The call copies the point
    aimAt.position = target;
    setAnimationTarget(hero, 'aim', aimAt);
  });
};
// #endregion aim

// #region laser (shown in the Hub: hub/pages/examples/armed-character/)
/** A laser along a gun's barrel while it's in the hand, as long as the target is far: it ends on
 * the target when the barrel points at it. A line parented to the gun at its muzzle, stretched
 * along +z after the bone sockets have placed the gun this frame. */
const createLaser = (gunEntity: number, name: GunName, armed: Readonly<ArmedState>) => {
  const world = getECSWorld();
  const muzzle = GUNS[name].muzzle;
  const laser = createLines({
    id: `exampleArmedCharacterLaser:${name}`,
    segments: [0, 0, 0, 0, 0, 1],
    color: '#ff3b30',
    width: 2,
    attach: { to: 'ENTITY', entityId: gunEntity },
    localTransform: { position: muzzle },
    visible: false,
  });
  const gunObject = existsOrThrow(
    world.getComponent(gunEntity, ComponentType.OBJECT3D),
    `No ${name}`
  ).value;
  // Made once, not each frame
  const stretch = { scale: { x: 1, y: 1, z: 1 } };
  world.addSystem(
    ECSSystemStage.APP_RENDER_SYNC,
    `${LASER_SYSTEM_ID}:${name}`,
    () => {
      const isShown = armed.isArmed && armed.inHand === name;
      laser.setVisible(isShown);
      if (!isShown) return;
      // The muzzle in the world, from the gun's world matrix as the sockets left it
      gunObject.updateWorldMatrix(true, false);
      const e = gunObject.matrixWorld.elements;
      const { x, y, z } = TARGETS[armed.target];
      const dx = e[4] * muzzle.y + e[8] * muzzle.z + e[12] - x;
      const dy = e[5] * muzzle.y + e[9] * muzzle.z + e[13] - y;
      const dz = e[6] * muzzle.y + e[10] * muzzle.z + e[14] - z;
      stretch.scale.z = Math.sqrt(dx * dx + dy * dy + dz * dz);
      laser.setLocalTransform(stretch);
    },
    APP_RENDER_SYNC_ORDER.POSE_CONSUMERS
  );
};
// #endregion laser

// #region look (shown in the Hub: hub/pages/examples/armed-character/)
/** An orb circling the floor, which the head follows: the graph's LOOK_AT turns the spine, the
 * neck and the head toward its `lookAt` target (with a gun out, the chest stays on the aim and
 * the neck and head turn), and eases back when it's past 100° off the visual's forward or cleared.
 * Its place comes from the physics' step clock, so it's the same at a given step on every run. */
const startLooking = (hero: number, armed: Readonly<ArmedState>) => {
  const world = getECSWorld();
  const orb = createMeshEntity(
    { geo: 'exampleArmedCharacterOrbGeo', mat: 'exampleArmedCharacterOrb' },
    { appId: 'exampleArmedCharacterOrb' }
  );
  // Made once and written in place: the calls copy what they read
  const position = { x: 0, y: 0, z: 0 };
  const transform = { pos: position };
  const lookAt = { position };
  world.addSystem(ECSSystemStage.APP_LOGIC, LOOK_SYSTEM_ID, () => {
    const turn = (getPhysicsSimClock() / ORB_STEPS_ROUND) * Math.PI * 2 + ORB_START;
    position.x = ORB_RADIUS * Math.cos(turn);
    position.y = 1.9 + 0.4 * Math.sin(turn * 3);
    position.z = ORB_RADIUS * Math.sin(turn);
    world.setTransform(orb, transform);
    if (armed.isLooking) setAnimationTarget(hero, 'lookAt', lookAt);
  });
  return (isLooking: boolean) => {
    if (!isLooking) setAnimationTarget(hero, 'lookAt', null);
  };
};
// #endregion look

// #region flash (shown in the Hub: hub/pages/examples/armed-character/)
/** A shot's flash: a small mesh at the muzzle of the gun in the hand, shown for a moment at the
 * shot's notify. Only its look: a game casts the shot's ray in the simulation. */
const createMuzzleFlash = (hero: number, armed: Readonly<ArmedState>) => {
  const world = getECSWorld();
  const flash = createMeshEntity(
    { geo: 'exampleArmedCharacterFlashGeo', mat: 'exampleArmedCharacterFlash' },
    { appId: 'exampleArmedCharacterFlash' }
  );
  const mesh = existsOrThrow(world.getComponent(flash, ComponentType.OBJECT3D), 'No flash').value;
  mesh.visible = false;
  let timer = 0;
  onEvent(
    getEventChannel('animation.notify'),
    ({ notify }) => {
      if (notify !== 'shot' || !armed.inHand) return;
      // At the muzzle, in the gun's frame (the socket's)
      const position = GUNS[armed.inHand].muzzle;
      attachToBone(flash, { instance: hero, socket: 'weaponR', offset: { position } });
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
  const params = new URLSearchParams(window.location.search);
  // ?exampleArmedCharacterGun=rifle starts with the rifle picked
  const armed: ArmedState = {
    gun: params.get('exampleArmedCharacterGun') === 'rifle' ? 'rifle' : 'pistol',
    isArmed: false,
    inHand: null,
    target: 0,
    isLooking: true,
  };
  const guns = await createGunsAsync(hero, armed);
  const stopFlash = createMuzzleFlash(hero, armed);
  for (const name of GUN_NAMES) createLaser(guns[name], name, armed);
  const setLooking = startLooking(hero, armed);

  // #region keys (shown in the Hub: hub/pages/examples/armed-character/)
  markTarget(armed.target);
  startTurning(armed);
  startAiming(hero, armed);

  // The graph draws and holsters by the Fact alone: from one gun to the other, it holsters the one
  // and draws the other
  const setArmed = (isArmed: boolean) => {
    armed.isArmed = isArmed;
    setAnimationFact(hero, 'stance', isArmed ? GUNS[armed.gun].stance : 'UNARMED');
  };
  const keys = existsOrThrow(getActionMap('exampleArmedCharacterPlayer'), 'No input map');
  keys.onPressed('draw', () => setArmed(!armed.isArmed));
  keys.onPressed('switchGun', () => {
    armed.gun = armed.gun === 'pistol' ? 'rifle' : 'pistol';
    if (armed.isArmed) setArmed(true);
  });
  keys.onPressed('nextTarget', () => {
    armed.target = (armed.target + 1) % TARGETS.length;
    markTarget(armed.target);
  });
  // A press a little early still counts: the draw or a reload is still playing
  keys.onPressed('fire', () => requestAnimationAction(hero, 'fire', { wait: 0.3 }));
  keys.onPressed('reload', () => requestAnimationAction(hero, 'reload', { wait: 0.3 }));
  keys.onPressed('hit', () => takeHit(hero, TARGETS[armed.target]));
  keys.onPressed('look', () => {
    armed.isLooking = !armed.isLooking;
    setLooking(armed.isLooking);
  });
  // #endregion keys

  // #region action-events (shown in the Hub: hub/pages/examples/armed-character/)
  const KEYS =
    'W A S D or the arrows: move · Shift (hold): run · F: draw or holster · Q: pistol or rifle\n' +
    'T: next target · Left button or Space: fire · R: reload · G: take a hit · L: look at the orb or not';
  const hud = createExampleHud(`${KEYS}\nLast action: none`);
  onEvent(
    getEventChannel('animation.action'),
    ({ type, action }) => hud.updateText(`${KEYS}\nLast action: ${action} ${type}`),
    { entityId: hero, untilSceneExit: true }
  );
  // #endregion action-events

  // ?exampleArmedCharacterDrawn=true starts with the gun picked drawn
  if (params.get('exampleArmedCharacterDrawn') === 'true') setArmed(true);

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
    for (const name of GUN_NAMES) world.removeSystem(`${LASER_SYSTEM_ID}:${name}`);
    world.removeSystem(LOOK_SYSTEM_ID);
    stopFlash();
  });
};
