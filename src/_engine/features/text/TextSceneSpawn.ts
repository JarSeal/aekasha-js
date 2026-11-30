// p392 D2: a scene's JSON texts (`SceneData.texts`), made by the scene load as text entities
// after the scene's JSON lights and meshes (the `text()` feature's `objectsCreated` scene hook).
import type * as THREE from 'three/webgpu';
import { lerror } from '../../utils/Logger';
import { getECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { IS_DEBUG_ENV, IS_PROD_TEST_MODE } from '../../kernel/config/Config';
import { toThreeColor } from '../../kernel/render/ThreeMath';
import type { SceneData } from '../../kernel/scene/Scene';
import { getFont } from './Fonts';
import { getRegisteredText } from './TextRegistry';
import type { TextEntityDef } from './TextSchema';
import { createTextEntity } from './Texts';
import { applyTextDebugEdits } from './debug/TextDebugStorage';

/**
 * The text entity a scene's JSON text makes, or why it can't: its font isn't loaded (it failed:
 * the font's load logged why), its id is taken, or its parent isn't there.
 */
const spawnSceneText = (sceneId: string, jsonDef: TextEntityDef): number | string => {
  // The debug env's unsaved edits (the Text tab's edit window) over the scene's
  const def = IS_DEBUG_ENV ? applyTextDebugEdits(sceneId, jsonDef) : jsonDef;
  const { entityOpts, color, maxWidth, lineHeight, ...props } = def;
  const { parent: parentAppId, ...opts } = entityOpts ?? {};
  if (!getFont(def.font)) return `its font "${def.font}" isn't loaded`;
  if (getRegisteredText(def.id)) return `a text with the id "${def.id}" exists already`;
  const world = getECSWorld();
  let parent: THREE.Object3D | undefined;
  if (parentAppId !== undefined) {
    const parentId = world.getEntityIdByAppId(parentAppId);
    if (parentId !== undefined)
      parent = world.getComponent(parentId, ComponentType.OBJECT3D)?.value;
    if (!parent) return `its parent "${parentAppId}" is no entity with an Object3D`;
  }
  const entityId = createTextEntity(
    {
      ...props,
      ...(color === undefined ? {} : { color: toThreeColor(color) }),
      ...(maxWidth === undefined || maxWidth === null ? {} : { maxWidth }),
      ...(lineHeight === undefined || lineHeight === null ? {} : { lineHeight }),
    },
    { ...opts, appId: def.id, doNotAddToScene: !!parent }
  );
  // The entity's transform is local to its Object3D's parent
  const obj = world.getComponent(entityId, ComponentType.OBJECT3D)?.value;
  if (parent && obj) parent.add(obj);
  if (IS_DEBUG_ENV || IS_PROD_TEST_MODE) {
    const debugData = world.getComponent(entityId, ComponentType.DEBUG_DATA);
    if (debugData) debugData.source = 'SCENE_JSON';
  }
  return entityId;
};

/**
 * Makes a scene's JSON texts (`SceneData.texts`) as text entities in the default world, in their
 * order: the scene load's `objectsCreated` step, after the scene's JSON lights and meshes, so an
 * `entityOpts.parent` can name one (or an entity the scene code made). A persistent text an
 * earlier load made is kept as it is, not made again. A text that can't be made (its font failed
 * to load, its id is taken, its parent isn't there) is logged naming the scene, and skipped.
 * @internal
 * @returns the made entities' ids, in order
 */
export const spawnSceneTexts = (sceneData: Pick<SceneData, 'id' | 'texts'>): number[] => {
  const entityIds: number[] = [];
  const defs = sceneData.texts;
  if (!defs?.length) return entityIds;
  for (let i = 0; i < defs.length; i++) {
    const def = defs[i];
    // A persistent one an earlier visit made (its entity owns it)
    if (def.entityOpts?.persistent && getRegisteredText(def.id)?.entityBinding) continue;
    const result = spawnSceneText(sceneData.id, def);
    if (typeof result === 'number') {
      entityIds.push(result);
    } else {
      lerror(`The scene "${sceneData.id}"'s text "${def.id}" wasn't made: ${result}.`);
    }
  }
  return entityIds;
};
