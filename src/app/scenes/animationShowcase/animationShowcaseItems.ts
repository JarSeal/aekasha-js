import { Matrix4 } from 'three/webgpu';
import { ComponentType, createMeshEntity, getECSWorld, spawnImportedAsset } from 'aekasha';
import {
  attachToBone,
  detachFromBone,
  getAimAngles,
  getBoneWorldMatrix,
  requestAnimationAction,
  setAnimationFact,
  setAnimationTarget,
  type AimAngles,
} from 'aekasha/animation';
import {
  CARRY_FLOOR_PLACES,
  CARRY_WAYS,
  CRATES,
  describeActionEvent,
  getCarryWay,
  PICK_UP_WAIT,
  PUT_DOWN_WAIT,
  THROW_ARC,
  writeThrowArc,
  type CarryItem,
  type CarryWay,
  type CrateKind,
} from './animationShowcaseActions';
import {
  HIT_AREA_LABELS,
  HIT_DART,
  writeHitDartOffset,
  type ShowcaseHit,
} from './animationShowcaseHits';
import type { LocomotionStance } from './animationShowcaseStances';

// animationShowcase's locomotion copies' items (p386 Phases 2 and 4): the toolkit's pistol between
// the rig's `holsterR` and `weaponR` sockets, and the carries got and left by their actions (the
// crate and the lantern box standing on the floor ahead from a pick-up's START, in the hand at its
// `grip`, back on the floor at a put-down's `release`; the stance Fact set there, as an app would),
// and the ball a throw lets go of at its `release`, flying a presentation arc; and the dart of a
// hit (p386 Phase 5), on the side it comes from; the pistol as the graph's `barrel` (p403 Phase 3:
// its AIM_IK puts the barrel on the copy's `aim` target); the graph's hand targets (p404 Phases 2-3:
// `holster` at the rig's `holsterR`, `itemHandle` where a carry item's handle is on the floor, from a
// pick-up's or a put-down's START, which its HAND_IKs put the right hand on through the grip and
// the release; `supportGrip` on the pistol, the left hand's in the pistol's idle and shots;
// `carryHandleL` and `carryHandleR` on the crate's sides, the left hand's through the crate's ways
// and both in the carry's idle, so a crate of another width is held by its sides). The items hang
// from the hand by their handles (`CarryWay.handle`): the crate by its right side, the lantern 14 cm
// under the fist. A look, on the frame clock: nothing here is a physics body.

type PistolSocket = 'weaponR' | 'holsterR';

/** The pistol's muzzle in its frame (the `weaponR` socket's), its barrel along +z: the graph's
 * `barrel` target's offset (the Armed character example's) */
const PISTOL_MUZZLE = { position: { x: 0, y: 0.064, z: 0.22 } } as const;

/** Where the left hand holds the pistol in the two-hand grip, in its frame (the `weaponR` socket's;
 * m, degrees): the graph's `supportGrip` target's offset, the UAL mannequin's left hand in the
 * pistol's idle (`HandIkHolds.test.ts` measures it; the Armed character example's) */
const PISTOL_SUPPORT = {
  position: { x: 0.0174, y: -0.0519, z: -0.0444 },
  rotation: { x: -3.4, y: -32.1, z: -50.2 },
} as const;

/** Where a copy is in a carry's way: none, its pick-up asked or playing, holding the item, its
 * put-down asked or playing */
type CarryPhase = 'NONE' | 'PICKING' | 'HELD' | 'PUTTING';

