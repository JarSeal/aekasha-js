import { ComponentType, createMeshEntity, getECSWorld, lwarn, spawnImportedAsset } from 'aekasha';
import {
  getAimAngles,
  getAnimState,
  onAnimationNotify,
  setAnimationClipSet,
  setAnimationFact,
  setAnimationGraphAsync,
  setAnimationTarget,
  type AimAngles,
  type GetAimAnglesOptions,
} from 'aekasha/animation';
import { createLabel, createText, type TextObject } from 'aekasha/text';
import {
  createCopyItems,
  holdCarryAtOnce,
  onCopyNotify,
  setHandTargets,
  updateCopyItems,
  updateCopyStance,
  type CopyItems,
} from './animationShowcaseItems';
import { RING_VELOCITIES } from './animationShowcaseLocomotionLegs';
import { getCopyX, getCopyZ, type ShowcaseRow } from './animationShowcaseRows';
import { LOCOMOTION_STANCE_LABELS, type LocomotionStance } from './animationShowcaseStances';

// animationShowcase's upper body block (p389 Phase 1 section 2), on the front stage: every stance of
// the toolkit's `humanoidLocomotion` graph over every gait at once, side by side, where the
// locomotion row's stances meet whichever leg its script runs. A copy per gait (the columns: idle,
// a walk, a jog, a crouch walk) and stance (the lines, front to back: the pistol aimed at a target
// ahead, the lantern, the crate: the crate's idle has the shortest name, at the back where the
// columns are narrowest on screen), on Ækasha mannequins without bodies, as the animation bench's
// TOOLKIT path: the graph attached in code, its locomotion Facts written once by the row (the move
// held at the graph's `move` and `crouchMove` points, played in place), the stance's item put on
// its socket and the `stance` Fact set straight (no pick-up). The pistol's draw plays from the
// holster (its `grip` notify moves the pistol, `animationShowcaseItems.ts`), so at the scene
// runner's probe (2 s) every copy is in its stance's idle. The gaits' names head the columns in
// front, the stances' the lines on the left; each copy's label its upper layers' AnimState. p403
// Phase 3: each pistol's barrel on its target exactly (the graph's AIM_IK, its `aim` target the
// target, its `barrel` the pistol), and every copy's head following an orb that sweeps across in
// front of the block (the graph's LOOK_AT, its `lookAt` target; a pistol copy's chest kept on its
// aim). p404 Phase 3: each pistol held in both hands (the graph's left HAND_IK on its
// `supportGrip`), and the crates by their sides (its `carryHandleL` and `carryHandleR`), the walk's
// and the crouch walk's 0.5 m wide against the clips' 0.38. A look, on the frame clock: nothing here
// is a physics body.

/** A gait of the block: its label (`UPPER_BODY_GAIT_LABELS`), its speed forward (m/s, a point of
 * the graph's blend spaces: `RING_VELOCITIES`' forward), its `locomotionState`, and whether it's
 * crouched */
export type UpperBodyGait = {
  label: string;
  speed: number;
  locomotionState: 'IDLE' | 'WALK' | 'RUN' | 'CROUCH_WALK';
  isCrouched: boolean;
};

/** The block's columns, left to right */
export const UPPER_BODY_GAITS: readonly UpperBodyGait[] = [
  { label: 'idle', speed: 0, locomotionState: 'IDLE', isCrouched: false },
  {
    label: 'walk',
    speed: RING_VELOCITIES.walk.forward[1],
    locomotionState: 'WALK',
    isCrouched: false,
  },
  {
    label: 'jog',
    speed: RING_VELOCITIES.jog.forward[1],
    locomotionState: 'RUN',
    isCrouched: false,
  },
  {
    label: 'crouch walk',
    speed: RING_VELOCITIES.crouch.forward[1],
    locomotionState: 'CROUCH_WALK',
    isCrouched: true,
  },
];

/** The block's lines, front to back (the `stance` Fact's names; their labels
 * `UPPER_BODY_STANCE_LABELS`) */
