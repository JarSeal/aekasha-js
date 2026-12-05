/**
 * The scene TemplateId's code (made from the dev file server's `sceneFile` template). Its JSON,
 * `TemplateId.scene.json` next to it, lists what the scene load creates: the cameras, the assets
 * (textures, materials, geometries, imports), the sky box and fog, then after this function the
 * meshes and lights. This function adds what the JSON doesn't.
 */
export const scene = async () => {
  // The load awaits this, after the JSON's assets: create the entities made in code here
  // (`createMeshEntity` and `addSystem` from 'aekasha', `createPhysicsEntity` from
  // 'aekasha/physics', …). Scene-local state belongs here too: everything is rebuilt on each load.
};