/** A locomotion copy's items and what the row last set */
export type CopyItems = {
  /** Its character's id (the floor places are per rig) */
  character: string;
  instance: number;
  pistol: number | undefined;
  /** Where the pistol is to be, and where it's attached (null: not yet) */
  pistolSocket: PistolSocket;
  pistolAttached: PistolSocket | null;
  crate: number;
  /** The crate's width (m, `CRATES`), its handles at its sides' centres */
  crateWidth: number;
  lantern: number;
  /** The socket each carry item is attached to, null on the floor or hidden, and whether it hangs
   * there by its handle */
  attached: Record<CarryItem, string | null>;
  byHandle: Record<CarryItem, boolean>;
  /** Where the carry's item stands on the floor (its centre and yaw), set at its pick-up's or
   * put-down's START (the graph's `itemHandle` target its handle there), where the put-down's
   * release stands it */
  floorPlace: { x: number; y: number; z: number; yaw: number };
  /** The carry being got, held or left, and how far */
  way: CarryWay | null;
  phase: CarryPhase;
  isGripped: boolean;
  /** The `stance` Fact as last set (null: not yet) */
  stance: LocomotionStance | null;
  /** The aim target's sphere (shown while armed) */
  target: number;
  isAiming: boolean;
  /** The thrown ball, the frame clock's time it left the hand (-1: not flying), where from and
   * along which way on the ground */
  ball: number;
  ballSince: number;
  ballFrom: { x: number; y: number; z: number };
  ballDirection: { x: number; z: number };
  /** The dart of the last hit, the hit (null: not showing), and the frame clock's time it landed */
  dart: number;
  hit: ShowcaseHit | null;
  hitSince: number;
  /** The last hit's words for the label (`chest, 90° left`) */
  hitWords: string;
  /** The `exertion` Fact as last set */
  exertion: number;
  /** The last action event's words (`throw START`) and the last hit's (`hit START`), for the
   * label */
  lastAction: string;
  lastHit: string;
};

const setVisible = (entityId: number, isVisible: boolean) => {
  const object = getECSWorld().getComponent(entityId, ComponentType.OBJECT3D)?.value;
  if (object) object.visible = isVisible;
};

/** Puts the copy's pistol in a socket (attached once it's spawned; again only on a change) */
const placePistol = (items: CopyItems, socket: PistolSocket) => {
  items.pistolSocket = socket;
  if (items.pistol === undefined || items.pistolAttached === socket) return;
  items.pistolAttached = socket;
  attachToBone(items.pistol, { instance: items.instance, socket });
};

/**
 * A copy's items, the crate (the clips' by default; another held only from the start, as its
 * pick-up's floor places and handle are the clips' crate's), the lantern box, the target, the ball
 * and the dart made hidden and the pistol spawned (in its holster till the graph says otherwise),
 * then set as its graph's `barrel` and `supportGrip` targets.
 */
export const createCopyItems = (
  character: string,
  instance: number,
  isCurrent: () => boolean,
  crate: CrateKind = 'CLIP'
): CopyItems => {
  const hidden = (appId: string, geo: string, mat: string) => {
    const entityId = createMeshEntity({ geo, mat, castShadow: true }, { appId });
    setVisible(entityId, false);
    return entityId;
  };
  const items: CopyItems = {
    character,
    instance,
    pistol: undefined,
    pistolSocket: 'holsterR',
    pistolAttached: null,
    crate: hidden(`${character}:crate`, CRATES[crate].geo, 'animationShowcaseCrate'),
    crateWidth: CRATES[crate].width,
    lantern: hidden(
      `${character}:lantern`,
      'animationShowcaseLanternGeo',
      'animationShowcaseLantern'
    ),
    attached: { crate: null, lantern: null },
    byHandle: { crate: false, lantern: false },
    floorPlace: { x: 0, y: 0, z: 0, yaw: 0 },
    way: null,
    phase: 'NONE',
    isGripped: false,
    stance: null,
    target: hidden(`${character}:target`, 'animationShowcaseTargetGeo', 'animationShowcaseTarget'),
    isAiming: false,
    ball: hidden(`${character}:ball`, 'animationShowcaseBallGeo', 'animationShowcaseBall'),
    ballSince: -1,
    ballFrom: { x: 0, y: 0, z: 0 },
    ballDirection: { x: 0, z: 1 },
    dart: hidden(`${character}:dart`, 'animationShowcaseDartGeo', 'animationShowcaseDart'),
    hit: null,
    hitSince: 0,
    hitWords: '',
    exertion: 0,
    lastAction: '',
    lastHit: '',
  };
  void spawnImportedAsset('pistol', {
    material: 'animationShowcaseVertexColors',
    castShadow: true,
    entityOpts: { appId: `${character}:pistol` },
  }).then(({ meshEntityIds }) => {
    if (!isCurrent() || meshEntityIds[0] === undefined) return;
    items.pistol = meshEntityIds[0];
    placePistol(items, items.pistolSocket);
    // The barrel and the off hand's grip follow the pistol between its sockets: in the holster the
    // AIM_IK corrects nothing, and the left HAND_IK is on in the pistol's idle and shots alone
    setAnimationTarget(instance, 'barrel', { entity: items.pistol, offset: PISTOL_MUZZLE });
    setAnimationTarget(instance, 'supportGrip', { entity: items.pistol, offset: PISTOL_SUPPORT });
  });
  return items;
};

