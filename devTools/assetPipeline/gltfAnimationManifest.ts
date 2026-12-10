import type { Accessor, Animation, AnimationChannel, Document, Node } from '@gltf-transform/core';
import {
  ANIMATION_MANIFEST_FORMAT_VERSION,
  type AnimationManifest,
  type AnimationManifestClip,
} from '../../src/_engine/schemas/AnimationManifestSchema';

/**
 * The animation manifest (p380 D5, p381 Phase 1, `AnimationManifestSchema`): a GLB's skeletons and
 * clips as the written file has them, built on the encode's final document (node indices are the
 * output's: the merge removes nodes, the quantization adds pivots). The clips' frame rates are
 * read from the source first (`readClipFrameRates`): `resample` leaves no regular spacing.
 */

/** Each clip's source key rate, by its animation (`readClipFrameRates`) */
export type ClipFrameRates = Map<Animation, number | null>;

/** Rounded, without a negative zero */
const round = (value: number, digits: number) => +value.toFixed(digits) || 0;

const roundAll = <T extends number[]>(values: T, digits: number) =>
  values.map((value) => round(value, digits)) as T;

const listInputs = (animation: Animation) =>
  new Set(
    animation
      .listSamplers()
      .map((sampler) => sampler.getInput())
      .filter((input): input is Accessor => !!input && input.getCount() > 0)
  );

/**
 * A rate near a whole number is that number (float32 times are noisy: 1/30 s steps read as
 * 30.001 per second), else rounded to 3 decimals
 */
const toFrameRate = (rate: number) =>
  Math.abs(rate - Math.round(rate)) < 0.01 ? Math.round(rate) : round(rate, 3);

/**
 * Each clip's key rate: the most common rate between consecutive keys over its samplers (each
 * binned to 0.01 per second; a tie to the higher rate), null for a clip of single keys. Read
 * before the animation step, which leaves no regular spacing.
 */
export const readClipFrameRates = (doc: Document): ClipFrameRates => {
  const rates: ClipFrameRates = new Map();
  for (const animation of doc.getRoot().listAnimations()) {
    const counts = new Map<number, number>();
    for (const input of listInputs(animation)) {
      const times = input.getArray()!;
      for (let i = 1; i < times.length; i++) {
        const interval = Number(times[i]) - Number(times[i - 1]);
        if (!(interval > 1e-6)) continue;
        const rate = Math.round(100 / interval) / 100;
        counts.set(rate, (counts.get(rate) ?? 0) + 1);
      }
    }
    let best: number | null = null;
    let bestCount = 0;
    for (const [rate, count] of counts) {
      if (count > bestCount || (count === bestCount && best !== null && rate > best)) {
        best = rate;
        bestCount = count;
      }
    }
    rates.set(animation, best === null ? null : toFrameRate(best));
  }
  return rates;
};

/** A TRS default, as glTF has it */
const DEFAULT_TRANSLATION = [0, 0, 0];
const DEFAULT_ROTATION = [0, 0, 0, 1];
const DEFAULT_SCALE = [1, 1, 1];
/** gltf-transform's writer's tolerance (its `MathUtils.eq` default, 4.5.1) */
const WRITE_TOLERANCE = 1e-5;

/**
 * A node's translation, rotation or scale as the written file has it: gltf-transform's writer
 * leaves one out when every component is within 1e-5 of its default (4.5.1's `NodeIO`, writing
 * `json.nodes`: re-check on a gltf-transform update), so a reader of the file gets the default.
 * MPFB's `root` has a scale of (1, 0.99999994, 0.9999962) in its source and none in the output
 */
const asWritten = <T extends number[]>(values: T, defaults: number[]): T =>
  values.every((value, i) => Math.abs(value - defaults[i]) <= WRITE_TOLERANCE)
    ? (defaults.slice() as T)
    : values;

const getDepth = (node: Node) => {
  let depth = 0;
  for (let parent = node.getParentNode(); parent; parent = parent.getParentNode()) depth++;
  return depth;
};

/** A channel's key values (a cubic one's values, without its tangents) */
const readKeyValues = (channel: AnimationChannel) => {
  const sampler = channel.getSampler();
  const input = sampler?.getInput();
  const output = sampler?.getOutput();
  if (!sampler || !input || !output) return [];
  const stride = sampler.getInterpolation() === 'CUBICSPLINE' ? 3 : 1;
  const offset = stride === 3 ? 1 : 0;
  const values: number[][] = [];
  for (let k = 0; k < input.getCount(); k++)
    values.push(output.getElement(k * stride + offset, []));
  return values;
};

/** The yaw (twist about y) of `q` relative to `from`: `q × from⁻¹`'s, in (−2π, 2π] */
const getRelativeYaw = (q: number[], from: number[]) => {
  const [ax, ay, az, aw] = q;
  const [bx, by, bz, bw] = [-from[0], -from[1], -from[2], from[3]];
  const y = aw * by - ax * bz + ay * bw + az * bx;
  const w = aw * bw - ax * bx - ay * by - az * bz;
  return 2 * Math.atan2(y, w);
};

/** An angle difference in (−π, π] */
const wrapAngle = (angle: number) => {
  const wrapped = angle - 2 * Math.PI * Math.floor((angle + Math.PI) / (2 * Math.PI));
  return wrapped === -Math.PI ? Math.PI : wrapped;
};

/**
 * What a clip does to the root node: its translation's change and ground path from key to key
 * (the keys are `LINEAR`), and its rotation's yaw from key to key, each step the shorter way as
 * playback interpolates it. A missing track does nothing.
 */
