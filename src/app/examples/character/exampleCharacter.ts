import * as THREE from 'three/webgpu';
import {
  APP_RENDER_SYNC_ORDER,
  createGroupEntity,
  createMeshEntity,
  ECSSystemStage,
  existsOrThrow,
  getActionMap,
  getCameraByAppId,
  getECSWorld,
  getGroupByAppId,
  getMeshByAppId,
  registerOnSceneExit,
  spawnImportedAsset,
} from 'aekasha';
import { setAnimationGraphAsync } from 'aekasha/animation';
import { createDynamicCharacter } from 'aekasha/character';
import type {
  CharacterCrouchPose,
  CharacterObject,
  DynamicCharacterController,
} from 'aekasha/character';
import { createPhysicsEntity } from 'aekasha/physics';
import { createFollowObjectCameraRig } from 'aekasha/toolkit/ecs';
import { createSegmentedControl } from 'aekasha/ui';
import { createExampleHud } from '../exampleHud';

const SCENE_ID = 'exampleCharacter';
const CHARACTER_ID = 'exampleCharacterPlayer';
const CAMERA_RIG_ID = 'exampleCharacterCam';
const CROUCH_POSE_SYSTEM_ID = 'exampleCharacterCrouchPose';
const MANNEQUIN_APP_ID = 'exampleCharacterMannequin';
/** Where the character starts: the ground's top is at y = 0, the capsule's centre 0.8 above it */
const SPAWN = { x: 0, y: 1, z: 3 };

// #region character-level (shown in the Hub: hub/pages/examples/character/)
type Vec3 = [x: number, y: number, z: number];
type Block = {
  size: Vec3;
  at: Vec3;
  color: string;
  tiltX?: number;
  /** The body's user data, which the character's controller reads from the ground it stands on */
  userData?: Record<string, unknown>;
};

const GREY = '#59606e';
const DARK = '#474d59';
const ORANGE = '#e8833a';
const GREEN = '#7cc46b';
const PURPLE = '#c26bc4';
const RED = '#d9534f';
const X_AXIS = new THREE.Vector3(1, 0, 0);

const BLOCKS: Block[] = [
  // The ground, its top at y = 0, and a low wall round it
  { size: [30, 0.5, 30], at: [0, -0.25, 0], color: GREY },
  { size: [31, 1, 0.5], at: [0, 0.5, -15.25], color: DARK },
  { size: [31, 1, 0.5], at: [0, 0.5, 15.25], color: DARK },
  { size: [0.5, 1, 30], at: [-15.25, 0.5, 0], color: DARK },
  { size: [0.5, 1, 30], at: [15.25, 0.5, 0], color: DARK },
  // Crates to walk round, and a low block to jump onto
  { size: [1, 1, 1], at: [-3, 0.5, 7], color: ORANGE },
  { size: [1, 1, 1], at: [4, 0.5, 6], color: ORANGE },
  { size: [1, 1, 1], at: [-0.5, 0.5, -7], color: ORANGE },
  { size: [1, 1, 1], at: [0.6, 0.5, -7.2], color: ORANGE },
  { size: [2, 0.5, 2], at: [9, 0.25, 2], color: GREEN },
  // The platforms the stairs and the ramp lead up to
  { size: [3, 1, 3], at: [-6, 0.5, -5.5], color: PURPLE },
  { size: [3, 1.5, 3], at: [6, 0.75, -8.5], color: PURPLE },
  // A 2 m ledge 2.5 m East of the ramp's platform: a jump pressed a moment after running off the
  // platform's edge still gets there (jumpGraceTime, below); one from the ground can't
  { size: [3, 2, 3], at: [11.5, 1, -8.5], color: GREEN },
  // A trampoline pad: a jump from it is 1.41 times as fast (twice as high), up onto the 2 m block
  // a jump from the ground can't reach
  { size: [2, 0.2, 2], at: [-10, 0.1, 3.5], color: RED, userData: { jumpMultiplier: 1.41 } },
  { size: [3, 2, 3], at: [-10, 1, 0.5], color: GREEN },
  // A tunnel under a 1.4 m roof, to go through crouched (the character is 1.6 m tall, 1.2 m
  // crouched)
  { size: [0.3, 1.4, 4], at: [-9.35, 0.7, 10], color: DARK },
  { size: [0.3, 1.4, 4], at: [-6.65, 0.7, 10], color: DARK },
  { size: [3, 0.3, 4], at: [-8, 1.55, 10], color: DARK },
];

