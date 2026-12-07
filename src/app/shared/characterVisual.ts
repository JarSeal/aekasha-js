import * as THREE from 'three/webgpu';
import {
  APP_RENDER_SYNC_ORDER,
  ComponentType,
  createGeometry,
  createGroupEntity,
  createMaterial,
  createMeshEntity,
  ECSSystemStage,
  existsOrThrow,
  getECSWorld,
  getGroupByAppId,
  getMeshByAppId,
  loadTextureAsync,
} from 'aekasha';
import type { CharacterCrouchPose, CharacterVisualFactory } from 'aekasha/character';

const _pose: CharacterCrouchPose = {
  pivot: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  translation: { x: 0, y: 0, z: 0 },
};

/**
 * Leans the visual's pivot with its character's crouch pose (the body plan's `getCrouchPose` at
 * the controller's `crouchBlend`), so the capsule mesh fits the leaning collider. Presentation only:
 * the pivot follows the blend at the crouch's own speed per frame, so it moves on every frame (not
 * only on physics steps) and lags the collider by under a step, as the interpolated body does.
 * Removes itself once the visual's entity is gone.
 */
const followCrouchPose = (entityId: number, pivot: THREE.Object3D, offset: THREE.Object3D) => {
  const world = getECSWorld();
  const systemId = `characterVisualCrouch:${entityId}`;
  let shownBlend = 0;
  // A render pose producer, like the physics interpolation: the gizmos and camera rigs see it
  const onFrame = (_world: unknown, dt: number) => {
    if (!world.isAlive(entityId)) {
      world.removeSystem(systemId);
      return;
    }
    // The visual's entity is the character's (none until it's created)
    const controller = world.getComponent(entityId, ComponentType.CHARACTER)?.controller;
    const probes = controller?.probes;
    const blend = controller?.state?.crouchBlend;
    if (!probes?.body.getCrouchPose || typeof blend !== 'number' || blend === shownBlend) return;
    const transitionMs = controller?.config?.values.crouchTransitionTime;
    const maxChange =
      typeof transitionMs === 'number' && transitionMs > 0 ? (dt * 1000) / transitionMs : 1;
    shownBlend =
      blend > shownBlend
        ? Math.min(blend, shownBlend + maxChange)
        : Math.max(blend, shownBlend - maxChange);
    const {
      pivot: p,
      rotation: r,
      translation: m,
    } = probes.body.getCrouchPose(probes.dims, shownBlend, _pose);
    pivot.position.set(p.x + m.x, p.y + m.y, p.z + m.z);
    pivot.quaternion.set(r.x, r.y, r.z, r.w);
    offset.position.set(-p.x, -p.y, -p.z);
  };
  world.addSystem(
    ECSSystemStage.APP_RENDER_SYNC,
    systemId,
    onFrame,
    APP_RENDER_SYNC_ORDER.POSE_PRODUCERS
  );
};

/**
 * The test characters' visual (the gym, the top-down scene, the character course): a capsule sized
 * like the character's collider, with a beak pointing along its facing (+X at yaw 0), under a pivot
 * that leans with the character's crouch. Creates the root group entity
 * (`characterVisual-<key>`, the body moves it), the capsule's and the beak's mesh entities
 * (`meshDynamicChar-<key>` and its beak) and returns the root, ready for createDynamicCharacter's
 * `visual`, once its texture has loaded.
 */
export const createCharacterVisualAsync = async ({
  key,
  height,
  radius,
  beakColor,
}: {
  /** Unique per character in the scene (part of the app ids). */
  key: string | number;
  height: number;
  radius: number;
  beakColor: string;
}): Promise<THREE.Object3D> => {
  await loadTextureAsync({
    id: 'box1Texture',
    fileName: '/debugger/assets/testTextures/Poliigon_MetalRust_7642_BaseColor.jpg',
  });
  const capsule = createGeometry({
    // Geometries are cached by id: the id carries the size
    id: `capsuleDynamicChar_${height}_${radius}`,
    type: 'CAPSULE',
    params: { radius, height: height - radius * 2 },
  });
  const material = createMaterial({
    id: 'materialDynamicChar',
    type: 'PHONG',
    params: {
      map: 'box1Texture',
    },
  });
  createMeshEntity(
    {
      geo: createGeometry({
        id: `directionBeakGeoDynamicChar${key}`,
        type: 'BOX',
        params: { width: 0.25, height: 0.25, depth: 0.7 },
      }),
      mat: createMaterial({
        id: `directionBeakMatDynamicChar${key}`,
        type: 'BASIC',
        params: { color: beakColor },
      }),
      position: { x: 0.35, y: 0.43, z: 0 },
    },
    { appId: `directionBeakMeshDynamicChar-${key}`, doNotAddToScene: true }
  );
  createMeshEntity(
    { geo: capsule, mat: material, receiveShadow: true, castShadow: true },
    { appId: `meshDynamicChar-${key}`, doNotAddToScene: true }
  );
  const mesh = existsOrThrow(
    getMeshByAppId(`meshDynamicChar-${key}`),
    `Could not find the character visual "meshDynamicChar-${key}".`
  );
  mesh.add(
    existsOrThrow(
      getMeshByAppId(`directionBeakMeshDynamicChar-${key}`),
      `Could not find the character visual's beak "directionBeakMeshDynamicChar-${key}".`
    )
  );
  // root (the body's pose) → pivot (the crouch's turn about its pivot point) → offset (back from
  // the pivot point) → the capsule mesh, centered like the collider standing
  const pivot = new THREE.Object3D();
  const offset = new THREE.Object3D();
  pivot.add(offset);
  offset.add(mesh);
  const rootAppId = `characterVisual-${key}`;
  const entityId = createGroupEntity({ appId: rootAppId, objects: [pivot] });
  followCrouchPose(entityId, pivot, offset);
  return existsOrThrow(
    getGroupByAppId(rootAppId),
    `Could not find the character visual's root "${rootAppId}".`
  );
};

/**
 * The `beakedCapsule` visual factory (`AppECSPlugins.ts` registers it), which a character asset's
 * `visual` names: {@link createCharacterVisualAsync} keyed by the character's id, at its size.
 * Its one param is `beakColor` (a CSS colour, `#333` by default); a param of another type throws,
 * which the spawn logs naming the character.
 */
export const createBeakedCapsuleVisualAsync: CharacterVisualFactory = async (
  params,
  { characterId, height, radius }
) => {
  const { beakColor = '#333' } = params;
  if (typeof beakColor !== 'string') {
    throw new Error(
      `beakedCapsule: params.beakColor is a CSS colour string, got ${JSON.stringify(beakColor)}.`
    );
  }
  return createCharacterVisualAsync({ key: characterId, height, radius, beakColor });
};
