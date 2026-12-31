import type { AnimationClipRef } from 'aekasha/animation';
import { CROWD_CAMERA, CROWD_COPIES } from './animationShowcaseCrowdLayout';
import { LANDING_COPIES, LANDING_ROW_CHARACTERS } from './animationShowcaseLandingLegs';

// animationShowcase's stage: a row per model, front to back, each its copies side by side facing
// the camera (+z). The narrow rows are in front and the wide ones behind, so a row's camera preset
// (above and in front of it, framing its width) looks over the rows before it. The graph row
// (p384) is in front of them, below the overview's frame and behind every other row's preset
// camera, so it shows in its own preset only; the locomotion row (p385) in front of it all, on a
// ground of its own behind every other camera, its preset framing the ground its characters run
// over. In front of that ground, the front stage (p389, past `FRONT_STAGE_Z`): its rows behind every
// camera of the stage's rows, so they show in their own presets only, and their keys come after the
// stage's; each one in front of the last (behind its camera too). The overview stands over the
// front stage and frames every row but the crowd (p389 S4). Pure: the scene file spawns from it,
// the presets are worked out from it.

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

/** Where the main stage's ground ends toward the camera (z, m); the front stage's rows are past it */
export const FRONT_STAGE_Z = 40;

/** A copy of a row: its label, and the clip it loops (none: the player and graph rows' own setup,
 * or at rest), or the scene JSON's character it is (made by the scene load, not spawned here), and
 * its model when it isn't the row's (the crowd's) */
export type ShowcaseCopy = {
  label: string;
  clip?: AnimationClipRef;
  character?: string;
  importId?: string;
};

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
  /** The row's depth on the stage (its copies' z; a block's front line's) */
  z: number;
  /** A block: its copies in lines of `columns` (in order, from the front line back), `spacing` m
   * apart */
  lines?: { columns: number; spacing: number };
  /** About how tall the model stands, m (the preset frames it) */
  height: number;
  /** The ground its copies move over, when they run (the preset frames it, not their width) */
  area?: ShowcaseArea;
  /** Its own preset, in place of one framing it (the crowd's third-person camera inside it) */
  pose?: ShowcasePose;
};

/** A row's ground on x and z, m */
export type ShowcaseArea = { minX: number; maxX: number; minZ: number; maxZ: number };

const libraryCopies = (library: string, gapLibrary: string): ShowcaseCopy[] => [
  ...HUMAN_CLIPS.map((name) => ({ label: name, clip: { importId: library, name } })),
  ...HUMAN_GAP_CLIPS.map((name) => ({ label: name, clip: { importId: gapLibrary, name } })),
];

const ownCopies = (names: string[]): ShowcaseCopy[] =>
  names.map((name) => ({ label: name, clip: name }));

/** The upper body block's gaits (its columns, left to right) and stances (its lines, front to
 * back): every stance over every gait, on the toolkit graph without bodies
 * (`animationShowcaseUpperBody.ts`) */
export const UPPER_BODY_GAIT_LABELS = ['idle', 'walk', 'jog', 'crouch walk'];
export const UPPER_BODY_STANCE_LABELS = ['pistol', 'one-hand carry', 'carry'];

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

/** The creature row's (p405 Phase 3): its front line's tentacles by their case, left to right,
 * and its back line's horses by the clip each plays */
export const CREATURE_TENTACLE_CASES = ['still', 'carried', 'striking', 'in the wind', 'reaching'];
export const CREATURE_HORSE_CLIPS = ['Idle', 'Walk', 'Gallop', 'Attack_Kick', 'Idle_HitReact_Left'];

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

/** The locomotion row's JSON characters (p385), the scene JSON's `characters` entries at its
 * copies' places, on the toolkit's `humanoidLocomotion` graph by their `animation`, run by
 * `animationShowcaseLocomotion.ts`' script */
export const LOCOMOTION_ROW_CHARACTERS = [
  'animationShowcaseLocomotion',
  'animationShowcaseLocomotionMpfb',
];