/** A box mesh with a FIXED box body of the same size: nothing moves it */
const createBlock = async ({
  size: [width, height, depth],
  at: [x, y, z],
  color,
  tiltX = 0,
  userData,
}: Block) => {
  const rotation = new THREE.Quaternion().setFromAxisAngle(X_AXIS, tiltX);
  const entityId = createMeshEntity({
    // A geometry per size and a material per colour: an id is registered with its first params
    geo: {
      id: `exampleCharacterBox_${width}_${height}_${depth}`,
      type: 'BOX',
      params: { width, height, depth },
    },
    mat: { id: `exampleCharacter_${color}`, type: 'STANDARD', params: { color } },
    position: { x, y, z },
    quaternion: rotation,
    castShadow: true,
    receiveShadow: true,
  });
  await createPhysicsEntity({
    colliders: { type: 'BOX', hx: width / 2, hy: height / 2, hz: depth / 2 },
    body: { rigidType: 'FIXED', translation: { x, y, z }, rotation, userData },
    target: entityId,
  });
};

/** A box `thickness` thick, tilted about X, whose top face rises from `from` to `to` ([y, z],
 * North, -Z, being up): its length, tilt and centre */
const getSlope = (from: [y: number, z: number], to: [y: number, z: number], thickness: number) => {
  const run = from[1] - to[1];
  const rise = to[0] - from[0];
  const angle = Math.atan2(rise, run);
  // The top face's middle, moved down half the thickness along the face's normal
  const y = (from[0] + to[0]) / 2 - (Math.cos(angle) * thickness) / 2;
  const z = (from[1] + to[1]) / 2 - (Math.sin(angle) * thickness) / 2;
  return { length: Math.hypot(run, rise), angle, y, z };
};

/** A ramp up to the 1.5 m platform: 17°, the controller walks up to 45° (maxWalkableAngle) */
const createRamp = () => {
  const ramp = getSlope([0, -2], [1.5, -7], 0.2);
  return createBlock({
    size: [3, 0.2, ramp.length],
    at: [6, ramp.y, ramp.z],
    color: PURPLE,
    tiltX: ramp.angle,
  });
};

/** Stairs up to the 1 m platform: four 0.2 m steps, drawn only. A capsule catches on a step's
 * edge, so the body walks up one smooth slope under them, through the middle of each step. */
const createStairs = () => {
  for (let i = 0; i < 4; i++) {
    const height = 0.2 * (i + 1);
    createMeshEntity({
      geo: {
        id: `exampleCharacterStep${i}`,
        type: 'BOX',
        params: { width: 3, height, depth: 0.5 },
      },
      mat: { id: `exampleCharacter_${PURPLE}`, type: 'STANDARD', params: { color: PURPLE } },
      position: { x: -6, y: height / 2, z: -2.25 - 0.5 * i },
      castShadow: true,
      receiveShadow: true,
    });
  }
  const stairs = getSlope([0, -1.75], [1, -4.25], 0.2);
  return createPhysicsEntity({
    colliders: { type: 'BOX', hx: 1.5, hy: 0.1, hz: stairs.length / 2 },
    body: {
      rigidType: 'FIXED',
      translation: { x: -6, y: stairs.y, z: stairs.z },
      rotation: new THREE.Quaternion().setFromAxisAngle(X_AXIS, stairs.angle),
    },
  });
};

/** Every body requested at once, then awaited together: a create sends its body before its first
 * await, so the bodies are made in this order, as one by one */
const createLevel = () => Promise.all([...BLOCKS.map(createBlock), createRamp(), createStairs()]);
// #endregion character-level

// #region character-visual (shown in the Hub: hub/pages/examples/character/)
/** The character's look: a capsule of the body's size with a nose on +X, its forward at yaw 0,
 * in a group the body moves, so the capsule can lean in it as the character crouches. The
 * controller never reads it, so any Object3D works (a skinned mesh, a group). */
const createCharacterVisual = () => {
  createMeshEntity(
    {
      geo: {
        id: 'exampleCharacterNoseGeo',
        type: 'BOX',
        params: { width: 0.5, height: 0.2, depth: 0.25 },
      },
      mat: { id: 'exampleCharacterNose', type: 'STANDARD', params: { color: '#333333' } },
      position: { x: 0.45, y: 0.45 },
    },
    // Not in the scene: it goes into the capsule below
    { appId: 'exampleCharacterNose', doNotAddToScene: true }
  );
  createMeshEntity(
    {
      // three's capsule height is the straight part's: 1.6 m tall in all, 0.5 m radius
      geo: {
        id: 'exampleCharacterBodyGeo',
        type: 'CAPSULE',
        params: { radius: 0.5, height: 0.6, capSegments: 8, radialSegments: 24 },
      },
      mat: { id: 'exampleCharacterBody', type: 'STANDARD', params: { color: '#f2c14e' } },
      castShadow: true,
      receiveShadow: true,
    },
    { appId: 'exampleCharacterBody', doNotAddToScene: true }
  );
  const capsule = existsOrThrow(getMeshByAppId('exampleCharacterBody'), 'No character body mesh');
  capsule.add(existsOrThrow(getMeshByAppId('exampleCharacterNose'), 'No nose mesh'));
  createGroupEntity({ appId: 'exampleCharacterVisual', objects: [capsule] });
  const root = existsOrThrow(getGroupByAppId('exampleCharacterVisual'), 'No character visual');
  return { root, capsule };
};
// #endregion character-visual

