import type * as THREE from 'three/webgpu';
import {
  cameraLookAtPoint,
  ComponentType,
  createMeshEntity,
  ECSSystemStage,
  existsOrThrow,
  getActionMap,
  getECSWorld,
  getEntityIdByAppId,
  lwarn,
  registerOnSceneExit,
  spawnImportedAsset,
} from 'aekasha';
import {
  attachToBone,
  crossFadeTo,
  detachFromBone,
  getAimAngles,
  getAnimFootLock,
  getAnimState,
  getAnimStatePart,
  getAnimTilt,
  getAnimYawDrift,
  onAnimationClipEvent,
  onAnimationNotify,
  playClip,
  registerClipNotifies,
  setAnimationClipSet,
  setAnimationFact,
  unregisterClipNotifies,
  type AimAngles,
  type AnimationClipEvent,
  type BoneSocketOffset,
  type GetAimAnglesOptions,
} from 'aekasha/animation';
import { createLabel, createText, type TextObject } from 'aekasha/text';
import { createGraphRow } from './animationShowcaseGraph';
import { startLocomotionScript } from './animationShowcaseLocomotion';
import { startShowcaseRunner } from './animationShowcaseRunner';
import {
  getLocomotionStance,
  LOCOMOTION_STANCE_LABELS,
  parseHeldStance,
  writeAimTargetOffset,
  type LocomotionStance,
} from './animationShowcaseStances';
import {
  getCopyX,
  getRowPose,
  OVERVIEW_POSE,
  SHOWCASE_ROWS,
  type ShowcasePose,
  type ShowcaseRow,
} from './animationShowcaseRows';

// p382 Phase 5's showcase of the animation feature: p381's models on a row each, every copy
// looping one clip in place with its name under it (`animationShowcaseRows.ts`), and the clip
// player's row: a crossfade cycle, ping-pong, reverse, half and double speed, two clips weighed
// 50/50, a chain of ONCE clips on their END events, and a clip's notifies. The chest's Open /
// Close plays on END events too (the render-time prop path: no colliders). In front of them, the
// animation graph's row (p384 Phases 3-4, `animationShowcaseGraph.ts`; its JSON character, the
// scene JSON's, runs on the physics steps, `animationShowcaseRunner.ts`), and in front of that the
// locomotion row (p385: two JSON characters on the toolkit's `humanoidLocomotion` graph, run by a
// script on the physics steps, `animationShowcaseLocomotion.ts`, each labelled with its AnimState,
// its Phrase part, its drift, its tilt, its feet's locks and its leg; p386: its stances on the
// graph's upper layers every 12 s, unarmed, pistol, carry and one-hand carry, holding the toolkit's
// pistol, a crate or a lantern box at its rig's sockets, `?animationShowcaseArmed=true` from the
// pistol, `?animationShowcaseStance=<name>` one stance held; armed, each aims at a target sweeping
// round it, its aim Facts from `getAimAngles`). Keys 1-9 and - move the camera to a row's preset, 0 back to the overview;
// `?animationShowcaseView=<row id>|overview` starts it there (the scene runner's variants).
// Everything runs on the animation clock and the frame clock, which the test bridge's fixed frames
// make the same on every run, or on the physics steps.

export const ANIMATION_SHOWCASE_SCENE_ID = 'animationShowcase';
const CAMERA_APP_ID = 'animationShowcaseCamera';
const SYSTEM_ID = 'animationShowcase:frame';
const FONT = 'plexSans';
const VIEW_PARAM = 'animationShowcaseView';
/** `?animationShowcaseArmed=true`: the locomotion row's stances from the pistol */
const ARMED_PARAM = 'animationShowcaseArmed';
/** `?animationShowcaseStance=<name>`: the locomotion row held in one stance (`PISTOL`, …) */
const STANCE_PARAM = 'animationShowcaseStance';
/** Seconds a camera move takes */
const MOVE_SECONDS = 0.8;

