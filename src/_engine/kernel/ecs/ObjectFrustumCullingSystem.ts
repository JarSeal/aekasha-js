import * as THREE from 'three/webgpu';
import { APP_RENDER_SYNC_ORDER, ECSSystemStage } from '../loop/SystemStages';
import type { ECSWorld } from './ECS';
import { getMainCamera } from '../camera/Camera';
import { ComponentType } from './ECSCoreComponents';
import { reconcileObject3DVisibility } from './ECSCoreSystems';
import type { FeatureContext } from '../init/Features';

// p080 §2.4
/**
 * Opts the entity in or out of frustum culling (`FRUSTUM_CULLING_ENABLED`): a mesh, a point or a
 * spot light is then hidden while outside the main camera's frustum. Opting out shows it again.
 * `Light.ts`' `setLightFrustumCullingEnabled` delegates here.
 * @internal
 */
export const setFrustumCullingEnabled = (entityId: number, enabled: boolean, world: ECSWorld) => {
  if (enabled) {
    world.addComponent(entityId, ComponentType.FRUSTUM_CULLING_ENABLED, true);
  } else {
    world.removeComponent(entityId, ComponentType.FRUSTUM_CULLING_ENABLED);
    // Opting out must also clear any current culled state — otherwise an entity
    // that was invisible when culling was turned off would stay invisible forever.
    if (world.hasComponent(entityId, ComponentType.TAG_FRUSTUM_CULLED)) {
      world.removeComponent(entityId, ComponentType.TAG_FRUSTUM_CULLED);
    }
  }
};

// --- BOUNDING-VOLUME PROVIDERS ---
// p080 §2.3's provider abstraction: each entity "kind"
// that can opt into FRUSTUM_CULLING_ENABLED gets a provider that returns a world-space bounding
// sphere for the frustum test, or `undefined` to mean "always visible" (used both by lights'
// infinite-range/degenerate-angle special cases and by anything the provider can't measure).

/**
 * Returns an entity's world-space bounding sphere for the frustum test, or `undefined` for "always
 * visible".
 */
export type BoundingVolumeProvider = (
  entityId: number,
  world: ECSWorld
) => THREE.Sphere | undefined;

/**
 * The widest spot light cone (in radians, 89.9°) culling measures: a wider one counts as always
 * visible, since its influence sphere (`distance / cos(angle)`) grows without bound toward 90°.
 * Shared with the spatial index's light radius (`features/spatial/SpatialIndexSystem.ts`), so the
 * two use one cutoff.
 * @internal
 */
export const MAX_SPOT_ANGLE = (89.9 * Math.PI) / 180;

// Point/spot light: influence is a sphere (point, exact) or a cone conservatively approximated
// as a sphere centered at the apex with radius = distance / cos(angle) (spot — docs/plans/
// _DONE_light-culling.md §3.1/§3.2). distance === 0 is Three's own "never attenuate / infinite
// range" convention — such a light can't be usefully culled by a finite sphere, hence `undefined`.

const _pointLightSphere = new THREE.Sphere();

const getPointLightBoundingSphere: BoundingVolumeProvider = (entityId, world) => {
  const light = world.getComponent(entityId, ComponentType.OBJECT3D)?.value as
    | THREE.PointLight
    | undefined;
  if (!light) return undefined;
  if (light.distance === 0) return undefined;

  // getWorldPosition updates the world matrix (with the parents') itself
  light.getWorldPosition(_pointLightSphere.center);
  _pointLightSphere.radius = light.distance;
  return _pointLightSphere;
};

const _spotLightSphere = new THREE.Sphere();

const getSpotLightBoundingSphere: BoundingVolumeProvider = (entityId, world) => {
  const light = world.getComponent(entityId, ComponentType.OBJECT3D)?.value as
    | THREE.SpotLight
    | undefined;
  if (!light) return undefined;
  if (light.distance === 0) return undefined;
  if (light.angle > MAX_SPOT_ANGLE) return undefined;

  light.getWorldPosition(_spotLightSphere.center);
  _spotLightSphere.radius = light.distance / Math.cos(light.angle);
  return _spotLightSphere;
};

