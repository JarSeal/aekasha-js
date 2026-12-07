import { createHash } from 'crypto';
import {
  Accessor,
  AnimationChannel,
  Root,
  type Animation,
  type AnimationSampler,
  type Document,
} from '@gltf-transform/core';
import { resample } from '@gltf-transform/functions';
import { globToRegExp } from './glob';
import type { GLTFAnimationStats } from './gltfAnimationOptions';
import { resampleBounded } from './gltfResample';
import type { ResolvedAnimationSettings } from './settings';

/**
 * A GLB's animation step (p381 Phase 1, `optimize.animation`): the keep-list, the cubic bake, the
 * constant-track strip and gltf-transform's `resample` (with our error-bounded reduction,
 * `gltfResample.ts`), in that order, then the samplers'
 * accessors shared where their bytes are equal. Each clip keeps its time range, so its duration
 * is the source's.
 */

/** How far a value may be from another to count as equal: resample's own default */
export const ANIMATION_TOLERANCE = 1e-4;

/** Keyframes per second a `CUBICSPLINE` sampler is baked at between its own keys */
export const CUBIC_BAKE_RATE = 60;

/** Times closer than this are the same (a clip's range against its channels') */
const TIME_EPSILON = 1e-5;

const readFloats = (accessor: Accessor) => {
  const size = accessor.getElementSize();
  const floats = new Float32Array(accessor.getCount() * size);
  const element: number[] = [];
  for (let i = 0; i < accessor.getCount(); i++)
    floats.set(accessor.getElement(i, element), i * size);
  return floats;
};

const listSamplers = (doc: Document) =>
  doc
    .getRoot()
    .listAnimations()
    .flatMap((animation) => animation.listSamplers());

const listSamplerAccessors = (doc: Document) => {
  const accessors = new Set<Accessor>();
  for (const sampler of listSamplers(doc)) {
    const input = sampler.getInput();
    const output = sampler.getOutput();
    if (input) accessors.add(input);
    if (output) accessors.add(output);
  }
  return accessors;
};

const countKeyframes = (doc: Document) =>
  listSamplers(doc).reduce((sum, sampler) => sum + (sampler.getInput()?.getCount() ?? 0), 0);

const countChannels = (doc: Document) =>
  doc
    .getRoot()
    .listAnimations()
    .reduce((sum, animation) => sum + animation.listChannels().length, 0);

const sumBytes = (accessors: Iterable<Accessor>) =>
  [...accessors].reduce((sum, accessor) => sum + accessor.getByteLength(), 0);

const disposeAnimation = (animation: Animation) => {
  for (const channel of animation.listChannels()) channel.dispose();
  for (const sampler of animation.listSamplers()) sampler.dispose();
  animation.dispose();
};

/** Removes the clips no keep-list entry matches; warns for an entry that matches none */
const applyKeepList = (doc: Document, keep: string[], warn: (message: string) => void) => {
  const patterns = keep.map((entry) => ({ entry, regExp: globToRegExp(entry), isUsed: false }));
  const dropped: string[] = [];
  const names = doc
    .getRoot()
    .listAnimations()
    .map((animation) => animation.getName());
  for (const animation of doc.getRoot().listAnimations()) {
    const matches = patterns.filter((pattern) => pattern.regExp.test(animation.getName()));
    for (const pattern of matches) pattern.isUsed = true;
    if (matches.length) continue;
    dropped.push(animation.getName());
    disposeAnimation(animation);
  }
  for (const { entry, isUsed } of patterns) {
    if (isUsed) continue;
    const listed = names.slice(0, 8).map((name) => `"${name}"`);
    const more = names.length > 8 ? `, … (${names.length})` : '';
    warn(`animation.keep: "${entry}" matches no clip (${listed.join(', ')}${more})`);
  }
  return dropped;
};

/**
 * Bakes a `CUBICSPLINE` sampler into `LINEAR` keyframes: each interval sampled
 * {@link CUBIC_BAKE_RATE} times a second (at least once), its own keys kept, the Hermite spline
 * of glTF's appendix C; a rotation is normalized after.
 */
