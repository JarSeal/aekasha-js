// The glTF extraction of skins and clips (p382 E1): a parsed file's skeletons and animations as
// plain transferable data. The assets worker's GLTF job `import()`s it only for a request with
// `readAnimation` and a file with skins or animations, so it's a chunk of its own; the main-thread
// import reaches it through the animation import extension. Runs on both threads, so keep it free
// of imports that touch `window`/`document`, and of three's code (its types only).
import type * as THREE from 'three/webgpu';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import {
  CLIP_INTERPOLATION,
  CLIP_TRACK_PATH,
  writeClipBuffer,
  type ClipInterpolation,
  type ClipTrack,
  type ClipTrackPath,
} from './ClipFormat';

type Association = { nodes?: number; meshes?: number; primitives?: number } | undefined;

type GLTFJson = {
  nodes?: {
    name?: string;
    children?: number[];
    skin?: number;
    mesh?: number;
    weights?: number[];
  }[];
  meshes?: { name?: string; weights?: number[]; primitives: { targets?: unknown[] }[] }[];
  skins?: { name?: string; joints: number[]; inverseBindMatrices?: number }[];
  animations?: {
    name?: string;
    channels: { sampler: number; target: { node?: number; path: string } }[];
    samplers: { input: number; output: number; interpolation?: string }[];
  }[];
};

type Accessor = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;

/**
 * A file's nodes that a skin joins, a clip animates or whose mesh has morph targets, and their
 * ancestors below the import root (the root that the kernel's extraction measures the
 * primitives' transforms from), parents before children. Its rest pose is in the import root's
 * space: a top node's rest is its transform under the import root. The import root is a node of
 * its own only when it's a joint, with an identity rest (a joint's inverse bind matrix keeps the
 * skin right in that space).
 * @internal
 */
export type TransferableRig = {
  /** Each node's name in the file (GLTFLoader's renames left out), `node_<index>` without one. */
  names: string[];
  /** Each node's index in the file's `nodes`: what clips, skins and the animation manifest
   * name it by. */
  nodeIndices: Int32Array;
  /** Each node's parent, an index into the rig, -1 for a top node. */
  parents: Int16Array;
  /** 10 floats per node: its rest translation, rotation (a quaternion x, y, z, w) and scale. */
  restTRS: Float32Array;
  /** Each node's morph target weights' slots in `restWeights` (and a pose's weights): node `i`'s
   * are `morphOffsets[i]` to `morphOffsets[i + 1]` (none for a node without morph targets). */
  morphOffsets: Uint16Array;
  /** The morph target weights at rest: the node's `weights`, else its mesh's, else 0. */
  restWeights: Float32Array;
};

/**
 * One of a file's skins.
 * @internal
 */
export type TransferableSkin = {
  /** Its name in the file, `skin_<index>` without one. */
  name: string;
  /** Its joints in the skin's order (what a geometry's `skinIndex` names), as indices into the
   * rig. */
  joints: Int16Array;
  /** 16 floats per joint (column-major): the joint's world matrix at bind time, inverted. A
   * quantized mesh's dequantization is in them (the asset pipeline's `quantize()` puts it there),
   * so its quantized positions skin right as they are. */
  inverseBindMatrices: Float32Array;
  /** The extracted primitives it skins: indices into the extraction's `primitives` (and the
   * assets worker's response's, which keeps their order). Empty for a skin no mesh uses (a clip
   * GLB's: its skeleton). */
  primitives: number[];
};

/**
 * A file's clip: its name and its tracks in one buffer (`ClipFormat.ts`), their targets indices
 * into the rig.
 * @internal
 */
export type TransferableClip = {
  /** Its name in the file, `animation_<index>` without one. */
  name: string;
  buffer: ArrayBuffer;
};

/**
 * {@link extractGLTFAnimationAsync}'s result: a file's rig, skins and clips. Each typed array has
 * a buffer of its own, so the worker transfers them all ({@link addAnimationToTransfer}).
 * @internal
 */
