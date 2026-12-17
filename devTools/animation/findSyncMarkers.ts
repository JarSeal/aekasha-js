/* eslint-disable no-console -- a command's own output */
/**
 * p384 Phase 3's sync marker finder: the frames each foot of a GLB's clips plants, printed as the
 * `markers` of a clip set (`footL`, `footR`), for an animation graph's sync groups; with
 * `--notifies` (p379 Phase 2) as its `notifies` too, each with its foot bone (`bone`, the name in
 * the file: clips bind by bone name, so it resolves on any rig the clip plays on), for footstep
 * sounds and decals.
 *
 *   npx tsx devTools/animation/findSyncMarkers.ts <file.glb> --rig <file.rig.json>
 *     [--clips <name>[,<name>…]] [--fps 60] [--notifies] [--contacts] [--roles] [--json]
 *
 * `--roles` (p385 L9) writes the notifies' `bone` as the feet's roles (`LEFT_FOOT`,
 * `RIGHT_FOOT`), which resolve on any rig with a role map. `--contacts` (p385 L32) prints each
 * foot's contacts too, the clip set's `contacts` a `FOOT_LOCK` holds the feet over, with `foot` the
 * bone (or the role, with `--roles`).
 *
 * The feet are the rig JSON's `LEFT_FOOT` and `RIGHT_FOOT` roles (the bones' names in the file).
 * Each clip is sampled at `--fps` with its root motion, the feet posed by their ancestors'
 * channels (`LINEAR`, `STEP`; a `CUBICSPLINE` one by its keys, as the asset pipeline bakes it);
 * the heuristic itself (when a foot is down, which contacts are plants, a loop's wrap) is
 * `_dbg__FootPlants.ts`' (p383 Phase 4 moved it into the engine), which the animation editor's
 * "Find the plants" runs on the clip on its model. Test quality: look at the times in the editor
 * (or the showcase's graph row) and correct them by hand where the heuristic is off.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Logger,
  NodeIO,
  type Animation,
  type AnimationChannel,
  type Document,
  type Node,
} from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { Matrix4, Quaternion, Vector3 } from 'three';
import {
  type ClipPlants,
  createFootTrack,
  findClipPlants,
  FOOT_PLANTS_FPS,
  FOOT_ROLES,
  type FootTrack,
  getFootPlantFrames,
  isLoopClipName,
  toFootContacts,
  toFootNotifies,
} from '../../src/_engine/features/animation/debug/editor/_dbg__FootPlants';

/** A clip's markers and its feet's contacts */
export type ClipMarkers = ClipPlants & {
  clip: string;
  duration: number;
  isLoop: boolean;
};

/** A channel's value at a time: its keys' `LINEAR` (rotations slerped) or `STEP` interpolation */
const sampleChannel = (channel: AnimationChannel, time: number) => {
  const sampler = channel.getSampler()!;
  const input = sampler.getInput()!.getArray()!;
  const output = sampler.getOutput()!;
  const stride = sampler.getInterpolation() === 'CUBICSPLINE' ? 3 : 1;
  const offset = stride === 3 ? 1 : 0;
  const value = (k: number) => output.getElement(k * stride + offset, []);
  if (time <= input[0]) return value(0);
  const last = input.length - 1;
  if (time >= input[last]) return value(last);
  let k = 0;
  while (input[k + 1] < time) k++;
  const a = value(k);
  if (sampler.getInterpolation() === 'STEP') return a;
  const b = value(k + 1);
  const t = (time - input[k]) / (input[k + 1] - input[k]);
  if (channel.getTargetPath() === 'rotation') {
    const out = [0, 0, 0, 1];
    Quaternion.slerpFlat(out, 0, a, 0, b, 0, t);
    return out;
  }
  return a.map((v, i) => v + (b[i] - v) * t);
};

/** A node's ancestors and itself, from the scene's top */
const getChain = (node: Node) => {
  const chain: Node[] = [];
  for (let n: Node | null = node; n; n = n.getParentNode()) chain.unshift(n);
  return chain;
};

/** A clip's first and last key times */
const getClipRange = (clip: Animation) => {
  let start = Infinity;
  let end = -Infinity;
  for (const sampler of clip.listSamplers()) {
    const input = sampler.getInput()?.getArray();
    if (!input?.length) continue;
    start = Math.min(start, input[0]);
    end = Math.max(end, input[input.length - 1]);
  }
  return start <= end ? { start, end } : { start: 0, end: 0 };
};

/**
 * The feet's heights and ground speeds over a clip, at `fps` (frames 0 to the duration × fps,
 * rounded; a loop's last frame left out: it's its first).
 */
