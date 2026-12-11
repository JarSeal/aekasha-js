import type { AnimationClipRef } from 'aekasha/animation';

// animationShowcase's stage: a row per model, front to back, each its copies side by side facing
// the camera (+z). The narrow rows are in front and the wide ones behind, so a row's camera preset
// (above and in front of it, framing its width) looks over the rows before it. The graph row
// (p384) is in front of them all, below the overview's frame and behind every other row's preset
// camera, so it shows in its own preset only. Pure: the scene file spawns from it, the presets are
// worked out from it.

/** The p381 humans' clips, by name in their clip library and its gap clips */
const HUMAN_CLIPS = [
  'Idle_Loop',
  'Walk_Fwd_Loop',
  'Jog_Fwd_Loop',
  'Sprint_Loop',
  'Crouch_Fwd_Loop',
  'Jump_Loop',
  'Dance_Loop',
  'Pistol_Idle_Loop',
];
const HUMAN_GAP_CLIPS = ['Tumble_Loop', 'Walk_Stop_L'];

/** A copy of a row: its label, and the clip it loops (none: the player and graph rows' own setup,
 * or at rest), or the scene JSON's character it is (made by the scene load, not spawned here) */
export type ShowcaseCopy = { label: string; clip?: AnimationClipRef; character?: string };

/** A row: its id (the camera preset's, `?animationShowcaseView=`), title, model, material, copies
 * and place */
export type ShowcaseRow = {
  id: string;
  title: string;
  importId: string;
  material: string;
  copies: ShowcaseCopy[];
  /** The copies' distance apart, m */
  spacing: number;
  /** The row's depth on the stage (its copies' z) */
  z: number;
  /** About how tall the model stands, m (the preset frames it) */
  height: number;
};

const libraryCopies = (library: string, gapLibrary: string): ShowcaseCopy[] => [
  ...HUMAN_CLIPS.map((name) => ({ label: name, clip: { importId: library, name } })),
  ...HUMAN_GAP_CLIPS.map((name) => ({ label: name, clip: { importId: gapLibrary, name } })),
];

const ownCopies = (names: string[]): ShowcaseCopy[] =>
  names.map((name) => ({ label: name, clip: name }));

/** The player row's copies: each one's behaviour is the scene file's (`PLAYER_BEHAVIOURS`, by
 * index) */
export const PLAYER_ROW_LABELS = [
  'crossFadeTo every 2 s',
  'PING_PONG Interact',
  'Walk speed -1',
  'Jog speed 0.5',
  'Walk speed 2',
  'Walk_Fwd + Walk_L 50/50',
  'ONCE, chained on END',
  'notifies',
];

/** The graph row's copies: each one's graph is the graph module's (`animationShowcaseGraph.ts`'
 * `GRAPH_COPIES`, by index), the switches' kind and whether its walk and run are synced; the last
 * is the scene JSON's character (`GRAPH_ROW_CHARACTER`) */
export const GRAPH_ROW_LABELS = [
  'CROSSFADE',
  'INERTIALIZE',
  'FROZEN',
  'CROSSFADE unsynced',
  'clip set swap',
  'JSON character',
];

/** The graph row's JSON character (p384 Phase 4): the scene JSON's `characters` entry, at the
 * row's last copy's place, on the graph by its `animation` */
export const GRAPH_ROW_CHARACTER = 'animationShowcaseRunner';

