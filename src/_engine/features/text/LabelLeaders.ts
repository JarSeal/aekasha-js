// p394 D1: the labels' leader lines, one shared `FAT` line from `lines()` (one draw for every
// leader), refilled only when a leader's ends moved. A leader runs from the labelled point (its
// target's world position, or a world label's point) to the label's origin (its anchor: the plate's
// bottom edge by default). The line's module (LabelLeaderLine.ts) is `import()`ed with the first
// leader: with `lines()` installed, lines/Lines.ts is in the first download already; without it
// the leaders are off, logged once. The per-frame work is the texts' system's frame hook (TextRegistry.ts), run
// after the followers' rows, so the ends are this frame's poses.
import * as THREE from 'three/webgpu';
import { getActiveCamera } from '../../kernel/camera/Camera';
import { lerror, lwarn } from '../../utils/Logger';
import type { LineObject } from '../lines/LineObject';
import { getTextAttachmentTarget, getTextFollow, type TextObject } from './TextObject';
import { setTextFrameHook } from './TextRegistry';
import { TEXT_EFFECT_BITS } from './TextVariants';

/** How every label's leader is drawn (one line draws them all). */
export type LabelLeaderStyle = {
  /** Default `'#ffffff'`. */
  color?: THREE.ColorRepresentation;
  /** 0..1. Default 0.85. */
  opacity?: number;
  /** In CSS pixels. Default 1.5. */
  width?: number;
  /** Hidden by what's in front of it. Default true. */
  depthTest?: boolean;
};

/** Floats a leader takes in the line: two points */
const SEGMENT_FLOATS = 6;
const LINE_ID = 'TEXT_LABEL_LEADERS';

const style: Required<LabelLeaderStyle> = {
  color: 0xffffff,
  opacity: 0.85,
  width: 1.5,
  depthTest: true,
};

/** The texts with a leader, and each one's labelled point when it isn't attached */
const leaders: TextObject[] = [];
const points: (THREE.Vector3 | null)[] = [];
/** A world label's point, kept from `createLabel` for `setLabelLeader` */
const labelPoints = new WeakMap<TextObject, THREE.Vector3>();

let line: LineObject | null = null;
let linesState: 'NONE' | 'LOADING' | 'READY' | 'OFF' = 'NONE';
let lineLoad: Promise<void> | null = null;
/** The ends written last frame, and this frame's */
let written = new Float32Array(16 * SEGMENT_FLOATS);
let writtenFloats = 0;

const start = new THREE.Vector3();
const end = new THREE.Vector3();
const cameraPosition = new THREE.Vector3();

/**
 * Keeps a world label's point (its `position` before the offset) for its leader.
 * @internal
 */
export const setLabelPoint = (text: TextObject, point: THREE.Vector3Like) => {
  labelPoints.set(text, new THREE.Vector3(point.x, point.y, point.z));
};

/** Makes the shared line, or turns the leaders off without `lines()` */
const loadLineAsync = async () => {
  linesState = 'LOADING';
  try {
    // Not lines/Lines.ts itself: LabelLeaderLine.ts says why
    const { createLabelLeaderLine } = await import('./LabelLeaderLine');
    const made = createLabelLeaderLine({
      id: LINE_ID,
      capacity: 16,
      backend: 'FAT',
      width: style.width,
      color: style.color,
      opacity: style.opacity,
      depthTest: style.depthTest,
      persistent: true,
      // Its leaders are anywhere: drawn whole, no bound kept
      frustumCulled: false,
      recomputeBounds: false,
    });
    if (!made) {
      linesState = 'OFF';
      return;
    }
    line = made;
    line.setVisible(false);
    writtenFloats = 0;
    linesState = 'READY';
  } catch (error) {
    linesState = 'OFF';
    lerror(`[Text] The label leaders' lines module didn't load: ${String(error)}`);
  }
};

/** Writes a leader's ends into `out`; false when it draws nothing (its label hidden, faded past
 * its midpoint, its target gone, or no point) */
const getEnds = (text: TextObject, point: THREE.Vector3 | null) => {
  if (!text.visible || text.opacity <= 0 || text.glyphCount === 0) return false;
  if (text.resolvedAttachment.to === 'WORLD') {
    if (!point) return false;
    start.copy(point);
    end.copy(text.position);
  } else {
    const target = getTextAttachmentTarget(text);
    if (!target) return false;
    start.setFromMatrixPosition(target.matrixWorld);
    if (getTextFollow(text) === 'POSITION') end.copy(start).add(text.position);
    else end.copy(text.position).applyMatrix4(target.matrixWorld);
  }
  const state = text.effectState;
  if (state.bits & TEXT_EFFECT_BITS.distanceFade) {
    // Gone once its label is past half faded (the line has one opacity)
    if (end.distanceTo(cameraPosition) > (state.fadeNear + state.fadeFar) / 2) return false;
  }
  return true;
};