const COLORS = { title: '#f2f4f7', label: '#c8d0d8', flash: '#ffd166' };
/** The labels' and the row title's sizes and their distances in front of the row, m */
const LABEL_SIZE = 0.17;
const LABEL_Z = 0.8;
const TITLE_SIZE = 0.3;
const TITLE_Z = 1.6;

/** The library the player row's clips are in */
const LIBRARY = 'ualHumanoid';
const libraryClip = (name: string) => ({ importId: LIBRARY, name });
/** The clip the player row's notifies copy plays (1 s), its two notifies the code's: a clip no
 * clip set of the scene names, since a registration replaces the clip's notifies for every
 * instance (the walk loops' are the sets' foot plants, which the graph rows' characters tell) */
const NOTIFY_CLIP = 'Dance_Loop';

/** What a player row copy needs at its setup: its instance and label, and the frame clock's
 * scheduler */
type PlayerCopy = { entityId: number; label: TextObject };
type Schedule = (delaySeconds: number, fn: () => void) => void;

/** The visit's state: the frame clock, the scheduled calls, the listeners' removers */
type Visit = {
  isCurrent: boolean;
  time: number;
  scheduled: { at: number; fn: () => void }[];
  removers: (() => void)[];
  /** The clip events the scene acts on, by entity */
  onClipEvent: Map<number, (event: Readonly<AnimationClipEvent>) => void>;
  graphRow: ReturnType<typeof createGraphRow>;
  /** The locomotion row's label updates (the frame system's) */
  locomotionLabels: (() => void)[];
  /** Whether the locomotion row's stances start at the pistol rather than unarmed */
  isArmedFirst: boolean;
  /** The locomotion row's stance held for the visit, null: by the clock */
  heldStance: LocomotionStance | null;
};

/** The player row's behaviours, by copy (`PLAYER_ROW_LABELS`' order) */
const PLAYER_BEHAVIOURS: ((copy: PlayerCopy, visit: Visit, schedule: Schedule) => void)[] = [
  // A crossfade every 2 s, round four clips
  ({ entityId }, _visit, schedule) => {
    const cycle = ['Idle_Loop', 'Walk_Fwd_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop'];
    let index = 0;
    playClip(entityId, libraryClip(cycle[index]));
    const next = () => {
      index = (index + 1) % cycle.length;
      crossFadeTo(entityId, libraryClip(cycle[index]), { duration: 0.3 });
      schedule(2, next);
    };
    schedule(2, next);
  },
  ({ entityId }) => playClip(entityId, libraryClip('Interact'), { loop: 'PING_PONG' }),
  ({ entityId }) => playClip(entityId, libraryClip('Walk_Fwd_Loop'), { speed: -1 }),
  ({ entityId }) => playClip(entityId, libraryClip('Jog_Fwd_Loop'), { speed: 0.5 }),
  ({ entityId }) => playClip(entityId, libraryClip('Walk_Fwd_Loop'), { speed: 2 }),
  // Two clips of one length at half weight each: a diagonal walk
  ({ entityId }) => {
    playClip(entityId, libraryClip('Walk_Fwd_Loop'), { weight: 0.5 });
    playClip(entityId, libraryClip('Walk_L_Loop'), { weight: 0.5 });
  },
  // Jump_Start → Jump_Loop twice → Jump_Land → a second's rest → again, each step on an event
  ({ entityId }, visit, schedule) => {
    let loops = 0;
    const start = () =>
      crossFadeTo(entityId, libraryClip('Jump_Start'), { duration: 0.15, loop: 'ONCE', from: 0 });
    visit.onClipEvent.set(entityId, ({ type, clip }) => {
      if (type === 'END' && clip === 'Jump_Start') {
        loops = 0;
        crossFadeTo(entityId, libraryClip('Jump_Loop'), { duration: 0.15, from: 0 });
      } else if (type === 'LOOP' && clip === 'Jump_Loop' && ++loops === 2) {
        crossFadeTo(entityId, libraryClip('Jump_Land'), { duration: 0.15, loop: 'ONCE', from: 0 });
      } else if (type === 'END' && clip === 'Jump_Land') {
        schedule(1, start);
      }
    });
    start();
  },
  // Two notifies a cycle on NOTIFY_CLIP (registered for the clip, so filtered by entity here):
  // the label shows the last one, flashing
  ({ entityId, label }, visit, schedule) => {
    playClip(entityId, libraryClip(NOTIFY_CLIP));
    visit.removers.push(
      onAnimationNotify(({ notify, time, entityId: notified }) => {
        if (notified !== entityId) return;
        label.setText(`notify "${notify}" at ${time.toFixed(2)} s`);
        label.setColor(COLORS.flash);
        schedule(0.25, () => label.setColor(COLORS.label));
      })
    );
  },
];

