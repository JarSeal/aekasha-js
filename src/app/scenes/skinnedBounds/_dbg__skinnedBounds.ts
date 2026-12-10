import * as THREE from 'three/webgpu';
import { ComponentType, ECSSystemStage, getECSWorld, getRootScene } from 'aekasha';
import { drawDebugText, markDebugHelper } from 'aekasha/debug';
import type { SkinnedBoundsSubject } from './skinnedBounds';

// skinnedBounds' overlay: each skinned mesh's world bounding sphere as a wireframe, and a column
// in the view's top left (it stays in view while a model is out of it) with each model's ECS
// culling state: how many of its skinned meshes are in view (TAG_FRUSTUM_CULLED off, measured from
// the same sphere three culls by)

const SYSTEM_ID = 'skinnedBounds:overlay';
/** After the frustum culling (-1), before the debug text's flush (-3) */
const OVERLAY_ORDER = -2.5;
const IN_VIEW_COLOR = 0x66ee88;
const CULLED_COLOR = 0xff6655;
/** The column's first line, in front of the scene's camera, and the step down to the next */
const COLUMN_TOP = new THREE.Vector3(-3.6, 3.4, 5);
const LINE_STEP = 0.32;

/**
 * Draws the subjects' spheres and culling states every frame.
 * @returns its remover
 */
export const installSkinnedBoundsOverlay = (subjects: SkinnedBoundsSubject[]) => {
  const world = getECSWorld();
  const root = getRootScene();
  const geometry = new THREE.SphereGeometry(1, 20, 12);
  const material = new THREE.MeshBasicNodeMaterial({
    color: 0x44ccff,
    wireframe: true,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
  });
  const rows = subjects.map(({ importId, meshEntityIds }) => ({
    importId,
    meshes: meshEntityIds.map((entityId) => {
      const helper = markDebugHelper(new THREE.Mesh(geometry, material));
      helper.frustumCulled = false;
      root?.add(helper);
      return { entityId, helper };
    }),
  }));
  const sphere = new THREE.Sphere();
  const labelAt = new THREE.Vector3();

  world.addSystem(
    ECSSystemStage.APP_RENDER_SYNC,
    SYSTEM_ID,
    () => {
      for (let r = 0; r < rows.length; r++) {
        const { importId, meshes } = rows[r];
        let inView = 0;
        for (const { entityId, helper } of meshes) {
          const mesh = world.getComponent(entityId, ComponentType.OBJECT3D)?.value as
            | THREE.SkinnedMesh
            | undefined;
          helper.visible = Boolean(mesh?.boundingSphere);
          if (!mesh?.boundingSphere) continue;
          mesh.updateWorldMatrix(true, false);
          sphere.copy(mesh.boundingSphere).applyMatrix4(mesh.matrixWorld);
          helper.position.copy(sphere.center);
          helper.scale.setScalar(sphere.radius);
          if (!world.hasComponent(entityId, ComponentType.TAG_FRUSTUM_CULLED)) inView++;
        }
        labelAt.copy(COLUMN_TOP).setY(COLUMN_TOP.y - r * LINE_STEP);
        drawDebugText(labelAt, `${importId}: ${inView} / ${meshes.length} in view`, {
          color: inView ? IN_VIEW_COLOR : CULLED_COLOR,
          anchor: 'MIDDLE_LEFT',
          size: 14,
        });
      }
    },
    OVERLAY_ORDER
  );

  return () => {
    world.removeSystem(SYSTEM_ID);
    for (const { meshes } of rows) for (const { helper } of meshes) helper.removeFromParent();
    geometry.dispose();
    material.dispose();
  };
};