// An entity drawn as an instance of another entity's mesh (a pool instance, drawn by its pool's
// InstancedMesh) has no OBJECT3D of its own: the feature that draws it measures it (i100). The
// first registered component type an entity has picks the provider, as the spatial index's radius
// providers do (SpatialMembership.ts).
const instanceBoundsProviders: [ComponentType, BoundingVolumeProvider][] = [];

/**
 * Measures the entities with `componentType` that are drawn as instances of another entity's mesh,
 * for {@link getMeshWorldBoundingSphere}: the provider returns the instance's world-space sphere,
 * or undefined while it isn't drawn. Registering a type again replaces its provider. Called from
 * a feature's install (instancing's pools).
 * @internal
 */
export function registerInstanceBoundsProvider(
  componentType: ComponentType,
  provider: BoundingVolumeProvider
): void {
  const index = instanceBoundsProviders.findIndex(([type]) => type === componentType);
  if (index >= 0) instanceBoundsProviders[index][1] = provider;
  else instanceBoundsProviders.push([componentType, provider]);
}

const getInstanceWorldBoundingSphere = (entityId: number, world: ECSWorld) => {
  for (let i = 0; i < instanceBoundsProviders.length; i++) {
    const [componentType, provider] = instanceBoundsProviders[i];
    if (world.hasComponent(entityId, componentType)) return provider(entityId, world);
  }
  return undefined;
};

const _meshBoundingSphere = new THREE.Sphere();

// i090; the conservative radius: p080 §2.2; the instance bounds provider: i100; the centre and a
// skinned mesh's own sphere: p382 E4
/**
 * A mesh entity's world-space bounding sphere: its geometry's (computed if missing) in its world
 * space, the centre placed by its world matrix (a geometry whose origin isn't its middle, eg. at
 * its base) and the radius scaled by the largest scale axis (conservative for a non-uniform
 * scale). An `InstancedMesh`'s is its own sphere over every instance (computed if missing), so a
 * cell of static instances is measured whole; a `SkinnedMesh`'s its own when set (a skinned
 * import's, its poses' reach: computing it would skin every vertex on the CPU), else its
 * geometry's. An entity without an `OBJECT3D` is measured by its instance bounds provider
 * (`registerInstanceBoundsProvider`: a pool instance's drawn copy). Undefined for an entity
 * without a mesh, or an instance not drawn.
 * Shared with the spatial feature's light culling.
 * @internal
 * @returns a scratch sphere, overwritten by the next call: copy it to keep it
 * @remarks The mesh's world matrix (and its parents') is updated first.
 */
export const getMeshWorldBoundingSphere: BoundingVolumeProvider = (entityId, world) => {
  const obj = world.getComponent(entityId, ComponentType.OBJECT3D)?.value;
  if (!obj) return getInstanceWorldBoundingSphere(entityId, world);
  if (!(obj instanceof THREE.Mesh)) return undefined;

  // Each computeBoundingSphere sets one
  let local: THREE.Sphere;
  if (obj instanceof THREE.InstancedMesh) {
    if (!obj.boundingSphere) obj.computeBoundingSphere();
    local = obj.boundingSphere!;
  } else if (obj instanceof THREE.SkinnedMesh && obj.boundingSphere) {
    local = obj.boundingSphere;
  } else {
    if (!obj.geometry.boundingSphere) obj.geometry.computeBoundingSphere();
    local = obj.geometry.boundingSphere!;
  }
  obj.updateWorldMatrix(true, false);
  return _meshBoundingSphere.copy(local).applyMatrix4(obj.matrixWorld);
};

// Checked in this order per entity — first tag present wins. An entity carrying
// FRUSTUM_CULLING_ENABLED but none of these tags (e.g. opted in on an unsupported entity kind)
// is simply skipped, matching p080 §2.2's "only ever
// applies to entities tagged for a kind this system knows how to measure."
const boundingVolumeProviders: [ComponentType, BoundingVolumeProvider][] = [
  [ComponentType.TAG_IS_POINT_LIGHT, getPointLightBoundingSphere],
  [ComponentType.TAG_IS_SPOT_LIGHT, getSpotLightBoundingSphere],
  [ComponentType.TAG_IS_MESH, getMeshWorldBoundingSphere],
];