export const SHOWCASE_ROWS: ShowcaseRow[] = [
  {
    id: 'graph',
    title: 'The animation graph',
    importId: 'aekashaMannequin',
    material: 'animationShowcaseVertexColors',
    copies: GRAPH_ROW_LABELS.map((label, i) =>
      i === GRAPH_ROW_LABELS.length - 1 ? { label, character: GRAPH_ROW_CHARACTER } : { label }
    ),
    spacing: 2.4,
    z: 7,
    height: 1.9,
  },
  {
    id: 'chest',
    title: 'treasureChest (node animation)',
    importId: 'treasureChest',
    material: 'animationShowcaseVertexColors',
    copies: [
      { label: 'Rattle', clip: 'Rattle' },
      { label: 'Open / Close on END' },
      { label: 'at rest' },
    ],
    spacing: 1.6,
    z: 0,
    height: 0.6,
  },
  {
    id: 'tentacle',
    title: 'tentacle (soft skin, morph target)',
    importId: 'tentacle',
    material: 'animationShowcaseVertexColors',
    copies: ownCopies(['Idle_Loop', 'Pulse_Loop', 'Strike']),
    spacing: 2.4,
    z: -7,
    height: 1.8,
  },
  {
    id: 'arm',
    title: 'roboticArm (rigid skin)',
    importId: 'roboticArm',
    material: 'animationShowcaseVertexColors',
    copies: ownCopies(['Idle_Loop', 'PickPlace_Loop', 'Reach_Grab']),
    spacing: 2.8,
    z: -14,
    height: 1.9,
  },
  {
    id: 'player',
    title: 'The clip player',
    importId: 'ualMannequin',
    material: 'animationShowcasePlayer',
    copies: PLAYER_ROW_LABELS.map((label) => ({ label })),
    spacing: 2.4,
    z: -21,
    height: 1.9,
  },
  {
    id: 'ualMannequin',
    title: 'ualMannequin × ualHumanoid',
    importId: 'ualMannequin',
    material: 'animationShowcaseMannequin',
    copies: libraryCopies('ualHumanoid', 'ualHumanoid_gapClips'),
    spacing: 1.8,
    z: -28,
    height: 1.9,
  },
  {
    id: 'aekashaMannequin',
    title: 'aekashaMannequin × ualHumanoid',
    importId: 'aekashaMannequin',
    material: 'animationShowcaseVertexColors',
    copies: libraryCopies('ualHumanoid', 'ualHumanoid_gapClips'),
    spacing: 1.8,
    z: -35,
    height: 1.9,
  },
  {
    id: 'mpfbHuman',
    title: 'mpfbHuman × mpfbHumanClips',
    importId: 'mpfbHuman',
    material: 'animationShowcaseSkin',
    copies: libraryCopies('mpfbHumanClips', 'mpfbHumanGapClips'),
    spacing: 1.8,
    z: -42,
    height: 1.8,
  },
  {
    id: 'horse',
    title: 'horse (quadruped)',
    importId: 'horse',
    material: 'animationShowcaseHorse',
    copies: ownCopies([
      'Idle',
      'Idle_2',
      'Idle_Headlow',
      'Eating',
      'Walk',
      'Gallop',
      'Gallop_Jump',
      'Jump_toIdle',
      'Attack_Headbutt',
      'Attack_Kick',
      'Idle_HitReact_Left',
      'Idle_HitReact_Right',
      'Death',
    ]),
    spacing: 2.4,
    z: -50,
    height: 1.7,
  },
];

/** A copy's x: the row centred on x 0 */
export const getCopyX = (row: ShowcaseRow, index: number) =>
  (index - (row.copies.length - 1) / 2) * row.spacing;

/** A camera pose: where it stands and the point it looks at */
export type ShowcasePose = {
  pos: { x: number; y: number; z: number };
  look: { x: number; y: number; z: number };
};

/** The overview: the scene camera's pose in its JSON */
export const OVERVIEW_POSE: ShowcasePose = {
  pos: { x: 0, y: 16, z: 18 },
  look: { x: 0, y: 0, z: -22 },
};

/** The presets look down at this angle */
const PRESET_PITCH = (32 * Math.PI) / 180;
/** Room around a row's copies and its labels, m */
const PRESET_MARGIN = 1;

/**
 * A row's camera preset: in front of it and above, at `PRESET_PITCH`, as far as framing its width
 * (and height) needs at the camera's vertical field of view and aspect.
 */
export const getRowPose = (row: ShowcaseRow, fovDegrees: number, aspect: number): ShowcasePose => {
  const tanV = Math.tan((fovDegrees * Math.PI) / 360);
  const tanH = tanV * aspect;
  const halfWidth = (row.copies.length * row.spacing) / 2 + PRESET_MARGIN;
  const halfHeight = row.height / 2 + PRESET_MARGIN;
  const distance = Math.max(halfWidth / tanH, halfHeight / tanV);
  // A little in front of the row: its labels and title are there, to about 1.8 m
  const look = { x: 0, y: row.height / 2, z: row.z + 0.6 };
  return {
    pos: {
      x: 0,
      y: look.y + distance * Math.sin(PRESET_PITCH),
      z: look.z + distance * Math.cos(PRESET_PITCH),
    },
    look,
  };
};