export type TransferableAnimation = {
  rig: TransferableRig;
  skins: TransferableSkin[];
  clips: TransferableClip[];
  /** Each extracted primitive's node, as a rig index (-1 when its node isn't in the rig): the
   * node a morph weights track names. */
  primitiveNodes: Int16Array;
  /** Each extracted primitive's anchor, as a rig index: its node or its nearest ancestor in the
   * rig (a quantization pivot passes to its source node), -1 for none. A plain mesh follows its
   * anchor (a prop's animated node, a joint holding a rigid mesh). */
  primitiveAnchors: Int16Array;
  /** Each extracted primitive's mesh level: 0 for a base mesh's or one without levels, `n` for
   * a primitive of a skinned mesh named `<base>__lod<n>` paired with its base (a skinned mesh of
   * the same name and joints), -1 for a level refused (warned; never spawned). Absent: no levels
   * (a hand-made extraction). */
  primitiveLevels?: Int8Array;
  /** Each extracted primitive's level group, -1 for none: a base mesh and its levels share one
   * (0, 1, …, in the order the levels are found). Absent with `primitiveLevels`. */
  primitiveLevelGroups?: Int16Array;
  /** What the extraction left out, and why, for the import to log. */
  warnings: string[];
};

const PATHS: Record<string, ClipTrackPath> = {
  translation: CLIP_TRACK_PATH.TRANSLATION,
  rotation: CLIP_TRACK_PATH.ROTATION,
  scale: CLIP_TRACK_PATH.SCALE,
  weights: CLIP_TRACK_PATH.WEIGHTS,
};

const TRS_FLOATS = 10;
const MATRIX_FLOATS = 16;
const IDENTITY_TRS = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1];
const IDENTITY_MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** An accessor's values as floats: a plain float array as it is, a normalized or interleaved one
 * read component by component (getX… denormalize, as glTF says: an int16 by max(x / 32767, -1)) */
const readFloats = (accessor: Accessor): Float32Array => {
  const isInterleaved = Boolean(
    (accessor as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute
  );
  if (!isInterleaved && !accessor.normalized && accessor.array instanceof Float32Array) {
    return accessor.array;
  }
  const { count, itemSize } = accessor;
  const floats = new Float32Array(count * itemSize);
  const getters = [accessor.getX, accessor.getY, accessor.getZ, accessor.getW];
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < itemSize; c++) floats[i * itemSize + c] = getters[c].call(accessor, i);
  }
  return floats;
};

/** A `CUBICSPLINE` sampler's values without its tangents (an in-tangent, a value and an
 * out-tangent per key): the curve through its keys, played as `LINEAR` */
const dropTangents = (values: Float32Array, keyCount: number) => {
  const size = values.length / keyCount / 3;
  const kept = new Float32Array(keyCount * size);
  for (let k = 0; k < keyCount; k++) {
    kept.set(values.subarray((k * 3 + 1) * size, (k * 3 + 2) * size), k * size);
  }
  return kept;
};

/** Each node's parent by the file's `children`, from its index */
const getFileParents = (json: GLTFJson) => {
  const parents = new Map<number, number>();
  json.nodes?.forEach((node, index) => {
    for (const child of node.children ?? []) parents.set(child, index);
  });
  return parents;
};

/** The parsed objects of the file's nodes, by index (a multi-primitive mesh's node is its Group) */
const getNodeObjects = (associations: Map<THREE.Object3D, Association>) => {
  const objects = new Map<number, THREE.Object3D>();
  // Not every entry has a value (GLTFLoader sets some to undefined)
  for (const [object, association] of associations) {
    const node = association?.nodes;
    if (node !== undefined && (object as THREE.Object3D).isObject3D) objects.set(node, object);
  }
  return objects;
};

/** A node's mesh's morph targets (its primitives share them, glTF's rule), 0 without a mesh */
const getMorphTargetCount = (json: GLTFJson, node: number) => {
  const mesh = json.nodes?.[node]?.mesh;
  return mesh === undefined ? 0 : json.meshes?.[mesh]?.primitives[0]?.targets?.length ?? 0;
};

/** The rig: the members, then their ancestors below the import root, in a depth-first walk from
 * the top ones in file order */
