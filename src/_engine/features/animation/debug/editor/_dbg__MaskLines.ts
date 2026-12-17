// p383 Phase 5 (section 4)
/**
 * A Bone mask's weights on the animation editor's skeleton: each bone's segments to its children in
 * its weight's colour, from a dark blue just over 0 to yellow at 1, grey at 0. A line of the lines
 * feature has one colour, so there's one per weight, to the twentieth, made when a mask first has it
 * and kept, as the skeleton's are.
 */
import * as THREE from 'three/webgpu';
import { createLines } from '../../../lines/Lines';
import type { LineObject } from '../../../lines/LineObject';
import type { AnimationData } from '../../AnimationTypes';

/** A bone outside the mask */
const ZERO_COLOR = 0x6b7280;
/** Viridis' ends and middle: told apart by their lightness too */
const COLORS = [0x3b528b, 0x21918c, 0xfde725].map((hex) => new THREE.Color(hex));
/** How many steps a weight of 1 is */
const STEPS = 20;
const LINE_WIDTH = 3;

const toStep = (weight: number) => (weight > 0 ? Math.max(1, Math.round(weight * STEPS)) : 0);

/** A mask weight's colour, as CSS's and three's hex. */
export const getMaskColor = (weight: number): string => {
  const step = toStep(weight);
  if (!step) return `#${ZERO_COLOR.toString(16)}`;
  const at = (step / STEPS) * (COLORS.length - 1);
  const from = Math.min(Math.floor(at), COLORS.length - 2);
  return `#${COLORS[from]
    .clone()
    .lerp(COLORS[from + 1], at - from)
    .getHexString()}`;
};

/** A mask's weights over a rig, each once with its bones' count, the largest first. */
export const listMaskWeights = (
  weights: ArrayLike<number>
): { weight: number; count: number }[] => {
  const counts = new Map<number, number>();
  for (let i = 0; i < weights.length; i++) {
    const weight = Math.round(weights[i] * 1000) / 1000;
    counts.set(weight, (counts.get(weight) ?? 0) + 1);
  }
  return [...counts]
    .map(([weight, count]) => ({ weight, count }))
    .sort((a, b) => b.weight - a.weight);
};

export type MaskLines = {
  /** Draws a mask over a pose, `toGroup` the model's space in the lines' group's; null for none. */
  write: (data: AnimationData, weights: ArrayLike<number> | null, toGroup: THREE.Matrix4) => void;
  hide: () => void;
  setOnTop: (isOnTop: boolean) => void;
};

/** Creates them in a group (see the file comment). */
export const createMaskLines = (
  parent: THREE.Object3D,
  isFirstOnTop: boolean,
  opacity: number
): MaskLines => {
  const lines = new Map<number, LineObject>();
  let isOnTop = isFirstOnTop;
  const start = new THREE.Vector3();
  const end = new THREE.Vector3();

  const getLine = (step: number) => {
    let line = lines.get(step);
    if (!line) {
      line = createLines({
        name: `animationEditorMask_${step}`,
        width: LINE_WIDTH,
        color: getMaskColor(step / STEPS),
        opacity,
        depthTest: !isOnTop,
        renderOrder: 999,
        persistent: true,
        attach: { to: 'PARENT', parent },
      });
      lines.set(step, line);
    }
    return line;
  };
  const hide = () => {
    for (const line of lines.values()) line.setVisible(false);
  };

  return {
    write: ({ rig: { parents }, worldMatrices }, weights, toGroup) => {
      if (!weights) {
        hide();
        return;
      }
      // A pose's refill: which weights the mask has doesn't change by the frame
      const writers = new Map<number, ReturnType<LineObject['beginWrite']>>();
      for (let i = 0; i < parents.length; i++) {
        const parent = parents[i];
        if (parent < 0) continue;
        const step = toStep(weights[parent]);
        let writer = writers.get(step);
        if (!writer) writers.set(step, (writer = getLine(step).beginWrite()));
        start.fromArray(worldMatrices, parent * 16 + 12).applyMatrix4(toGroup);
        end.fromArray(worldMatrices, i * 16 + 12).applyMatrix4(toGroup);
        writer.vec(start, end);
      }
      for (const [step, line] of lines) {
        if (writers.has(step)) line.endWrite();
        line.setVisible(writers.has(step));
      }
    },
    hide,
    setOnTop: (next) => {
      isOnTop = next;
      for (const line of lines.values()) line.setDepthTest(!next);
    },
  };
};