/** The chest's Open / Close: each on the other's END, after a second */
const setUpChestOpenClose = (entityId: number, visit: Visit, schedule: Schedule) => {
  const play = (clip: 'Open' | 'Close') =>
    crossFadeTo(entityId, clip, { duration: 0, loop: 'ONCE', from: 0 });
  visit.onClipEvent.set(entityId, ({ type, clip }) => {
    if (type !== 'END') return;
    schedule(1, () => play(clip === 'Open' ? 'Close' : 'Open'));
  });
  play('Open');
};

const createCopyLabel = (text: string, position: THREE.Vector3Like, size: number, color: string) =>
  createText({ font: FONT, text, size, color, anchor: 'BOTTOM_CENTER', position });

/** Spawns a row's copies (one after another) with their labels, and starts their clips */
const spawnRowAsync = async (row: ShowcaseRow, visit: Visit, schedule: Schedule) => {
  // The row's title centred in front of its labels (an area's front edge), inside its camera
  // preset's frame
  const title = createText({
    font: FONT,
    text: row.title,
    size: TITLE_SIZE,
    color: COLORS.title,
    anchor: 'BOTTOM_CENTER',
    position: { x: 0, y: 0.05, z: row.area ? row.area.maxZ : row.z + TITLE_Z },
  });
  if (row.id === 'graph') visit.graphRow.setTitle(title);
  if (row.id === 'locomotion') {
    showLocomotionRow(row, visit);
    return;
  }
  for (let i = 0; i < row.copies.length; i++) {
    const copy = row.copies[i];
    const x = getCopyX(row, i);
    if (copy.character) {
      showSceneCharacter(row, i, visit);
      continue;
    }
    const { animationEntityId } = await spawnImportedAsset(row.importId, {
      transform: { position: { x, y: 0, z: row.z } },
      material: row.material,
      castShadow: true,
      receiveShadow: true,
      entityOpts: { appId: `animationShowcase_${row.id}_${i}` },
    });
    // The scene may have been left while it spawned
    if (!visit.isCurrent) return;
    const label = createCopyLabel(
      copy.label,
      { x, y: 0.05, z: row.z + LABEL_Z },
      LABEL_SIZE,
      COLORS.label
    );
    if (animationEntityId === undefined) {
      lwarn(`animationShowcase: "${row.importId}" spawned no animated instance.`);
      continue;
    }
    if (row.id === 'player')
      PLAYER_BEHAVIOURS[i]?.({ entityId: animationEntityId, label }, visit, schedule);
    else if (row.id === 'graph') await visit.graphRow.attachAsync(i, animationEntityId, label);
    else if (row.id === 'chest' && i === 1) setUpChestOpenClose(animationEntityId, visit, schedule);
    else if (copy.clip) playClip(animationEntityId, copy.clip);
  }
};

/** The graph row's JSON character (made by the scene load, on its graph by its `animation`): its
 * meshes' stand-in offset, its label at its start, its run on the steps */
