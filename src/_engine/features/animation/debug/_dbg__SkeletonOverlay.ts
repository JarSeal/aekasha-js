// The skeleton overlay (p382 Phase 5): an animated instance's rig drawn over it, a segment from
// each node's parent to it (a top node's from the instance root's origin) and three short axis
// ticks at each node (x red, y green, z blue). From the evaluator's `worldMatrices` and the world
// matrix the skin is drawn by: the bones aren't in the scene graph, so three's `SkeletonHelper`
// can't draw them. A skinned mesh is bound at identity in the root, so its world matrix is the
// root's, unless an app moved the mesh in the root (a JSON character's visual, standing in for a
// presentation offset): the overlay follows the skin, as the eye does.
// Skin joints in one colour, the rig's other nodes (a prop's, a morph node) in another. Five lines
// of the lines feature (a line has one colour), made on the first show and kept (persistent: a
// scene change empties them, it doesn't dispose them), refilled at `APP_RENDER_SYNC`'s
// `DEBUG_DRAW` (after the animation and the culling) in the default world while anything is
// shown. Shown per instance (the Animation tab's rows) or for all of them. A rig's named sockets
// (p386 U11, its `*.rig.json`'s) are drawn too: a segment from the bone to the socket in a sixth
// colour and the socket's axis ticks, three times a node's.
import { markDebugHelper } from '../../../debug/Profiler';
import { getECSWorld } from '../../../kernel/ecs/ECS';
import { APP_RENDER_SYNC_ORDER, ECSSystemStage } from '../../../kernel/loop/SystemStages';
import { registerOnAllSceneEnters } from '../../../kernel/scene/Scene';
import { createLines, isLinesInstalledFor } from '../../lines/Lines';
import type { LineObject } from '../../lines/LineObject';
import type { LineWriter } from '../../lines/LineWriter';
import { getAnimationInstances } from '../AnimationSystem';
import type { AnimationData, AnimationRig } from '../AnimationTypes';
import { resolveRigSockets } from '../BoneSockets';
import { multiplyMatrices } from '../RigMatrices';

const SYSTEM_ID = 'animationSkeletonOverlay';
const TOOL_NAME = 'skeleton overlay';
// Drawn after the opaque scene, so a line without the depth test is on top of it
const RENDER_ORDER = 999;
const MATRIX_FLOATS = 16;

/**
 * The overlay's lines by what they draw.
 * @internal
 */
export type SkeletonLineId = 'joints' | 'nodes' | 'axisX' | 'axisY' | 'axisZ' | 'sockets';

const LINE_COLORS: Record<SkeletonLineId, number> = {
  joints: 0xffc844,
  nodes: 0x66d4ff,
  axisX: 0xff4d4d,
  axisY: 0x4dff6a,
  axisZ: 0x4d8cff,
  sockets: 0xff66e0,
};
/** A socket's axis ticks against a node's */
const SOCKET_TICK_SCALE = 3;
const LINE_IDS = Object.keys(LINE_COLORS) as SkeletonLineId[];

/**
 * A writer per line, as `writeSkeletonSegments` fills them.
 * @internal
 */
export type SkeletonWriters = Record<SkeletonLineId, LineWriter>;

/**
 * The overlay's settings (the Animation tab's, saved there): every instance shown, on top of the
 * scene (no depth test), and the axis ticks' length in the root's space.
 * @internal
 */
export const skeletonOverlaySettings = { showAll: false, onTop: true, tickLength: 0.04 };

const shownEntities = new Set<number>();
let lines: Record<SkeletonLineId, LineObject> | null = null;
let isSystemAdded = false;

/** Which rig nodes are a skin's joints: per rig, from an instance's skeletons (an import's
 * instances share their rig and their skins' joints) */
const jointMasks = new WeakMap<AnimationRig, Uint8Array>();

const getJointMask = (data: AnimationData) => {
  let mask = jointMasks.get(data.rig);
  if (mask) return mask;
  mask = new Uint8Array(data.rig.names.length);
  for (const skeleton of data.skeletons) {
    for (const bone of skeleton.bones) {
      const index = data.bones.indexOf(bone);
      if (index >= 0) mask[index] = 1;
    }
  }
  jointMasks.set(data.rig, mask);
  return mask;
};

/** A node's world matrix (the root's × its root-space one) */
const nodeMatrix = new Float32Array(MATRIX_FLOATS);
/** Each node's world position, grown for a larger rig */
let nodePositions = new Float32Array(3 * 64);