const buildRig = (
  json: GLTFJson,
  members: Set<number>,
  fileParents: Map<number, number>,
  nodeObjects: Map<number, THREE.Object3D>,
  importRootNode: number | undefined
) => {
  for (const member of [...members]) {
    for (
      let parent = fileParents.get(member);
      parent !== undefined && parent !== importRootNode && !members.has(parent);
      parent = fileParents.get(parent)
    ) {
      members.add(parent);
    }
  }
  const order: number[] = [];
  const visit = (node: number) => {
    order.push(node);
    for (const child of json.nodes?.[node]?.children ?? []) if (members.has(child)) visit(child);
  };
  for (const node of [...members].sort((a, b) => a - b)) {
    const parent = fileParents.get(node);
    if (parent === undefined || !members.has(parent)) visit(node);
  }

  const rigIndex = new Map(order.map((node, i) => [node, i]));
  const restTRS = new Float32Array(order.length * TRS_FLOATS);
  order.forEach((node, i) => {
    const object = nodeObjects.get(node);
    if (node === importRootNode || !object) {
      restTRS.set(IDENTITY_TRS, i * TRS_FLOATS);
      return;
    }
    object.position.toArray(restTRS, i * TRS_FLOATS);
    object.quaternion.toArray(restTRS, i * TRS_FLOATS + 3);
    object.scale.toArray(restTRS, i * TRS_FLOATS + 7);
  });
  const morphOffsets = new Uint16Array(order.length + 1);
  const weights: number[] = [];
  order.forEach((node, i) => {
    const count = getMorphTargetCount(json, node);
    const own =
      json.nodes?.[node]?.weights ?? json.meshes?.[json.nodes?.[node]?.mesh ?? -1]?.weights;
    for (let w = 0; w < count; w++) weights.push(own?.[w] ?? 0);
    morphOffsets[i + 1] = weights.length;
  });
  const rig: TransferableRig = {
    names: order.map((node) => json.nodes?.[node]?.name || `node_${node}`),
    nodeIndices: Int32Array.from(order),
    parents: Int16Array.from(order, (node) => rigIndex.get(fileParents.get(node) ?? -1) ?? -1),
    restTRS,
    morphOffsets,
    restWeights: Float32Array.from(weights),
  };
  return { rig, rigIndex };
};

/** The file's node of a primitive the kernel extracted */
const getPrimitiveNode = (object: THREE.Mesh, associations: Map<THREE.Object3D, Association>) => {
  // A multi-primitive mesh's node is its Group, the primitive a child Mesh
  const node = associations.get(object)?.nodes !== undefined ? object : object.parent;
  return node ? associations.get(node)?.nodes : undefined;
};

/** A primitive's nearest object at or above it that is a rig node, as a rig index (-1 for none):
 * the parsed objects' parents, so a pivot (the asset pipeline's child holding a quantized mesh)
 * passes to its source node */
const getPrimitiveAnchor = (
  object: THREE.Object3D,
  associations: Map<THREE.Object3D, Association>,
  rigIndex: Map<number, number>
) => {
  for (let at: THREE.Object3D | null = object; at; at = at.parent) {
    const node = associations.get(at)?.nodes;
    const index = node === undefined ? undefined : rigIndex.get(node);
    if (index !== undefined) return index;
  }
  return -1;
};

/** The file's skin of a primitive the kernel extracted, if it's skinned */
const getPrimitiveSkin = (
  object: THREE.Mesh,
  json: GLTFJson,
  associations: Map<THREE.Object3D, Association>
) => {
  if (!(object as THREE.SkinnedMesh).isSkinnedMesh) return undefined;
  const nodeIndex = getPrimitiveNode(object, associations);
  return nodeIndex !== undefined ? json.nodes?.[nodeIndex]?.skin : undefined;
};

/** A skinned mesh's distant level: `<base>__lod<n>` (the LOD chains' naming, `LodChainOptions.ts`) */
const LEVEL_NAME = /^(.+)__lod(\d+)$/;
const MAX_MESH_LEVEL = 127;

// p388 Phase 5 section 4
/** Each primitive's mesh level and level group (see `TransferableAnimation.primitiveLevels`): a
 * skinned mesh named `<base>__lod<n>` (its mesh's name, else its node's) is level `n` of the
 * skinned mesh named `<base>`, refused (-1, warned) without one, at a level outside 1-127, or
 * on joints other than its base's (another count or order). Its skin may be another one: the
 * asset pipeline's quantization gives each mesh its own inverse binds. */