const showSceneCharacter = (row: ShowcaseRow, index: number, visit: Visit) => {
  const world = getECSWorld();
  const characterId = row.copies[index].character!;
  const entityId = getEntityIdByAppId(characterId, world);
  const instance =
    entityId === undefined ? undefined : world.getComponent(entityId, ComponentType.ANIMATION);
  const label = createCopyLabel(
    row.copies[index].label,
    { x: getCopyX(row, index), y: 0.05, z: row.z + LABEL_Z },
    LABEL_SIZE,
    COLORS.label
  );
  if (entityId === undefined || !instance) {
    lwarn(
      `animationShowcase: the scene JSON's character "${characterId}" has no animated instance.`
    );
    return;
  }
  visit.graphRow.addCharacter(index, entityId, label);
  visit.removers.push(startShowcaseRunner(world, characterId));
};

/** How high over its character's place a locomotion label stands, m */
const LOCOMOTION_LABEL_Y = 2.1;

/** A locomotion copy's AnimState, its Phrase part, its drift and its tilt (whole degrees, so a
 * label is set again only when they change): `move · start:walkStart90L · drift 12° left`,
 * `getUpBack · tilt 84°` */
const describeLocomotionState = (entityId: number) => {
  const state = getAnimState(entityId, 'base') ?? '—';
  const part = getAnimStatePart(entityId, 'base');
  const degrees = Math.round(((getAnimYawDrift(entityId) ?? 0) * 180) / Math.PI);
  const drift =
    degrees === 0 ? '' : ` · drift ${Math.abs(degrees)}° ${degrees > 0 ? 'left' : 'right'}`;
  const tiltDegrees = Math.round(((getAnimTilt(entityId) ?? 0) * 180) / Math.PI);
  const tilt = tiltDegrees === 0 ? '' : ` · tilt ${tiltDegrees}°`;
  return `${state}${part ? ` · ${part}` : ''}${drift}${tilt}`;
};

/** A foot's lock (`FOOT_LOCK`, in tenths while it blends back, so a label is set again only when
 * it changes): `L held`, `R 0.4`, `R free` */
const describeFootLock = (entityId: number, foot: 'LEFT' | 'RIGHT') => {
  const lock = getAnimFootLock(entityId, foot) ?? 0;
  const shown = lock >= 1 ? 'held' : lock <= 0 ? 'free' : lock.toFixed(1);
  return `${foot === 'LEFT' ? 'L' : 'R'} ${shown}`;
};

/** A locomotion copy's library's suffix on the stance sets' names (p386: `humanoidPistol`,
 * `humanoidPistolMpfb`), by its character */
const LOCOMOTION_SET_SUFFIXES: Record<string, string> = {
  animationShowcaseLocomotion: '',
  animationShowcaseLocomotionMpfb: 'Mpfb',
};
/** The stances' clip sets (without the library's suffix), each put on under its name once: the
 * toolkit graph's upper layers play them for the `stance` Fact */
const STANCE_SETS = {
  pistol: 'humanoidPistol',
  carry: 'humanoidCarry',
  carryOneHand: 'humanoidCarryOneHand',
} as const;
/** The lantern-sized box hangs from the hand at `carryR` (the socket is the grip, upright) */
const LANTERN_OFFSET = { position: { x: 0, y: -0.14, z: 0 } };

type PistolSocket = 'weaponR' | 'holsterR';

/** A locomotion copy's items: the toolkit's pistol (spawned, so maybe not there yet), the crate
 * and the lantern box (the scene's own meshes, hidden while not carried) */
type CopyItems = {
  instance: number;
  pistol: number | undefined;
  /** Where the pistol is to be, and where it's attached (null: not yet) */
  pistolSocket: PistolSocket;
  pistolAttached: PistolSocket | null;
  crate: number;
  lantern: number;
  isCrateCarried: boolean;
  isLanternCarried: boolean;
  /** The aim target's sphere (shown while armed) */
  target: number;
  isAiming: boolean;
};

/** Puts the copy's pistol in a socket (attached once it's spawned; again only on a change) */
const placePistol = (items: CopyItems, socket: PistolSocket) => {
  items.pistolSocket = socket;
  if (items.pistol === undefined || items.pistolAttached === socket) return;
  items.pistolAttached = socket;
  attachToBone(items.pistol, { instance: items.instance, socket });
};