/** Appends an axis tick: from the node along its matrix's column `c`, normalized in the root's
 * space and scaled by the root's */
const writeTick = (
  writer: LineWriter,
  rootElements: ArrayLike<number>,
  data: AnimationData,
  node: number,
  column: number,
  length: number
) => {
  const w = data.worldMatrices;
  const o = node * MATRIX_FLOATS + column * 4;
  const ax = w[o];
  const ay = w[o + 1];
  const az = w[o + 2];
  const size = Math.hypot(ax, ay, az);
  if (!(size > 0)) return;
  const k = length / size;
  // The root's linear part applied to the root-space axis
  const r = rootElements;
  const dx = (r[0] * ax + r[4] * ay + r[8] * az) * k;
  const dy = (r[1] * ax + r[5] * ay + r[9] * az) * k;
  const dz = (r[2] * ax + r[6] * ay + r[10] * az) * k;
  const p = node * 3;
  const px = nodePositions[p];
  const py = nodePositions[p + 1];
  const pz = nodePositions[p + 2];
  writer.segment(px, py, pz, px + dx, py + dy, pz + dz);
};

/**
 * Appends an instance's skeleton to the writers: a segment from each node's parent to it (into
 * `joints` for a skin joint, else `nodes`; a top node's from the root's origin) and its three axis
 * ticks, in the world's space from the root's world matrix (`rootElements`, column-major).
 * @internal
 */
export const writeSkeletonSegments = (
  data: AnimationData,
  rootElements: ArrayLike<number>,
  tickLength: number,
  writers: SkeletonWriters
) => {
  const { parents } = data.rig;
  const count = parents.length;
  if (nodePositions.length < count * 3) nodePositions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    multiplyMatrices(rootElements, 0, data.worldMatrices, i * MATRIX_FLOATS, nodeMatrix, 0);
    nodePositions[i * 3] = nodeMatrix[12];
    nodePositions[i * 3 + 1] = nodeMatrix[13];
    nodePositions[i * 3 + 2] = nodeMatrix[14];
  }
  const mask = getJointMask(data);
  for (let i = 0; i < count; i++) {
    const parent = parents[i];
    const p = i * 3;
    const writer = mask[i] ? writers.joints : writers.nodes;
    if (parent >= 0) {
      const q = parent * 3;
      writer.segment(
        nodePositions[q],
        nodePositions[q + 1],
        nodePositions[q + 2],
        nodePositions[p],
        nodePositions[p + 1],
        nodePositions[p + 2]
      );
    } else {
      writer.segment(
        rootElements[12],
        rootElements[13],
        rootElements[14],
        nodePositions[p],
        nodePositions[p + 1],
        nodePositions[p + 2]
      );
    }
    writeTick(writers.axisX, rootElements, data, i, 0, tickLength);
    writeTick(writers.axisY, rootElements, data, i, 1, tickLength);
    writeTick(writers.axisZ, rootElements, data, i, 2, tickLength);
  }
};

/** Each rig's sockets as an instance resolved them (the scene's data, so per instance) */
const instanceSockets = new WeakMap<AnimationData, ReturnType<typeof resolveRigSockets>>();
/** A bone's root-space matrix × its socket's offset, then the world's */
const socketMatrix = new Float32Array(MATRIX_FLOATS);
const socketWorld = new Float32Array(MATRIX_FLOATS);

/** Appends a socket's axis tick: from its origin along its world matrix's column `c`, its length
 * in the root's space (as a node's tick: scaled by the root's) */
const writeSocketTick = (writer: LineWriter, column: number, length: number) => {
  const o = column * 4;
  const r = socketMatrix;
  const size = Math.hypot(r[o], r[o + 1], r[o + 2]);
  if (!(size > 0)) return;
  const k = length / size;
  const m = socketWorld;
  writer.segment(m[12], m[13], m[14], m[12] + m[o] * k, m[13] + m[o + 1] * k, m[14] + m[o + 2] * k);
};

/**
 * Appends an instance's rig's named sockets: a segment from each socket's bone to it into
 * `sockets` and its three axis ticks (`tickLength` × 3), in the world's space from the root's
 * world matrix. Call after `writeSkeletonSegments`, whose node positions it reads.
 * @internal
 */
