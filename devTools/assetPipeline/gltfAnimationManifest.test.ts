import { Document, Logger, NodeIO } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { AnimationManifestSchema } from '../../src/_engine/schemas/AnimationManifestSchema';
import { optimizeGLTFAnimations } from './gltfAnimation';
import { buildAnimationManifest, readClipFrameRates } from './gltfAnimationManifest';
import { addWalk, createRig, FPS } from './gltfAnimationTestRig';
import { BUILTIN_DEFAULTS } from './settings';

// p381 Phase 1: the animation manifest of the tiny rig

/** A yaw of `angle` about y, then `rest` */
const yawThen = (angle: number, rest: number[]) => {
  const [x, y, z, w] = rest;
  const s = Math.sin(angle / 2);
  const c = Math.cos(angle / 2);
  // (0, s, 0, c) × rest
  return [c * x + s * z, c * y + s * w, c * z - s * x, c * w - s * y];
};

/** Blender's bone rest: −90° about x (a bone along its parent's +y points along +z) */
const BONE_REST = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];

describe('buildAnimationManifest', () => {
  it("describes a skinned rig's nodes, skin, root and clips", () => {
    const rig = createRig({ skin: true });
    addWalk(rig);
    const manifest = buildAnimationManifest(rig.doc)!;
    expect(AnimationManifestSchema.parse(manifest)).toEqual(manifest);
    // The joints and the Armature above them; not the skinned mesh's node
    expect(manifest.nodes.map(({ name, index, parent }) => [name, index, parent])).toEqual([
      ['Armature', 0, -1],
      ['root', 1, 0],
      ['hips', 2, 1],
      ['spine', 3, 2],
    ]);
    expect(manifest.nodes[3]).toMatchObject({
      translation: [0, 0.2, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
    });
    expect(manifest.skins).toEqual([{ name: 'rig', joints: [1, 2, 3], root: 1 }]);
    expect(manifest.root).toBe(1);
    expect(manifest.clips).toEqual([
      {
        name: 'Walk_Loop',
        duration: 1,
        frameRate: FPS,
        frames: FPS,
        tracks: 9,
        rootMotion: { delta: [0, 0, 1.3], distance: 1.3, speed: 1.3, turn: 0 },
      },
    ]);
  });

  it('a rest TRS within 1e-5 of its default is the default, as NodeIO writes the file', async () => {
    const rig = createRig({ skin: true });
    // MPFB's root: a scale a hair off 1, which NodeIO leaves out of the file
    rig.nodes.root.setScale([1, 0.99999994, 0.9999962]).setTranslation([0, 4e-6, 0.5]);
    rig.nodes.hips.setRotation([0, 0.3, 0, Math.sqrt(1 - 0.09)]).setScale([1, 1, 0.99998]);
    const manifest = buildAnimationManifest(rig.doc)!;
    const rest = (name: string) => {
      const { translation, rotation, scale } = manifest.nodes.find((node) => node.name === name)!;
      return { translation, rotation, scale };
    };
    expect(rest('root')).toEqual({
      translation: [0, 0.000004, 0.5],
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
    });
    // Past the tolerance: kept as it is
    expect(rest('hips').scale).toEqual([1, 1, 0.99998]);
    // The written file read back gives the same manifest
    const io = new NodeIO().setLogger(new Logger(Logger.Verbosity.SILENT));
    const written = await io.readBinary(await io.writeBinary(rig.doc));
    expect(buildAnimationManifest(written)!.nodes).toEqual(manifest.nodes);
  });

  it("keeps the source's frame rate through the animation step", async () => {
    const rig = createRig();
    // Only the root's straight line moves: resample leaves its two ends
    rig.addClip('Slide_Loop', 2 * FPS, [
      { node: 'root', path: 'translation', value: (t) => [0, 0, 4.5 * t] },
    ]);
    const frameRates = readClipFrameRates(rig.doc);
    await optimizeGLTFAnimations(rig.doc, BUILTIN_DEFAULTS.animation, () => {});
    const [clip] = buildAnimationManifest(rig.doc, frameRates)!.clips;
    expect(clip).toMatchObject({ duration: 2, frameRate: FPS, frames: 2 * FPS, tracks: 1 });
    expect(clip.rootMotion).toMatchObject({ distance: 9, speed: 4.5 });
    // Read from the resampled document, the rate is its two keys'
    expect(buildAnimationManifest(rig.doc)!.clips[0].frameRate).toBe(0.5);
  });

  it("reads a turn as the root's yaw from its first key, unwrapped, over a bone's rest", () => {
    const rig = createRig();
    rig.nodes.root.setRotation(BONE_REST as [number, number, number, number]);
    const turn = (name: string, frames: number, angle: number) =>
      rig.addClip(name, frames, [
        {
          node: 'root',
          path: 'rotation',
          value: (t) => yawThen((angle * t * FPS) / frames, BONE_REST),
        },
      ]);
    turn('Turn90_L', 60, Math.PI / 2);
    turn('Turn180_R', 50, -Math.PI);
    turn('Spin_Loop', 90, 2 * Math.PI);
    const turns = buildAnimationManifest(rig.doc)!.clips.map((clip) => clip.rootMotion!.turn);
    expect(turns[0]).toBeCloseTo(Math.PI / 2, 3);
    expect(turns[1]).toBeCloseTo(-Math.PI, 3);
    expect(turns[2]).toBeCloseTo(2 * Math.PI, 3);
  });

  it('takes the shallowest animated node as the root of a clip file without a skin', () => {
    const rig = createRig();
    addWalk(rig);
    const manifest = buildAnimationManifest(rig.doc)!;
    expect(manifest.skins).toEqual([]);
    expect(manifest.nodes[manifest.root].name).toBe('root');
    expect(manifest.nodes[0]).toMatchObject({ name: 'Armature', parent: -1 });
  });

  it('describes a prop animated by its nodes, and a clip that starts late', () => {
    const doc = new Document().setLogger(new Logger(Logger.Verbosity.SILENT));
    const buffer = doc.createBuffer();
    const chest = doc.createNode('chest');
    const lid = doc.createNode('lid').setTranslation([0, 0.5, -0.3]);
    doc.createScene().addChild(chest);
    chest.addChild(lid);
    const sampler = doc
      .createAnimationSampler()
      .setInterpolation('LINEAR')
      .setInput(
        doc
          .createAccessor()
          .setType('SCALAR')
          .setArray(new Float32Array([0.5, 1.5]))
          .setBuffer(buffer)
      )
      .setOutput(
        doc
          .createAccessor()
          .setType('VEC4')
          .setArray(new Float32Array([0, 0, 0, 1, -Math.SQRT1_2, 0, 0, Math.SQRT1_2]))
          .setBuffer(buffer)
      );
    doc
      .createAnimation('Open')
      .addSampler(sampler)
      .addChannel(
        doc
          .createAnimationChannel()
          .setTargetNode(lid)
          .setTargetPath('rotation')
          .setSampler(sampler)
      );
    const manifest = buildAnimationManifest(doc)!;
    expect(manifest.nodes.map((node) => node.name)).toEqual(['chest', 'lid']);
    expect(manifest.nodes[manifest.root].name).toBe('lid');
    expect(manifest.clips[0]).toEqual({
      name: 'Open',
      duration: 1,
      start: 0.5,
      frameRate: 1,
      frames: 1,
      tracks: 1,
      // A hinge about x doesn't turn
      rootMotion: { delta: [0, 0, 0], distance: 0, speed: 0, turn: 0 },
    });
  });

  it('reads a cubic track by its values, not its tangents', () => {
    const rig = createRig();
    const buffer = rig.buffer;
    const sampler = rig.doc
      .createAnimationSampler()
      .setInterpolation('CUBICSPLINE')
      .setInput(
        rig.doc
          .createAccessor()
          .setType('SCALAR')
          .setArray(new Float32Array([0, 1]))
          .setBuffer(buffer)
      )
      .setOutput(
        rig.doc
          .createAccessor()
          .setType('VEC3')
          .setArray(new Float32Array([9, 9, 9, 0, 0, 0, 9, 9, 9, 9, 9, 9, 3, 0, 4, 9, 9, 9]))
          .setBuffer(buffer)
      );
    rig.doc
      .createAnimation('Dash')
      .addSampler(sampler)
      .addChannel(
        rig.doc
          .createAnimationChannel()
          .setTargetNode(rig.nodes.root)
          .setTargetPath('translation')
          .setSampler(sampler)
      );
    expect(buildAnimationManifest(rig.doc)!.clips[0].rootMotion).toEqual({
      delta: [3, 0, 4],
      distance: 5,
      speed: 5,
      turn: 0,
    });
  });

  it('is null for a file without skins or animations', () => {
    const doc = new Document();
    doc.createScene().addChild(doc.createNode('rock'));
    expect(buildAnimationManifest(doc)).toBeNull();
  });

  it('gives the indices of the nodes as the file is written', async () => {
    const rig = createRig({ skin: true });
    // Nodes outside the manifest between the ones in it: body (the skinned mesh), then camera
    const scene = rig.doc.getRoot().listScenes()[0];
    scene.addChild(rig.doc.createNode('camera'));
    const prop = rig.doc.createNode('prop');
    scene.addChild(prop);
    rig.nodes.prop = prop;
    addWalk(rig);
    rig.addClip('Spin', 4, [{ node: 'prop', path: 'translation', value: (t) => [t, 0, 0] }]);
    const manifest = buildAnimationManifest(rig.doc)!;
    expect(manifest.nodes.map((node) => node.index)).toEqual([0, 1, 2, 3, 6]);
    const io = new NodeIO();
    const read = await io.readBinary(await io.writeBinary(rig.doc));
    const written = read.getRoot().listNodes();
    for (const node of manifest.nodes) expect(written[node.index].getName()).toBe(node.name);
  });
});
