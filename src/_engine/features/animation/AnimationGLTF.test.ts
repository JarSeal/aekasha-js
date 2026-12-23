import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptEncoder, MeshoptDecoder as MeshoptCodecDecoder } from 'meshoptimizer';
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { describe, expect, test, vi } from 'vitest';
import {
  AssetsProtocolType,
  type AssetsDownProtocol,
  type AssetsLoadGLTFRequest,
} from '../../kernel/assets/AssetsAPITypes';
import { assetsSwitchGLTF } from '../../kernel/assets/worker/AssetsSwitchGLTF';
import { compressGeometry } from '../../../../devTools/assetPipeline/gltf';
import {
  SPINE_REST,
  addWalk,
  createRig,
} from '../../../../devTools/assetPipeline/gltfAnimationTestRig';
import type { ResolvedMeshSettings } from '../../../../devTools/assetPipeline/settings';
import { extractPrimitives } from '../../kernel/assets/import/GLTFExtract';
import {
  addAnimationToTransfer,
  extractGLTFAnimationAsync,
  type TransferableAnimation,
} from './AnimationGLTF';
import { CLIP_INTERPOLATION, CLIP_TRACK_PATH, readClipBuffer } from './ClipFormat';
import { computeRigWorldMatrices, computeSkinMatrices, skinPositions } from './RigMatrices';

// The worker's job fetches the file: here it gets the test's GLB
const files = vi.hoisted(() => new Map<string, Uint8Array>());
vi.mock(import('../../kernel/assets/worker/AssetsFetch'), () => ({
  fetchAsset: async (url: string) => new Response(files.get(url)!.slice()),
}));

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
 * rest, inverted: the bind pose is the positions as they are, in the file's space), and the walk.
 * `offsets` moves the Armature and the skinned node. */
