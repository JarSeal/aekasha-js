import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClipSetAssetSchema } from '../../src/_engine/schemas';
import { compileAnimGraph } from '../../src/_engine/features/animation/graph/AnimGraphCompile';
import type { AnimGraphDef } from '../../src/_engine/features/animation/graph/AnimGraphTypes';
import { SRC_DIR } from '../paths';

// The toolkit's humanoidLocomotion clip sets are their own source (p383 V9: the table that wrote
// them, p385's buildHumanoidLocomotion.ts, went when the animation editor began editing them):
// these are the checks the table's test made, on the files. Each library's set and its MPFB copy
// fill the same slots with the same clips and metadata, the times within two frames of each other.

const DIR = path.join(SRC_DIR, 'toolkit/animations/humanoidLocomotion');

/** The two libraries: their base set's file and the file suffix of their stance sets */
const LIBRARIES = [
  { base: 'humanoidLocomotion', suffix: '', importId: 'ualHumanoid', gap: 'ualHumanoid_gapClips' },
  {
    base: 'humanoidLocomotionMpfb',
    suffix: 'Mpfb',
    importId: 'mpfbHumanClips',
    gap: 'mpfbHumanGapClips',
  },
] as const;

/** The stances' sets, by the name an app puts them on under (`setAnimationClipSet`) */
const STANCES = {
  pistol: 'humanoidPistol',
  carry: 'humanoidCarry',
  carryOneHand: 'humanoidCarryOneHand',
};

/** How far the MPFB copy's times may be from the library's: two frames at 30 fps */
const COPY_TOLERANCE = 2 / 30 + 1e-6;

const FOOT_ROLES: Record<string, string> = { footL: 'LEFT_FOOT', footR: 'RIGHT_FOOT' };

type Marker = { name: string; time: number };
type Notify = { name: string; time: number; minWeight?: number; bone?: string };
type Contact = { foot: string; start: number; end: number };
type IkCurve = { name: string; from: number; peak: number; to: number };
type ClipRef = string | { importId: string; name: string };
type Clip =
  | ClipRef
  | {
      clip: ClipRef;
      markers?: Marker[];
      notifies?: Notify[];
      speed?: number;
      contacts?: Contact[];
      ik?: IkCurve[];
    };
type Slot = Clip | { variants: { clip: Clip; weight?: number }[] };
type ClipSet = { importId: string; clips: Record<string, Slot> };

const readSet = (name: string): ClipSet => {
  const json: unknown = JSON.parse(fs.readFileSync(path.join(DIR, `${name}.clipSet.json`), 'utf8'));
  return ClipSetAssetSchema.parse(json) as ClipSet;
};

const readGraph = () =>
  compileAnimGraph(
    JSON.parse(
      fs.readFileSync(path.join(DIR, 'humanoidLocomotion.animGraph.json'), 'utf8')
    ) as AnimGraphDef
  );

/** A slot's clips: its own, or each variant's */
const listClips = (slot: Slot): Clip[] =>
  typeof slot === 'object' && 'variants' in slot ? slot.variants.map(({ clip }) => clip) : [slot];

const getRef = (clip: Clip): ClipRef =>
  typeof clip === 'object' && 'clip' in clip ? clip.clip : clip;

/** A clip's metadata: none for a bare reference */
const getMeta = (clip: Clip): Exclude<Clip, ClipRef> | Partial<Exclude<Clip, ClipRef>> =>
  typeof clip === 'object' && 'clip' in clip ? clip : {};

/** A clip's name with its import, the library's own written as `lib`, its gap clips as `gap`, so
 * both libraries' sets read the same */
const getClipName = (clip: Clip, library: (typeof LIBRARIES)[number]) => {
  const ref = getRef(clip);
  if (typeof ref === 'string') return `lib/${ref}`;
  if (ref.importId === library.gap) return `gap/${ref.name}`;
  if (ref.importId === library.importId) return `lib/${ref.name}`;
  return `${ref.importId}/${ref.name}`;
};

/** A clip's metadata without its times, the times apart, so two copies compare by shape and then
 * by tolerance */
const splitTimes = (clip: Clip) => {
  const { markers, notifies, contacts, speed, ik } = getMeta(clip);
  const times: number[] = [];
  const shape = {
    markers: markers?.map(({ name, time }) => (times.push(time), name)),
    notifies: notifies?.map(({ time, ...rest }) => (times.push(time), rest)),
    contacts: contacts?.map(({ foot, start, end }) => (times.push(start, end), foot)),
    speed,
    ik: ik?.map(({ name, from, peak, to }) => (times.push(from, peak, to), name)),
  };
  return { shape, times };
};

const isInContact = (time: number, { start, end }: Contact) =>
  start <= end ? time >= start && time <= end : time >= start || time <= end;