export const UPPER_BODY_STANCES: readonly LocomotionStance[] = [
  'PISTOL',
  'CARRY_ONE_HAND',
  'CARRY',
];

/** The toolkit's graph and its locomotion clip set, by id (the scene's characters list them) */
const GRAPH_ID = 'humanoidLocomotion';
const LOCOMOTION_SET = 'humanoidLocomotion';
/** The stances' clip sets, each put on under its name (the Ækasha mannequin's: the UAL library's) */
const STANCE_SETS = {
  pistol: 'humanoidPistol',
  carry: 'humanoidCarry',
  carryOneHand: 'humanoidCarryOneHand',
} as const;

/**
 * `groundGap`, held: past the graph's 0.8 m, so its `FOOT_LOCK` (and `FOOT_IK`) stay off. A copy
 * without a body plays its gait in place, so a foot planted on the floor slides back under it,
 * which a lock would hold in the world and let go of at its reach, step after step.
 */
const NO_FLOOR_GAP = 1;

/** Where a pistol copy's target is, from its feet: ahead (+z, toward the camera) and up, m */
export const AIM_TARGET = { ahead: 4, up: 1.3 };
/** Where an aim is taken from: the right hand (the locomotion row's) */
const AIM_FROM: GetAimAnglesOptions = { role: 'RIGHT_HAND' };
const aimAngles: AimAngles = { yaw: 0, pitch: 0 };

// p403 Phase 3
/** The look's orb, which every copy's head follows: in front of the front line (m), its height
 * (m), how far past the outer columns it sweeps (m) and a sweep's length (s, the frame clock: at
 * the scene runner's probe, 2 s, it's right of the centre) */
export const LOOK_ORB = { ahead: 2.5, up: 2, beyond: 1, period: 10 } as const;

/** Where the look's orb is at a time (s), into `out` */
export const writeLookOrb = (
  row: ShowcaseRow,
  time: number,
  out: { x: number; y: number; z: number }
) => {
  const left = getCopyX(row, 0);
  const right = getCopyX(row, UPPER_BODY_GAITS.length - 1);
  const half = (right - left) / 2 + LOOK_ORB.beyond;
  out.x = (left + right) / 2 + half * Math.sin((time / LOOK_ORB.period) * Math.PI * 2);
  out.y = LOOK_ORB.up;
  out.z = getCopyZ(row, 0) + LOOK_ORB.ahead;
  return out;
};

/** How high over its copy's feet a label stands, m (the locomotion row's), and its size (CSS px:
 * one short line, under the default 14, so a line's labels fit its columns in the scene runner's
 * 1024 px view) */
const LABEL_Y = 2.1;
const LABEL_SIZE = 10;
/** The labels' distance fade (m, from the camera): whole within the block's preset (its farthest,
 * the back line's, about 29 m), gone from the landings row's in front of it (42 m and more) */
export const UPPER_BODY_LABEL_FADE = { near: 32, far: 38 };
const FONT = 'plexSans';
/** The headers' size, m, and colour (the other rows' copy labels') */
export const HEADER_SIZE = 0.35;
const HEADER_COLOR = '#c8d0d8';
/** The gaits' headers: ahead of the pistols' targets (m, from the front line); the stances': left
 * of the first column (m, from its copies) */
const GAIT_HEADER_AHEAD = 5.2;
const STANCE_HEADER_LEFT = 2.4;

/** A header of the block: its text, where it stands (on the ground, facing +z) and its anchor */
export type UpperBodyHeader = {
  text: string;
  x: number;
  z: number;
  anchor: 'BOTTOM_CENTER' | 'BOTTOM_RIGHT';
};

/** The block's headers: a gait's over each column, in front of the block; a stance's left of each
 * line */
