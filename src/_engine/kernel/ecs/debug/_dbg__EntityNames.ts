// p394 D4: the ECS tab's "Entity names" overlay: each entity of the default world with an Object3D
// labelled with its fixed app id (a generated one is a UUID), else its Object3D's name, else
// `#<id>`, at its world position, in debug text: the shown ones
// (visible, a debug helper's left out) in the active camera's view and within a radius of it, the
// first 512. Drawn from the debug text's frame callback, so it follows the frame's final poses
// and stays while the app loop is paused. Without `text()` the debug text logs it's off.
import * as THREE from 'three/webgpu';
import { addDebugTextOverlay, drawDebugText } from '../../../debug/DebugText';
import { isInDebugTextView, updateDebugTextView } from '../../../debug/_dbg__DebugTextView';
import { isDebugHelperObject } from '../../render/Object3DHelpers';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../ECS';
import { ComponentType } from '../ECSCoreComponents';

/** Labels drawn a frame at most */
export const ENTITY_NAMES_MAX_LABELS = 512;
/** The radius's default, in metres: how far from the camera an entity is labelled */
export const ENTITY_NAMES_DEFAULT_RADIUS = 30;
/** The radius's least, in metres */
export const ENTITY_NAMES_MIN_RADIUS = 1;
/** The radius's most, in metres */
export const ENTITY_NAMES_MAX_RADIUS = 500;

const APP_ID_COLOR = 0xffffff;
/** An entity without a fixed app id: dimmer */
const ID_COLOR = 0xa8a8a8;
const LABEL_OPTS = { size: 11, anchor: 'BOTTOM_CENTER', color: APP_ID_COLOR } as const;
const ID_LABEL_OPTS = { ...LABEL_OPTS, color: ID_COLOR };

/** The overlay's settings: the ECS tab's state (`persistKeys`). */
export const entityNamesState = {
  entityNames: false,
  entityNamesRadius: ENTITY_NAMES_DEFAULT_RADIUS,
};

const position = new THREE.Vector3();
/** `#<id>` per entity id, made once (a label a frame would be a string a frame) */
const idLabels = new Map<number, string>();
const ID_LABELS_MAX = 4096;
let removeOverlay: (() => void) | null = null;

const getIdLabel = (entityId: number) => {
  let label = idLabels.get(entityId);
  if (label === undefined) {
    if (idLabels.size >= ID_LABELS_MAX) idLabels.clear();
    label = `#${entityId}`;
    idLabels.set(entityId, label);
  }
  return label;
};

/**
 * Draws the labels (the overlay's frame callback; the tests call it).
 * @returns the labels drawn
 */
export const drawEntityNames = () => {
  // The default world, once it exists
  const world = ECSWorld.getWorld(DEFAULT_ECS_WORLD_ID);
  if (!world || !updateDebugTextView()) return 0;
  const appIds = world.getStorage(ComponentType.APP_ID);
  const radius = entityNamesState.entityNamesRadius;
  let drawn = 0;
  for (const [entityId, data] of world.getStorage(ComponentType.OBJECT3D)) {
    if (drawn >= ENTITY_NAMES_MAX_LABELS) break;
    const object = data.value;
    if (!object.visible || isDebugHelperObject(object)) continue;
    // The last render's matrix for the test, this frame's for the drawn ones
    position.setFromMatrixPosition(object.matrixWorld);
    if (!isInDebugTextView(position, radius)) continue;
    object.updateWorldMatrix(true, false);
    position.setFromMatrixPosition(object.matrixWorld);
    const appId = appIds.get(entityId);
    if (appId?.isFixed) drawDebugText(position, appId.id, LABEL_OPTS);
    else drawDebugText(position, object.name || getIdLabel(entityId), ID_LABEL_OPTS);
    drawn++;
  }
  return drawn;
};

/** Shows or hides the labels (the ECS tab's checkbox, and its saved value at registration). */
export const setEntityNamesShown = (shown: boolean) => {
  entityNamesState.entityNames = shown;
  if (shown && !removeOverlay) {
    removeOverlay = addDebugTextOverlay(drawEntityNames);
  } else if (!shown && removeOverlay) {
    removeOverlay();
    removeOverlay = null;
  }
};