/** Shows a carried item at its socket, or hides it and takes it off */
const carryItem = (
  item: number,
  instance: number,
  isCarried: boolean,
  socket: string,
  offset?: BoneSocketOffset
) => {
  const object = getECSWorld().getComponent(item, ComponentType.OBJECT3D)?.value;
  if (isCarried) attachToBone(item, { instance, socket, offset });
  else detachFromBone(item);
  if (object) object.visible = isCarried;
};

/** A copy's items, the crate and the lantern box made hidden and the pistol spawned (in its
 * holster till the graph says otherwise) */
const createCopyItems = (character: string, instance: number, visit: Visit): CopyItems => {
  const hidden = (appId: string, geo: string, mat: string) => {
    const entityId = createMeshEntity({ geo, mat, castShadow: true }, { appId });
    const object = getECSWorld().getComponent(entityId, ComponentType.OBJECT3D)?.value;
    if (object) object.visible = false;
    return entityId;
  };
  const items: CopyItems = {
    instance,
    pistol: undefined,
    pistolSocket: 'holsterR',
    pistolAttached: null,
    crate: hidden(`${character}:crate`, 'animationShowcaseCrateGeo', 'animationShowcaseCrate'),
    lantern: hidden(
      `${character}:lantern`,
      'animationShowcaseLanternGeo',
      'animationShowcaseLantern'
    ),
    isCrateCarried: false,
    isLanternCarried: false,
    target: hidden(`${character}:target`, 'animationShowcaseTargetGeo', 'animationShowcaseTarget'),
    isAiming: false,
  };
  void spawnImportedAsset('pistol', {
    material: 'animationShowcaseVertexColors',
    castShadow: true,
    entityOpts: { appId: `${character}:pistol` },
  }).then(({ meshEntityIds }) => {
    if (!visit.isCurrent || meshEntityIds[0] === undefined) return;
    items.pistol = meshEntityIds[0];
    placePistol(items, items.pistolSocket);
  });
  return items;
};

/**
 * A copy's items by its upper layers' AnimStates, each frame: the pistol in the hand while its idle
 * plays and in the holster outside the draw and the holster (whose `grip` notifies move it: a
 * draw or a holster under a full-body AnimState, the layer at 0, tells none), the crate at
 * `carryFront` in the two-hand carry and the box at `carryR` in the one-hand carry.
 */
const updateCopyItems = (items: CopyItems, upper: string | undefined, oneHand?: string) => {
  if (upper === 'pistolIdle') placePistol(items, 'weaponR');
  else if (upper !== 'pistolEquip' && upper !== 'pistolUnequip') placePistol(items, 'holsterR');
  const isCrateCarried = upper === 'carryIdle';
  if (isCrateCarried !== items.isCrateCarried) {
    items.isCrateCarried = isCrateCarried;
    carryItem(items.crate, items.instance, isCrateCarried, 'carryFront');
  }
  const isLanternCarried = oneHand === 'carryOneHandIdle';
  if (isLanternCarried !== items.isLanternCarried) {
    items.isLanternCarried = isLanternCarried;
    carryItem(items.lantern, items.instance, isLanternCarried, 'carryR', LANTERN_OFFSET);
  }
};

// p386 Phase 3
/** Where an aim is taken from: the right hand, which the barrel's line runs close by (the wrist
 * about 8 cm under the bore: 8-9 cm of miss at the target; from the chest, the default, 22-26 cm,
 * the barrel's line running that far right of the chest's) */
const AIM_FROM: GetAimAnglesOptions = { role: 'RIGHT_HAND' };
const aimTarget = { x: 0, y: 0, z: 0 };
const aimAngles: AimAngles = { yaw: 0, pitch: 0 };

/** Whole degrees of an angle and its side: `34° left`, `12° up` */
const describeAngle = (radians: number, positive: string, negative: string) => {
  const degrees = Math.round((radians * 180) / Math.PI);
  return degrees === 0 ? '0°' : `${Math.abs(degrees)}° ${degrees > 0 ? positive : negative}`;
};