// --- THE SYSTEM ---

const _frustum = new THREE.Frustum();
const _projScreenMatrix = new THREE.Matrix4();

/**
 * Tags each `FRUSTUM_CULLING_ENABLED` entity `TAG_FRUSTUM_CULLED` while its bounding sphere is
 * outside the main camera's frustum (an `APP_RENDER_SYNC` system, `FRUSTUM_CULLING` order).
 * @internal
 */
export const objectFrustumCullingSystem = (world: ECSWorld) => {
  const storage = world.getStorage(ComponentType.FRUSTUM_CULLING_ENABLED);
  if (storage.size === 0) return; // nothing opted in — skip the frustum build entirely

  // Deliberately getMainCamera(), not getActiveCamera() — the latter resolves to the debug
  // fly-camera while it's toggled on (docs/plans/_DONE_light-culling.md §2.4), which must not
  // change which entities are culled from the actual gameplay camera's point of view. A cached
  // lookup (p200), not a query
  const camera = getMainCamera();
  if (!camera) return;

  camera.updateMatrixWorld();
  _frustum.setFromProjectionMatrix(
    _projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  );

  for (const [entityId] of storage) {
    if (world.isDisabled(entityId)) continue; // already invisible; don't fight over .visible

    let provider: BoundingVolumeProvider | undefined;
    for (const [tag, candidate] of boundingVolumeProviders) {
      if (world.hasComponent(entityId, tag)) {
        provider = candidate;
        break;
      }
    }
    if (!provider) continue;

    const sphere = provider(entityId, world);
    const isVisible = !sphere || _frustum.intersectsSphere(sphere);

    const isCulled = world.hasComponent(entityId, ComponentType.TAG_FRUSTUM_CULLED);
    if (isVisible && isCulled) {
      world.removeComponent(entityId, ComponentType.TAG_FRUSTUM_CULLED);
    } else if (!isVisible && !isCulled) {
      world.addComponent(entityId, ComponentType.TAG_FRUSTUM_CULLED, true);
    }
  }
};

// The visibility hook's overrides: constants, so a tag flip allocates nothing
const FRUSTUM_CULLED = Object.freeze({ isFrustumCulled: true });
const FRUSTUM_SHOWN = Object.freeze({ isFrustumCulled: false });

// p607
/**
 * Installs frustum culling (part of the kernel): the visibility hook and the culling system.
 * @internal
 */
export const installObjectFrustumCulling = (ctx: FeatureContext) => {
  // The visibility hook: deliberately a separate component/hook from DISABLED (see docs/plans/_DONE_light-culling.md
  // §2.2, §4.2): FRUSTUM_CULLING_ENABLED is the opt-in flag, TAG_FRUSTUM_CULLED is the
  // fast-changing runtime state. DISABLED must keep meaning exactly one thing: "user/game logic
  // turned this off." Generic across entity types (p080
  // §2.1) — nothing here is light-specific, it just reads OBJECT3D/hooks generically.
  ctx.registerComponentHooks(ComponentType.TAG_FRUSTUM_CULLED, {
    onAddComponent: (entityId, world) => {
      reconcileObject3DVisibility(entityId, world, FRUSTUM_CULLED);
    },
    onRemoveComponent: (entityId, world) => {
      // reconcileObject3DVisibility's own isDisabled/isObjectCulled checks already
      // respect an explicit user-authored "off" or an active object-cull — don't
      // let re-entering the frustum resurrect an entity either of those is hiding.
      reconcileObject3DVisibility(entityId, world, FRUSTUM_SHOWN);
    },
  });

  ctx.registerPlugin((world) => {
    world.addSystem(
      ECSSystemStage.APP_RENDER_SYNC,
      'objectFrustumCullingSystem',
      objectFrustumCullingSystem,
      APP_RENDER_SYNC_ORDER.FRUSTUM_CULLING
    );
    return world;
  });
};