const pairMeshLevels = (
  json: GLTFJson,
  primitives: readonly { object: THREE.Mesh }[],
  associations: Map<THREE.Object3D, Association>,
  skins: readonly TransferableSkin[],
  warnings: Set<string>
) => {
  const levels = new Int8Array(primitives.length);
  const groups = new Int16Array(primitives.length).fill(-1);
  const nodes = primitives.map(({ object }) => getPrimitiveNode(object, associations));
  const skinOf = primitives.map(({ object }) => getPrimitiveSkin(object, json, associations));
  const nameOf = (node: number | undefined) => {
    const fileNode = node === undefined ? undefined : json.nodes?.[node];
    const mesh = fileNode?.mesh === undefined ? undefined : json.meshes?.[fileNode.mesh];
    return mesh?.name || fileNode?.name || '';
  };
  // The skinned bases by name (the first node of a name)
  const bases = new Map<string, { node: number; skin: number }>();
  primitives.forEach((_, p) => {
    const name = nameOf(nodes[p]);
    if (skinOf[p] === undefined || !name || LEVEL_NAME.test(name) || bases.has(name)) return;
    bases.set(name, { node: nodes[p]!, skin: skinOf[p]! });
  });
  const groupOfBase = new Map<number, number>();
  primitives.forEach((_, p) => {
    const name = nameOf(nodes[p]);
    const match = skinOf[p] === undefined ? null : LEVEL_NAME.exec(name);
    if (!match) return;
    const level = Number(match[2]);
    const base = bases.get(match[1]);
    let refusal = '';
    if (level < 1 || level > MAX_MESH_LEVEL) refusal = `its level isn't 1-${MAX_MESH_LEVEL}`;
    else if (!base) refusal = `no skinned mesh "${match[1]}" is its base`;
    else {
      const joints = skins[skinOf[p]!].joints;
      const baseJoints = skins[base.skin].joints;
      if (joints.length !== baseJoints.length) {
        refusal = `its skin has ${joints.length} joints, its base's ${baseJoints.length}`;
      } else if (joints.some((joint, j) => joint !== baseJoints[j])) {
        refusal = "its skin's joints aren't its base's, in its base's order";
      }
    }
    if (refusal) {
      levels[p] = -1;
      warnings.add(`The skinned mesh "${name}" is a distant level, but ${refusal}: left out.`);
      return;
    }
    let group = groupOfBase.get(base!.node);
    if (group === undefined) groupOfBase.set(base!.node, (group = groupOfBase.size));
    levels[p] = level;
    groups[p] = group;
  });
  primitives.forEach((_, p) => {
    const group = levels[p] === 0 ? groupOfBase.get(nodes[p] ?? -1) : undefined;
    if (group !== undefined) groups[p] = group;
  });
  return { levels, groups };
};

// p382 E1
/**
 * Reads a parsed glTF's skins and clips into transferable data: the rig (every joint, animated
 * node and node with morph targets, with its ancestors below the import root, and the morph
 * target weights at rest), each skin's joints and inverse bind matrices with the extracted
 * primitives it skins, each clip's tracks in one buffer (`ClipFormat.ts`), and each primitive's
 * rig node and anchor, and each skinned `<mesh>__lod<n>` paired with its base as its distant
 * level (`primitiveLevels`). Everything is named by file index through `parser.associations` (GLTFLoader
 * renames nodes to keep names unique), and the names kept are the file's. A track's normalized
 * values (the asset pipeline's meshopt filters) are read as floats; a `CUBICSPLINE` one plays its
 * keys as `LINEAR` (warned: the asset pipeline's `cubicToLinear` bakes the curve). Left out, with
 * a warning: the import root's own tracks (the root is the spawn's), tracks of an unknown path
 * (`KHR_animation_pointer`'s) and tracks whose values don't fit their keys. Null for a file
 * without skins and animations.
 * @internal
 * @param gltf the parse
 * @param extracted the kernel's extraction of the same parse (`extractPrimitives`): its import
 *   root and its primitives' parsed meshes
 */
