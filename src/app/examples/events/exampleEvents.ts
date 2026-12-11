import * as THREE from 'three/webgpu';
import {
  ComponentType,
  emitEvent,
  getECSWorld,
  getEntityIdByAppId,
  getEventChannel,
  hasEventListeners,
  lwarn,
  onEvent,
  registerOnSceneExit,
} from 'aekasha';
import { getBoneWorldMatrix } from 'aekasha/animation';
import { getCharacterById, type DynamicCharacterState } from 'aekasha/character';
import { createDecalPool, spawnDecalAsync, type AtlasDecalSource } from 'aekasha/decals';
import { createExampleHud } from '../exampleHud';
import { createLandingPuffs } from './exampleEventsPuffs';
import { createFootstepBlips } from './exampleEventsSound';
import { startExampleEventsWalker } from './exampleEventsWalker';

// The engine events' example: a character on an animation graph (its scene JSON's `characters`,
// `exampleEventsWalker.character.json`) walks, runs and jumps round a loop. Its clip set's foot
// notifies, told on `animation.notify` with their bones, stamp footprints; its landings, told on
// `character.stepEvent`, raise dust; and the app's own channel, `app.footstepCount`, carries the
// count to the HUD. No listener imports the code that tells the events.
//
// It's the sound feature's example too, when that lands: the footstep blip
// (`exampleEventsSound.ts`, behind a "Sound on" button) is a WebAudio stand-in, and every part the
// sound feature replaces is marked `// SOUND SYSTEM:`. The events and their listeners stay.

const SCENE_ID = 'exampleEvents';
/** The scene JSON's character: its id is its visual's app id, its entity the animated instance */
const WALKER_ID = 'exampleEventsWalker';
const GROUND_ID = 'exampleEventsGround';

/** A stand-in for a character's presentation offset (a later plan's): the body's origin is its
 * capsule's centre and its forward +x at yaw 0, the mannequin's origin its feet and its forward
 * +z, so its skinned meshes go down by the half height (its config's `height` over 2) and turn a
 * quarter left in the visual's group */
const MESH_POSE = {
  pos: { x: 0, y: -0.9, z: 0 },
  rot: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 },
};

// #region app-channel (shown in the Hub: hub/pages/examples/events/)
/** The app's own channel's event: a footprint was stamped */
export type ExampleFootstepEvent = {
  /** The walker's entity (so a listener can hear one character's) */
  entityId: number;
  /** The footprints stamped since the scene started */
  count: number;
  /** The notify that stamped it: `footL` or `footR` */
  foot: string;
};

// An app's channels are declared by merging into the engine's map: `app.<event>`
declare module 'aekasha' {
  interface EngineEventMap {
    'app.footstepCount': ExampleFootstepEvent;
  }
}
// #endregion app-channel

// #region footprints (shown in the Hub: hub/pages/examples/events/)
const BOOT_PRINT: AtlasDecalSource = { kind: 'ATLAS', cell: 'footprintBoot' };
/** The print's tint: the atlas's albedo replaces the ground's, so it's tinted to the sand */
const PRINT_TINT = '#d8c29a';
/** The print's centre ahead of the ankle (the foot bone's origin), m */
const TOE_OFFSET = 0.06;
const UP = { x: 0, y: 1, z: 0 };
const _foot = new THREE.Matrix4();
const _footPosition = new THREE.Vector3();

/** Stamps a footprint under the walker's foot at each of its foot notifies, and tells the app's
 * channel; the listener goes with the scene */
const startFootprints = (walkerEntityId: number) => {
  const pool = createDecalPool({
    id: 'exampleEventsFootprints',
    material: 'decalsGround_blend',
    atlas: 'decalsGround',
    maxDecals: 64,
  });
  const footsteps = getEventChannel('app.footstepCount');
  // The emitter's own event object, reused: a listener reads it during its call only
  const footstep: ExampleFootstepEvent = { entityId: walkerEntityId, count: 0, foot: '' };
  onEvent(
    getEventChannel('animation.notify'),
    (event) => {
      // The clip set's foot notifies name their bones; another notify has none (-1)
      if (event.boneIndex < 0) return;
      // The scene JSON's ground: made after the scene code, so found when a foot lands
      const groundEntityId = getEntityIdByAppId(GROUND_ID);
      if (groundEntityId === undefined) return;
      if (!getBoneWorldMatrix(event.entityId, event.boneIndex, _foot)) return;
      _footPosition.setFromMatrixPosition(_foot);
      const state = getCharacterById(WALKER_ID)?.controller?.state as
        | Readonly<DynamicCharacterState>
        | undefined;
      // The facing is (cos yaw, -sin yaw) on x, z: the print's toe (its cell's top) along it
      const yaw = state?.charRotation ?? 0;
      const headX = Math.cos(yaw);
      const headZ = -Math.sin(yaw);
      // The event is borrowed: what the spawn needs is copied into its own options before it
      // awaits (its first call loads the ground mesh's decal code)
      void spawnDecalAsync(pool, {
        target: groundEntityId,
        position: {
          x: _footPosition.x + headX * TOE_OFFSET,
          y: 0,
          z: _footPosition.z + headZ * TOE_OFFSET,
        },
        normal: UP,
        rotation: Math.atan2(-headX, -headZ),
        source: BOOT_PRINT,
        color: PRINT_TINT,
        lifetimeSec: 30,
        fadeSec: 4,
      });
      footstep.count++;
      // Nothing to fill while nobody listens
      if (!hasEventListeners(footsteps)) return;
      footstep.foot = event.notify;
      emitEvent(footsteps, footstep);
    },
    // This walker's notifies only, until the scene exits
    { entityId: walkerEntityId, untilSceneExit: true }
  );
};
// #endregion footprints