// #region crouch-pose (shown in the Hub: hub/pages/examples/character/, hub/pages/features/characters/)
const _pose: CharacterCrouchPose = {
  pivot: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  translation: { x: 0, y: 0, z: 0 },
};
const _turnedPivot = new THREE.Vector3();

/** Leans the capsule mesh as the controller leans the collider: the body plan's crouch pose at
 * the controller's `crouchBlend`, set on every frame the blend has changed while the capsule is
 * shown, before the frame's poses are read (the camera rig's included) */
const followCrouchPose = (capsule: THREE.Object3D, controller: DynamicCharacterController) => {
  const { body, dims } = controller.probes;
  let shownBlend = 0;
  const world = getECSWorld();
  world.addSystem(
    ECSSystemStage.APP_RENDER_SYNC,
    CROUCH_POSE_SYSTEM_ID,
    () => {
      const blend = controller.state.crouchBlend;
      if (blend === shownBlend || !capsule.visible) return;
      shownBlend = blend;
      const pose = body.getCrouchPose?.(dims, blend, _pose);
      if (!pose) return;
      // A point at rest at v goes to pivot + rotation × (v − pivot) + translation: the capsule's
      // centre, at rest at the root's origin, to pivot − rotation × pivot + translation
      const { pivot, rotation, translation } = pose;
      capsule.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
      _turnedPivot.set(pivot.x, pivot.y, pivot.z).applyQuaternion(capsule.quaternion);
      capsule.position.set(
        pivot.x - _turnedPivot.x + translation.x,
        pivot.y - _turnedPivot.y + translation.y,
        pivot.z - _turnedPivot.z + translation.z
      );
    },
    APP_RENDER_SYNC_ORDER.POSE_PRODUCERS
  );
  registerOnSceneExit(SCENE_ID, () => world.removeSystem(CROUCH_POSE_SYSTEM_ID));
};
// #endregion crouch-pose

// #region character-mannequin (shown in the Hub: hub/pages/examples/character/)
/** The character's two looks: the capsule (the default) and the mannequin */
type Look = 'CAPSULE' | 'MANNEQUIN';

/**
 * The character's second look: the Ækasha mannequin (the toolkit's, which the scene JSON lists
 * with the toolkit's locomotion graph and its clip set) in the visual's root beside the capsule,
 * hidden until it's picked. Its pieces are a group, the animated instance's root, which the body
 * moves through the visual's root. On the graph the character's state fills its Facts, and it
 * stands on the body: down half the capsule's height, turned to its +x, scaled to its 1.6 m.
 */
const createMannequinAsync = async (root: THREE.Object3D, character: CharacterObject) => {
  const { groupEntityId } = await spawnImportedAsset('aekashaMannequin', {
    group: true,
    material: 'mannequinVertexColors',
    castShadow: true,
    receiveShadow: true,
    entityOpts: { appId: MANNEQUIN_APP_ID },
  });
  const mannequin = existsOrThrow(getGroupByAppId(MANNEQUIN_APP_ID), 'No mannequin');
  mannequin.visible = false;
  root.add(mannequin);
  await setAnimationGraphAsync(
    existsOrThrow(groupEntityId, 'No mannequin entity'),
    'humanoidLocomotion',
    { clipSets: { locomotion: 'humanoidLocomotion' }, character }
  );
  return mannequin;
};
// #endregion character-mannequin

// #region look-switch (shown in the Hub: hub/pages/examples/character/)
/**
 * The look's switch in the HUD panel, and its key (V, the input map's `look`): shows one look and
 * hides the other. The body, the brain and the camera never change, so a switch mid-walk keeps
 * the path. A hidden look costs nothing: the capsule's crouch pose isn't followed, the mannequin's
 * graph doesn't run, and shown again it starts from the character's state as it is then.
 */
