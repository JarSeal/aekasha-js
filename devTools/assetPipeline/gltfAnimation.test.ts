import {
  Document,
  Logger,
  NodeIO,
  type Accessor,
  type AnimationChannel,
  type Node,
} from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { CUBIC_BAKE_RATE, optimizeGLTFAnimations } from './gltfAnimation';
import { BUILTIN_DEFAULTS, type ResolvedAnimationSettings } from './settings';

// p381 Phase 1: a tiny rig (root → hips → spine) with clips sampled at 30 fps, every channel
// keyed, as the library's Blender exports are (p381 Phase 0)

const FPS = 30;
const SPINE_REST: [number, number, number] = [0, 0.2, 0];
// 30° about x
const SPINE_BENT: [number, number, number, number] = [
  Math.sin(Math.PI / 12),
  0,
  0,
  Math.cos(Math.PI / 12),
];

type Track = {
  node: string;
  path: 'translation' | 'rotation' | 'scale';
  value: (t: number) => number[];
};

const createRig = () => {
  const doc = new Document().setLogger(new Logger(Logger.Verbosity.SILENT));
  const buffer = doc.createBuffer();
  const scene = doc.createScene('Scene');
  doc.getRoot().setDefaultScene(scene);
  const root = doc.createNode('root');
  const hips = doc.createNode('hips').setTranslation([0, 1, 0]);
  const spine = doc.createNode('spine').setTranslation(SPINE_REST);
  scene.addChild(root);
  root.addChild(hips);
  hips.addChild(spine);
  const nodes: Record<string, Node> = { root, hips, spine };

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

/** A walk: the root moves 1.3 m along +z in a second, the hips sway, the spine is bent all along */
const addWalk = (rig: ReturnType<typeof createRig>) =>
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

const run = async (doc: Document, settings: Partial<ResolvedAnimationSettings> = {}) => {
  const warnings: string[] = [];
  const stats = await optimizeGLTFAnimations(
    doc,
    { ...BUILTIN_DEFAULTS.animation, ...settings },
    (message) => warnings.push(message)
  );
  return { stats, warnings };
};

const findClip = (doc: Document, name: string) =>
  doc
    .getRoot()
    .listAnimations()
    .find((animation) => animation.getName() === name)!;

const describeChannel = (channel: AnimationChannel) =>
  `${channel.getTargetNode()?.getName()}.${channel.getTargetPath()}`;

const listChannels = (doc: Document, clip: string) =>
  findClip(doc, clip).listChannels().map(describeChannel).sort();

const findChannel = (doc: Document, clip: string, name: string) =>
  findClip(doc, clip)
    .listChannels()
    .find((channel) => describeChannel(channel) === name)!;

const getTimes = (channel: AnimationChannel) =>
  Array.from(channel.getSampler()!.getInput()!.getArray() as ArrayLike<number>);

const getValues = (channel: AnimationChannel) =>
  Array.from(channel.getSampler()!.getOutput()!.getArray() as ArrayLike<number>);

const round = (values: number[]) => values.map((value) => +value.toFixed(5) || 0);

/** A LINEAR channel's value at a time: its keys interpolated (a rotation normalized after) */
const sample = (channel: AnimationChannel, time: number) => {
  const times = getTimes(channel);
  const values = getValues(channel);
  const size = values.length / times.length;
  const next = Math.max(
    1,
    times.findIndex((t) => t >= time - 1e-6)
  );
  const s = Math.min(1, Math.max(0, (time - times[next - 1]) / (times[next] - times[next - 1])));
  const value = Array.from(
    { length: size },
    (_, i) => values[(next - 1) * size + i] * (1 - s) + values[next * size + i] * s
  );
  const length = channel.getTargetPath() === 'rotation' ? Math.hypot(...value) : 1;
  return value.map((v) => v / length);
};

describe('optimizeGLTFAnimations', () => {
  it('drops the tracks constant at rest, keeps a constant one off its rest, and resamples', async () => {
    const rig = createRig();
    addWalk(rig);
    const { stats } = await run(rig.doc);
    expect(listChannels(rig.doc, 'Walk_Loop')).toEqual([
      'hips.rotation',
      'root.translation',
      'spine.rotation',
    ]);
    expect(stats.channels).toEqual({ in: 9, out: 3, constant: 6 });
    // The root's straight line and the held bend need their ends only; the sway every frame
    const rootMove = findChannel(rig.doc, 'Walk_Loop', 'root.translation');
    expect(round(getTimes(rootMove))).toEqual([0, 1]);
    expect(round(getValues(rootMove))).toEqual([0, 0, 0, 0, 0, 1.3]);
    expect(round(getValues(findChannel(rig.doc, 'Walk_Loop', 'spine.rotation')))).toEqual(
      round([...SPINE_BENT, ...SPINE_BENT])
    );
    // The sway keeps the keys its neighbours don't interpolate to: every frame plays as before
    const sway = findChannel(rig.doc, 'Walk_Loop', 'hips.rotation');
    expect(getTimes(sway).length).toBeGreaterThan(FPS / 2);
    for (let frame = 0; frame <= FPS; frame++) {
      const half = 0.1 * Math.sin((2 * Math.PI * frame) / FPS);
      const expected = [0, Math.sin(half), 0, Math.cos(half)];
      sample(sway, frame / FPS).forEach((v, i) => expect(v).toBeCloseTo(expected[i], 4));
    }
    expect(stats.keyframes).toEqual({ in: 9 * (FPS + 1), out: 2 + 2 + getTimes(sway).length });
    expect(stats.bytes.out).toBeLessThan(stats.bytes.in / 4);
  });

  it('shares equal accessors between samplers, and disposes the ones no sampler uses', async () => {
    const rig = createRig();
    const unused = rig.doc.createAccessor('unused').setType('SCALAR').setArray(new Float32Array(3));
    addWalk(rig);
    await run(rig.doc);
    // Both two-key tracks span the clip: one time accessor
    const rootMove = findChannel(rig.doc, 'Walk_Loop', 'root.translation');
    const bend = findChannel(rig.doc, 'Walk_Loop', 'spine.rotation');
    expect(rootMove.getSampler()!.getInput()).toBe(bend.getSampler()!.getInput());
    const samplerAccessors = new Set<Accessor>(
      findClip(rig.doc, 'Walk_Loop')
        .listSamplers()
        .flatMap((sampler) => [sampler.getInput()!, sampler.getOutput()!])
    );
    // The samplers' accessors and the file's own unused one, nothing else
    expect(new Set(rig.doc.getRoot().listAccessors())).toEqual(
      new Set([...samplerAccessors, unused])
    );
    expect(findClip(rig.doc, 'Walk_Loop').listSamplers()).toHaveLength(3);
  });

  it('keeps one channel of a clip at rest, so the clip keeps its duration', async () => {
    const rig = createRig();
    rig.addClip('A_TPose', 5, rig.restTracks());
    const { stats } = await run(rig.doc);
    const channels = findClip(rig.doc, 'A_TPose').listChannels();
    expect(channels).toHaveLength(1);
    expect(round(getTimes(channels[0]))).toEqual([0, +(5 / FPS).toFixed(5)]);
    expect(stats.channels.constant).toBe(8);
  });

  it('keeps a channel whose end the others need: the clip keeps its range', async () => {
    const rig = createRig();
    const clip = addWalk(rig);
    // The only animated track ends early: a constant one still spans the clip
    const sway = clip.listChannels().find((c) => describeChannel(c) === 'hips.rotation')!;
    const input = sway.getSampler()!.getInput()!;
    const shortTimes = Array.from(input.getArray() as ArrayLike<number>).map((t) => t / 2);
    sway
      .getSampler()!
      .setInput(rig.doc.createAccessor().setType('SCALAR').setArray(new Float32Array(shortTimes)));
    for (const channel of clip.listChannels()) {
      if (['root.translation', 'spine.rotation'].includes(describeChannel(channel))) {
        channel.getSampler()!.dispose();
        channel.dispose();
      }
    }
    await run(rig.doc);
    const range = findClip(rig.doc, 'Walk_Loop').listChannels().flatMap(getTimes);
    expect(Math.max(...range)).toBeCloseTo(1, 5);
  });

  it('counts a negated quaternion at rest as at rest', async () => {
    const rig = createRig();
    rig.nodes.hips.setRotation(SPINE_BENT);
    rig.addClip('Idle_Loop', 2, [
      { node: 'hips', path: 'rotation', value: () => SPINE_BENT.map((v) => -v) },
      { node: 'root', path: 'translation', value: (t) => [t, 0, 0] },
    ]);
    await run(rig.doc);
    expect(listChannels(rig.doc, 'Idle_Loop')).toEqual(['root.translation']);
  });

  it('keeps the clips the keep-list names or matches, and warns for an entry matching none', async () => {
    const rig = createRig();
    addWalk(rig);
    rig.addClip('Walk_Back_Loop', 4, rig.restTracks());
    rig.addClip('Idle_Loop', 4, rig.restTracks());
    rig.addClip('Jump_Start', 4, rig.restTracks());
    const { stats, warnings } = await run(rig.doc, {
      keep: ['Walk_*', 'Jump_Start', 'Swim_Loop'],
      stripConstantTracks: false,
      resample: false,
    });
    expect(
      rig.doc
        .getRoot()
        .listAnimations()
        .map((a) => a.getName())
    ).toEqual(['Walk_Loop', 'Walk_Back_Loop', 'Jump_Start']);
    expect(stats.clips).toEqual({ in: 4, out: 3, dropped: ['Idle_Loop'] });
    expect(warnings).toEqual([
      expect.stringContaining('animation.keep: "Swim_Loop" matches no clip ("Walk_Loop"'),
    ]);
    // The dropped clip's samplers and accessors are gone with it
    const used = new Set(
      rig.doc
        .getRoot()
        .listAnimations()
        .flatMap((a) => a.listSamplers())
        .flatMap((sampler) => [sampler.getInput(), sampler.getOutput()])
    );
    expect(
      rig.doc
        .getRoot()
        .listAccessors()
        .every((accessor) => used.has(accessor))
    ).toBe(true);
  });

  it('bakes a CUBICSPLINE sampler into LINEAR keys on the spline, a rotation normalized', async () => {
    const rig = createRig();
    const { doc, buffer } = rig;
    const accessor = (type: 'SCALAR' | 'VEC3' | 'VEC4', values: number[]) =>
      doc.createAccessor().setType(type).setArray(new Float32Array(values)).setBuffer(buffer);
    // Two keys a second apart: z from 0 to 1, out-tangent 3 at the first key, in-tangent 0 at the
    // second; a rotation about y from 0 to 90° with zero tangents
    const move = doc
      .createAnimationSampler()
      .setInterpolation('CUBICSPLINE')
      .setInput(accessor('SCALAR', [0, 1]))
      .setOutput(accessor('VEC3', [0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 1, 0, 0, 0]));
    const s = Math.SQRT1_2;
    const turn = doc
      .createAnimationSampler()
      .setInterpolation('CUBICSPLINE')
      .setInput(accessor('SCALAR', [0, 1]))
      .setOutput(
        accessor('VEC4', [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, s, 0, s, 0, 0, 0, 0])
      );
    const clip = doc.createAnimation('Jump_Start').addSampler(move).addSampler(turn);
    clip.addChannel(
      doc
        .createAnimationChannel()
        .setTargetNode(rig.nodes.root)
        .setTargetPath('translation')
        .setSampler(move)
    );
    clip.addChannel(
      doc
        .createAnimationChannel()
        .setTargetNode(rig.nodes.hips)
        .setTargetPath('rotation')
        .setSampler(turn)
    );

    const { stats } = await run(doc, { resample: false, stripConstantTracks: false });
    expect(stats.cubicBaked).toBe(2);
    const moveChannel = findChannel(doc, 'Jump_Start', 'root.translation');
    expect(moveChannel.getSampler()!.getInterpolation()).toBe('LINEAR');
    const times = getTimes(moveChannel);
    expect(times).toHaveLength(CUBIC_BAKE_RATE + 1);
    expect(times[CUBIC_BAKE_RATE]).toBe(1);
    // Hermite at s = 0.5: h00·0 + h10·3 + h01·1 + h11·0 = 0.125·3 + 0.5
    const z = getValues(moveChannel).filter((_, i) => i % 3 === 2);
    expect(z[0]).toBe(0);
    expect(z[CUBIC_BAKE_RATE / 2]).toBeCloseTo(0.875, 5);
    expect(z[CUBIC_BAKE_RATE]).toBe(1);
    const rotations = getValues(findChannel(doc, 'Jump_Start', 'hips.rotation'));
    for (let i = 0; i < rotations.length; i += 4) {
      expect(Math.hypot(...rotations.slice(i, i + 4))).toBeCloseTo(1, 5);
    }
  });

  it('changes only the shared accessors with every option off, and writes a file that reads back', async () => {
    const rig = createRig();
    addWalk(rig);
    const { stats } = await run(rig.doc, {
      keep: null,
      stripConstantTracks: false,
      resample: false,
      cubicToLinear: false,
    });
    expect(stats).toMatchObject({
      clips: { in: 1, out: 1, dropped: [] },
      channels: { in: 9, out: 9, constant: 0 },
      keyframes: { in: 9 * (FPS + 1), out: 9 * (FPS + 1) },
      cubicBaked: 0,
    });
    // The three bones' rest scales are equal bytes: one accessor
    expect(stats.bytes.in - stats.bytes.out).toBe(2 * (FPS + 1) * 3 * 4);
    await run(rig.doc);
    const io = new NodeIO();
    const read = await io.readBinary(await io.writeBinary(rig.doc));
    expect(listChannels(read, 'Walk_Loop')).toEqual([
      'hips.rotation',
      'root.translation',
      'spine.rotation',
    ]);
  });
});