export const writeSocketSegments = (
  data: AnimationData,
  rootElements: ArrayLike<number>,
  tickLength: number,
  writers: SkeletonWriters
) => {
  let sockets = instanceSockets.get(data);
  if (!sockets) instanceSockets.set(data, (sockets = resolveRigSockets(data)));
  for (const { bone, offset } of sockets) {
    multiplyMatrices(data.worldMatrices, bone * MATRIX_FLOATS, offset, 0, socketMatrix, 0);
    multiplyMatrices(rootElements, 0, socketMatrix, 0, socketWorld, 0);
    const p = bone * 3;
    writers.sockets.segment(
      nodePositions[p],
      nodePositions[p + 1],
      nodePositions[p + 2],
      socketWorld[12],
      socketWorld[13],
      socketWorld[14]
    );
    const length = tickLength * SOCKET_TICK_SCALE;
    writeSocketTick(writers.axisX, 0, length);
    writeSocketTick(writers.axisY, 1, length);
    writeSocketTick(writers.axisZ, 2, length);
  }
};

const writers = {} as SkeletonWriters;

/** Refills the lines with the shown instances' skeletons (the overlay's system) */
const refill = () => {
  if (!lines) return;
  for (const id of LINE_IDS) writers[id] = lines[id].beginWrite();
  const world = getECSWorld();
  const { entityIds, data } = getAnimationInstances(world);
  const { showAll, tickLength } = skeletonOverlaySettings;
  for (let i = 0; i < data.length; i++) {
    if (!showAll && !shownEntities.has(entityIds[i])) continue;
    // Where the skin is drawn: its first skinned mesh, moved in the root or not
    const frame = data[i].skinFrame;
    frame.updateWorldMatrix(true, false);
    writeSkeletonSegments(data[i], frame.matrixWorld.elements, tickLength, writers);
    writeSocketSegments(data[i], frame.matrixWorld.elements, tickLength, writers);
  }
  for (const id of LINE_IDS) lines[id].endWrite();
};

const createOverlayLines = () => {
  const made = {} as Record<SkeletonLineId, LineObject>;
  for (const id of LINE_IDS) {
    const line = createLines({
      name: `animationSkeleton_${id}`,
      backend: 'THIN',
      color: LINE_COLORS[id],
      depthTest: !skeletonOverlaySettings.onTop,
      renderOrder: RENDER_ORDER,
      // The overlay owns them: a scene change doesn't dispose them
      persistent: true,
      attach: { to: 'ROOT_SCENE' },
    });
    markDebugHelper(line.object3D);
    made[id] = line;
  }
  return made;
};

/**
 * Whether the skeleton overlay can draw (the lines feature is installed; logs once when not).
 * @internal
 */
export const canShowSkeletons = () => isLinesInstalledFor(TOOL_NAME);

/**
 * Whether an instance's skeleton is shown by its own toggle.
 * @internal
 */
export const isSkeletonShown = (entityId: number) => shownEntities.has(entityId);

/**
 * Applies the settings and the shown instances: the lines made on the first show, their depth
 * test, the system added while anything is shown, else removed and the lines emptied.
 * @internal
 */
export const syncSkeletonOverlay = () => {
  const isShowing = skeletonOverlaySettings.showAll || shownEntities.size > 0;
  const world = getECSWorld();
  if (isShowing && !lines) {
    if (!canShowSkeletons()) return;
    lines = createOverlayLines();
  }
  if (lines) {
    for (const id of LINE_IDS) {
      lines[id].setDepthTest(!skeletonOverlaySettings.onTop);
      lines[id].setVisible(isShowing);
    }
  }
  if (isShowing && !isSystemAdded) {
    world.addSystem(
      ECSSystemStage.APP_RENDER_SYNC,
      SYSTEM_ID,
      refill,
      APP_RENDER_SYNC_ORDER.DEBUG_DRAW
    );
    isSystemAdded = true;
  } else if (!isShowing && isSystemAdded) {
    world.removeSystem(SYSTEM_ID);
    isSystemAdded = false;
    refill();
  }
};

/**
 * Shows or hides an instance's skeleton (its row's toggle).
 * @internal
 */
export const setSkeletonShown = (entityId: number, isShown: boolean) => {
  if (isShown) shownEntities.add(entityId);
  else shownEntities.delete(entityId);
  syncSkeletonOverlay();
};

/**
 * Starts the overlay with the saved settings, and forgets the shown instances at every scene
 * change (their entities are the previous scene's).
 * @internal
 */
export const installSkeletonOverlay = () => {
  registerOnAllSceneEnters(SYSTEM_ID, () => {
    shownEntities.clear();
    syncSkeletonOverlay();
  });
  syncSkeletonOverlay();
};
