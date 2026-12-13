/* eslint-disable no-console -- a command's own output */
/**
 * p385's clip sets for the toolkit's `humanoidLocomotion` graph (Phase 1's loops, Phase 2's starts,
 * stops, pivots and turns in place, Phase 3's air, landings, slide, tumble and get-ups): one table
 * of slots, each
 * a clip with its feet's plants (`findSyncMarkers.ts`' times on the `ualHumanoid` library, checked
 * on the MPFB human's retargeted copy, corrected by hand where noted), written as two clip sets,
 * one per library: `humanoidLocomotion.clipSet.json` (`ualHumanoid` and its gap clips: the Ækasha
 * and UAL mannequins) and `humanoidLocomotionMpfb.clipSet.json` (`mpfbHumanClips` and
 * `mpfbHumanGapClips`: the MPFB human). Each plant is a sync marker and a notify at the foot's role
 * (`LEFT_FOOT`, `RIGHT_FOOT`), `minWeight` 0.5: the footsteps a game's sounds and decals hear on
 * `animation.notify`.
 *
 *   npx tsx devTools/animation/buildHumanoidLocomotion.ts [--check]
 *
 * `--check` writes nothing and fails when a file differs from the table (the test does the same).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileIfChanged } from '../files';
import { SRC_DIR } from '../paths';

/** Where the graph and its sets are */
export const HUMANOID_LOCOMOTION_DIR = path.join(SRC_DIR, 'toolkit/animations/humanoidLocomotion');

/** A foot's plant: its marker's name and its time in the clip, seconds */
type Plant = readonly ['footL' | 'footR', number];

/** A slot's clip: its name in the library (`gap`: in the gap clips), its plants, and its variants'
 * weight */
type SlotClip = {
  readonly name: string;
  readonly gap?: boolean;
  readonly plants?: readonly Plant[];
  readonly weight?: number;
};

