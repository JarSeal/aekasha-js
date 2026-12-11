import type * as THREE from 'three/webgpu';
import {
  ComponentType,
  createMeshEntity,
  ECSSystemStage,
  getECSWorld,
  type ECSWorld,
} from 'aekasha';

// The events example's landing puffs: a few dust domes on the ground, each growing and fading
// over half a second where a landing put it. Presentation only, on the frame's clock: an
// `APP_LOGIC` system advances the live ones and allocates nothing a frame.

const SYSTEM_ID = 'exampleEvents:puffs';
/** Puffs alive at once: a new one takes the oldest's place */
const PUFF_COUNT = 4;
const PUFF_SECONDS = 0.5;
const PUFF_OPACITY = 0.55;
/** A dome's height over its radius */
const FLATNESS = 0.35;

type Puff = { object: THREE.Mesh; material: THREE.Material; age: number; size: number };

/**
 * Makes the puffs' meshes (hidden) and their system in the default world.
 * @returns `spawn(x, z, size)`, a puff of `size` metres across at its largest, and `dispose`, the
 * system's removal (the meshes go with the scene)
 */
export const createLandingPuffs = () => {
  const world = getECSWorld();
  const puffs: Puff[] = [];
  for (let i = 0; i < PUFF_COUNT; i++) {
    const entityId = createMeshEntity({
      // The top half of a sphere: a dome on the ground
      geo: {
        id: 'exampleEventsPuffGeo',
        type: 'SPHERE',
        params: { radius: 0.5, widthSegments: 16, heightSegments: 6, thetaLength: Math.PI / 2 },
      },
      // A material each: each puff fades on its own
      mat: {
        id: `exampleEventsPuff${i}`,
        type: 'BASIC',
        params: { color: '#e6d6b4', transparent: true, opacity: 0, depthWrite: false },
      },
    });
    const object = world.getComponent(entityId, ComponentType.OBJECT3D)!.value as THREE.Mesh;
    object.visible = false;
    puffs.push({ object, material: object.material as THREE.Material, age: -1, size: 1 });
  }
  let next = 0;

  world.addSystem(ECSSystemStage.APP_LOGIC, SYSTEM_ID, (_w: ECSWorld, dt: number) => {
    for (const puff of puffs) {
      if (puff.age < 0) continue;
      puff.age += dt;
      const t = puff.age / PUFF_SECONDS;
      if (t >= 1) {
        puff.age = -1;
        puff.object.visible = false;
        continue;
      }
      // Fast out, slow to its size; fading all the way
      const grow = puff.size * (1 - (1 - t) * (1 - t));
      puff.object.scale.set(grow, grow * FLATNESS, grow);
      puff.material.opacity = PUFF_OPACITY * (1 - t);
    }
  });

  return {
    spawn: (x: number, z: number, size: number) => {
      const puff = puffs[next];
      next = (next + 1) % PUFF_COUNT;
      puff.age = 0;
      puff.size = size;
      puff.object.position.set(x, 0, z);
      puff.object.scale.setScalar(0.001);
      puff.object.visible = true;
    },
    dispose: () => world.removeSystem(SYSTEM_ID),
  };
};