const bakeCubicSampler = (doc: Document, sampler: AnimationSampler, isRotation: boolean) => {
  const input = sampler.getInput();
  const output = sampler.getOutput();
  if (!input || !output) return;
  const times = readFloats(input);
  const values = readFloats(output);
  const count = times.length;
  const size = values.length / (count * 3);
  const outTimes: number[] = [];
  const outValues: number[] = [];
  const element = new Array<number>(size);
  const push = (time: number) => {
    if (isRotation) {
      const length = Math.hypot(...element) || 1;
      for (let i = 0; i < size; i++) element[i] /= length;
    }
    outTimes.push(time);
    outValues.push(...element);
  };
  // Key k's in-tangent, value and out-tangent start at these offsets
  const inTangent = (k: number) => 3 * k * size;
  const value = (k: number) => (3 * k + 1) * size;
  const outTangent = (k: number) => (3 * k + 2) * size;
  for (let k = 0; k < count - 1; k++) {
    const duration = times[k + 1] - times[k];
    const segments = Math.max(1, Math.ceil(duration * CUBIC_BAKE_RATE - TIME_EPSILON));
    for (let j = 0; j < segments; j++) {
      const s = j / segments;
      const s2 = s * s;
      const s3 = s2 * s;
      const h00 = 2 * s3 - 3 * s2 + 1;
      const h10 = (s3 - 2 * s2 + s) * duration;
      const h01 = -2 * s3 + 3 * s2;
      const h11 = (s3 - s2) * duration;
      for (let i = 0; i < size; i++) {
        element[i] =
          h00 * values[value(k) + i] +
          h10 * values[outTangent(k) + i] +
          h01 * values[value(k + 1) + i] +
          h11 * values[inTangent(k + 1) + i];
      }
      push(times[k] + s * duration);
    }
  }
  for (let i = 0; i < size; i++) element[i] = values[value(count - 1) + i];
  push(times[count - 1]);
  sampler
    .setInput(
      doc
        .createAccessor()
        .setType(Accessor.Type.SCALAR)
        .setArray(new Float32Array(outTimes))
        .setBuffer(input.getBuffer())
    )
    .setOutput(
      doc
        .createAccessor()
        .setType(output.getType())
        .setArray(new Float32Array(outValues))
        .setBuffer(output.getBuffer())
    )
    .setInterpolation('LINEAR');
};

/** A channel's rest value: its node's TRS, or its mesh's morph weights (zeros by default) */
const getRestValue = (channel: AnimationChannel, size: number): number[] | null => {
  const node = channel.getTargetNode();
  if (!node) return null;
  switch (channel.getTargetPath()) {
    case 'translation':
      return node.getTranslation();
    case 'rotation':
      return node.getRotation();
    case 'scale':
      return node.getScale();
    case 'weights': {
      const mesh = node.getMesh();
      if (!mesh) return null;
      const weights = node.getWeights().length ? node.getWeights() : mesh.getWeights();
      return weights.length === size ? weights : new Array<number>(size).fill(0);
    }
    default:
      return null;
  }
};

/**
 * Whether every key of a channel equals its node's rest value (a cubic one's tangents zero too):
 * dropped, it plays the same. A quaternion and its negation are the same rotation.
 */
const isConstantAtRest = (channel: AnimationChannel) => {
  const sampler = channel.getSampler();
  const input = sampler?.getInput();
  const output = sampler?.getOutput();
  if (!sampler || !input || !output) return false;
  const values = readFloats(output);
  const isCubic = sampler.getInterpolation() === 'CUBICSPLINE';
  const stride = isCubic ? 3 : 1;
  const size = values.length / (input.getCount() * stride);
  const rest = getRestValue(channel, size);
  if (!rest || rest.length !== size) return false;
  const isRotation = channel.getTargetPath() === 'rotation';
  for (let k = 0; k < input.getCount(); k++) {
    const offset = (k * stride + (isCubic ? 1 : 0)) * size;
    let sign = 1;
    if (isRotation) {
      let dot = 0;
      for (let i = 0; i < size; i++) dot += values[offset + i] * rest[i];
      sign = dot < 0 ? -1 : 1;
    }
    for (let i = 0; i < size; i++) {
      if (Math.abs(sign * values[offset + i] - rest[i]) > ANIMATION_TOLERANCE) return false;
    }
    if (!isCubic) continue;
    for (const tangent of [offset - size, offset + size]) {
      for (let i = 0; i < size; i++) {
        if (Math.abs(values[tangent + i]) > ANIMATION_TOLERANCE) return false;
      }
    }
  }
  return true;
};

const getChannelRange = (channel: AnimationChannel) => {
  const input = channel.getSampler()?.getInput();
  if (!input || !input.getCount()) return null;
  return { start: input.getScalar(0), end: input.getScalar(input.getCount() - 1) };
};

const getRange = (channels: AnimationChannel[]) => {
  let start = Infinity;
  let end = -Infinity;
  for (const channel of channels) {
    const range = getChannelRange(channel);
    if (!range) continue;
    start = Math.min(start, range.start);
    end = Math.max(end, range.end);
  }
  return { start, end };
};

/**
 * Drops each clip's channels that are constant at their rest value, but for the ones its other
 * channels need to keep the clip's time range (the widest first): a clip of rest poses keeps one.
 * Returns how many were dropped.
 */
