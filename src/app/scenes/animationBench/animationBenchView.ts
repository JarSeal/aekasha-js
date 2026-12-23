import * as THREE from 'three/webgpu';
import { ComponentType, ECSSystemStage, getEntityIdByAppId, llog } from 'aekasha';
import type { ECSWorld } from 'aekasha';
import type { EngineCharacter } from './animationBenchEngine';

// The animation bench's view mode (p388 Phase 4 section 3, D15: the visual check of the animation
// LOD, no Hub example): `?animBenchView=true` on the TOOLKIT and CHARACTERS paths. A camera dolly
// through the crowd on the frame clock (the test bridge's fixed delta under the bench: the same
// path every run), swinging left and right so characters come into view from the sides, and each
// character tinted by how its LOD evaluates it this frame; `?animBenchView=still` keeps the
// camera at the crowd's third-person place (the tints alone: frame bursts show the stepping) (a material of its own, its colour
// written only when it changes). The camera moves in APP_LOGIC, before the animation measures
// the characters; the tint follows the animation's gate, after it.

const DOLLY_SYSTEM_ID = 'animationBench:viewDolly';
const TINT_SYSTEM_ID = 'animationBench:viewTint';
/** After `APP_RENDER_SYNC_ORDER.ANIMATION` (-0.4): the gate's verdict of this frame */
const TINT_ORDER = -0.6;

/** The dolly: forward from the third-person place 4 m behind the origin to 50 m ahead and back
 * (`seconds` each way), at `height`, its yaw swinging ±`swing` rad every `swingSeconds` */
export const DOLLY = {
  from: 4,
  to: -50,
  seconds: 30,
  height: 2.2,
  swing: 0.7,
  swingSeconds: 12,
} as const;

/** The camera's place and the point it looks at, `t` seconds into the dolly, into `out` */
export const writeDollyPose = (
  t: number,
  out: { position: THREE.Vector3; target: THREE.Vector3 }
) => {
  const phase = (t / DOLLY.seconds) % 2;
  const z = DOLLY.from + (DOLLY.to - DOLLY.from) * (phase < 1 ? phase : 2 - phase);
  const yaw = DOLLY.swing * Math.sin((2 * Math.PI * t) / DOLLY.swingSeconds);
  out.position.set(0, DOLLY.height, z);
  out.target.set(-Math.sin(yaw) * 8, 1, z - Math.cos(yaw) * 8);
};

/** A tint per gate verdict: every frame, every 2nd, every 4th, another rate, off screen (seen in
 * a shadow or at the frustum's edge) */
export const VIEW_TINTS = {
  full: '#ece6da',
  half: '#4a9eff',
  quarter: '#ffb03a',
  other: '#ff5a5a',
  offScreen: '#c05cff',
} as const;

/** The instance's LOD state as the view reads it (`AnimationData.lod`, the engine's) */
type LodRead = { lod: unknown; rate: number; isOnScreen: boolean } | null | undefined;

/** A tint's index in `TINT_LIST` for a LOD state */
const TINT_LIST = [
  VIEW_TINTS.full,
  VIEW_TINTS.half,
  VIEW_TINTS.quarter,
  VIEW_TINTS.other,
  VIEW_TINTS.offScreen,
];

/** Its tint's index in `TINT_LIST`: off screen, else by its rate (no LOD: every frame) */
export const getTintIndex = (state: LodRead) => {
  if (!state?.lod) return 0;
  if (!state.isOnScreen) return 4;
  return state.rate === 1 ? 0 : state.rate === 2 ? 1 : state.rate === 4 ? 2 : 3;
};

/**
 * Starts the view: the camera's dolly (unless `isStill`) and the characters' tints.
 * @returns the remover of its systems and materials
 */
export const startBenchView = (
  world: ECSWorld,
  characters: readonly EngineCharacter[],
  cameraAppId: string,
  isStill: boolean
) => {
  const cameraId = getEntityIdByAppId(cameraAppId, world);
  if (cameraId === undefined) throw new Error(`Animation bench: no camera '${cameraAppId}'.`);
  // A material of its own per character, over its skinned meshes
  const materials: THREE.MeshStandardNodeMaterial[] = [];
  for (const { entityId } of characters) {
    const root = world.getComponent(entityId, ComponentType.OBJECT3D)?.value;
    let own: THREE.MeshStandardNodeMaterial | null = null;
    root?.traverse((object) => {
      const mesh = object as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      own ??= (mesh.material as THREE.MeshStandardNodeMaterial).clone();
      mesh.material = own;
    });
    materials.push(own ?? new THREE.MeshStandardNodeMaterial());
  }
  const shown = new Int8Array(characters.length).fill(-1);
  const pose = { position: new THREE.Vector3(), target: new THREE.Vector3() };
  const eye = new THREE.Object3D();
  let time = 0;
  if (!isStill)
    world.addSystem(
      ECSSystemStage.APP_LOGIC,
      DOLLY_SYSTEM_ID,
      (_world, dt) => {
        time += dt;
        writeDollyPose(time, pose);
        eye.position.copy(pose.position);
        eye.lookAt(pose.target);
        world.setTransform(cameraId, {
          pos: { x: pose.position.x, y: pose.position.y, z: pose.position.z },
          rot: eye.quaternion,
        });
      },
      0
    );
  world.addSystem(
    ECSSystemStage.APP_RENDER_SYNC,
    TINT_SYSTEM_ID,
    () => {
      for (let i = 0; i < characters.length; i++) {
        const data = world.getComponent(characters[i].entityId, ComponentType.ANIMATION);
        const tint = getTintIndex((data as { lod?: LodRead } | undefined)?.lod);
        if (tint === shown[i]) continue;
        shown[i] = tint;
        materials[i].color.set(TINT_LIST[tint]);
      }
    },
    TINT_ORDER
  );
  llog(
    `Animation bench view: a dolly through the crowd; tints: every frame ${VIEW_TINTS.full}, every 2nd ${VIEW_TINTS.half}, every 4th ${VIEW_TINTS.quarter}, another rate ${VIEW_TINTS.other}, off screen ${VIEW_TINTS.offScreen}.`
  );
  return () => {
    world.removeSystem(DOLLY_SYSTEM_ID);
    world.removeSystem(TINT_SYSTEM_ID);
    for (const material of materials) material.dispose();
  };
};
