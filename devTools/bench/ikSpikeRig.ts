/**
 * p401 Phase 0's spike (`ikSpike.ts`): the robot arm's rig read from its GLB in Node: its joints'
 * names and parents, its rest TRS, and the start pose the solves begin from (`Idle_Loop`'s first
 * keys). Plain arrays, so the browser's run gets the same rig as JSON.
 */
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { ROOT } from '../paths';
import type { IkSpikeRig } from './ikSpikeCases';

const ARM_GLB = path.join(ROOT, 'src/toolkit/models/machines/roboticArm/roboticArm.glb');
const START_CLIP = 'Idle_Loop';

/** The arm's skin joints as a rig (10 floats a bone: translation, rotation, scale) */
export const readArmRigAsync = async (file = ARM_GLB): Promise<IkSpikeRig> => {
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(file);
  const root = doc.getRoot();
  const joints = root.listSkins()[0].listJoints();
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
  const clip = root.listAnimations().find((animation) => animation.getName() === START_CLIP);
  if (!clip) throw new Error(`${file} has no ${START_CLIP}`);
  for (const channel of clip.listChannels()) {
    const bone = joints.indexOf(channel.getTargetNode()!);
    const values = channel.getSampler()!.getOutput()!.getArray()!;
    const at = { translation: 0, rotation: 3, scale: 7 }[channel.getTargetPath() as string];
    if (bone < 0 || at === undefined) continue;
    const count = at === 3 ? 4 : 3;
    for (let c = 0; c < count; c++) startTRS[bone * 10 + at + c] = values[c];
  }
  return { names, parents, restTRS, startTRS };
};