/**
 * A copy's aim, each frame: while it's armed, its target placed round its body by the clock
 * (`writeAimTargetOffset`) and shown, its `aimYaw` and `aimPitch` Facts from `getAimAngles` to it
 * (the graph's aim layer and `AIM_YAW` turn the pistol onto it); else the target hidden.
 * @returns the aim's words for the label (`aim 34° left 12° up`), '' unarmed
 */
const updateCopyAim = (
  items: CopyItems,
  entityId: number,
  isAiming: boolean,
  seconds: number,
  isMirrored: boolean
) => {
  const world = getECSWorld();
  if (isAiming !== items.isAiming) {
    items.isAiming = isAiming;
    const target = world.getComponent(items.target, ComponentType.OBJECT3D)?.value;
    if (target) target.visible = isAiming;
  }
  const body = world.getComponent(entityId, ComponentType.OBJECT3D)?.value;
  if (!isAiming || !body) return '';
  writeAimTargetOffset(seconds, isMirrored, aimTarget);
  aimTarget.x += body.position.x;
  aimTarget.y += body.position.y;
  aimTarget.z += body.position.z;
  world.setTransform(items.target, { pos: aimTarget });
  if (!getAimAngles(entityId, aimTarget, aimAngles, AIM_FROM)) return '';
  setAnimationFact(entityId, 'aimYaw', aimAngles.yaw);
  setAnimationFact(entityId, 'aimPitch', aimAngles.pitch);
  return `aim ${describeAngle(aimAngles.yaw, 'left', 'right')} ${describeAngle(aimAngles.pitch, 'up', 'down')}`;
};

/** The upper layers' AnimState, when one of them isn't holstered: `pistolEquip` */
const describeUpperState = (upper: string | undefined, oneHand: string | undefined) => {
  if (upper && upper !== 'holstered') return upper;
  if (oneHand && oneHand !== 'holstered') return oneHand;
  return '';
};

/** The locomotion row's JSON characters (made by the scene load, on the toolkit graph by their
 * `animation`): the script on the steps, and a label over each, its stance and upper AnimState,
 * its base AnimState, its feet's locks and its leg. Their stance on the frame clock (a look, not
 * the simulation; `animationShowcaseStances.ts`): each copy's library's stance sets put on once
 * under their names (`pistol`, `carry`, `carryOneHand`; unseen while the upper layers are at 0),
 * its `stance` Fact set at each turn (the graph draws, holsters and switches, the layers easing
 * in and out by themselves); its pistol moved between the rig's `holsterR` and `weaponR` sockets on
 * the draw's and the holster's `grip` notifies, the crate at `carryFront` and the lantern box at
 * `carryR` while carried (p386 Phase 2) */