/**
 * Sets the copy's graph's hand targets that follow the rig or the items, once its graph is on:
 * `holster` the rig's `holsterR` socket (the draw's and the holster's HAND_IK put the right hand's
 * `weaponR` on it at the grip), `carryHandleL` and `carryHandleR` the crate's sides wherever it is
 * (on the floor, the right hand, the chest; the crate's frame's +x its left).
 */
export const setHandTargets = (items: CopyItems) => {
  setAnimationTarget(items.instance, 'holster', { socket: 'holsterR' });
  const half = items.crateWidth / 2;
  setAnimationTarget(items.instance, 'carryHandleL', {
    entity: items.crate,
    offset: { position: { x: half, y: 0, z: 0 } },
  });
  setAnimationTarget(items.instance, 'carryHandleR', {
    entity: items.crate,
    offset: { position: { x: -half, y: 0, z: 0 } },
  });
};

/** Sets the copy's `stance` Fact (only on a change) */
const setStance = (items: CopyItems, stance: LocomotionStance) => {
  if (items.stance === stance) return;
  items.stance = stance;
  setAnimationFact(items.instance, 'stance', stance);
};

/** The carry ways by their item */
const WAYS_BY_ITEM: Readonly<Record<CarryItem, CarryWay>> = {
  crate: CARRY_WAYS.CARRY,
  lantern: CARRY_WAYS.CARRY_ONE_HAND,
};

/** An item's place under its grip socket, hung by its handle, reused (a call copies it) */
const handleOffset = { position: { x: 0, y: 0, z: 0 } };

/** Attaches a carry item to a socket, hung from it by its handle (`byHandle`: the socket is where
 * the hand holds its handle) or at it, or takes it off (null), and shows it */
const attachItem = (items: CopyItems, item: CarryItem, socket: string | null, byHandle = false) => {
  setVisible(items[item], true);
  if (items.attached[item] === socket && (!socket || items.byHandle[item] === byHandle)) return;
  items.attached[item] = socket;
  items.byHandle[item] = byHandle;
  if (!socket) {
    detachFromBone(items[item]);
    return;
  }
  const { handle } = WAYS_BY_ITEM[item];
  handleOffset.position.x = byHandle ? -handle.x : 0;
  handleOffset.position.y = byHandle ? -handle.y : 0;
  handleOffset.position.z = byHandle ? -handle.z : 0;
  attachToBone(items[item], { instance: items.instance, socket, offset: handleOffset });
};

/** Hides a carry item (taken off its socket) */
const hideItem = (items: CopyItems, item: CarryItem) => {
  attachItem(items, item, null);
  setVisible(items[item], false);
};

/** The visual's frame on the ground: its origin and its forward (unit, on the ground), from the
 * skin frame's world matrix (the rig's +z ahead), into the given objects; false without one */
const frameMatrix = new Matrix4();
const readVisualFrame = (
  items: CopyItems,
  origin: { x: number; y: number; z: number },
  forward: { x: number; z: number }
) => {
  const data = getECSWorld().getComponent(items.instance, ComponentType.ANIMATION);
  if (!data) return false;
  data.skinFrame.updateWorldMatrix(true, false);
  frameMatrix.copy(data.skinFrame.matrixWorld);
  const e = frameMatrix.elements;
  const length = Math.sqrt(e[8] * e[8] + e[10] * e[10]) || 1;
  origin.x = e[12];
  origin.y = e[13];
  origin.z = e[14];
  forward.x = e[8] / length;
  forward.z = e[10] / length;
  return true;
};

const origin = { x: 0, y: 0, z: 0 };
const forward = { x: 0, z: 1 };