const getRootMotion = (
  channels: AnimationChannel[],
  duration: number
): NonNullable<AnimationManifestClip['rootMotion']> => {
  const translation = channels.find((channel) => channel.getTargetPath() === 'translation');
  const rotation = channels.find((channel) => channel.getTargetPath() === 'rotation');
  const positions = translation ? readKeyValues(translation) : [];
  let distance = 0;
  for (let k = 1; k < positions.length; k++) {
    distance += Math.hypot(
      positions[k][0] - positions[k - 1][0],
      positions[k][2] - positions[k - 1][2]
    );
  }
  const first = positions[0] ?? [0, 0, 0];
  const last = positions[positions.length - 1] ?? first;
  const rotations = rotation ? readKeyValues(rotation) : [];
  let turn = 0;
  for (let k = 1; k < rotations.length; k++) {
    turn += wrapAngle(
      getRelativeYaw(rotations[k], rotations[0]) - getRelativeYaw(rotations[k - 1], rotations[0])
    );
  }
  return {
    delta: roundAll([last[0] - first[0], last[1] - first[1], last[2] - first[2]], 4),
    distance: round(distance, 4),
    speed: duration > 0 ? round(distance / duration, 4) : 0,
    turn: round(turn, 4),
  };
};

const describeClip = (
  animation: Animation,
  rootNode: Node | undefined,
  frameRate: number | null
): AnimationManifestClip => {
  let start = Infinity;
  let end = -Infinity;
  for (const input of listInputs(animation)) {
    start = Math.min(start, Number(input.getArray()![0]));
    end = Math.max(end, Number(input.getArray()![input.getCount() - 1]));
  }
  if (start === Infinity) start = end = 0;
  const duration = round(end - start, 6);
  const channels = animation.listChannels();
  const rootChannels = channels.filter((channel) => channel.getTargetNode() === rootNode);
  return {
    name: animation.getName(),
    duration,
    ...(round(start, 6) !== 0 ? { start: round(start, 6) } : {}),
    frameRate,
    frames: frameRate ? Math.round(duration * frameRate) : 0,
    tracks: channels.length,
    ...(rootNode ? { rootMotion: getRootMotion(rootChannels, duration) } : {}),
  };
};

/**
 * The manifest of a document with skins or animations (null without either), as it will be
 * written: its node indices are `root.listNodes()`' (the order NodeIO writes them in), and a
 * rest translation, rotation or scale NodeIO leaves out (within 1e-5 of its default) is the
 * default.
 * @param frameRates The clips' source key rates (`readClipFrameRates`); a clip without one gets
 * its rate from the document as it is
 */
export const buildAnimationManifest = (
  doc: Document,
  frameRates: ClipFrameRates = new Map()
): AnimationManifest | null => {
  const root = doc.getRoot();
  const skins = root.listSkins().filter((skin) => skin.listJoints().length);
  const animations = root.listAnimations();
  if (!skins.length && !animations.length) return null;

  const animated = animations.flatMap((animation) =>
    animation
      .listChannels()
      .map((channel) => channel.getTargetNode())
      .filter((node): node is Node => !!node)
  );
  const included = new Set<Node>();
  const include = (node: Node) => {
    for (let n: Node | null = node; n && !included.has(n); n = n.getParentNode()) included.add(n);
  };
  for (const skin of skins) skin.listJoints().forEach(include);
  animated.forEach(include);

  const fileNodes = root.listNodes();
  const fileIndices = new Map(fileNodes.map((node, index) => [node, index]));
  const nodes = fileNodes.filter((node) => included.has(node));
  const indices = new Map(nodes.map((node, index) => [node, index]));
  const toIndex = (node: Node | null | undefined) => (node ? indices.get(node) ?? -1 : -1);

  const skinEntries = skins.map((skin) => {
    const joints = skin.listJoints();
    const jointSet = new Set(joints);
    const skeleton = skin.getSkeleton();
    const rootJoint =
      (skeleton && jointSet.has(skeleton) ? skeleton : undefined) ??
      joints.find((joint) => !jointSet.has(joint.getParentNode() as Node)) ??
      joints[0];
    return { name: skin.getName(), joints: joints.map(toIndex), root: toIndex(rootJoint) };
  });

  // The first skin's root joint, else the shallowest animated node (the first in file order)
  let rootNode: Node | undefined = skinEntries.length ? nodes[skinEntries[0].root] : undefined;
  if (!rootNode && animated.length) {
    const byDepth = [...new Set(animated)].sort(
      (a, b) => getDepth(a) - getDepth(b) || fileIndices.get(a)! - fileIndices.get(b)!
    );
    rootNode = byDepth[0];
  }

  const ownRates = animations.some((animation) => !frameRates.has(animation))
    ? readClipFrameRates(doc)
    : frameRates;
  return {
    version: ANIMATION_MANIFEST_FORMAT_VERSION,
    nodes: nodes.map((node) => ({
      name: node.getName(),
      index: fileIndices.get(node)!,
      parent: toIndex(node.getParentNode()),
      translation: roundAll(asWritten(node.getTranslation(), DEFAULT_TRANSLATION), 6),
      rotation: roundAll(asWritten(node.getRotation(), DEFAULT_ROTATION), 6),
      scale: roundAll(asWritten(node.getScale(), DEFAULT_SCALE), 6),
    })),
    skins: skinEntries,
    root: toIndex(rootNode),
    clips: animations.map((animation) =>
      describeClip(
        animation,
        rootNode,
        frameRates.has(animation)
          ? (frameRates.get(animation) as number | null)
          : ownRates.get(animation) ?? null
      )
    ),
  };
};