export const SHOWCASE_ROWS: ShowcaseRow[] = [
  {
    id: 'locomotion',
    title: 'Humanoid locomotion',
    importId: 'aekashaMannequin',
    material: 'animationShowcaseVertexColors',
    copies: [
      { label: 'aekashaMannequin', character: LOCOMOTION_ROW_CHARACTERS[0] },
      { label: 'mpfbHuman', character: LOCOMOTION_ROW_CHARACTERS[1] },
    ],
    spacing: 8,
    z: 22,
    height: 1.9,
    // The script's paths (its test checks them inside): each copy's stars from its place outward,
    // the dash 8 m toward the camera, the stops' slides, the jumps' run-ups and reaches. The
    // ledges and ramps at the copies' outer sides are outside it, at its far side, where the
    // preset's view is wider (the test checks them in view)
    area: { minX: -10, maxX: 10, minZ: 19, maxZ: 33 },
  },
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
  // The front stage (p389), its rows' keys after the stage's
  {
    id: 'upperBody',
    title: 'Upper body over each gait',
    importId: 'aekashaMannequin',
    material: 'animationShowcaseVertexColors',
    copies: UPPER_BODY_STANCE_LABELS.flatMap((stance) =>
      UPPER_BODY_GAIT_LABELS.map((gait) => ({ label: `${gait} · ${stance}` }))
    ),
    spacing: 2.8,
    z: 58,
    lines: { columns: UPPER_BODY_GAIT_LABELS.length, spacing: 3.5 },
    // Its labels over the heads
    height: 2.6,
    // The block, its labels and headers (the stances' left of it), the pistols' targets and the
    // gaits' headers in front of it, the title at its front edge (the preset looks at x 0)
    area: { minX: -9.8, maxX: 9.8, minZ: 50, maxZ: 64.5 },
  },
  {
    id: 'landings',
    title: 'Landings from heights',
    importId: 'aekashaMannequin',
    material: 'animationShowcaseVertexColors',
    copies: LANDING_COPIES.map(({ label }, i) => ({
      label,
      character: LANDING_ROW_CHARACTERS[i],
    })),
    spacing: 4,
    z: 92,
    // A body lifted 5.5 m, its top and its label
    height: 7.5,
    // The copies and their tumbles, the jogs' run-ups and run-outs
    // (`animationShowcaseLandingLegs.ts`), the title at its front edge
    area: { minX: -12, maxX: 12, minZ: 85, maxZ: 101 },
  },
  // p405 Phase 3: past the landings row's camera, and under the overview's (out of its frame,
  // which reaches the ground at about z 106)
  {
    id: 'creatures',
    title: 'Secondary motion: springs',
    importId: 'tentacle',
    material: 'animationShowcaseVertexColors',
    copies: [
      ...CREATURE_TENTACLE_CASES.map((label) => ({ label, importId: 'tentacle' })),
      ...CREATURE_HORSE_CLIPS.map((label) => ({ label, importId: 'horse' })),
    ],
    spacing: 3.5,
    z: 125.5,
    lines: { columns: 5, spacing: 4 },
    // The horses' labels over their heads
    height: 2.4,
    // The block, the horses side on (their tails behind them to the right), the carried
    // tentacle's sway and the reaching one's orb, the title at its front edge
    area: { minX: -9.5, maxX: 9.5, minZ: 120, maxZ: 127.5 },
  },
  {
    id: 'crowd',
    title: 'Animation LOD: a crowd',
    importId: 'aekashaMannequin',
    material: 'animationShowcaseMannequin',
    copies: CROWD_COPIES.map(({ importId, gait }) => ({ label: gait, importId })),
    // Placed by `getCrowdPlaces` (seeded, round its camera), not in a line
    spacing: 0,
    z: CROWD_CAMERA.z,
    height: 1.9,
    pose: {
      pos: { x: 0, y: CROWD_CAMERA.height, z: CROWD_CAMERA.z },
      look: { x: 0, y: CROWD_CAMERA.lookHeight, z: CROWD_CAMERA.z - CROWD_CAMERA.lookAhead },
    },
  },
];

/** A copy's x: the row (a block's lines) centred on x 0 */
export const getCopyX = (row: ShowcaseRow, index: number) => {
  const columns = row.lines?.columns ?? row.copies.length;
  return ((index % columns) - (columns - 1) / 2) * row.spacing;
};

/** A copy's z: the row's, or its line's in a block (`lines`, from the front line back) */
export const getCopyZ = (row: ShowcaseRow, index: number) =>
  row.lines ? row.z - Math.floor(index / row.lines.columns) * row.lines.spacing : row.z;

/** A camera pose: where it stands and the point it looks at */
export type ShowcasePose = {
  pos: { x: number; y: number; z: number };
  look: { x: number; y: number; z: number };
};

