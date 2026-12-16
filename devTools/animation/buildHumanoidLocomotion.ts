/* eslint-disable no-console -- a command's own output */
/**
 * p385's clip sets for the toolkit's `humanoidLocomotion` graph (Phase 1's loops, Phase 2's starts,
 * stops, pivots and turns in place, Phase 3's air, landings, slide, tumble and get-ups, Phase 4's
 * crouch): one table of slots, each a clip with its feet's plants and contacts (`findSyncMarkers.ts`'
 * times, with `--contacts` for the contacts, on the `ualHumanoid` library, checked on the MPFB
 * human's retargeted copy, corrected by hand where noted), written as two clip sets,
 * one per library: `humanoidLocomotion.clipSet.json` (`ualHumanoid` and its gap clips: the Ækasha
 * and UAL mannequins) and `humanoidLocomotionMpfb.clipSet.json` (`mpfbHumanClips` and
 * `mpfbHumanGapClips`: the MPFB human), and the stances' sets for the graph's upper layers (p386
 * U5, U10: `humanoidPistol`, `humanoidCarry`, `humanoidCarryOneHand`, each per library, the MPFB
 * human's `…Mpfb`), which an app puts on over the library's set with `setAnimationClipSet` under
 * the stance's name; p386 Phase 4's actions: the library's interact, gesture, throw and dance
 * clips in the library's set, the pistol's shot and reload and the carries' pick-ups and put-downs
 * in the stances', each with its notifies (`reach`, `take`, `lid`, `release`, `shot`, `magIn`,
 * `grip`). Each plant is a sync marker and a notify at the foot's role
 * (`LEFT_FOOT`, `RIGHT_FOOT`), `minWeight` 0.5: the footsteps a game's sounds and decals hear on
 * `animation.notify`. Each contact (p385 L32) is a clip set's `contacts` entry at the foot's role,
 * which a `FOOT_LOCK` holds the foot over: a foot that's down, from its plant (or the clip's start)
 * to the last frame before it lifts, a loop's across its end where its end is before its start.
 * The MPFB copy's are within 2 frames of the library's but where noted.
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

/** A foot's contact: its marker's name, and the seconds it's down from and lifts at */
type Contact = readonly ['footL' | 'footR', number, number];

/** A notify that isn't a foot's plant: its name, its time in the clip (seconds) and its bone's
 * role (p386 U9: the draw's and the holster's `grip`) */
type Notify = readonly [string, number, string];

/** A slot's clip: its name in the library (`gap`: in the gap clips), its plants, its contacts, its
 * other notifies, and its variants' weight; `syncMarkers` are markers without a plant (no notify):
 * a clip that doesn't step in a synced blend space, its cycle over its length */
type SlotClip = {
  readonly name: string;
  readonly gap?: boolean;
  readonly plants?: readonly Plant[];
  readonly syncMarkers?: readonly Plant[];
  readonly contacts?: readonly Contact[];
  readonly notifies?: readonly Notify[];
  readonly weight?: number;
};

