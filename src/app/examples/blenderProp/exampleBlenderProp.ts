import {
  createMeshEntity,
  existsOrThrow,
  getActionMap,
  getECSWorld,
  getRandomStream,
  spawnImportedAsset,
} from 'aekasha';
import { createPhysicsEntity } from 'aekasha/physics';
import { createExampleHud } from '../exampleHud';

const SCENE_ID = 'exampleBlenderProp';
/** The oldest crate is deleted past this many */
const MAX_CRATES = 60;
/** A crate's side, as modelled in Blender */
const CRATE_SIZE = 0.8;

type Position = { x: number; y: number; z: number };

// #region blender-prop-spawn (shown in the Hub: hub/pages/techniques/blender-prop/)
/** The import's id (its JSON's `id`). Its one geometry is `exampleBlenderPropCrate/crate`. */
const CRATE_IMPORT = 'exampleBlenderPropCrate';

/**
 * One crate from the import. Its custom props from Blender give it the rest: a DYNAMIC body
 * with a BOX collider the size of the mesh (isPhysObj, rigidType, colliderType), the mesh kept
 * (keepMesh), and the batched merge group the scene JSON declares (merge).
 */
const spawnCrate = async (appId: string, position: Position, yaw: number) => {
  const { meshEntityIds } = await spawnImportedAsset(CRATE_IMPORT, {
    transform: { position, rotation: { x: 0, y: yaw, z: 0 } },
    // The scene JSON's material: glTF materials aren't imported
    material: 'exampleBlenderPropCrate',
    castShadow: true,
    receiveShadow: true,
    // Each spawn's own prefix: its entity is `<appId>/crate`
    entityOpts: { appId },
  });
  // The body is on the mesh's entity: deleting it deletes the crate
  return meshEntityIds[0];
};
// #endregion blender-prop-spawn

// #region blender-prop-scene (shown in the Hub: hub/pages/techniques/blender-prop/)
export const scene = async () => {
  // The floor: a mesh with a FIXED body
  const floorId = createMeshEntity({
    geo: { id: 'blenderPropFloor', type: 'BOX', params: { width: 14, height: 0.5, depth: 14 } },
    mat: { id: 'blenderPropFloor', type: 'STANDARD', params: { color: '#59606e' } },
    position: { y: -0.25 },
    receiveShadow: true,
  });
  await createPhysicsEntity({
    colliders: { type: 'BOX', hx: 7, hy: 0.25, hz: 7 },
    body: { rigidType: 'FIXED', translation: { x: 0, y: -0.25, z: 0 } },
    target: floorId,
  });

  // A heap of 14 crates (3 × 3, 2 × 2, 1) a little above the floor, each a bit off its place
  // and turned: they fall and settle. A named stream: the same heap on every visit.
  const random = getRandomStream('exampleBlenderProp:crates');
  const jitter = (amount: number) => (random() * 2 - 1) * amount;
  let count = 0;
  const places: Position[] = [];
  [3, 2, 1].forEach((side, layer) => {
    for (let i = 0; i < side; i++) {
      for (let j = 0; j < side; j++) {
        places.push({
          x: (i - (side - 1) / 2) * (CRATE_SIZE + 0.1) + jitter(0.06),
          y: 1.2 + layer * (CRATE_SIZE + 0.3),
          z: (j - (side - 1) / 2) * (CRATE_SIZE + 0.1) + jitter(0.06),
        });
      }
    }
  });
  // One after another: spawns in parallel make their bodies in a random order, so the heap
  // would fall differently on each visit (docs/issues/i040_parallel-imported-physics-spawns-not-deterministic.md)
  const crates: number[] = [];
  for (const position of places) {
    crates.push(await spawnCrate(`exampleBlenderPropCrate${count++}`, position, jitter(0.3)));
  }

  // Space or a gamepad's bottom button drops one more onto the heap
  const dropCrate = async () => {
    const position = { x: jitter(1.2), y: 6, z: jitter(1.2) };
    crates.push(await spawnCrate(`exampleBlenderPropCrate${count++}`, position, jitter(Math.PI)));
    if (crates.length > MAX_CRATES) getECSWorld().deleteEntity(crates.shift()!);
  };
  const actions = existsOrThrow(getActionMap(SCENE_ID), 'No exampleBlenderProp input map');
  actions.onPressed('drop', () => void dropCrate());
  createExampleHud('Space or pad A: drop a crate');
};
// #endregion blender-prop-scene
