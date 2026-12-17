// The lines an animated instance's rig is drawn with (p382 Phase 5, p386 U11), apart from the scene
// they're drawn in (p383): the skeleton overlay (`_dbg__SkeletonOverlay.ts`) draws instances in the
// root scene, the animation editor its model on its stage. A segment from each node's parent to it (a
// top node's from the instance root's origin) and three short axis ticks at each node (x red, y green,
// z blue), skin joints in one colour, the rig's other nodes (a prop's, a morph node) in another, and a
// rig's named sockets: a segment from the bone to the socket in a sixth colour and the socket's ticks,
// three times a node's. Six lines of the lines feature, since a line has one colour. From the
// evaluator's `worldMatrices`: the bones aren't in the scene graph, so three's `SkeletonHelper` can't
// draw them.
import { createLines } from '../../lines/Lines';
import type { LineObject } from '../../lines/LineObject';
import type { LineAttachment } from '../../lines/LineTypes';
import type { LineWriter } from '../../lines/LineWriter';
import type { AnimationData, AnimationRig } from '../AnimationTypes';
import type { resolveRigSockets } from '../BoneSockets';
import { multiplyMatrices } from '../RigMatrices';

// Drawn after the opaque scene, so a line without the depth test is on top of it
const RENDER_ORDER = 999;
const MATRIX_FLOATS = 16;

/**
 * A skeleton's lines by what they draw.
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
 * What `createSkeletonLines` makes the lines with.
 * @internal
 */
export type SkeletonLinesOpts = {
  /** The lines' names' start. */
  name: string;
  attach: LineAttachment;
  /** Draws them over everything (no depth test). */
  isOnTop: boolean;
  /** Under 1 they're drawn with the transparent objects: over a transparent ground. Default 1. */
  opacity?: number;
};

/**
 * A skeleton's lines: refilled between `beginWrite` and `endWrite`.
 * @internal
 */
export type SkeletonLines = {
  readonly objects: readonly LineObject[];
  /** Starts a refill: the writers, the same object each time. */
  beginWrite: () => SkeletonWriters;
  endWrite: () => void;
  setOnTop: (isOnTop: boolean) => void;
  setVisible: (isVisible: boolean) => void;
};

/**
 * Makes a skeleton's lines, their maker's to keep: a scene change doesn't dispose them. The lines
 * feature has to be installed (`isLinesInstalledFor`).
 * @internal
 */
export const createSkeletonLines = (opts: SkeletonLinesOpts): SkeletonLines => {
  const lines = {} as Record<SkeletonLineId, LineObject>;
  const writers = {} as SkeletonWriters;
  let isShown = true;
  /** An empty one is hidden: WebGPU warns about a draw without vertices */
  const syncVisible = () => {
    for (const id of LINE_IDS) lines[id].setVisible(isShown && lines[id].segmentCount > 0);
  };
  for (const id of LINE_IDS) {
    lines[id] = createLines({
      name: `${opts.name}_${id}`,
      backend: 'THIN',
      color: LINE_COLORS[id],
      opacity: opts.opacity,
      depthTest: !opts.isOnTop,
      renderOrder: RENDER_ORDER,
      persistent: true,
      attach: opts.attach,
    });
  }
  return {
    objects: LINE_IDS.map((id) => lines[id]),
    beginWrite: () => {
      for (const id of LINE_IDS) writers[id] = lines[id].beginWrite();
      return writers;
    },
    endWrite: () => {
      for (const id of LINE_IDS) lines[id].endWrite();
      syncVisible();
    },
    setOnTop: (isOnTop) => {
      for (const id of LINE_IDS) lines[id].setDepthTest(!isOnTop);
    },
    setVisible: (isVisible) => {
      isShown = isVisible;
      syncVisible();
    },
  };
};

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
 * ticks (none at a length of 0), in the space of `rootElements` (the root's matrix there,
 * column-major: its world matrix for the world's).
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
    if (!(tickLength > 0)) continue;
    writeTick(writers.axisX, rootElements, data, i, 0, tickLength);
    writeTick(writers.axisY, rootElements, data, i, 1, tickLength);
    writeTick(writers.axisZ, rootElements, data, i, 2, tickLength);
  }
};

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
 * `sockets` and its three axis ticks (`tickLength` × 3), in the space of `rootElements`. Call after
 * `writeSkeletonSegments`, whose node positions it reads.
 * @internal
 */
export const writeSocketSegments = (
  data: AnimationData,
  sockets: ReturnType<typeof resolveRigSockets>,
  rootElements: ArrayLike<number>,
  tickLength: number,
  writers: SkeletonWriters
) => {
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
    if (!(tickLength > 0)) continue;
    const length = tickLength * SOCKET_TICK_SCALE;
    writeSocketTick(writers.axisX, 0, length);
    writeSocketTick(writers.axisY, 1, length);
    writeSocketTick(writers.axisZ, 2, length);
  }
};