/** The graph's `itemHandle` target's source, reused (a call copies it) */
const itemHandleSource = {
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
};

/** Where the carry's item stands on the floor for the copy's hands (`CARRY_FLOOR_PLACES`), upright
 * and facing the copy's way, into `floorPlace`, and its handle there the graph's `itemHandle`
 * target; false (both kept) without the visual's frame */
const writeFloorPlace = (items: CopyItems, way: CarryWay) => {
  if (!readVisualFrame(items, origin, forward)) return false;
  const place = CARRY_FLOOR_PLACES[items.character]?.[way.item] ?? { x: 0, z: 0.6 };
  // The visual's left is its forward turned 90° (+z ahead, +x left)
  const leftX = forward.z;
  const leftZ = -forward.x;
  const { floorPlace } = items;
  floorPlace.x = origin.x + leftX * place.x + forward.x * place.z;
  floorPlace.y = origin.y + way.halfHeight;
  floorPlace.z = origin.z + leftZ * place.x + forward.z * place.z;
  floorPlace.yaw = Math.atan2(forward.x, forward.z);
  // The handle in the item's frame, which faces the copy's way (its +x the copy's left): the item
  // hangs from its grip socket by it, so the socket's frame at the grip is the handle's
  const { handle } = way;
  itemHandleSource.position.x = floorPlace.x + leftX * handle.x + forward.x * handle.z;
  itemHandleSource.position.y = floorPlace.y + handle.y;
  itemHandleSource.position.z = floorPlace.z + leftZ * handle.x + forward.z * handle.z;
  itemHandleSource.rotation.y = Math.sin(floorPlace.yaw / 2);
  itemHandleSource.rotation.w = Math.cos(floorPlace.yaw / 2);
  setAnimationTarget(items.instance, 'itemHandle', itemHandleSource);
  return true;
};

/** Stands a carry item on the floor at the copy's `floorPlace` */
const standOnFloor = (items: CopyItems, item: CarryItem) => {
  attachItem(items, item, null);
  const { floorPlace } = items;
  const world = getECSWorld();
  const sin = Math.sin(floorPlace.yaw / 2);
  const cos = Math.cos(floorPlace.yaw / 2);
  world.setTransform(items[item], {
    pos: { x: floorPlace.x, y: floorPlace.y, z: floorPlace.z },
    rot: { x: 0, y: sin, z: 0, w: cos },
  });
  // The Object3D too: the transform reaches it in the next frame's MAIN, and an animation event
  // comes after this frame's, so the item would be drawn a frame where it last was
  const object = world.getComponent(items[item], ComponentType.OBJECT3D)?.value;
  object?.position.set(floorPlace.x, floorPlace.y, floorPlace.z);
  object?.quaternion.set(0, sin, 0, cos);
};

/** Hides the carry items lying on the floor (a new stance turn: the row's floor is cleared) */
export const clearFloorItems = (items: CopyItems) => {
  for (const item of ['crate', 'lantern'] as const) {
    if (items.attached[item] === null && !(items.way?.item === item && items.phase === 'PICKING')) {
      setVisible(items[item], false);
    }
  }
};

/** The item held (from a pick-up's end or cut after its grip, or straight on a refusal): at its
 * socket in the carry's idle (the lantern by its handle), the stance the carry's */
const holdItem = (items: CopyItems, way: CarryWay) => {
  attachItem(items, way.item, way.holdSocket, way.hangsInIdle);
  setStance(items, way.stance);
  items.phase = 'HELD';
};

/** A carry's item held from the start, without its pick-up (the upper body block's copies,
 * `animationShowcaseUpperBody.ts`): at its socket in the carry's idle, the stance the carry's */
export const holdCarryAtOnce = (items: CopyItems, stance: 'CARRY' | 'CARRY_ONE_HAND') => {
  const way = CARRY_WAYS[stance];
  items.way = way;
  holdItem(items, way);
};

/** The item let go of (a put-down's release, or its end when the release went untold): on the floor
 * where its put-down's START put the hand's target, the stance unarmed */