const stripConstantTracks = (doc: Document) => {
  let dropped = 0;
  for (const animation of doc.getRoot().listAnimations()) {
    const channels = animation.listChannels();
    const range = getRange(channels);
    const constant = channels.filter(isConstantAtRest);
    const kept = channels.filter((channel) => !constant.includes(channel));
    const covers = () => {
      const keptRange = getRange(kept);
      return (
        keptRange.start <= range.start + TIME_EPSILON && keptRange.end >= range.end - TIME_EPSILON
      );
    };
    const width = (channel: AnimationChannel) => {
      const channelRange = getChannelRange(channel);
      return channelRange ? channelRange.end - channelRange.start : -1;
    };
    constant.sort((a, b) => width(b) - width(a));
    while (constant.length && !covers()) kept.push(constant.shift() as AnimationChannel);
    for (const channel of constant) {
      const sampler = channel.getSampler();
      channel.dispose();
      if (sampler && !sampler.listParents().some((parent) => parent instanceof AnimationChannel)) {
        sampler.dispose();
      }
      dropped++;
    }
  }
  return dropped;
};

const getAccessorHash = (accessor: Accessor) => {
  const array = accessor.getArray();
  const hash = createHash('sha1');
  hash.update(
    `${accessor.getType()}:${accessor.getComponentType()}:${accessor.getNormalized()}:${accessor.getBuffer()?.getName() ?? ''}:`
  );
  if (array) hash.update(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
  return hash.digest('hex');
};

/**
 * Points samplers with equal accessors at one copy: a source's shared times stay shared after
 * the bake and `resample`, which give each sampler its own.
 */
const shareSamplerAccessors = (doc: Document) => {
  const byHash = new Map<string, Accessor>();
  const share = (accessor: Accessor) => {
    const hash = getAccessorHash(accessor);
    const existing = byHash.get(hash);
    if (existing) return existing;
    byHash.set(hash, accessor);
    return accessor;
  };
  for (const sampler of listSamplers(doc)) {
    const input = sampler.getInput();
    const output = sampler.getOutput();
    if (input) sampler.setInput(share(input));
    if (output) sampler.setOutput(share(output));
  }
};

/**
 * Runs the step on a document with animations (`settings` resolved, the side on). Clips are
 * matched by name: a keep-list entry is a name or a glob (`globToRegExp`, `*` not crossing a `/`).
 * @param warn Called for a keep-list entry that matches no clip
 */
export const optimizeGLTFAnimations = async (
  doc: Document,
  settings: ResolvedAnimationSettings,
  warn: (message: string) => void
): Promise<GLTFAnimationStats> => {
  const root = doc.getRoot();
  const accessorsBefore = new Set(root.listAccessors());
  const accessorsIn = listSamplerAccessors(doc);
  const clipsIn = root.listAnimations().length;
  const channelsIn = countChannels(doc);
  const keyframesIn = countKeyframes(doc);

  // glTF's default: gltf-transform 4.5.1's AnimationSampler names its defaults
  // `getDefaultAttributes`, so a sampler made in code has none (the reader sets LINEAR), and
  // resample skips it
  for (const sampler of listSamplers(doc)) {
    if (!sampler.getInterpolation()) sampler.setInterpolation('LINEAR');
  }
  const dropped = settings.keep ? applyKeepList(doc, settings.keep, warn) : [];
  let cubicBaked = 0;
  if (settings.cubicToLinear) {
    for (const animation of root.listAnimations()) {
      for (const channel of animation.listChannels()) {
        const sampler = channel.getSampler();
        if (sampler?.getInterpolation() !== 'CUBICSPLINE') continue;
        bakeCubicSampler(doc, sampler, channel.getTargetPath() === 'rotation');
        cubicBaked++;
      }
    }
  }
  const constant = settings.stripConstantTracks ? stripConstantTracks(doc) : 0;
  if (settings.resample) {
    // Its cleanup would dedup every accessor of the file, the geometry's too; its own reduction
    // isn't error-bounded (`gltfResample.ts`)
    await doc.transform(
      resample({ tolerance: ANIMATION_TOLERANCE, cleanup: false, resample: resampleBounded })
    );
  }
  shareSamplerAccessors(doc);
  const accessorsOut = listSamplerAccessors(doc);
  // The source's sampler accessors no sampler uses any more, and the bake's and resample's
  // leftovers; the file's other unused accessors stay
  for (const accessor of root.listAccessors()) {
    if (accessorsOut.has(accessor)) continue;
    if (!accessorsIn.has(accessor) && accessorsBefore.has(accessor)) continue;
    if (!accessor.listParents().some((parent) => !(parent instanceof Root))) accessor.dispose();
  }

  return {
    clips: { in: clipsIn, out: root.listAnimations().length, dropped },
    channels: { in: channelsIn, out: countChannels(doc), constant },
    keyframes: { in: keyframesIn, out: countKeyframes(doc) },
    cubicBaked,
    bytes: { in: sumBytes(accessorsIn), out: sumBytes(accessorsOut) },
  };
};
