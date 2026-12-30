import * as THREE from 'three/webgpu';
import {
  existsOrThrow,
  getCameraByAppId,
  getECSWorld,
  getEventChannel,
  getGroupByAppId,
  onEvent,
  spawnImportedAsset,
} from 'aekasha';
import { getBoneWorldMatrix, setAnimationGraphAsync } from 'aekasha/animation';
import { createDynamicCharacter } from 'aekasha/character';
import type { DynamicCharacter } from 'aekasha/character';
import { getTerrainBlock } from 'aekasha/terrain';
import type { TerrainBlock } from 'aekasha/terrain';
import {
  createFollowObjectCameraRig,
  deleteFollowObjectCameraRig,
  type FollowObjectCameraParams,
} from 'aekasha/toolkit/ecs';
import { createDecalPool, spawnDecal, type AtlasDecalSource } from 'aekasha/decals';
import { registerTerrainDecalSurface } from 'aekasha/toolkit/terrain';

// The showcase's player (p310 Phase 2): the gym's dynamic character with its TANK brain (WASD,
// Space to jump, Shift to run, Ctrl to crouch; a gamepad's left stick), on the coast's beach, the
// scene's camera following it, so the blocks' heightfield colliders are walked as a game would.
// Since p402 Phase 4 it's the gym player's look, the Ækasha mannequin on the toolkit's
// humanoidLocomotion graph: each foot on the rock or step under it by its own rays, its head,
// hands and feet over the ground in a tumble. Its foot notifies stamp footprints (runtime decals,
// p309) under each foot on the block there, tinted to its ground. The decals are visual: they
// follow the animation's notifies, and no simulation reads them.

const POOL_ID = 'terrainShowcaseFootprints';
const CHARACTER_ID = 'showcasePlayer';
/** The player's animated visual's app id (its group, the animated instance's root) */
const VISUAL_APP_ID = 'showcasePlayerVisual';
const CHARACTER_CONFIG = { height: 1.6, radius: 0.5 };
/** Where the player starts: on the coast's beach, west of its inlet, dropped from a little above */
const START = { x: -14, y: 3.5, z: 6 };
/** The follow camera's world-space offset from the character's centre: behind it from the south */
const CAMERA_OFFSET = { x: 0, y: 4.5, z: 9 };
/** The blocks' edge length (the showcase's are all 64 m) */
const BLOCK_SIZE = 64;
/** The clip set's foot notifies (at the feet's roles) */
const FOOT_NOTIFIES = new Set(['footL', 'footR']);
/** A print's centre ahead of the ankle, along the facing (the sole's middle) */
const TOE_OFFSET = 0.06;
/** Each block's print tint: a decal's albedo replaces the ground's (the coast's sand is bright,
 * the wetlands' mud dark: `hub/pages/techniques/terrain-decals/guide.md`'s pitfalls) */
const PRINT_TINTS: Record<string, string> = {
  showcaseCoast: '#d2ad7c',
  showcaseWetlands: '#666666',
};
const PRINT_LIFETIME_SEC = 60;
/** The print every step stamps */
const BOOT_PRINT: AtlasDecalSource = { kind: 'ATLAS', cell: 'footprintBoot' };

const getGridKey = (gridX: number, gridZ: number) => `${gridX},${gridZ}`;

/** The follow camera's params while the player exists (the visit's), for its pause */
let followCameraParams: FollowObjectCameraParams | null = null;

/**
 * Takes the follow camera off the scene camera (a measurement's fixed pose)
 * @returns the function that puts it back (the same visit's only; a no-op without the player)
 */
export const pauseShowcaseFollowCamera = () => {
  const params = followCameraParams;
  if (!params) return () => undefined;
  deleteFollowObjectCameraRig(params.id);
  return () => {
    if (followCameraParams === params) createFollowObjectCameraRig(params);
  };
};

/** The mannequin (the scene JSON's import and material) spawned in a group, the animated
 * instance's root, which the body moves; its root entity for the notifies */
const createMannequinVisualAsync = async () => {
  const { animationEntityId } = await spawnImportedAsset('aekashaMannequin', {
    group: true,
    material: 'mannequinVertexColors',
    castShadow: true,
    receiveShadow: true,
    entityOpts: { appId: VISUAL_APP_ID },
  });
  const visual = existsOrThrow(
    getGroupByAppId(VISUAL_APP_ID),
    `[terrainShowcase] No player visual "${VISUAL_APP_ID}".`
  );
  return {
    visual,
    entityId: existsOrThrow(animationEntityId, '[terrainShowcase] The mannequin has no skins.'),
  };
};