/** The slots: a clip, or variants */
const SLOTS: Readonly<Record<string, SlotClip | { variants: readonly SlotClip[] }>> = {
  idle: {
    variants: [
      { name: 'Idle_Loop', weight: 2 },
      { name: 'Idle_LookAround_Loop', weight: 1 },
    ],
  },
  walkFwd: {
    name: 'Walk_Fwd_Loop',
    plants: [
      ['footL', 0],
      ['footR', 0.667],
    ],
  },
  walkBwd: {
    name: 'Walk_Bwd_Loop',
    plants: [
      ['footL', 0.117],
      ['footR', 0.7],
    ],
  },
  // The MPFB copy's plants 1 frame earlier (0.967): the library's kept
  walkLeft: {
    name: 'Walk_L_Loop',
    plants: [
      ['footL', 0.25],
      ['footR', 0.983],
    ],
  },
  // The MPFB copy's left plant 1 frame earlier (0.3): the library's kept
  walkRight: {
    name: 'Walk_R_Loop',
    plants: [
      ['footL', 0.317],
      ['footR', 0.667],
    ],
  },
  walkFwdLeft: {
    name: 'Walk_Fwd_L_Loop',
    plants: [
      ['footL', 0],
      ['footR', 0.667],
    ],
  },
  walkFwdRight: {
    name: 'Walk_Fwd_R_Loop',
    plants: [
      ['footL', 0],
      ['footR', 0.667],
    ],
  },
  walkBwdLeft: {
    name: 'Walk_Bwd_L_Loop',
    plants: [
      ['footL', 0.117],
      ['footR', 0.733],
    ],
  },
  walkBwdRight: {
    name: 'Walk_Bwd_R_Loop',
    plants: [
      ['footL', 0.117],
      ['footR', 0.733],
    ],
  },
  jogFwd: {
    name: 'Jog_Fwd_Loop',
    plants: [
      ['footL', 0],
      ['footR', 0.467],
    ],
  },
  jogBwd: {
    name: 'Jog_Bwd_Loop',
    plants: [
      ['footL', 0.3],
      ['footR', 0.767],
    ],
  },
  // The library's heuristic also found a footR at 0.6 (the foot settling): not a step
  jogLeft: {
    name: 'Jog_Left_Loop',
    plants: [
      ['footL', 0],
      ['footR', 0.467],
    ],
  },
  jogRight: {
    name: 'Jog_Right_Loop',
    plants: [
      ['footL', 0],
      ['footR', 0.467],
    ],
  },
  jogFwdLeft: {
    name: 'Jog_Fwd_L_Loop',
    plants: [
      ['footL', 0],
      ['footR', 0.467],
    ],
  },
  jogFwdRight: {
    name: 'Jog_Fwd_R_Loop',
    plants: [
      ['footL', 0],
      ['footR', 0.467],
    ],
  },
  jogBwdLeft: {
    name: 'Jog_Bwd_L_Loop',
    plants: [
      ['footL', 0.3],
      ['footR', 0.767],
    ],
  },
  jogBwdRight: {
    name: 'Jog_Bwd_R_Loop',
    plants: [
      ['footL', 0.333],
      ['footR', 0.767],
    ],
  },
  sprint: {
    name: 'Sprint_Loop',
    plants: [
      ['footL', 0.033],
      ['footR', 0.4],
    ],
  },

  // p385 Phase 2: the starts (the gap clips, at rest), each ending where its loop takes over. A
  // start the heuristic found one plant in gets its next foot (footL) at its end, half a cycle
  // after its last plant: a synced ONCE clip needs two markers, and its loop lands on that foot.
  walkStartFwd: {
    name: 'Walk_Start_Fwd',
    gap: true,
    plants: [
      ['footR', 0.867],
      ['footL', 1.533],
    ],
  },
  // The right foot pivots under the turn (0.45), then the left steps out (0.567)
  walkStart90L: {
    name: 'Walk_Start_90_L',
    gap: true,
    plants: [
      ['footR', 0.45],
      ['footL', 0.567],
      ['footR', 1.533],
    ],
  },
  walkStart90R: {
    name: 'Walk_Start_90_R',
    gap: true,
    plants: [
      ['footR', 0.867],
      ['footL', 1.533],
    ],
  },
  walkStart180L: {
    name: 'Walk_Start_180_L',
    gap: true,
    plants: [
      ['footL', 0.567],
      ['footR', 1.533],
    ],
  },
  walkStart180R: {
    name: 'Walk_Start_180_R',
    gap: true,
    plants: [
      ['footR', 0.867],
      ['footL', 1.533],
    ],
  },
  jogStartFwd: {
    name: 'Jog_Start_Fwd',
    gap: true,
    plants: [
      ['footR', 0.6],
      ['footL', 1.033],
    ],
  },
  // The MPFB copy's first plant 1 frame later (0.533): the library's kept
  jogStart90L: {
    name: 'Jog_Start_90_L',
    gap: true,
    plants: [
      ['footL', 0.517],
      ['footR', 1.333],
      ['footL', 1.8],
      ['footR', 2.3],
    ],
  },
  jogStart90R: {
    name: 'Jog_Start_90_R',
    gap: true,
    plants: [
      ['footR', 0.667],
      ['footL', 1.133],
      ['footR', 1.633],
    ],
  },
  // The MPFB copy's first plant 1 frame later (0.533): the library's kept
  jogStart180L: {
    name: 'Jog_Start_180_L',
    gap: true,
    plants: [
      ['footL', 0.517],
      ['footR', 1.333],
      ['footL', 1.8],
      ['footR', 2.3],
    ],
  },
  jogStart180R: {
    name: 'Jog_Start_180_R',
    gap: true,
    plants: [
      ['footR', 0.667],
      ['footL', 1.167],
      ['footR', 1.667],
    ],
  },

  // The stops, each from the foot planted at its start
  walkStopL: {
    name: 'Walk_Stop_L',
    gap: true,
    plants: [
      ['footL', 0],
      ['footR', 0.667],
    ],
  },
  walkStopR: {
    name: 'Walk_Stop_R',
    gap: true,
    plants: [
      ['footR', 0],
      ['footL', 0.667],
    ],
  },
  // The MPFB copy's second plant 1 frame later (0.417): the library's kept
  jogStopL: {
    name: 'Jog_Stop_L',
    gap: true,
    plants: [
      ['footL', 0],
      ['footR', 0.4],
      ['footL', 0.933],
      ['footR', 1.6],
      ['footL', 2.217],
    ],
  },
  // The heuristic also found a footL at 0.733 (0.717 on the MPFB copy), the foot settling after
  // its plant at 0.417: not a step
  jogStopR: {
    name: 'Jog_Stop_R',
    gap: true,
    plants: [
      ['footR', 0],
      ['footL', 0.417],
      ['footR', 1.05],
      ['footL', 1.667],
    ],
  },

  // The pivots: jogging in, the plant and the turn back, jogging out (the MPFB copy's fourth plant
  // 1 frame earlier on the left one, 1.55: the library's kept)
  jogPivotL: {
    name: 'Jog_Pivot_L',
    gap: true,
    plants: [
      ['footR', 0],
      ['footL', 0.417],
      ['footR', 0.95],
      ['footL', 1.567],
      ['footR', 2.167],
      ['footL', 2.683],
    ],
  },
  jogPivotR: {
    name: 'Jog_Pivot_R',
    gap: true,
    plants: [
      ['footL', 0],
      ['footR', 0.417],
      ['footL', 0.95],
      ['footR', 1.55],
      ['footL', 2.15],
      ['footR', 2.667],
    ],
  },

  // The turns in place (the library's: they step), not synced: their plants are notifies
  turn90L: {
    name: 'Turn90_L',
    plants: [
      ['footL', 0],
      ['footR', 0.467],
      ['footL', 1.033],
    ],
  },
  turn90R: {
    name: 'Turn90_R',
    plants: [
      ['footL', 0],
      ['footR', 0.467],
      ['footL', 1],
    ],
  },
  // The MPFB copy's last plant 1 frame later (1.633): the library's kept
  turn180L: {
    name: 'Turn180_L',
    plants: [
      ['footL', 0.233],
      ['footR', 0.633],
      ['footL', 1.033],
      ['footR', 1.4],
      ['footL', 1.617],
    ],
  },
  turn180R: {
    name: 'Turn180_R',
    plants: [
      ['footL', 0],
      ['footR', 0.333],
      ['footL', 0.767],
      ['footR', 1.133],
      ['footL', 1.533],
    ],
  },

  // p385 Phase 3: the air, the landings, the slide, the tumble and the get-ups. The take-offs
  // start at their take-off (the graph's startPhase: Jump_Start's left foot lifting at 0.1 s,
  // Jump_Start_Running's push-off at 0.633), past their only plants, so they tell none; the air,
  // the slide's start and loop and the tumble don't step
  jumpStart: { name: 'Jump_Start' },
  jumpStartRunning: { name: 'Jump_Start_Running', gap: true },
  jumpLoop: { name: 'Jump_Loop' },
  // Both feet touch down at 0.1 s (the MPFB copy's by 0.05): the graph starts it at 0.067
  jumpLand: {
    name: 'Jump_Land',
    plants: [
      ['footL', 0.1],
      ['footR', 0.1],
    ],
  },
  // The heuristic's footL at 0 is the landing it starts from, which the row into it hears as LAND
  roll: {
    name: 'Roll',
    plants: [
      ['footL', 0.8],
      ['footR', 0.867],
    ],
  },
  slideStart: { name: 'Slide_Start' },
  slideLoop: { name: 'Slide_Loop' },
  // The heuristic's footL at 0 is the feet sliding on the ground as it lies: not a step
  slideExit: {
    name: 'Slide_Exit',
    plants: [['footR', 0.183]],
  },
  tumbleLoop: { name: 'Tumble_Loop', gap: true },
  // By hand (the heuristic found the right foot sliding to a stop at 0.633, lying): the right foot
  // set under the body, then the left stepping up to stand; the right's shuffle at 2.3-2.5 s lifts
  // under 3 cm
  getUpFront: {
    name: 'GetUp_Front',
    gap: true,
    plants: [
      ['footR', 1.4],
      ['footL', 1.9],
    ],
  },
  // By hand (the heuristic found none): the right foot's step as it stands (the MPFB copy's 1 frame
  // later, 1.35: the library's kept); the left is drawn in along the ground, not lifted
  getUpBack: {
    name: 'LayToIdle',
    plants: [['footR', 1.333]],
  },
};

