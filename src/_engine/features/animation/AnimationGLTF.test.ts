import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptEncoder, MeshoptDecoder as MeshoptCodecDecoder } from 'meshoptimizer';
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { describe, expect, test, vi } from 'vitest';
import { compressGeometry } from '../../../../devTools/assetPipeline/gltf';
import { addWalk, createRig } from '../../../../devTools/assetPipeline/gltfAnimationTestRig';
import type { ResolvedMeshSettings } from '../../../../devTools/assetPipeline/settings';
import { extractPrimitives } from '../../kernel/assets/import/GLTFExtract';
import { extractGLTFAnimationAsync, type TransferableAnimation } from './AnimationGLTF';
import { readClipBuffer } from './ClipFormat';
import { computeRigWorldMatrices, computeSkinMatrices, skinPositions } from './RigMatrices';

// p382 Phase 1 step 2: the quantization traps. A quantized skinned mesh's dequantization is in its
// skin's inverse bind matrices (gltf-transform's quantize() puts it there; the asset pipeline
// records none on its node), so its positions skin right as they are, quantized.

const MESHOPT: ResolvedMeshSettings = {
  codec: 'meshopt',
  quantize: true,
  simplify: null,
  weightBits: 8,
};
const FLOATS: ResolvedMeshSettings = { ...MESHOPT, quantize: false };

/** The Armature off the origin and turned, so the rig's space (the import root's) isn't the
 * file's; the skinned node offset, which glTF ignores */
const ARMATURE_TRANSLATION: [number, number, number] = [2, 0, -1];
const ARMATURE_ROTATION = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(0, 1, 0),
  Math.PI / 3
);
const BODY_TRANSLATION: [number, number, number] = [5, 5, 5];

/** The test rig's skinned triangle with its inverse bind matrices (the joints' world matrices at
 * rest, inverted: the bind pose is the positions as they are, in the file's space), and the walk */
const createSkinnedRig = () => {
  const rig = createRig({ skin: true });
  const root = rig.doc.getRoot();
  const armature = root.listNodes().find((node) => node.getName() === 'Armature')!;
  armature.setTranslation(ARMATURE_TRANSLATION).setRotation(ARMATURE_ROTATION.toArray() as never);
  const body = root.listNodes().find((node) => node.getName() === 'body')!;
  body.setTranslation(BODY_TRANSLATION);
  const skin = root.listSkins()[0];
  const inverseBindMatrices = skin
    .listJoints()
    .flatMap((joint) => new THREE.Matrix4().fromArray(joint.getWorldMatrix()).invert().toArray());
  skin.setInverseBindMatrices(
    rig.doc
      .createAccessor()
      .setType('MAT4')
      .setArray(new Float32Array(inverseBindMatrices))
      .setBuffer(rig.buffer)
  );
  addWalk(rig);
  return rig;
};

/** The source's positions, in the file's space (the bind pose) */
const SOURCE_POSITIONS = [0, 0, 0, 1, 1, 0, 0, 1.2, 0];

const createIO = async () => {
  await Promise.all([MeshoptEncoder.ready, MeshoptCodecDecoder.ready]);
  return new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.SILENT))
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.encoder': MeshoptEncoder,
      'meshopt.decoder': MeshoptCodecDecoder,
    });
};

/** The rig encoded by the asset pipeline's geometry step, parsed and extracted as an import does */
const encodeAndExtractAsync = async (mesh: ResolvedMeshSettings) => {
  const { doc } = createSkinnedRig();
  const warn = vi.fn();
  await compressGeometry(doc, mesh, warn);
  expect(warn).not.toHaveBeenCalled();
  const glb = await (await createIO()).writeBinary(doc);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(glb.slice().buffer, '');
  const extracted = extractPrimitives(gltf, { importId: 'rig' });
  if (extracted.error !== undefined) throw new Error(extracted.error);
  const animation = (await extractGLTFAnimationAsync(gltf, extracted))!;
  return { gltf, extracted, animation };
};

/** An attribute's values as floats (a quantized one denormalized) */
const readAttribute = (attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
  const floats = new Float32Array(attribute.count * attribute.itemSize);
  const getters = [attribute.getX, attribute.getY, attribute.getZ, attribute.getW];
  for (let i = 0; i < attribute.count; i++) {
    for (let c = 0; c < attribute.itemSize; c++) {
      floats[i * attribute.itemSize + c] = getters[c].call(attribute, i);
    }
  }
  return floats;
};

/** The rig's rest pose, or the walk's key `key` on every track it has */
const getPose = (animation: TransferableAnimation, key?: number) => {
  const local = animation.rig.restTRS.slice();
  if (key === undefined) return local;
  const walk = animation.clips.find((clip) => clip.name === 'Walk_Loop')!;
  for (const { target, path, values, times } of readClipBuffer(walk.buffer).tracks) {
    const size = values.length / times.length;
    const offset = [0, 3, 7][path];
    local.set(values.subarray(key * size, (key + 1) * size), target * 10 + offset);
  }
  return local;
};

