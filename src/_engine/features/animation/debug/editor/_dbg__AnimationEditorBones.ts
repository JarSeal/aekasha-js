// p383 Phase 3
/**
 * The bones of the animation editor's model, pure: its rig as the bone tree's nodes with their roles
 * and sockets, a bone's transform as text, and which joint is under the pointer.
 */
import * as THREE from 'three/webgpu';
import type { AnimationData, AnimationRig } from '../../AnimationTypes';
import type { resolveRigSockets } from '../../BoneSockets';
import type { BoneRoleMap } from '../../graph/AnimGraphTypes';

/** A rig's bone in the tree (a prop's: a node). */
export type EditorBone = {
  /** Its index in the rig, as the tree's key: a file may name two nodes alike */
  id: string;
  index: number;
  name: string;
  /** The roles the rig's JSON gives it */
  roles: string[];
  /** The names of the rig's sockets on it */
  sockets: string[];
  children: EditorBone[];
};

const MATRIX_FLOATS = 16;
const POSE_FLOATS = 10;
/** A joint nearer to the pointer than this is under it, in CSS pixels */
const PICK_RADIUS = 14;

/** A rig's bones, by index, each with its children. Those without a parent are the tree's roots. */
export const getEditorBones = (
  { names, parents }: AnimationRig,
  roles: BoneRoleMap = {},
  sockets: ReturnType<typeof resolveRigSockets> = []
): EditorBone[] => {
  const rolesByBone = new Map<string, string[]>();
  for (const [role, name] of Object.entries(roles)) {
    rolesByBone.set(name, [...(rolesByBone.get(name) ?? []), role]);
  }
  const bones = names.map(
    (name, index): EditorBone => ({
      id: String(index),
      index,
      name,
      // As roles resolve: to the first bone of the name
      roles: names.indexOf(name) === index ? rolesByBone.get(name) ?? [] : [],
      sockets: sockets.filter(({ bone }) => bone === index).map((socket) => socket.name),
      children: [],
    })
  );
  bones.forEach((bone, index) => bones[parents[index]]?.children.push(bone));
  return bones;
};

/** A bone's name with its roles: "hand_r · RIGHT_HAND". */
export const getBoneLabel = ({ name, roles }: EditorBone) => [name, ...roles].join(' · ');

/** A transform's parts as text: metres, degrees (Euler XYZ, as three's) and factors. */
export type TransformText = { position: string; rotation: string; scale: string };

const matrix = new THREE.Matrix4();
const position = new THREE.Vector3();
const quaternion = new THREE.Quaternion();
const scale = new THREE.Vector3();
const euler = new THREE.Euler();

/** Three numbers, without a -0 */
const formatParts = (x: number, y: number, z: number, digits: number) =>
  [x, y, z].map((value) => (Number(value.toFixed(digits)) || 0).toFixed(digits)).join(', ');

const formatTransform = (): TransformText => {
  euler.setFromQuaternion(quaternion);
  const toDegrees = THREE.MathUtils.radToDeg;
  return {
    position: `${formatParts(position.x, position.y, position.z, 3)} m`,
    rotation: `${formatParts(toDegrees(euler.x), toDegrees(euler.y), toDegrees(euler.z), 1)} °`,
    scale: formatParts(scale.x, scale.y, scale.z, 3),
  };
};

/** A bone's transform as posed now: against its parent (`LOCAL`), or in the model's space, its
 * root's (`MODEL`). */
export const getBoneTransform = (
  { pose, worldMatrices }: Pick<AnimationData, 'pose' | 'worldMatrices'>,
  bone: number,
  space: 'LOCAL' | 'MODEL'
): TransformText => {
  if (space === 'LOCAL') {
    const o = bone * POSE_FLOATS;
    position.fromArray(pose, o);
    quaternion.fromArray(pose, o + 3);
    scale.fromArray(pose, o + 7);
  } else {
    matrix.fromArray(worldMatrices, bone * MATRIX_FLOATS).decompose(position, quaternion, scale);
  }
  return formatTransform();
};

/** The view a joint is looked for in: where the bones' root is drawn to the clip space (the
 * camera's projection × its view × the root's matrix), and the canvas's size in CSS pixels. */
export type BoneView = { toClip: THREE.Matrix4; width: number; height: number };

const point = new THREE.Vector4();

/**
 * Where a bone's joint is on the canvas, in CSS pixels from its top left corner.
 * @returns false (the `out` untouched) for one behind the camera
 */
export const projectBone = (
  worldMatrices: Float32Array,
  bone: number,
  { toClip, width, height }: BoneView,
  out: THREE.Vector2
) => {
  const o = bone * MATRIX_FLOATS + 12;
  point.set(worldMatrices[o], worldMatrices[o + 1], worldMatrices[o + 2], 1).applyMatrix4(toClip);
  if (!(point.w > 0)) return false;
  out.set(((point.x / point.w + 1) / 2) * width, ((1 - point.y / point.w) / 2) * height);
  return true;
};

const projected = new THREE.Vector2();

/** The bone whose joint is nearest to a point of the canvas, -1 when none is near it. Of joints at
 * one place, the first in the rig: the parent. */
export const pickBone = (
  worldMatrices: Float32Array,
  view: BoneView,
  pointer: { x: number; y: number }
) => {
  let picked = -1;
  let nearest = PICK_RADIUS ** 2;
  for (let i = 0; i * MATRIX_FLOATS < worldMatrices.length; i++) {
    if (!projectBone(worldMatrices, i, view, projected)) continue;
    const distance = (projected.x - pointer.x) ** 2 + (projected.y - pointer.y) ** 2;
    // Half a pixel nearer, so joints at one place don't change places frame to frame
    if (picked >= 0 && Math.sqrt(distance) > Math.sqrt(nearest) - 0.5) continue;
    if (distance > nearest) continue;
    nearest = distance;
    picked = i;
  }
  return picked;
};
