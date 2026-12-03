import { createMeshEntity, registerOnSceneExit } from 'aekasha';
import { createBrowserDefaultsHudAsync } from './browserDefaultsHud';
import './browserDefaults.scss';

const SCENE_ID = 'browserDefaults';

/**
 * The manual check of the browser's own key and mouse behaviours: the HUD lists the engine's
 * catalogue with a switch per entry that prevents it now, logs what the page saw and prevented,
 * and keeps the tester's results per browser (`browserDefaultsHud.ts`). The ground and the box
 * are the canvas the mouse entries are tried on. Leaving the scene puts back the app config's
 * prevention; the scene's own set is saved for the next visit.
 */
export const scene = async () => {
  createMeshEntity(
    {
      geo: { type: 'BOX', params: { width: 12, height: 0.1, depth: 12 } },
      mat: { type: 'LAMBERT', params: { color: 0x3b4252 } },
      position: { y: -0.05 },
      receiveShadow: true,
    },
    { appId: 'browserDefaultsGround', debugData: { name: 'Ground' } }
  );
  createMeshEntity(
    {
      geo: { type: 'BOX', params: { width: 1, height: 1, depth: 1 } },
      mat: { type: 'STANDARD', params: { color: 0x88c0d0, roughness: 0.5 } },
      position: { y: 0.5 },
      castShadow: true,
    },
    { appId: 'browserDefaultsBox', debugData: { name: 'Box' } }
  );
  const removeHud = await createBrowserDefaultsHudAsync();
  registerOnSceneExit(SCENE_ID, removeHud);
};