export const getUpperBodyHeaders = (row: ShowcaseRow): UpperBodyHeader[] => {
  const columns = UPPER_BODY_GAITS.length;
  return [
    ...UPPER_BODY_GAITS.map(({ label }, i) => ({
      text: label,
      x: getCopyX(row, i),
      z: row.z + GAIT_HEADER_AHEAD,
      anchor: 'BOTTOM_CENTER' as const,
    })),
    ...UPPER_BODY_STANCES.map((stance, line) => ({
      text: LOCOMOTION_STANCE_LABELS[stance],
      x: getCopyX(row, 0) - STANCE_HEADER_LEFT,
      z: getCopyZ(row, line * columns),
      anchor: 'BOTTOM_RIGHT' as const,
    })),
  ];
};

/** A copy's gait and stance, by its index in the row (its lines of `UPPER_BODY_GAITS.length`), and
 * its crate: the walk's and the crouch walk's the wide one, whose sides the hands meet by the graph's
 * `HAND_IK`s, beside the clips' crate in the idle and the jog */
export const getUpperBodyCopy = (index: number) => ({
  gait: UPPER_BODY_GAITS[index % UPPER_BODY_GAITS.length],
  stance: UPPER_BODY_STANCES[Math.floor(index / UPPER_BODY_GAITS.length)],
  crate: (index % UPPER_BODY_GAITS.length) % 2 === 1 ? ('WIDE' as const) : ('CLIP' as const),
});

/** Writes a gait's Facts, once: held, so the graph plays its start, then its loop, in place */
const writeGaitFacts = (entityId: number, gait: UpperBodyGait) => {
  const isMoving = gait.speed > 0;
  setAnimationFact(entityId, 'isGrounded', true);
  setAnimationFact(entityId, 'groundGap', NO_FLOOR_GAP);
  setAnimationFact(entityId, 'speed', gait.speed);
  setAnimationFact(entityId, 'targetSpeed', gait.speed);
  setAnimationFact(entityId, 'velocityForward', gait.speed);
  setAnimationFact(entityId, 'intentForward', isMoving ? 1 : 0);
  setAnimationFact(entityId, 'intentAmount', isMoving ? 1 : 0);
  setAnimationFact(entityId, 'locomotionState', gait.locomotionState);
  setAnimationFact(entityId, 'wantsCrouch', gait.isCrouched);
  setAnimationFact(entityId, 'crouchBlend', gait.isCrouched ? 1 : 0);
};

/** The upper layers' AnimState, when one isn't holstered: `pistolIdle`, `carryIdle` */
const describeUpperState = (entityId: number) => {
  const upper = getAnimState(entityId, 'upper');
  if (upper && upper !== 'holstered') return upper;
  const oneHand = getAnimState(entityId, 'upperOneHand');
  return oneHand && oneHand !== 'holstered' ? oneHand : '';
};

/** What the row's owner gives it: whether the visit is still on, and where its frame updates (by
 * the frame clock's time, s) and its removers go */
export type UpperBodyRowOptions = {
  isCurrent: () => boolean;
  addUpdate: (update: (time: number) => void) => void;
  addRemover: (remove: () => void) => void;
};

/**
 * Spawns the block's copies one after another, each on the toolkit graph with its gait's Facts, its
 * stance's sets, item and Fact, and its label (its upper layers' AnimState), with the gaits' and
 * stances' headers and the look's orb, and adds their frame updates: the orb, each copy's look at
 * it, the pistol copies' aims, the pistol between its sockets, the labels.
 */