export const extractGLTFAnimationAsync = async (
  gltf: GLTF,
  extracted: { root: THREE.Object3D; primitives: readonly { object: THREE.Mesh }[] }
): Promise<TransferableAnimation | null> => {
  const json = gltf.parser.json as GLTFJson;
  if (!json.skins?.length && !json.animations?.length) return null;
  const associations = gltf.parser.associations as Map<THREE.Object3D, Association>;
  const nodeObjects = getNodeObjects(associations);
  const fileParents = getFileParents(json);
  const importRootNode = associations.get(extracted.root)?.nodes;
  const warnings = new Set<string>();

  const members = new Set<number>();
  for (const skin of json.skins ?? []) for (const joint of skin.joints) members.add(joint);
  // A node with morph targets, so a clip (another file's too) can weigh them
  json.nodes?.forEach((_, node) => {
    if (node !== importRootNode && nodeObjects.has(node) && getMorphTargetCount(json, node)) {
      members.add(node);
    }
  });
  const isTrackKept = (animation: number, node: number | undefined, path: string) => {
    const name = json.animations?.[animation]?.name || `animation_${animation}`;
    if (node === undefined || !nodeObjects.has(node)) return false;
    if (PATHS[path] === undefined) {
      warnings.add(`Clip "${name}": a track of path "${path}" isn't played (left out).`);
      return false;
    }
    if (node === importRootNode) {
      warnings.add(
        `Clip "${name}": the import root "${json.nodes?.[node]?.name ?? node}" is animated, and it's the spawn's root: its tracks are left out.`
      );
      return false;
    }
    return true;
  };
  json.animations?.forEach(({ channels }, a) => {
    for (const { target } of channels) {
      if (isTrackKept(a, target.node, target.path)) members.add(target.node!);
    }
  });
  const { rig, rigIndex } = buildRig(json, members, fileParents, nodeObjects, importRootNode);

  const skins: TransferableSkin[] = [];
  for (const [s, skin] of (json.skins ?? []).entries()) {
    const inverseBindMatrices = new Float32Array(skin.joints.length * MATRIX_FLOATS);
    if (skin.inverseBindMatrices !== undefined) {
      const accessor = (await gltf.parser.getDependency(
        'accessor',
        skin.inverseBindMatrices
      )) as Accessor;
      inverseBindMatrices.set(readFloats(accessor).subarray(0, inverseBindMatrices.length));
    } else {
      for (let j = 0; j < skin.joints.length; j++) {
        inverseBindMatrices.set(IDENTITY_MATRIX, j * MATRIX_FLOATS);
      }
    }
    const primitives: number[] = [];
    extracted.primitives.forEach(({ object }, p) => {
      if (getPrimitiveSkin(object, json, associations) === s) primitives.push(p);
    });
    skins.push({
      name: skin.name || `skin_${s}`,
      joints: Int16Array.from(skin.joints, (joint) => rigIndex.get(joint)!),
      inverseBindMatrices,
      primitives,
    });
  }

  const clips: TransferableClip[] = [];
  for (const [a, animation] of (json.animations ?? []).entries()) {
    const name = animation.name || `animation_${a}`;
    const tracks: ClipTrack[] = [];
    for (const { sampler: samplerIndex, target } of animation.channels) {
      if (!isTrackKept(a, target.node, target.path)) continue;
      const sampler = animation.samplers[samplerIndex];
      const [input, output] = (await Promise.all([
        gltf.parser.getDependency('accessor', sampler.input),
        gltf.parser.getDependency('accessor', sampler.output),
      ])) as [Accessor, Accessor];
      const times = readFloats(input);
      let values = readFloats(output);
      let interpolation: ClipInterpolation = CLIP_INTERPOLATION.LINEAR;
      if (sampler.interpolation === 'STEP') interpolation = CLIP_INTERPOLATION.STEP;
      if (sampler.interpolation === 'CUBICSPLINE' && values.length % (times.length * 3) === 0) {
        values = dropTangents(values, times.length);
        warnings.add(
          `Clip "${name}": its CUBICSPLINE tracks play their keys as LINEAR (the asset pipeline's optimize.animation.cubicToLinear bakes the curve).`
        );
      }
      if (!times.length || values.length % times.length) {
        warnings.add(
          `Clip "${name}": a track has ${values.length} values for ${times.length} keys (left out).`
        );
        continue;
      }
      tracks.push({
        target: rigIndex.get(target.node!)!,
        path: PATHS[target.path],
        interpolation,
        times,
        values,
      });
    }
    clips.push({ name, buffer: writeClipBuffer(tracks) });
  }

  const primitiveNodes = Int16Array.from(extracted.primitives, ({ object }) => {
    const node = getPrimitiveNode(object, associations);
    return node === undefined ? -1 : rigIndex.get(node) ?? -1;
  });
  const primitiveAnchors = Int16Array.from(extracted.primitives, ({ object }) =>
    getPrimitiveAnchor(object, associations, rigIndex)
  );
  const meshLevels = pairMeshLevels(json, extracted.primitives, associations, skins, warnings);
  return {
    rig,
    skins,
    clips,
    primitiveNodes,
    primitiveAnchors,
    primitiveLevels: meshLevels.levels,
    primitiveLevelGroups: meshLevels.groups,
    warnings: [...warnings],
  };
};

/**
 * Adds an extraction's buffers to a postMessage transfer list.
 * @internal
 */
export const addAnimationToTransfer = (
  animation: TransferableAnimation,
  transfer: Set<ArrayBuffer>
) => {
  const { rig, skins, clips, primitiveNodes, primitiveAnchors } = animation;
  for (const array of [
    rig.nodeIndices,
    rig.parents,
    rig.restTRS,
    rig.morphOffsets,
    rig.restWeights,
    primitiveNodes,
    primitiveAnchors,
    animation.primitiveLevels,
    animation.primitiveLevelGroups,
  ]) {
    if (array) transfer.add(array.buffer as ArrayBuffer);
  }
  for (const { joints, inverseBindMatrices } of skins) {
    transfer.add(joints.buffer as ArrayBuffer);
    transfer.add(inverseBindMatrices.buffer as ArrayBuffer);
  }
  for (const { buffer } of clips) transfer.add(buffer);
};