describe("the humanoid locomotion graph's clip sets", () => {
  const bases = LIBRARIES.map(({ base }) => readSet(base));
  const stances = Object.fromEntries(
    Object.entries(STANCES).map(([stance, file]) => [
      stance,
      LIBRARIES.map(({ suffix }) => readSet(`${file}${suffix}`)),
    ])
  );

  it("are each library's: its import, its clips in it or its gap clips", () => {
    for (const [index, library] of LIBRARIES.entries()) {
      const sets = [bases[index], ...Object.values(stances).map((pair) => pair[index])];
      for (const set of sets) {
        expect(set.importId).toBe(library.importId);
        for (const [slot, def] of Object.entries(set.clips)) {
          for (const clip of listClips(def)) {
            expect(getClipName(clip, library), slot).toMatch(/^(lib|gap)\//);
          }
        }
      }
    }
  });

  it('fill the same slots with the same clips and metadata in both libraries, the times within two frames', () => {
    const pairs = [bases, ...Object.values(stances)];
    const differences: string[] = [];
    for (const [ual, mpfb] of pairs) {
      expect(Object.keys(mpfb.clips)).toEqual(Object.keys(ual.clips));
      for (const [slot, def] of Object.entries(ual.clips)) {
        const ualClips = listClips(def);
        const mpfbClips = listClips(mpfb.clips[slot]);
        expect(
          mpfbClips.map((clip) => getClipName(clip, LIBRARIES[1])),
          slot
        ).toEqual(ualClips.map((clip) => getClipName(clip, LIBRARIES[0])));
        for (const [i, clip] of ualClips.entries()) {
          const a = splitTimes(clip);
          const b = splitTimes(mpfbClips[i]);
          expect(b.shape, slot).toEqual(a.shape);
          for (const [t, time] of a.times.entries()) {
            if (Math.abs(time - b.times[t]) > COPY_TOLERANCE) {
              differences.push(`${slot}: ${time} and ${b.times[t]}`);
            }
          }
        }
      }
    }
    expect(differences).toEqual([]);
  });

  it("make each foot's plant a sync marker and a footstep notify at the foot's role", () => {
    const wrong: string[] = [];
    for (const set of bases) {
      for (const [slot, def] of Object.entries(set.clips)) {
        for (const clip of listClips(def)) {
          const { markers = [], notifies = [] } = getMeta(clip);
          for (const notify of notifies) {
            if (!(notify.name in FOOT_ROLES)) continue;
            const hasMarker = markers.some(
              ({ name, time }) => name === notify.name && time === notify.time
            );
            if (!hasMarker || notify.bone !== FOOT_ROLES[notify.name] || notify.minWeight !== 0.5) {
              wrong.push(`${slot} ${notify.name} ${notify.time}`);
            }
          }
        }
      }
    }
    expect(wrong).toEqual([]);
    const walk = getMeta(bases[0].clips.walkFwd as Clip);
    expect(walk.notifies).toEqual([
      { name: 'footL', time: 0, minWeight: 0.5, bone: 'LEFT_FOOT' },
      { name: 'footR', time: 0.667, minWeight: 0.5, bone: 'RIGHT_FOOT' },
    ]);
  });

  it("put each plant inside a contact of its foot, but the starts' sync plant at their end", () => {
    for (const set of bases) {
      const outside: string[] = [];
      for (const [slot, def] of Object.entries(set.clips)) {
        for (const clip of listClips(def)) {
          const { notifies = [], contacts = [] } = getMeta(clip);
          for (const { name, time } of notifies) {
            // The actions' notifies (reach, release, …) aren't plants
            if (!(name in FOOT_ROLES)) continue;
            const isIn = contacts.some(
              (contact) => contact.foot === FOOT_ROLES[name] && isInContact(time, contact)
            );
            if (!isIn) outside.push(`${slot} ${name} ${time}`);
          }
        }
      }
      // A synced ONCE clip needs two markers, so a start the heuristic found one plant in got its
      // next foot at its end, where the loop's contact takes the foot on
      expect(outside).toEqual([
        'walkStartFwd footL 1.533',
        'walkStart90R footL 1.533',
        'walkStart180R footL 1.533',
        'jogStartFwd footL 1.033',
      ]);
    }
  });

  it('fill every slot of the humanoidLocomotion graph', () => {
    const { slots } = readGraph();
    for (const [index, set] of bases.entries()) {
      expect(
        slots.filter((slot) => !(slot in set.clips)),
        LIBRARIES[index].base
      ).toEqual([]);
    }
  });

  it("fill the stances' slots only (the upper layers', a carry's base half), the idle in the base sets", () => {
    const compiled = readGraph();
    const upperSlots = new Set(
      compiled.layers
        .filter(({ name }) => name === 'upper' || name === 'upperOneHand' || name === 'aim')
        .flatMap(({ states, referenceSlot }) => [
          ...states.flatMap((state) =>
            state.referenceSlot >= 0 ? [compiled.slots[state.referenceSlot]] : []
          ),
          ...states.flatMap(({ slots }) => Array.from(slots, (slot) => compiled.slots[slot])),
          ...(referenceSlot >= 0 ? [compiled.slots[referenceSlot]] : []),
        ])
    );
    expect(upperSlots).toContain('pistolAimNeutral');
    // An app's rifle set's to fill (p386 U32)
    for (const slot of ['rifleAimUp', 'rifleAimNeutral', 'rifleAimDown']) {
      expect(upperSlots).toContain(slot);
    }
    // A carry's pick-up and put-down play one clip on the base and the stance's layer (p386 U23)
    const stanceSlots = new Set([
      ...upperSlots,
      'carryPickUp',
      'carryPutDown',
      'carryOneHandPickUp',
      'carryOneHandPutDown',
    ]);
    for (const [stance, sets] of Object.entries(stances)) {
      for (const set of sets) {
        expect(
          Object.keys(set.clips).filter((slot) => !stanceSlots.has(slot)),
          stance
        ).toEqual([]);
      }
    }
    // A stance without its set plays the idle
    for (const set of bases) {
      for (const slot of stanceSlots) expect(set.clips[slot], slot).toBe('Idle_Loop');
    }
    // A carry's way in or out is one clip in both its layers' slots, with the same notifies
    const carry = stances.carry[0].clips;
    expect(carry.carryEquip).toEqual(carry.carryPickUp);
    expect(carry.carryUnequip).toEqual(carry.carryPutDown);
    const oneHand = stances.carryOneHand[0].clips;
    expect(oneHand.carryOneHandEquip).toEqual(oneHand.carryOneHandPickUp);
    expect(oneHand.carryOneHandUnequip).toEqual(oneHand.carryOneHandPutDown);
  });

  // p404 Phases 2-3: the hands fitted onto the holster and the items by the graph's HAND_IKs,
  // which read these curves: `grip` the right hand around each grip and release (the MPFB human's
  // 8-11 cm off; the UAL rigs' within 2 cm standing, 16° walking), `hold` the left hand on the
  // crate from its reach to the pick-up's end and from the put-down's start past the release
  it('hold the hand on the item around each grip and release, and the left on the crate, by two curves sharing an edge', () => {
    const { modifiers = [] } = JSON.parse(
      fs.readFileSync(path.join(DIR, 'humanoidLocomotion.animGraph.json'), 'utf8')
    ) as AnimGraphDef;
    // The hands with a target (a wall hand reads no curve)
    const hands = modifiers.flatMap((modifier) =>
      modifier.type === 'HAND_IK' && modifier.target !== undefined ? [modifier] : []
    );
    expect(hands.map(({ curve }) => curve ?? null)).toEqual([
      'grip',
      'grip',
      'grip',
      null,
      'hold',
      null,
      null,
    ]);
    const curved: string[] = [];
    const wrong: string[] = [];
    for (const [l, library] of LIBRARIES.entries()) {
      const sets = [bases[l], ...Object.values(stances).map((pair) => pair[l])];
      for (const [index, set] of sets.entries()) {
        for (const [slot, def] of Object.entries(set.clips)) {
          for (const clip of listClips(def)) {
            const { ik, notifies = [] } = getMeta(clip);
            const switches = notifies.filter(({ name }) => name === 'grip' || name === 'release');
            const where = `${library.suffix || 'UAL'} ${slot}`;
            // The base set's switches (the throw's release) hand nothing over
            if (!ik) {
              if (index > 0 && switches.length > 0) wrong.push(`${where}: no curves`);
              continue;
            }
            curved.push(where);
            if (index === 0) wrong.push(`${where}: curves in the base set`);
            const name = getRef(clip);
            const clipName = typeof name === 'string' ? name : name.name;
            const isCrate = clipName === 'PickUp_Carry' || clipName === 'PutDown_Carry';
            for (const curve of isCrate ? ['grip', 'hold'] : ['grip']) {
              const pair = ik.filter((each) => each.name === curve);
              const [rise, fall] = pair;
              // One name, two curves holding 1 from the first's peak to the second's
              if (pair.length !== 2) {
                wrong.push(`${where}: ${curve} ${pair.length}`);
                continue;
              }
              if (rise.peak !== fall.from || rise.to !== fall.peak) {
                wrong.push(`${where}: ${curve} no hold`);
              }
              // The switch, and the first frame at 30 fps at or past it (the one that tells it),
              // inside the hold
              for (const { name: notify, time } of switches) {
                const told = Math.ceil(time * 30 - 1e-6) / 30;
                if (time < rise.peak || told > fall.peak + 1e-6) {
                  wrong.push(
                    `${where}: ${curve} ${notify} ${time} outside ${rise.peak}-${fall.peak}`
                  );
                }
              }
              // The left hand's: from its reach to the pick-up's end, from the put-down's start
              if (curve === 'hold') {
                const isPickUp = clipName === 'PickUp_Carry';
                if (isPickUp ? fall.peak !== fall.to : rise.from !== 0 || rise.peak !== 0) {
                  wrong.push(`${where}: hold not to the clip's ${isPickUp ? 'end' : 'start'}`);
                }
              }
            }
            if (ik.length !== (isCrate ? 4 : 2)) wrong.push(`${where}: ${ik.length} curves`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
    const slots = [
      'pistolEquip',
      'pistolUnequip',
      'carryEquip',
      'carryUnequip',
      'carryPickUp',
      'carryPutDown',
      'carryOneHandEquip',
      'carryOneHandUnequip',
      'carryOneHandPickUp',
      'carryOneHandPutDown',
    ];
    expect(curved).toEqual([
      ...slots.map((slot) => `UAL ${slot}`),
      ...slots.map((slot) => `Mpfb ${slot}`),
    ]);
    // A carry's way in or out: one clip in both its layers' slots, the curves too
    for (const l of LIBRARIES.keys()) {
      const carry = stances.carry[l].clips;
      expect(carry.carryEquip).toEqual(carry.carryPickUp);
      expect(carry.carryUnequip).toEqual(carry.carryPutDown);
      const oneHand = stances.carryOneHand[l].clips;
      expect(oneHand.carryOneHandEquip).toEqual(oneHand.carryOneHandPickUp);
      expect(oneHand.carryOneHandUnequip).toEqual(oneHand.carryOneHandPutDown);
    }
  });

  it("play the library's clips for the actions, hits and breath, with their notifies' names", () => {
    const base = bases[0].clips;
    const named = (slot: string) => {
      const clip = base[slot] as Clip;
      const notifies = getMeta(clip).notifies?.map(({ name, bone }) => `${name}@${bone}`) ?? [];
      return [getClipName(clip, LIBRARIES[0]), ...notifies];
    };
    expect(
      Object.fromEntries(
        [
          'interact',
          'take',
          'yes',
          'no',
          'interactLow',
          'throw',
          'dance',
          'hitChest',
          'hitHead',
          'hitStomach',
          'hitShoulderLeft',
          'hitShoulderRight',
          'breathHeavy',
        ].map((slot) => [slot, named(slot)])
      )
    ).toEqual({
      interact: ['lib/Interact', 'reach@LEFT_HAND'],
      take: ['lib/PickUp_Table', 'take@LEFT_HAND'],
      yes: ['lib/Yes'],
      no: ['lib/Idle_No_Loop'],
      interactLow: ['lib/Chest_Open', 'lid@LEFT_HAND'],
      throw: ['lib/OverhandThrow', 'release@RIGHT_HAND'],
      // Its notifies are the showcase's code registration's
      dance: ['lib/Dance_Loop'],
      hitChest: ['lib/Hit_Chest'],
      hitHead: ['lib/Hit_Head'],
      hitStomach: ['lib/Hit_Stomach'],
      hitShoulderLeft: ['lib/Hit_Shoulder_L'],
      hitShoulderRight: ['lib/Hit_Shoulder_R'],
      breathHeavy: ['lib/Idle_Tired_Loop'],
    });
    // The pistol's grip where the hand takes and leaves it, its shot and reload
    const pistol = stances.pistol[0].clips;
    expect(
      Object.fromEntries(
        Object.keys(pistol).map((slot) => {
          const clip = pistol[slot] as Clip;
          const notifies = getMeta(clip).notifies?.map(({ name, bone }) => `${name}@${bone}`);
          return [slot, [getClipName(clip, LIBRARIES[0]), ...(notifies ?? [])]];
        })
      )
    ).toEqual({
      pistolIdle: ['lib/Pistol_Idle_Loop'],
      pistolEquip: ['gap/Pistol_Draw', 'grip@RIGHT_HAND'],
      pistolUnequip: ['gap/Pistol_Holster', 'grip@RIGHT_HAND'],
      pistolAimUp: ['lib/Pistol_Aim_Up'],
      pistolAimNeutral: ['lib/Pistol_Aim_Neutral'],
      pistolAimDown: ['lib/Pistol_Aim_Down'],
      pistolFire: ['lib/Pistol_Shoot', 'shot@RIGHT_HAND'],
      pistolReload: ['lib/Pistol_Reload', 'magIn@LEFT_HAND'],
    });
  });
});