/**
 * Creates the player on the coast's beach (the mannequin on the toolkit's locomotion graph), the
 * follow camera on the scene camera (`terrainShowcaseCamera`), and the footprints' pool and
 * listener over `blocks` (the scene's spawn results). The camera rig goes with the scene (its
 * `sceneId`), the pool and its decals with the scene's exit; the returned function removes the
 * footprints' listener (the scene's exit calls it; it goes with the exit anyway).
 */
export const createShowcasePlayerAsync = async (sceneId: string, blocks: TerrainBlock[]) => {
  const { visual, entityId: visualEntityId } = await createMannequinVisualAsync();
  const player = await createDynamicCharacter({
    id: CHARACTER_ID,
    visual,
    config: CHARACTER_CONFIG,
    brain: {
      kind: 'TANK',
      // The scene JSON's input map (the shared tank controls), which its load creates
      params: { inputMap: 'tankPlayer' },
    },
  });
  // A scene-load write: the load's physics hold covers it (p101)
  getECSWorld().getRigidBody(player.character.entityId)?.setTranslation(START, true);
  // The toolkit's graph and clip set by id (the scene JSON lists them), mounted on the body as the
  // gym's player: its Facts from the character's state
  await setAnimationGraphAsync(visualEntityId, 'humanoidLocomotion', {
    clipSets: { locomotion: 'humanoidLocomotion' },
    character: player.character,
  });
  const params: FollowObjectCameraParams = {
    id: 'terrainShowcaseFollowCam',
    sceneId,
    camera: existsOrThrow(
      getCameraByAppId('terrainShowcaseCamera'),
      '[terrainShowcase] No camera "terrainShowcaseCamera".'
    ),
    targetMesh: visual,
    offset: CAMERA_OFFSET,
    smoothingTime: 0.2,
  };
  createFollowObjectCameraRig(params);
  followCameraParams = params;
  const stopFootprints = startFootprints(player, visualEntityId, blocks);
  return () => {
    followCameraParams = null;
    stopFootprints();
  };
};

const _foot = new THREE.Matrix4();
const _footPosition = new THREE.Vector3();

/**
 * Stamps a footprint under the foot at each of the visual's foot notifies (`footL`, `footR`: the
 * clip set's plants, at the feet's bones), onto the block under it, its toe along the body's
 * facing; allocates nothing a step
 */
const startFootprints = (
  player: DynamicCharacter,
  visualEntityId: number,
  blocks: TerrainBlock[]
) => {
  const byGrid = new Map<string, TerrainBlock>();
  for (const block of blocks) {
    const grid = getTerrainBlock(block.id)?.grid;
    if (grid) byGrid.set(getGridKey(grid.x, grid.z), block);
  }
  // The prints follow each block's own grid
  registerTerrainDecalSurface();
  const pool = createDecalPool({
    id: POOL_ID,
    material: 'decalsGround_blend',
    atlas: 'decalsGround',
    maxDecals: 128,
  });
  const { state } = player.controller;
  // A block's surface gives the height: y is read only on other meshes
  const position = { x: 0, y: 0, z: 0 };
  return onEvent(
    getEventChannel('animation.notify'),
    (event) => {
      // A footstep on the ground (not a landing's in the air), at its foot's bone
      if (!FOOT_NOTIFIES.has(event.notify) || event.boneIndex < 0) return;
      if (!state.isGrounded || pool.isDisposed()) return;
      if (!getBoneWorldMatrix(event.entityId, event.boneIndex, _foot)) return;
      _footPosition.setFromMatrixPosition(_foot);
      const block = byGrid.get(
        getGridKey(
          Math.round(_footPosition.x / BLOCK_SIZE),
          Math.round(_footPosition.z / BLOCK_SIZE)
        )
      );
      if (!block) return;
      // The facing is (cos yaw, -sin yaw) on x, z: the print's toe (its cell's top) along it
      const headX = Math.cos(state.charRotation);
      const headZ = -Math.sin(state.charRotation);
      position.x = _footPosition.x + headX * TOE_OFFSET;
      position.z = _footPosition.z + headZ * TOE_OFFSET;
      spawnDecal(pool, {
        target: block.meshEntityId,
        position,
        rotation: Math.atan2(-headX, -headZ),
        source: BOOT_PRINT,
        color: PRINT_TINTS[block.id],
        lifetimeSec: PRINT_LIFETIME_SEC,
      });
    },
    // The player's notifies only, until the scene exits
    { entityId: visualEntityId, untilSceneExit: true }
  );
};