// #region footstep-sound (shown in the Hub: hub/pages/examples/events/)
const _soundAt = new THREE.Matrix4();

/** Plays a footstep at each of the walker's foot notifies, its volume the notify's weight (a
 * second listener on the channel: the footprints' doesn't know it); it goes with the scene */
const startFootstepSound = (walkerEntityId: number) => {
  const blips = createFootstepBlips();
  onEvent(
    getEventChannel('animation.notify'),
    (event) => {
      if (event.boneIndex < 0) return;
      // SOUND SYSTEM: replaced by a positional sound at the foot (read here, used by nothing yet)
      getBoneWorldMatrix(event.entityId, event.boneIndex, _soundAt);
      // The weight is the clip's share of the pose: a step of a clip fading in is quieter
      blips.playBlip(event.notify, event.weight);
    },
    { entityId: walkerEntityId, untilSceneExit: true }
  );
  return blips.dispose;
};
// #endregion footstep-sound

// #region landings (shown in the Hub: hub/pages/examples/events/)
/** Raises a dust puff where the walker lands, its size by the landing's speed, and counts the
 * landings; the listener goes with the scene */
const startLandingPuffs = (walkerEntityId: number, onLanding: () => void) => {
  const puffs = createLandingPuffs();
  const world = getECSWorld();
  onEvent(
    getEventChannel('character.stepEvent'),
    (event) => {
      if (event.type !== 'LAND') return;
      // Told once the shown body touches down: its Object3D is where it's drawn
      const body = world.getComponent(event.entityId, ComponentType.OBJECT3D)?.value;
      if (!body) return;
      puffs.spawn(body.position.x, body.position.z, 0.3 * Math.abs(event.verticalSpeed));
      onLanding();
    },
    { entityId: walkerEntityId, untilSceneExit: true }
  );
  return puffs.dispose;
};
// #endregion landings

export const scene = async () => {
  const world = getECSWorld();
  const walkerEntityId = getEntityIdByAppId(WALKER_ID, world);
  const instance =
    walkerEntityId === undefined
      ? undefined
      : world.getComponent(walkerEntityId, ComponentType.ANIMATION);
  if (walkerEntityId === undefined || !instance) {
    lwarn(`${SCENE_ID}: the scene JSON's character "${WALKER_ID}" has no animated instance.`);
    return;
  }
  for (const meshId of instance.meshEntityIds) {
    world.setTransform(meshId, MESH_POSE);
    const mesh = world.getComponent(meshId, ComponentType.OBJECT3D)?.value;
    if (mesh) mesh.castShadow = true;
  }

  const hud = createExampleHud('Footsteps: 0 · Landings: 0');
  let footsteps = 0;
  let landings = 0;
  const showCounts = () => hud.updateText(`Footsteps: ${footsteps} · Landings: ${landings}`);
  // #region hud-counter (shown in the Hub: hub/pages/examples/events/)
  // The HUD hears the app's channel: it imports nothing of the footprints' code
  onEvent(
    getEventChannel('app.footstepCount'),
    (event) => {
      footsteps = event.count;
      showCounts();
    },
    { untilSceneExit: true }
  );
  // #endregion hud-counter

  startFootprints(walkerEntityId);
  const stopPuffs = startLandingPuffs(walkerEntityId, () => {
    landings++;
    showCounts();
  });
  const stopSound = startFootstepSound(walkerEntityId);
  const stopWalker = startExampleEventsWalker(world, WALKER_ID);
  registerOnSceneExit(SCENE_ID, () => {
    stopWalker();
    stopPuffs();
    stopSound();
  });
};
