import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { describe, expect, it, vi } from 'vitest';
import { compressGeometry } from './gltf';
import { SPINE_BENT, createRig } from './gltfAnimationTestRig';
import type { ResolvedMeshSettings } from './settings';

const MESHOPT: ResolvedMeshSettings = {
  codec: 'meshopt',
  quantize: true,
  simplify: null,
  weightBits: 8,
};

/** A clip GLB as Blender exports one (p381 Phase 2): a skin of the bones that no mesh uses */
const createClipFile = () => {
  const rig = createRig();
  const { root, hips, spine } = rig.nodes;
  rig.doc.createSkin('Armature').addJoint(root).addJoint(hips).addJoint(spine);
  rig.addClip('bend', 10, [{ node: 'spine', path: 'rotation', value: () => SPINE_BENT }]);
  return rig.doc;
};

const getMeshopt = (doc: ReturnType<typeof createClipFile>) =>
  doc
    .getRoot()
    .listExtensionsUsed()
    .find((e) => e.extensionName === 'EXT_meshopt_compression') as
    | EXTMeshoptCompression
    | undefined;

describe('compressGeometry: a file without primitives (p381 Phase 2)', () => {
  it('keeps the skin no mesh uses and compresses the clips with filters, quietly', async () => {
    const doc = createClipFile();
    const warn = vi.fn();
    await compressGeometry(doc, MESHOPT, warn);
    expect(
      doc
        .getRoot()
        .listSkins()
        .map((s) => s.getName())
    ).toEqual(['Armature']);
    const extension = getMeshopt(doc);
    expect(extension?.isRequired()).toBe(true);
    // The method is private; its JSON is what the writer reads
    expect(JSON.stringify(extension)).toContain(EXTMeshoptCompression.EncoderMethod.FILTER);
    expect(warn).not.toHaveBeenCalled();
  });

  it('adds nothing to a file without accessors', async () => {
    const rig = createRig();
    await compressGeometry(rig.doc, MESHOPT, vi.fn());
    expect(getMeshopt(rig.doc)).toBeUndefined();
  });
});
