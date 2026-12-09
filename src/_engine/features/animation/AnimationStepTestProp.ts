// The simulated prop the step tests share (`AnimationStep.test.ts`, `AnimationStepWorker.test.ts`;
// p382 Phase 4): imported by tests only.
import * as THREE from 'three/webgpu';
import { parseCustomProps } from '../../kernel/assets/import/CustomProps';
import type { ImportedAssetManifest } from '../../kernel/assets/import/ImportTypes';
import type { TransferableAnimation } from './AnimationGLTF';
import { CLIP_INTERPOLATION, CLIP_TRACK_PATH, writeClipBuffer } from './ClipFormat';

/**
 * A rotation of `degrees` about x, as a quaternion's x, y, z, w.
 * @internal
 */
export const turnX = (degrees: number) =>
  new THREE.Quaternion()
    .setFromAxisAngle(new THREE.Vector3(1, 0, 0), (degrees * Math.PI) / 180)
    .toArray();

/**
 * The prop's import (`stepProp`): `base` at the import root's origin and its child `lid` 1 m up;
 * `open` moves the base 1 m along +x and turns the lid -90° about x in its 1 s. Its pieces: the
 * base's and the lid's meshes (their nodes') and a handle under the lid, 0.5 m along its z.
 * @internal
 */
export const createStepProp = (): TransferableAnimation => {
  const keys = Float32Array.of(0, 1);
  const linear = CLIP_INTERPOLATION.LINEAR;
  return {
    rig: {
      names: ['base', 'lid'],
      nodeIndices: Int32Array.of(0, 1),
      parents: Int16Array.of(-1, 0),
      restTRS: Float32Array.of(0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0, 1, 0, 0, 0, 0, 1, 1, 1, 1),
      morphOffsets: new Uint16Array(3),
      restWeights: new Float32Array(0),
    },
    skins: [],
    clips: [
      {
        name: 'open',
        buffer: writeClipBuffer([
          {
            target: 0,
            path: CLIP_TRACK_PATH.TRANSLATION,
            interpolation: linear,
            times: keys,
            values: Float32Array.of(0, 0, 0, 1, 0, 0),
          },
          {
            target: 1,
            path: CLIP_TRACK_PATH.ROTATION,
            interpolation: linear,
            times: keys,
            values: Float32Array.of(...turnX(0), ...turnX(-90)),
          },
        ]),
      },
    ],
    primitiveNodes: Int16Array.of(0, 1, -1),
    primitiveAnchors: Int16Array.of(0, 1, 1),
    warnings: [],
  };
};

const createInfo = (nodeName: string, position: { x: number; y: number; z: number }) => ({
  geometryId: 'stepProp/box',
  importId: 'stepProp',
  nodeName,
  parentPath: [],
  transform: { position, quaternion: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } },
  customProps: parseCustomProps({}),
  isDracoCompressed: false,
});

/**
 * The prop's manifest: its three pieces' geometries (one box, `stepProp/box`) at their rest.
 * @internal
 */
export const STEP_PROP_MANIFEST: ImportedAssetManifest = {
  id: 'stepProp',
  fileName: 'stepProp.glb',
  textureIds: [],
  geometries: [
    createInfo('base', { x: 0, y: 0, z: 0 }),
    createInfo('lid', { x: 0, y: 1, z: 0 }),
    createInfo('handle', { x: 0, y: 1, z: 0.5 }),
  ],
};

/**
 * The base's or the lid's world pose (position, then rotation: 7) at `open`'s time `t` (at most
 * its 1 s), the prop spawned at (3, 0, 0).
 * @internal
 */
export const stepPropPose = (node: 'base' | 'lid', t: number) => {
  const time = Math.min(t, 1);
  return node === 'base' ? [3 + time, 0, 0, 0, 0, 0, 1] : [3 + time, 1, 0, ...turnX(-90 * time)];
};
