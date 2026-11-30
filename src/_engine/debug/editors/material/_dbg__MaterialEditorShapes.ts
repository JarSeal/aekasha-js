// p398 D1: the material editor's preview shapes. Each has three's own `uv` (overlapping on the
// box's faces and the cylinder's caps, as a real mesh's often are: a decal there shows on each)
// and a `uv1` without overlapping or mirrored islands, every face at one texel density, laid out
// seen from outside (u right, v up): a decal on set 1 shows once, and a bake has its set.
import * as THREE from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/** The shapes the stage's mesh preview takes (`previewShape`). */
export const MATERIAL_EDITOR_PREVIEW_SHAPES = ['BALL', 'ROUNDED_BOX', 'PLANE', 'CYLINDER'] as const;

export type MaterialEditorPreviewShape = (typeof MATERIAL_EDITOR_PREVIEW_SHAPES)[number];

/** The rounded box's side and its edges' radius, metres (the ball's diameter is 2) */
const BOX_SIZE = 1.6;
const BOX_RADIUS = 0.12;
/** The cylinder's radius and height */
const CYLINDER_RADIUS = 0.8;
const CYLINDER_HEIGHT = 2;
/** The gap round an island in `uv1`, in UV units */
const UV1_PADDING = 0.01;

/** A box face's axes seen from outside: its outward axis, and the position components (and their
 * signs) its u and v follow; in the order RoundedBoxGeometry writes its faces (+x, −x, +y, −y,
 * +z, −z) */
const BOX_FACES: { u: [axis: number, sign: number]; v: [axis: number, sign: number] }[] = [
  { u: [2, -1], v: [1, 1] },
  { u: [2, 1], v: [1, 1] },
  { u: [0, 1], v: [2, -1] },
  { u: [0, 1], v: [2, 1] },
  { u: [0, 1], v: [1, 1] },
  { u: [0, -1], v: [1, 1] },
];

/** The rounded box: its faces in a 3 × 2 grid of square cells (a third of the UV square each). */
const createRoundedBox = () => {
  const geometry = new RoundedBoxGeometry(BOX_SIZE, BOX_SIZE, BOX_SIZE, 4, BOX_RADIUS);
  const position = geometry.getAttribute('position');
  const uv1 = new Float32Array(position.count * 2);
  // Non-indexed, each face a sixth of the vertices (its bevel's halves included)
  const faceVertices = position.count / 6;
  const half = BOX_SIZE / 2;
  const cell = 1 / 3;
  const inner = cell - 2 * UV1_PADDING;
  for (let i = 0; i < position.count; i++) {
    const faceIndex = Math.floor(i / faceVertices);
    const face = BOX_FACES[faceIndex];
    const p = [position.getX(i), position.getY(i), position.getZ(i)];
    // The bevel projected onto the face's plane: monotonic, so nothing folds over
    const s = (face.u[1] * p[face.u[0]] + half) / BOX_SIZE;
    const t = (face.v[1] * p[face.v[0]] + half) / BOX_SIZE;
    uv1[i * 2] = (faceIndex % 3) * cell + UV1_PADDING + s * inner;
    uv1[i * 2 + 1] = Math.floor(faceIndex / 3) * cell + UV1_PADDING + t * inner;
  }
  geometry.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
  return geometry;
};

/** The cylinder: its side across the UV square's width (its height to scale), and its caps side by
 * side above it, each seen from outside (the top from above, the bottom from below). */
const createCylinder = () => {
  const geometry = new THREE.CylinderGeometry(
    CYLINDER_RADIUS,
    CYLINDER_RADIUS,
    CYLINDER_HEIGHT,
    96,
    1
  );
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  const index = geometry.getIndex()!;
  const uv1 = new Float32Array(position.count * 2);
  // A metre in UV units: the side's circumference is the square's width
  const scale = 1 / (2 * Math.PI * CYLINDER_RADIUS);
  const sideHeight = CYLINDER_HEIGHT * scale;
  const capSize = 2 * CYLINDER_RADIUS * scale;
  const capV = sideHeight + 2 * UV1_PADDING;
  // Groups: the side, the top cap, the bottom cap (their vertices aren't shared)
  geometry.groups.forEach((group, groupIndex) => {
    for (let k = group.start; k < group.start + group.count; k++) {
      const i = index.getX(k);
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      if (groupIndex === 0) {
        uv1[i * 2] = uv.getX(i);
        uv1[i * 2 + 1] = (y + CYLINDER_HEIGHT / 2) * scale;
      } else {
        const isTop = groupIndex === 1;
        const capU = isTop ? 0 : capSize + 2 * UV1_PADDING;
        uv1[i * 2] = capU + (x + CYLINDER_RADIUS) * scale;
        uv1[i * 2 + 1] = capV + ((isTop ? -z : z) + CYLINDER_RADIUS) * scale;
      }
    }
  });
  geometry.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
  return geometry;
};

/** A geometry whose `uv1` is its `uv` (no overlaps there already) */
const withUv1FromUv = (geometry: THREE.BufferGeometry) => {
  geometry.setAttribute('uv1', geometry.getAttribute('uv').clone());
  return geometry;
};

/**
 * A preview shape's geometry, with `uv` and `uv1` (see the module's header).
 * @returns a new geometry (the stage keeps one per shape)
 */
export const createPreviewShapeGeometry = (
  shape: MaterialEditorPreviewShape
): THREE.BufferGeometry => {
  switch (shape) {
    case 'ROUNDED_BOX':
      return createRoundedBox();
    case 'PLANE':
      // Facing the default camera (+z)
      return withUv1FromUv(new THREE.PlaneGeometry(2.4, 2.4));
    case 'CYLINDER':
      return createCylinder();
    default:
      return withUv1FromUv(new THREE.SphereGeometry(1, 128, 64));
  }
};