const showLocomotionRow = (row: ShowcaseRow, visit: Visit) => {
  const world = getECSWorld();
  const script = startLocomotionScript(
    world,
    row.copies.map(({ character }, i) => {
      const x = getCopyX(row, i);
      // The copy on the left runs it mirrored, so the two stars spread outward
      return { characterId: character!, x, z: row.z, isMirrored: x < 0 };
    })
  );
  visit.removers.push(script.stop);
  const itemsByInstance = new Map<number, CopyItems>();
  // The pistol in the hand at the draw's grip, back in the holster at the holster's
  visit.removers.push(
    onAnimationNotify(({ notify, clip, entityId }) => {
      const items = itemsByInstance.get(entityId);
      if (!items || notify !== 'grip') return;
      if (clip === 'Pistol_Draw') placePistol(items, 'weaponR');
      else if (clip === 'Pistol_Holster') placePistol(items, 'holsterR');
    })
  );
  row.copies.forEach(({ character, label: name }, i) => {
    const entityId = getEntityIdByAppId(character!, world);
    if (entityId === undefined || !world.getComponent(entityId, ComponentType.ANIMATION)) {
      lwarn(
        `animationShowcase: the scene JSON's character "${character}" has no animated instance.`
      );
      return;
    }
    const label = createLabel({
      // By id (`getText`), for a page script logging the row
      id: `${character}:label`,
      font: FONT,
      target: entityId,
      offset: { x: 0, y: LOCOMOTION_LABEL_Y, z: 0 },
      align: 'LEFT',
    });
    const items = createCopyItems(character!, entityId, visit);
    itemsByInstance.set(entityId, items);
    // The copy running its script mirrored aims round the other way
    const isMirrored = getCopyX(row, i) < 0;
    let shown = '';
    let hasSets = false;
    let stance: LocomotionStance | null = null;
    visit.locomotionLabels.push(() => {
      // Once its graph is on (`getAnimState` answers), its stance sets, then its stance by the clock
      if (!hasSets && getAnimState(entityId, 'base') !== undefined) {
        hasSets = true;
        const suffix = LOCOMOTION_SET_SUFFIXES[character!] ?? '';
        for (const [setName, set] of Object.entries(STANCE_SETS))
          setAnimationClipSet(entityId, setName, `${set}${suffix}`);
      }
      const stanceNow = visit.heldStance ?? getLocomotionStance(visit.time, visit.isArmedFirst);
      if (hasSets && stanceNow !== stance) {
        stance = stanceNow;
        setAnimationFact(entityId, 'stance', stance);
      }
      const upper = getAnimState(entityId, 'upper');
      const oneHand = getAnimState(entityId, 'upperOneHand');
      updateCopyItems(items, upper, oneHand);
      const aim = updateCopyAim(items, entityId, stance === 'PISTOL', visit.time, isMirrored);
      const word = stance ? LOCOMOTION_STANCE_LABELS[stance] : '';
      const upperState = describeUpperState(upper, oneHand);
      // The stance on a line of its own (none unarmed and holstered): on the first, the two
      // copies' labels met at the row's framing
      const stanceLine =
        word || upperState
          ? `${[word || 'unarmed', upperState].filter(Boolean).join(' · ')}\n`
          : '';
      // The aim on a line of its own too: beside the stance, the two copies' labels met again
      const aimLine = aim ? `${aim}\n` : '';
      const feet = `feet ${describeFootLock(entityId, 'LEFT')} · ${describeFootLock(entityId, 'RIGHT')}`;
      const text = `${name}: ${describeLocomotionState(entityId)}\n${stanceLine}${aimLine}${feet}\n${script.getLegLabel(i)}`;
      if (text === shown) return;
      shown = text;
      label.setText(text);
    });
  });
};

/** The camera: its presets by key and its move between them on the frame clock */
const createCameraMover = () => {
  const world = getECSWorld();
  const cameraId = existsOrThrow(
    getEntityIdByAppId(CAMERA_APP_ID, world),
    `animationShowcase: no camera "${CAMERA_APP_ID}".`
  );
  const camera = world.getComponent(cameraId, ComponentType.OBJECT3D)?.value as
    | THREE.PerspectiveCamera
    | undefined;
  const from: ShowcasePose = structuredClone(OVERVIEW_POSE);
  const to: ShowcasePose = structuredClone(OVERVIEW_POSE);
  const shown: ShowcasePose = structuredClone(OVERVIEW_POSE);
  let progress = 1;

  const apply = (pose: ShowcasePose) => {
    world.setTransform(cameraId, { pos: pose.pos });
    cameraLookAtPoint(cameraId, pose.look, world);
  };
  const getPose = (viewId: string): ShowcasePose | null => {
    if (viewId === 'overview') return OVERVIEW_POSE;
    const row = SHOWCASE_ROWS.find((candidate) => candidate.id === viewId);
    return row ? getRowPose(row, camera?.fov ?? 50, camera?.aspect ?? 16 / 9) : null;
  };
  const copyPose = (out: ShowcasePose, pose: ShowcasePose) => {
    Object.assign(out.pos, pose.pos);
    Object.assign(out.look, pose.look);
  };

  return {
    /** Moves the camera to a view's pose: at once, or over `MOVE_SECONDS` */
    goTo: (viewId: string, isAtOnce: boolean) => {
      const pose = getPose(viewId);
      if (!pose) return;
      copyPose(from, shown);
      copyPose(to, pose);
      progress = isAtOnce ? 1 : 0;
      if (isAtOnce) {
        copyPose(shown, pose);
        apply(shown);
      }
    },
    /** Advances a move by the frame's delta (the frame system) */
    step: (dt: number) => {
      if (progress >= 1) return;
      progress = Math.min(1, progress + dt / MOVE_SECONDS);
      const t = progress * progress * (3 - 2 * progress);
      const lerp = (a: number, b: number) => a + (b - a) * t;
      shown.pos.x = lerp(from.pos.x, to.pos.x);
      shown.pos.y = lerp(from.pos.y, to.pos.y);
      shown.pos.z = lerp(from.pos.z, to.pos.z);
      shown.look.x = lerp(from.look.x, to.look.x);
      shown.look.y = lerp(from.look.y, to.look.y);
      shown.look.z = lerp(from.look.z, to.look.z);
      apply(shown);
    },
  };
};

