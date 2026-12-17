import { Document, Logger, type Node } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { findSyncMarkers } from './findSyncMarkers';

// The GLB's sampling and the heuristic through it; the heuristic's own cases are
// src/_engine/features/animation/debug/editor/_dbg__FootPlants.test.ts'

const KEY_RATE = 30;

/** A document of two feet under a root, and a way to key clips on them */
const createFeet = () => {
  const doc = new Document().setLogger(new Logger(Logger.Verbosity.SILENT));
  const buffer = doc.createBuffer();
  const scene = doc.createScene('Scene');
  const root = doc.createNode('root');
  const footL = doc.createNode('foot_l');
  const footR = doc.createNode('foot_r');
  scene.addChild(root);
  root.addChild(footL).addChild(footR);
  /** A clip keying each foot's translation from a function of time */
  const addClip = (
    name: string,
    duration: number,
    tracks: [Node, (t: number) => [number, number, number]][]
  ) => {
    const clip = doc.createAnimation(name);
    const keys = Math.round(duration * KEY_RATE) + 1;
    const times = Float32Array.from({ length: keys }, (_, k) => k / KEY_RATE);
    const input = doc.createAccessor().setType('SCALAR').setArray(times).setBuffer(buffer);
    for (const [node, at] of tracks) {
      const values = new Float32Array(keys * 3);
      times.forEach((t, k) => values.set(at(t), k * 3));
      const output = doc.createAccessor().setType('VEC3').setArray(values).setBuffer(buffer);
      const sampler = doc
        .createAnimationSampler()
        .setInput(input)
        .setOutput(output)
        .setInterpolation('LINEAR');
      clip.addSampler(sampler);
      clip.addChannel(
        doc
          .createAnimationChannel()
          .setTargetNode(node)
          .setTargetPath('translation')
          .setSampler(sampler)
      );
    }
  };
  return { doc, footL, footR, addClip };
};

/** A step: down and still for half the cycle from `downAt`, then swung a metre on, 10 cm up */
const stepping =
  (downAt: number, side: number) =>
  (t: number): [number, number, number] => {
    const phase = (((t - downAt) % 1) + 1) % 1;
    const strides = Math.floor(t - downAt);
    const swing = phase < 0.5 ? 0 : (phase - 0.5) / 0.5;
    const lift = phase < 0.5 ? 0 : 0.1 * Math.sin(Math.PI * swing) + 0.05;
    return [side * 0.1, lift, strides + swing];
  };

describe('findSyncMarkers', () => {
  it("a walk loop's plants: each foot at its contact's first frame", () => {
    const { doc, footL, footR, addClip } = createFeet();
    addClip('Walk_Loop', 1, [
      [footL, stepping(0, 1)],
      [footR, stepping(0.5, -1)],
    ]);
    expect(findSyncMarkers(doc, { footL: 'foot_l', footR: 'foot_r' })).toEqual([
      {
        clip: 'Walk_Loop',
        duration: 1,
        isLoop: true,
        markers: [
          { name: 'footL', time: 0 },
          { name: 'footR', time: 0.5 },
        ],
        // Each down until the frame before its swing
        contacts: [
          { name: 'footL', start: 0, end: 0.483 },
          { name: 'footR', start: 0.5, end: 0.983 },
        ],
      },
    ]);
  });

  it("a loop's contact running on past its end ends before it starts; an idle's is the whole clip", () => {
    const { doc, footL, footR, addClip } = createFeet();
    addClip('Walk_Loop', 1, [
      [footL, stepping(0.8, 1)],
      [footR, stepping(0.3, -1)],
    ]);
    addClip('Idle_Loop', 1, [
      [footL, () => [0.1, 0, 0]],
      [footR, () => [-0.1, 0, 0]],
    ]);
    const [walk, idle] = findSyncMarkers(doc, { footL: 'foot_l', footR: 'foot_r' });
    expect(walk.contacts).toEqual([
      { name: 'footR', start: 0.3, end: 0.783 },
      { name: 'footL', start: 0.8, end: 0.283 },
    ]);
    expect(idle.contacts).toEqual([
      { name: 'footL', start: 0, end: 1 },
      { name: 'footR', start: 0, end: 1 },
    ]);
  });

  it("a stop: a foot down at its start is marked at 0 (not both: standing); an idle's still feet aren't", () => {
    const { doc, footL, footR, addClip } = createFeet();
    addClip('Walk_Stop', 1, [
      [footL, () => [0.1, 0, 0]],
      [footR, (t) => (t < 0.3 ? [-0.1, 0.1, t] : [-0.1, 0, 0.3])],
    ]);
    addClip('Walk_Start', 1, [
      [footL, (t) => (t < 0.39 ? [0.1, 0, 0] : t < 0.69 ? [0.1, 0.1, t - 0.4] : [0.1, 0, 0.3])],
      [footR, () => [-0.1, 0, 0]],
    ]);
    addClip('Idle_Loop', 1, [
      [footL, () => [0.1, 0, 0]],
      [footR, () => [-0.1, 0, 0]],
    ]);
    const [stop, start, idle] = findSyncMarkers(doc, { footL: 'foot_l', footR: 'foot_r' });
    expect(stop.isLoop).toBe(false);
    expect(stop.markers).toEqual([
      { name: 'footL', time: 0 },
      { name: 'footR', time: 0.3 },
    ]);
    // Both feet's contacts, standing ones too: down throughout, and the right from its landing
    expect(stop.contacts).toEqual([
      { name: 'footL', start: 0, end: 1 },
      { name: 'footR', start: 0.3, end: 1 },
    ]);
    expect(start.markers).toEqual([{ name: 'footL', time: 0.7 }]);
    expect(start.contacts).toEqual([
      { name: 'footL', start: 0, end: 0.367 },
      { name: 'footR', start: 0, end: 1 },
      { name: 'footL', start: 0.7, end: 1 },
    ]);
    expect(idle.markers).toEqual([]);
  });

  it('a foot the file lacks is an error', () => {
    const { doc } = createFeet();
    expect(() => findSyncMarkers(doc, { footL: 'foot_l', footR: 'foot.R' })).toThrow(
      'no node "foot.R" in the file'
    );
  });
});