/** Writes a value at `index` as the array keeps it (a 32-bit float); true when it changed */
const writeFloat = (index: number, value: number) => {
  const rounded = Math.fround(value);
  if (written[index] === rounded) return false;
  written[index] = rounded;
  return true;
};

/** Takes the leader at `index` out (swap-remove) */
const removeAt = (index: number) => {
  const last = leaders.length - 1;
  leaders[index] = leaders[last];
  points[index] = points[last];
  leaders.pop();
  points.pop();
};

/** The texts' frame hook: each leader's ends, the line refilled when one moved */
const updateLeaders = () => {
  if (linesState === 'OFF') {
    // Without lines(): no leader is kept
    leaders.length = 0;
    points.length = 0;
    setTextFrameHook(null);
    return;
  }
  if (!line) return;
  const camera = getActiveCamera();
  if (camera) cameraPosition.setFromMatrixPosition(camera.matrixWorld);
  let floats = 0;
  let isChanged = false;
  for (let i = leaders.length - 1; i >= 0; i--) {
    const text = leaders[i];
    if (text.isDisposed) {
      removeAt(i);
      continue;
    }
    if (!getEnds(text, points[i])) continue;
    if (floats + SEGMENT_FLOATS > written.length) {
      const grown = new Float32Array(written.length * 2);
      grown.set(written);
      written = grown;
    }
    if (writeFloat(floats, start.x)) isChanged = true;
    if (writeFloat(floats + 1, start.y)) isChanged = true;
    if (writeFloat(floats + 2, start.z)) isChanged = true;
    if (writeFloat(floats + 3, end.x)) isChanged = true;
    if (writeFloat(floats + 4, end.y)) isChanged = true;
    if (writeFloat(floats + 5, end.z)) isChanged = true;
    floats += SEGMENT_FLOATS;
  }
  if (!isChanged && floats === writtenFloats) return;
  writtenFloats = floats;
  const writer = line.beginWrite();
  if (floats > 0) writer.raw(written, 0, floats);
  line.endWrite();
  // An empty line would still draw (0 vertices, a WebGPU warning)
  line.setVisible(floats > 0);
};

/**
 * Draws a line from what a label labels to the label (its anchor: the plate's bottom edge by
 * default), or stops. Every leader is one shared line of `lines()` (one draw, refilled only when
 * an end moved), styled by `setLabelLeaderStyle`; without the `lines()` feature leaders are off,
 * logged once. A leader goes with its label, and isn't drawn while the label is hidden or faded
 * past half its `distanceFade`.
 * @param label a label (`createLabel`, `createLabelEntity`) or any attached text: its leader
 *   starts at its target
 * @param enabled on or off
 * @example
 * ```ts
 * import { createLabel, setLabelLeader } from 'aekasha/text';
 *
 * const label = createLabel({ text: 'Beacon', font: 'plexSans', target: beaconId, offset: { x: 0, y: 3, z: 0 } });
 * setLabelLeader(label, true); // or `leader: true` in its props
 * ```
 */
export const setLabelLeader = (label: TextObject, enabled: boolean) => {
  const index = leaders.indexOf(label);
  if (!enabled) {
    if (index >= 0) removeAt(index);
    return;
  }
  if (index >= 0 || label.isDisposed || linesState === 'OFF') return;
  const point = label.resolvedAttachment.to === 'WORLD' ? labelPoints.get(label) : null;
  if (point === undefined) {
    lwarn(
      `[Text] setLabelLeader: the text "${label.id}" is in world space and isn't a label (createLabel): its leader has no point to start from.`
    );
    return;
  }
  leaders.push(label);
  points.push(point);
  if (linesState === 'NONE') {
    setTextFrameHook(updateLeaders);
    lineLoad = loadLineAsync();
  }
};

/**
 * Whether a label draws a leader (`setLabelLeader`).
 * @param label a label
 * @returns true while its leader is on
 */
export const hasLabelLeader = (label: TextObject) => leaders.includes(label);

/**
 * Styles every label's leader: they're one line. The values given replace, the rest stay.
 * @param value the colour, opacity, width (CSS pixels) and depth test
 * @example
 * ```ts
 * import { setLabelLeaderStyle } from 'aekasha/text';
 *
 * setLabelLeaderStyle({ color: '#ffd040', width: 2 });
 * ```
 */
export const setLabelLeaderStyle = (value: LabelLeaderStyle) => {
  if (value.color !== undefined) style.color = value.color;
  if (value.opacity !== undefined) style.opacity = value.opacity;
  if (value.width !== undefined) style.width = value.width;
  if (value.depthTest !== undefined) style.depthTest = value.depthTest;
  if (!line) return;
  line.setColor(style.color, style.opacity);
  line.setWidth(style.width);
  line.setDepthTest(style.depthTest);
};

/**
 * Settles once the shared leader line is made, or the leaders are off (the tests').
 * @internal
 */
export const whenLabelLeaderLineAsync = () => lineLoad ?? Promise.resolve();

/**
 * The shared leader line, once made (the tests').
 * @internal
 */
export const getLabelLeaderLine = () => line;