/** The two libraries the sets are written for: their file, name, description and imports */
export const LOCOMOTION_LIBRARIES = [
  {
    file: 'humanoidLocomotion.clipSet.json',
    name: 'Humanoid locomotion (UAL)',
    description:
      "The humanoidLocomotion graph's clips from Quaternius' Universal Animation Library (ualHumanoid) and its gap clips, for the rigs on its skeleton (the Ækasha and UAL mannequins). Written by devTools/animation/buildHumanoidLocomotion.ts: change its table, not this file.",
    importId: 'ualHumanoid',
    gapImportId: 'ualHumanoid_gapClips',
  },
  {
    file: 'humanoidLocomotionMpfb.clipSet.json',
    name: 'Humanoid locomotion (MPFB human)',
    description:
      "The humanoidLocomotion graph's clips retargeted onto the MPFB human (mpfbHumanClips, mpfbHumanGapClips), the same slots and plants as humanoidLocomotion.clipSet.json. Written by devTools/animation/buildHumanoidLocomotion.ts: change its table, not this file.",
    importId: 'mpfbHumanClips',
    gapImportId: 'mpfbHumanGapClips',
  },
] as const;

type Library = (typeof LOCOMOTION_LIBRARIES)[number];

/** The feet's roles: a notify's `bone` resolves on any rig with a role map */
const FOOT_ROLE = { footL: 'LEFT_FOOT', footR: 'RIGHT_FOOT' } as const;
/** A notify is told for the AnimState in front of a crossfade only */
const NOTIFY_MIN_WEIGHT = 0.5;

