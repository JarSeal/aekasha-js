/**
 * p401 Phase 0's spike (`ikSpike.ts`): the robot arm's rig read from its GLB in Node: its joints'
 * names and parents, its rest TRS, and the start pose the solves begin from (`Idle_Loop`'s first
 * keys). Plain arrays, so the browser's run gets the same rig as JSON. Phase 6's bench
 * (`ikBench.ts`) reads the tentacle and the mannequin the same way (`readGlbRigAsync`), a clip of
 * another file (a clip library) matched to the joints by name.
 */
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { ROOT } from '../paths';
import type { IkSpikeRig } from './ikSpikeCases';

const ARM_GLB = path.join(ROOT, 'src/toolkit/models/machines/roboticArm/roboticArm.glb');
const START_CLIP = 'Idle_Loop';

/** Where a rig's start pose comes from: a clip's first keys, in the rig's file or another one */
type StartClip = { name: string; file?: string };

const readDocumentAsync = (file: string) =>
  new NodeIO().registerExtensions(ALL_EXTENSIONS).read(file);

/**
 * A GLB's first skin's joints as a rig (10 floats a bone: translation, rotation, scale), its
 * start pose the rest pose with a clip's first keys over it (the clip's channels matched to the
 * joints by node name, so a clip library's fit)
 */
export const readGlbRigAsync = async (file: string, clip?: StartClip): Promise<IkSpikeRig> => {
  const doc = await readDocumentAsync(file);
  const joints = doc.getRoot().listSkins()[0].listJoints();
  const names = joints.map((joint) => joint.getName());
  const parents = joints.map((joint) => {
    const parent = joint.getParentNode();
    return parent ? joints.indexOf(parent) : -1;
  });
  const restTRS = joints.flatMap((joint) => [
    ...joint.getTranslation(),
    ...joint.getRotation(),
    ...joint.getScale(),
  ]);
  const startTRS = [...restTRS];
  if (clip) {
    const source = clip.file ? await readDocumentAsync(clip.file) : doc;
    const animation = source
      .getRoot()
      .listAnimations()
      .find((a) => a.getName() === clip.name);
    if (!animation) throw new Error(`${clip.file ?? file} has no ${clip.name}`);
    for (const channel of animation.listChannels()) {
      const bone = names.indexOf(channel.getTargetNode()?.getName() ?? '');
      const values = channel.getSampler()!.getOutput()!.getArray()!;
      const at = { translation: 0, rotation: 3, scale: 7 }[channel.getTargetPath() as string];
      if (bone < 0 || at === undefined) continue;
      const count = at === 3 ? 4 : 3;
      for (let c = 0; c < count; c++) startTRS[bone * 10 + at + c] = values[c];
    }
  }
  return { names, parents, restTRS, startTRS };
};

/** The arm's skin joints as a rig, its start pose `Idle_Loop`'s first keys */
export const readArmRigAsync = (file = ARM_GLB): Promise<IkSpikeRig> =>
  readGlbRigAsync(file, { name: START_CLIP });