export const spawnUpperBodyRowAsync = async (row: ShowcaseRow, opts: UpperBodyRowOptions) => {
  const world = getECSWorld();
  for (const { text, x, z, anchor } of getUpperBodyHeaders(row)) {
    createText({
      font: FONT,
      text,
      size: HEADER_SIZE,
      color: HEADER_COLOR,
      anchor,
      position: { x, y: 0.05, z },
    });
  }
  // The look's orb, placed first each frame: the copies' updates set their `lookAt` to it
  const orb = createMeshEntity(
    { geo: 'animationShowcaseLookOrbGeo', mat: 'animationShowcaseLookOrb' },
    { appId: `animationShowcase_${row.id}:lookOrb` }
  );
  const orbPlace = writeLookOrb(row, 0, { x: 0, y: 0, z: 0 });
  const orbTransform = { pos: orbPlace };
  world.setTransform(orb, orbTransform);
  opts.addUpdate((time) => {
    writeLookOrb(row, time, orbPlace);
    world.setTransform(orb, orbTransform);
  });
  const itemsByInstance = new Map<number, CopyItems>();
  // The pistol from the holster into the hand at the draw's grip
  opts.addRemover(
    onAnimationNotify(({ notify, clip, entityId, boneIndex }) => {
      const items = itemsByInstance.get(entityId);
      if (items) onCopyNotify(items, notify, clip, boneIndex, 0);
    })
  );
  for (let i = 0; i < row.copies.length; i++) {
    const { gait, stance, crate } = getUpperBodyCopy(i);
    const x = getCopyX(row, i);
    const z = getCopyZ(row, i);
    const id = `animationShowcase_${row.id}_${i}`;
    const { animationEntityId: entityId } = await spawnImportedAsset(row.importId, {
      transform: { position: { x, y: 0, z } },
      material: row.material,
      castShadow: true,
      receiveShadow: true,
      entityOpts: { appId: id },
    });
    if (!opts.isCurrent()) return;
    if (entityId === undefined) {
      lwarn(`animationShowcase: "${row.importId}" spawned no animated instance.`);
      continue;
    }
    const isAttached = await setAnimationGraphAsync(entityId, GRAPH_ID, {
      clipSets: { locomotion: LOCOMOTION_SET },
    });
    if (!opts.isCurrent()) return;
    if (!isAttached) {
      lwarn(`animationShowcase: the upper body copy "${id}" refused the graph "${GRAPH_ID}".`);
      continue;
    }
    for (const [setName, set] of Object.entries(STANCE_SETS)) {
      setAnimationClipSet(entityId, setName, set);
    }
    writeGaitFacts(entityId, gait);
    const items = createCopyItems(id, entityId, opts.isCurrent, crate);
    itemsByInstance.set(entityId, items);
    setHandTargets(items);
    if (stance === 'CARRY' || stance === 'CARRY_ONE_HAND') holdCarryAtOnce(items, stance);
    else updateCopyStance(items, stance);
    const isAiming = stance === 'PISTOL';
    const target = { x, y: AIM_TARGET.up, z: z + AIM_TARGET.ahead };
    // The IK targets' sources, made once (a call copies them)
    const aimSource = { position: target };
    const lookSource = { position: orbPlace };
    if (isAiming) {
      world.setTransform(items.target, { pos: target });
      const sphere = world.getComponent(items.target, ComponentType.OBJECT3D)?.value;
      if (sphere) sphere.visible = true;
    }
    const label: TextObject = createLabel({
      id: `${id}:label`,
      font: FONT,
      size: LABEL_SIZE,
      fade: UPPER_BODY_LABEL_FADE,
      target: entityId,
      offset: { x: 0, y: LABEL_Y, z: 0 },
    });
    let shown = '';
    opts.addUpdate((time) => {
      updateCopyItems(items, getAnimState(entityId, 'upper'), time);
      if (isAiming && getAimAngles(entityId, target, aimAngles, AIM_FROM)) {
        setAnimationFact(entityId, 'aimYaw', aimAngles.yaw);
        setAnimationFact(entityId, 'aimPitch', aimAngles.pitch);
        setAnimationTarget(entityId, 'aim', aimSource);
      }
      setAnimationTarget(entityId, 'lookAt', lookSource);
      // The upper layers' AnimState alone (the base's is its column's gait: `idle`, `move`,
      // `crouchMove`), so a line's labels fit side by side
      const text = describeUpperState(entityId) || '—';
      if (text === shown) return;
      shown = text;
      label.setText(text);
    });
  }
};
