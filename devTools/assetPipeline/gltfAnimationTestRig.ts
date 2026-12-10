import { Document, Logger, type Node } from '@gltf-transform/core';

/**
 * The animation tests' tiny rig (p381 Phase 1): Armature → root → hips → spine, with clips
 * sampled at 30 fps and every channel keyed, as the library's Blender exports are (p381 Phase 0),
 * and optionally a skinned mesh on the three bones. `gltfAnimation.test.ts` and
 * `gltfAnimationManifest.test.ts` build on it.
 */

/** The clips' key rate */
export const FPS = 30;

/** The spine's rest translation */
export const SPINE_REST: [number, number, number] = [0, 0.2, 0];

/** 30° about x */
export const SPINE_BENT: [number, number, number, number] = [
  Math.sin(Math.PI / 12),
  0,
  0,
  Math.cos(Math.PI / 12),
];

/** One channel of a clip: its bone, path and value at a time */
export type Track = {
  node: string;
  path: 'translation' | 'rotation' | 'scale';
  value: (t: number) => number[];
};

/**
 * Builds the rig.
 * @param opts.skin Adds `body`, a skinned triangle under the Armature, and the skin `rig` of
 * root, hips and spine
 */
export const createRig = (opts: { skin?: boolean } = {}) => {
  const doc = new Document().setLogger(new Logger(Logger.Verbosity.SILENT));
  const buffer = doc.createBuffer();
  const scene = doc.createScene('Scene');
  doc.getRoot().setDefaultScene(scene);
  const armature = doc.createNode('Armature');
  const root = doc.createNode('root');
  const hips = doc.createNode('hips').setTranslation([0, 1, 0]);
  const spine = doc.createNode('spine').setTranslation(SPINE_REST);
  scene.addChild(armature);
  armature.addChild(root);
  root.addChild(hips);
  hips.addChild(spine);
  const nodes: Record<string, Node> = { root, hips, spine };
  if (opts.skin) {
    const accessor = (type: 'VEC3' | 'VEC4', array: Float32Array | Uint16Array) =>
      doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
    const prim = doc
      .createPrimitive()
      .setAttribute('POSITION', accessor('VEC3', new Float32Array([0, 0, 0, 1, 1, 0, 0, 1.2, 0])))
      .setAttribute(
        'JOINTS_0',
        accessor('VEC4', new Uint16Array([0, 0, 0, 0, 1, 0, 0, 0, 2, 1, 0, 0]))
      )
      .setAttribute(
        'WEIGHTS_0',
        accessor('VEC4', new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 0.75, 0.25, 0, 0]))
      );
    const skin = doc.createSkin('rig').addJoint(root).addJoint(hips).addJoint(spine);
    armature.addChild(
      doc.createNode('body').setMesh(doc.createMesh('body').addPrimitive(prim)).setSkin(skin)
    );
  }

  /** A LINEAR clip of `frames` frames, each track keyed every frame, the times shared */
  const addClip = (name: string, frames: number, tracks: Track[]) => {
    const animation = doc.createAnimation(name);
    const times = Array.from({ length: frames + 1 }, (_, i) => i / FPS);
    const input = doc
      .createAccessor()
      .setType('SCALAR')
      .setArray(new Float32Array(times))
      .setBuffer(buffer);
    for (const track of tracks) {
      const output = doc
        .createAccessor()
        .setType(track.path === 'rotation' ? 'VEC4' : 'VEC3')
        .setArray(new Float32Array(times.flatMap(track.value)))
        .setBuffer(buffer);
      const sampler = doc.createAnimationSampler().setInput(input).setOutput(output);
      animation
        .addSampler(sampler)
        .addChannel(
          doc
            .createAnimationChannel()
            .setTargetNode(nodes[track.node])
            .setTargetPath(track.path)
            .setSampler(sampler)
        );
    }
    return animation;
  };

  /** Every bone's TRS at rest, as an exporter keeping every channel writes it */
  const restTracks = (): Track[] =>
    Object.entries(nodes).flatMap(([name, node]) => [
      { node: name, path: 'translation' as const, value: () => node.getTranslation() },
      { node: name, path: 'rotation' as const, value: () => node.getRotation() },
      { node: name, path: 'scale' as const, value: () => node.getScale() },
    ]);

  return { doc, buffer, nodes, addClip, restTracks };
};

/** The rig {@link createRig} returns */
export type TestRig = ReturnType<typeof createRig>;

/** A walk: the root moves 1.3 m along +z in a second, the hips sway, the spine is bent all along */
export const addWalk = (rig: TestRig) =>
  rig.addClip('Walk_Loop', FPS, [
    ...rig
      .restTracks()
      .filter(
        (track) =>
          !(track.node === 'root' && track.path === 'translation') &&
          !(track.node === 'hips' && track.path === 'rotation') &&
          !(track.node === 'spine' && track.path === 'rotation')
      ),
    { node: 'root', path: 'translation', value: (t) => [0, 0, 1.3 * t] },
    {
      node: 'hips',
      path: 'rotation',
      value: (t) => {
        const half = 0.1 * Math.sin(2 * Math.PI * t);
        return [0, Math.sin(half), 0, Math.cos(half)];
      },
    },
    { node: 'spine', path: 'rotation', value: () => SPINE_BENT },
  ]);