const toClip = ({ name, gap, plants }: SlotClip, library: Library) => {
  const clip = gap ? { importId: library.gapImportId, name } : name;
  if (!plants) return clip;
  return {
    clip,
    markers: plants.map(([marker, time]) => ({ name: marker, time })),
    notifies: plants.map(([marker, time]) => ({
      name: marker,
      time,
      minWeight: NOTIFY_MIN_WEIGHT,
      bone: FOOT_ROLE[marker],
    })),
  };
};

/** A library's clip set, as its JSON file holds it */
export const buildLocomotionClipSet = (library: Library) => ({
  $schema: '../../../../.schemas/clipSet.schema.json',
  name: library.name,
  description: library.description,
  importId: library.importId,
  clips: Object.fromEntries(
    Object.entries(SLOTS).map(([slot, def]) => [
      slot,
      'variants' in def
        ? {
            variants: def.variants.map((variant) => ({
              clip: toClip(variant, library),
              weight: variant.weight ?? 1,
            })),
          }
        : toClip(def, library),
    ])
  ),
});

/** A library's clip set as its file's text */
export const formatLocomotionClipSet = (library: Library) =>
  `${JSON.stringify(buildLocomotionClipSet(library), null, 2)}\n`;

const main = () => {
  const isCheck = process.argv.includes('--check');
  let stale = 0;
  for (const library of LOCOMOTION_LIBRARIES) {
    const file = path.join(HUMANOID_LOCOMOTION_DIR, library.file);
    const text = formatLocomotionClipSet(library);
    if (isCheck) {
      const isSame = fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text;
      if (!isSame) stale++;
      console.log(`${isSame ? '✓' : '✗'} ${library.file}`);
    } else {
      fs.mkdirSync(HUMANOID_LOCOMOTION_DIR, { recursive: true });
      console.log(`${writeFileIfChanged(file, text) ? 'wrote' : 'unchanged'} ${library.file}`);
    }
  }
  if (stale) process.exitCode = 1;
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
