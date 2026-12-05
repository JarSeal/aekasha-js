/**
 * Physics objects as data (p845): every body, collider and joint of this scene is in
 * `physicsJson.scene.json` and `physicsJsonSpinningBox.mesh.json`, so this function adds nothing.
 * - Meshes with `physics`: the ground and ramp (box sizes from their geometries), boxes, a ball, a
 *   trimesh post and the convex hull cone dropped on it (both `fromGeometry`), a plank and the
 *   ghost box whose collision groups let it fall through it, the door and the rope's links.
 * - `physicsBodies`: a sensor under the stack and the door's post, bodies without meshes.
 * - `joints`: the door's hinge (an impulse joint with limits and a motor) and the rope (multibody
 *   joints from its anchor to its weight).
 *
 * `physicsJsonCode` builds the same objects in code, at the same places and in the order this
 * load creates them, so the determinism probe gives both scenes the same hash.
 */
export const scene = async () => {};