/** The overview: the scene camera's pose in its JSON, over the front stage looking back over
 * every row but the crowd (round its own camera, behind this one), the front stage's in front,
 * then the locomotion row and the stage's (p389 S4; the Hub image's view) */
export const OVERVIEW_POSE: ShowcasePose = {
  pos: { x: 0, y: 33, z: 129 },
  look: { x: 0, y: 0, z: 72 },
};

/** The presets look down at this angle */
const PRESET_PITCH = (32 * Math.PI) / 180;
/** Room around a row's copies and its labels, m */
const PRESET_MARGIN = 1;

/** How far inside the view's edges an area's corners stay, in NDC */
const AREA_NDC_LIMIT = 0.92;
/** The steps a preset backs away by until its area fits, m */
const AREA_STEP = 0.25;

/** Whether a point is inside the view, `limit` in (NDC, default `AREA_NDC_LIMIT`), from a pose
 * (x 0, looking along z and down, no roll: its right is +x) */
const isInView = (
  pose: ShowcasePose,
  tanV: number,
  tanH: number,
  x: number,
  y: number,
  z: number,
  limit = AREA_NDC_LIMIT
) => {
  const fx = pose.look.x - pose.pos.x;
  const fy = pose.look.y - pose.pos.y;
  const fz = pose.look.z - pose.pos.z;
  const length = Math.sqrt(fx * fx + fy * fy + fz * fz);
  // The view's forward, its right (forward × up, on the ground) and its up (right × forward)
  const [ax, ay, az] = [fx / length, fy / length, fz / length];
  const rightLength = Math.sqrt(az * az + ax * ax);
  const [rx, rz] = [-az / rightLength, ax / rightLength];
  const [ux, uy, uz] = [-rz * ay, rz * ax - rx * az, rx * ay];
  const [vx, vy, vz] = [x - pose.pos.x, y - pose.pos.y, z - pose.pos.z];
  const depth = vx * ax + vy * ay + vz * az;
  if (depth <= 0) return false;
  const ndcX = (vx * rx + vz * rz) / (depth * tanH);
  const ndcY = (vx * ux + vy * uy + vz * uz) / (depth * tanV);
  return Math.abs(ndcX) <= limit && Math.abs(ndcY) <= limit;
};

/** A row's area's preset: looking at its middle at `PRESET_PITCH`, backed away until its corners,
 * on the ground and at the row's height, are in view */
const getAreaPose = (row: ShowcaseRow, area: ShowcaseArea, tanV: number, tanH: number) => {
  const look = { x: 0, y: row.height / 2, z: (area.minZ + area.maxZ) / 2 };
  const pose: ShowcasePose = { pos: { x: 0, y: 0, z: 0 }, look };
  const fits = () => {
    for (const x of [area.minX, area.maxX]) {
      for (const z of [area.minZ, area.maxZ]) {
        for (const y of [0, row.height]) {
          if (!isInView(pose, tanV, tanH, x, y, z)) return false;
        }
      }
    }
    return true;
  };
  for (let distance = AREA_STEP; ; distance += AREA_STEP) {
    pose.pos.y = look.y + distance * Math.sin(PRESET_PITCH);
    pose.pos.z = look.z + distance * Math.cos(PRESET_PITCH);
    if (fits()) return pose;
  }
};

/**
 * A row's camera preset: in front of it and above, at `PRESET_PITCH`, as far as framing its width
 * (and height) needs at the camera's vertical field of view and aspect; a row with an `area`, as
 * far as framing that; a row with its own `pose`, that.
 */
export const getRowPose = (row: ShowcaseRow, fovDegrees: number, aspect: number): ShowcasePose => {
  if (row.pose) return row.pose;
  const tanV = Math.tan((fovDegrees * Math.PI) / 360);
  const tanH = tanV * aspect;
  if (row.area) return getAreaPose(row, row.area, tanV, tanH);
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

/** Whether a point (world x, y, z, m) is in a row's preset's view, `limit` in from its edges (NDC,
 * default `AREA_NDC_LIMIT`; 1 the whole frame), at the camera's vertical field of view and aspect */
export const isInRowView = (
  row: ShowcaseRow,
  fovDegrees: number,
  aspect: number,
  x: number,
  y: number,
  z: number,
  limit?: number
) => {
  const tanV = Math.tan((fovDegrees * Math.PI) / 360);
  return isInView(getRowPose(row, fovDegrees, aspect), tanV, tanV * aspect, x, y, z, limit);
};