/** The keys' actions (`animationShowcaseKeys.inputMap.json`): the overview, then the rows front
 * to back (`SHOWCASE_ROWS`' order) */
const VIEW_ACTION_IDS = [
  'view0',
  'view1',
  'view2',
  'view3',
  'view4',
  'view5',
  'view6',
  'view7',
  'view8',
  'view9',
  'view10',
] as const;

export const scene = async () => {
  const world = getECSWorld();
  const visit: Visit = {
    isCurrent: true,
    time: 0,
    scheduled: [],
    removers: [],
    onClipEvent: new Map(),
    graphRow: createGraphRow(),
    locomotionLabels: [],
    isArmedFirst: new URLSearchParams(window.location.search).get(ARMED_PARAM) === 'true',
    heldStance: parseHeldStance(new URLSearchParams(window.location.search).get(STANCE_PARAM)),
  };
  const schedule: Schedule = (delaySeconds, fn) => {
    visit.scheduled.push({ at: visit.time + delaySeconds, fn });
  };

  const camera = createCameraMover();
  const wanted = new URLSearchParams(window.location.search).get(VIEW_PARAM);
  if (wanted) camera.goTo(wanted, true);

  const keys = getActionMap('animationShowcaseKeys');
  if (keys) {
    VIEW_ACTION_IDS.forEach((actionId, i) => {
      const viewId = i === 0 ? 'overview' : SHOWCASE_ROWS[i - 1].id;
      visit.removers.push(keys.onPressed(actionId, () => camera.goTo(viewId, false)));
    });
  }

  registerClipNotifies(libraryClip(NOTIFY_CLIP), [
    { name: 'a', time: 0 },
    { name: 'b', time: 0.5 },
  ]);
  visit.removers.push(() => unregisterClipNotifies(libraryClip(NOTIFY_CLIP)));
  visit.removers.push(
    onAnimationClipEvent((event) => visit.onClipEvent.get(event.entityId)?.(event))
  );

  // The frame clock: the camera's move, the graph row's script, the locomotion row's labels and
  // the scheduled calls (a look, not a simulation)
  world.addSystem(ECSSystemStage.APP_LOGIC, SYSTEM_ID, (_world, dt) => {
    visit.time += dt;
    camera.step(dt);
    visit.graphRow.step(dt);
    for (const update of visit.locomotionLabels) update();
    const { scheduled } = visit;
    for (let i = scheduled.length - 1; i >= 0; i--) {
      if (scheduled[i].at > visit.time) continue;
      const { fn } = scheduled[i];
      scheduled.splice(i, 1);
      fn();
    }
  });

  registerOnSceneExit(ANIMATION_SHOWCASE_SCENE_ID, () => {
    visit.isCurrent = false;
    world.removeSystem(SYSTEM_ID);
    for (const remove of visit.removers) remove();
  });

  for (const row of SHOWCASE_ROWS) {
    await spawnRowAsync(row, visit, schedule);
    if (!visit.isCurrent) return;
  }
};