const createSkinnedRig = ({ offsets = true } = {}) => {
  const rig = createRig({ skin: true });
  const root = rig.doc.getRoot();
  if (offsets) {
    const armature = root.listNodes().find((node) => node.getName() === 'Armature')!;
    armature.setTranslation(ARMATURE_TRANSLATION).setRotation(ARMATURE_ROTATION.toArray() as never);
    const body = root.listNodes().find((node) => node.getName() === 'body')!;
    body.setTranslation(BODY_TRANSLATION);
  }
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
  {
    extracted,
    animation,
  }: Pick<Awaited<ReturnType<typeof encodeAndExtractAsync>>, 'extracted' | 'animation'>,
  local: Float32Array,
  skin = 0
) => {
  const { rig, skins } = animation;
  const world = new Float32Array(rig.parents.length * 16);
  computeRigWorldMatrices(rig.parents, local, world);
  const skinMatrices = new Float32Array(skins[skin].joints.length * 16);
  computeSkinMatrices(world, skins[skin].joints, skins[skin].inverseBindMatrices, skinMatrices);
  const { geometry } = extracted.primitives[skins[skin].primitives[0]];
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
  local: Float32Array,
  skin = 0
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
  const mesh = extracted.primitives[animation.skins[skin].primitives[0]]
    .object as THREE.SkinnedMesh;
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

// p382 Phase 1 step 3: the transfer of a generated rig round-trips. Written as floats (no
// meshopt), so every value comes back exactly.

const PATH_NAMES = ['translation', 'rotation', 'scale', 'weights'];

/** The skinned rig with every kind of track: the walk (`LINEAR`, every channel keyed, the times
 * shared), a `STEP` clip, the triangle's morph target weights, a `CUBICSPLINE` track, and a clip
 * moving the import root (the Armature) beside the hips */
const createRoundTripRig = () => {
  const rig = createSkinnedRig({ offsets: false });
  const { doc, buffer } = rig;
  const accessor = (type: 'SCALAR' | 'VEC3', values: number[]) =>
    doc.createAccessor().setType(type).setArray(new Float32Array(values)).setBuffer(buffer);
  const nodes = doc.getRoot().listNodes();
  const byName = (name: string) => nodes.find((node) => node.getName() === name)!;

  const step = rig.addClip('Blink_Step', 4, [
    { node: 'spine', path: 'rotation', value: (t) => [Math.sin(t), 0, 0, Math.cos(t)] },
    { node: 'root', path: 'translation', value: (t) => [0, t, 0] },
  ]);
  for (const sampler of step.listSamplers()) sampler.setInterpolation('STEP');

  const body = byName('body');
  body
    .getMesh()!
    .setWeights([0])
    .listPrimitives()[0]
    .addTarget(
      doc
        .createPrimitiveTarget()
        .setAttribute('POSITION', accessor('VEC3', [0, 0, 0.1, 0, 0, 0.1, 0, 0, 0.1]))
    );
  const addClip = (
    name: string,
    channels: {
      node: string;
      path: 'translation' | 'scale' | 'weights';
      times: number[];
      values: number[];
    }[],
    interpolation: 'LINEAR' | 'CUBICSPLINE' = 'LINEAR'
  ) => {
    const animation = doc.createAnimation(name);
    for (const channel of channels) {
      const sampler = doc
        .createAnimationSampler()
        .setInput(accessor('SCALAR', channel.times))
        .setOutput(accessor(channel.path === 'weights' ? 'SCALAR' : 'VEC3', channel.values))
        .setInterpolation(interpolation);
      animation
        .addSampler(sampler)
        .addChannel(
          doc
            .createAnimationChannel()
            .setTargetNode(byName(channel.node))
            .setTargetPath(channel.path)
            .setSampler(sampler)
        );
    }
  };
  addClip('Pulse', [{ node: 'body', path: 'weights', times: [0, 0.5, 1], values: [0, 1, 0] }]);
  // An in-tangent, the value and an out-tangent per key
  addClip(
    'Sway_Cubic',
    [
      {
        node: 'hips',
        path: 'translation',
        times: [0, 1],
        values: [0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 0.2, 1, 0, 0, 0, 0],
      },
    ],
    'CUBICSPLINE'
  );
  addClip('Drift', [
    { node: 'Armature', path: 'translation', times: [0, 2], values: [0, 0, 0, 0, 0, 3] },
    { node: 'hips', path: 'scale', times: [0, 2], values: [1, 1, 1, 1, 1.2, 1] },
  ]);
  return rig;
};

/** Each clip's channels as the source has them: target name, path, times and values */
const readSourceClips = (rig: ReturnType<typeof createRoundTripRig>) =>
  rig.doc
    .getRoot()
    .listAnimations()
    .map((animation) => ({
      name: animation.getName(),
      channels: animation.listChannels().map((channel) => ({
        node: channel.getTargetNode()!.getName(),
        path: channel.getTargetPath()!,
        interpolation: channel.getSampler()!.getInterpolation(),
        times: channel.getSampler()!.getInput()!.getArray() as Float32Array,
        values: channel.getSampler()!.getOutput()!.getArray() as Float32Array,
      })),
    }));

const writeFloatsAsync = async (rig: ReturnType<typeof createRoundTripRig>) =>
  (await createIO()).writeBinary(rig.doc);

const URL = 'https://test/rig.glb';

/** The worker's job on the file: its message and transfer list */
const runWorkerJobAsync = async (glb: Uint8Array, request: Partial<AssetsLoadGLTFRequest> = {}) => {
  files.set(URL, glb);
  let message: AssetsDownProtocol | undefined;
  let transfer: Transferable[] = [];
  await assetsSwitchGLTF(
    {
      type: AssetsProtocolType.LOAD_GLTF,
      requestId: 1,
      url: URL,
      importId: 'rig',
      importTextures: false,
      draco: { decoderPath: '/draco/', decoderType: 'wasm' },
      ktx2: null,
      readLodChains: false,
      readAnimation: true,
      ...request,
    },
    (sent, sentTransfer) => {
      message = sent;
      transfer = sentTransfer ?? [];
    }
  );
  return {
    sent: message as Extract<AssetsDownProtocol, { type: AssetsProtocolType.LOAD_GLTF }>,
    transfer,
  };
};

const extractOnMainThreadAsync = async (glb: Uint8Array) => {
  const gltf = await new GLTFLoader().parseAsync(glb.slice().buffer, '');
  const extracted = extractPrimitives(gltf, { importId: 'rig' });
  if (extracted.error !== undefined) throw new Error(extracted.error);
  return (await extractGLTFAnimationAsync(gltf, extracted))!;
};

describe('the transfer of a generated rig (the assets worker to the main thread)', () => {
  test("round-trips: the worker's extraction, transferred, is the main thread's", async () => {
    const glb = await writeFloatsAsync(createRoundTripRig());
    const mainThread = await extractOnMainThreadAsync(glb);
    const { sent, transfer } = await runWorkerJobAsync(glb);
    const animation = sent.animation!;
    const expectedTransfer = new Set<ArrayBuffer>();
    addAnimationToTransfer(animation, expectedTransfer);
    // The rig's five arrays, the skin's two, the primitives' nodes, anchors, levels and level
    // groups and the five clips: each its own buffer
    expect(expectedTransfer.size).toBe(16);
    for (const buffer of expectedTransfer) expect(transfer).toContain(buffer);

    const received = structuredClone(sent, { transfer });
    expect(animation.clips[0].buffer.byteLength).toBe(0);
    expect(received.animation).toEqual(mainThread);
    expect(received.primitives.map(({ info }) => info.nodeName)).toEqual(['body']);
  });

  test('the rig: the joints and the animated nodes, parents first, in the import root space', async () => {
    const animation = await extractOnMainThreadAsync(await writeFloatsAsync(createRoundTripRig()));
    const { rig, skins } = animation;
    // The Armature is the import root (the file's only top node): out of the rig
    const parentOf = Object.fromEntries(
      rig.names.map((name, i) => [name, rig.names[rig.parents[i]] ?? null])
    );
    expect(parentOf).toEqual({ root: null, hips: 'root', spine: 'hips', body: null });
    rig.parents.forEach((parent, i) => expect(parent).toBeLessThan(i));
    const rest = (name: string) => {
      const i = rig.names.indexOf(name);
      return Array.from(rig.restTRS.subarray(i * 10, i * 10 + 10));
    };
    expect(rest('hips')).toEqual([0, 1, 0, 0, 0, 0, 1, 1, 1, 1]);
    expect(rest('spine').slice(0, 3)).toEqual(Array.from(new Float32Array(SPINE_REST)));

    // The body's one morph target, at its mesh's weight (0); no other node has any
    const body = rig.names.indexOf('body');
    expect(Array.from(rig.morphOffsets)).toEqual(
      rig.names.map((_, i) => (i > body ? 1 : 0)).concat(1)
    );
    expect(Array.from(rig.restWeights)).toEqual([0]);

    expect(skins).toHaveLength(1);
    expect(skins[0].name).toBe('rig');
    expect(Array.from(skins[0].joints, (j) => rig.names[j])).toEqual(['root', 'hips', 'spine']);
    expect(skins[0].primitives).toEqual([0]);
    expect(Array.from(animation.primitiveNodes)).toEqual([body]);
    // The skinned body's node is in the rig (its morph target): its own anchor
    expect(Array.from(animation.primitiveAnchors)).toEqual([body]);
    // The source's inverse bind matrices: the joints' world matrices at rest, inverted
    const hipsInverseBind = new THREE.Matrix4().makeTranslation(0, -1, 0).elements;
    expect(Array.from(skins[0].inverseBindMatrices.subarray(16, 32))).toEqual(hipsInverseBind);
  });

  test("every kept track comes back as the source's: target, path, interpolation, times, values", async () => {
    const source = createRoundTripRig();
    const sourceClips = readSourceClips(source);
    const { rig, clips, warnings } = await extractOnMainThreadAsync(await writeFloatsAsync(source));
    expect(clips.map((clip) => clip.name)).toEqual([
      'Walk_Loop',
      'Blink_Step',
      'Pulse',
      'Sway_Cubic',
      'Drift',
    ]);

    for (const [c, clip] of clips.entries()) {
      const { tracks } = readClipBuffer(clip.buffer);
      const kept = sourceClips[c].channels.filter((channel) => channel.node !== 'Armature');
      expect(tracks.map((t) => `${rig.names[t.target]}.${PATH_NAMES[t.path]}`)).toEqual(
        kept.map((channel) => `${channel.node}.${channel.path}`)
      );
      tracks.forEach((track, t) => {
        const channel = kept[t];
        expect(track.interpolation).toBe(
          channel.interpolation === 'STEP' ? CLIP_INTERPOLATION.STEP : CLIP_INTERPOLATION.LINEAR
        );
        expect(track.times).toEqual(channel.times);
        // A cubic track keeps its values, not its tangents
        expect(track.values).toEqual(
          channel.interpolation === 'CUBICSPLINE'
            ? new Float32Array([0, 1, 0, 0.2, 1, 0])
            : channel.values
        );
      });
    }

    const pulse = readClipBuffer(clips[2].buffer).tracks[0];
    expect(pulse.path).toBe(CLIP_TRACK_PATH.WEIGHTS);
    expect(rig.names[pulse.target]).toBe('body');
    const walk = readClipBuffer(clips[0].buffer);
    expect(walk.duration).toBeCloseTo(1, 6);
    // Every walk track shares its times: stored once
    expect(new Set(walk.tracks.map((track) => track.times.byteOffset)).size).toBe(1);

    expect(warnings).toEqual([
      // Found while the rig's nodes are gathered, before the clips are read
      expect.stringContaining('"Drift": the import root "Armature" is animated'),
      expect.stringContaining('"Sway_Cubic": its CUBICSPLINE tracks play their keys as LINEAR'),
    ]);
  });

  test('the worker sends nothing without readAnimation, or for a file without skins and clips', async () => {
    const glb = await writeFloatsAsync(createRoundTripRig());
    expect((await runWorkerJobAsync(glb, { readAnimation: false })).sent.animation).toBeUndefined();

    const plain = createRig({ skin: true });
    plain.doc.getRoot().listSkins()[0].dispose();
    const { sent } = await runWorkerJobAsync(await (await createIO()).writeBinary(plain.doc));
    expect(sent.error).toBeUndefined();
    expect(sent.animation).toBeUndefined();
  });
});

// p382 Phase 4: a prop's pieces. The walk animates root, hips and spine; `spine` holds a mesh (the
// pipeline moves an animated node's quantized mesh into a pivot), `prop` is a mesh under the hips
// that no clip moves (quantized in its own TRS), `ground` a mesh beside the Armature.
const PROP_OFFSET: [number, number, number] = [0.5, 0, 0.25];

const createPropRig = () => {
  const rig = createRig();
  const { doc, buffer, nodes } = rig;
  const triangle = (name: string) =>
    doc.createMesh(name).addPrimitive(
      doc.createPrimitive().setAttribute(
        'POSITION',
        doc
          .createAccessor()
          .setType('VEC3')
          .setArray(new Float32Array([0, 0, 0, 0.4, 0, 0, 0, 0.3, 0.1]))
          .setBuffer(buffer)
      )
    );
  nodes.spine.setMesh(triangle('spine'));
  nodes.hips.addChild(doc.createNode('prop').setTranslation(PROP_OFFSET).setMesh(triangle('prop')));
  doc
    .getRoot()
    .listScenes()[0]
    .addChild(doc.createNode('ground').setTranslation([3, 0, 0]).setMesh(triangle('ground')));
  addWalk(rig);
  return rig;
};

describe("a prop's pieces: each primitive's anchor in the rig", () => {
  test('a pivot passes to its node, a static mesh to its animated parent, none outside the rig', async () => {
    const { doc } = createPropRig();
    await compressGeometry(doc, MESHOPT, vi.fn());
    const glb = await (await createIO()).writeBinary(doc);
    const gltf = await new GLTFLoader()
      .setMeshoptDecoder(MeshoptDecoder)
      .parseAsync(glb.slice().buffer, '');
    // The pipeline's records: the animated spine's mesh in a pivot, the static prop's in its node
    const targets = (
      gltf.parser.json.nodes as { extras?: { aekQuantization?: { target: string } } }[]
    )
      .map((node) => node.extras?.aekQuantization?.target)
      .filter(Boolean)
      .sort();
    expect(targets).toEqual(['NODE', 'NODE', 'PIVOT']);
    const extracted = extractPrimitives(gltf, { importId: 'prop' });
    if (extracted.error !== undefined) throw new Error(extracted.error);
    const { rig, primitiveNodes, primitiveAnchors } = (await extractGLTFAnimationAsync(
      gltf,
      extracted
    ))!;
    const byName = new Map(extracted.primitives.map(({ info }, i) => [info.nodeName, i]));
    const anchorOf = (name: string) => rig.names[primitiveAnchors[byName.get(name)!]] ?? null;
    expect(anchorOf('spine')).toBe('spine');
    expect(anchorOf('prop')).toBe('hips');
    expect(anchorOf('ground')).toBeNull();
    // The pivot's node isn't in the rig: no morph slot, its anchor its source node
    expect(primitiveNodes[byName.get('spine')!]).toBe(-1);
    expect(rig.names).not.toContain('prop');

    // A piece's offset from its anchor (the spawn's): the anchor's rest matrix inverted × the
    // primitive's transform, whose dequantization the import took out, so the static mesh is at
    // its node's own offset and the pivot's mesh at its node
    const restWorld = new Float32Array(rig.names.length * 16);
    computeRigWorldMatrices(rig.parents, rig.restTRS, restWorld);
    const offsetOf = (name: string) => {
      const {
        position: p,
        quaternion: q,
        scale: sc,
      } = extracted.primitives[byName.get(name)!].info.transform;
      const anchor = new THREE.Matrix4()
        .fromArray(restWorld, primitiveAnchors[byName.get(name)!] * 16)
        .invert();
      return new THREE.Matrix4()
        .compose(
          new THREE.Vector3(p.x, p.y, p.z),
          new THREE.Quaternion(q.x, q.y, q.z, q.w),
          new THREE.Vector3(sc.x, sc.y, sc.z)
        )
        .premultiply(anchor);
    };
    const expectMatrix = (actual: THREE.Matrix4, expected: THREE.Matrix4) =>
      actual.elements.forEach((value, i) => expect(value).toBeCloseTo(expected.elements[i], 5));
    expectMatrix(offsetOf('prop'), new THREE.Matrix4().makeTranslation(...PROP_OFFSET));
    expectMatrix(offsetOf('spine'), new THREE.Matrix4());
  });
});

// p388 Phase 5 section 4: a skinned mesh's distant level, `<mesh>__lod<n>` beside its base
/** The skinned rig with `body__lod1` (a larger triangle on the same skin, as Blender exports a
 * level: one skin per armature) and the levels the extraction refuses: one on two of the three
 * joints, one on the joints in another order, one without a base, one at level 0; and a plain
 * `crate__lod1`, a static mesh, not a skinned level */
const createLevelRig = () => {
  const rig = createSkinnedRig();
  const root = rig.doc.getRoot();
  const armature = root.listNodes().find((node) => node.getName() === 'Armature')!;
  const skin = root.listSkins()[0];
  const [rootJoint, hips, spine] = skin.listJoints();
  const accessor = (type: 'VEC3' | 'VEC4', array: Float32Array | Uint16Array) =>
    rig.doc.createAccessor().setType(type).setArray(array).setBuffer(rig.buffer);
  const addSkinned = (name: string, positions: number[], levelSkin: typeof skin) => {
    const primitive = rig.doc
      .createPrimitive()
      .setAttribute('POSITION', accessor('VEC3', new Float32Array(positions)))
      .setAttribute(
        'JOINTS_0',
        accessor('VEC4', new Uint16Array([0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]))
      )
      .setAttribute(
        'WEIGHTS_0',
        accessor('VEC4', new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]))
      );
    armature.addChild(
      rig.doc
        .createNode(name)
        .setMesh(rig.doc.createMesh(name).addPrimitive(primitive))
        .setSkin(levelSkin)
    );
  };
  /** A skin on these joints, their inverse binds the joints' world matrices at rest, inverted */
  const createSkin = (name: string, joints: (typeof rootJoint)[]) => {
    const created = rig.doc.createSkin(name);
    for (const joint of joints) created.addJoint(joint);
    const inverseBinds = joints.flatMap((joint) =>
      new THREE.Matrix4().fromArray(joint.getWorldMatrix()).invert().toArray()
    );
    return created.setInverseBindMatrices(
      rig.doc
        .createAccessor()
        .setType('MAT4')
        .setArray(new Float32Array(inverseBinds))
        .setBuffer(rig.buffer)
    );
  };
  addSkinned('body__lod1', LEVEL_POSITIONS, skin);
  addSkinned('body__lod2', LEVEL_POSITIONS, createSkin('twoJoints', [rootJoint, hips]));
  addSkinned('body__lod3', LEVEL_POSITIONS, createSkin('reordered', [hips, rootJoint, spine]));
  addSkinned('ghost__lod1', LEVEL_POSITIONS, skin);
  addSkinned('body__lod0', LEVEL_POSITIONS, skin);
  const crate = rig.doc
    .createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])));
  armature.addChild(
    rig.doc.createNode('crate__lod1').setMesh(rig.doc.createMesh('crate__lod1').addPrimitive(crate))
  );
  return rig;
};

