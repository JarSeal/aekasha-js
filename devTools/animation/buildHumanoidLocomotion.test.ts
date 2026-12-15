import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileAnimGraph } from '../../src/_engine/features/animation/graph/AnimGraphCompile';
import type { AnimGraphDef } from '../../src/_engine/features/animation/graph/AnimGraphTypes';
import {
  buildLocomotionClipSet,
  buildStanceClipSet,
  HUMANOID_LOCOMOTION_DIR,
  HUMANOID_STANCES,
  listHumanoidClipSetFiles,
  LOCOMOTION_LIBRARIES,
} from './buildHumanoidLocomotion';

describe("the humanoid locomotion graph's clip sets", () => {
  it('are the table, as written (change the table, then run the script)', () => {
    const files = listHumanoidClipSetFiles();
    expect(files.map(({ file }) => file)).toEqual([
      'humanoidLocomotion.clipSet.json',
      'humanoidPistol.clipSet.json',
      'humanoidCarry.clipSet.json',
      'humanoidCarryOneHand.clipSet.json',
      'humanoidLocomotionMpfb.clipSet.json',
      'humanoidPistolMpfb.clipSet.json',
      'humanoidCarryMpfb.clipSet.json',
      'humanoidCarryOneHandMpfb.clipSet.json',
    ]);
    for (const { file, text } of files) {
      expect(fs.readFileSync(path.join(HUMANOID_LOCOMOTION_DIR, file), 'utf8'), file).toBe(text);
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

  it("give the feet's contacts at their roles, each plant inside a contact of its foot", () => {
    const [ual, mpfb] = LOCOMOTION_LIBRARIES.map(buildLocomotionClipSet);
    const walk = ual.clips.walkFwd as { contacts: unknown[] };
    expect(walk.contacts).toEqual([
      { foot: 'LEFT_FOOT', start: 0, end: 0.55 },
      { foot: 'RIGHT_FOOT', start: 0.667, end: 1.317 },
    ]);
    expect(mpfb.clips.crouchRight).toEqual(ual.clips.crouchRight);
    type Clip = {
      clip: unknown;
      notifies?: { name: string; time: number }[];
      contacts?: { foot: string; start: number; end: number }[];
    };
    const role = { footL: 'LEFT_FOOT', footR: 'RIGHT_FOOT' } as Record<string, string>;
    const outside: string[] = [];
    for (const [slot, def] of Object.entries(ual.clips)) {
      const clips = (
        typeof def === 'object' && 'variants' in def ? def.variants.map(({ clip }) => clip) : [def]
      ) as (Clip | string)[];
      for (const clip of clips) {
        if (typeof clip !== 'object' || !('notifies' in clip)) continue;
        for (const { name, time } of clip.notifies ?? []) {
          const isIn = (clip.contacts ?? []).some(
            ({ foot, start, end }) =>
              foot === role[name] &&
              (start <= end ? time >= start && time <= end : time >= start || time <= end)
          );
          if (!isIn) outside.push(`${slot} ${name} ${time}`);
        }
      }
    }
    // The starts' last plant is at their end, added for the sync (a synced ONCE clip needs two
    // markers): the loop's contact takes the foot on
    expect(outside).toEqual([
      'walkStartFwd footL 1.533',
      'walkStart90R footL 1.533',
      'walkStart180R footL 1.533',
      'jogStartFwd footL 1.033',
    ]);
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

  it("fill the stances' upper-layer slots only, the same on both libraries", () => {
    const graph = JSON.parse(
      fs.readFileSync(
        path.join(HUMANOID_LOCOMOTION_DIR, 'humanoidLocomotion.animGraph.json'),
        'utf8'
      )
    ) as AnimGraphDef;
    const compiled = compileAnimGraph(graph);
    const upperSlots = new Set(
      compiled.layers
        .filter(({ name }) => name === 'upper' || name === 'upperOneHand' || name === 'aim')
        .flatMap(({ states, referenceSlot }) => [
          ...states.flatMap(({ slots }) => Array.from(slots, (slot) => compiled.slots[slot])),
          ...(referenceSlot >= 0 ? [compiled.slots[referenceSlot]] : []),
        ])
    );
    expect(upperSlots).toContain('pistolAimNeutral');
    expect(HUMANOID_STANCES).toEqual(['pistol', 'carry', 'carryOneHand']);
    // The MPFB human's gap clips are its own import's
    const toUal = (clips: unknown) =>
      JSON.parse(JSON.stringify(clips).replaceAll('"mpfbHumanGapClips"', '"ualHumanoid_gapClips"'));
    for (const stance of HUMANOID_STANCES) {
      const [ual, mpfb] = LOCOMOTION_LIBRARIES.map((library) =>
        buildStanceClipSet(library, stance)
      );
      expect(Object.keys(ual.clips).filter((slot) => !upperSlots.has(slot))).toEqual([]);
      expect(toUal(mpfb.clips)).toEqual(ual.clips);
      expect(mpfb.importId).toBe('mpfbHumanClips');
    }
    // The base sets fill every stance slot with the idle (a stance without its set plays it)
    const base = buildLocomotionClipSet(LOCOMOTION_LIBRARIES[0]).clips;
    for (const slot of upperSlots) expect(base[slot], slot).toBe('Idle_Loop');

    const sets = Object.fromEntries(
      HUMANOID_STANCES.map((stance) => [
        stance,
        buildStanceClipSet(LOCOMOTION_LIBRARIES[0], stance).clips,
      ])
    );
    // The draw's and the holster's grip at the frames the hand takes and leaves the pistol
    const gap = (name: string, time: number) => ({
      clip: { importId: 'ualHumanoid_gapClips', name },
      notifies: [{ name: 'grip', time, bone: 'RIGHT_HAND' }],
    });
    expect(sets).toEqual({
      pistol: {
        pistolIdle: 'Pistol_Idle_Loop',
        pistolEquip: gap('Pistol_Draw', 0.333),
        pistolUnequip: gap('Pistol_Holster', 0.8),
        // The aim layer's poses (p386 U14)
        pistolAimUp: 'Pistol_Aim_Up',
        pistolAimNeutral: 'Pistol_Aim_Neutral',
        pistolAimDown: 'Pistol_Aim_Down',
      },
      carry: { carryIdle: { importId: 'ualHumanoid_gapClips', name: 'Idle_Carry_Loop' } },
      carryOneHand: { carryOneHandIdle: 'Idle_Lantern_Loop' },
    });
  });
});
