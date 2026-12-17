// p383 Phase 1
/**
 * The studio environment the editors' stages are lit with: a PMREM of three's `RoomEnvironment`,
 * baked once on the first stage's enter and shared by every stage (kept for the page's life, as the
 * stages are).
 */
import * as THREE from 'three/webgpu';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { getRenderer } from '../../kernel/render/Renderer';

let texture: THREE.Texture | null = null;

/** The studio environment's texture, null before the renderer exists. Never dispose it. */
export const getStudioEnvironment = () => {
  if (texture) return texture;
  const renderer = getRenderer();
  if (!renderer) return null;
  const generator = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  texture = generator.fromScene(room, 0.04).texture;
  room.dispose();
  // Its working set would otherwise stay on the GPU (see SkyEnvironment.ts' getPMREMTexture)
  if (renderer.hasInitialized()) generator.dispose();
  return texture;
};