/** The level's triangle: larger than the base's, so its quantization volume is another */
const LEVEL_POSITIONS = [0, 0, 0, 2, 2, 0, 0, 2.4, 0];

describe("a skinned mesh's distant level: `<mesh>__lod<n>` paired with its base", () => {
  const extractLevelsAsync = async () => {
    const { doc } = createLevelRig();
    await compressGeometry(doc, MESHOPT, vi.fn());
    const glb = await (await createIO()).writeBinary(doc);
    const gltf = await new GLTFLoader()
      .setMeshoptDecoder(MeshoptDecoder)
      .parseAsync(glb.slice().buffer, '');
    const extracted = extractPrimitives(gltf, { importId: 'levels' });
    if (extracted.error !== undefined) throw new Error(extracted.error);
    const animation = (await extractGLTFAnimationAsync(gltf, extracted))!;
    const byName = new Map(extracted.primitives.map(({ info }, i) => [info.nodeName, i]));
    return { gltf, extracted, animation, byName };
  };

  test('the level and its base share a group; the level is n, the base 0', async () => {
    const { animation, byName } = await extractLevelsAsync();
    const { primitiveLevels, primitiveLevelGroups } = animation;
    const levelOf = (name: string) => primitiveLevels![byName.get(name)!];
    const groupOf = (name: string) => primitiveLevelGroups![byName.get(name)!];
    expect(levelOf('body')).toBe(0);
    expect(levelOf('body__lod1')).toBe(1);
    expect(groupOf('body')).toBe(0);
    expect(groupOf('body__lod1')).toBe(0);
    // A static mesh named as a level is no skinned level: a plain mesh, as before
    expect(levelOf('crate__lod1')).toBe(0);
    expect(groupOf('crate__lod1')).toBe(-1);
  });

  test("the pipeline's quantization gives the level a skin of its own, on its base's joints, and it skins right", async () => {
    const levels = await extractLevelsAsync();
    const { animation, byName } = levels;
    const skinOf = (name: string) =>
      animation.skins.findIndex(({ primitives }) => primitives.includes(byName.get(name)!));
    const base = skinOf('body');
    const level = skinOf('body__lod1');
    // Its own skin: its own dequantization in its inverse binds
    expect(level).not.toBe(base);
    expect(Array.from(animation.skins[level].joints)).toEqual(
      Array.from(animation.skins[base].joints)
    );
    expect(Array.from(animation.skins[level].inverseBindMatrices)).not.toEqual(
      Array.from(animation.skins[base].inverseBindMatrices)
    );
    // Its rest pose and a pose of the walk skin as three's own skinning of the parsed mesh does
    for (const key of [undefined, 10]) {
      const local = getPose(animation, key);
      expect(
        maxDistance(skinWithRig(levels, local, level), skinWithThree(levels, local, level))
      ).toBeLessThan(1e-4);
    }
  });

  test('a level on other joints, without a base or at level 0 is refused: warned, never spawned', async () => {
    const { animation, byName } = await extractLevelsAsync();
    const levelOf = (name: string) => animation.primitiveLevels![byName.get(name)!];
    for (const name of ['body__lod2', 'body__lod3', 'ghost__lod1', 'body__lod0']) {
      expect(levelOf(name)).toBe(-1);
      expect(animation.primitiveLevelGroups![byName.get(name)!]).toBe(-1);
    }
    expect(animation.warnings).toEqual(
      expect.arrayContaining([
        'The skinned mesh "body__lod2" is a distant level, but its skin has 2 joints, its base\'s 3: left out.',
        "The skinned mesh \"body__lod3\" is a distant level, but its skin's joints aren't its base's, in its base's order: left out.",
        'The skinned mesh "ghost__lod1" is a distant level, but no skinned mesh "ghost" is its base: left out.',
        'The skinned mesh "body__lod0" is a distant level, but its level isn\'t 1-127: left out.',
      ])
    );
  });
});
