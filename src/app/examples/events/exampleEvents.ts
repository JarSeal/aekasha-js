import {
  ComponentType,
  getECSWorld,
  getEntityIdByAppId,
  lwarn,
  registerOnSceneExit,
} from 'aekasha';
import { createExampleHud } from '../exampleHud';
import { startExampleEventsWalker } from './exampleEventsWalker';

// The engine events' example: a character on an animation graph (its scene JSON's `characters`,
// `exampleEventsWalker.character.json`) walks, runs and jumps round a loop, its clip set's foot
// notifies told on `animation.notify` with their bones and its landings on `character.stepEvent`.

const SCENE_ID = 'exampleEvents';
/** The scene JSON's character: its id is its visual's app id */
const WALKER_ID = 'exampleEventsWalker';

/** A stand-in for a character's presentation offset (a later plan's): the body's origin is its
 * capsule's centre and its forward +x at yaw 0, the mannequin's origin its feet and its forward
 * +z, so its skinned meshes go down by the half height (its config's `height` over 2) and turn a
 * quarter left in the visual's group */
const MESH_POSE = {
  pos: { x: 0, y: -0.9, z: 0 },
  rot: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 },
};

export const scene = async () => {
  const world = getECSWorld();
  const walkerEntityId = getEntityIdByAppId(WALKER_ID, world);
  const instance =
    walkerEntityId === undefined
      ? undefined
      : world.getComponent(walkerEntityId, ComponentType.ANIMATION);
  if (instance) {
    for (const meshId of instance.meshEntityIds) {
      world.setTransform(meshId, MESH_POSE);
      const mesh = world.getComponent(meshId, ComponentType.OBJECT3D)?.value;
      if (mesh) mesh.castShadow = true;
    }
  } else lwarn(`${SCENE_ID}: the scene JSON's character "${WALKER_ID}" has no animated instance.`);

  const stopWalker = startExampleEventsWalker(world, WALKER_ID);
  registerOnSceneExit(SCENE_ID, () => {
    stopWalker();
  });

  createExampleHud('The walker walks, runs and jumps on a script');
};