/** The slots: a clip, or variants */
const SLOTS: Readonly<Record<string, SlotClip | { variants: readonly SlotClip[] }>> = {
  idle: {
    variants: [
      {
        name: 'Idle_Loop',
        weight: 2,
        contacts: [
          ['footL', 0, 2.5],
          ['footR', 0, 2.5],
        ],
      },
      {
        name: 'Idle_LookAround_Loop',
        weight: 1,
        contacts: [
          ['footL', 0, 4.6],
          ['footR', 0, 4.6],
        ],
      },
    ],
  },
  walkFwd: {
    name: 'Walk_Fwd_Loop',
    plants: [
      ['footL', 0],
      ['footR', 0.667],
    ],
    contacts: [
      ['footL', 0, 0.55],
      ['footR', 0.667, 1.317],
    ],
  },
  walkBwd: {
    name: 'Walk_Bwd_Loop',
    plants: [
      ['footL', 0.117],
      ['footR', 0.7],
    ],
    contacts: [
      ['footL', 0.117, 0.617],
      ['footR', 0.7, 1.283],
    ],
  },
  // The MPFB copy's plants 1 frame earlier (0.967): the library's kept
  walkLeft: {
    name: 'Walk_L_Loop',
    plants: [
      ['footL', 0.25],
      ['footR', 0.983],
    ],
    contacts: [
      ['footL', 0.25, 0.65],
      ['footR', 0.983, 1.217],
    ],
  },
  // The MPFB copy's left plant 1 frame earlier (0.3): the library's kept
  walkRight: {
    name: 'Walk_R_Loop',
    plants: [
      ['footL', 0.317],
      ['footR', 0.667],
    ],
    contacts: [
      ['footL', 0.317, 0.583],
      ['footR', 0.667, 1.317],
    ],
  },
  walkFwdLeft: {
    name: 'Walk_Fwd_L_Loop',
    plants: [
      ['footL', 0],
      ['footR', 0.667],
    ],
    contacts: [
      ['footL', 0, 0.55],
      ['footR', 0.667, 1.317],
    ],
  },
  walkFwdRight: {
    name: 'Walk_Fwd_R_Loop',
    plants: [
      ['footL', 0],
      ['footR', 0.667],
    ],
    contacts: [
      ['footL', 0, 0.55],
      ['footR', 0.667, 1.317],
    ],
  },
  walkBwdLeft: {
    name: 'Walk_Bwd_L_Loop',
    plants: [
      ['footL', 0.117],
      ['footR', 0.733],
    ],
    contacts: [
      ['footL', 0.117, 0.583],
      ['footR', 0.733, 1.25],
    ],
  },
  walkBwdRight: {
    name: 'Walk_Bwd_R_Loop',
    plants: [
      ['footL', 0.117],
      ['footR', 0.733],
    ],
    contacts: [
      ['footL', 0.117, 0.583],
      ['footR', 0.733, 1.25],
    ],
  },
  jogFwd: {
    name: 'Jog_Fwd_Loop',
    plants: [
      ['footL', 0],
      ['footR', 0.467],
    ],
    contacts: [
      ['footL', 0, 0.167],
      ['footR', 0.467, 0.633],
    ],
  },
  jogBwd: {
    name: 'Jog_Bwd_Loop',
    plants: [
      ['footL', 0.3],
      ['footR', 0.767],
    ],
    contacts: [
      ['footL', 0.3, 0.45],
      ['footR', 0.767, 0.017],
    ],
  },
  // The library's heuristic also found a footR at 0.6 (the foot settling): not a step. Its contacts
  // are as found, two for the right foot (the MPFB copy's one, 0.467-0.65)
  jogLeft: {
    name: 'Jog_Left_Loop',
    plants: [
      ['footL', 0],
      ['footR', 0.467],
    ],
    contacts: [
      ['footL', 0, 0.183],
      ['footR', 0.467, 0.517],
      ['footR', 0.6, 0.65],
    ],
  },
  jogRight: {
    name: 'Jog_Right_Loop',
    plants: [
      ['footL', 0],
      ['footR', 0.467],
    ],
    contacts: [
      ['footL', 0, 0.183],
      ['footR', 0.467, 0.65],
    ],
  },
  jogFwdLeft: {
    name: 'Jog_Fwd_L_Loop',
    plants: [
      ['footL', 0],
      ['footR', 0.467],
    ],
    contacts: [
      ['footL', 0, 0.167],
      ['footR', 0.467, 0.633],
    ],
  },
  jogFwdRight: {
    name: 'Jog_Fwd_R_Loop',
    plants: [
      ['footL', 0],
      ['footR', 0.467],
    ],
    contacts: [
      ['footL', 0, 0.167],
      ['footR', 0.467, 0.633],
    ],
  },
  jogBwdLeft: {
    name: 'Jog_Bwd_L_Loop',
    plants: [
      ['footL', 0.3],
      ['footR', 0.767],
    ],
    contacts: [
      ['footL', 0.3, 0.45],
      ['footR', 0.767, 0.017],
    ],
  },
  jogBwdRight: {
    name: 'Jog_Bwd_R_Loop',
    plants: [
      ['footL', 0.333],
      ['footR', 0.767],
    ],
    contacts: [
      ['footL', 0.333, 0.467],
      ['footR', 0.767, 0.917],
    ],
  },
  sprint: {
    name: 'Sprint_Loop',
    plants: [
      ['footL', 0.033],
      ['footR', 0.4],
    ],
    contacts: [
      ['footL', 0.033, 0.117],
      ['footR', 0.4, 0.483],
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
    contacts: [
      ['footL', 0, 0.75],
      ['footR', 0, 0.183],
      ['footR', 0.867, 1.417],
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
    contacts: [
      ['footL', 0, 0.117],
      ['footR', 0, 0.217],
      ['footR', 0.45, 0.85],
      ['footL', 0.567, 1.417],
      ['footR', 1.533, 2.083],
    ],
  },
  walkStart90R: {
    name: 'Walk_Start_90_R',
    gap: true,
    plants: [
      ['footR', 0.867],
      ['footL', 1.533],
    ],
    contacts: [
      ['footL', 0, 0.75],
      ['footR', 0, 0.183],
      ['footR', 0.867, 1.417],
    ],
  },
  walkStart180L: {
    name: 'Walk_Start_180_L',
    gap: true,
    plants: [
      ['footL', 0.567],
      ['footR', 1.533],
    ],
    contacts: [
      ['footL', 0, 0.117],
      ['footR', 0, 0.85],
      ['footL', 0.567, 1.417],
      ['footR', 1.533, 2.083],
    ],
  },
  walkStart180R: {
    name: 'Walk_Start_180_R',
    gap: true,
    plants: [
      ['footR', 0.867],
      ['footL', 1.533],
    ],
    contacts: [
      ['footL', 0, 0.75],
      ['footR', 0, 0.183],
      ['footR', 0.867, 1.117],
    ],
  },
  jogStartFwd: {
    name: 'Jog_Start_Fwd',
    gap: true,
    plants: [
      ['footR', 0.6],
      ['footL', 1.033],
    ],
    contacts: [
      ['footL', 0, 0.533],
      ['footR', 0, 0.233],
      ['footR', 0.6, 0.683],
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
    contacts: [
      ['footL', 0, 0.183],
      ['footR', 0, 0.883],
      ['footL', 0.517, 1.2],
      ['footR', 1.333, 1.85],
      ['footL', 1.8, 1.983],
      ['footR', 2.3, 2.467],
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
    contacts: [
      ['footL', 0, 0.533],
      ['footR', 0, 0.217],
      ['footR', 0.667, 1.183],
      ['footL', 1.133, 1.317],
      ['footR', 1.633, 1.8],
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
    contacts: [
      ['footL', 0, 0.183],
      ['footR', 0, 0.85],
      ['footL', 0.517, 1.2],
      ['footR', 1.333, 1.85],
      ['footL', 1.8, 1.983],
      ['footR', 2.3, 2.467],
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
    contacts: [
      ['footL', 0, 0.483],
      ['footR', 0, 0.183],
      ['footR', 0.667, 1.233],
      ['footL', 1.167, 1.5],
      ['footR', 1.667, 1.833],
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
    contacts: [
      ['footL', 0, 1.133],
      ['footR', 0.667, 1.133],
    ],
  },
  walkStopR: {
    name: 'Walk_Stop_R',
    gap: true,
    plants: [
      ['footR', 0],
      ['footL', 0.667],
    ],
    contacts: [
      ['footR', 0, 0.317],
      ['footL', 0.667, 1.367],
      ['footR', 0.667, 0.733],
      ['footR', 0.9, 1.367],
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
    contacts: [
      ['footL', 0, 0.083],
      ['footR', 0.4, 0.567],
      ['footL', 0.933, 1.783],
      ['footR', 1.6, 3.033],
      ['footL', 2.217, 3.033],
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
    contacts: [
      ['footR', 0, 0.05],
      ['footL', 0.417, 0.617],
      ['footL', 0.733, 1.183],
      ['footR', 1.05, 2.467],
      ['footL', 1.667, 2.467],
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
    contacts: [
      ['footR', 0, 0.1],
      ['footL', 0.417, 0.7],
      ['footR', 0.95, 1.75],
      ['footL', 1.567, 2.083],
      ['footR', 2.167, 2.367],
      ['footL', 2.683, 2.733],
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
    contacts: [
      ['footL', 0, 0.1],
      ['footR', 0.417, 0.7],
      ['footL', 0.95, 1.75],
      ['footR', 1.55, 2.117],
      ['footL', 2.15, 2.367],
      ['footR', 2.667, 2.733],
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
    contacts: [
      ['footL', 0, 0.383],
      ['footR', 0.467, 2],
      ['footL', 1.033, 2],
    ],
  },
  turn90R: {
    name: 'Turn90_R',
    plants: [
      ['footL', 0],
      ['footR', 0.467],
      ['footL', 1],
    ],
    contacts: [
      ['footL', 0, 0.417],
      ['footR', 0.467, 2],
      ['footL', 1, 2],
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
    contacts: [
      ['footL', 0, 0.017],
      ['footR', 0, 0.25],
      ['footL', 0.233, 0.717],
      ['footR', 0.633, 1.117],
      ['footL', 1.033, 1.45],
      ['footR', 1.4, 1.667],
      ['footL', 1.617, 1.667],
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
    contacts: [
      ['footL', 0, 0.417],
      ['footR', 0.333, 0.783],
      ['footL', 0.767, 1.217],
      ['footR', 1.133, 1.55],
      ['footL', 1.533, 1.667],
    ],
  },

  // p385 Phase 3: the air, the landings, the slide, the tumble and the get-ups. The take-offs
  // start at their take-off (the graph's startPhase: Jump_Start's left foot lifting at 0.1 s,
  // Jump_Start_Running's push-off at 0.633), past their only plants, so they tell none; the air,
  // the slide's start and loop and the tumble don't step. None of them has contacts: the
  // take-offs' are before where they start (Jump_Start's found at its end are its feet in the air,
  // its root's height out of the heuristic's band), the air loop's are its lowest feet in the air,
  // and the slide's and the tumble's feet slide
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
    contacts: [
      ['footL', 0.1, 1.267],
      ['footR', 0.1, 1.267],
    ],
  },
  // The heuristic's footL at 0 is the landing it starts from, which the row into it hears as LAND;
  // its contact (0-0.117, the body already rolling on) left out too
  roll: {
    name: 'Roll',
    plants: [
      ['footL', 0.8],
      ['footR', 0.867],
    ],
    contacts: [
      ['footL', 0.8, 1.467],
      ['footR', 0.867, 1.467],
    ],
  },
  slideStart: { name: 'Slide_Start' },
  slideLoop: { name: 'Slide_Loop' },
  // The heuristic's footL at 0 is the feet sliding on the ground as it lies: not a step, nor a
  // contact (0-0.15)
  slideExit: {
    name: 'Slide_Exit',
    plants: [['footR', 0.183]],
    contacts: [['footR', 0.183, 0.3]],
  },
  // Phase 4 (L38): the tumble a log roll, and its start, bracing from the air pose into it, the
  // feet in the air
  tumbleStart: { name: 'Tumble_Start', gap: true },
  tumbleLoop: { name: 'Tumble_Loop', gap: true },
  // By hand (the heuristic found the right foot sliding to a stop at 0.633, lying): the right foot
  // set under the body, then the left stepping up to stand; the right's shuffle at 2.3-2.5 s lifts
  // under 3 cm. Its contacts by hand too, each plant to the end: the ones found are the feet lying
  // (the MPFB copy's last is the left's, 1.867-2.8)
  getUpFront: {
    name: 'GetUp_Front',
    gap: true,
    plants: [
      ['footR', 1.4],
      ['footL', 1.9],
    ],
    contacts: [
      ['footR', 1.4, 2.8],
      ['footL', 1.9, 2.8],
    ],
  },
  // By hand (the heuristic found none): the right foot's step as it stands (the MPFB copy's 1 frame
  // later, 1.35: the library's kept); the left is drawn in along the ground, not lifted. Its contact
  // by hand, the plant to the end: the library's found are the feet lying (0-0.05)
  getUpBack: {
    name: 'LayToIdle',
    plants: [['footR', 1.333]],
    contacts: [['footR', 1.333, 1.533]],
  },
  // Phase 4: the crouch. The enter steps the right foot back onto its toes, landing at the clip's
  // end (not found: its toes, 9 cm over the left foot's sole); played by a phase match, it tells
  // nothing anyway at its end
  crouchEnter: {
    name: 'Crouch_Enter',
    contacts: [
      ['footL', 0, 0.833],
      ['footR', 0, 0.2],
    ],
  },
  // The heuristic's footL at 0 is the crouched pose's flat foot (the right on its toes), not a step;
  // the MPFB copy's footR 1 frame later (0.65): the library's kept
  crouchExit: {
    name: 'Crouch_Exit',
    plants: [['footR', 0.633]],
    contacts: [
      ['footL', 0, 0.833],
      ['footR', 0.633, 0.683],
    ],
  },
  crouchIdle: {
    name: 'Crouch_Idle_Loop',
    // crouchMove's centre, synced on `feet`: a cycle over its length, which it played as without
    // markers (warned at every attach, p385 Phase 5), and no footstep
    syncMarkers: [
      ['footL', 0],
      ['footR', 1.467],
    ],
    contacts: [
      ['footL', 0, 2.933],
      ['footR', 0, 2.933],
    ],
  },
  crouchFwd: {
    name: 'Crouch_Fwd_Loop',
    plants: [
      ['footR', 0.967],
      ['footL', 1.967],
    ],
    contacts: [
      ['footR', 0.967, 1.683],
      ['footL', 1.967, 0.817],
    ],
  },
  crouchBwd: {
    name: 'Crouch_Bwd_Loop',
    plants: [
      ['footL', 0.367],
      ['footR', 1.367],
    ],
    contacts: [
      ['footL', 0.367, 1.25],
      ['footR', 1.367, 0.183],
    ],
  },
  crouchLeft: {
    name: 'Crouch_Left_Loop',
    plants: [
      ['footR', 0.833],
      ['footL', 1.85],
    ],
    contacts: [
      ['footR', 0.833, 0.183],
      ['footL', 1.183, 1.317],
      ['footL', 1.85, 0.367],
    ],
  },
  // By hand (the heuristic's footL 0.633 is the left foot settling, 0.18 s before the right's
  // landing, on both libraries): each foot's landing, where its speed falls under 0.4 m/s. Its
  // contacts by hand too, each from its landing to its lift (its speed over 0.4 m/s): the left is
  // down on its toes at 16-17 cm, out of the heuristic's band (which found 0.633-1.15 only)
  crouchRight: {
    name: 'Crouch_Right_Loop',
    plants: [
      ['footR', 0.7],
      ['footL', 1.7],
    ],
    contacts: [
      ['footR', 0.7, 0.25],
      ['footL', 1.7, 1.15],
    ],
  },
  // The MPFB copy's footL 2 frames earlier (0.067): the library's kept
  crouchFwdLeft: {
    name: 'Crouch_Fwd_L_Loop',
    plants: [
      ['footL', 0.1],
      ['footR', 1.1],
    ],
    contacts: [
      ['footL', 0.1, 0.617],
      ['footR', 1.1, 1.6],
    ],
  },
  crouchFwdRight: {
    name: 'Crouch_Fwd_R_Loop',
    plants: [
      ['footL', 0],
      ['footR', 1.033],
    ],
    contacts: [
      ['footL', 0, 0.617],
      ['footR', 1.033, 1.533],
    ],
  },
  crouchBwdLeft: {
    name: 'Crouch_Bwd_L_Loop',
    plants: [
      ['footL', 0.367],
      ['footR', 1.367],
    ],
    contacts: [
      ['footL', 0.367, 1.117],
      ['footR', 1.367, 0.183],
    ],
  },
  crouchBwdRight: {
    name: 'Crouch_Bwd_R_Loop',
    plants: [
      ['footL', 0.383],
      ['footR', 1.367],
    ],
    contacts: [
      ['footL', 0.383, 1.117],
      ['footR', 1.367, 0.183],
    ],
  },
  crouchTurn90L: {
    name: 'Crouch_Turn90_L',
    gap: true,
    plants: [['footL', 1.033]],
    contacts: [
      ['footL', 0, 0.45],
      ['footR', 0, 2],
      ['footL', 1.033, 2],
    ],
  },
  // The MPFB copy also finds a footL at 1 (the foot settling), and its contacts the left foot's
  // lift between (0.417-1): the library's kept, its left down throughout
  crouchTurn90R: {
    name: 'Crouch_Turn90_R',
    gap: true,
    plants: [
      ['footL', 0],
      ['footR', 0.433],
    ],
    contacts: [
      ['footL', 0, 2],
      ['footR', 0.433, 2],
    ],
  },
  // Their feet shuffle round, lifting under 3 cm: no steps
  crouchTurn180L: {
    name: 'Crouch_Turn180_L',
    gap: true,
    contacts: [
      ['footL', 0, 1.667],
      ['footR', 0, 1.667],
    ],
  },
  crouchTurn180R: {
    name: 'Crouch_Turn180_R',
    gap: true,
    contacts: [
      ['footL', 0, 1.667],
      ['footR', 0, 1.667],
    ],
  },
  // p386 U20-U22: the actions any character plays, the library's clips (each starts and ends on
  // Idle_Loop's first frame): the gesture layer's, the left arm and the head (`reach`, `take`: the
  // left hand furthest ahead), and the base's, full body (`lid`: the left hand lowest; `release`:
  // the throwing hand ahead of the head at its highest). The notifies' frames are p386 Phase 4
  // section 2's, the same on both libraries. The dance has none: the showcase's clip player row
  // registers Dance_Loop's in code, and a clip's notifies are the first registration's
  interact: { name: 'Interact', notifies: [['reach', 0.733, 'LEFT_HAND']] },
  take: { name: 'PickUp_Table', notifies: [['take', 0.267, 'LEFT_HAND']] },
  yes: { name: 'Yes' },
  no: { name: 'Idle_No_Loop' },
  interactLow: { name: 'Chest_Open', notifies: [['lid', 0.5, 'LEFT_HAND']] },
  throw: { name: 'OverhandThrow', notifies: [['release', 0.333, 'RIGHT_HAND']] },
  dance: { name: 'Dance_Loop' },
  // p386 U29: the hits, each from ahead, starting struck and ending on Idle_Loop's first frame (the
  // hit layer takes each from its own end); U30: the breath exertion adds, about its 0.95 s
  hitChest: { name: 'Hit_Chest' },
  hitHead: { name: 'Hit_Head' },
  hitStomach: { name: 'Hit_Stomach' },
  hitShoulderLeft: { name: 'Hit_Shoulder_L' },
  hitShoulderRight: { name: 'Hit_Shoulder_R' },
  breathHeavy: { name: 'Idle_Tired_Loop' },
  // p386 U10: the upper layers' slots, a stance's own, filled with the idle for the attach (it
  // needs a clip in every slot): `unarmedIdle` is `holstered`'s, where the layers are at weight 0
  // (never sampled); a stance whose set isn't on plays the idle there (the rifle's until U8's gate)
  ...Object.fromEntries(
    [
      'unarmedIdle',
      'pistolIdle',
      'pistolEquip',
      'pistolUnequip',
      'rifleIdle',
      'rifleEquip',
      'rifleUnequip',
      'carryIdle',
      'carryOneHandIdle',
      // p386 U14: the aim layer's poses and its reference (the idle against itself: nothing added)
      'pistolAimUp',
      'pistolAimNeutral',
      'pistolAimDown',
      // p386 U32: the rifle's, for an app's set to fill
      'rifleAimUp',
      'rifleAimNeutral',
      'rifleAimDown',
      // p386 U23, U24: the guns' shot and reload, and the carries' ways in and out, both the
      // stance layer's (`…Equip`, `…Unequip`) and the base's (`…PickUp`, `…PutDown`): without a
      // carry set a pick-up plays the idle on both layers
      'pistolFire',
      'pistolReload',
      'rifleFire',
      'rifleReload',
      'carryEquip',
      'carryUnequip',
      'carryPickUp',
      'carryPutDown',
      'carryOneHandEquip',
      'carryOneHandUnequip',
      'carryOneHandPickUp',
      'carryOneHandPutDown',
    ].map((slot) => [slot, { name: 'Idle_Loop' }])
  ),
};

/** The carries' ways in and out (p386 U23, the gap clips of Phase 4 section 2): each played by
 * the base and the stance's layer at once, so in two slots of the set (the same clip and notifies:
 * a clip's are the clip's), `grip` where the hands take the item and `release` where they leave it,
 * so an app attaches it to the rig's socket (`carryFrontR`, `carryR`) and detaches it there */
const CARRY_WAYS = {
  carryUp: { name: 'PickUp_Carry', gap: true, notifies: [['grip', 0.767, 'RIGHT_HAND']] },
  carryDown: { name: 'PutDown_Carry', gap: true, notifies: [['release', 1.167, 'RIGHT_HAND']] },
  lanternUp: { name: 'PickUp_Lantern', gap: true, notifies: [['grip', 0.833, 'RIGHT_HAND']] },
  lanternDown: {
    name: 'PutDown_Lantern',
    gap: true,
    notifies: [['release', 1.1, 'RIGHT_HAND']],
  },
} as const satisfies Record<string, SlotClip>;

/** The stances' sets (p386 U5, U10): the upper layers' slots each stance fills over the base set's,
 * by the stance's name (its `stance` Fact's name in `STANCE_FACTS`) */
const STANCE_SLOTS: Readonly<Record<string, Readonly<Record<string, SlotClip>>>> = {
  // The pistol's `grip` (p386 U9; `gapClips.py`' `pistol_grips`, at 30 fps): where the hand takes it
  // in the draw (frame 10 of 31) and leaves it in the holster (24 of 37), so an app moves it between
  // the rig's `holsterR` and `weaponR` sockets there
  pistol: {
    pistolIdle: { name: 'Pistol_Idle_Loop' },
    pistolEquip: {
      name: 'Pistol_Draw',
      gap: true,
      notifies: [['grip', 0.333, 'RIGHT_HAND']],
    },
    pistolUnequip: {
      name: 'Pistol_Holster',
      gap: true,
      notifies: [['grip', 0.8, 'RIGHT_HAND']],
    },
    // p386 U14: the aim's pitch poses (the barrel at -81.1°, 4.7° and 83.4°, the aim layer's blend
    // points from them), added against the neutral, which is the idle's first frame
    pistolAimUp: { name: 'Pistol_Aim_Up' },
    pistolAimNeutral: { name: 'Pistol_Aim_Neutral' },
    pistolAimDown: { name: 'Pistol_Aim_Down' },
    // p386 U24: the shot (`shot`: the kick's start) and the reload (`magIn`: the left hand back
    // at the pistol), from and back to the idle's first frame
    pistolFire: { name: 'Pistol_Shoot', notifies: [['shot', 0.033, 'RIGHT_HAND']] },
    pistolReload: { name: 'Pistol_Reload', notifies: [['magIn', 0.9, 'LEFT_HAND']] },
  },
  carry: {
    carryIdle: { name: 'Idle_Carry_Loop', gap: true },
    carryEquip: CARRY_WAYS.carryUp,
    carryUnequip: CARRY_WAYS.carryDown,
    carryPickUp: CARRY_WAYS.carryUp,
    carryPutDown: CARRY_WAYS.carryDown,
  },
  carryOneHand: {
    carryOneHandIdle: { name: 'Idle_Lantern_Loop' },
    carryOneHandEquip: CARRY_WAYS.lanternUp,
    carryOneHandUnequip: CARRY_WAYS.lanternDown,
    carryOneHandPickUp: CARRY_WAYS.lanternUp,
    carryOneHandPutDown: CARRY_WAYS.lanternDown,
  },
};

/** Each stance's value of the graph's `stance` Fact */
const STANCE_FACTS: Readonly<Record<string, string>> = {
  pistol: 'PISTOL',
  carry: 'CARRY',
  carryOneHand: 'CARRY_ONE_HAND',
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
    suffix: '',
    label: 'UAL',
  },
  {
    file: 'humanoidLocomotionMpfb.clipSet.json',
    name: 'Humanoid locomotion (MPFB human)',
    description:
      "The humanoidLocomotion graph's clips retargeted onto the MPFB human (mpfbHumanClips, mpfbHumanGapClips), the same slots and plants as humanoidLocomotion.clipSet.json. Written by devTools/animation/buildHumanoidLocomotion.ts: change its table, not this file.",
    importId: 'mpfbHumanClips',
    gapImportId: 'mpfbHumanGapClips',
    suffix: 'Mpfb',
    label: 'MPFB human',
  },
] as const;

type Library = (typeof LOCOMOTION_LIBRARIES)[number];

/** The feet's roles: a notify's `bone` resolves on any rig with a role map */
const FOOT_ROLE = { footL: 'LEFT_FOOT', footR: 'RIGHT_FOOT' } as const;
/** A notify is told for the AnimState in front of a crossfade only */
const NOTIFY_MIN_WEIGHT = 0.5;

const toClip = (
  { name, gap, plants, syncMarkers, contacts, notifies }: SlotClip,
  library: Library
) => {
  const clip = gap ? { importId: library.gapImportId, name } : name;
  if (!plants && !syncMarkers && !contacts && !notifies) return clip;
  return {
    clip,
    ...(syncMarkers && {
      markers: syncMarkers.map(([marker, time]) => ({ name: marker, time })),
    }),
    ...(plants && {
      markers: plants.map(([marker, time]) => ({ name: marker, time })),
      notifies: plants.map(([marker, time]) => ({
        name: marker,
        time,
        minWeight: NOTIFY_MIN_WEIGHT,
        bone: FOOT_ROLE[marker],
      })),
    }),
    ...(contacts && {
      contacts: contacts.map(([marker, start, end]) => ({ foot: FOOT_ROLE[marker], start, end })),
    }),
    ...(notifies && {
      notifies: notifies.map(([notify, time, bone]) => ({ name: notify, time, bone })),
    }),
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

/** The stances' names (`STANCE_SLOTS`' keys: `pistol`, `carry`, `carryOneHand`), each its set's
 * name on an instance */
export const HUMANOID_STANCES = Object.keys(STANCE_SLOTS);

/** A stance's set for a library, as its JSON file holds it */
export const buildStanceClipSet = (library: Library, stance: string) => {
  const words = stance.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`);
  return {
    $schema: '../../../../.schemas/clipSet.schema.json',
    name: `Humanoid ${words} (${library.label})`,
    description: `The humanoidLocomotion graph's clips for the ${STANCE_FACTS[stance]} stance (the Fact stance) from ${library.importId}: its upper layers' AnimStates'${stance.startsWith('carry') ? ", the pick-up's and the put-down's in the base too (one clip on both layers)" : ''}, put on over ${library.file.replace('.clipSet.json', '')} with setAnimationClipSet under the name '${stance}', once, when the character gets the item. Written by devTools/animation/buildHumanoidLocomotion.ts: change its table, not this file.`,
    importId: library.importId,
    clips: Object.fromEntries(
      Object.entries(STANCE_SLOTS[stance]).map(([slot, def]) => [slot, toClip(def, library)])
    ),
  };
};

/** Every set the script writes: its file's name and text */
export const listHumanoidClipSetFiles = () =>
  LOCOMOTION_LIBRARIES.flatMap((library) => [
    { file: library.file, text: formatLocomotionClipSet(library) },
    ...HUMANOID_STANCES.map((stance) => ({
      file: `humanoid${stance[0].toUpperCase()}${stance.slice(1)}${library.suffix}.clipSet.json`,
      text: `${JSON.stringify(buildStanceClipSet(library, stance), null, 2)}\n`,
    })),
  ]);

const main = () => {
  const isCheck = process.argv.includes('--check');
  let stale = 0;
  for (const { file: name, text } of listHumanoidClipSetFiles()) {
    const file = path.join(HUMANOID_LOCOMOTION_DIR, name);
    if (isCheck) {
      const isSame = fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text;
      if (!isSame) stale++;
      console.log(`${isSame ? '✓' : '✗'} ${name}`);
    } else {
      fs.mkdirSync(HUMANOID_LOCOMOTION_DIR, { recursive: true });
      console.log(`${writeFileIfChanged(file, text) ? 'wrote' : 'unchanged'} ${name}`);
    }
  }
  if (stale) process.exitCode = 1;
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