/** The skinned triangle in a pose, by the rig's matrices (in the rig's space) */
const skinWithRig = (
  { extracted, animation }: Awaited<ReturnType<typeof encodeAndExtractAsync>>,
  local: Float32Array
) => {
  const { rig, skins } = animation;
  const world = new Float32Array(rig.parents.length * 16);
  computeRigWorldMatrices(rig.parents, local, world);
  const skinMatrices = new Float32Array(skins[0].joints.length * 16);
  computeSkinMatrices(world, skins[0].joints, skins[0].inverseBindMatrices, skinMatrices);
  const { geometry } = extracted.primitives[skins[0].primitives[0]];
  const positions = readAttribute(geometry.getAttribute('position'));
  const out = new Float32Array(positions.length);
  skinPositions(
    positions,
    readAttribute(geometry.getAttribute('skinIndex')),
    readAttribute(geometry.getAttribute('skinWeight')),
    skinMatrices,
    out
  );
  return out;
};

/** The same pose by three's own skinning of the parsed SkinnedMesh (what it would draw), moved
 * into the rig's space */
const skinWithThree = (
  { gltf, extracted, animation }: Awaited<ReturnType<typeof encodeAndExtractAsync>>,
  local: Float32Array
) => {
  const associations = gltf.parser.associations as Map<
    THREE.Object3D,
    { nodes?: number } | undefined
  >;
  const byNode = new Map(
    [...associations].map(([object, association]) => [association?.nodes, object])
  );
  animation.rig.nodeIndices.forEach((fileIndex, i) => {
    const bone = byNode.get(fileIndex)!;
    bone.position.fromArray(local, i * 10);
    bone.quaternion.fromArray(local, i * 10 + 3);
    bone.scale.fromArray(local, i * 10 + 7);
  });
  gltf.scene.updateMatrixWorld(true);
  const mesh = extracted.primitives[animation.skins[0].primitives[0]].object as THREE.SkinnedMesh;
  const rootInverse = extracted.root.matrixWorld.clone().invert();
  const vertex = new THREE.Vector3();
  const out = new Float32Array(mesh.geometry.getAttribute('position').count * 3);
  for (let i = 0; i < out.length / 3; i++) {
    mesh
      .getVertexPosition(i, vertex)
      .applyMatrix4(mesh.matrixWorld)
      .applyMatrix4(rootInverse)
      .toArray(out, i * 3);
  }
  return out;
};

const maxDistance = (a: Float32Array, b: ArrayLike<number>) => {
  let max = 0;
  for (let i = 0; i < a.length; i += 3) {
    max = Math.max(max, Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2]));
  }
  return max;
};

describe('the quantization traps (a skinned mesh quantized by the asset pipeline)', () => {
  test("the quantized encode's dequantization is in the inverse bind matrices, not the positions", async () => {
    const quantized = await encodeAndExtractAsync(MESHOPT);
    const floats = await encodeAndExtractAsync(FLOATS);
    const position = (encoded: typeof quantized) =>
      encoded.extracted.primitives[0].geometry.getAttribute('position');
    expect(position(quantized).normalized).toBe(true);
    expect(position(quantized).array).not.toBeInstanceOf(Float32Array);
    expect(position(floats).array).toBeInstanceOf(Float32Array);
    expect(quantized.animation.skins[0].inverseBindMatrices).not.toEqual(
      floats.animation.skins[0].inverseBindMatrices
    );
  });

  test('both skin the bind pose to the source positions, in the import root space', async () => {
    // The source's positions are in the file's space: the Armature (the import root) taken out
    const rootInverse = new THREE.Matrix4()
      .compose(
        new THREE.Vector3(...ARMATURE_TRANSLATION),
        ARMATURE_ROTATION,
        new THREE.Vector3(1, 1, 1)
      )
      .invert();
    const expected = new Float32Array(SOURCE_POSITIONS);
    for (let i = 0; i < expected.length; i += 3) {
      new THREE.Vector3().fromArray(expected, i).applyMatrix4(rootInverse).toArray(expected, i);
    }
    for (const mesh of [MESHOPT, FLOATS]) {
      const encoded = await encodeAndExtractAsync(mesh);
      // meshopt keeps the vertex order of a triangle this small; quantized, 0.03 mm (2026-12-08)
      expect(maxDistance(skinWithRig(encoded, getPose(encoded.animation)), expected)).toBeLessThan(
        mesh.quantize ? 1e-4 : 1e-6
      );
    }
  });

  test("a pose from the clip skins as three's SkinnedMesh does, quantized or not, the two alike", async () => {
    const quantized = await encodeAndExtractAsync(MESHOPT);
    const floats = await encodeAndExtractAsync(FLOATS);
    const poses: Float32Array[] = [];
    for (const encoded of [quantized, floats]) {
      for (const key of [undefined, 7, 22]) {
        const local = getPose(encoded.animation, key);
        const ours = skinWithRig(encoded, local);
        expect(maxDistance(ours, skinWithThree(encoded, local))).toBeLessThan(1e-5);
        if (key === 22) poses.push(ours);
      }
    }
    // 8-bit weights (0.75 as 191/255), 16-bit rotations and 12-bit translations against floats:
    // 0.56 mm (2026-12-08)
    expect(maxDistance(poses[0], poses[1])).toBeLessThan(1e-3);
  });
});
