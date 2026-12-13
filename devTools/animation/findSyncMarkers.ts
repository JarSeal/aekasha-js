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
 * foot's contacts too, the clip set's `contacts` a `FOOT_LOCK` holds the feet over: each from a
 * plant's first frame to the last frame it's down, a contact that isn't a plant (a heel then toe,
 * a settling shuffle) extending the one before it when it starts within 0.1 s of its end (else a
 * contact of its own: a foot lifted and put back); a foot down throughout one contact over the
 * whole clip, a loop's across its end where it runs on past it (its end before its start), with
 * `foot` the bone (or the role, with `--roles`).
 *
 * The feet are the rig JSON's `LEFT_FOOT` and `RIGHT_FOOT` roles (the bones' names in the file).
 * Each clip is sampled at `--fps` with its root motion, the feet posed by their ancestors'
 * channels (`LINEAR`, `STEP`; a `CUBICSPLINE` one by its keys, as the asset pipeline bakes it),
 * and a foot is down where its height comes within a band of its lowest and its ground speed falls
 * under a share of its fastest (or a floor), for 2 frames or more. A contact is a plant (a step)
 * when the foot lands 10 cm or more from where its last contact ended, so a heel then toe, or a
 * settling shuffle, isn't one: its marker is the contact's first frame (a heel strike). A foot
 * that lifts under 3 cm over the clip never steps. A clip named `…_Loop` wraps (a contact across
 * its end starts where it starts; its root motion's travel taken off); the others don't, a foot
 * down at their start marked at 0 unless both are (a standing pose: a start's first step is the
 * lead foot's landing). Test quality: look at the times in the showcase's graph row and correct
 * them by hand where the heuristic is off.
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

/** A foot's height (m), ground speed (m/s) and ground position (x, z a frame, m) at each sampled
 * frame, and its travel over the clip (x, z: a loop's root motion) */
export type FootTrack = {
  heights: Float64Array;
  speeds: Float64Array;
  ground: Float64Array;
  travel: [number, number];
};

/** A marker of a clip set: a name at a time of the clip */
export type FoundMarker = { name: string; time: number };

/** A foot's contact: its marker's name (`footL`, `footR`), and the seconds it's down from and
 * lifts at (a loop's end before its start: across its end) */
export type FoundContact = { name: string; start: number; end: number };

/** A contact of a clip set: its foot's bone (or role), and the seconds it's down from and lifts at */
export type FoundClipContact = { foot: string; start: number; end: number };

/** A notify of a clip set: a marker's name and time, at its foot's bone */
export type FoundNotify = FoundMarker & { bone: string };

/** A clip's markers and its feet's contacts */
export type ClipMarkers = {
  clip: string;
  duration: number;
  isLoop: boolean;
  markers: FoundMarker[];
  contacts: FoundContact[];
};

/** The feet's roles, for notifies whose `bone` serves any rig with the roles */
export const FOOT_ROLES = { footL: 'LEFT_FOOT', footR: 'RIGHT_FOOT' } as const;

/** The plants as a clip set's notifies, each with its foot's bone (or role) */
export const toFootNotifies = (
  markers: readonly FoundMarker[],
  feet: { footL: string; footR: string }
): FoundNotify[] =>
  markers.map(({ name, time }) => ({
    name,
    time,
    bone: name === 'footL' ? feet.footL : feet.footR,
  }));

/** The contacts as a clip set's, each with its foot's bone (or role) */
export const toFootContacts = (
  contacts: readonly FoundContact[],
  feet: { footL: string; footR: string }
): FoundClipContact[] =>
  contacts.map(({ name, start, end }) => ({
    foot: name === 'footL' ? feet.footL : feet.footR,
    start,
    end,
  }));

/** A contact's height band over the foot's lowest: this share of its lift, at least 2 cm */
const HEIGHT_BAND = 0.2;
const MIN_HEIGHT_BAND = 0.02;
/** A contact's speed: under this share of the foot's fastest, or this floor (m/s) */
const SPEED_SHARE = 0.25;
const MIN_CONTACT_SPEED = 0.15;
/** A plant lands this far (m) or more from where the foot's last contact ended */
const MIN_STEP = 0.1;
/** A foot lifting less (m) over a clip never steps */
const MIN_LIFT = 0.03;
/** A contact's frames at least */
const MIN_CONTACT_FRAMES = 2;
/** A contact that isn't a plant joins the one before within this gap (seconds) */
const MAX_JOIN_GAP = 0.1;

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
  const frames = Math.max(1, Math.round(duration * fps)) + (isLoop ? 0 : 1);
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
  const tracks = positions.map((p): FootTrack => {
    const heights = new Float64Array(frames);
    const speeds = new Float64Array(frames);
    const ground = new Float64Array(frames * 2);
    for (let f = 0; f < frames; f++) {
      heights[f] = p[f * 3 + 1];
      ground[f * 2] = p[f * 3];
      ground[f * 2 + 1] = p[f * 3 + 2];
      const dx = p[(f + 1) * 3] - p[f * 3];
      const dz = p[(f + 1) * 3 + 2] - p[f * 3 + 2];
      speeds[f] = Math.hypot(dx, dz) * fps;
    }
    const travel: [number, number] = [p[frames * 3] - p[0], p[frames * 3 + 2] - p[2]];
    return { heights, speeds, ground, travel };
  });
  return { duration, tracks };
};

/** A foot's frames down as runs (each its first and last frame, a loop's last past its end when
 * it runs on past it), whether each is a plant (see the header), and the frames sampled */
const findContactRuns = (track: FootTrack, isLoop: boolean) => {
  const { heights, speeds, ground, travel } = track;
  const frames = heights.length;
  let low = Infinity;
  let high = -Infinity;
  let fastest = 0;
  for (let f = 0; f < frames; f++) {
    low = Math.min(low, heights[f]);
    high = Math.max(high, heights[f]);
    fastest = Math.max(fastest, speeds[f]);
  }
  const band = Math.max(MIN_HEIGHT_BAND, (high - low) * HEIGHT_BAND);
  const slow = Math.max(MIN_CONTACT_SPEED, fastest * SPEED_SHARE);
  const contact = Array.from(
    { length: frames },
    (_, f) => high - low < MIN_LIFT || (heights[f] <= low + band && speeds[f] <= slow)
  );
  if (!contact.some(Boolean)) return { runs: [], plants: [], frames };
  // Down throughout: a loop's (an idle) has no step, a ONCE clip's is down at its start
  if (contact.every(Boolean)) {
    return {
      runs: [[0, isLoop ? frames : frames - 1]] as [number, number][],
      plants: [!isLoop],
      frames,
    };
  }
  // The contacts: each its first and last frame (a loop's last may run on past its end)
  const runs: [number, number][] = [];
  for (let f = 0; f < frames; f++) {
    const before = isLoop ? contact[(f + frames - 1) % frames] : f > 0 && contact[f - 1];
    if (!contact[f] || before) continue;
    let length = 0;
    while (length < frames && contact[(f + length) % frames] && (isLoop || f + length < frames)) {
      length++;
    }
    if (length >= MIN_CONTACT_FRAMES) runs.push([f, f + length - 1]);
  }
  // A plant lands a step from where the last contact ended (a loop's last contact, before its
  // first, a travel back unless it ran on past the end)
  const plants = runs.map(([start], r) => {
    if (r === 0 && !isLoop) return true;
    const [, end] = runs[(r + runs.length - 1) % runs.length];
    const back = r === 0 && end < frames ? 1 : 0;
    const e = end % frames;
    const dx = ground[start * 2] - (ground[e * 2] - back * travel[0]);
    const dz = ground[start * 2 + 1] - (ground[e * 2 + 1] - back * travel[1]);
    return Math.hypot(dx, dz) >= MIN_STEP;
  });
  return { runs, plants, frames };
};

/** The frames a foot's contacts start (see the header) */
export const findFootPlants = (track: FootTrack, isLoop: boolean) => {
  const { runs, plants } = findContactRuns(track, isLoop);
  return runs.filter((_, r) => plants[r]).map(([start]) => start);
};

/**
 * A foot's contacts as frames: each from a plant's first frame to its last down, the runs that
 * aren't plants after it within `maxGap` frames of its end joined to it (a loop's counted on from
 * its first plant, across its end; its ends may pass the frames sampled); a foot down throughout
 * one contact over the whole clip (a loop's to its frame count: its end).
 */
export const findFootContacts = (
  track: FootTrack,
  isLoop: boolean,
  maxGap: number
): [number, number][] => {
  const { runs, plants, frames } = findContactRuns(track, isLoop);
  if (!runs.length) return [];
  const first = Math.max(0, plants.indexOf(true));
  const contacts: [number, number][] = [];
  for (let k = 0; k < runs.length; k++) {
    const r = (first + k) % runs.length;
    // A run counted on past the loop's end, after the first plant
    const shift = isLoop && r < first ? frames : 0;
    const start = runs[r][0] + shift;
    const end = runs[r][1] + shift;
    const last = contacts[contacts.length - 1];
    if (plants[r] || !last || start - last[1] > maxGap) contacts.push([start, end]);
    else last[1] = end;
  }
  // Joined round a whole loop: down throughout
  for (const contact of contacts) {
    if (isLoop && contact[1] - contact[0] >= frames - 1) {
      contact[0] = 0;
      contact[1] = frames;
    }
  }
  return contacts;
};

/** The feet's markers of a document's clips (all, or those named), by plant time */
export const findSyncMarkers = (
  doc: Document,
  feet: { footL: string; footR: string },
  opts: { clips?: readonly string[]; fps?: number } = {}
): ClipMarkers[] => {
  const fps = opts.fps ?? 60;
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
    const isLoop = clip.getName().endsWith('_Loop');
    const { duration, tracks } = sampleFootTracks(clip, footNodes, fps, isLoop);
    const plants = tracks.map((track) => findFootPlants(track, isLoop));
    const frames = Math.round(duration * fps);
    // A frame's time, a loop's past its end wrapped (its last, the whole clip's end, kept)
    const toTime = (frame: number) =>
      +((isLoop && frame > frames ? frame - frames : frame) / fps).toFixed(3);
    const contacts = tracks
      .flatMap((track, foot) =>
        findFootContacts(track, isLoop, Math.round(MAX_JOIN_GAP * fps)).map(([start, end]) => ({
          name: foot ? 'footR' : 'footL',
          start: toTime(start),
          end: toTime(end),
        }))
      )
      .sort((a, b) => a.start - b.start);
    // Both feet down at a ONCE clip's start: a standing pose, not a step
    if (!isLoop && plants.every((frames) => frames[0] === 0)) {
      for (const frames of plants) frames.shift();
    }
    const markers = plants
      .flatMap((frames, foot) =>
        frames.map((frame) => ({ name: foot ? 'footR' : 'footL', time: +(frame / fps).toFixed(3) }))
      )
      .sort((a, b) => a.time - b.time);
    return { clip: clip.getName(), duration: +duration.toFixed(3), isLoop, markers, contacts };
  });
};

const readArgs = (argv: string[]) => {
  const args = {
    file: '',
    rig: '',
    clips: undefined as string[] | undefined,
    fps: 60,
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
