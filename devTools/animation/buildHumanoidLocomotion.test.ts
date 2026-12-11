import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileAnimGraph } from '../../src/_engine/features/animation/graph/AnimGraphCompile';
import type { AnimGraphDef } from '../../src/_engine/features/animation/graph/AnimGraphTypes';
import {
  buildLocomotionClipSet,
  formatLocomotionClipSet,
  HUMANOID_LOCOMOTION_DIR,
  LOCOMOTION_LIBRARIES,
} from './buildHumanoidLocomotion';

describe("the humanoid locomotion graph's clip sets", () => {
  it('are the table, as written (change the table, then run the script)', () => {
    for (const library of LOCOMOTION_LIBRARIES) {
      const text = fs.readFileSync(path.join(HUMANOID_LOCOMOTION_DIR, library.file), 'utf8');
      expect(text, library.file).toBe(formatLocomotionClipSet(library));
    }
  });

  it('fill the same slots with the same plants, each a marker and a notify at its role', () => {
    const [ual, mpfb] = LOCOMOTION_LIBRARIES.map(buildLocomotionClipSet);
    expect(Object.keys(mpfb.clips)).toEqual(Object.keys(ual.clips));
    const walk = ual.clips.walkFwd as { markers: unknown[]; notifies: unknown[] };
    expect(walk.markers).toEqual([
      { name: 'footL', time: 0 },
      { name: 'footR', time: 0.667 },
    ]);
    expect(walk.notifies).toEqual([
      { name: 'footL', time: 0, minWeight: 0.5, bone: 'LEFT_FOOT' },
      { name: 'footR', time: 0.667, minWeight: 0.5, bone: 'RIGHT_FOOT' },
    ]);
    expect(mpfb.clips.walkFwd).toEqual(walk);
    expect(mpfb.importId).toBe('mpfbHumanClips');
  });

  it('fill every slot of the humanoidLocomotion graph, which compiles', () => {
    const graph = JSON.parse(
      fs.readFileSync(
        path.join(HUMANOID_LOCOMOTION_DIR, 'humanoidLocomotion.animGraph.json'),
        'utf8'
      )
    ) as AnimGraphDef;
    const { slots } = compileAnimGraph(graph);
    for (const library of LOCOMOTION_LIBRARIES) {
      const filled = Object.keys(buildLocomotionClipSet(library).clips);
      expect(
        slots.filter((slot) => !filled.includes(slot)),
        library.file
      ).toEqual([]);
    }
  });
});