export const sampleFootTracks = (
  clip: Animation,
  feet: readonly Node[],
  fps: number,
  isLoop: boolean
): { duration: number; tracks: FootTrack[] } => {
  const { start, end } = getClipRange(clip);
  const duration = end - start;
  const frames = getFootPlantFrames(duration, fps, isLoop);
  const channels = new Map<Node, Map<string, AnimationChannel>>();
  for (const channel of clip.listChannels()) {
    const node = channel.getTargetNode();
    if (!node) continue;
    if (!channels.has(node)) channels.set(node, new Map());
    channels.get(node)!.set(channel.getTargetPath()!, channel);
  }
  const chains = feet.map(getChain);
  // One sample more than the frames: each frame's speed is its step to the next (a landing frame's
  // the foot's stillness, not the swing's last step into it)
  const positions = feet.map(() => new Float64Array((frames + 1) * 3));
  const world = new Matrix4();
  const local = new Matrix4();
  const t = new Vector3();
  const r = new Quaternion();
  const s = new Vector3();
  for (let f = 0; f <= frames; f++) {
    const time = start + f / fps;
    chains.forEach((chain, foot) => {
      world.identity();
      for (const node of chain) {
        const own = channels.get(node);
        const at = (pathName: string, rest: number[]) => {
          const channel = own?.get(pathName);
          return channel ? sampleChannel(channel, Math.min(time, end)) : rest;
        };
        t.fromArray(at('translation', node.getTranslation()));
        r.fromArray(at('rotation', node.getRotation())).normalize();
        s.fromArray(at('scale', node.getScale()));
        world.multiply(local.compose(t, r, s));
      }
      t.setFromMatrixPosition(world);
      positions[foot].set([t.x, t.y, t.z], f * 3);
    });
  }
  const tracks = positions.map((p): FootTrack => createFootTrack(p, frames, fps));
  return { duration, tracks };
};

/** The feet's markers of a document's clips (all, or those named), by plant time */
export const findSyncMarkers = (
  doc: Document,
  feet: { footL: string; footR: string },
  opts: { clips?: readonly string[]; fps?: number } = {}
): ClipMarkers[] => {
  const fps = opts.fps ?? FOOT_PLANTS_FPS;
  const nodes = doc.getRoot().listNodes();
  const footNodes = [feet.footL, feet.footR].map((name) => {
    const node = nodes.find((candidate) => candidate.getName() === name);
    if (!node) throw new Error(`no node "${name}" in the file`);
    return node;
  });
  const clips = doc
    .getRoot()
    .listAnimations()
    .filter((clip) => !opts.clips || opts.clips.includes(clip.getName()));
  return clips.map((clip) => {
    const isLoop = isLoopClipName(clip.getName());
    const { duration, tracks } = sampleFootTracks(clip, footNodes, fps, isLoop);
    const plants = findClipPlants([tracks[0], tracks[1]], { duration, fps, isLoop });
    return { clip: clip.getName(), duration: +duration.toFixed(3), isLoop, ...plants };
  });
};

const readArgs = (argv: string[]) => {
  const args = {
    file: '',
    rig: '',
    clips: undefined as string[] | undefined,
    fps: FOOT_PLANTS_FPS,
    notifies: false,
    contacts: false,
    roles: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--rig') args.rig = argv[++i];
    else if (arg === '--clips') args.clips = argv[++i].split(',');
    else if (arg === '--fps') args.fps = Number(argv[++i]);
    else if (arg === '--notifies') args.notifies = true;
    else if (arg === '--contacts') args.contacts = true;
    else if (arg === '--roles') args.roles = true;
    else if (arg === '--json') args.json = true;
    else if (!arg.startsWith('--')) args.file = arg;
    else throw new Error(`unknown option ${arg}`);
  }
  if (!args.file || !args.rig)
    throw new Error(
      'usage: findSyncMarkers.ts <file.glb> --rig <file.rig.json> [--clips a,b] [--fps 60] [--notifies] [--contacts] [--roles] [--json]'
    );
  if (!(args.fps > 0)) throw new Error('--fps takes a number over 0');
  return args;
};

const main = async () => {
  const args = readArgs(process.argv.slice(2));
  const rig = JSON.parse(fs.readFileSync(args.rig, 'utf8')) as { roles?: Record<string, string> };
  const footL = rig.roles?.LEFT_FOOT;
  const footR = rig.roles?.RIGHT_FOOT;
  if (!footL || !footR) throw new Error(`${args.rig} has no LEFT_FOOT or RIGHT_FOOT role`);
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.WARN))
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read(args.file);
  const feet = { footL, footR };
  const bones = args.roles ? FOOT_ROLES : feet;
  const found = findSyncMarkers(doc, feet, { clips: args.clips, fps: args.fps });
  if (args.json) {
    const output = found.map(({ contacts, ...clip }) => ({
      ...clip,
      ...(args.notifies && { notifies: toFootNotifies(clip.markers, bones) }),
      ...(args.contacts && { contacts: toFootContacts(contacts, bones) }),
    }));
    console.log(JSON.stringify(output, null, 2));
    return;
  }
  console.log(`${path.basename(args.file)}: the feet ${footL}, ${footR} at ${args.fps} fps`);
  for (const { clip, duration, isLoop, markers, contacts } of found) {
    const list = markers.length
      ? markers.map(({ name, time }) => `{ name: '${name}', time: ${time} }`).join(', ')
      : '(none)';
    console.log(`${clip} (${duration} s${isLoop ? ', loop' : ''}): markers: [${list}]`);
    if (args.notifies && markers.length) {
      const notifies = toFootNotifies(markers, bones)
        .map(({ name, time, bone }) => `{ name: '${name}', time: ${time}, bone: '${bone}' }`)
        .join(', ');
      console.log(`  notifies: [${notifies}]`);
    }
    if (args.contacts) {
      const list = toFootContacts(contacts, bones)
        .map(({ foot, start, end }) => `{ foot: '${foot}', start: ${start}, end: ${end} }`)
        .join(', ');
      console.log(`  contacts: [${list}]`);
    }
  }
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(`✗ [findSyncMarkers] ${(error as Error).message}`);
    process.exitCode = 1;
  });
}