const createLookSwitch = (
  looks: { [look in Look]: THREE.Object3D },
  hud: ReturnType<typeof createExampleHud>
) => {
  const show = (look: Look) => {
    looks.CAPSULE.visible = look === 'CAPSULE';
    looks.MANNEQUIN.visible = look === 'MANNEQUIN';
  };
  // ?exampleCharacterLook=mannequin starts with the mannequin
  const isMannequin =
    new URLSearchParams(window.location.search).get('exampleCharacterLook') === 'mannequin';
  const settings: { look: Look } = { look: isMannequin ? 'MANNEQUIN' : 'CAPSULE' };
  show(settings.look);
  const lookSwitch = createSegmentedControl<Look>({
    label: 'Look',
    target: settings,
    key: 'look',
    options: [
      { value: 'CAPSULE', label: 'Capsule' },
      { value: 'MANNEQUIN', label: 'Mannequin' },
    ],
    onChange: show,
  });
  // The panel takes no pointer: its row does. The kit's dark theme, as the panel is dark
  const row = hud.add({
    style: { display: 'flex', justifyContent: 'center', marginTop: '6px', pointerEvents: 'auto' },
    attr: { 'data-aek-theme': 'dark' },
  });
  row.add(lookSwitch.cmp);
  // A pick with the pointer gives the keys back to the game once its click is done: the focus
  // left on the switch would take the arrows (they pick a segment), which move the character. A
  // switch reached with Tab keeps the focus, and its arrows
  const { elem } = row;
  elem.addEventListener('pointerup', () =>
    requestAnimationFrame(() => {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && elem.contains(focused)) focused.blur();
    })
  );
  // The input map's `look`, at the key's event
  existsOrThrow(getActionMap('exampleCharacterPlayer'), 'No example input map').onPressed(
    'look',
    () => lookSwitch.setValue(settings.look === 'CAPSULE' ? 'MANNEQUIN' : 'CAPSULE')
  );
};
// #endregion look-switch

export const scene = async () => {
  await createLevel();

  // #region dynamic-character (shown in the Hub: hub/pages/examples/character/, hub/pages/features/characters/)
  // A dynamic character (a Rapier body the controller pushes around) on a WORLD_FIXED player
  // brain: its own action map reads the keys at every physics step and writes the intent
  const visual = createCharacterVisual();
  const { character, controller } = await createDynamicCharacter({
    id: CHARACTER_ID,
    name: 'Example character',
    visual: visual.root,
    // Over the defaults: a jump still goes 150 ms after running off a ledge (coyote time; 0 by
    // default), and less steering in the air than the default 0.6, so a jump mostly keeps the
    // speed it left the ground with
    config: { jumpGraceTime: 150, airControl: 0.3 },
    // Below the scene's kill height (its JSON's worldBounds), eg. after jumping over the low wall
    // from a block: back to the start instead of the default delete
    worldBounds: {
      action: 'CALLBACK',
      onExit: ({ world, entityId }) => {
        const body = world.getRigidBody(entityId);
        body?.setTranslation(SPAWN, true);
        body?.setLinvel({ x: 0, y: 0, z: 0 }, true);
        body?.setEnabled(true);
      },
    },
    brain: {
      kind: 'WORLD_FIXED',
      params: {
        // The keys are the input map JSON's (exampleCharacterPlayer.inputMap.json), which the scene
        // JSON names: the load creates the map for this scene only, as the character goes with it.
        // Its crouch is C, not Control: Ctrl+W closes the tab on Windows and Linux
        inputMap: 'exampleCharacterPlayer',
        // Run while Shift is held; C switches crouching on and off (the default, TOGGLE)
        runMode: 'HOLD',
      },
    },
  });
  getECSWorld().getRigidBody(character.entityId)?.setTranslation(SPAWN, true);
  followCrouchPose(visual.capsule, controller);
  // #endregion dynamic-character

  // #region follow-camera (shown in the Hub: hub/pages/examples/character/)
  // South of and above the character, looking North-down without ever turning, and a little
  // ahead of where it's heading. The rig isn't an entity: its sceneId deletes it on the scene's
  // exit, as the character goes with the scene.
  createFollowObjectCameraRig({
    id: CAMERA_RIG_ID,
    sceneId: SCENE_ID,
    camera: existsOrThrow(getCameraByAppId('exampleCharacterCamera'), 'No example camera'),
    targetMesh: visual.root,
    offset: { x: 0, y: 10, z: 8 },
    orientation: 'FIXED',
    lookAhead: { distance: 1.5 },
  });
  // #endregion follow-camera

  // #region character-looks (shown in the Hub: hub/pages/examples/character/)
  // The mannequin beside the capsule in the visual's root, and the switch between them
  const mannequin = await createMannequinAsync(visual.root, character);
  createLookSwitch(
    { CAPSULE: visual.capsule, MANNEQUIN: mannequin },
    createExampleHud(
      'W A S D or the arrows: move · Space: jump · Shift (hold): run · C: crouch · V: the look'
    )
  );
  // #endregion character-looks
};
