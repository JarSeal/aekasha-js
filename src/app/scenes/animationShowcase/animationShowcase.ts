import type * as THREE from 'three/webgpu';
import {
  cameraLookAtPoint,
  ComponentType,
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
  type AnimationClipEvent,
} from 'aekasha/animation';
import { createLabel, createText, type TextObject } from 'aekasha/text';
import { createGraphRow } from './animationShowcaseGraph';
import { startLocomotionScript } from './animationShowcaseLocomotion';
import { startShowcaseRunner } from './animationShowcaseRunner';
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
// its Phrase part, its drift, its tilt, its feet's locks and its leg; p386: armed with the pistol on
// the graph's upper layer every second loop of the script, `?animationShowcaseArmed=true` from its
// first). Keys 1-9 and - move the camera to a row's preset, 0 back to the overview;
// `?animationShowcaseView=<row id>|overview` starts it there (the scene runner's variants).
// Everything runs on the animation clock and the frame clock, which the test bridge's fixed frames
// make the same on every run, or on the physics steps.

export const ANIMATION_SHOWCASE_SCENE_ID = 'animationShowcase';
const CAMERA_APP_ID = 'animationShowcaseCamera';
const SYSTEM_ID = 'animationShowcase:frame';
const FONT = 'plexSans';
const VIEW_PARAM = 'animationShowcaseView';
/** `?animationShowcaseArmed=true`: the locomotion row armed from its script's first loop */
const ARMED_PARAM = 'animationShowcaseArmed';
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
  /** Whether the locomotion row is armed on its script's even loops (the first included) rather
   * than its odd ones */
  isArmedFirst: boolean;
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

/** The pistol's clip set of a locomotion copy's library (p386), by its character: the toolkit
 * graph's upper layer plays its draw, idle and holster for the copy's stance `PISTOL`, the set put
 * on under the stance's name (`pistol`) */
const LOCOMOTION_PISTOL_SETS: Record<string, string> = {
  animationShowcaseLocomotion: 'humanoidPistol',
  animationShowcaseLocomotionMpfb: 'humanoidPistolMpfb',
};

/** Spawns a locomotion copy's pistol (the toolkit's prop) and puts it in the holster or the hand
 * by `isArmed()` (asked when it arrives: the stance may have changed meanwhile); returns its
 * entity's place for the stance's later changes */
const spawnPistol = (character: string, instance: number, isArmed: () => boolean, visit: Visit) => {
  const holder = { entityId: undefined as number | undefined };
  void spawnImportedAsset('pistol', {
    material: 'animationShowcaseVertexColors',
    castShadow: true,
    entityOpts: { appId: `${character}:pistol` },
  }).then(({ meshEntityIds }) => {
    if (!visit.isCurrent || meshEntityIds[0] === undefined) return;
    holder.entityId = meshEntityIds[0];
    holdPistol(holder.entityId, instance, isArmed());
  });
  return holder;
};

/** A pistol in its character's hand, armed, else in its holster: the rig's sockets */
const holdPistol = (pistol: number, instance: number, isArmed: boolean) => {
  attachToBone(pistol, { instance, socket: isArmed ? 'weaponR' : 'holsterR' });
};

/** The locomotion row's JSON characters (made by the scene load, on the toolkit graph by their
 * `animation`): the script on the steps, and a label over each, its AnimState, its feet's locks
 * and its leg. Each is armed with the pistol every second loop of the script: its library's
 * pistol set put on once under the name `pistol` (unseen while unarmed: the upper layer is at 0),
 * its `stance` Fact set at each loop's change (the graph draws and holsters, the layer fading in
 * and out by itself), on the frame clock (a look, not the
 * simulation); the toolkit's pistol prop in its rig's `weaponR` socket while armed, else in its
 * `holsterR` (p386 Phase 2) */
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
    let shown = '';
    let hasPistolSet = false;
    let isArmed: boolean | null = null;
    const pistol = spawnPistol(character!, entityId, () => isArmed === true, visit);
    visit.locomotionLabels.push(() => {
      // Once its graph is on (`getAnimState` answers), its pistol set, then its stance by the loop
      if (!hasPistolSet && getAnimState(entityId, 'base') !== undefined) {
        hasPistolSet = true;
        setAnimationClipSet(entityId, 'pistol', LOCOMOTION_PISTOL_SETS[character!]);
      }
      const isArmedNow = (script.getLoop(i) % 2 === 0) === visit.isArmedFirst;
      if (hasPistolSet && isArmedNow !== isArmed) {
        isArmed = isArmedNow;
        setAnimationFact(entityId, 'stance', isArmed ? 'PISTOL' : 'UNARMED');
        if (pistol.entityId !== undefined) holdPistol(pistol.entityId, entityId, isArmed);
      }
      const feet = `feet ${describeFootLock(entityId, 'LEFT')} · ${describeFootLock(entityId, 'RIGHT')}`;
      const stance = isArmed ? ' (pistol)' : '';
      const text = `${name}${stance}: ${describeLocomotionState(entityId)}\n${feet}\n${script.getLegLabel(i)}`;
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