const releaseItem = (items: CopyItems, way: CarryWay) => {
  standOnFloor(items, way.item);
  setStance(items, 'UNARMED');
  items.phase = 'NONE';
  items.way = null;
};

/**
 * The copy's stance toward the row's (each frame, once its sets are on): a carry got by its
 * pick-up (the stance unarmed first, so a pistol holsters) and left by its put-down; any other
 * stance set straight.
 */
export const updateCopyStance = (items: CopyItems, wanted: LocomotionStance) => {
  if (items.phase === 'NONE') {
    const way = getCarryWay(wanted);
    if (!way) {
      setStance(items, wanted);
      return;
    }
    setStance(items, 'UNARMED');
    items.way = way;
    items.phase = 'PICKING';
    items.isGripped = false;
    requestAnimationAction(items.instance, way.pickUp, { wait: PICK_UP_WAIT });
  } else if (items.phase === 'HELD' && items.way && getCarryWay(wanted) !== items.way) {
    items.phase = 'PUTTING';
    requestAnimationAction(items.instance, items.way.putDown, { wait: PUT_DOWN_WAIT });
  }
};

/** A copy's `animation.action` event: the label's words, and a carry's
 * way on */
export const onCopyAction = (items: CopyItems, type: string, action: string) => {
  const words = describeActionEvent(type, action);
  // A hit lands over the other actions: their last event stays shown
  if (action === 'hit') {
    items.lastHit = words;
    return;
  }
  items.lastAction = words;
  const { way } = items;
  if (!way) return;
  if (action === way.pickUp && items.phase === 'PICKING') {
    // The item put down before lies where this one stands (the hands reach about the same place):
    // cleared from the floor
    if (type === 'START') {
      clearFloorItems(items);
      if (writeFloorPlace(items, way)) standOnFloor(items, way.item);
    }
    // Refused (moving, or the wait ran out): held at once, as an item got on the move
    else if (type === 'REFUSED' || type === 'END' || items.isGripped) holdItem(items, way);
    // Cut before the grip: left on the floor, asked again (the row's stance is still the carry)
    else {
      hideItem(items, way.item);
      items.phase = 'NONE';
    }
  } else if (action === way.putDown && items.phase === 'PUTTING') {
    // The crate into the right hand by its handle for the put-down (the same place in the idle's
    // first frame); where it will stand, the hand's target toward the release
    if (type === 'START') {
      writeFloorPlace(items, way);
      attachItem(items, way.item, way.gripSocket, true);
    } else if (type === 'CUT') holdItem(items, way);
    else if (type === 'END') releaseItem(items, way);
    else if (type === 'REFUSED') {
      hideItem(items, way.item);
      setStance(items, 'UNARMED');
      items.phase = 'NONE';
      items.way = null;
    }
  }
};

const handMatrix = new Matrix4();
const arc = { ahead: 0, up: 0 };

/** A copy's `animation.notify`: the pistol at a draw's or a holster's `grip`, an item at a
 * pick-up's `grip` and a put-down's `release` (each told by both layers playing the clip: the second
 * changes nothing), the ball at a throw's `release` */
export const onCopyNotify = (
  items: CopyItems,
  notify: string,
  clip: string,
  boneIndex: number,
  time: number
) => {
  const { way } = items;
  if (notify === 'grip' && clip === 'Pistol_Draw') placePistol(items, 'weaponR');
  else if (notify === 'grip' && clip === 'Pistol_Holster') placePistol(items, 'holsterR');
  else if (way && notify === 'grip' && clip === way.pickUpClip && items.phase === 'PICKING') {
    if (items.isGripped) return;
    items.isGripped = true;
    attachItem(items, way.item, way.gripSocket, true);
    setStance(items, way.stance);
  } else if (way && notify === 'release' && clip === way.putDownClip && items.phase === 'PUTTING') {
    releaseItem(items, way);
  } else if (notify === 'release' && clip === 'OverhandThrow') {
    if (!getBoneWorldMatrix(items.instance, boneIndex, handMatrix)) return;
    if (!readVisualFrame(items, origin, forward)) return;
    const e = handMatrix.elements;
    items.ballFrom.x = e[12];
    items.ballFrom.y = e[13];
    items.ballFrom.z = e[14];
    items.ballDirection.x = forward.x;
    items.ballDirection.z = forward.z;
    items.ballSince = time;
    setVisible(items.ball, true);
  }
};

