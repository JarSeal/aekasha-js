// p392 D7: the Text tab's box overlay: each shown text's layout box (`TextObject.bounds`, the
// lines' advances from the first ascender to the last descender) drawn where its batch draws it,
// with one 1 px `lines()` line refilled every frame while it's on. The corners are the graph's
// (`TextMaterial.ts`): the text's world matrix (its target's × its own), its quad axes by
// orientation from the active camera, and a `SCREEN` text's world units per CSS pixel at its
// origin. Without `lines()` it's off with one log line. Default world's frame, any text.
import * as THREE from 'three/webgpu';
import { markDebugHelper } from '../../../debug/Profiler';
import { ECSWorld, getECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { getActiveCamera } from '../../../kernel/camera/Camera';
import { getRenderer } from '../../../kernel/render/Renderer';
import { APP_RENDER_SYNC_ORDER, ECSSystemStage } from '../../../kernel/loop/SystemStages';
import type { LineObject } from '../../lines/LineObject';
import { createLines, isLinesInstalledFor } from '../../lines/Lines';
import type { LineWriter } from '../../lines/LineWriter';
import type { TextObject } from '../TextObject';
import { getRegisteredTexts } from '../TextRegistry';

/** The boxes' colour */
const BOX_COLOR = 0xff40c0;
/** Boxes the line holds: past it the FIXED line drops the rest, with its own warning */
const MAX_BOXES = 4096;

let line: LineObject | null = null;
let isEnabled = false;
let isSystemRegistered = false;

const _local = new THREE.Matrix4();
const _world = new THREE.Matrix4();
const _origin = new THREE.Vector3();
const _col0 = new THREE.Vector3();
const _col1 = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _clip = new THREE.Vector4();
const _corners = [
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
];

/** The Object3D an attached text follows, or null (world space, or its entity is gone) */
const getTarget = (text: TextObject): THREE.Object3D | null => {
  const attachment = text.resolvedAttachment;
  if (attachment.to === 'OBJECT3D') return attachment.object3D;
  if (attachment.to !== 'ENTITY' || !attachment.world.isAlive(attachment.entityId)) return null;
  return attachment.world.getComponent(attachment.entityId, ComponentType.OBJECT3D)?.value ?? null;
};

/** World units a CSS pixel spans at `origin` (the graph's `worldUnitsPerCssPixel`) */
const getWorldPerCssPixel = (camera: THREE.Camera, origin: THREE.Vector3, heightCss: number) => {
  _clip.set(origin.x, origin.y, origin.z, 1);
  _clip.applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
  return (_clip.w * 2) / (camera.projectionMatrix.elements[5] * heightCss);
};

/** Writes the text's box into the writer; false when it draws nothing */
const writeTextBox = (
  text: TextObject,
  camera: THREE.Camera,
  heightCss: number,
  out: LineWriter
) => {
  if (!text.visible || text.opacity <= 0 || text.glyphCount === 0) return false;
  _local.compose(text.position, text.quaternion, text.scale);
  const target = getTarget(text);
  if (text.resolvedAttachment.to !== 'WORLD') {
    if (!target) return false;
    target.updateWorldMatrix(true, false);
    _world.multiplyMatrices(target.matrixWorld, _local);
  } else {
    _world.copy(_local);
  }
  _world.extractBasis(_col0, _col1, _right);
  _origin.setFromMatrixPosition(_world);
  if (text.orientation === 'PLANE') {
    _right.copy(_col0);
    _up.copy(_col1);
  } else {
    _right.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    if (text.orientation === 'BILLBOARD') {
      _up.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
    } else {
      _right.y = 0;
      if (_right.lengthSq() > 1e-8) _right.normalize();
      else _right.set(1, 0, 0);
      _up.set(0, 1, 0);
    }
    _right.multiplyScalar(_col0.length());
    _up.multiplyScalar(_col1.length());
  }
  if (text.sizing === 'SCREEN') {
    const scale = getWorldPerCssPixel(camera, _origin, heightCss);
    _right.multiplyScalar(scale);
    _up.multiplyScalar(scale);
  }
  const { min, max } = text.bounds;
  _corners[0].copy(_origin).addScaledVector(_right, min.x).addScaledVector(_up, min.y);
  _corners[1].copy(_origin).addScaledVector(_right, max.x).addScaledVector(_up, min.y);
  _corners[2].copy(_origin).addScaledVector(_right, max.x).addScaledVector(_up, max.y);
  _corners[3].copy(_origin).addScaledVector(_right, min.x).addScaledVector(_up, max.y);
  for (let i = 0; i < 4; i++) out.vec(_corners[i], _corners[(i + 1) % 4]);
  return true;
};

/** Writes every shown text's box (the tests read it). Nothing without an active camera. */
export const writeTextBoxes = (out: LineWriter, heightCss: number) => {
  const camera = getActiveCamera();
  if (!camera) return 0;
  camera.updateMatrixWorld();
  let count = 0;
  for (const text of getRegisteredTexts().values()) {
    if (count >= MAX_BOXES) break;
    if (writeTextBox(text, camera, heightCss, out)) count++;
  }
  return count;
};

const textBoxSystem = (world: ECSWorld) => {
  if (!isEnabled || !line || world !== getECSWorld()) return;
  const heightCss = getRenderer()?.domElement.clientHeight || 1;
  const writer = line.beginWrite();
  writeTextBoxes(writer, heightCss);
  line.endWrite();
  // An empty line would still draw (0 vertices, a WebGPU warning)
  line.setVisible(writer.segmentCount > 0);
};

/** Whether the text boxes are drawn. */
export const isTextBoxOverlayEnabled = () => isEnabled;

/** Shows or hides the text boxes; the line and its system are made on the first enable. */
export const setTextBoxOverlayEnabled = (enabled: boolean) => {
  if (enabled && !isLinesInstalledFor('text box overlay')) return;
  isEnabled = enabled;
  if (enabled && !line) {
    line = createLines({
      id: 'TEXT_DEBUG_BOXES',
      capacity: MAX_BOXES * 4,
      growth: 'FIXED',
      color: BOX_COLOR,
      backend: 'THIN',
      depthTest: false,
      persistent: true,
    });
    markDebugHelper(line.object3D);
  }
  if (!enabled) line?.setVisible(false);
  if (enabled && !isSystemRegistered) {
    isSystemRegistered = true;
    // After the texts' rows (TEXT_SYNC, higher orders run first) and the camera's final pose
    ECSWorld.registerPlugin((w) => {
      w.addSystem(
        ECSSystemStage.APP_RENDER_SYNC,
        'textBoxSystem',
        textBoxSystem,
        APP_RENDER_SYNC_ORDER.LOD_SELECTION
      );
    });
  }
  // Filled now too: with the app loop paused, the system doesn't run
  if (enabled) textBoxSystem(getECSWorld());
};