/**
 * A copy's items by its upper layer's AnimState and the clock, each frame: the pistol in the hand
 * while its idle, a shot or a reload plays and in the holster outside the draw and the holster
 * (whose `grip` notifies move it: a draw or a holster under a full-body AnimState, the layer at 0,
 * tells none), and the thrown ball along its arc.
 */
export const updateCopyItems = (items: CopyItems, upper: string | undefined, time: number) => {
  if (upper === 'pistolIdle' || upper === 'pistolFire' || upper === 'pistolReload') {
    placePistol(items, 'weaponR');
  } else if (upper !== 'pistolEquip' && upper !== 'pistolUnequip') placePistol(items, 'holsterR');
  if (items.ballSince < 0) return;
  const t = time - items.ballSince;
  writeThrowArc(t, arc);
  const y = items.ballFrom.y + arc.up;
  if (t > THROW_ARC.seconds || y < 0) {
    items.ballSince = -1;
    setVisible(items.ball, false);
    return;
  }
  getECSWorld().setTransform(items.ball, {
    pos: {
      x: items.ballFrom.x + items.ballDirection.x * arc.ahead,
      y,
      z: items.ballFrom.z + items.ballDirection.z * arc.ahead,
    },
  });
};

/** Whole degrees of an angle and its side: `34° left`, `12° up` */
export const describeAngle = (radians: number, positive: string, negative: string) => {
  const degrees = Math.round((radians * 180) / Math.PI);
  return degrees === 0 ? '0°' : `${Math.abs(degrees)}° ${degrees > 0 ? positive : negative}`;
};

const dartPlace = { x: 0, y: 0, z: 0 };
const hitAngles: AimAngles = { yaw: 0, pitch: 0 };

/** Puts the copy's dart on its hit's side of the body, pointing at it; false without a body */
const placeDart = (items: CopyItems, hit: ShowcaseHit) => {
  const world = getECSWorld();
  const body = world.getComponent(items.instance, ComponentType.OBJECT3D)?.value;
  if (!body) return false;
  writeHitDartOffset(hit, dartPlace);
  dartPlace.x += body.position.x;
  dartPlace.y += body.position.y;
  dartPlace.z += body.position.z;
  const half = (hit.from * Math.PI) / 360;
  world.setTransform(items.dart, {
    pos: dartPlace,
    rot: { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) },
  });
  return true;
};

/**
 * Hits a copy at the frame clock's `time`, as an app does: its dart shown, its Facts `hitYaw`
 * (`getAimAngles` to where the hit comes from, against the body's facing), `hitArea` and
 * `hitStrength` set, then the action `hit` requested.
 */
export const hitCopy = (items: CopyItems, hit: ShowcaseHit, time: number) => {
  const { instance } = items;
  if (!placeDart(items, hit) || !getAimAngles(instance, dartPlace, hitAngles)) return;
  items.hit = hit;
  items.hitSince = time;
  items.hitWords = `${HIT_AREA_LABELS[hit.area]}, ${describeAngle(hitAngles.yaw, 'left', 'right')}`;
  setVisible(items.dart, true);
  setAnimationFact(instance, 'hitYaw', hitAngles.yaw);
  setAnimationFact(instance, 'hitArea', hit.area);
  setAnimationFact(instance, 'hitStrength', hit.strength ?? 1);
  requestAnimationAction(instance, 'hit');
};

/** The copy's dart beside its body while its hit shows (`HIT_DART.seconds`), each frame */
export const updateCopyDart = (items: CopyItems, time: number) => {
  if (!items.hit) return;
  if (time - items.hitSince <= HIT_DART.seconds && placeDart(items, items.hit)) return;
  items.hit = null;
  setVisible(items.dart, false);
};

/** Sets the copy's `exertion` Fact (only on a change): how hard it breathes */
export const setCopyExertion = (items: CopyItems, exertion: number) => {
  if (items.exertion === exertion) return;
  items.exertion = exertion;
  setAnimationFact(items.instance, 'exertion', exertion);
};
